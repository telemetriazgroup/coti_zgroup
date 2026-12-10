/** Bundles de instalación (ítem + deps de una forma). */

const { pool } = require('../config/db');
const { logAuditEvent } = require('../middleware/audit');
const { resolveDependencyBundle } = require('./catalogItemDependencies');
const { resolveUnitPrice, getProjectQuotationMarket } = require('./pricingMarket');
const { pricesDiffer } = require('./projectItemPriceApproval');
const {
  resequenceProjectItems,
  recalcBundleHeaderTotals,
} = require('./projectItemBundles');
const { computeLinesTotal } = require('./catalogKit');

function clip(value, max) {
  if (value == null || value === '') return null;
  const s = String(value);
  return s.length <= max ? s : s.slice(0, max);
}

async function resolveDefaultApplyAdjustment(client, categoryId) {
  if (!categoryId) return true;
  const { rows } = await client.query(
    `SELECT default_apply_adjustment FROM catalog_categories WHERE id = $1`,
    [categoryId]
  );
  return rows[0]?.default_apply_adjustment !== false;
}

/**
 * Crea bundle INSTALL a partir de forma + qty del principal.
 * lines opcionales: override de qty por catalogItemId (solo hijos de la forma).
 */
async function createInstallBundle(
  client,
  {
    projectId,
    userId,
    catalogItemId,
    formId,
    qty = 1,
    mainUnitPrice = null,
    lineQtyOverrides = null,
    ip,
    actorRole,
  }
) {
  const bundle = await resolveDependencyBundle(catalogItemId, qty, client, { formId });
  if (!bundle) {
    return { errorCode: 'NOT_FOUND', message: 'Ítem no encontrado' };
  }
  if (!bundle.installFormsEnabled) {
    return {
      errorCode: 'INSTALL_FORMS_OFF',
      message: 'El ítem no tiene formas de instalación activas',
    };
  }
  if (!bundle.selectedFormId) {
    return {
      errorCode: 'FORM_REQUIRED',
      message: bundle.message || 'Seleccione una forma de instalación',
    };
  }

  const market = await getProjectQuotationMarket(projectId, client);
  const { rows: mainRows } = await client.query(
    `SELECT * FROM catalog_items WHERE id = $1 AND active = true`,
    [catalogItemId]
  );
  const main = mainRows[0];
  if (!main) {
    return { errorCode: 'NOT_FOUND', message: 'Ítem no encontrado' };
  }

  const mainQty = Math.max(0.001, Number(qty) || 1);
  const listPrice = resolveUnitPrice(main, market);
  let headerPrice =
    mainUnitPrice != null && Number.isFinite(Number(mainUnitPrice))
      ? Number(mainUnitPrice)
      : listPrice;

  const overrides = lineQtyOverrides instanceof Map
    ? lineQtyOverrides
    : new Map(
        Object.entries(lineQtyOverrides || {}).map(([k, v]) => [k, Number(v)])
      );

  const depLines = [];
  for (const line of bundle.lines) {
    if (line.isMain) continue;
    const perMain = Number(line.qtyPerMain) || 1;
    let cQty = Math.round(perMain * mainQty * 1000) / 1000;
    if (overrides.has(line.catalogItemId)) {
      const o = overrides.get(line.catalogItemId);
      if (Number.isFinite(o) && o >= 0.001) cQty = o;
    }
    const { rows: catRows } = await client.query(`SELECT * FROM catalog_items WHERE id = $1`, [
      line.catalogItemId,
    ]);
    const cat = catRows[0];
    if (!cat || cat.active === false) continue;
    const unitPrice = resolveUnitPrice(cat, market);
    depLines.push({
      catalogItemId: line.catalogItemId,
      codigo: cat.codigo,
      descripcion: cat.descripcion,
      unidad: cat.unidad,
      tipo: cat.tipo,
      categoryId: cat.category_id,
      unitPrice,
      officialUnitPrice: unitPrice,
      qty: cQty,
      qtyPerMain: perMain,
    });
  }

  const componentsTotal = computeLinesTotal(
    depLines.map((l) => ({ qty: l.qty, unitPrice: l.unitPrice, included: true }))
  );
  const headerSubtotal = Math.round((headerPrice * mainQty + componentsTotal) * 100) / 100;
  // Precio unitario de cabecera = total conjunto / qty (como kits net)
  const headerUnitForBundle = Math.round((headerSubtotal / mainQty) * 100) / 100;

  const formCode = bundle.selectedFormCode || '';
  const formLabel = bundle.selectedFormLabel || formCode;
  const displayName = `${String(main.descripcion || '').trim()} [${formCode}]`.slice(0, 300);

  const { rows: bundleSort } = await client.query(
    `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_item_bundles WHERE project_id = $1`,
    [projectId]
  );

  const { rows: bundleIns } = await client.query(
    `INSERT INTO project_item_bundles
      (project_id, catalog_item_id, instance_label, display_name, unit_price, discount_pct, qty,
       sort_order, created_by, telemetry_enabled, bundle_kind,
       install_form_id, install_form_code, install_form_label)
     VALUES ($1, $2, $3, $4, $5, 0, $6, $7, $8, false, 'INSTALL', $9, $10, $11)
     RETURNING *`,
    [
      projectId,
      catalogItemId,
      formCode.slice(0, 50) || '1',
      displayName,
      headerUnitForBundle,
      mainQty,
      bundleSort[0].n,
      userId,
      bundle.selectedFormId,
      clip(formCode, 64),
      clip(formLabel, 300),
    ]
  );
  const b = bundleIns[0];

  const { rows: lineSort } = await client.query(
    `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_items WHERE project_id = $1`,
    [projectId]
  );
  let sortOrder = lineSort[0].n;
  const applyAdjustment = await resolveDefaultApplyAdjustment(client, main.category_id);
  const isCommercial = actorRole === 'COMERCIAL';

  const { rows: headerIns } = await client.query(
    `INSERT INTO project_items
      (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
       qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by,
       bundle_id, is_bundle_header, is_bundle_component, qty_per_main)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, $12, $13, $13, $14, true, false, 1)
     RETURNING id`,
    [
      projectId,
      catalogItemId,
      clip(main.codigo, 50),
      displayName,
      clip(main.unidad, 30) || 'UND',
      main.tipo,
      headerUnitForBundle,
      listPrice,
      mainQty,
      sortOrder++,
      main.category_id,
      applyAdjustment,
      userId,
      b.id,
    ]
  );

  const componentIds = [];
  for (const line of depLines) {
    let priceStatus = 'APPROVED';
    let approvedUnitPrice = line.unitPrice;
    if (isCommercial) {
      priceStatus = pricesDiffer(line.unitPrice, approvedUnitPrice) ? 'PENDING' : 'APPROVED';
    }
    const { rows: compIns } = await client.query(
      `INSERT INTO project_items
        (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
         qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by,
         bundle_id, is_bundle_header, is_bundle_component,
         component_group_key, component_group_label, component_group_sort,
         price_status, approved_unit_price, qty_per_main)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, false, $12, $12, $13, false, true,
               'install', $14, 0, $15, $16, $17)
       RETURNING id`,
      [
        projectId,
        line.catalogItemId,
        clip(line.codigo, 50),
        clip(line.descripcion, 300),
        clip(line.unidad, 30) || 'UND',
        line.tipo,
        line.unitPrice,
        line.officialUnitPrice,
        line.qty,
        sortOrder++,
        line.categoryId,
        userId,
        b.id,
        clip(`Forma ${formCode}`, 300),
        priceStatus,
        approvedUnitPrice,
        line.qtyPerMain,
      ]
    );
    componentIds.push(compIns[0].id);
  }

  await resequenceProjectItems(client, projectId);
  const totals = await recalcBundleHeaderTotals(client, b.id, { discountPct: 0 });

  logAuditEvent({
    projectId,
    eventType: 'BUDGET_INSTALL_BUNDLE_ADD',
    actorId: userId,
    prevData: null,
    newData: {
      bundleId: b.id,
      formId: bundle.selectedFormId,
      formCode,
      displayName,
      componentCount: componentIds.length,
      unitPrice: totals.net,
    },
    ip,
  });

  return {
    bundleId: b.id,
    headerItemId: headerIns[0].id,
    componentItemIds: componentIds,
    displayName,
    unitPrice: totals.net,
    installFormId: bundle.selectedFormId,
    installFormCode: formCode,
  };
}

