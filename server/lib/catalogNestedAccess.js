/**
 * Acceso a ítems de catálogo en presupuesto cuando el usuario no ve no-liberados:
 * un PF anidado no liberado sí puede cargarse si pertenece al BOM de un kit raíz liberado.
 */
const { pool } = require('../config/db');
const { canSeeUnreleasedCatalog } = require('./commercialVisibility');

const MAX_DEPTH = 6;

/**
 * ¿childItemId aparece en el árbol de dependencias de rootItemId?
 */
async function isInDependencyTree(rootItemId, childItemId, client = null) {
  if (!rootItemId || !childItemId) return false;
  if (rootItemId === childItemId) return true;
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const seen = new Set();
  let frontier = [rootItemId];
  let depth = 0;
  while (frontier.length && depth < MAX_DEPTH) {
    const next = [];
    for (const parentId of frontier) {
      if (seen.has(parentId)) continue;
      seen.add(parentId);
      const { rows } = await q(
        `SELECT child_item_id FROM catalog_item_dependencies WHERE parent_item_id = $1`,
        [parentId]
      );
      for (const r of rows) {
        if (r.child_item_id === childItemId) return true;
        if (!seen.has(r.child_item_id)) next.push(r.child_item_id);
      }
    }
    frontier = next;
    depth += 1;
  }
  return false;
}

/**
 * Comprueba si el usuario puede abrir kit-template / dependency-bundle del ítem.
 * @param {string} itemId
 * @param {object} userFlags
 * @param {{ rootKitId?: string|null, parentItemId?: string|null }} opts
 *   rootKitId / parentItemId: kit liberado (o ancestro) desde el que se configura el anidado
 */
async function assertBudgetCatalogItemAccess(itemId, userFlags, opts = {}) {
  const rootKitId = opts.rootKitId || opts.parentItemId || null;
  const { rows } = await pool.query(
    `SELECT id, active, released FROM catalog_items WHERE id = $1`,
    [itemId]
  );
  if (!rows[0] || rows[0].active === false) {
    return { ok: false, code: 'NOT_FOUND', message: 'Ítem no encontrado' };
  }
  if (canSeeUnreleasedCatalog(userFlags) || rows[0].released !== false) {
    return { ok: true };
  }

  if (!rootKitId) {
    return { ok: false, code: 'NOT_FOUND', message: 'Ítem no encontrado' };
  }

  const { rows: roots } = await pool.query(
    `SELECT id, active, released FROM catalog_items WHERE id = $1`,
    [rootKitId]
  );
  if (!roots[0] || roots[0].active === false) {
    return { ok: false, code: 'NOT_FOUND', message: 'Ítem no encontrado' };
  }
  // El kit raíz del presupuesto debe estar liberado (salvo admin/superuser)
  if (roots[0].released === false && !canSeeUnreleasedCatalog(userFlags)) {
    return { ok: false, code: 'NOT_FOUND', message: 'Ítem no encontrado' };
  }

  const nested = await isInDependencyTree(rootKitId, itemId);
  if (!nested) {
    return { ok: false, code: 'NOT_FOUND', message: 'Ítem no encontrado' };
  }
  return { ok: true, nestedVia: rootKitId };
}

module.exports = {
  isInDependencyTree,
  assertBudgetCatalogItemAccess,
};
