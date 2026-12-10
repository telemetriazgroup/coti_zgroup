/** Formas de dependencia de instalación en catálogo. */

const { pool } = require('../config/db');
const { normalizeFormsPayload } = require('../../shared/installFormsNormalize.cjs');

function mapFormRow(row) {
  return {
    id: row.id,
    parentItemId: row.parent_item_id,
    code: row.code,
    label: row.label,
    sortOrder: row.sort_order != null ? Number(row.sort_order) : 0,
    isDefault: row.is_default === true,
    active: row.active !== false,
  };
}

async function fetchInstallForms(parentItemId, client = null, { includeInactive = false } = {}) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT * FROM catalog_install_forms
     WHERE parent_item_id = $1
       ${includeInactive ? '' : 'AND active = true'}
     ORDER BY sort_order ASC, code ASC`,
    [parentItemId]
  );
  return rows.map(mapFormRow);
}

async function getItemInstallFormsFlag(parentItemId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT install_forms_enabled FROM catalog_items WHERE id = $1`,
    [parentItemId]
  );
  return rows[0]?.install_forms_enabled === true;
}

/**
 * Reemplaza formas + deps con install_form_id para un ítem (modo ON).
 * Borra deps sin forma del ítem.
 */
async function setItemInstallForms(parentItemId, formsPayload, client = null) {
  const ownClient = !client;
  const c = client || (await pool.connect());
  try {
    if (ownClient) await c.query('BEGIN');
    const norm = normalizeFormsPayload(formsPayload);
    if (!norm.ok) {
      const err = new Error(norm.message);
      err.code = norm.code;
      throw err;
    }

    for (const f of norm.forms) {
      for (const d of f.dependencies) {
        if (d.childItemId === parentItemId) {
          const err = new Error('Un ítem no puede depender de sí mismo');
          err.code = 'SELF_REFERENCE';
          throw err;
        }
        const { rows: child } = await c.query(
          `SELECT id, active FROM catalog_items WHERE id = $1`,
          [d.childItemId]
        );
        if (!child[0]) {
          const err = new Error('Ítem dependiente no encontrado');
          err.code = 'NOT_FOUND';
          throw err;
        }
        if (child[0].active === false) {
          const err = new Error('El ítem dependiente debe estar activo');
          err.code = 'INACTIVE_CHILD';
          throw err;
        }
      }
    }

    await c.query(`DELETE FROM catalog_item_dependencies WHERE parent_item_id = $1`, [
      parentItemId,
    ]);
    await c.query(`DELETE FROM catalog_install_forms WHERE parent_item_id = $1`, [parentItemId]);

    for (const f of norm.forms) {
      const { rows: ins } = await c.query(
        `INSERT INTO catalog_install_forms
          (parent_item_id, code, label, sort_order, is_default, active)
         VALUES ($1, $2, $3, $4, $5, $6) RETURNING id`,
        [parentItemId, f.code, f.label, f.sortOrder, f.isDefault, f.active]
      );
      const formId = ins[0].id;
      let sort = 0;
      for (const d of f.dependencies) {
        await c.query(
          `INSERT INTO catalog_item_dependencies
            (parent_item_id, child_item_id, qty, sort_order, dep_role,
             option_group_key, option_group_label, option_group_sort, is_default, install_form_id)
           VALUES ($1, $2, $3, $4, 'FIXED', NULL, NULL, 0, false, $5)`,
          [parentItemId, d.childItemId, d.qty, sort++, formId]
        );
      }
    }

    await c.query(
      `UPDATE catalog_items SET install_forms_enabled = true, telemetry_eligible = false, updated_at = NOW()
       WHERE id = $1`,
      [parentItemId]
    );

    if (ownClient) await c.query('COMMIT');
    return { forms: await fetchInstallForms(parentItemId, c, { includeInactive: true }) };
  } catch (e) {
    if (ownClient) await c.query('ROLLBACK');
    throw e;
  } finally {
    if (ownClient) c.release();
  }
}

/** Desactiva modo formas y limpia formas (deps se reponen por setItemDependencies clásico). */
async function clearItemInstallForms(parentItemId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  await q(`DELETE FROM catalog_item_dependencies WHERE parent_item_id = $1 AND install_form_id IS NOT NULL`, [
    parentItemId,
  ]);
  await q(`DELETE FROM catalog_install_forms WHERE parent_item_id = $1`, [parentItemId]);
  await q(
    `UPDATE catalog_items SET install_forms_enabled = false, updated_at = NOW() WHERE id = $1`,
    [parentItemId]
  );
}

module.exports = {
  mapFormRow,
  fetchInstallForms,
  getItemInstallFormsFlag,
  normalizeFormsPayload,
  setItemInstallForms,
  clearItemInstallForms,
};