async function fetchInstallBundleEditPayload(projectId, bundleId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows: bundleRows } = await q(
    `SELECT b.*, i.codigo, i.descripcion AS item_descripcion, i.unidad, i.tipo,
            i.install_forms_enabled
     FROM project_item_bundles b
     LEFT JOIN catalog_items i ON i.id = b.catalog_item_id
     WHERE b.id = $1 AND b.project_id = $2`,
    [bundleId, projectId]
  );
  const bundle = bundleRows[0];
  if (!bundle || bundle.bundle_kind !== 'INSTALL') {
    return null;
  }

  const { rows: items } = await q(
    `SELECT * FROM project_items WHERE bundle_id = $1 AND project_id = $2
     ORDER BY is_bundle_header DESC, sort_order ASC`,
    [bundleId, projectId]
  );
  const header = items.find((r) => r.is_bundle_header);
  const comps = items.filter((r) => r.is_bundle_component);

  const preview = bundle.catalog_item_id
    ? await resolveDependencyBundle(bundle.catalog_item_id, Number(bundle.qty) || 1, client, {
        formId: bundle.install_form_id,
      })
    : null;

  return {
    bundleId: bundle.id,
    bundleKind: 'INSTALL',
    catalogItemId: bundle.catalog_item_id,
    codigo: bundle.codigo,
    descripcion: bundle.item_descripcion,
    displayName: bundle.display_name,
    qty: Number(bundle.qty) || 1,
    unitPrice: Number(bundle.unit_price) || 0,
    installFormId: bundle.install_form_id,
    installFormCode: bundle.install_form_code,
    installFormLabel: bundle.install_form_label,
    installFormsEnabled: true,
    forms: preview?.forms || [],
    defaultFormId: preview?.defaultFormId || null,
    headerItemId: header?.id || null,
    lines: [
      ...(header
        ? [
            {
              lineId: header.id,
              catalogItemId: header.catalog_item_id,
              codigo: header.codigo,
              descripcion: header.descripcion,
              unidad: header.unidad,
              tipo: header.tipo,
              unitPrice: Number(header.unit_price),
              qty: Number(header.qty),
              isMain: true,
              qtyPerMain: 1,
            },
          ]
        : []),
      ...comps.map((c) => ({
        lineId: c.id,
        catalogItemId: c.catalog_item_id,
        codigo: c.codigo,
        descripcion: c.descripcion,
        unidad: c.unidad,
        tipo: c.tipo,
        unitPrice: Number(c.unit_price),
        qty: Number(c.qty),
        isMain: false,
        qtyPerMain: c.qty_per_main != null ? Number(c.qty_per_main) : null,
      })),
    ],
  };
}

