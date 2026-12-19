/** Plantilla global de telemetría: FIXED ONE/EQUIV/ZONE + OPTION (con o sin default). */

const { pool } = require('../config/db');
const {
  TELEMETRY_GROUP_KEY,
  TELEMETRY_GROUP_LABEL,
  TELEMETRY_GROUP_SORT,
  sumEquivalentTelemetryQty,
  resolveTelemetryQty,
} = require('./telemetry');

async function ensureActiveTemplate(client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(`SELECT * FROM telemetry_template WHERE active IS TRUE LIMIT 1`);
  if (rows[0]) return rows[0];
  const { rows: ins } = await q(
    `INSERT INTO telemetry_template (active) VALUES (true) RETURNING *`
  );
  return ins[0];
}

function mapTemplateLine(row) {
  return {
    id: row.id,
    catalogItemId: row.catalog_item_id,
    codigo: row.codigo || '',
    descripcion: row.descripcion || '',
    unidad: row.unidad || 'UND',
    tipo: row.tipo || 'ACTIVO',
    unitPrice: row.unit_price != null ? Number(row.unit_price) : 0,
    lineRole: row.line_role || 'FIXED',
    qtyMode: row.qty_mode || 'ONE',
    optionGroupKey: row.option_group_key || null,
    optionGroupLabel: row.option_group_label || null,
    optionGroupSort: row.option_group_sort != null ? Number(row.option_group_sort) : 0,
    isDefault: row.is_default === true,
    optionGroupHasDefault:
      row.option_group_has_default == null ? true : row.option_group_has_default === true,
    sortOrder: row.sort_order != null ? Number(row.sort_order) : 0,
    active: row.active !== false,
  };
}

function normalizeQtyMode(raw, role) {
  if (role === 'OPTION') return 'ONE';
  const m = String(raw || 'ONE').toUpperCase();
  if (m === 'EQUIV' || m === 'ZONE') return m;
  return 'ONE';
}

async function fetchTemplateWithLines(client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const template = await ensureActiveTemplate(client);
  const { rows } = await q(
    `SELECT t.*, i.codigo, i.descripcion, i.unidad, i.tipo, i.unit_price, i.active AS item_active,
            c.is_telemetry_category
     FROM telemetry_template_lines t
     JOIN catalog_items i ON i.id = t.catalog_item_id
     JOIN catalog_categories c ON c.id = i.category_id
     WHERE t.template_id = $1 AND t.active IS TRUE
     ORDER BY t.option_group_sort ASC, t.sort_order ASC, i.codigo ASC`,
    [template.id]
  );
  return {
    id: template.id,
    active: template.active === true,
    updatedAt: template.updated_at,
    lines: rows.map(mapTemplateLine),
  };
}

