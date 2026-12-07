/** Ajuste de precio internacional por porcentaje (catálogo) y grupos compartidos. */

const { pool } = require('../config/db');

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * @param {number} national
 * @param {number} pct  negativo = descuento, positivo = incremento
 */
function computeIntlFromPct(national, pct) {
  const n = Number(national);
  const p = Number(pct);
  if (!Number.isFinite(n) || !Number.isFinite(p)) return null;
  return round2(n * (1 + p / 100));
}

function normalizeAdjustPct(raw) {
  if (raw === undefined || raw === null || raw === '') return null;
  const p = Number(raw);
  if (!Number.isFinite(p)) return null;
  return Math.round(p * 100) / 100;
}

/**
 * Resuelve unit_price_intl + has_dual + pct a partir del body.
 */
function resolveDualPriceFields({
  isKit,
  unitPrice,
  hasDualPrice,
  unitPriceIntl,
  intlPriceAdjustPct,
}) {
  if (isKit) {
    return {
      hasDualPrice: false,
      unitPriceIntl: Number(unitPrice) || 0,
      intlPriceAdjustPct: null,
    };
  }
  const pct = normalizeAdjustPct(intlPriceAdjustPct);
  let dual = hasDualPrice === true || pct != null;
  let intl = unitPriceIntl != null && Number.isFinite(Number(unitPriceIntl)) ? Number(unitPriceIntl) : null;
  if (pct != null) {
    dual = true;
    intl = computeIntlFromPct(unitPrice, pct);
  }
  if (!dual) {
    return {
      hasDualPrice: false,
      unitPriceIntl: Number(unitPrice) || 0,
      intlPriceAdjustPct: null,
    };
  }
  if (intl == null) intl = Number(unitPrice) || 0;
  return {
    hasDualPrice: true,
    unitPriceIntl: round2(intl),
    intlPriceAdjustPct: pct,
  };
}

