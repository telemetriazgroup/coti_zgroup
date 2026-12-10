/** Telemetría a nivel presupuesto: activar/resolver/persistir como conjunto TELEMETRY. */

const { pool } = require('../config/db');
const {
  TELEMETRY_GROUP_KEY,
  TELEMETRY_GROUP_LABEL,
  TELEMETRY_GROUP_SORT,
} = require('./telemetry');
const {
  fetchTemplateWithLines,
  resolveTemplateForBudget,
  computeProjectTelemetryContext,
} = require('./telemetryTemplate');
const { recalcBundleHeaderTotals } = require('./projectItemBundles');

function clip(value, max) {
  if (value == null || value === '') return null;
  const s = String(value);
  return s.length <= max ? s : s.slice(0, max);
}

/** Componentes TEL del presupuesto (bundle TELEMETRY o líneas planas legacy). */
const TEL_COMPONENTS_WHERE = `
  pi.project_id = $1
  AND pi.component_group_key = $2
  AND COALESCE(pi.is_bundle_header, false) = false
  AND (
    pi.is_bundle_component = true
    OR pi.bundle_id IS NULL
  )
`;

async function deleteProjectTelemetryItems(projectId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  // Conjuntos TELEMETRY (cascade a project_items vía FK)
  await q(`DELETE FROM project_item_bundles WHERE project_id = $1 AND bundle_kind = 'TELEMETRY'`, [
    projectId,
  ]);
  // Legacy: líneas TEL sueltas sin bundle
  await q(
    `DELETE FROM project_items
     WHERE project_id = $1 AND component_group_key = $2 AND bundle_id IS NULL`,
    [projectId, TELEMETRY_GROUP_KEY]
  );
}

async function insertTelemetryLines(projectId, lines, userId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);

  const included = (lines || []).filter((l) => l && l.included !== false);
  if (!included.length) return null;

  const { rows: bundleSort } = await q(
    `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_item_bundles WHERE project_id = $1`,
    [projectId]
  );

  const { rows: bundleIns } = await q(
    `INSERT INTO project_item_bundles
      (project_id, catalog_item_id, instance_label, display_name, unit_price, discount_pct, qty,
       sort_order, created_by, telemetry_enabled, bundle_kind)
     VALUES ($1, NULL, 'TEL', $2, 0, 0, 1, $3, $4, true, 'TELEMETRY')
     RETURNING *`,
    [projectId, TELEMETRY_GROUP_LABEL, bundleSort[0].n, userId || null]
  );
  const bundle = bundleIns[0];

  const { rows: maxSort } = await q(
    `SELECT COALESCE(MAX(sort_order), 0)::int AS m FROM project_items WHERE project_id = $1`,
    [projectId]
  );
  let sort = (maxSort[0]?.m || 0) + 1;

  await q(
    `INSERT INTO project_items
      (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price,
       official_unit_price, qty, is_custom, category_id, sort_order, apply_adjustment,
       bundle_id, is_bundle_header, is_bundle_component,
       created_by, updated_by)
     VALUES
      ($1, NULL, 'TEL', $2, 'UND', 'ACTIVO', 0, 0, 1, false, NULL, $3, true,
       $4, true, false, $5, $5)`,
    [projectId, TELEMETRY_GROUP_LABEL, sort++, bundle.id, userId || null]
  );

  for (const line of included) {
    const { rows: cat } = await q(
      `SELECT i.*, c.id AS cat_id
       FROM catalog_items i
       JOIN catalog_categories c ON c.id = i.category_id
       WHERE i.id = $1`,
      [line.catalogItemId]
    );
    const item = cat[0];
    if (!item) continue;
    const unitPrice = line.unitPrice != null ? Number(line.unitPrice) : Number(item.unit_price) || 0;
    const qty = Math.max(0.001, Number(line.qty) || 1);
    await q(
      `INSERT INTO project_items
        (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price,
         official_unit_price, qty, is_custom, category_id, sort_order, apply_adjustment,
         bundle_id, is_bundle_header, is_bundle_component,
         component_group_key, component_group_label, component_group_sort,
         created_by, updated_by)
       VALUES
        ($1,$2,$3,$4,$5,$6,$7,$7,$8,false,$9,$10,false,
         $11,false,true,
         $12,$13,$14,
         $15,$15)`,
      [
        projectId,
        line.catalogItemId,
        clip(item.codigo || line.codigo || '', 50),
        clip(item.descripcion || line.descripcion || '', 300),
        clip(item.unidad || line.unidad || 'UND', 30),
        item.tipo || line.tipo || 'ACTIVO',
        unitPrice,
        qty,
        item.category_id || item.cat_id,
        sort++,
        bundle.id,
        TELEMETRY_GROUP_KEY,
        TELEMETRY_GROUP_LABEL,
        TELEMETRY_GROUP_SORT,
        userId || null,
      ]
    );
  }

  await recalcBundleHeaderTotals(client || pool, bundle.id, { discountPct: 0 });
  return bundle.id;
}

/**
 * @param {string} projectId
 * @param {{ enabled: boolean, selectedOptionIds?: string[], lines?: Array<{catalogItemId, qty, included?}> }} opts
 * @param {string} userId
 */
