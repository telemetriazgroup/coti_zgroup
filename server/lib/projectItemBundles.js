/** Instancias de conjunto KIT en presupuesto de proyecto. */

const { pool } = require('../config/db');
const { logAuditEvent } = require('../middleware/audit');
const { fetchDirectDependencies } = require('./catalogItemDependencies');
const {
  buildDisplayName,
  computeLinesTotal,
  fetchItemWithCategory,
  normalizeKitDiscountPct,
  applyKitDiscount,
  validateKitSelection,
  expandIncludedNestedDefaults,
} = require('./catalogKit');

async function assertNoOpaqueNestedKits(client, includedLines) {
  for (const line of includedLines || []) {
    if ((line.componentGroupKey || '').startsWith('nested:')) continue;
    const { rows: catRows } = await client.query(
      `SELECT c.is_kit_category FROM catalog_items i
       JOIN catalog_categories c ON c.id = i.category_id WHERE i.id = $1`,
      [line.catalogItemId]
    );
    if (catRows[0]?.is_kit_category === true) {
      return {
        errorCode: 'KIT_NESTED_REQUIRED',
        message: 'Configure el producto final anidado antes de guardar (no se admite como línea opaca)',
      };
    }
  }
  return null;
}
const { resolveUnitPrice, getProjectQuotationMarket } = require('./pricingMarket');
const { pricesDiffer } = require('./projectItemPriceApproval');
const { prepareBundleTelemetry } = require('./telemetryAccess');

const INSTANCE_LABEL_MAX = 50;
const GROUP_KEY_MAX = 160;
const GROUP_LABEL_MAX = 300;

function clipVarchar(value, max) {
  if (value == null || value === '') return null;
  const s = String(value);
  return s.length <= max ? s : s.slice(0, max);
}

function parseInstanceLabel(raw, fallback) {
  if (raw === undefined || raw === null) {
    return fallback ?? null;
  }
  const label = String(raw).trim();
  if (!label) {
    return {
      errorCode: 'INSTANCE_LABEL_INVALID',
      message: 'Indique una etiqueta de instancia (zona)',
    };
  }
  if (label.length > INSTANCE_LABEL_MAX) {
    return {
      errorCode: 'INSTANCE_LABEL_INVALID',
      message: `La etiqueta no puede superar ${INSTANCE_LABEL_MAX} caracteres`,
    };
  }
  return label;
}