function mapGroupRow(row, itemCount = 0) {
  return {
    id: row.id,
    nombre: row.nombre,
    adjustPct: row.adjust_pct != null ? Number(row.adjust_pct) : 0,
    notes: row.notes || null,
    active: row.active !== false,
    itemCount: Number(itemCount) || 0,
    createdBy: row.created_by || null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function listIntlPriceGroups() {
  const { rows } = await pool.query(
    `SELECT g.*,
            (SELECT COUNT(*)::int FROM catalog_intl_price_group_items m WHERE m.group_id = g.id) AS item_count
     FROM catalog_intl_price_groups g
     ORDER BY g.nombre ASC`
  );
  return rows.map((r) => mapGroupRow(r, r.item_count));
}

async function getIntlPriceGroup(groupId) {
  const { rows } = await pool.query(`SELECT * FROM catalog_intl_price_groups WHERE id = $1`, [groupId]);
  if (!rows[0]) return null;
  const { rows: members } = await pool.query(
    `SELECT i.id, i.codigo, i.descripcion, i.unit_price, i.unit_price_intl, i.has_dual_price,
            i.intl_price_adjust_pct, i.active, c.nombre AS category_nombre, c.is_kit_category
     FROM catalog_intl_price_group_items m
     JOIN catalog_items i ON i.id = m.catalog_item_id
     JOIN catalog_categories c ON c.id = i.category_id
     WHERE m.group_id = $1
     ORDER BY i.codigo`,
    [groupId]
  );
  return {
    ...mapGroupRow(rows[0], members.length),
    items: members.map((r) => ({
      id: r.id,
      codigo: r.codigo,
      descripcion: r.descripcion,
      unitPrice: Number(r.unit_price),
      unitPriceIntl: r.unit_price_intl != null ? Number(r.unit_price_intl) : null,
      hasDualPrice: r.has_dual_price === true,
      intlPriceAdjustPct: r.intl_price_adjust_pct != null ? Number(r.intl_price_adjust_pct) : null,
      active: r.active !== false,
      categoryNombre: r.category_nombre,
      isKit: r.is_kit_category === true,
    })),
  };
}

async function createIntlPriceGroup({ nombre, adjustPct = 0, notes = null, itemIds = [], userId = null }) {
  const name = String(nombre || '').trim();
  if (!name) {
    const err = new Error('Indique un nombre para el grupo');
    err.code = 'VALIDATION_ERROR';
    throw err;
  }
  const pct = normalizeAdjustPct(adjustPct);
  if (pct == null) {
    const err = new Error('Indique un porcentaje válido para el grupo');
    err.code = 'INVALID_PCT';
    throw err;
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO catalog_intl_price_groups (nombre, adjust_pct, notes, created_by)
       VALUES ($1, $2, $3, $4)
       RETURNING *`,
      [name.slice(0, 120), pct, notes ? String(notes).slice(0, 2000) : null, userId]
    );
    const group = rows[0];
    const ids = await filterNonKitItemIds(client, itemIds);
    for (const id of ids) {
      await client.query(
        `INSERT INTO catalog_intl_price_group_items (group_id, catalog_item_id)
         VALUES ($1, $2) ON CONFLICT DO NOTHING`,
        [group.id, id]
      );
    }
    await client.query('COMMIT');
    return getIntlPriceGroup(group.id);
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') {
      const err = new Error('Ya existe un grupo con ese nombre');
      err.code = 'DUPLICATE_NAME';
      throw err;
    }
    throw e;
  } finally {
    client.release();
  }
}

async function updateIntlPriceGroup(groupId, { nombre, adjustPct, notes, active, itemIds } = {}) {
  const { rows: cur } = await pool.query(`SELECT * FROM catalog_intl_price_groups WHERE id = $1`, [groupId]);
  if (!cur[0]) {
    const err = new Error('Grupo no encontrado');
    err.code = 'NOT_FOUND';
    throw err;
  }
  const fields = [];
  const vals = [];
  let i = 1;
  if (nombre !== undefined) {
    const name = String(nombre || '').trim();
    if (!name) {
      const err = new Error('Nombre inválido');
      err.code = 'VALIDATION_ERROR';
      throw err;
    }
    fields.push(`nombre = $${i++}`);
    vals.push(name.slice(0, 120));
  }
  if (adjustPct !== undefined) {
    const pct = normalizeAdjustPct(adjustPct);
    if (pct == null) {
      const err = new Error('Porcentaje inválido');
      err.code = 'INVALID_PCT';
      throw err;
    }
    fields.push(`adjust_pct = $${i++}`);
    vals.push(pct);
  }
  if (notes !== undefined) {
    fields.push(`notes = $${i++}`);
    vals.push(notes ? String(notes).slice(0, 2000) : null);
  }
  if (active !== undefined) {
    fields.push(`active = $${i++}`);
    vals.push(!!active);
  }
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    if (fields.length) {
      vals.push(groupId);
      await client.query(
        `UPDATE catalog_intl_price_groups SET ${fields.join(', ')}, updated_at = NOW() WHERE id = $${i}`,
        vals
      );
    }
    if (Array.isArray(itemIds)) {
      await client.query(`DELETE FROM catalog_intl_price_group_items WHERE group_id = $1`, [groupId]);
      const ids = await filterNonKitItemIds(client, itemIds);
      for (const id of ids) {
        await client.query(
          `INSERT INTO catalog_intl_price_group_items (group_id, catalog_item_id)
           VALUES ($1, $2) ON CONFLICT DO NOTHING`,
          [groupId, id]
        );
      }
    }
    await client.query('COMMIT');
    return getIntlPriceGroup(groupId);
  } catch (e) {
    await client.query('ROLLBACK');
    if (e.code === '23505') {
      const err = new Error('Ya existe un grupo con ese nombre');
      err.code = 'DUPLICATE_NAME';
      throw err;
    }
    throw e;
  } finally {
    client.release();
  }
}

async function deleteIntlPriceGroup(groupId) {
  const { rowCount } = await pool.query(`DELETE FROM catalog_intl_price_groups WHERE id = $1`, [groupId]);
  if (!rowCount) {
    const err = new Error('Grupo no encontrado');
    err.code = 'NOT_FOUND';
    throw err;
  }
  return { deleted: true };
}

async function filterNonKitItemIds(client, itemIds) {
  const ids = [...new Set((itemIds || []).filter(Boolean))];
  if (!ids.length) return [];
  const q = client.query ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT i.id
     FROM catalog_items i
     JOIN catalog_categories c ON c.id = i.category_id
     WHERE i.id = ANY($1::uuid[]) AND c.is_kit_category IS NOT TRUE`,
    [ids]
  );
  return rows.map((r) => r.id);
}

async function previewMassIntlAdjust({
  pct,
  categoryId = null,
  groupId = null,
  itemIds = null,
  onlyActive = true,
  onlyWithDual = false,
  enableDual = true,
} = {}) {
  let p = normalizeAdjustPct(pct);
  if (groupId && (p == null || pct === undefined || pct === null || pct === '')) {
    const { rows: gRows } = await pool.query(
      `SELECT adjust_pct FROM catalog_intl_price_groups WHERE id = $1`,
      [groupId]
    );
    if (!gRows[0]) {
      const err = new Error('Grupo no encontrado');
      err.code = 'NOT_FOUND';
      throw err;
    }
    p = normalizeAdjustPct(gRows[0].adjust_pct);
  }
  if (p == null) {
    const err = new Error('Indique un porcentaje válido (ej. -15 o 10)');
    err.code = 'INVALID_PCT';
    throw err;
  }
  const params = [];
  let where = `c.is_kit_category IS NOT TRUE`;
  if (onlyActive) where += ` AND i.active = true`;
  if (onlyWithDual) where += ` AND i.has_dual_price = true`;
  if (categoryId) {
    params.push(categoryId);
    where += ` AND i.category_id = $${params.length}`;
  }
  if (groupId) {
    params.push(groupId);
    where += ` AND i.id IN (SELECT catalog_item_id FROM catalog_intl_price_group_items WHERE group_id = $${params.length})`;
  }
  if (Array.isArray(itemIds) && itemIds.length) {
    params.push(itemIds);
    where += ` AND i.id = ANY($${params.length}::uuid[])`;
  }
  const { rows } = await pool.query(
    `SELECT i.id, i.codigo, i.descripcion, i.unit_price, i.unit_price_intl, i.has_dual_price,
            i.intl_price_adjust_pct, c.nombre AS category_nombre
     FROM catalog_items i
     JOIN catalog_categories c ON c.id = i.category_id
     WHERE ${where}
     ORDER BY c.sort_order, i.codigo`,
    params
  );
  const items = rows.map((r) => {
    const before = r.unit_price_intl != null ? Number(r.unit_price_intl) : Number(r.unit_price);
    const after = computeIntlFromPct(r.unit_price, p);
    return {
      id: r.id,
      codigo: r.codigo,
      descripcion: r.descripcion,
      categoryNombre: r.category_nombre,
      unitPrice: Number(r.unit_price),
      unitPriceIntlBefore: before,
      unitPriceIntlAfter: after,
      hasDualPrice: r.has_dual_price === true,
      willEnableDual: enableDual || r.has_dual_price === true,
      intlPriceAdjustPctBefore:
        r.intl_price_adjust_pct != null ? Number(r.intl_price_adjust_pct) : null,
      intlPriceAdjustPctAfter: p,
    };
  });
  return {
    pct: p,
    count: items.length,
    enableDual: enableDual !== false,
    groupId: groupId || null,
    items,
  };
}

async function applyMassIntlAdjust({
  pct,
  categoryId = null,
  groupId = null,
  itemIds = null,
  onlyActive = true,
  onlyWithDual = false,
  enableDual = true,
  confirm = false,
  syncGroupPct = true,
} = {}) {
  if (confirm !== true) {
    const err = new Error('Debe confirmar la aplicación masiva (confirm: true)');
    err.code = 'CONFIRM_REQUIRED';
    throw err;
  }
  const preview = await previewMassIntlAdjust({
    pct,
    categoryId,
    groupId,
    itemIds,
    onlyActive,
    onlyWithDual,
    enableDual,
  });
  if (!preview.count) {
    return { updated: 0, pct: preview.pct };
  }
  const ids = preview.items.map((i) => i.id);
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(
      `UPDATE catalog_items
       SET unit_price_intl = ROUND(unit_price * (1 + $1::numeric / 100), 2),
           has_dual_price = CASE WHEN $2::boolean THEN true ELSE has_dual_price END,
           intl_price_adjust_pct = $1,
           updated_at = NOW()
       WHERE id = ANY($3::uuid[])`,
      [preview.pct, enableDual !== false, ids]
    );
    if (groupId && syncGroupPct !== false) {
      await client.query(
        `UPDATE catalog_intl_price_groups
         SET adjust_pct = $1, updated_at = NOW()
         WHERE id = $2`,
        [preview.pct, groupId]
      );
    }
    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return { updated: ids.length, pct: preview.pct, groupId: groupId || null, sample: preview.items.slice(0, 20) };
}

module.exports = {
  computeIntlFromPct,
  normalizeAdjustPct,
  resolveDualPriceFields,
  previewMassIntlAdjust,
  applyMassIntlAdjust,
  listIntlPriceGroups,
  getIntlPriceGroup,
  createIntlPriceGroup,
  updateIntlPriceGroup,
  deleteIntlPriceGroup,
};
