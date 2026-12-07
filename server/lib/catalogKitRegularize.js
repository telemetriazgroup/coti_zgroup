/**
 * REGULARIZAR: migra PF LEGACY → BUILDER con snapshot before/after
 * para que SUPERUSER pueda revisar y revertir.
 */
const { pool } = require('../config/db');
const { fetchDirectDependencies, setItemDependencies } = require('./catalogItemDependencies');
const { assertKitDependencies, recalcKitItemPrice } = require('./catalogKit');
const { logCatalogChanges } = require('./catalogChangeLog');
const { invalidateCatalogCache } = require('./catalogRedis');

function depSnapshotRow(d) {
  return {
    childItemId: d.childItemId,
    qty: Number(d.qty) || 1,
    role: d.role === 'FIXED' ? 'FIXED' : 'OPTION',
    optionGroupKey: d.optionGroupKey || null,
    optionGroupLabel: d.optionGroupLabel || null,
    optionGroupSort: Number(d.optionGroupSort) || 0,
    isDefault: d.isDefault === true,
    codigo: d.codigo || d.child?.codigo || null,
    descripcion: d.descripcion || d.child?.descripcion || null,
  };
}

async function buildBeforeSnapshot(itemId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT id, codigo, descripcion, kit_config_mode FROM catalog_items WHERE id = $1`,
    [itemId]
  );
  if (!rows[0]) return null;
  const deps = await fetchDirectDependencies(itemId, client);
  return {
    kitConfigMode: String(rows[0].kit_config_mode || 'LEGACY').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY',
    codigo: rows[0].codigo,
    descripcion: rows[0].descripcion,
    dependencies: deps.map(depSnapshotRow),
  };
}

function normalizeIncomingDeps(list) {
  return (Array.isArray(list) ? list : [])
    .filter((d) => d && d.childItemId)
    .map((d, idx) => ({
      childItemId: d.childItemId,
      qty: Number(d.qty) || 1,
      role: d.role === 'FIXED' ? 'FIXED' : 'OPTION',
      optionGroupKey: d.role === 'OPTION' ? d.optionGroupKey || null : null,
      optionGroupLabel: d.role === 'OPTION' ? d.optionGroupLabel || null : null,
      optionGroupSort: d.role === 'OPTION' ? Number(d.optionGroupSort) || 0 : 0,
      isDefault: d.role === 'OPTION' && d.isDefault === true,
      sortOrder: idx,
      codigo: d.codigo || null,
      descripcion: d.descripcion || null,
    }));
}

function normalizeExcluded(list) {
  return (Array.isArray(list) ? list : [])
    .filter((d) => d && d.childItemId)
    .map((d) => ({
      childItemId: d.childItemId,
      qty: Number(d.qty) || 1,
      codigo: d.codigo || null,
      descripcion: d.descripcion || null,
      reason: d.reason || 'EXCLUDED',
    }));
}

/**
 * Aplica migración LEGACY → BUILDER y registra snapshot.
 * @returns {{ logId, item, warning }}
 */
async function applyKitRegularize({ itemId, dependencies, excluded = [], actorId, notes = null }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: itemRows } = await client.query(
      `SELECT i.*, c.is_kit_category
       FROM catalog_items i
       INNER JOIN catalog_categories c ON c.id = i.category_id
       WHERE i.id = $1`,
      [itemId]
    );
    await client.query(`SELECT id FROM catalog_items WHERE id = $1 FOR UPDATE`, [itemId]);
    const item = itemRows[0];
    if (!item) {
      const err = new Error('Ítem no encontrado');
      err.code = 'NOT_FOUND';
      throw err;
    }
    if (!item.is_kit_category) {
      const err = new Error('Solo productos finales admiten regularización');
      err.code = 'NOT_KIT';
      throw err;
    }
    const currentMode =
      String(item.kit_config_mode || 'LEGACY').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';
    if (currentMode === 'BUILDER') {
      const err = new Error('Este producto final ya está en modo configuración (BUILDER)');
      err.code = 'ALREADY_BUILDER';
      throw err;
    }

    const before = await buildBeforeSnapshot(itemId, client);
    const activeDeps = normalizeIncomingDeps(dependencies);
    const excludedDeps = normalizeExcluded(excluded);

    const beforeIds = new Set((before.dependencies || []).map((d) => d.childItemId));
    for (const d of activeDeps) {
      if (!beforeIds.has(d.childItemId)) {
        const err = new Error(`El componente ${d.codigo || d.childItemId} no pertenecía al BOM original`);
        err.code = 'UNKNOWN_CHILD';
        throw err;
      }
    }
    for (const d of excludedDeps) {
      if (!beforeIds.has(d.childItemId)) {
        const err = new Error(`El componente excluido ${d.codigo || d.childItemId} no pertenecía al BOM original`);
        err.code = 'UNKNOWN_CHILD';
        throw err;
      }
    }

    const activeIds = new Set(activeDeps.map((d) => d.childItemId));
    const excludedIds = new Set(excludedDeps.map((d) => d.childItemId));
    for (const id of activeIds) {
      if (excludedIds.has(id)) {
        const err = new Error('Un componente no puede estar activo y excluido a la vez');
        err.code = 'OVERLAP';
        throw err;
      }
    }
    for (const id of beforeIds) {
      if (!activeIds.has(id) && !excludedIds.has(id)) {
        const err = new Error('Quedan componentes del BOM sin clasificar ni excluir');
        err.code = 'INCOMPLETE';
        throw err;
      }
    }

    if (activeDeps.length < 1) {
      const err = new Error('Debe conservar al menos un componente activo (fijo u opción)');
      err.code = 'EMPTY_BOM';
      throw err;
    }

    await client.query(
      `UPDATE catalog_items SET kit_config_mode = 'BUILDER', updated_at = NOW() WHERE id = $1`,
      [itemId]
    );

    try {
      await setItemDependencies(itemId, activeDeps, client, { kitConfigMode: 'BUILDER' });
    } catch (depErr) {
      throw depErr;
    }

    const kitCheck = await assertKitDependencies(itemId, client);
    if (!kitCheck.ok) {
      const err = new Error(kitCheck.message || 'BOM inválido');
      err.code = kitCheck.code || 'INVALID_KIT';
      throw err;
    }

    await recalcKitItemPrice(itemId, client);

    const afterDeps = await fetchDirectDependencies(itemId, client);
    const after = {
      kitConfigMode: 'BUILDER',
      codigo: item.codigo,
      descripcion: item.descripcion,
      dependencies: afterDeps.map(depSnapshotRow),
    };

    const { rows: logRows } = await client.query(
      `INSERT INTO catalog_kit_regularize_log
        (catalog_item_id, item_codigo, item_descripcion, before_snapshot, after_snapshot,
         excluded_deps, status, migrated_by, notes)
       VALUES ($1, $2, $3, $4::jsonb, $5::jsonb, $6::jsonb, 'APPLIED', $7, $8)
       RETURNING id, migrated_at`,
      [
        itemId,
        item.codigo,
        item.descripcion,
        JSON.stringify(before),
        JSON.stringify(after),
        JSON.stringify(excludedDeps),
        actorId || null,
        notes || null,
      ]
    );

    await logCatalogChanges(
      {
        entityType: 'ITEM',
        entityId: itemId,
        entityLabel: item.codigo,
        actorId,
        changeSource: 'REGULARIZE',
        changes: [
          { field: 'kit_config_mode', oldValue: 'LEGACY', newValue: 'BUILDER' },
          {
            field: 'dependencies',
            oldValue: `${before.dependencies.length} (LEGACY)`,
            newValue: `${after.dependencies.length} activos / ${excludedDeps.length} excluidos (BUILDER)`,
          },
        ],
      },
      client
    );

    await client.query('COMMIT');
    await invalidateCatalogCache();

    const { rows: out } = await pool.query(
      `SELECT i.*, c.nombre AS category_nombre, c.is_kit_category, c.is_telemetry_category,
        (SELECT COUNT(*)::int FROM catalog_item_dependencies d WHERE d.parent_item_id = i.id) AS dependency_count
       FROM catalog_items i JOIN catalog_categories c ON c.id = i.category_id WHERE i.id = $1`,
      [itemId]
    );

    return {
      logId: logRows[0].id,
      migratedAt: logRows[0].migrated_at,
      warning: kitCheck.warning || null,
      excludedCount: excludedDeps.length,
      item: out[0],
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.release();
  }
}

async function listKitRegularizeLogs({ limit = 100, status = null, itemId = null } = {}) {
  const params = [];
  let sql = `
    SELECT l.*,
           u.email AS migrated_by_email,
           ru.email AS reverted_by_email
    FROM catalog_kit_regularize_log l
    LEFT JOIN users u ON u.id = l.migrated_by
    LEFT JOIN users ru ON ru.id = l.reverted_by
    WHERE 1=1`;
  if (status) {
    params.push(String(status).toUpperCase());
    sql += ` AND l.status = $${params.length}`;
  }
  if (itemId) {
    params.push(itemId);
    sql += ` AND l.catalog_item_id = $${params.length}`;
  }
  params.push(Math.min(500, Math.max(1, Number(limit) || 100)));
  sql += ` ORDER BY l.migrated_at DESC LIMIT $${params.length}`;
  const { rows } = await pool.query(sql, params);
  return rows.map((r) => ({
    id: r.id,
    catalogItemId: r.catalog_item_id,
    itemCodigo: r.item_codigo,
    itemDescripcion: r.item_descripcion,
    beforeSnapshot: r.before_snapshot,
    afterSnapshot: r.after_snapshot,
    excludedDeps: r.excluded_deps || [],
    status: r.status,
    migratedBy: r.migrated_by,
    migratedByEmail: r.migrated_by_email,
    migratedAt: r.migrated_at,
    revertedBy: r.reverted_by,
    revertedByEmail: r.reverted_by_email,
    revertedAt: r.reverted_at,
    notes: r.notes,
  }));
}

/**
 * Restaura kit_config_mode + deps del before_snapshot de un log APPLIED.
 */
async function revertKitRegularize({ logId, actorId }) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT * FROM catalog_kit_regularize_log WHERE id = $1 FOR UPDATE`,
      [logId]
    );
    const log = rows[0];
    if (!log) {
      const err = new Error('Registro de migración no encontrado');
      err.code = 'NOT_FOUND';
      throw err;
    }
    if (log.status !== 'APPLIED') {
      const err = new Error('Esta migración ya fue revertida');
      err.code = 'ALREADY_REVERTED';
      throw err;
    }

    const itemId = log.catalog_item_id;
    const before = log.before_snapshot || {};
    const mode = String(before.kitConfigMode || 'LEGACY').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';
    const deps = normalizeIncomingDeps(before.dependencies || []);

    const { rows: itemRows } = await client.query(
      `SELECT i.*, c.is_kit_category FROM catalog_items i
       INNER JOIN catalog_categories c ON c.id = i.category_id
       WHERE i.id = $1`,
      [itemId]
    );
    await client.query(`SELECT id FROM catalog_items WHERE id = $1 FOR UPDATE`, [itemId]);
    if (!itemRows[0]) {
      const err = new Error('El ítem del catálogo ya no existe');
      err.code = 'ITEM_GONE';
      throw err;
    }

    await client.query(
      `UPDATE catalog_items SET kit_config_mode = $1, updated_at = NOW() WHERE id = $2`,
      [mode, itemId]
    );
    await setItemDependencies(itemId, deps, client, { kitConfigMode: mode });
    await recalcKitItemPrice(itemId, client);

    await client.query(
      `UPDATE catalog_kit_regularize_log
       SET status = 'REVERTED', reverted_by = $1, reverted_at = NOW()
       WHERE id = $2`,
      [actorId || null, logId]
    );

    await logCatalogChanges(
      {
        entityType: 'ITEM',
        entityId: itemId,
        entityLabel: itemRows[0].codigo,
        actorId,
        changeSource: 'REGULARIZE_REVERT',
        changes: [
          { field: 'kit_config_mode', oldValue: 'BUILDER', newValue: mode },
          {
            field: 'dependencies',
            oldValue: 'BUILDER (post-regularizar)',
            newValue: `Restaurado snapshot (${deps.length} deps)`,
          },
        ],
      },
      client
    );

    await client.query('COMMIT');
    await invalidateCatalogCache();

    return {
      logId,
      catalogItemId: itemId,
      restoredMode: mode,
      dependencyCount: deps.length,
    };
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch {
      /* ignore */
    }
    throw err;
  } finally {
    client.release();
  }
}

module.exports = {
  applyKitRegularize,
  listKitRegularizeLogs,
  revertKitRegularize,
  buildBeforeSnapshot,
};
