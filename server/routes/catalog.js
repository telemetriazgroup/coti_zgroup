const express = require('express');
const multer = require('multer');
const { body, param, validationResult } = require('express-validator');
const { validate: uuidValidate } = require('uuid');
const { pool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { canManageCatalog, canViewInactiveCatalog } = require('../utils/userRoles');
const CATALOG_WRITE_ROLES = ['ADMIN', 'SUPERUSER'];
const { getCached, setCached, invalidateCatalogCache } = require('../lib/catalogRedis');
const { buildCatalogXlsx, parseImportBuffer, validateImportRows, applyImportRows } = require('../lib/catalogExcel');
const {
  logCatalogChanges,
  logItemCreate,
  itemUpdateChanges,
  categoryUpdateChanges,
  fetchCatalogHistory,
} = require('../lib/catalogChangeLog');
const {
  normalizePrefix,
  suggestNextCodigo,
  validateCategoryCodigo,
  codigoMatchesPrefix,
  afterItemCodigoSaved,
  syncCategoryNextSeq,
} = require('../lib/catalogCodigo');
const {
  previewPrefixRegularization,
  applyPrefixRegularization,
} = require('../lib/catalogPrefixRegularize');
const { verifyUserPassword } = require('../lib/verifyUserPassword');
const {
  isOtrosCategory,
  deactivateCatalogCategory,
} = require('../lib/catalogCategoryLifecycle');
const { normalizeBool, regularizeCatalogActiveFlags } = require('../lib/catalogNormalize');
const { assertUniqueDescription } = require('../lib/catalogItemUniqueness');
const { prefixReservedForTelemetry, canMarkTelemetryEligible } = require('../lib/telemetry');
const {
  fetchDirectDependencies,
  setItemDependencies,
  resolveDependencyBundle,
} = require('../lib/catalogItemDependencies');
const {
  fetchInstallForms,
  setItemInstallForms,
  clearItemInstallForms,
} = require('../lib/catalogInstallForms');
const {
  isKitCategory,
  recalcKitItemPrice,
  recalcParentKitPrices,
  assertKitDependencies,
  resolveKitTemplate,
} = require('../lib/catalogKit');
const { applyKitRegularize } = require('../lib/catalogKitRegularize');
const { assertBudgetCatalogItemAccess } = require('../lib/catalogNestedAccess');
const { formatKitPriceRange } = require('../../shared/kitPriceRange.cjs');
const {
  resolveDualPriceFields,
  previewMassIntlAdjust,
  applyMassIntlAdjust,
  listIntlPriceGroups,
  getIntlPriceGroup,
  createIntlPriceGroup,
  updateIntlPriceGroup,
  deleteIntlPriceGroup,
} = require('../lib/intlPriceAdjust');
const {
  sanitizeCatalogData,
  loadUserFlags,
  sanitizeKitTemplate,
  sanitizeDependencyBundle,
} = require('../lib/commercialVisibility');
const { applyLinePricesForMarket, getProjectQuotationMarket } = require('../lib/pricingMarket');

async function applyProjectMarketToLines(req, lines) {
  const projectId = req.query.projectId;
  if (!projectId || !uuidValidate(projectId)) return lines;
  const market = await getProjectQuotationMarket(projectId);
  return applyLinePricesForMarket(lines, market);
}

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    const ok =
      /\.(xlsx|xls)$/i.test(file.originalname) ||
      [
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'application/vnd.ms-excel',
      ].includes(file.mimetype);
    cb(null, ok);
  },
});

const router = express.Router();
router.use(requireAuth);