async function suggestNextInstanceLabel(projectId, _catalogItemId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT COUNT(*)::int AS n FROM project_item_bundles WHERE project_id = $1`,
    [projectId]
  );
  const n = (rows[0]?.n || 0) + 1;
  return `ZONA ${n}`;
}

async function resolveDefaultApplyAdjustment(client, categoryId) {
  if (!categoryId) return true;
  const { rows } = await client.query(
    `SELECT default_apply_adjustment FROM catalog_categories WHERE id = $1`,
    [categoryId]
  );
  return rows[0]?.default_apply_adjustment !== false;
}

async function resolveKitLinesForMarket(client, lines, market, { preserveOverrides = false } = {}) {
  const included = (lines || []).filter((l) => l.included !== false && l.catalogItemId);
  const out = [];
  for (const line of included) {
    const { rows: catRows } = await client.query(`SELECT * FROM catalog_items WHERE id = $1`, [
      line.catalogItemId,
    ]);
    const cat = catRows[0];
    if (!cat) continue;
    let price = resolveUnitPrice(cat, market);
    if (line.unitPrice != null && Number.isFinite(Number(line.unitPrice))) {
      price = Number(line.unitPrice);
    }
    out.push({ ...line, unitPrice: price });
  }
  return out;
}

async function insertBundleComponents(client, { projectId, userId, bundleId, lines, startSortOrder, market, actorRole }) {
  let sortOrder = startSortOrder;
  const componentIds = [];
  const m = market || 'NACIONAL';
  const isCommercial = actorRole === 'COMERCIAL';
  for (const line of lines) {
    const { rows: compRows } = await client.query(
      `SELECT * FROM catalog_items WHERE id = $1 AND active = true`,
      [line.catalogItemId]
    );
    const comp = compRows[0];
    if (!comp) {
      return { errorCode: 'INVALID_COMPONENT', message: 'Componente de catálogo no válido' };
    }
    const cQty = Math.max(0.001, Number(line.qty) || 0);
    const resolved = resolveUnitPrice(comp, m);
    const cPrice =
      line.unitPrice != null && Number.isFinite(Number(line.unitPrice))
        ? Number(line.unitPrice)
        : resolved;
    let priceStatus = 'APPROVED';
    let approvedUnitPrice = cPrice;
    if (isCommercial) {
      approvedUnitPrice =
        line.approvedUnitPrice != null && Number.isFinite(Number(line.approvedUnitPrice))
          ? Number(line.approvedUnitPrice)
          : resolved;
      priceStatus = pricesDiffer(cPrice, approvedUnitPrice) ? 'PENDING' : 'APPROVED';
    }
    const groupSortRaw = Number(line.componentGroupSort);
    const groupSort = Number.isFinite(groupSortRaw)
      ? Math.round(groupSortRaw * 10000) / 10000
      : 0;
    const { rows: compIns } = await client.query(
      `INSERT INTO project_items
        (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
         qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by,
         bundle_id, is_bundle_header, is_bundle_component,
         component_group_key, component_group_label, component_group_sort,
         price_status, approved_unit_price)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, false, $12, $12, $13, false, true, $14, $15, $16, $17, $18)
       RETURNING id`,
      [
        projectId,
        comp.id,
        clipVarchar(comp.codigo, 50),
        clipVarchar(comp.descripcion, 300) || comp.descripcion,
        clipVarchar(comp.unidad, 30) || 'UND',
        comp.tipo,
        cPrice,
        resolved,
        cQty,
        sortOrder++,
        comp.category_id,
        userId,
        bundleId,
        clipVarchar(line.componentGroupKey || 'template', GROUP_KEY_MAX) || 'template',
        clipVarchar(line.componentGroupLabel, GROUP_LABEL_MAX),
        groupSort,
        priceStatus,
        approvedUnitPrice,
      ]
    );
    componentIds.push(compIns[0].id);
  }
  return { componentIds, nextSortOrder: sortOrder };
}

/** Deja cada KIT en un bloque contiguo (cabecera + componentes) para que no se intercalen conjuntos. */
async function resequenceProjectItems(client, projectId) {
  const { rows } = await client.query(
    `SELECT id, bundle_id, is_bundle_header, is_bundle_component, sort_order, created_at
     FROM project_items WHERE project_id = $1
     ORDER BY sort_order ASC, created_at ASC`,
    [projectId]
  );
  const compsBy = new Map();
  for (const r of rows) {
    if (!r.is_bundle_component || !r.bundle_id) continue;
    if (!compsBy.has(r.bundle_id)) compsBy.set(r.bundle_id, []);
    compsBy.get(r.bundle_id).push(r);
  }
  const emitted = new Set();
  const updates = [];
  let n = 0;
  for (const row of rows) {
    if (row.is_bundle_component) continue;
    if (row.is_bundle_header && row.bundle_id) {
      if (emitted.has(row.bundle_id)) continue;
      emitted.add(row.bundle_id);
      updates.push({ id: row.id, sort: n++ });
      const list = compsBy.get(row.bundle_id) || [];
      list.sort((a, b) => Number(a.sort_order) - Number(b.sort_order) || String(a.id).localeCompare(String(b.id)));
      for (const c of list) updates.push({ id: c.id, sort: n++ });
    } else {
      updates.push({ id: row.id, sort: n++ });
    }
  }
  for (const [bid, list] of compsBy) {
    if (emitted.has(bid)) continue;
    list.sort((a, b) => Number(a.sort_order) - Number(b.sort_order));
    for (const c of list) updates.push({ id: c.id, sort: n++ });
  }
  for (const u of updates) {
    await client.query(`UPDATE project_items SET sort_order = $1 WHERE id = $2 AND project_id = $3`, [
      u.sort,
      u.id,
      projectId,
    ]);
  }
}

function mapCompRowToLine(r, { fromTemplate }) {
  return {
    lineId: r.id,
    catalogItemId: r.catalog_item_id,
    codigo: r.codigo,
    descripcion: r.descripcion,
    unidad: r.unidad,
    tipo: r.tipo,
    unitPrice: r.unit_price != null ? Number(r.unit_price) : 0,
    qty: r.qty != null ? Number(r.qty) : 1,
    included: true,
    fromTemplate,
    componentGroupKey: r.component_group_key || 'template',
    componentGroupLabel: r.component_group_label || null,
    componentGroupSort: r.component_group_sort != null ? Number(r.component_group_sort) : 0,
  };
}

function isTemplateGroupRow(r) {
  const key = r.component_group_key || 'template';
  // Plantilla BOM: template / fixed / opt:* / nested:* (no extras ni telemetría)
  if (key === 'telemetry' || key.startsWith('extra-') || key.startsWith('imp-')) return false;
  if (key === 'template' || key === 'fixed') return true;
  if (key.startsWith('opt:') || key.startsWith('nested:')) return true;
  const sort = Number(r.component_group_sort) || 0;
  return key === 'template' && sort === 0;
}

/** nested:{id} | nested:{root}/{inner} */
function parseNestedGroupKey(key) {
  const k = String(key || '');
  if (!k.startsWith('nested:')) return null;
  const rest = k.slice('nested:'.length);
  if (rest.includes('/')) {
    const [rootId, nestId] = rest.split('/');
    return { rootId, nestId };
  }
  return { rootId: rest, nestId: rest };
}

function rowCoversNestedKit(compRows, kitId, kitCodigo) {
  if (!kitId && !kitCodigo) return false;
  return (compRows || []).some((r) => {
    const g = String(r.component_group_key || '');
    if (!g.startsWith('nested:')) return false;
    if (kitId && (g === `nested:${kitId}` || g.startsWith(`nested:${kitId}/`) || g.endsWith(`/${kitId}`))) {
      return true;
    }
    if (kitCodigo && (g === `nested:${kitCodigo}` || g.startsWith(`nested:${kitCodigo}/`))) {
      return true;
    }
    return false;
  });
}

/** Precio unitario de cabecera INSTALL = (principal × qty + dependencias) / qty. */
function installHeaderUnitPrice(principalUnit, qty, componentsTotal) {
  const q = Math.max(0.001, Number(qty) || 1);
  const principal = Number(principalUnit) || 0;
  const comps = Number(componentsTotal) || 0;
  const total = Math.round((principal * q + comps) * 100) / 100;
  return Math.round((total / q) * 100) / 100;
}

async function recalcInstallBundleHeaderTotals(client, bundleId) {
  const q = client.query.bind(client);
  const { rows: headerRows } = await q(
    `SELECT id, qty, unit_price, official_unit_price, approved_unit_price
     FROM project_items
     WHERE bundle_id = $1 AND is_bundle_header = true`,
    [bundleId]
  );
  const header = headerRows[0];
  if (!header) return { gross: 0, net: 0, discountPct: 0 };

  const { rows: comps } = await q(
    `SELECT unit_price, qty FROM project_items
     WHERE bundle_id = $1 AND is_bundle_component = true`,
    [bundleId]
  );
  const componentsTotal = computeLinesTotal(
    comps.map((c) => ({ qty: c.qty, unitPrice: c.unit_price, included: true }))
  );
  const qty = Math.max(0.001, Number(header.qty) || 1);
  // approved_unit_price guarda el precio del principal; unit_price de cabecera es el conjunto.
  const principal =
    header.approved_unit_price != null
      ? Number(header.approved_unit_price)
      : header.official_unit_price != null
        ? Number(header.official_unit_price)
        : Number(header.unit_price) || 0;
  const officialPrincipal =
    header.official_unit_price != null ? Number(header.official_unit_price) : principal;
  const net = installHeaderUnitPrice(principal, qty, componentsTotal);
  const gross = installHeaderUnitPrice(officialPrincipal, qty, componentsTotal);

  await q(
    `UPDATE project_item_bundles SET unit_price = $1, discount_pct = 0, updated_at = NOW() WHERE id = $2`,
    [net, bundleId]
  );
  // official_unit_price y approved_unit_price siguen siendo el precio del principal,
  // para que un recálculo posterior no tome el total del conjunto como precio base.
  await q(
    `UPDATE project_items
     SET unit_price = $1, official_unit_price = $2, approved_unit_price = $3, updated_at = NOW()
     WHERE id = $4`,
    [net, officialPrincipal, principal, header.id]
  );
  return { gross, net, discountPct: 0, principalUnitPrice: principal };
}

async function recalcBundleHeaderTotals(client, bundleId, { discountPct } = {}) {
  const q = client.query.bind(client);
  const { rows: kindRows } = await q(
    `SELECT bundle_kind, discount_pct FROM project_item_bundles WHERE id = $1`,
    [bundleId]
  );
  if (kindRows[0]?.bundle_kind === 'INSTALL') {
    return recalcInstallBundleHeaderTotals(client, bundleId);
  }
  const { rows: comps } = await q(
    `SELECT unit_price, qty FROM project_items
     WHERE bundle_id = $1 AND is_bundle_component = true`,
    [bundleId]
  );
  const gross = computeLinesTotal(
    comps.map((c) => ({ qty: c.qty, unitPrice: c.unit_price, included: true }))
  );
  const pct =
    discountPct !== undefined
      ? normalizeKitDiscountPct(discountPct)
      : Number(kindRows[0]?.discount_pct || 0);
  const { net, discountPct: d } = applyKitDiscount(gross, pct);
  await q(
    `UPDATE project_item_bundles SET unit_price = $1, discount_pct = $2, updated_at = NOW() WHERE id = $3`,
    [net, d, bundleId]
  );
  await q(
    `UPDATE project_items
     SET unit_price = $1, official_unit_price = $2, updated_at = NOW()
     WHERE bundle_id = $3 AND is_bundle_header = true`,
    [net, gross, bundleId]
  );
  return { gross, net, discountPct: d };
}

/**
 * Carga datos del conjunto para edición en presupuesto.
 */
async function fetchBundleEditPayload(projectId, bundleId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows: bundleRows } = await q(
    `SELECT b.*, i.codigo, i.descripcion AS kit_descripcion, i.unidad, i.tipo
     FROM project_item_bundles b
     LEFT JOIN catalog_items i ON i.id = b.catalog_item_id
     WHERE b.id = $1 AND b.project_id = $2`,
    [bundleId, projectId]
  );
  const bundle = bundleRows[0];
  if (!bundle) return null;

  const kitMeta = bundle.catalog_item_id
    ? await fetchItemWithCategory(bundle.catalog_item_id, client)
    : null;

  const deps = bundle.catalog_item_id
    ? await fetchDirectDependencies(bundle.catalog_item_id, client)
    : [];

  const mainQty = bundle.qty != null ? Number(bundle.qty) : 1;

  const { rows: compRows } = await q(
    `SELECT * FROM project_items
     WHERE bundle_id = $1 AND is_bundle_component = true AND project_id = $2
     ORDER BY component_group_sort ASC, sort_order ASC, created_at ASC`,
    [bundleId, projectId]
  );

  const templateRows = compRows.filter(isTemplateGroupRow);
  const extraRows = compRows.filter((r) => !isTemplateGroupRow(r));
  const lines = [];
  const usedTemplateRowIds = new Set();

  const isBuilderDep = String(kitMeta?.kit_config_mode || '').toUpperCase() === 'BUILDER';
  for (const dep of deps) {
    const role = dep.role || 'OPTION';
    const hasNestedExpansion = rowCoversNestedKit(compRows, dep.childItemId, dep.child?.codigo);
    const existing = templateRows.find(
      (r) => r.catalog_item_id === dep.childItemId && !usedTemplateRowIds.has(r.id)
    );

    // FIXED KIT ya expandido en hojas nested:* → no línea opaca
    if (hasNestedExpansion && dep.child?.isKit && role === 'FIXED') {
      continue;
    }

    const optionGroupSelection =
      String(dep.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE';

    // OPTION KIT: stub (radio o multi); included si hay hojas / fila previa
    if (dep.child?.isKit && role === 'OPTION' && isBuilderDep) {
      if (existing) usedTemplateRowIds.add(existing.id);
      const selected = hasNestedExpansion || (existing && existing.included !== false);
      lines.push({
        catalogItemId: dep.childItemId,
        codigo: dep.child?.codigo || existing?.codigo || '',
        descripcion: dep.child?.descripcion || existing?.descripcion || '',
        unidad: dep.child?.unidad || existing?.unidad || 'UND',
        tipo: dep.child?.tipo || existing?.tipo || 'ACTIVO',
        unitPrice: 0,
        qtyPerMain: Number(dep.qty) || 1,
        qty: Math.round(Number(dep.qty) * mainQty * 1000) / 1000,
        included: Boolean(selected),
        fromTemplate: true,
        depRole: 'OPTION',
        optionGroupKey: dep.optionGroupKey || null,
        optionGroupLabel: dep.optionGroupLabel || null,
        optionGroupSort: Number(dep.optionGroupSort) || 0,
        optionGroupSelection,
        isNestedKit: true,
        nestedConfigured: Boolean(hasNestedExpansion),
        nestedBlockStub: Boolean(hasNestedExpansion),
        componentGroupKey: dep.optionGroupKey ? `opt:${dep.optionGroupKey}` : 'template',
        componentGroupLabel: dep.optionGroupLabel || dep.optionGroupKey || null,
        componentGroupSort: 10 + (Number(dep.optionGroupSort) || 0),
      });
      continue;
    }

    if (existing) {
      usedTemplateRowIds.add(existing.id);
      const mapped = mapCompRowToLine(existing, { fromTemplate: true });
      if (isBuilderDep && role === 'OPTION') {
        mapped.depRole = 'OPTION';
        mapped.optionGroupKey = dep.optionGroupKey || null;
        mapped.optionGroupLabel = dep.optionGroupLabel || null;
        mapped.optionGroupSort = Number(dep.optionGroupSort) || 0;
        mapped.optionGroupSelection = optionGroupSelection;
      } else if (isBuilderDep && role === 'FIXED') {
        mapped.depRole = 'FIXED';
      }
      lines.push(mapped);
    } else {
      lines.push({
        catalogItemId: dep.childItemId,
        codigo: dep.child?.codigo || '',
        descripcion: dep.child?.descripcion || '',
        unidad: dep.child?.unidad || 'UND',
        tipo: dep.child?.tipo || 'ACTIVO',
        unitPrice: dep.child?.unitPrice != null ? Number(dep.child.unitPrice) : 0,
        qtyPerMain: Number(dep.qty) || 1,
        qty: Math.round(Number(dep.qty) * mainQty * 1000) / 1000,
        included: isBuilderDep && role === 'FIXED',
        fromTemplate: true,
        depRole: role,
        optionGroupKey: dep.optionGroupKey || null,
        optionGroupLabel: dep.optionGroupLabel || null,
        optionGroupSort: Number(dep.optionGroupSort) || 0,
        optionGroupSelection: role === 'OPTION' ? optionGroupSelection : 'SINGLE',
        componentGroupKey:
          isBuilderDep && role === 'OPTION' && dep.optionGroupKey
            ? `opt:${dep.optionGroupKey}`
            : isBuilderDep && role === 'FIXED'
              ? 'fixed'
              : 'template',
        componentGroupLabel:
          isBuilderDep && role === 'OPTION'
            ? dep.optionGroupLabel || dep.optionGroupKey
            : isBuilderDep && role === 'FIXED'
              ? 'Equipos fijos'
              : null,
        componentGroupSort:
          isBuilderDep && role === 'FIXED'
            ? 0
            : isBuilderDep && role === 'OPTION'
              ? 10 + (Number(dep.optionGroupSort) || 0)
              : 0,
      });
    }
  }

  for (const r of templateRows) {
    if (usedTemplateRowIds.has(r.id)) continue;
    lines.push(mapCompRowToLine(r, { fromTemplate: true }));
  }

  for (const r of extraRows) {
    lines.push(mapCompRowToLine(r, { fromTemplate: false }));
  }

  lines.sort((a, b) => {
    const ga = Number(a.componentGroupSort) || 0;
    const gb = Number(b.componentGroupSort) || 0;
    if (ga !== gb) return ga - gb;
    return String(a.codigo || '').localeCompare(String(b.codigo || ''));
  });

  const mode =
    kitMeta && String(kitMeta.kit_config_mode || '').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';

  // Marcar líneas plantilla que siguen siendo KIT (sin expandir) para reconfigurar
  const catKitCache = new Map();
  async function isKitItem(id) {
    if (!id) return false;
    if (catKitCache.has(id)) return catKitCache.get(id);
    const { rows: catRows } = await q(
      `SELECT c.is_kit_category FROM catalog_items i
       JOIN catalog_categories c ON c.id = i.category_id WHERE i.id = $1`,
      [id]
    );
    const v = catRows[0]?.is_kit_category === true;
    catKitCache.set(id, v);
    return v;
  }
  const itemMetaCache = new Map();
  async function itemMeta(id) {
    if (!id) return null;
    if (itemMetaCache.has(id)) return itemMetaCache.get(id);
    const meta = await fetchItemWithCategory(id, client);
    itemMetaCache.set(id, meta);
    return meta;
  }

  const enrichedLines = [];
  for (const line of lines) {
    const groupKey = String(line.componentGroupKey || '');
    const nestParsed = parseNestedGroupKey(groupKey);
    const isNestedLeaf = Boolean(nestParsed);
    let isNestedKit = line.isNestedKit === true;
    if (line.catalogItemId && !isNestedLeaf && line.nestedBlockStub !== true) {
      isNestedKit = await isKitItem(line.catalogItemId);
    }
    const nestId = nestParsed?.nestId || null;
    const rootId = nestParsed?.rootId || null;
    const dep = deps.find((d) => d.childItemId === line.catalogItemId);
    const rootDep = rootId
      ? deps.find((d) => d.childItemId === rootId || d.child?.codigo === rootId)
      : null;
    const nestMeta = nestId ? await itemMeta(nestId) : null;
    const rootMeta = rootId && rootId !== nestId ? await itemMeta(rootId) : null;
    const nestedParentCodigo = nestMeta?.codigo || line.nestedParentCodigo || null;
    const nestedParentDescripcion = nestMeta?.descripcion || line.nestedParentDescripcion || null;
    const nestedRootParentCodigo = rootMeta?.codigo || rootDep?.child?.codigo || null;
    const nestedRootParentDescripcion = rootMeta?.descripcion || rootDep?.child?.descripcion || null;
    const isDeep = Boolean(rootId && nestId && rootId !== nestId);
    const nestedLabel = isNestedLeaf
      ? isDeep
        ? `Anidado — ${nestedRootParentCodigo || 'PF'} › ${nestedParentCodigo || 'PF'}${
            nestedParentDescripcion ? ` — ${nestedParentDescripcion}` : ''
          }`
        : nestedParentCodigo && nestedParentDescripcion
          ? `Anidado — ${nestedParentCodigo} — ${nestedParentDescripcion}`
          : `Anidado — ${nestedParentCodigo || nestedParentDescripcion || 'PF'}`
      : line.componentGroupLabel || null;
    const hasLeavesForThis =
      isNestedKit && rowCoversNestedKit(compRows, line.catalogItemId, line.codigo);
    const keepOptionStub = line.nestedBlockStub === true || (line.depRole === 'OPTION' && isNestedKit);
    enrichedLines.push({
      ...line,
      isNestedKit: keepOptionStub ? true : isNestedKit && !hasLeavesForThis,
      nestedConfigured:
        isNestedLeaf ||
        hasLeavesForThis ||
        line.nestedConfigured === true ||
        line.nestedBlockStub === true,
      nestedBlockStub: keepOptionStub ? line.nestedBlockStub === true || hasLeavesForThis : false,
      nestedParentId: nestId || line.nestedParentId || null,
      nestedParentCodigo: nestedParentCodigo || line.nestedParentCodigo || null,
      nestedParentDescripcion: nestedParentDescripcion || line.nestedParentDescripcion || null,
      nestedRootParentId: isNestedLeaf ? rootId : line.nestedRootParentId || null,
      nestedRootParentCodigo: isNestedLeaf
        ? nestedRootParentCodigo || nestedParentCodigo
        : line.nestedRootParentCodigo || null,
      nestedRootParentDescripcion: isNestedLeaf
        ? nestedRootParentDescripcion || nestedParentDescripcion
        : line.nestedRootParentDescripcion || null,
      nestedParentOptionGroupKey: isNestedLeaf
        ? rootDep?.optionGroupKey || line.nestedParentOptionGroupKey || null
        : line.nestedParentOptionGroupKey || null,
      nestedDepth: isNestedLeaf ? (isDeep ? 2 : 1) : line.nestedDepth || null,
      componentGroupLabel: isNestedLeaf
        ? nestedLabel || line.componentGroupLabel
        : line.componentGroupLabel,
      nestedDefault: false,
      depRole: keepOptionStub
        ? 'OPTION'
        : isNestedLeaf
          ? 'FIXED'
          : dep?.role || line.depRole || (mode === 'BUILDER' ? 'OPTION' : 'OPTION'),
      optionGroupKey: keepOptionStub
        ? line.optionGroupKey || dep?.optionGroupKey || null
        : isNestedLeaf
          ? null
          : dep?.optionGroupKey || line.optionGroupKey || null,
      optionGroupLabel: keepOptionStub
        ? line.optionGroupLabel || dep?.optionGroupLabel || null
        : isNestedLeaf
          ? null
          : dep?.optionGroupLabel || line.optionGroupLabel || null,
      optionGroupSelection: keepOptionStub
        ? String(line.optionGroupSelection || dep?.optionGroupSelection || 'SINGLE').toUpperCase() ===
          'MULTI'
          ? 'MULTI'
          : 'SINGLE'
        : isNestedLeaf
          ? undefined
          : String(dep?.optionGroupSelection || line.optionGroupSelection || 'SINGLE').toUpperCase() ===
              'MULTI'
            ? 'MULTI'
            : 'SINGLE',
    });
  }

  // Expandir con defaults cualquier KIT opaco que quede (edición sin reconfigurar a mano)
  const { rows: projM } = await q(`SELECT quotation_market FROM projects WHERE id = $1`, [projectId]);
  const market = projM[0]?.quotation_market || 'NACIONAL';
  const finalLines = await expandIncludedNestedDefaults(enrichedLines, mainQty, client, {
    market,
  });

  return {
    bundleId: bundle.id,
    catalogItemId: bundle.catalog_item_id,
    rootKitId: bundle.catalog_item_id,
    codigo: bundle.codigo || '',
    kitBaseDesc: bundle.kit_descripcion || '',
    descripcion: bundle.kit_descripcion || bundle.display_name,
    unidad: bundle.unidad || 'UND',
    tipo: bundle.tipo || 'ACTIVO',
    kitConfigMode: mode,
    instanceLabel: bundle.instance_label,
    displayName: bundle.display_name,
    mainQty: bundle.qty != null ? Number(bundle.qty) : 1,
    unitPrice: bundle.unit_price != null ? Number(bundle.unit_price) : 0,
    discountPct: bundle.discount_pct != null ? Number(bundle.discount_pct) : 0,
    telemetryEnabled: bundle.telemetry_enabled === true,
    lines: finalLines,
  };
}

/**
 * @param {import('pg').PoolClient} client
 */
async function createProjectBundle(
  client,
  { projectId, userId, catalogItemId, instanceLabel, displayName, qty, lines, discountPct, telemetryEnabled, ip, actorRole }
) {
  const kit = await fetchItemWithCategory(catalogItemId, client);
  if (!kit?.is_kit_category) {
    return { errorCode: 'NOT_KIT_ITEM', message: 'El ítem no es un producto final (KIT)' };
  }

  const catalogDeps = await fetchDirectDependencies(catalogItemId, client);
  const selectionCheck = validateKitSelection(
    { kit_config_mode: kit.kit_config_mode },
    lines,
    catalogDeps
  );
  if (!selectionCheck.ok) {
    return { errorCode: selectionCheck.code, message: selectionCheck.message };
  }

  const telemetry = await prepareBundleTelemetry(client, lines, telemetryEnabled, actorRole);
  if (telemetry.errorCode) return telemetry;

  const market = await getProjectQuotationMarket(projectId, client);
  const included = await resolveKitLinesForMarket(client, telemetry.lines, market, { preserveOverrides: true });

  const nestedBlock = await assertNoOpaqueNestedKits(client, included);
  if (nestedBlock) return nestedBlock;

  const parsedLabel = parseInstanceLabel(instanceLabel, 'ZONA 1');
  if (typeof parsedLabel === 'object' && parsedLabel.errorCode) return parsedLabel;
  const label = parsedLabel;
  const kitBase = String(kit.descripcion || '').trim();
  const name = buildDisplayName(kitBase, label);
  const bundleQty = Math.max(0.001, Number(qty) || 1);
  const discount = normalizeKitDiscountPct(discountPct);
  const { net: unitPrice } = applyKitDiscount(computeLinesTotal(included), discount);

  const { rows: bundleSort } = await client.query(
    `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_item_bundles WHERE project_id = $1`,
    [projectId]
  );

  const { rows: bundleIns } = await client.query(
    `INSERT INTO project_item_bundles
      (project_id, catalog_item_id, instance_label, display_name, unit_price, discount_pct, qty, sort_order, created_by, telemetry_enabled)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING *`,
    [projectId, catalogItemId, label, name, unitPrice, discount, bundleQty, bundleSort[0].n, userId, telemetry.enabled]
  );
  const bundle = bundleIns[0];

  const { rows: lineSort } = await client.query(
    `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_items WHERE project_id = $1`,
    [projectId]
  );
  let sortOrder = lineSort[0].n;
  const applyAdjustment = await resolveDefaultApplyAdjustment(client, kit.category_id);
  const listPrice = resolveUnitPrice(kit, market);

  const { rows: headerIns } = await client.query(
    `INSERT INTO project_items
      (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
       qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by,
       bundle_id, is_bundle_header, is_bundle_component)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, $12, $13, $13, $14, true, false)
     RETURNING id`,
    [
      projectId,
      catalogItemId,
      kit.codigo,
      name,
      kit.unidad,
      kit.tipo,
      unitPrice,
      listPrice,
      bundleQty,
      sortOrder++,
      kit.category_id,
      applyAdjustment,
      userId,
      bundle.id,
    ]
  );

  const componentIds = [];
  const sortedIncluded = [...included].sort((a, b) => {
    const ga = Number(a.componentGroupSort) || 0;
    const gb = Number(b.componentGroupSort) || 0;
    if (ga !== gb) return ga - gb;
    return String(a.codigo || '').localeCompare(String(b.codigo || ''));
  });
  const compResult = await insertBundleComponents(client, {
    projectId,
    userId,
    bundleId: bundle.id,
    lines: sortedIncluded,
    startSortOrder: sortOrder,
    market,
    actorRole,
  });
  if (compResult.errorCode) return compResult;
  componentIds.push(...compResult.componentIds);

  await resequenceProjectItems(client, projectId);
  const totals = await recalcBundleHeaderTotals(client, bundle.id, { discountPct: discount });

  logAuditEvent({
    projectId,
    eventType: 'BUDGET_BUNDLE_ADD',
    actorId: userId,
    prevData: null,
    newData: {
      bundleId: bundle.id,
      displayName: name,
      instanceLabel: label,
      unitPrice: totals.net,
      discountPct: totals.discountPct,
      componentCount: componentIds.length,
    },
    ip,
  });

  return {
    bundleId: bundle.id,
    headerItemId: headerIns[0].id,
    componentItemIds: componentIds,
    displayName: name,
    unitPrice: totals.net,
    discountPct: totals.discountPct,
  };
}

/**
 * Actualiza instancia KIT en presupuesto (componentes, nombre, precio).
 */
async function updateProjectBundle(
  client,
  { projectId, userId, bundleId, instanceLabel, displayName, qty, lines, discountPct, telemetryEnabled, ip, preservePriceOverrides = true, actorRole }
) {
  const { rows: bundleRows } = await client.query(
    `SELECT b.*, i.descripcion AS kit_descripcion, i.codigo AS kit_codigo, i.unidad, i.tipo,
            i.kit_config_mode
     FROM project_item_bundles b
     LEFT JOIN catalog_items i ON i.id = b.catalog_item_id
     WHERE b.id = $1 AND b.project_id = $2`,
    [bundleId, projectId]
  );
  const bundle = bundleRows[0];
  if (!bundle) {
    return { errorCode: 'NOT_FOUND', message: 'Conjunto no encontrado' };
  }

  if (bundle.catalog_item_id) {
    const catalogDeps = await fetchDirectDependencies(bundle.catalog_item_id, client);
    const selectionCheck = validateKitSelection(
      { kit_config_mode: bundle.kit_config_mode },
      lines,
      catalogDeps
    );
    if (!selectionCheck.ok) {
      return { errorCode: selectionCheck.code, message: selectionCheck.message };
    }
  }

  const telemetry = await prepareBundleTelemetry(client, lines, telemetryEnabled, actorRole);
  if (telemetry.errorCode) return telemetry;

  const market = await getProjectQuotationMarket(projectId, client);
  const { rows: existingComps } = await client.query(
    `SELECT catalog_item_id, unit_price, approved_unit_price FROM project_items
     WHERE bundle_id = $1 AND is_bundle_component = true AND project_id = $2`,
    [bundleId, projectId]
  );
  const existingMetaByCat = new Map();
  for (const r of existingComps) {
    if (r.catalog_item_id && !existingMetaByCat.has(r.catalog_item_id)) {
      existingMetaByCat.set(r.catalog_item_id, {
        unitPrice: Number(r.unit_price),
        approvedUnitPrice:
          r.approved_unit_price != null ? Number(r.approved_unit_price) : Number(r.unit_price),
      });
    }
  }
  const linesWithPrices = (telemetry.lines || []).map((line) => {
    const prev = existingMetaByCat.get(line.catalogItemId);
    const next = { ...line };
    if (next.unitPrice == null && prev != null && Number.isFinite(prev.unitPrice)) {
      next.unitPrice = prev.unitPrice;
    }
    if (prev != null) next.approvedUnitPrice = prev.approvedUnitPrice;
    return next;
  });
  const included = await resolveKitLinesForMarket(client, linesWithPrices, market, {
    preserveOverrides: preservePriceOverrides,
  });

  const nestedBlock = await assertNoOpaqueNestedKits(client, included);
  if (nestedBlock) return nestedBlock;

  const parsedLabel = parseInstanceLabel(instanceLabel, bundle.instance_label || 'ZONA 1');
  if (typeof parsedLabel === 'object' && parsedLabel.errorCode) return parsedLabel;
  const label = parsedLabel;
  const kitBase = String(bundle.kit_descripcion || '').trim();
  const name = buildDisplayName(kitBase, label);
  const bundleQty = Math.max(0.001, Number(qty) || Number(bundle.qty) || 1);
  const discount =
    discountPct !== undefined ? normalizeKitDiscountPct(discountPct) : Number(bundle.discount_pct || 0);

  const { rows: headerRows } = await client.query(
    `SELECT id, sort_order FROM project_items
     WHERE bundle_id = $1 AND is_bundle_header = true AND project_id = $2`,
    [bundleId, projectId]
  );
  const header = headerRows[0];
  if (!header) {
    return { errorCode: 'NOT_FOUND', message: 'Cabecera del conjunto no encontrada' };
  }

  await client.query(`DELETE FROM project_items WHERE bundle_id = $1 AND is_bundle_component = true`, [
    bundleId,
  ]);

  const sortedIncluded = [...included].sort((a, b) => {
    const ga = Number(a.componentGroupSort) || 0;
    const gb = Number(b.componentGroupSort) || 0;
    if (ga !== gb) return ga - gb;
    return String(a.codigo || '').localeCompare(String(b.codigo || ''));
  });

  let sortOrder = Number(header.sort_order) + 1;
  const compResult = await insertBundleComponents(client, {
    projectId,
    userId,
    bundleId,
    lines: sortedIncluded,
    startSortOrder: sortOrder,
    market,
    actorRole,
  });
  if (compResult.errorCode) return compResult;

  await resequenceProjectItems(client, projectId);

  await client.query(
    `UPDATE project_item_bundles SET
       instance_label = $1, display_name = $2, qty = $3, telemetry_enabled = $4, updated_at = NOW()
     WHERE id = $5`,
    [label, name, bundleQty, telemetry.enabled, bundleId]
  );

  await client.query(
    `UPDATE project_items SET
       descripcion = $1, qty = $2, updated_at = NOW(), updated_by = $3
     WHERE id = $4`,
    [name, bundleQty, userId, header.id]
  );

  const totals = await recalcBundleHeaderTotals(client, bundleId, { discountPct: discount });

  logAuditEvent({
    projectId,
    eventType: 'BUDGET_BUNDLE_UPDATE',
    actorId: userId,
    prevData: { bundleId, displayName: bundle.display_name },
    newData: {
      bundleId,
      displayName: name,
      instanceLabel: label,
      unitPrice: totals.net,
      discountPct: totals.discountPct,
      componentCount: compResult.componentIds.length,
    },
    ip,
  });

  return {
    bundleId,
    headerItemId: header.id,
    componentItemIds: compResult.componentIds,
    displayName: name,
    unitPrice: totals.net,
    discountPct: totals.discountPct,
  };
}

async function deleteBundleByItemId(client, projectId, itemId) {
  const { rows } = await client.query(
    `SELECT bundle_id, is_bundle_header, is_bundle_component FROM project_items
     WHERE id = $1 AND project_id = $2`,
    [itemId, projectId]
  );
  const row = rows[0];
  if (!row?.bundle_id) return { deletedBundle: false };
  await client.query(`DELETE FROM project_item_bundles WHERE id = $1 AND project_id = $2`, [
    row.bundle_id,
    projectId,
  ]);
  return { deletedBundle: true, bundleId: row.bundle_id };
}

module.exports = {
  suggestNextInstanceLabel,
  fetchBundleEditPayload,
  createProjectBundle,
  updateProjectBundle,
  deleteBundleByItemId,
  resequenceProjectItems,
  recalcBundleHeaderTotals,
  installHeaderUnitPrice,
};