/**
 * Actualiza in-place: cambia forma reemplazando componentes, o escala qty.
 */
async function updateInstallBundleInPlace(
  client,
  {
    projectId,
    userId,
    bundleId,
    formId,
    qty,
    lineQtyOverrides = null,
    ip,
    actorRole,
  }
) {
  const { rows: bundleRows } = await client.query(
    `SELECT b.*, i.descripcion AS item_descripcion, i.codigo AS item_codigo, i.unidad, i.tipo, i.category_id
     FROM project_item_bundles b
     LEFT JOIN catalog_items i ON i.id = b.catalog_item_id
     WHERE b.id = $1 AND b.project_id = $2`,
    [bundleId, projectId]
  );
  const bundle = bundleRows[0];
  if (!bundle || bundle.bundle_kind !== 'INSTALL') {
    return { errorCode: 'NOT_FOUND', message: 'Conjunto de instalación no encontrado' };
  }

  const nextFormId = formId || bundle.install_form_id;
  const nextQty = qty != null ? Math.max(0.001, Number(qty) || 1) : Number(bundle.qty) || 1;
  const overrides = lineQtyOverrides instanceof Map
    ? lineQtyOverrides
    : new Map(Object.entries(lineQtyOverrides || {}).map(([k, v]) => [k, Number(v)]));

  const preview = await resolveDependencyBundle(bundle.catalog_item_id, nextQty, client, {
    formId: nextFormId,
  });
  if (!preview?.selectedFormId) {
    return { errorCode: 'FORM_REQUIRED', message: 'Seleccione una forma de instalación' };
  }

  const market = await getProjectQuotationMarket(projectId, client);
  const { rows: mainRows } = await client.query(`SELECT * FROM catalog_items WHERE id = $1`, [
    bundle.catalog_item_id,
  ]);
  const main = mainRows[0];
  if (!main) return { errorCode: 'NOT_FOUND', message: 'Ítem de catálogo no encontrado' };

  const formCode = preview.selectedFormCode || '';
  const formLabel = preview.selectedFormLabel || formCode;
  const displayName = `${String(main.descripcion || '').trim()} [${formCode}]`.slice(0, 300);
  const listPrice = resolveUnitPrice(main, market);
  const isCommercial = actorRole === 'COMERCIAL';

  const { rows: headerRows } = await client.query(
    `SELECT id, sort_order, unit_price FROM project_items
     WHERE bundle_id = $1 AND is_bundle_header = true AND project_id = $2`,
    [bundleId, projectId]
  );
  const header = headerRows[0];
  if (!header) return { errorCode: 'NOT_FOUND', message: 'Cabecera no encontrada' };

  await client.query(`DELETE FROM project_items WHERE bundle_id = $1 AND is_bundle_component = true`, [
    bundleId,
  ]);

  let sortOrder = Number(header.sort_order) + 1;
  const depLines = [];
  for (const line of preview.lines) {
    if (line.isMain) continue;
    const perMain = Number(line.qtyPerMain) || 1;
    let cQty = Math.round(perMain * nextQty * 1000) / 1000;
    if (overrides.has(line.catalogItemId)) {
      const o = overrides.get(line.catalogItemId);
      if (Number.isFinite(o) && o >= 0.001) cQty = o;
    }
    const { rows: catRows } = await client.query(`SELECT * FROM catalog_items WHERE id = $1`, [
      line.catalogItemId,
    ]);
    const cat = catRows[0];
    if (!cat) continue;
    const unitPrice = resolveUnitPrice(cat, market);
    let priceStatus = 'APPROVED';
    let approvedUnitPrice = unitPrice;
    if (isCommercial) {
      priceStatus = 'APPROVED';
    }
    const { rows: compIns } = await client.query(
      `INSERT INTO project_items
        (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
         qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by,
         bundle_id, is_bundle_header, is_bundle_component,
         component_group_key, component_group_label, component_group_sort,
         price_status, approved_unit_price, qty_per_main)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, false, $12, $12, $13, false, true,
               'install', $14, 0, $15, $16, $17)
       RETURNING id`,
      [
        projectId,
        cat.id,
        clip(cat.codigo, 50),
        clip(cat.descripcion, 300),
        clip(cat.unidad, 30) || 'UND',
        cat.tipo,
        unitPrice,
        unitPrice,
        cQty,
        sortOrder++,
        cat.category_id,
        userId,
        bundleId,
        clip(`Forma ${formCode}`, 300),
        priceStatus,
        approvedUnitPrice,
        perMain,
      ]
    );
    depLines.push({ qty: cQty, unitPrice, id: compIns[0].id });
  }

  await client.query(
    `UPDATE project_item_bundles SET
       display_name = $1, instance_label = $2, qty = $3,
       install_form_id = $4, install_form_code = $5, install_form_label = $6,
       updated_at = NOW()
     WHERE id = $7`,
    [
      displayName,
      formCode.slice(0, 50) || '1',
      nextQty,
      preview.selectedFormId,
      clip(formCode, 64),
      clip(formLabel, 300),
      bundleId,
    ]
  );

  await client.query(
    `UPDATE project_items SET
       descripcion = $1, qty = $2, official_unit_price = $3, updated_at = NOW(), updated_by = $4
     WHERE id = $5`,
    [displayName, nextQty, listPrice, userId, header.id]
  );

  await resequenceProjectItems(client, projectId);
  const totals = await recalcBundleHeaderTotals(client, bundleId, { discountPct: 0 });

  logAuditEvent({
    projectId,
    eventType: 'BUDGET_INSTALL_BUNDLE_UPDATE',
    actorId: userId,
    prevData: { bundleId, formId: bundle.install_form_id },
    newData: {
      bundleId,
      formId: preview.selectedFormId,
      formCode,
      qty: nextQty,
      unitPrice: totals.net,
    },
    ip,
  });

  return {
    bundleId,
    headerItemId: header.id,
    displayName,
    unitPrice: totals.net,
    installFormId: preview.selectedFormId,
    installFormCode: formCode,
  };
}