async function assertTelCatalogItem(catalogItemId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT i.id, i.active, c.is_telemetry_category
     FROM catalog_items i
     JOIN catalog_categories c ON c.id = i.category_id
     WHERE i.id = $1`,
    [catalogItemId]
  );
  if (!rows[0] || rows[0].active === false) {
    const err = new Error('Ítem de telemetría no encontrado o inactivo');
    err.code = 'TELEMETRY_ITEM';
    throw err;
  }
  if (rows[0].is_telemetry_category !== true) {
    const err = new Error('La plantilla solo admite ítems de la categoría Telemetría');
    err.code = 'TELEMETRY_TEMPLATE_ITEM';
    throw err;
  }
  return rows[0];
}

/**
 * Reemplaza las líneas activas de la plantilla.
 * @param {Array} lines
 * @param {string} userId
 */
async function replaceTemplateLines(lines, userId, client = null) {
  const own = !client;
  const c = client || (await pool.connect());
  try {
    if (own) await c.query('BEGIN');
    const template = await ensureActiveTemplate(c);
    const list = Array.isArray(lines) ? lines : [];

    const groups = new Map();
    for (const line of list) {
      const role = String(line.lineRole || line.line_role || 'FIXED').toUpperCase();
      if (role !== 'OPTION') continue;
      const gKey = String(line.optionGroupKey || line.option_group_key || '').trim();
      if (!gKey) {
        const err = new Error('Cada opción de telemetría requiere optionGroupKey');
        err.code = 'TELEMETRY_TEMPLATE_GROUP';
        throw err;
      }
      if (!groups.has(gKey)) groups.set(gKey, []);
      groups.get(gKey).push(line);
    }

    for (const [gKey, opts] of groups) {
      const hasDefaultFlags = opts.map((o) => {
        if (o.optionGroupHasDefault != null) return o.optionGroupHasDefault === true;
        if (o.option_group_has_default != null) return o.option_group_has_default === true;
        return null;
      });
      const explicit = hasDefaultFlags.find((v) => v != null);
      // Si algún renglón marca hasDefault=false (o todos omiten y ninguno es default) → sin default.
      const anyFalse = hasDefaultFlags.some((v) => v === false);
      const anyTrue = hasDefaultFlags.some((v) => v === true);
      const defaults = opts.filter((o) => o.isDefault === true || o.is_default === true);
      let groupHasDefault = true;
      if (anyFalse && !anyTrue) groupHasDefault = false;
      else if (explicit != null) groupHasDefault = explicit;
      else groupHasDefault = defaults.length > 0 ? true : true; // por defecto sí tiene predeterminada

      // Normalizar: todos los del grupo comparten el flag
      for (const o of opts) o._groupHasDefault = groupHasDefault;

      if (groupHasDefault) {
        if (defaults.length !== 1) {
          const err = new Error(
            `El grupo «${opts[0]?.optionGroupLabel || opts[0]?.option_group_label || gKey}» tiene predeterminada: marque exactamente una`
          );
          err.code = 'TELEMETRY_TEMPLATE_DEFAULT';
          throw err;
        }
      } else if (defaults.length > 0) {
        const err = new Error(
          `El grupo «${opts[0]?.optionGroupLabel || opts[0]?.option_group_label || gKey}» está sin predeterminada: quite el check de opción default`
        );
        err.code = 'TELEMETRY_TEMPLATE_DEFAULT';
        throw err;
      }
    }

    await c.query(`DELETE FROM telemetry_template_lines WHERE template_id = $1`, [template.id]);

    let sort = 0;
    for (const line of list) {
      const catalogItemId = line.catalogItemId || line.catalog_item_id;
      await assertTelCatalogItem(catalogItemId, c);
      const role =
        String(line.lineRole || line.line_role || 'FIXED').toUpperCase() === 'OPTION'
          ? 'OPTION'
          : 'FIXED';
      const qtyMode = normalizeQtyMode(line.qtyMode || line.qty_mode, role);
      const gKey =
        role === 'OPTION' ? String(line.optionGroupKey || line.option_group_key).trim() : null;
      const groupHasDefault =
        role === 'OPTION'
          ? line._groupHasDefault != null
            ? line._groupHasDefault
            : line.optionGroupHasDefault !== false && line.option_group_has_default !== false
          : true;

      await c.query(
        `INSERT INTO telemetry_template_lines
          (template_id, catalog_item_id, line_role, qty_mode, option_group_key, option_group_label,
           option_group_sort, is_default, option_group_has_default, sort_order, active)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,true)`,
        [
          template.id,
          catalogItemId,
          role,
          qtyMode,
          gKey,
          role === 'OPTION' ? line.optionGroupLabel || line.option_group_label || null : null,
          role === 'OPTION' ? Number(line.optionGroupSort ?? line.option_group_sort) || 0 : 0,
          role === 'OPTION' ? line.isDefault === true || line.is_default === true : false,
          groupHasDefault,
          Number(line.sortOrder ?? line.sort_order) || sort,
        ]
      );
      sort += 1;
    }

    await c.query(
      `UPDATE telemetry_template SET updated_by = $1, updated_at = NOW() WHERE id = $2`,
      [userId || null, template.id]
    );
    if (own) await c.query('COMMIT');
    return fetchTemplateWithLines(c);
  } catch (e) {
    if (own) await c.query('ROLLBACK');
    throw e;
  } finally {
    if (own) c.release();
  }
}

/**
 * Resuelve líneas de presupuesto a partir de la plantilla (alcance proyecto).
 * @param {{ equivalentQty?: number, zoneCount?: number, selectedOptionIds?: string[] }} opts
 */
async function resolveTemplateForBudget(opts = {}, client = null) {
  const template = await fetchTemplateWithLines(client);
  const equivalentQty = Math.max(0, Number(opts.equivalentQty) || 0);
  const zoneCount = Math.max(0, Number(opts.zoneCount) || 0);
  const selected = new Set((opts.selectedOptionIds || []).filter(Boolean));

  const byGroup = new Map();
  for (const line of template.lines) {
    if (line.lineRole !== 'OPTION' || !line.optionGroupKey) continue;
    if (!byGroup.has(line.optionGroupKey)) byGroup.set(line.optionGroupKey, []);
    byGroup.get(line.optionGroupKey).push(line);
  }

  const chosenByGroup = new Map();
  for (const [gKey, optsLines] of byGroup) {
    const hit = optsLines.find((o) => selected.has(o.catalogItemId));
    if (hit) {
      chosenByGroup.set(gKey, hit.catalogItemId);
      continue;
    }
    const hasDefault = optsLines[0]?.optionGroupHasDefault !== false;
    if (hasDefault) {
      const def = optsLines.find((o) => o.isDefault) || optsLines[0];
      chosenByGroup.set(gKey, def?.catalogItemId || null);
    } else {
      chosenByGroup.set(gKey, null); // sin selección
    }
  }

  const out = [];
  for (const line of template.lines) {
    if (line.lineRole === 'OPTION') {
      const chosen = chosenByGroup.get(line.optionGroupKey);
      if (!chosen || chosen !== line.catalogItemId) continue;
    }
    const qty = resolveTelemetryQty(line.qtyMode, { equivalentQty, zoneCount });
    if (qty <= 0 && (line.qtyMode === 'EQUIV' || line.qtyMode === 'ZONE')) continue;
    out.push({
      catalogItemId: line.catalogItemId,
      codigo: line.codigo,
      descripcion: line.descripcion,
      unidad: line.unidad,
      tipo: line.tipo,
      unitPrice: line.unitPrice,
      qty,
      qtyMode: line.qtyMode,
      lineRole: line.lineRole,
      optionGroupKey: line.optionGroupKey,
      optionGroupLabel: line.optionGroupLabel,
      included: true,
      fromTemplate: true,
      componentGroupKey: TELEMETRY_GROUP_KEY,
      componentGroupLabel: TELEMETRY_GROUP_LABEL,
      componentGroupSort: TELEMETRY_GROUP_SORT,
    });
  }

  return {
    templateId: template.id,
    equivalentQty,
    zoneCount,
    lines: out,
    template,
  };
}

/** @deprecated alias — telemetría ya no es por zona */
async function resolveTemplateForZone(equivalentQty, opts = {}, client = null) {
  return resolveTemplateForBudget(
    {
      equivalentQty,
      zoneCount: opts.zoneCount || 0,
      selectedOptionIds: opts.selectedOptionIds || [],
    },
    client
  );
}

/**
 * Valida líneas telemetría embebidas en un kit (legado): se rechazan / se limpian.
 * La telemetría viva está a nivel proyecto.
 */
async function validateAndNormalizeTelemetryLines(zoneLines, telemetryEnabled, client = null) {
  const list = Array.isArray(zoneLines) ? zoneLines : [];
  const telLines = list.filter(
    (l) => l.componentGroupKey === TELEMETRY_GROUP_KEY && l.included !== false
  );
  // Kits ya no llevan telemetría: se quita el bloque si venía del legado.
  if (telemetryEnabled === true || telLines.length) {
    return {
      ok: true,
      lines: list.filter((l) => l.componentGroupKey !== TELEMETRY_GROUP_KEY),
      enabled: false,
      equivalentQty: 0,
      legacyStripped: telLines.length > 0 || telemetryEnabled === true,
    };
  }
  return { ok: true, lines: list, enabled: false, equivalentQty: 0 };
}

/**
 * Calcula N (elegibles) y zonas KIT de un proyecto.
 */
async function computeProjectTelemetryContext(projectId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows: items } = await q(
    `SELECT pi.catalog_item_id, pi.qty, pi.component_group_key, pi.is_bundle_header,
            pi.is_bundle_component, ci.telemetry_eligible, b.bundle_kind
     FROM project_items pi
     LEFT JOIN catalog_items ci ON ci.id = pi.catalog_item_id
     LEFT JOIN project_item_bundles b ON b.id = pi.bundle_id
     WHERE pi.project_id = $1`,
    [projectId]
  );
  const lines = items.map((r) => ({
    catalogItemId: r.catalog_item_id,
    qty: Number(r.qty) || 0,
    componentGroupKey: r.component_group_key,
    isBundleHeader: r.is_bundle_header === true,
    bundleKind: r.bundle_kind || null,
    included: true,
  }));
  const eligibleIds = new Set(
    items.filter((r) => r.telemetry_eligible === true && r.catalog_item_id).map((r) => r.catalog_item_id)
  );
  const equivalentQty = sumEquivalentTelemetryQty(lines, eligibleIds);

  const { rows: zones } = await q(
    `SELECT COUNT(*)::int AS n
     FROM project_item_bundles
     WHERE project_id = $1 AND COALESCE(bundle_kind, 'KIT') = 'KIT'`,
    [projectId]
  );
  const zoneCount = Number(zones[0]?.n) || 0;

  const { rows: proj } = await q(
    `SELECT telemetry_enabled FROM projects WHERE id = $1`,
    [projectId]
  );

  return {
    equivalentQty,
    zoneCount,
    enabled: proj[0]?.telemetry_enabled === true,
  };
}

module.exports = {
  ensureActiveTemplate,
  fetchTemplateWithLines,
  replaceTemplateLines,
  resolveTemplateForBudget,
  resolveTemplateForZone,
  validateAndNormalizeTelemetryLines,
  computeProjectTelemetryContext,
  mapTemplateLine,
};