function mapCategory(row) {
  return {
    id: row.id,
    nombre: row.nombre,
    codigoPrefix: row.codigo_prefix || null,
    nextSeq: row.next_seq != null ? Number(row.next_seq) : 1,
    sortOrder: row.sort_order,
    active: normalizeBool(row.active, true),
    defaultApplyAdjustment: row.default_apply_adjustment !== false,
    isKitCategory: row.is_kit_category === true,
    isTelemetryCategory: row.is_telemetry_category === true,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapItem(row) {
  const isKit = row.is_kit_category === true;
  const unitPrice = row.unit_price != null ? Number(row.unit_price) : 0;
  const unitPriceMin =
    row.unit_price_min != null ? Number(row.unit_price_min) : isKit ? unitPrice : null;
  const kitConfigMode =
    String(row.kit_config_mode || 'LEGACY').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';
  const priceDisplay =
    isKit && unitPriceMin != null && unitPriceMin !== unitPrice ? 'RANGE' : isKit ? 'SINGLE' : null;
  return {
    id: row.id,
    categoryId: row.category_id,
    categoryNombre: row.category_nombre || null,
    codigo: row.codigo,
    descripcion: row.descripcion,
    unidad: row.unidad,
    tipo: row.tipo,
    unitPrice,
    unitPriceMin: isKit ? unitPriceMin : null,
    unitPriceMax: isKit ? unitPrice : null,
    priceDisplay,
    priceLabel:
      isKit && priceDisplay === 'RANGE'
        ? formatKitPriceRange(unitPriceMin, unitPrice)
        : null,
    unitPriceIntl: row.unit_price_intl != null ? Number(row.unit_price_intl) : null,
    hasDualPrice: row.has_dual_price === true,
    intlPriceAdjustPct:
      row.intl_price_adjust_pct != null ? Number(row.intl_price_adjust_pct) : null,
    kitConfigMode: isKit ? kitConfigMode : null,
    installFormsEnabled: row.install_forms_enabled === true,
    released: row.released !== false,
    active: normalizeBool(row.active, true),
    sortOrder: row.sort_order,
    dependencyCount: row.dependency_count != null ? Number(row.dependency_count) : 0,
    hasDependencies: row.dependency_count != null ? Number(row.dependency_count) > 0 : false,
    isKit,
    isTelemetry: row.is_telemetry_category === true,
    telemetryEligible: row.telemetry_eligible === true,
    createdBy: row.created_by,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

async function fetchCatalogFromDb(includeInactive) {
  const { rows: catRows } = await pool.query(
    includeInactive
      ? `SELECT * FROM catalog_categories ORDER BY sort_order ASC, nombre ASC`
      : `SELECT * FROM catalog_categories WHERE active IS TRUE ORDER BY sort_order ASC, nombre ASC`
  );

  let itemSql;
  if (includeInactive) {
    itemSql = `
      SELECT i.*, c.nombre AS category_nombre, c.is_kit_category, c.is_telemetry_category,
        (SELECT COUNT(*)::int FROM catalog_item_dependencies d WHERE d.parent_item_id = i.id) AS dependency_count
      FROM catalog_items i
      JOIN catalog_categories c ON c.id = i.category_id
      ORDER BY c.sort_order ASC, i.sort_order ASC, i.codigo ASC`;
  } else {
    itemSql = `
      SELECT i.*, c.nombre AS category_nombre, c.is_kit_category, c.is_telemetry_category,
        (SELECT COUNT(*)::int FROM catalog_item_dependencies d WHERE d.parent_item_id = i.id) AS dependency_count
      FROM catalog_items i
      INNER JOIN catalog_categories c ON c.id = i.category_id
      WHERE i.active IS TRUE AND c.active IS TRUE
      ORDER BY c.sort_order ASC, i.sort_order ASC, i.codigo ASC`;
  }
  const { rows: itemRows } = await pool.query(itemSql);

  return {
    categories: catRows.map(mapCategory),
    items: itemRows.map(mapItem),
  };
}

// ─── GET /api/catalog/export — Excel (todos los roles autenticados) ─
router.get('/export', async (req, res) => {
  try {
    const includeInactive = req.query.includeInactive === 'true' && canViewInactiveCatalog(req.user);
    const data = await fetchCatalogFromDb(includeInactive);
    const buf = await buildCatalogXlsx(data);
    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', 'attachment; filename="zgroup-catalogo.xlsx"');
    return res.send(buf);
  } catch (err) {
    console.error('[CATALOG] export:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/catalog/import/preview — ADMIN ───────────────────
router.post('/import/preview', requireRole(...CATALOG_WRITE_ROLES), upload.single('file'), async (req, res) => {
  try {
    if (!req.file || !req.file.buffer) {
      return res.status(400).json({
        success: false,
        error: { code: 'NO_FILE', message: 'Adjunte un archivo .xlsx' },
      });
    }
    const { rows: parsed, deps, parseError } = parseImportBuffer(req.file.buffer);
    if (parseError) {
      return res.status(400).json({ success: false, error: { code: 'PARSE_ERROR', message: parseError } });
    }
    if (parsed.length === 0 && !(deps || []).length) {
      return res.status(400).json({
        success: false,
        error: { code: 'EMPTY', message: 'No hay filas de datos (solo encabezados).' },
      });
    }
    const { rows, canApply } = parsed.length
      ? await validateImportRows(parsed)
      : { rows: [], canApply: true };
    return res.json({
      success: true,
      data: {
        rows,
        canApply: parsed.length ? canApply : true,
        total: rows.length,
        deps: deps || [],
        depsCount: (deps || []).length,
      },
    });
  } catch (err) {
    console.error('[CATALOG] import preview:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/catalog/import/apply — ADMIN ─────────────────────
router.post('/import/apply', requireRole(...CATALOG_WRITE_ROLES), async (req, res) => {
  try {
    const incoming = req.body?.rows;
    const deps = Array.isArray(req.body?.deps) ? req.body.deps : [];
    if ((!Array.isArray(incoming) || incoming.length === 0) && deps.length === 0) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Envíe rows[] y/o deps[] con la previsualización validada' },
      });
    }
    let rows = [];
    if (Array.isArray(incoming) && incoming.length) {
      const reparsed = incoming.map((r) => ({
        rowIndex: r.rowIndex,
        categoria: r.categoria,
        prefijo: r.prefijo || '',
        codigo: r.codigo,
        descripcion: r.descripcion,
        unidad: r.unidad,
        tipoRaw: r.tipo,
        precioRaw: r.precio != null ? r.precio : r.precioRaw,
        precioIntlRaw: r.unitPriceIntl != null ? r.unitPriceIntl : r.precioIntlRaw,
        dualRaw: r.hasDualPrice === true ? 'SI' : r.dualRaw || '',
        ajusteRaw: r.intlPriceAdjustPct != null ? r.intlPriceAdjustPct : r.ajusteRaw,
      }));
      const validated = await validateImportRows(reparsed);
      if (!validated.canApply) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'IMPORT_INVALID',
            message: 'La validación falló. Vuelva a previsualizar el archivo.',
            data: { rows: validated.rows },
          },
        });
      }
      rows = validated.rows;
    }
    const result = await applyImportRows(rows, req.user.id, deps);
    await invalidateCatalogCache();
    return res.json({ success: true, data: result });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        success: false,
        error: { code: 'DUPLICATE_CODE', message: 'Código duplicado en categoría (conflicto al insertar)' },
      });
    }
    console.error('[CATALOG] import apply:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── GET /api/catalog — lectura (Redis + fallback BD) ───────────
router.get('/', async (req, res) => {
  const includeInactive = req.query.includeInactive === 'true' && canViewInactiveCatalog(req.user);
  const fresh = req.query.fresh === 'true' && canManageCatalog(req.user);

  try {
    if (fresh) {
      await invalidateCatalogCache();
    }

    const cached = fresh ? null : await getCached(includeInactive);
    const userFlags = await loadUserFlags(req.user.id);
    if (cached) {
      return res.json({
        success: true,
        data: sanitizeCatalogData(userFlags, cached),
        cached: true,
      });
    }

    const data = await fetchCatalogFromDb(includeInactive);
    await setCached(includeInactive, data);
    return res.json({
      success: true,
      data: sanitizeCatalogData(userFlags, data),
      cached: false,
    });
  } catch (err) {
    console.error('[CATALOG] GET:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/catalog/refresh-cache — ADMIN / SUPERUSER ────────
router.post('/refresh-cache', requireRole(...CATALOG_WRITE_ROLES), async (req, res) => {
  try {
    await invalidateCatalogCache();
    const act = await fetchCatalogFromDb(false);
    const all = await fetchCatalogFromDb(true);
    await setCached(false, act);
    await setCached(true, all);
    return res.json({
      success: true,
      data: { message: 'Caché del catálogo actualizada desde la base de datos' },
    });
  } catch (err) {
    console.error('[CATALOG] refresh-cache:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/catalog/regularize-active — normalizar active ───
router.post('/regularize-active', requireRole(...CATALOG_WRITE_ROLES), async (req, res) => {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const stats = await regularizeCatalogActiveFlags(client);
    await client.query('COMMIT');
    await invalidateCatalogCache();
    return res.json({
      success: true,
      data: {
        message: `Regularizado: ${stats.categoriesFixed} categoría(s), ${stats.itemsFixed} ítem(s) corregidos, ${stats.itemsReactivated} ítem(s) reactivados en categorías activas.`,
        ...stats,
      },
    });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* noop */
    }
    console.error('[CATALOG] regularize-active:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  } finally {
    client.release();
  }
});

const reorderValidation = [
  body('orderedIds')
    .custom((arr) => {
      if (!Array.isArray(arr) || arr.length < 1) return false;
      return arr.every((id) => typeof id === 'string' && uuidValidate(id));
    })
    .withMessage('orderedIds debe ser un array de UUIDs'),
];

// ─── PATCH /api/catalog/categories/reorder — ADMIN ───────────────
router.patch('/categories/reorder', requireRole(...CATALOG_WRITE_ROLES), reorderValidation, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
    });
  }

  const { orderedIds } = req.body;
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    for (let i = 0; i < orderedIds.length; i++) {
      await client.query(`UPDATE catalog_categories SET sort_order = $1 WHERE id = $2`, [i, orderedIds[i]]);
    }
    await client.query('COMMIT');
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* noop */
    }
    client.release();
    console.error('[CATALOG] reorder:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
  client.release();
  await invalidateCatalogCache();
  return res.json({ success: true, data: { message: 'Orden actualizado' } });
});

const catBody = [
  body('nombre').notEmpty().withMessage('Nombre requerido'),
  body('codigoPrefix').optional().isString(),
  body('sortOrder').optional().isInt(),
  body('active').optional().isBoolean(),
  body('defaultApplyAdjustment').optional().isBoolean(),
  body('isKitCategory').optional().isBoolean(),
];

// ─── POST /api/catalog/categories — ADMIN ───────────────────────
router.post('/categories', requireRole(...CATALOG_WRITE_ROLES), catBody, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
    });
  }

  const { nombre, codigoPrefix, sortOrder, active, defaultApplyAdjustment, isKitCategory: isKit } = req.body;
  const nombrePlano = String(nombre || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim()
    .toUpperCase();
  let prefix = normalizePrefix(codigoPrefix);
  const wantsTelemetry = prefix === 'TEL' || nombrePlano === 'TELEMETRIA';
  if (wantsTelemetry) prefix = 'TEL';
  const defaultAdj = defaultApplyAdjustment !== false;
  const kitCat = wantsTelemetry ? false : isKit === true;
  if (wantsTelemetry) {
    const { rows: taken } = await pool.query(
      `SELECT * FROM catalog_categories
       WHERE is_telemetry_category IS TRUE OR upper(coalesce(codigo_prefix, '')) = 'TEL'
       ORDER BY is_telemetry_category DESC, active DESC
       LIMIT 1`
    );
    if (taken.length) {
      const row = taken[0];
      const { rows: maxRows } = await pool.query(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n
         FROM catalog_categories
         WHERE active IS TRUE AND id <> $1 AND sort_order < 90`,
        [row.id]
      );
      const nextOrder = Number(row.sort_order) >= 90 ? Number(maxRows[0].n) : Number(row.sort_order);
      await pool.query(
        `UPDATE catalog_categories
         SET active = true,
             is_telemetry_category = true,
             is_kit_category = false,
             codigo_prefix = 'TEL',
             sort_order = $2,
             updated_at = NOW()
         WHERE id = $1`,
        [row.id, nextOrder]
      );
      const { rows: refreshed } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [row.id]);
      await invalidateCatalogCache();
      return res.status(200).json({ success: true, data: mapCategory(refreshed[0]) });
    }
  }
  const prefixGuard = prefixReservedForTelemetry(prefix, wantsTelemetry);
  if (!prefixGuard.ok) {
    return res.status(400).json({
      success: false,
      error: { code: prefixGuard.code, message: prefixGuard.message },
    });
  }

  try {
    let so = sortOrder;
    if (so === undefined || so === null) {
      const { rows } = await pool.query(`SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM catalog_categories`);
      so = rows[0].n;
    }

    const { rows } = await pool.query(
      `INSERT INTO catalog_categories
        (nombre, codigo_prefix, sort_order, active, default_apply_adjustment, is_kit_category, is_telemetry_category)
       VALUES ($1, $2, $3, COALESCE($4, true), $5, $6, $7) RETURNING *`,
      [nombre.trim(), prefix, so, active, defaultAdj, kitCat, wantsTelemetry]
    );
    if (prefix) {
      await syncCategoryNextSeq(rows[0].id, prefix);
      const { rows: refreshed } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [rows[0].id]);
      rows[0] = refreshed[0];
    }
    await logCatalogChanges({
      entityType: 'CATEGORY',
      entityId: rows[0].id,
      entityLabel: rows[0].nombre,
      actorId: req.user.id,
      changeSource: 'DIRECT',
      changes: [{ field: 'nombre', oldValue: null, newValue: rows[0].nombre }],
    });
    await invalidateCatalogCache();
    return res.status(201).json({ success: true, data: mapCategory(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        success: false,
        error: {
          code: 'PREFIX_RESERVED',
          message: 'La categoría Telemetría ya existe. Edite el ítem y cámbielo a esa categoría.',
        },
      });
    }
    console.error('[CATALOG] create category:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

const catPutValidators = [
  param('id').isUUID(),
  body('nombre').optional().isString(),
  body('codigoPrefix').optional().isString(),
  body('sortOrder').optional().isInt(),
  body('active').optional().isBoolean(),
  body('defaultApplyAdjustment').optional().isBoolean(),
  body('isKitCategory').optional().isBoolean(),
  body('confirmPassword').optional().isString(),
];

async function runCategoryDeactivate(req, res, categoryId) {
  const password = req.body?.confirmPassword || req.body?.password;
  if (!password) {
    return res.status(400).json({
      success: false,
      error: {
        code: 'PASSWORD_REQUIRED',
        message: 'Ingrese su contraseña para desactivar la categoría',
      },
    });
  }
  const ok = await verifyUserPassword(req.user.id, password);
  if (!ok) {
    return res.status(403).json({
      success: false,
      error: { code: 'INVALID_PASSWORD', message: 'Contraseña incorrecta' },
    });
  }

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows: before } = await client.query(`SELECT * FROM catalog_categories WHERE id = $1`, [categoryId]);
    if (!before[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({
        success: false,
        error: { code: 'NOT_FOUND', message: 'Categoría no encontrada' },
      });
    }
    if (!before[0].active) {
      await client.query('ROLLBACK');
      return res.json({
        success: true,
        data: { message: 'La categoría ya estaba inactiva', movedItems: 0 },
      });
    }

    const { moved, categoryName } = await deactivateCatalogCategory(client, categoryId);
    await client.query('COMMIT');

    await logCatalogChanges({
      entityType: 'CATEGORY',
      entityId: categoryId,
      entityLabel: categoryName,
      actorId: req.user.id,
      changeSource: 'DIRECT',
      changes: [
        { field: 'active', oldValue: 'true', newValue: 'false' },
        {
          field: 'category_id',
          oldValue: categoryName,
          newValue: `${moved} ítem(s) → OTROS`,
        },
      ],
    });
    await invalidateCatalogCache();

    return res.json({
      success: true,
      data: {
        message: `Categoría desactivada. ${moved} ítem(s) reasignados a OTROS (no se eliminaron).`,
        movedItems: moved,
      },
    });
  } catch (err) {
    try {
      await client.query('ROLLBACK');
    } catch (_) {
      /* noop */
    }
    if (err.code === 'OTROS_PROTECTED') {
      return res.status(400).json({
        success: false,
        error: { code: 'OTROS_PROTECTED', message: err.message },
      });
    }
    console.error('[CATALOG] deactivate category:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  } finally {
    client.release();
  }
}

// ─── PUT /api/catalog/categories/:id — ADMIN ───────────────────
router.put('/categories/:id', requireRole(...CATALOG_WRITE_ROLES), catPutValidators, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
    });
  }

  const { nombre, codigoPrefix, sortOrder, active, defaultApplyAdjustment, isKitCategory: isKit, confirmPassword } = req.body;
  try {
    const { rows: before } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [req.params.id]);
    if (!before[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Categoría no encontrada' } });
    }

    const deactivating = active === false && before[0].active !== false;
    const reactivating = active === true && before[0].active === false;
    if (deactivating) {
      if (isOtrosCategory(before[0])) {
        return res.status(400).json({
          success: false,
          error: { code: 'OTROS_PROTECTED', message: 'La categoría OTROS no puede desactivarse' },
        });
      }
      if (!confirmPassword) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'PASSWORD_REQUIRED',
            message: 'Ingrese su contraseña para desactivar la categoría',
          },
        });
      }
      const ok = await verifyUserPassword(req.user.id, confirmPassword);
      if (!ok) {
        return res.status(403).json({
          success: false,
          error: { code: 'INVALID_PASSWORD', message: 'Contraseña incorrecta' },
        });
      }
    }

    const client = await pool.connect();
    let movedItems = 0;
    try {
      await client.query('BEGIN');

      if (deactivating) {
        const r = await deactivateCatalogCategory(client, req.params.id);
        movedItems = r.moved;
      }

      const fields = [];
      const vals = [];
      let i = 1;
      if (nombre !== undefined && String(nombre).trim() !== '') {
        fields.push(`nombre = $${i++}`);
        vals.push(String(nombre).trim());
      }
      if (codigoPrefix !== undefined) {
        const nextPrefix = normalizePrefix(codigoPrefix);
        const prefixGuard = prefixReservedForTelemetry(nextPrefix, before[0].is_telemetry_category === true);
        if (!prefixGuard.ok) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            error: { code: prefixGuard.code, message: prefixGuard.message },
          });
        }
        fields.push(`codigo_prefix = $${i++}`);
        vals.push(nextPrefix);
      }
      if (before[0].is_telemetry_category === true && isKit === true) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: {
            code: 'TELEMETRY_NOT_KIT',
            message: 'Telemetría no es una categoría de producto final',
          },
        });
      }
      if (sortOrder !== undefined) {
        fields.push(`sort_order = $${i++}`);
        vals.push(sortOrder);
      }
      if (active !== undefined && !deactivating) {
        fields.push(`active = $${i++}`);
        vals.push(normalizeBool(active, true));
      }
      if (defaultApplyAdjustment !== undefined) {
        fields.push(`default_apply_adjustment = $${i++}`);
        vals.push(!!defaultApplyAdjustment);
      }
      if (isKit !== undefined) {
        fields.push(`is_kit_category = $${i++}`);
        vals.push(!!isKit);
      }

      let after = before[0];
      if (fields.length > 0) {
        vals.push(req.params.id);
        const { rows } = await client.query(
          `UPDATE catalog_categories SET ${fields.join(', ')} WHERE id = $${i} RETURNING *`,
          vals
        );
        after = rows[0];
      } else if (deactivating) {
        const { rows } = await client.query(`SELECT * FROM catalog_categories WHERE id = $1`, [req.params.id]);
        after = rows[0];
      }

      if (fields.length === 0 && !deactivating) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Sin cambios' },
        });
      }

      if (reactivating) {
        await client.query(
          `UPDATE catalog_items SET active = true, updated_at = NOW()
           WHERE category_id = $1 AND active IS NOT TRUE`,
          [req.params.id]
        );
      }

      await client.query('COMMIT');

      const changes = categoryUpdateChanges(before[0], after);
      if (deactivating && movedItems > 0) {
        changes.push({
          field: 'category_id',
          oldValue: before[0].nombre,
          newValue: `${movedItems} ítem(s) → OTROS`,
        });
      }
      if (changes.length) {
        await logCatalogChanges({
          entityType: 'CATEGORY',
          entityId: after.id,
          entityLabel: after.nombre,
          actorId: req.user.id,
          changeSource: 'DIRECT',
          changes,
        });
      }
      if (codigoPrefix !== undefined && after.codigo_prefix) {
        await syncCategoryNextSeq(after.id, after.codigo_prefix);
        const { rows: refreshed } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [after.id]);
        after = refreshed[0];
      }
      await invalidateCatalogCache();
      return res.json({
        success: true,
        data: {
          ...mapCategory(after),
          movedItems: deactivating ? movedItems : undefined,
          deactivateMessage: deactivating
            ? `${movedItems} ítem(s) reasignados a OTROS (no eliminados).`
            : undefined,
        },
      });
    } catch (err) {
      try {
        await client.query('ROLLBACK');
      } catch (_) {
        /* noop */
      }
      throw err;
    } finally {
      client.release();
    }
  } catch (err) {
    if (err.code === 'OTROS_PROTECTED') {
      return res.status(400).json({
        success: false,
        error: { code: 'OTROS_PROTECTED', message: err.message },
      });
    }
    console.error('[CATALOG] update category:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/catalog/categories/:id/deactivate — ADMIN ─────────
router.post(
  '/categories/:id/deactivate',
  requireRole(...CATALOG_WRITE_ROLES),
  [param('id').isUUID(), body('confirmPassword').notEmpty().withMessage('Contraseña requerida')],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    return runCategoryDeactivate(req, res, req.params.id);
  }
);

// ─── DELETE /api/catalog/categories/:id — desactivar (legacy) ───
router.delete('/categories/:id', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  return res.status(400).json({
    success: false,
    error: {
      code: 'USE_DEACTIVATE_ENDPOINT',
      message: 'Use POST /api/catalog/categories/:id/deactivate con confirmPassword',
    },
  });
});

const itemBody = [
  body('categoryId').isUUID().withMessage('Categoría requerida'),
  body('codigo').notEmpty().withMessage('Código requerido'),
  body('descripcion').notEmpty().withMessage('Descripción requerida'),
  body('unidad').optional().isString(),
  body('tipo').isIn(['ACTIVO', 'CONSUMIBLE']).withMessage('Tipo inválido'),
  body('unitPrice').isFloat({ min: 0 }).withMessage('Precio inválido'),
  body('unitPriceIntl').optional({ nullable: true }).isFloat({ min: 0 }),
  body('hasDualPrice').optional().isBoolean(),
  body('sortOrder').optional().isInt(),
  body('active').optional().isBoolean(),
  body('released').optional().isBoolean(),
  body('telemetryEligible').optional().isBoolean(),
  body('kitConfigMode').optional().isIn(['LEGACY', 'BUILDER']),
  body('intlPriceAdjustPct').optional({ nullable: true }).isFloat({ min: -100, max: 1000 }),
];

// ─── POST /api/catalog/items — ADMIN ───────────────────────────
router.post('/items', requireRole(...CATALOG_WRITE_ROLES), itemBody, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
    });
  }

  const { categoryId, codigo, descripcion, unidad, tipo, unitPrice, unitPriceIntl, hasDualPrice, sortOrder, active, released } = req.body;
  const releasedFlag = released !== false;

  try {
    const { rows: catRows } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [categoryId]);
    if (!catRows.length) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_CATEGORY', message: 'Categoría no existe' },
      });
    }
    const cat = catRows[0];
    if (cat.codigo_prefix) {
      const v = await validateCategoryCodigo({
        codigo: codigo.trim(),
        prefix: cat.codigo_prefix,
        categoryId,
        isNew: true,
      });
      if (!v.ok) {
        return res.status(400).json({ success: false, error: { code: v.code, message: v.message } });
      }
    }

    let so = sortOrder;
    if (so === undefined || so === null) {
      const { rows } = await pool.query(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM catalog_items WHERE category_id = $1`,
        [categoryId]
      );
      so = rows[0].n;
    }

    const descCheck = await assertUniqueDescription(descripcion);
    if (!descCheck.ok) {
      return res.status(409).json({ success: false, error: { code: descCheck.code, message: descCheck.message } });
    }

    const isKitCat = cat.is_kit_category === true;
    const wantsTelemetryEligible =
      cat.is_telemetry_category === true ? false : req.body.telemetryEligible === true;
    const depsForCreate = Array.isArray(req.body.dependencies) ? req.body.dependencies : [];
    if (wantsTelemetryEligible) {
      const elig = canMarkTelemetryEligible({
        isKit: isKitCat,
        isTelemetryCategory: cat.is_telemetry_category === true,
        dependencyCount: depsForCreate.length,
      });
      if (!elig.ok) {
        return res.status(400).json({
          success: false,
          error: { code: elig.code, message: elig.message },
        });
      }
    }
    const telemetryEligible = wantsTelemetryEligible && depsForCreate.length === 0 && !isKitCat;
    const priceToInsert = isKitCat ? 0 : unitPrice;
    const dualFields = resolveDualPriceFields({
      isKit: isKitCat,
      unitPrice: priceToInsert,
      hasDualPrice,
      unitPriceIntl,
      intlPriceAdjustPct: req.body.intlPriceAdjustPct,
    });
    const kitConfigMode =
      isKitCat && String(req.body.kitConfigMode || '').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';

    const { rows } = await pool.query(
      `INSERT INTO catalog_items
        (category_id, codigo, descripcion, unidad, tipo, unit_price, unit_price_intl, has_dual_price,
         intl_price_adjust_pct, kit_config_mode, sort_order, active, released, telemetry_eligible, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, COALESCE($12, true), $13, $14, $15)
       RETURNING *`,
      [
        categoryId,
        codigo.trim(),
        descripcion.trim(),
        unidad || 'UND',
        tipo,
        priceToInsert,
        dualFields.unitPriceIntl,
        dualFields.hasDualPrice,
        dualFields.intlPriceAdjustPct,
        kitConfigMode,
        so,
        active,
        releasedFlag,
        telemetryEligible,
        req.user.id,
      ]
    );
    await logItemCreate(rows[0], req.user.id, 'DIRECT', null);
    if (Array.isArray(req.body.dependencies)) {
      try {
        await setItemDependencies(rows[0].id, req.body.dependencies, null, { kitConfigMode });
      } catch (depErr) {
        await pool.query(`UPDATE catalog_items SET active = false WHERE id = $1`, [rows[0].id]);
        return res.status(400).json({
          success: false,
          error: { code: depErr.code || 'INVALID_DEPS', message: depErr.message },
        });
      }
      if (req.body.dependencies.length > 0) {
        await pool.query(`UPDATE catalog_items SET telemetry_eligible = false WHERE id = $1`, [
          rows[0].id,
        ]);
        rows[0].telemetry_eligible = false;
      }
    }
    if (isKitCat) {
      const kitCheck = await assertKitDependencies(rows[0].id);
      if (!kitCheck.ok) {
        await pool.query(`UPDATE catalog_items SET active = false WHERE id = $1`, [rows[0].id]);
        return res.status(400).json({ success: false, error: { code: kitCheck.code, message: kitCheck.message } });
      }
      await recalcKitItemPrice(rows[0].id);
      const { rows: refreshed } = await pool.query(
        `SELECT i.*, c.nombre AS category_nombre, c.is_kit_category, c.is_telemetry_category,
          (SELECT COUNT(*)::int FROM catalog_item_dependencies d WHERE d.parent_item_id = i.id) AS dependency_count
         FROM catalog_items i JOIN catalog_categories c ON c.id = i.category_id WHERE i.id = $1`,
        [rows[0].id]
      );
      rows[0] = refreshed[0];
    }
    if (cat.codigo_prefix) {
      await afterItemCodigoSaved(categoryId, cat.codigo_prefix, rows[0].codigo);
    }
    await invalidateCatalogCache();
    return res.status(201).json({ success: true, data: mapItem(rows[0]) });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        success: false,
        error: { code: 'DUPLICATE_CODE', message: 'Ya existe un ítem con ese código en esta categoría' },
      });
    }
    console.error('[CATALOG] create item:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── PUT /api/catalog/items/:id — ADMIN ────────────────────────
router.put('/items/:id', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  const verr = validationResult(req);
  if (!verr.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: verr.array()[0].msg },
    });
  }

  const {
    categoryId,
    codigo,
    descripcion,
    unidad,
    tipo,
    unitPrice,
    unitPriceIntl,
    hasDualPrice,
    sortOrder,
    active,
    released,
    telemetryEligible,
    kitConfigMode,
    intlPriceAdjustPct,
  } = req.body;

  if (tipo !== undefined && !['ACTIVO', 'CONSUMIBLE'].includes(tipo)) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Tipo inválido' },
    });
  }

  try {
    const { rows: cur } = await pool.query(`SELECT * FROM catalog_items WHERE id = $1`, [req.params.id]);
    if (!cur[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
    }

    const targetCatId = categoryId !== undefined ? categoryId : cur[0].category_id;
    const { rows: catKitRows } = await pool.query(
      `SELECT * FROM catalog_categories WHERE id = $1`,
      [targetCatId]
    );
    if (!catKitRows[0]) {
      return res.status(400).json({
        success: false,
        error: { code: 'INVALID_CATEGORY', message: 'Categoría no existe' },
      });
    }
    const isKitItemCat = catKitRows[0].is_kit_category === true;
    const isTelemetryItemCat = catKitRows[0].is_telemetry_category === true;
    const categoryChanged = categoryId !== undefined && String(categoryId) !== String(cur[0].category_id);
    let nextCodigo = codigo !== undefined ? String(codigo).trim() : cur[0].codigo;
    if (
      categoryChanged &&
      catKitRows[0].codigo_prefix &&
      !codigoMatchesPrefix(nextCodigo, catKitRows[0].codigo_prefix)
    ) {
      const suggestion = await suggestNextCodigo(catKitRows[0]);
      if (suggestion.suggestedCodigo) nextCodigo = suggestion.suggestedCodigo;
    }

    const fields = [];
    const vals = [];
    let i = 1;

    if (categoryId !== undefined) {
      fields.push(`category_id = $${i++}`);
      vals.push(categoryId);
    }
    if (codigo !== undefined || nextCodigo !== cur[0].codigo) {
      fields.push(`codigo = $${i++}`);
      vals.push(nextCodigo);
    }
    if (descripcion !== undefined) {
      fields.push(`descripcion = $${i++}`);
      vals.push(descripcion.trim());
    }
    if (unidad !== undefined) {
      fields.push(`unidad = $${i++}`);
      vals.push(unidad);
    }
    if (tipo !== undefined) {
      fields.push(`tipo = $${i++}`);
      vals.push(tipo);
    }
    if (!isKitItemCat && (unitPrice !== undefined || hasDualPrice !== undefined || unitPriceIntl !== undefined || intlPriceAdjustPct !== undefined)) {
      const nextNational = unitPrice !== undefined ? unitPrice : Number(cur[0].unit_price);
      const dualFields = resolveDualPriceFields({
        isKit: false,
        unitPrice: nextNational,
        hasDualPrice: hasDualPrice !== undefined ? hasDualPrice : cur[0].has_dual_price,
        unitPriceIntl: unitPriceIntl !== undefined ? unitPriceIntl : cur[0].unit_price_intl,
        intlPriceAdjustPct:
          intlPriceAdjustPct !== undefined ? intlPriceAdjustPct : cur[0].intl_price_adjust_pct,
      });
      if (unitPrice !== undefined) {
        fields.push(`unit_price = $${i++}`);
        vals.push(unitPrice);
      }
      fields.push(`has_dual_price = $${i++}`);
      vals.push(dualFields.hasDualPrice);
      fields.push(`unit_price_intl = $${i++}`);
      vals.push(dualFields.unitPriceIntl);
      fields.push(`intl_price_adjust_pct = $${i++}`);
      vals.push(dualFields.intlPriceAdjustPct);
    }
    let nextTelemetryEligible;
    if (isTelemetryItemCat || isKitItemCat) {
      nextTelemetryEligible = false;
    } else if (telemetryEligible !== undefined) {
      const depCountPreview = Array.isArray(req.body.dependencies)
        ? req.body.dependencies.length
        : Number(cur[0].dependency_count) || 0;
      // dependency_count no está en cur; se calcula si piden eligible
      let depCount = depCountPreview;
      if (!Array.isArray(req.body.dependencies)) {
        const { rows: dc } = await pool.query(
          `SELECT COUNT(*)::int AS n FROM catalog_item_dependencies WHERE parent_item_id = $1`,
          [req.params.id]
        );
        depCount = dc[0]?.n || 0;
      }
      if (telemetryEligible === true) {
        const elig = canMarkTelemetryEligible({
          isKit: false,
          isTelemetryCategory: false,
          dependencyCount: depCount,
        });
        if (!elig.ok) {
          return res.status(400).json({
            success: false,
            error: { code: elig.code, message: elig.message },
          });
        }
      }
      nextTelemetryEligible = telemetryEligible === true && depCount === 0;
    }
    if (nextTelemetryEligible !== undefined || isTelemetryItemCat || isKitItemCat) {
      fields.push(`telemetry_eligible = $${i++}`);
      vals.push(
        isTelemetryItemCat || isKitItemCat
          ? false
          : nextTelemetryEligible !== undefined
            ? nextTelemetryEligible
            : false
      );
    }
    if (sortOrder !== undefined) {
      fields.push(`sort_order = $${i++}`);
      vals.push(sortOrder);
    }
    if (active !== undefined) {
      fields.push(`active = $${i++}`);
      vals.push(active);
    }
    if (released !== undefined) {
      fields.push(`released = $${i++}`);
      vals.push(!!released);
    }
    if (kitConfigMode !== undefined && isKitItemCat) {
      const mode = String(kitConfigMode).toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';
      fields.push(`kit_config_mode = $${i++}`);
      vals.push(mode);
    } else if (!isKitItemCat && (categoryId !== undefined || kitConfigMode !== undefined)) {
      fields.push(`kit_config_mode = $${i++}`);
      vals.push('LEGACY');
    }

    if (fields.length === 0 && req.body.dependencies === undefined) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Sin cambios' },
      });
    }

    let updatedRow = cur[0];
    if (fields.length > 0) {
      const targetCatId = categoryId !== undefined ? categoryId : cur[0].category_id;
      const targetCodigo = nextCodigo;
      const targetDesc = descripcion !== undefined ? descripcion.trim() : cur[0].descripcion;
      if (descripcion !== undefined) {
        const descCheck = await assertUniqueDescription(targetDesc, req.params.id);
        if (!descCheck.ok) {
          return res.status(409).json({ success: false, error: { code: descCheck.code, message: descCheck.message } });
        }
      }
      const { rows: catRows } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [targetCatId]);
      const cat = catRows[0];
      if (cat?.codigo_prefix && (codigo !== undefined || categoryId !== undefined)) {
        const v = await validateCategoryCodigo({
          codigo: targetCodigo,
          prefix: cat.codigo_prefix,
          categoryId: targetCatId,
          excludeItemId: req.params.id,
          previousCodigo: cur[0].codigo,
          isNew: false,
        });
        if (!v.ok) {
          return res.status(400).json({ success: false, error: { code: v.code, message: v.message } });
        }
      }

      vals.push(req.params.id);
      const { rows } = await pool.query(
        `UPDATE catalog_items SET ${fields.join(', ')} WHERE id = $${i} RETURNING *`,
        vals
      );
      updatedRow = rows[0];
      const changes = itemUpdateChanges(cur[0], rows[0]);
      if (changes.length) {
        await logCatalogChanges({
          entityType: 'ITEM',
          entityId: rows[0].id,
          entityLabel: rows[0].codigo,
          actorId: req.user.id,
          changeSource: 'DIRECT',
          changes,
        });
      }
      const { rows: catAfter } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [
        rows[0].category_id,
      ]);
      if (catAfter[0]?.codigo_prefix) {
        await afterItemCodigoSaved(rows[0].category_id, catAfter[0].codigo_prefix, rows[0].codigo);
      }
    }

    let kitWarning = null;
    if (req.body.dependencies !== undefined) {
      const modeForDeps =
        kitConfigMode !== undefined
          ? String(kitConfigMode).toUpperCase() === 'BUILDER'
            ? 'BUILDER'
            : 'LEGACY'
          : undefined;
      try {
        await setItemDependencies(req.params.id, req.body.dependencies, null, {
          kitConfigMode: modeForDeps || (isKitItemCat ? undefined : 'LEGACY'),
        });
      } catch (depErr) {
        return res.status(400).json({
          success: false,
          error: { code: depErr.code || 'INVALID_DEPS', message: depErr.message },
        });
      }
      if (Array.isArray(req.body.dependencies) && req.body.dependencies.length > 0) {
        await pool.query(`UPDATE catalog_items SET telemetry_eligible = false WHERE id = $1`, [
          req.params.id,
        ]);
      }
      const kitCheck = await assertKitDependencies(req.params.id);
      if (!kitCheck.ok) {
        return res.status(400).json({ success: false, error: { code: kitCheck.code, message: kitCheck.message } });
      }
      kitWarning = kitCheck.warning || null;
      if (await isKitCategory((await pool.query(`SELECT category_id FROM catalog_items WHERE id = $1`, [req.params.id])).rows[0]?.category_id)) {
        await recalcKitItemPrice(req.params.id);
        const { rows: refreshed } = await pool.query(`SELECT * FROM catalog_items WHERE id = $1`, [req.params.id]);
        updatedRow = refreshed[0];
      }
    } else if (isKitItemCat) {
      await recalcKitItemPrice(req.params.id);
      const { rows: refreshed } = await pool.query(`SELECT * FROM catalog_items WHERE id = $1`, [req.params.id]);
      updatedRow = refreshed[0];
    }

    // Cascada: si cambió precio de un hijo, actualizar padres KIT
    if (!isKitItemCat && (unitPrice !== undefined || unitPriceIntl !== undefined || hasDualPrice !== undefined)) {
      await recalcParentKitPrices(req.params.id);
    } else if (isKitItemCat) {
      await recalcParentKitPrices(req.params.id);
    }

    await invalidateCatalogCache();
    const { rows: outItem } = await pool.query(
      `SELECT i.*, c.nombre AS category_nombre, c.is_kit_category, c.is_telemetry_category,
        (SELECT COUNT(*)::int FROM catalog_item_dependencies d WHERE d.parent_item_id = i.id) AS dependency_count
       FROM catalog_items i JOIN catalog_categories c ON c.id = i.category_id WHERE i.id = $1`,
      [req.params.id]
    );
    return res.json({
      success: true,
      data: mapItem(outItem[0] || updatedRow),
      ...(kitWarning ? { warning: kitWarning } : {}),
    });
  } catch (err) {
    if (err.code === '23505') {
      return res.status(409).json({
        success: false,
        error: { code: 'DUPLICATE_CODE', message: 'Ya existe un ítem con ese código en esta categoría' },
      });
    }
    console.error('[CATALOG] update item:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── GET /api/catalog/items/:id/dependencies ───────────────────
router.get('/items/:id/dependencies', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  try {
    const { rows: item } = await pool.query(`SELECT id FROM catalog_items WHERE id = $1`, [req.params.id]);
    if (!item[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
    }
    const deps = await fetchDirectDependencies(req.params.id);
    return res.json({ success: true, data: { dependencies: deps } });
  } catch (err) {
    console.error('[CATALOG] item dependencies get:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/catalog/items/:id/regularize — LEGACY → BUILDER con historial ─
router.post(
  '/items/:id/regularize',
  requireRole(...CATALOG_WRITE_ROLES),
  [param('id').isUUID(), body('dependencies').isArray({ min: 1 })],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'dependencies[] requerido' },
      });
    }
    try {
      const result = await applyKitRegularize({
        itemId: req.params.id,
        dependencies: req.body.dependencies,
        excluded: req.body.excluded || [],
        actorId: req.user.id,
        notes: req.body.notes || null,
      });
      return res.json({
        success: true,
        data: {
          logId: result.logId,
          migratedAt: result.migratedAt,
          excludedCount: result.excludedCount,
          item: mapItem(result.item),
        },
        ...(result.warning ? { warning: result.warning } : {}),
      });
    } catch (err) {
      const code = err.code || 'SERVER_ERROR';
      const status =
        code === 'NOT_FOUND' || code === 'ITEM_GONE'
          ? 404
          : code === 'ALREADY_BUILDER' ||
              code === 'NOT_KIT' ||
              code === 'INCOMPLETE' ||
              code === 'EMPTY_BOM' ||
              code === 'OVERLAP' ||
              code === 'UNKNOWN_CHILD' ||
              code === 'INVALID_DEPS' ||
              code === 'INVALID_KIT' ||
              code === 'KIT_BUILDER_EMPTY' ||
              code === 'KIT_OPTION_NO_GROUP'
            ? 400
            : 500;
      if (status === 500) console.error('[CATALOG] regularize:', err);
      return res.status(status).json({
        success: false,
        error: { code: typeof code === 'string' ? code : 'SERVER_ERROR', message: err.message || 'Error al regularizar' },
      });
    }
  }
);

// ─── GET /api/catalog/items/:id/kit-template — presupuesto (productos finales)
router.get('/items/:id/kit-template', requireAuth, [param('id').isUUID()], async (req, res) => {
  try {
    const userFlags = await loadUserFlags(req.user.id);
    const rootKitId =
      req.query.rootKitId && uuidValidate(req.query.rootKitId)
        ? req.query.rootKitId
        : req.query.parentItemId && uuidValidate(req.query.parentItemId)
          ? req.query.parentItemId
          : null;
    const access = await assertBudgetCatalogItemAccess(req.params.id, userFlags, { rootKitId });
    if (!access.ok) {
      return res.status(404).json({
        success: false,
        error: { code: access.code || 'NOT_FOUND', message: access.message || 'Ítem no encontrado' },
      });
    }
    const qty = req.query.qty != null ? Number(req.query.qty) : 1;
    const projectId = req.query.projectId;
    let market = 'NACIONAL';
    if (projectId && uuidValidate(projectId)) {
      market = await getProjectQuotationMarket(projectId);
    }
    const template = await resolveKitTemplate(req.params.id, qty, null, {
      market,
      expandNestedDefaults: req.query.expandNested !== '0',
    });
    if (!template) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
    }
    // Precios ya aplicados por mercado en resolveKitTemplate; re-aplicar por si hay overrides
    const lines = await applyProjectMarketToLines(req, template.lines || []);
    const templatePrice =
      Math.round(
        lines
          .filter((l) => l.included !== false)
          .reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice), 0) * 100
      ) / 100;
    const effectiveRoot = rootKitId || template.catalogItemId;
    return res.json({
      success: true,
      data: sanitizeKitTemplate(userFlags, {
        ...template,
        lines,
        templatePrice,
        quotationMarket: market,
        rootKitId: effectiveRoot,
      }),
    });
  } catch (err) {
    if (err.code === 'NOT_KIT_ITEM') {
      return res.status(400).json({ success: false, error: { code: err.code, message: err.message } });
    }
    console.error('[CATALOG] kit template:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── GET /api/catalog/items/:id/dependency-bundle — presupuesto
router.get('/items/:id/dependency-bundle', requireAuth, [param('id').isUUID()], async (req, res) => {
  try {
    const userFlags = await loadUserFlags(req.user.id);
    const rootKitId =
      req.query.rootKitId && uuidValidate(req.query.rootKitId)
        ? req.query.rootKitId
        : req.query.parentItemId && uuidValidate(req.query.parentItemId)
          ? req.query.parentItemId
          : null;
    const access = await assertBudgetCatalogItemAccess(req.params.id, userFlags, { rootKitId });
    if (!access.ok) {
      return res.status(404).json({
        success: false,
        error: { code: access.code || 'NOT_FOUND', message: access.message || 'Ítem no encontrado' },
      });
    }
    const qty = req.query.qty != null ? Number(req.query.qty) : 1;
    const formId =
      req.query.formId && uuidValidate(req.query.formId) ? req.query.formId : null;
    const bundle = await resolveDependencyBundle(req.params.id, qty, null, { formId });
    if (!bundle) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
    }
    if (bundle.errorCode === 'FORMS_REQUIRED') {
      return res.status(400).json({
        success: false,
        error: { code: bundle.errorCode, message: bundle.message },
      });
    }
    const lines = await applyProjectMarketToLines(req, bundle.lines || []);
    return res.json({
      success: true,
      data: sanitizeDependencyBundle(userFlags, { ...bundle, lines }),
    });
  } catch (err) {
    console.error('[CATALOG] dependency bundle:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── GET /api/catalog/items/:id/install-forms ──────────────────
router.get('/items/:id/install-forms', requireAuth, [param('id').isUUID()], async (req, res) => {
  try {
    const { rows } = await pool.query(
      `SELECT id, install_forms_enabled FROM catalog_items WHERE id = $1`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
    }
    const forms = await fetchInstallForms(req.params.id, null, { includeInactive: true });
    const deps = await fetchDirectDependencies(req.params.id);
    const formsWithDeps = forms.map((f) => ({
      ...f,
      dependencies: deps
        .filter((d) => d.installFormId === f.id)
        .map((d) => ({
          childItemId: d.childItemId,
          qty: d.qty,
          child: d.child,
        })),
    }));
    return res.json({
      success: true,
      data: {
        installFormsEnabled: rows[0].install_forms_enabled === true,
        forms: formsWithDeps,
        defaultFormId: forms.find((f) => f.isDefault)?.id || forms[0]?.id || null,
      },
    });
  } catch (err) {
    console.error('[CATALOG] install-forms get:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── PUT /api/catalog/items/:id/install-forms ──────────────────
router.put(
  '/items/:id/install-forms',
  requireRole(...CATALOG_WRITE_ROLES),
  [param('id').isUUID(), body('enabled').isBoolean(), body('forms').optional().isArray()],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    try {
      const { rows: item } = await pool.query(
        `SELECT i.id, c.is_kit_category FROM catalog_items i
         JOIN catalog_categories c ON c.id = i.category_id WHERE i.id = $1`,
        [req.params.id]
      );
      if (!item[0]) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
      }
      if (item[0].is_kit_category) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'KIT_NO_INSTALL_FORMS',
            message: 'Las formas de instalación no aplican a productos finales (kits)',
          },
        });
      }
      const enabled = req.body.enabled === true;
      if (!enabled) {
        await clearItemInstallForms(req.params.id);
        await invalidateCatalogCache();
        return res.json({
          success: true,
          data: { installFormsEnabled: false, forms: [] },
        });
      }
      await setItemInstallForms(req.params.id, req.body.forms || []);
      await invalidateCatalogCache();
      const forms = await fetchInstallForms(req.params.id, null, { includeInactive: true });
      const deps = await fetchDirectDependencies(req.params.id);
      const formsWithDeps = forms.map((f) => ({
        ...f,
        dependencies: deps
          .filter((d) => d.installFormId === f.id)
          .map((d) => ({ childItemId: d.childItemId, qty: d.qty, child: d.child })),
      }));
      return res.json({
        success: true,
        data: {
          installFormsEnabled: true,
          forms: formsWithDeps,
          defaultFormId: forms.find((f) => f.isDefault)?.id || forms[0]?.id || null,
        },
      });
    } catch (err) {
      if (err.code) {
        return res.status(400).json({ success: false, error: { code: err.code, message: err.message } });
      }
      console.error('[CATALOG] install-forms put:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── PUT /api/catalog/items/:id/dependencies ───────────────────
router.put(
  '/items/:id/dependencies',
  requireRole(...CATALOG_WRITE_ROLES),
  [
    param('id').isUUID(),
    body('dependencies').isArray(),
    body('dependencies.*.childItemId').isUUID(),
    body('dependencies.*.qty').isFloat({ min: 0.001 }),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    try {
      const { rows: item } = await pool.query(`SELECT id FROM catalog_items WHERE id = $1`, [req.params.id]);
      if (!item[0]) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
      }
      const count = await setItemDependencies(req.params.id, req.body.dependencies);
      if (Array.isArray(req.body.dependencies) && req.body.dependencies.length > 0) {
        await pool.query(`UPDATE catalog_items SET telemetry_eligible = false WHERE id = $1`, [
          req.params.id,
        ]);
      }
      const kitCheck = await assertKitDependencies(req.params.id);
      if (!kitCheck.ok) {
        return res.status(400).json({ success: false, error: { code: kitCheck.code, message: kitCheck.message } });
      }
      const { rows: catRow } = await pool.query(
        `SELECT c.is_kit_category FROM catalog_items i JOIN catalog_categories c ON c.id = i.category_id WHERE i.id = $1`,
        [req.params.id]
      );
      if (catRow[0]?.is_kit_category) {
        await recalcKitItemPrice(req.params.id);
      }
      await invalidateCatalogCache();
      const deps = await fetchDirectDependencies(req.params.id);
      return res.json({
        success: true,
        data: { count, dependencies: deps },
        ...(kitCheck.warning ? { warning: kitCheck.warning } : {}),
      });
    } catch (err) {
      if (err.code) {
        return res.status(400).json({ success: false, error: { code: err.code, message: err.message } });
      }
      console.error('[CATALOG] item dependencies put:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── DELETE /api/catalog/items/:id — desactivar — ADMIN ────────
router.delete('/items/:id', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
    });
  }

  try {
    const { rows: before } = await pool.query(`SELECT * FROM catalog_items WHERE id = $1`, [req.params.id]);
    if (!before[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
    }
    await pool.query(`UPDATE catalog_items SET active = false WHERE id = $1`, [req.params.id]);
    if (before[0].active) {
      await logCatalogChanges({
        entityType: 'ITEM',
        entityId: req.params.id,
        entityLabel: before[0].codigo,
        actorId: req.user.id,
        changeSource: 'DIRECT',
        changes: [{ field: 'active', oldValue: 'true', newValue: 'false' }],
      });
    }
    await invalidateCatalogCache();
    return res.json({ success: true, data: { message: 'Ítem desactivado' } });
  } catch (err) {
    console.error('[CATALOG] delete item:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── GET /api/catalog/categories/:id/next-codigo — sugerencia ───
router.get('/categories/:id/next-codigo', requireRole('ADMIN', 'SEMIADMIN', 'SUPERUSER', 'COMERCIAL'), [param('id').isUUID()], async (req, res) => {
  try {
    const { rows } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [req.params.id]);
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Categoría no encontrada' } });
    }
    const suggestion = await suggestNextCodigo(rows[0]);
    return res.json({ success: true, data: suggestion });
  } catch (err) {
    console.error('[CATALOG] next-codigo:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/catalog/categories/:id/regularize-codigos ────────
router.post(
  '/categories/:id/regularize-codigos',
  requireRole(...CATALOG_WRITE_ROLES),
  [param('id').isUUID()],
  async (req, res) => {
    try {
      const { rows } = await pool.query(`SELECT * FROM catalog_categories WHERE id = $1`, [req.params.id]);
      if (!rows[0]) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Categoría no encontrada' } });
      }
      if (!rows[0].codigo_prefix) {
        return res.status(400).json({
          success: false,
          error: { code: 'NO_PREFIX', message: 'La categoría no tiene prefijo configurado' },
        });
      }
      const next = await syncCategoryNextSeq(rows[0].id, rows[0].codigo_prefix);
      const suggestion = await suggestNextCodigo(rows[0]);
      return res.json({
        success: true,
        data: { nextSeq: next, suggestedCodigo: suggestion.suggestedCodigo, maxSeq: suggestion.maxSeq },
      });
    } catch (err) {
      console.error('[CATALOG] regularize:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── Prefijos — regularización masiva (SUPERUSER) ───────────────
router.get('/prefix-regularization/preview', requireRole('SUPERUSER'), async (req, res) => {
  try {
    const data = await previewPrefixRegularization();
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[CATALOG] prefix preview:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post(
  '/prefix-regularization/apply',
  requireRole('SUPERUSER'),
  [
    body('confirm').custom((v) => v === true || v === 'true').withMessage('Debe confirmar la operación'),
    body('fixInvalidCodigos').optional().isBoolean(),
    body('categoryIds').optional().isArray(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    try {
      const result = await applyPrefixRegularization(
        {
          fixInvalidCodigos: req.body.fixInvalidCodigos !== false,
          categoryIds: req.body.categoryIds,
        },
        req.user.id
      );
      await invalidateCatalogCache();
      return res.json({ success: true, data: result });
    } catch (err) {
      console.error('[CATALOG] prefix apply:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── Ajuste masivo precio internacional — ADMIN / SUPERUSER ─────
router.get('/intl-price-adjust/preview', requireRole(...CATALOG_WRITE_ROLES), async (req, res) => {
  try {
    const data = await previewMassIntlAdjust({
      pct: req.query.pct,
      categoryId: req.query.categoryId || null,
      groupId: req.query.groupId || null,
      onlyActive: req.query.onlyActive !== 'false',
      onlyWithDual: req.query.onlyWithDual === 'true',
      enableDual: req.query.enableDual !== 'false',
    });
    return res.json({ success: true, data });
  } catch (err) {
    if (err.code === 'INVALID_PCT' || err.code === 'NOT_FOUND') {
      return res.status(400).json({ success: false, error: { code: err.code, message: err.message } });
    }
    console.error('[CATALOG] intl preview:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/intl-price-adjust/apply', requireRole(...CATALOG_WRITE_ROLES), async (req, res) => {
  try {
    const data = await applyMassIntlAdjust({
      pct: req.body.pct,
      categoryId: req.body.categoryId || null,
      groupId: req.body.groupId || null,
      itemIds: Array.isArray(req.body.itemIds) ? req.body.itemIds : null,
      onlyActive: req.body.onlyActive !== false,
      onlyWithDual: req.body.onlyWithDual === true,
      enableDual: req.body.enableDual !== false,
      confirm: req.body.confirm === true,
      syncGroupPct: req.body.syncGroupPct !== false,
    });
    await invalidateCatalogCache();
    return res.json({ success: true, data });
  } catch (err) {
    if (err.code === 'INVALID_PCT' || err.code === 'CONFIRM_REQUIRED' || err.code === 'NOT_FOUND') {
      return res.status(400).json({ success: false, error: { code: err.code, message: err.message } });
    }
    console.error('[CATALOG] intl apply:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.get('/intl-price-groups', requireRole(...CATALOG_WRITE_ROLES), async (req, res) => {
  try {
    const groups = await listIntlPriceGroups();
    return res.json({ success: true, data: { groups } });
  } catch (err) {
    console.error('[CATALOG] intl groups list:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.get('/intl-price-groups/:id', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  try {
    const group = await getIntlPriceGroup(req.params.id);
    if (!group) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Grupo no encontrado' } });
    }
    return res.json({ success: true, data: group });
  } catch (err) {
    console.error('[CATALOG] intl group get:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/intl-price-groups', requireRole(...CATALOG_WRITE_ROLES), async (req, res) => {
  try {
    const group = await createIntlPriceGroup({
      nombre: req.body.nombre,
      adjustPct: req.body.adjustPct,
      notes: req.body.notes,
      itemIds: req.body.itemIds,
      userId: req.user.id,
    });
    return res.status(201).json({ success: true, data: group });
  } catch (err) {
    if (['VALIDATION_ERROR', 'INVALID_PCT', 'DUPLICATE_NAME'].includes(err.code)) {
      return res.status(400).json({ success: false, error: { code: err.code, message: err.message } });
    }
    console.error('[CATALOG] intl group create:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.put('/intl-price-groups/:id', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  try {
    const group = await updateIntlPriceGroup(req.params.id, {
      nombre: req.body.nombre,
      adjustPct: req.body.adjustPct,
      notes: req.body.notes,
      active: req.body.active,
      itemIds: req.body.itemIds,
    });
    return res.json({ success: true, data: group });
  } catch (err) {
    if (['VALIDATION_ERROR', 'INVALID_PCT', 'DUPLICATE_NAME', 'NOT_FOUND'].includes(err.code)) {
      return res.status(err.code === 'NOT_FOUND' ? 404 : 400).json({
        success: false,
        error: { code: err.code, message: err.message },
      });
    }
    console.error('[CATALOG] intl group update:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.delete('/intl-price-groups/:id', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  try {
    await deleteIntlPriceGroup(req.params.id);
    return res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    if (err.code === 'NOT_FOUND') {
      return res.status(404).json({ success: false, error: { code: err.code, message: err.message } });
    }
    console.error('[CATALOG] intl group delete:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── GET /api/catalog/categories/:id/history — ADMIN ────────────
router.get('/categories/:id/history', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  try {
    const data = await fetchCatalogHistory('CATEGORY', req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[CATALOG] category history:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── GET /api/catalog/items/:id/history — ADMIN ─────────────────
router.get('/items/:id/history', requireRole(...CATALOG_WRITE_ROLES), [param('id').isUUID()], async (req, res) => {
  try {
    const data = await fetchCatalogHistory('ITEM', req.params.id);
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[CATALOG] item history:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