async function setProjectTelemetry(projectId, opts, userId, client = null) {
  const own = !client;
  const c = client || (await pool.connect());
  try {
    if (own) await c.query('BEGIN');

    const enabled = opts.enabled === true;
    await c.query(
      `UPDATE projects SET telemetry_enabled = $1, updated_at = NOW() WHERE id = $2`,
      [enabled, projectId]
    );

    await deleteProjectTelemetryItems(projectId, c);

    const ctx = await computeProjectTelemetryContext(projectId, c);
    let outLines = [];

    if (enabled) {
      const template = await fetchTemplateWithLines(c);
      if (!template.lines.length) {
        const err = new Error(
          'No hay plantilla de telemetría. Un administrador debe configurarla en Telemetría.'
        );
        err.code = 'TELEMETRY_TEMPLATE_EMPTY';
        throw err;
      }

      const byId = new Map(template.lines.map((l) => [l.catalogItemId, l]));
      const customLines = Array.isArray(opts.lines) ? opts.lines : null;

      if (customLines && customLines.length) {
        const seen = new Set();
        for (const raw of customLines) {
          if (raw.included === false) continue;
          const id = raw.catalogItemId || raw.catalog_item_id;
          if (!id || !byId.has(id)) {
            const err = new Error('Ítem de telemetría no pertenece a la plantilla');
            err.code = 'TELEMETRY_LINE_INVALID';
            throw err;
          }
          if (seen.has(id)) continue;
          seen.add(id);
          const qty = Number(raw.qty);
          if (!Number.isFinite(qty) || qty < 0.001) {
            const err = new Error(`Cantidad inválida para ${byId.get(id).codigo || 'ítem TEL'}`);
            err.code = 'TELEMETRY_QTY';
            throw err;
          }
          const tpl = byId.get(id);
          outLines.push({
            catalogItemId: id,
            codigo: tpl.codigo,
            descripcion: tpl.descripcion,
            unidad: tpl.unidad,
            tipo: tpl.tipo,
            unitPrice: tpl.unitPrice,
            qty,
            included: true,
          });
        }

        // Como máximo una opción activa por grupo
        const byGroup = new Map();
        for (const line of outLines) {
          const tpl = byId.get(line.catalogItemId);
          if (tpl?.lineRole !== 'OPTION' || !tpl.optionGroupKey) continue;
          if (!byGroup.has(tpl.optionGroupKey)) byGroup.set(tpl.optionGroupKey, []);
          byGroup.get(tpl.optionGroupKey).push(tpl);
        }
        for (const [gKey, optsLines] of byGroup) {
          if (optsLines.length > 1) {
            const err = new Error(
              `Seleccione como máximo una opción en «${optsLines[0].optionGroupLabel || gKey}»`
            );
            err.code = 'TELEMETRY_GROUP_SELECT_ONE';
            throw err;
          }
        }

        if (!outLines.length) {
          const err = new Error('Debe activar al menos un ítem de telemetría');
          err.code = 'TELEMETRY_EMPTY_SELECTION';
          throw err;
        }
      } else {
        // Resolución automática (defaults) si no vienen líneas explícitas
        const resolved = await resolveTemplateForBudget(
          {
            equivalentQty: ctx.equivalentQty,
            zoneCount: ctx.zoneCount,
            selectedOptionIds: opts.selectedOptionIds || [],
          },
          c
        );
        outLines = resolved.lines || [];
        if (!outLines.length) {
          const err = new Error(
            'No hay líneas de telemetría para aplicar con la plantilla y el presupuesto actuales'
          );
          err.code = 'TELEMETRY_EMPTY_SELECTION';
          throw err;
        }
      }

      await insertTelemetryLines(projectId, outLines, userId, c);
    }

    if (own) await c.query('COMMIT');
    return {
      enabled,
      equivalentQty: ctx.equivalentQty,
      zoneCount: ctx.zoneCount,
      lines: outLines,
    };
  } catch (e) {
    if (own) await c.query('ROLLBACK');
    throw e;
  } finally {
    if (own) c.release();
  }
}

async function refreshProjectTelemetryQuantities(projectId, userId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(`SELECT telemetry_enabled FROM projects WHERE id = $1`, [projectId]);
  if (!rows[0] || rows[0].telemetry_enabled !== true) {
    return { enabled: false, refreshed: false };
  }

  const { rows: existing } = await q(
    `SELECT catalog_item_id, qty FROM project_items pi
     WHERE ${TEL_COMPONENTS_WHERE}
     ORDER BY pi.sort_order ASC`,
    [projectId, TELEMETRY_GROUP_KEY]
  );
  const lines = existing.map((r) => ({
    catalogItemId: r.catalog_item_id,
    qty: Number(r.qty) || 1,
    included: true,
  }));

  return setProjectTelemetry(projectId, { enabled: true, lines }, userId, client);
}

async function getProjectTelemetryState(projectId, client = null) {
  const ctx = await computeProjectTelemetryContext(projectId, client);
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT pi.*, ci.codigo AS cat_codigo
     FROM project_items pi
     LEFT JOIN catalog_items ci ON ci.id = pi.catalog_item_id
     WHERE ${TEL_COMPONENTS_WHERE}
     ORDER BY pi.sort_order ASC`,
    [projectId, TELEMETRY_GROUP_KEY]
  );
  const template = await fetchTemplateWithLines(client);
  return {
    enabled: ctx.enabled,
    equivalentQty: ctx.equivalentQty,
    zoneCount: ctx.zoneCount,
    template,
    items: rows.map((r) => ({
      id: r.id,
      catalogItemId: r.catalog_item_id,
      codigo: r.codigo,
      descripcion: r.descripcion,
      qty: Number(r.qty) || 0,
      unitPrice: Number(r.unit_price) || 0,
      subtotal: Number(r.subtotal) || 0,
    })),
  };
}

module.exports = {
  setProjectTelemetry,
  refreshProjectTelemetryQuantities,
  getProjectTelemetryState,
  deleteProjectTelemetryItems,
};