async function scaleInstallBundleQty(client, { projectId, bundleId, nextQty, userId }) {
  const qty = Math.max(0.001, Number(nextQty) || 1);
  const { rows: comps } = await client.query(
    `SELECT id, qty_per_main, qty FROM project_items
     WHERE bundle_id = $1 AND project_id = $2 AND is_bundle_component = true`,
    [bundleId, projectId]
  );
  for (const c of comps) {
    const perMain =
      c.qty_per_main != null && Number(c.qty_per_main) > 0
        ? Number(c.qty_per_main)
        : null;
    if (perMain == null) continue;
    const newQty = Math.round(perMain * qty * 1000) / 1000;
    await client.query(
      `UPDATE project_items SET qty = $1, updated_at = NOW(), updated_by = $2 WHERE id = $3`,
      [newQty, userId, c.id]
    );
  }
  await client.query(
    `UPDATE project_item_bundles SET qty = $1, updated_at = NOW() WHERE id = $2 AND project_id = $3`,
    [qty, bundleId, projectId]
  );
  await client.query(
    `UPDATE project_items SET qty = $1, updated_at = NOW(), updated_by = $2
     WHERE bundle_id = $3 AND is_bundle_header = true AND project_id = $4`,
    [qty, userId, bundleId, projectId]
  );
  await recalcBundleHeaderTotals(client, bundleId, { discountPct: 0 });
}

module.exports = {
  createInstallBundle,
  fetchInstallBundleEditPayload,
  updateInstallBundleInPlace,
  scaleInstallBundleQty,
};
