const express = require('express');
const multer = require('multer');
const { body, validationResult } = require('express-validator');
const { pool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAuditEvent } = require('../middleware/audit');
const { getClientIp } = require('../utils/ip');
const { canReadProject, canWriteProject, canEditProjectKits, rejectPlanManager } = require('../utils/projectAccess');
const { isSuperuser } = require('../utils/userRoles');
const { loadShareContext } = require('../utils/projectShare');
const {
  parseBudgetImportBuffer,
  buildCatalogMatchMaps,
  validateImportRows,
  buildProjectItemsExportSheet,
  buildProjectItemsExportCsv,
  partitionImportItems,
} = require('../lib/budgetItemsExcel');
const { isKitItem } = require('../lib/catalogKit');
const { fetchDirectDependencies } = require('../lib/catalogItemDependencies');
const {
  suggestNextInstanceLabel,
  fetchBundleEditPayload,
  createProjectBundle,
  updateProjectBundle,
  recalcBundleHeaderTotals,
} = require('../lib/projectItemBundles');
const {
  createInstallBundle,
  fetchInstallBundleEditPayload,
  updateInstallBundleInPlace,
  scaleInstallBundleQty,
} = require('../lib/projectInstallBundles');
const { resolveUnitPrice, getProjectQuotationMarket } = require('../lib/pricingMarket');
const { totalsFromRows } = require('../lib/budgetTotals');
const {
  loadUserFlags,
  canSeeItemPrices,
  sanitizeBudgetItemsResponse,
  sanitizeBundleEditPayload,
} = require('../lib/commercialVisibility');
const { recordBudgetRevision } = require('../lib/budgetRevisions');
const {
  commercialPricePatch,
  reviewerPricePatch,
  canReviewBudgetPrices,
  priceApprovalMeta,
  canApproveProjectPrices,
  hasPendingPrices,
  loadPriceApprovalState,
  upsertPriceApprovalRequest,
  resolveRequestIfNoPending,
  countOpenPriceApprovalRequestsForReviewer,
} = require('../lib/projectItemPriceApproval');

const uploadBudgetImport = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter(req, file, cb) {
    const ok =
      file.mimetype === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
      file.mimetype === 'application/vnd.ms-excel' ||
      file.mimetype === 'text/csv' ||
      file.mimetype === 'application/csv' ||
      file.mimetype === 'text/plain' ||
      file.mimetype === 'application/octet-stream' ||
      /\.(xlsx|xls|csv)$/i.test(file.originalname);
    if (!ok) {
      return cb(new Error('Solo se permiten archivos .xlsx, .xls o .csv'));
    }
    cb(null, true);
  },
});

const router = express.Router();
router.use(requireAuth);

router.get(
  '/price-approvals/pending-count',
  requireRole('ADMIN', 'SEMIADMIN', 'SUPERUSER'),
  async (req, res) => {
    try {
      const count = await countOpenPriceApprovalRequestsForReviewer(req.user);
      return res.json({ success: true, data: { count } });
    } catch (err) {
      console.error('[PROJECT_ITEMS] price-approvals pending-count:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

/** Lista ítems con nombre de categoría (LEFT JOIN). */
const ITEMS_SELECT = `
  SELECT pi.*, cc.nombre AS category_nombre,
    u.email AS created_by_email,
    TRIM(CONCAT(ce.nombres, ' ', ce.apellidos)) AS created_by_name,
    uu.email AS updated_by_email,
    TRIM(CONCAT(ue.nombres, ' ', ue.apellidos)) AS updated_by_name,
    b.display_name AS bundle_display_name, b.instance_label AS bundle_instance_label,
    b.discount_pct AS bundle_discount_pct,
    b.telemetry_enabled AS bundle_telemetry_enabled,
    b.bundle_kind AS bundle_kind,
    b.install_form_id AS bundle_install_form_id,
    b.install_form_code AS bundle_install_form_code,
    b.install_form_label AS bundle_install_form_label,
    pi.qty_per_main
  FROM project_items pi
  LEFT JOIN catalog_categories cc ON cc.id = pi.category_id
  LEFT JOIN users u ON u.id = pi.created_by
  LEFT JOIN employees ce ON ce.user_id = pi.created_by
  LEFT JOIN users uu ON uu.id = pi.updated_by
  LEFT JOIN employees ue ON ue.user_id = pi.updated_by
  LEFT JOIN project_item_bundles b ON b.id = pi.bundle_id
`;

function mapItem(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    catalogItemId: row.catalog_item_id,
    codigo: row.codigo,
    descripcion: row.descripcion,
    unidad: row.unidad,
    tipo: row.tipo,
    unitPrice: row.unit_price != null ? Number(row.unit_price) : 0,
    /** Precio de lista / referencia al dar de alta la línea (catálogo o pieza custom). */
    officialUnitPrice: row.official_unit_price != null ? Number(row.official_unit_price) : null,
    qty: row.qty != null ? Number(row.qty) : 0,
    subtotal: row.subtotal != null ? Number(row.subtotal) : 0,
    isCustom: row.is_custom,
    categoryId: row.category_id ?? null,
    categoryNombre: row.category_nombre ?? null,
    createdBy: row.created_by ?? null,
    createdByEmail: row.created_by_email ?? null,
    createdByName: row.created_by_name?.trim() || row.created_by_email || null,
    updatedBy: row.updated_by ?? null,
    updatedByEmail: row.updated_by_email ?? null,
    updatedByName: row.updated_by_name?.trim() || row.updated_by_email || null,
    sortOrder: row.sort_order,
    applyAdjustment: row.apply_adjustment !== false,
    bundleId: row.bundle_id ?? null,
    isBundleHeader: row.is_bundle_header === true,
    isBundleComponent: row.is_bundle_component === true,
    bundleDisplayName: row.bundle_display_name ?? null,
    bundleInstanceLabel: row.bundle_instance_label ?? null,
    bundleDiscountPct: row.bundle_discount_pct != null ? Number(row.bundle_discount_pct) : 0,
    bundleTelemetryEnabled: row.bundle_telemetry_enabled === true,
    bundleKind: row.bundle_kind || (row.bundle_id ? 'KIT' : null),
    bundleInstallFormId: row.bundle_install_form_id ?? null,
    bundleInstallFormCode: row.bundle_install_form_code ?? null,
    bundleInstallFormLabel: row.bundle_install_form_label ?? null,
    componentGroupKey: row.component_group_key ?? null,
    componentGroupLabel: row.component_group_label ?? null,
    componentGroupSort: row.component_group_sort != null ? Number(row.component_group_sort) : 0,
    qtyPerMain: row.qty_per_main != null ? Number(row.qty_per_main) : null,
    priceStatus: String(row.price_status || 'APPROVED').toUpperCase(),
    pricePending: String(row.price_status || '').toUpperCase() === 'PENDING',
    approvedUnitPrice: row.approved_unit_price != null ? Number(row.approved_unit_price) : null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function itemsResponse(mappedItems, extra = {}) {
  return {
    items: mappedItems,
    ...priceApprovalMeta(mappedItems),
    ...extra,
  };
}

async function loadProject(req, res, id) {
  if (rejectPlanManager(req, res)) return null;
  const { rows } = await pool.query(`SELECT * FROM projects WHERE id = $1`, [id]);
  if (!rows[0]) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Proyecto no encontrado' } });
    return null;
  }
  const p = rows[0];
  const shareCtx = await loadShareContext(req.user, p);
  if (!canReadProject(req.user, p, shareCtx)) {
    res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    return null;
  }
  if (p.deleted_at && !isSuperuser(req.user)) {
    res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Proyecto no encontrado' } });
    return null;
  }
  p._shareCtx = shareCtx;
  return p;
}

function auditItemPayload(user, itemData) {
  if (!itemData) return null;
  return {
    ...itemData,
    actorId: user.id,
    actorEmail: user.email || null,
  };
}

async function touchProjectUpdated(projectId, client = pool) {
  await client.query(`UPDATE projects SET updated_at = NOW() WHERE id = $1`, [projectId]);
}

async function snapshotBudget(projectId, user, cause, client = pool) {
  return recordBudgetRevision(projectId, { actorId: user?.id, cause }, client);
}

async function fetchItemRow(client, id) {
  const { rows } = await client.query(`${ITEMS_SELECT} WHERE pi.id = $1`, [id]);
  return rows[0];
}

/** Hereda checkbox «Ajuste» M1 desde la categoría del catálogo (default true). */
async function resolveDefaultApplyAdjustment(client, categoryId) {
  if (!categoryId) return true;
  const { rows } = await client.query(
    `SELECT default_apply_adjustment FROM catalog_categories WHERE id = $1`,
    [categoryId]
  );
  if (!rows[0]) return true;
  return rows[0].default_apply_adjustment !== false;
}

/**
 * Inserta o suma cantidad a línea de catálogo (mismo criterio que POST /items).
 * @returns {Promise<{ merged: boolean, outRow: object, errorCode?: string }>}
 */
async function assertFlatCatalogAddAllowed(client, catalogItemId) {
  if (await isKitItem(catalogItemId, client)) {
    return {
      ok: false,
      errorCode: 'KIT_REQUIRES_BUNDLE',
      message: 'Los productos finales (KIT) deben agregarse con el modal de conjunto',
    };
  }
  const deps = await fetchDirectDependencies(catalogItemId, client);
  if (deps.length > 0) {
    return {
      ok: false,
      errorCode: 'ITEM_HAS_DEPENDENCIES',
      message: 'Este ítem tiene dependencias: use el selector de componentes al agregarlo',
    };
  }
  return { ok: true };
}

async function addCatalogItemToProject(
  client,
  { projectId, userId, catalogItemId, qty, unitPriceOverride, ip, skipDependencyGuard = false }
) {
  const { rows: catRows } = await client.query(
    `SELECT * FROM catalog_items WHERE id = $1 AND active = true`,
    [catalogItemId]
  );
  if (!catRows[0]) {
    return { merged: false, outRow: null, errorCode: 'INVALID_CATALOG' };
  }
  if (!skipDependencyGuard) {
    const flatCheck = await assertFlatCatalogAddAllowed(client, catalogItemId);
    if (!flatCheck.ok) {
      return { merged: false, outRow: null, errorCode: flatCheck.errorCode, message: flatCheck.message };
    }
  } else if (await isKitItem(catalogItemId, client)) {
    return {
      merged: false,
      outRow: null,
      errorCode: 'KIT_REQUIRES_BUNDLE',
      message: 'Los productos finales (KIT) deben agregarse con el modal de conjunto',
    };
  }
  const cat = catRows[0];
  const market = await getProjectQuotationMarket(projectId, client);
  const listPrice = resolveUnitPrice(cat, market);
  const unitPrice = unitPriceOverride != null && Number.isFinite(unitPriceOverride) ? unitPriceOverride : listPrice;

  const { rows: exist } = await client.query(
    `SELECT id, qty FROM project_items
     WHERE project_id = $1 AND catalog_item_id = $2 AND unit_price = $3
       AND bundle_id IS NULL
     LIMIT 1`,
    [projectId, catalogItemId, unitPrice]
  );

  if (exist[0]) {
    const prevQty = Number(exist[0].qty);
    const newQty = prevQty + qty;
    await client.query(`UPDATE project_items SET qty = $1, updated_at = NOW(), updated_by = $2 WHERE id = $3`, [
      newQty,
      userId,
      exist[0].id,
    ]);
    const outRow = await fetchItemRow(client, exist[0].id);
    logAuditEvent({
      projectId,
      eventType: 'BUDGET_ITEM_UPDATE',
      actorId: userId,
      prevData: { id: exist[0].id, qty: prevQty, source: 'import' },
      newData: { id: exist[0].id, qty: newQty, mergedFromImport: catalogItemId },
      ip,
    });
    return { merged: true, outRow };
  }

  const { rows: so } = await client.query(
    `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_items WHERE project_id = $1`,
    [projectId]
  );
  const sortOrder = so[0].n;
  const applyAdjustment = await resolveDefaultApplyAdjustment(client, cat.category_id);
  const { rows: ins } = await client.query(
    `INSERT INTO project_items
      (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price, qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, $12, $13, $13)
     RETURNING id`,
    [
      projectId,
      catalogItemId,
      cat.codigo,
      cat.descripcion,
      cat.unidad,
      cat.tipo,
      unitPrice,
      listPrice,
      qty,
      sortOrder,
      cat.category_id,
      applyAdjustment,
      userId,
    ]
  );
  const outRow = await fetchItemRow(client, ins[0].id);
  logAuditEvent({
    projectId,
    eventType: 'BUDGET_ITEM_ADD',
    actorId: userId,
    prevData: null,
    newData: { ...mapItem(outRow), source: 'import' },
    ip,
  });
  return { merged: false, outRow };
}

// ─── GET /api/projects/:id/items/export — xlsx o csv ────────────
router.get('/:id/items/export', async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    const fmt = String(req.query.format || 'xlsx').toLowerCase();
    const { rows } = await pool.query(
      `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
      [req.params.id]
    );
    const items = rows.map(mapItem);
    if (fmt === 'csv' || fmt === 'txt') {
      const buf = buildProjectItemsExportCsv(items);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader('Content-Disposition', `attachment; filename="presupuesto-${req.params.id}-lineas.csv"`);
      return res.send(buf);
    }
    const buf = buildProjectItemsExportSheet(items);
    res.setHeader(
      'Content-Type',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
    );
    res.setHeader('Content-Disposition', `attachment; filename="presupuesto-${req.params.id}-lineas.xlsx"`);
    return res.send(buf);
  } catch (err) {
    console.error('[PROJECT_ITEMS] export:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/projects/:id/items/import/preview — validación sola
router.post(
  '/:id/items/import/preview',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL'),
  (req, res, next) => {
    const ct = (req.get('content-type') || '').toLowerCase();
    if (ct.includes('multipart/form-data')) {
      return uploadBudgetImport.single('file')(req, res, (e) => {
        if (e) {
          return res.status(400).json({
            success: false,
            error: { code: 'UPLOAD_ERROR', message: e.message || 'Archivo no válido' },
          });
        }
        return next();
      });
    }
    return next();
  },
  async (req, res) => {
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
      }
      if (project.deleted_at) {
        return res
          .status(400)
          .json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      let importRows;
      if (req.file) {
        const p = parseBudgetImportBuffer(req.file.buffer, req.file.originalname);
        if (p.parseError) {
          return res.status(400).json({ success: false, error: { code: 'PARSE_ERROR', message: p.parseError } });
        }
        importRows = p.rows;
      } else if (Array.isArray(req.body?.rows) && req.body.rows.length) {
        importRows = req.body.rows.map((r, i) => {
          const codigo = String(r.codigo ?? '').trim();
          const descripcion = String(r.descripcion ?? '').trim();
          const qty = parseFloat(String(r.cantidad ?? r.qty ?? r.cant ?? '').replace(',', '.'));
          let unitPrice = null;
          const pu = r.pUnit ?? r.unitPrice ?? r.precioUnit;
          if (pu != null && pu !== '') {
            const p2 = parseFloat(String(pu).replace(',', '.'));
            if (!Number.isNaN(p2) && p2 >= 0) unitPrice = p2;
          }
          if (Number.isNaN(qty) || qty < 0.001) {
            return {
              rowIndex: i + 1,
              codigo,
              descripcion,
              qty: null,
              unitPrice: null,
              parseError: 'Cantidad inválida',
            };
          }
          if (!codigo && !descripcion) {
            return { rowIndex: i + 1, codigo, descripcion, qty, unitPrice, parseError: 'Indique código o descripción' };
          }
          return { rowIndex: i + 1, codigo, descripcion, qty, unitPrice };
        });
        if (importRows.length === 0) {
          return res
            .status(400)
            .json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Sin filas' } });
        }
      } else {
        return res
          .status(400)
          .json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Envíe un archivo o JSON { rows: [...] }' } });
      }

      const { rows: catRows } = await pool.query(
        `SELECT id, codigo, descripcion, unidad, tipo, unit_price, category_id
         FROM catalog_items WHERE active = true`
      );
      const matchMaps = buildCatalogMatchMaps(catRows);
      const results = validateImportRows(importRows, matchMaps);
      const summary = {
        total: results.length,
        byCodigo: results.filter((r) => r.matchType === 'codigo').length,
        byDescripcion: results.filter((r) => r.matchType === 'descripcion').length,
        noMatch: results.filter((r) => r.matchType === 'none').length,
        ambiguous: results.filter((r) => r.matchType === 'ambiguous').length,
        parse: results.filter((r) => r.matchType === 'parse').length,
        aplicables: results.filter(
          (r) => (r.matchType === 'codigo' || r.matchType === 'descripcion') && r.catalogItem
        ).length,
      };
      const resultsSafe = results.map((r) => ({
        ...r,
        catalogItem: r.catalogItem
          ? {
              id: r.catalogItem.id,
              codigo: r.catalogItem.codigo,
              descripcion: r.catalogItem.descripcion,
              unidad: r.catalogItem.unidad,
              tipo: r.catalogItem.tipo,
              unitPrice: r.catalogItem.unitPrice,
            }
          : null,
      }));
      return res.json({
        success: true,
        data: {
          results: resultsSafe,
          summary,
          hint: 'Solo se agregan ítems del catálogo con coincidencia exacta (código, sin importar mayúsculas, o descripción exacta). Luego use import/apply con las filas aceptadas.',
        },
      });
    } catch (err) {
      console.error('[PROJECT_ITEMS] import preview:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── POST /api/projects/:id/items/import/apply — agregar al proyecto
router.post(
  '/:id/items/import/apply',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL'),
  [
    body('items').isArray({ min: 1 }),
    body('items.*.catalogItemId').isUUID(),
    body('items.*.qty').isFloat({ min: 0.001 }),
    body('items.*.unitPrice').optional().isFloat({ min: 0 }),
    body('items.*.kit').optional().isString(),
    body('items.*.zona').optional().isString(),
    body('items.*.rol').optional().isString(),
    body('items.*.grupo').optional().isString(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    const ip = getClientIp(req);
    let client;
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
      }
      if (project.deleted_at) {
        return res
          .status(400)
          .json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      await snapshotBudget(req.params.id, req.user, 'BUDGET_IMPORT_APPLY');

      const { items: toApply } = req.body;
      client = await pool.connect();
      const { rows: cntRows } = await client.query(
        `SELECT COUNT(*)::int AS n FROM project_items WHERE project_id = $1`,
        [req.params.id]
      );
      const wasInitiallyEmpty = cntRows[0].n === 0;

      const shareCtx = await loadShareContext(req.user, project);
      const canKits = canEditProjectKits(req.user, project, shareCtx);
      const { stand, kitGroups } = canKits
        ? partitionImportItems(toApply)
        : { stand: toApply, kitGroups: [] };

      await client.query('BEGIN');

      const addOne = async (line) => {
        const u = line.unitPrice != null && Number.isFinite(Number(line.unitPrice)) ? Number(line.unitPrice) : null;
        return addCatalogItemToProject(client, {
          projectId: req.params.id,
          userId: req.user.id,
          catalogItemId: line.catalogItemId,
          qty: Number(line.qty),
          unitPriceOverride: u,
          ip,
        });
      };

      for (const g of kitGroups) {
        let headerId = g.header?.catalogItemId || null;
        if (!headerId && g.kit) {
          const { rows: kitRows } = await client.query(
            `SELECT id FROM catalog_items WHERE lower(codigo) = lower($1) AND active = true LIMIT 1`,
            [g.kit]
          );
          headerId = kitRows[0]?.id || null;
        }
        const isKit = headerId ? await isKitItem(headerId, client) : false;
        if (!headerId || !isKit || !g.comps.length) {
          const fallback = [...(g.header && !isKit ? [g.header] : []), ...g.comps];
          for (const c of fallback) {
            const r = await addOne(c);
            if (r.errorCode) {
              await client.query('ROLLBACK');
              return res.status(400).json({
                success: false,
                error: { code: r.errorCode, message: r.message || 'Un ítem de catálogo ya no es válido' },
              });
            }
          }
          continue;
        }
        const result = await createProjectBundle(client, {
          projectId: req.params.id,
          userId: req.user.id,
          catalogItemId: headerId,
          instanceLabel: g.zona || 'ZONA 1',
          qty: g.header?.qty || 1,
          lines: g.comps.map((c, i) => ({
            catalogItemId: c.catalogItemId,
            qty: Number(c.qty),
            unitPrice: c.unitPrice,
            included: true,
            componentGroupLabel: c.grupo || null,
            componentGroupKey: c.grupo ? `imp-${i}` : 'template',
            componentGroupSort: i,
          })),
          ip,
        });
        if (result.errorCode) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            error: { code: result.errorCode, message: result.message || 'No se pudo recrear el conjunto KIT' },
          });
        }
      }

      for (const line of stand) {
        const r = await addOne(line);
        if (r.errorCode) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            error: { code: r.errorCode, message: r.message || 'Un ítem de catálogo ya no es válido' },
          });
        }
      }
      if (wasInitiallyEmpty) {
        await client.query(
          `UPDATE projects SET status = 'EN_SEGUIMIENTO', updated_at = NOW() WHERE id = $1 AND status = 'BORRADOR'`,
          [req.params.id]
        );
      } else {
        await touchProjectUpdated(req.params.id, client);
      }
      await client.query('COMMIT');
      await snapshotBudget(req.params.id, req.user, 'BUDGET_IMPORT_APPLY');

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const { rows: st } = await pool.query(`SELECT status FROM projects WHERE id = $1`, [req.params.id]);

      logAuditEvent({
        projectId: req.params.id,
        eventType: 'BUDGET_IMPORT_APPLY',
        actorId: req.user.id,
        newData: { count: toApply.length },
        ip,
      });

      const mappedImport = all.map(mapItem);
      return res.json({
        success: true,
        data: itemsResponse(mappedImport, {
          totals: totalsFromRows(all),
          projectStatus: st[0]?.status,
        }),
      });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('[PROJECT_ITEMS] import apply:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    } finally {
      if (client) client.release();
    }
  }
);

// ─── GET /api/projects/:id/items ───────────────────────────────
router.get('/:id/items', async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;

    const { rows } = await pool.query(
      `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
      [req.params.id]
    );

    const userFlags = await loadUserFlags(req.user.id);
    const mapped = rows.map(mapItem);
    const approval = await loadPriceApprovalState(req.user, project, mapped);
    const payload = itemsResponse(mapped, {
      totals: totalsFromRows(rows),
      projectStatus: project.status,
      quotationMarket: project.quotation_market || 'NACIONAL',
      ...approval,
    });

    return res.json({
      success: true,
      data: sanitizeBudgetItemsResponse(userFlags, payload),
    });
  } catch (err) {
    console.error('[PROJECT_ITEMS] list:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/projects/:id/price-approval — comercial pide revisión ─
router.post('/:id/price-approval', requireRole('COMERCIAL'), async (req, res) => {
  const ip = getClientIp(req);
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }
    if (project.deleted_at) {
      return res.status(400).json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
    }
    if (!(await hasPendingPrices(req.params.id))) {
      return res.status(400).json({
        success: false,
        error: {
          code: 'NO_PENDING',
          message: 'No hay precios pendientes de aprobación en este presupuesto',
        },
      });
    }

    await upsertPriceApprovalRequest(req.params.id, req.user.id);
    logAuditEvent({
      projectId: req.params.id,
      eventType: 'BUDGET_PRICE_APPROVAL_REQUEST',
      actorId: req.user.id,
      prevData: null,
      newData: { pending: true },
      ip,
    });

    const { rows: all } = await pool.query(
      `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
      [req.params.id]
    );
    const mapped = all.map(mapItem);
    const approval = await loadPriceApprovalState(req.user, project, mapped);
    return res.json({
      success: true,
      data: itemsResponse(mapped, {
        totals: totalsFromRows(all),
        projectStatus: project.status,
        ...approval,
      }),
    });
  } catch (err) {
    console.error('[PROJECT_ITEMS] price-approval request:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

const postItemValidation = [
  body('catalogItemId').optional().isUUID(),
  body('qty').optional().isFloat({ min: 0.001 }),
  body('unitPrice').optional().isFloat({ min: 0 }),
  body('custom').optional().isObject(),
];

// ─── POST /api/projects/:id/items ──────────────────────────────
router.post('/:id/items', requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'), postItemValidation, async (req, res) => {
  const errors = validationResult(req);
  if (!errors.isEmpty()) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
    });
  }

  const { catalogItemId, custom } = req.body;
  const hasCatalog = Boolean(catalogItemId);
  const hasCustom = custom && typeof custom === 'object';

  if (!hasCatalog && !hasCustom) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Envíe catalogItemId o el objeto custom' },
    });
  }
  if (hasCatalog && hasCustom) {
    return res.status(400).json({
      success: false,
      error: { code: 'VALIDATION_ERROR', message: 'Envíe solo catalogItemId o solo custom' },
    });
  }

  const client = await pool.connect();
  const ip = getClientIp(req);

  try {
    await client.query('BEGIN');

    const { rows: pr } = await client.query(`SELECT * FROM projects WHERE id = $1`, [req.params.id]);
    if (!pr[0]) {
      await client.query('ROLLBACK');
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Proyecto no encontrado' } });
    }
    const project = pr[0];
    if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
      await client.query('ROLLBACK');
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }
    if (project.deleted_at) {
      await client.query('ROLLBACK');
      return res.status(400).json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
    }

    await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_ADD');

    const { rows: cntRows } = await client.query(
      `SELECT COUNT(*)::int AS n FROM project_items WHERE project_id = $1`,
      [req.params.id]
    );
    const wasEmpty = cntRows[0].n === 0;

    let merged = false;
    let outRow;

    if (hasCatalog) {
      const qty = req.body.qty != null ? Number(req.body.qty) : 1;
      const overridePrice = req.body.unitPrice != null ? Number(req.body.unitPrice) : null;

      const { rows: catRows } = await client.query(
        `SELECT * FROM catalog_items WHERE id = $1 AND active = true`,
        [catalogItemId]
      );
      if (!catRows[0]) {
        await client.query('ROLLBACK');
        return res.status(400).json({ success: false, error: { code: 'INVALID_CATALOG', message: 'Ítem de catálogo no válido' } });
      }
      const flatCheck = await assertFlatCatalogAddAllowed(client, catalogItemId);
      if (!flatCheck.ok) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: { code: flatCheck.errorCode, message: flatCheck.message },
        });
      }
      const cat = catRows[0];
      const market = project.quotation_market || 'NACIONAL';
      const listPrice = resolveUnitPrice(cat, market);
      let unitPrice = listPrice;
      let priceStatus = 'APPROVED';
      let approvedUnitPrice = listPrice;
      if (overridePrice != null) {
        if (req.user.role === 'COMERCIAL') {
          const patch = commercialPricePatch(
            { unit_price: listPrice, approved_unit_price: listPrice },
            overridePrice
          );
          unitPrice = patch.unitPrice;
          priceStatus = patch.priceStatus;
          approvedUnitPrice = patch.approvedUnitPrice;
        } else {
          unitPrice = overridePrice;
          approvedUnitPrice = overridePrice;
        }
      }

      const { rows: exist } = await client.query(
        `SELECT id, qty FROM project_items
         WHERE project_id = $1 AND catalog_item_id = $2 AND unit_price = $3
         LIMIT 1`,
        [req.params.id, catalogItemId, unitPrice]
      );

      if (exist[0]) {
        merged = true;
        const prevQty = Number(exist[0].qty);
        const newQty = prevQty + qty;
        await client.query(`UPDATE project_items SET qty = $1, updated_at = NOW(), updated_by = $2 WHERE id = $3`, [
          newQty,
          req.user.id,
          exist[0].id,
        ]);
        outRow = await fetchItemRow(client, exist[0].id);
        logAuditEvent({
          projectId: req.params.id,
          eventType: 'BUDGET_ITEM_UPDATE',
          actorId: req.user.id,
          prevData: { id: exist[0].id, qty: prevQty },
          newData: { id: exist[0].id, qty: newQty, mergedFromCatalog: catalogItemId },
          ip,
        });
      } else {
        const { rows: so } = await client.query(
          `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_items WHERE project_id = $1`,
          [req.params.id]
        );
        const sortOrder = so[0].n;
        const applyAdjustment = await resolveDefaultApplyAdjustment(client, cat.category_id);
        const { rows: ins } = await client.query(
          `INSERT INTO project_items
            (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
             qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by,
             price_status, approved_unit_price)
           VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, false, $10, $11, $12, $13, $13, $14, $15)
           RETURNING id`,
          [
            req.params.id,
            catalogItemId,
            cat.codigo,
            cat.descripcion,
            cat.unidad,
            cat.tipo,
            unitPrice,
            listPrice,
            qty,
            sortOrder,
            cat.category_id,
            applyAdjustment,
            req.user.id,
            priceStatus,
            approvedUnitPrice,
          ]
        );
        outRow = await fetchItemRow(client, ins[0].id);
        logAuditEvent({
          projectId: req.params.id,
          eventType: 'BUDGET_ITEM_ADD',
          actorId: req.user.id,
          prevData: null,
          newData: auditItemPayload(req.user, mapItem(outRow)),
          ip,
        });
      }
    } else {
      const c = custom;
      const codigo = String(c.codigo || '').trim().slice(0, 50);
      const descripcion = String(c.descripcion || '').trim().slice(0, 300);
      const unidad = String(c.unidad || 'UND').trim().slice(0, 30);
      const tipo = c.tipo === 'CONSUMIBLE' ? 'CONSUMIBLE' : 'ACTIVO';
      const unitPrice = c.unitPrice != null ? Number(c.unitPrice) : 0;
      const qty = c.qty != null ? Number(c.qty) : 1;

      let categoryId = null;
      if (c.categoryId != null && String(c.categoryId).trim() !== '') {
        const rawCat = String(c.categoryId).trim();
        const { rows: ccRows } = await client.query(`SELECT id FROM catalog_categories WHERE id = $1`, [
          rawCat,
        ]);
        if (!ccRows.length) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            error: { code: 'INVALID_CATEGORY', message: 'Categoría no válida' },
          });
        }
        categoryId = rawCat;
      }

      if (!codigo || !descripcion) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Código y descripción son obligatorios' },
        });
      }
      if (Number.isNaN(unitPrice) || unitPrice < 0 || Number.isNaN(qty) || qty < 0.001) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'Cantidad y precio inválidos' },
        });
      }

      const { rows: exist } = await client.query(
        `SELECT id, qty FROM project_items
         WHERE project_id = $1 AND is_custom = true AND catalog_item_id IS NULL
           AND codigo = $2 AND unit_price = $3
           AND (category_id IS NOT DISTINCT FROM $4::uuid)
         LIMIT 1`,
        [req.params.id, codigo, unitPrice, categoryId]
      );

      if (exist[0]) {
        merged = true;
        const prevQty = Number(exist[0].qty);
        const newQty = prevQty + qty;
        await client.query(`UPDATE project_items SET qty = $1, updated_at = NOW(), updated_by = $2 WHERE id = $3`, [
          newQty,
          req.user.id,
          exist[0].id,
        ]);
        outRow = await fetchItemRow(client, exist[0].id);
        logAuditEvent({
          projectId: req.params.id,
          eventType: 'BUDGET_ITEM_UPDATE',
          actorId: req.user.id,
          prevData: { id: exist[0].id, qty: prevQty },
          newData: { id: exist[0].id, qty: newQty, customCodigo: codigo },
          ip,
        });
      } else {
        const { rows: so } = await client.query(
          `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM project_items WHERE project_id = $1`,
          [req.params.id]
        );
        const sortOrder = so[0].n;
        const applyAdjustment = await resolveDefaultApplyAdjustment(client, categoryId);
        const { rows: ins } = await client.query(
          `INSERT INTO project_items
            (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price, qty, is_custom, sort_order, category_id, apply_adjustment, created_by, updated_by)
           VALUES ($1, NULL, $2, $3, $4, $5, $6, $7, $8, true, $9, $10, $11, $12, $12)
           RETURNING id`,
          [
            req.params.id,
            codigo,
            descripcion,
            unidad,
            tipo,
            unitPrice,
            unitPrice,
            qty,
            sortOrder,
            categoryId,
            applyAdjustment,
            req.user.id,
          ]
        );
        outRow = await fetchItemRow(client, ins[0].id);
        logAuditEvent({
          projectId: req.params.id,
          eventType: 'BUDGET_ITEM_ADD',
          actorId: req.user.id,
          prevData: null,
          newData: auditItemPayload(req.user, mapItem(outRow)),
          ip,
        });
      }
    }

    if (wasEmpty && !merged) {
      await client.query(
        `UPDATE projects SET status = 'EN_SEGUIMIENTO', updated_at = NOW() WHERE id = $1 AND status = 'BORRADOR'`,
        [req.params.id]
      );
    } else {
      await touchProjectUpdated(req.params.id, client);
    }

    await client.query('COMMIT');
    await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_ADD');

    const { rows: all } = await pool.query(
      `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
      [req.params.id]
    );
    const { rows: st } = await pool.query(`SELECT status FROM projects WHERE id = $1`, [req.params.id]);
    const mapped = all.map(mapItem);

    return res.status(merged ? 200 : 201).json({
      success: true,
      data: itemsResponse(mapped, {
        item: mapItem(outRow),
        merged,
        totals: totalsFromRows(all),
        projectStatus: st[0]?.status,
      }),
    });
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('[PROJECT_ITEMS] post:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  } finally {
    client.release();
  }
});

// ─── POST /api/projects/:id/items/batch — agregar varias líneas de catálogo
router.post(
  '/:id/items/batch',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  [
    body('lines').isArray({ min: 1 }),
    body('lines.*.catalogItemId').isUUID(),
    body('lines.*.qty').isFloat({ min: 0.001 }),
    body('lines.*.unitPrice').optional().isFloat({ min: 0 }),
    body('source').optional().isIn(['dependencies']),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    const ip = getClientIp(req);
    let client;
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
      }
      if (project.deleted_at) {
        return res
          .status(400)
          .json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_ADD');

      client = await pool.connect();
      const { rows: cntRows } = await client.query(
        `SELECT COUNT(*)::int AS n FROM project_items WHERE project_id = $1`,
        [req.params.id]
      );
      const wasEmpty = cntRows[0].n === 0;

      await client.query('BEGIN');
      const fromDependencyPicker = req.body.source === 'dependencies';
      let added = 0;
      for (const line of req.body.lines) {
        const u =
          line.unitPrice != null && Number.isFinite(Number(line.unitPrice)) ? Number(line.unitPrice) : null;
        const r = await addCatalogItemToProject(client, {
          projectId: req.params.id,
          userId: req.user.id,
          catalogItemId: line.catalogItemId,
          qty: Number(line.qty),
          unitPriceOverride: u,
          ip,
          skipDependencyGuard: fromDependencyPicker,
        });
        if (r.errorCode) {
          await client.query('ROLLBACK');
          return res.status(400).json({
            success: false,
            error: { code: r.errorCode, message: r.message || 'Un ítem de catálogo ya no es válido' },
          });
        }
        added += 1;
      }

      if (wasEmpty) {
        await client.query(
          `UPDATE projects SET status = 'EN_SEGUIMIENTO', updated_at = NOW() WHERE id = $1 AND status = 'BORRADOR'`,
          [req.params.id]
        );
      } else {
        await touchProjectUpdated(req.params.id, client);
      }
      await client.query('COMMIT');
      await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_ADD');

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const { rows: st } = await pool.query(`SELECT status FROM projects WHERE id = $1`, [req.params.id]);

      logAuditEvent({
        projectId: req.params.id,
        eventType: 'BUDGET_ITEM_ADD',
        actorId: req.user.id,
        newData: { batchCount: added, source: 'dependencies' },
        ip,
      });

      const mappedBatch = all.map(mapItem);
      return res.status(201).json({
        success: true,
        data: itemsResponse(mappedBatch, {
          added,
          totals: totalsFromRows(all),
          projectStatus: st[0]?.status,
        }),
      });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('[PROJECT_ITEMS] batch:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    } finally {
      if (client) client.release();
    }
  }
);

// ─── GET /api/projects/:id/bundles/next-label — sugerir etiqueta instancia KIT
router.get(
  '/:id/bundles/next-label',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  async (req, res) => {
    try {
      const catalogItemId = req.query.catalogItemId;
      if (!catalogItemId) {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'catalogItemId requerido' },
        });
      }
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!(await isKitItem(catalogItemId))) {
        return res.status(400).json({
          success: false,
          error: { code: 'NOT_KIT_ITEM', message: 'El ítem no es un producto final (KIT)' },
        });
      }
      const label = await suggestNextInstanceLabel(req.params.id, catalogItemId);
      return res.json({ success: true, data: { label } });
    } catch (err) {
      console.error('[PROJECT_ITEMS] bundle next-label:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── POST /api/projects/:id/install-bundles — conjunto forma de instalación
router.post(
  '/:id/install-bundles',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  [
    body('catalogItemId').isUUID(),
    body('formId').isUUID(),
    body('qty').optional().isFloat({ min: 0.001 }),
    body('unitPrice').optional().isFloat({ min: 0 }),
    body('lineQtyOverrides').optional().isObject(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    const ip = getClientIp(req);
    let client;
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Acceso denegado' },
        });
      }
      if (project.deleted_at) {
        return res
          .status(400)
          .json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      await snapshotBudget(req.params.id, req.user, 'BUDGET_INSTALL_BUNDLE_ADD');
      client = await pool.connect();
      const { rows: cntRows } = await client.query(
        `SELECT COUNT(*)::int AS n FROM project_items WHERE project_id = $1 AND is_bundle_component IS NOT TRUE`,
        [req.params.id]
      );
      const wasEmpty = cntRows[0].n === 0;
      await client.query('BEGIN');
      const result = await createInstallBundle(client, {
        projectId: req.params.id,
        userId: req.user.id,
        catalogItemId: req.body.catalogItemId,
        formId: req.body.formId,
        qty: req.body.qty,
        mainUnitPrice: req.body.unitPrice,
        lineQtyOverrides: req.body.lineQtyOverrides || null,
        ip,
        actorRole: req.user.role,
      });
      if (result.errorCode) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: { code: result.errorCode, message: result.message || 'Error al crear conjunto' },
        });
      }
      if (wasEmpty) {
        await client.query(
          `UPDATE projects SET status = 'EN_SEGUIMIENTO', updated_at = NOW() WHERE id = $1 AND status = 'BORRADOR'`,
          [req.params.id]
        );
      } else {
        await touchProjectUpdated(req.params.id, client);
      }
      await client.query('COMMIT');
      await snapshotBudget(req.params.id, req.user, 'BUDGET_INSTALL_BUNDLE_ADD');

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const { rows: st } = await pool.query(`SELECT status FROM projects WHERE id = $1`, [req.params.id]);
      const userFlags = await loadUserFlags(req.user.id);
      const mapped = all.map(mapItem);
      return res.status(201).json({
        success: true,
        data: sanitizeBudgetItemsResponse(
          userFlags,
          itemsResponse(mapped, {
            bundleId: result.bundleId,
            displayName: result.displayName,
            unitPrice: canSeeItemPrices(userFlags) ? result.unitPrice : null,
            installFormCode: result.installFormCode,
            totals: totalsFromRows(all),
            projectStatus: st[0]?.status,
          })
        ),
      });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('[PROJECT_ITEMS] install-bundle create:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    } finally {
      if (client) client.release();
    }
  }
);

// ─── PUT /api/projects/:id/install-bundles/:bundleId ───────────
router.put(
  '/:id/install-bundles/:bundleId',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  [
    body('formId').optional().isUUID(),
    body('qty').optional().isFloat({ min: 0.001 }),
    body('lineQtyOverrides').optional().isObject(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    const ip = getClientIp(req);
    let client;
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Acceso denegado' },
        });
      }
      await snapshotBudget(req.params.id, req.user, 'BUDGET_INSTALL_BUNDLE_UPDATE');
      client = await pool.connect();
      await client.query('BEGIN');
      const result = await updateInstallBundleInPlace(client, {
        projectId: req.params.id,
        userId: req.user.id,
        bundleId: req.params.bundleId,
        formId: req.body.formId,
        qty: req.body.qty,
        lineQtyOverrides: req.body.lineQtyOverrides || null,
        ip,
        actorRole: req.user.role,
      });
      if (result.errorCode) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: { code: result.errorCode, message: result.message || 'Error al actualizar' },
        });
      }
      await touchProjectUpdated(req.params.id, client);
      await client.query('COMMIT');
      await snapshotBudget(req.params.id, req.user, 'BUDGET_INSTALL_BUNDLE_UPDATE');

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const userFlags = await loadUserFlags(req.user.id);
      return res.json({
        success: true,
        data: sanitizeBudgetItemsResponse(
          userFlags,
          itemsResponse(all.map(mapItem), {
            bundleId: result.bundleId,
            displayName: result.displayName,
            unitPrice: canSeeItemPrices(userFlags) ? result.unitPrice : null,
            totals: totalsFromRows(all),
          })
        ),
      });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('[PROJECT_ITEMS] install-bundle update:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    } finally {
      if (client) client.release();
    }
  }
);

// ─── POST /api/projects/:id/bundles — instancia de conjunto KIT
router.post(
  '/:id/bundles',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  [
    body('catalogItemId').isUUID(),
    body('instanceLabel').optional().isString().trim().isLength({ min: 1, max: 50 }).withMessage('Etiqueta de instancia inválida (1–50 caracteres)'),
    body('displayName').optional().isString(),
    body('qty').optional().isFloat({ min: 0.001 }),
    body('lines').isArray(),
    body('lines.*.catalogItemId').isUUID(),
    body('lines.*.qty').isFloat({ min: 0.001 }),
    body('lines.*.unitPrice').optional().isFloat({ min: 0 }),
    body('lines.*.included').optional().isBoolean(),
    body('discountPct').optional().isFloat({ min: 0, max: 100 }),
    body('telemetryEnabled').optional().isBoolean(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    const ip = getClientIp(req);
    let client;
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canEditProjectKits(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Solo el dueño o un administrador pueden agregar kits' },
        });
      }
      if (project.deleted_at) {
        return res
          .status(400)
          .json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      await snapshotBudget(req.params.id, req.user, 'BUDGET_BUNDLE_ADD');

      client = await pool.connect();
      const { rows: cntRows } = await client.query(
        `SELECT COUNT(*)::int AS n FROM project_items WHERE project_id = $1 AND is_bundle_component IS NOT TRUE`,
        [req.params.id]
      );
      const wasEmpty = cntRows[0].n === 0;

      await client.query('BEGIN');
      const result = await createProjectBundle(client, {
        projectId: req.params.id,
        userId: req.user.id,
        catalogItemId: req.body.catalogItemId,
        instanceLabel: req.body.instanceLabel,
        displayName: req.body.displayName,
        qty: req.body.qty,
        lines: req.body.lines,
        discountPct: req.body.discountPct,
        telemetryEnabled: req.body.telemetryEnabled,
        ip,
        actorRole: req.user.role,
      });
      if (result.errorCode) {
        await client.query('ROLLBACK');
        return res.status(400).json({
          success: false,
          error: { code: result.errorCode, message: result.message || 'Error al crear conjunto' },
        });
      }

      if (wasEmpty) {
        await client.query(
          `UPDATE projects SET status = 'EN_SEGUIMIENTO', updated_at = NOW() WHERE id = $1 AND status = 'BORRADOR'`,
          [req.params.id]
        );
      } else {
        await touchProjectUpdated(req.params.id, client);
      }
      await client.query('COMMIT');
      await snapshotBudget(req.params.id, req.user, 'BUDGET_BUNDLE_ADD');

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const { rows: st } = await pool.query(`SELECT status FROM projects WHERE id = $1`, [req.params.id]);
      const userFlags = await loadUserFlags(req.user.id);
      const mapped = all.map(mapItem);

      return res.status(201).json({
        success: true,
        data: sanitizeBudgetItemsResponse(
          userFlags,
          itemsResponse(mapped, {
            bundleId: result.bundleId,
            displayName: result.displayName,
            unitPrice: canSeeItemPrices(userFlags) ? result.unitPrice : null,
            totals: totalsFromRows(all),
            projectStatus: st[0]?.status,
          })
        ),
      });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('[PROJECT_ITEMS] bundle create:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    } finally {
      if (client) client.release();
    }
  }
);

// ─── GET /api/projects/:id/bundles/:bundleId — cargar conjunto para edición
router.get(
  '/:id/bundles/:bundleId',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  async (req, res) => {
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      const { rows: kindRows } = await pool.query(
        `SELECT bundle_kind FROM project_item_bundles WHERE id = $1 AND project_id = $2`,
        [req.params.bundleId, req.params.id]
      );
      if (!kindRows[0]) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conjunto no encontrado' } });
      }
      const payload =
        kindRows[0].bundle_kind === 'INSTALL'
          ? await fetchInstallBundleEditPayload(req.params.id, req.params.bundleId)
          : await fetchBundleEditPayload(req.params.id, req.params.bundleId);
      if (!payload) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Conjunto no encontrado' } });
      }
      const userFlags = await loadUserFlags(req.user.id);
      return res.json({ success: true, data: sanitizeBundleEditPayload(userFlags, payload) });
    } catch (err) {
      console.error('[PROJECT_ITEMS] bundle get:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── PUT /api/projects/:id/bundles/:bundleId — editar conjunto KIT
router.put(
  '/:id/bundles/:bundleId',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  [
    body('instanceLabel').optional().isString().trim().isLength({ min: 1, max: 50 }).withMessage('Etiqueta de instancia inválida (1–50 caracteres)'),
    body('displayName').optional().isString(),
    body('qty').optional().isFloat({ min: 0.001 }),
    body('lines').isArray(),
    body('lines.*.catalogItemId').isUUID(),
    body('lines.*.qty').isFloat({ min: 0.001 }),
    body('lines.*.unitPrice').optional().isFloat({ min: 0 }),
    body('lines.*.included').optional().isBoolean(),
    body('discountPct').optional().isFloat({ min: 0, max: 100 }),
    body('telemetryEnabled').optional().isBoolean(),
  ],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    const ip = getClientIp(req);
    let client;
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canEditProjectKits(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Solo el dueño o un administrador pueden modificar kits' },
        });
      }
      if (project.deleted_at) {
        return res
          .status(400)
          .json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      await snapshotBudget(req.params.id, req.user, 'BUDGET_BUNDLE_UPDATE');

      client = await pool.connect();
      await client.query('BEGIN');
      const result = await updateProjectBundle(client, {
        projectId: req.params.id,
        userId: req.user.id,
        bundleId: req.params.bundleId,
        instanceLabel: req.body.instanceLabel,
        displayName: req.body.displayName,
        qty: req.body.qty,
        lines: req.body.lines,
        discountPct: req.body.discountPct,
        telemetryEnabled: req.body.telemetryEnabled,
        ip,
        preservePriceOverrides: true,
        actorRole: req.user.role,
      });
      if (result.errorCode) {
        await client.query('ROLLBACK');
        return res.status(result.errorCode === 'NOT_FOUND' ? 404 : 400).json({
          success: false,
          error: { code: result.errorCode, message: result.message || 'Error al actualizar conjunto' },
        });
      }

      await touchProjectUpdated(req.params.id, client);
      await client.query('COMMIT');
      await snapshotBudget(req.params.id, req.user, 'BUDGET_BUNDLE_UPDATE');

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const { rows: st } = await pool.query(`SELECT status FROM projects WHERE id = $1`, [req.params.id]);
      const userFlags = await loadUserFlags(req.user.id);
      const mapped = all.map(mapItem);

      return res.json({
        success: true,
        data: sanitizeBudgetItemsResponse(
          userFlags,
          itemsResponse(mapped, {
            bundleId: result.bundleId,
            displayName: result.displayName,
            unitPrice: canSeeItemPrices(userFlags) ? result.unitPrice : null,
            totals: totalsFromRows(all),
            projectStatus: st[0]?.status,
          })
        ),
      });
    } catch (err) {
      if (client) await client.query('ROLLBACK').catch(() => {});
      console.error('[PROJECT_ITEMS] bundle update:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    } finally {
      if (client) client.release();
    }
  }
);

const putItemValidation = [
  body('qty').optional().isFloat({ min: 0.001 }),
  body('unitPrice').optional().isFloat({ min: 0 }),
  body('applyAdjustment').optional().isBoolean(),
];

// ─── PUT /api/projects/:id/items/:itemId ───────────────────────
router.put(
  '/:id/items/:itemId',
  requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'),
  putItemValidation,
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }

    const { qty, unitPrice, applyAdjustment } = req.body;
    if (qty == null && unitPrice == null && applyAdjustment === undefined) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: 'Indique qty, unitPrice o applyAdjustment' },
      });
    }

    const ip = getClientIp(req);

    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
      }
      if (project.deleted_at) {
        return res.status(400).json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_UPDATE');

      const { rows: cur } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.id = $1 AND pi.project_id = $2`,
        [req.params.itemId, req.params.id]
      );
      if (!cur[0]) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
      }

      if (cur[0].is_bundle_component) {
        const qtyChanging =
          qty != null && Math.abs(Number(qty) - Number(cur[0].qty)) > 0.0005;
        if (applyAdjustment !== undefined || qtyChanging) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'BUNDLE_COMPONENT_READONLY',
              message: 'Cantidad y ajuste de un componente KIT se editan en «Editar conjunto»',
            },
          });
        }
        if (unitPrice == null) {
          return res.status(400).json({
            success: false,
            error: {
              code: 'BUNDLE_COMPONENT_READONLY',
              message: 'Los componentes de un conjunto KIT no se editan individualmente',
            },
          });
        }
        if (!canEditProjectKits(req.user, project, await loadShareContext(req.user, project))) {
          return res.status(403).json({
            success: false,
            error: { code: 'FORBIDDEN', message: 'Solo el dueño o un administrador pueden modificar kits' },
          });
        }
      }

      if (cur[0].is_bundle_header && cur[0].bundle_id) {
        const { rows: hdrKind } = await pool.query(
          `SELECT bundle_kind FROM project_item_bundles WHERE id = $1 AND project_id = $2`,
          [cur[0].bundle_id, req.params.id]
        );
        const hdrBundleKind = hdrKind[0]?.bundle_kind || 'KIT';
        if (hdrBundleKind === 'TELEMETRY') {
          if (qty != null && Math.abs(Number(qty) - Number(cur[0].qty)) > 0.0005) {
            return res.status(400).json({
              success: false,
              error: {
                code: 'TELEMETRY_QTY_LOCKED',
                message: 'La cantidad del conjunto de telemetría es fija; edite los componentes en Config. TEL',
              },
            });
          }
        } else if (!canEditProjectKits(req.user, project, await loadShareContext(req.user, project))) {
          return res.status(403).json({
            success: false,
            error: { code: 'FORBIDDEN', message: 'Solo el dueño o un administrador pueden modificar kits' },
          });
        }
      }

      const prevSnap = mapItem(cur[0]);
      const nextQty = qty != null ? Number(qty) : Number(cur[0].qty);
      let nextPrice = unitPrice != null ? Number(unitPrice) : Number(cur[0].unit_price);
      const nextApply =
        applyAdjustment !== undefined ? !!applyAdjustment : cur[0].apply_adjustment !== false;
      let nextStatus = cur[0].price_status || 'APPROVED';
      let nextApproved =
        cur[0].approved_unit_price != null ? Number(cur[0].approved_unit_price) : Number(cur[0].unit_price);

      if (unitPrice != null) {
        if (req.user.role === 'COMERCIAL') {
          const patch = commercialPricePatch(cur[0], nextPrice);
          nextPrice = patch.unitPrice;
          nextStatus = patch.priceStatus;
          nextApproved = patch.approvedUnitPrice;
        } else {
          const patch = reviewerPricePatch(nextPrice);
          nextPrice = patch.unitPrice;
          nextStatus = patch.priceStatus;
          nextApproved = patch.approvedUnitPrice;
        }
      }

      if (
        cur[0].is_bundle_header &&
        unitPrice != null &&
        Math.abs(nextPrice - Number(cur[0].unit_price)) > 0.005
      ) {
        return res.status(400).json({
          success: false,
          error: {
            code: 'USE_BUNDLE_EDIT',
            message: 'Edite el precio del conjunto con «Editar conjunto» (componentes internos)',
          },
        });
      }

      await pool.query(
        `UPDATE project_items SET qty = $1, unit_price = $2, apply_adjustment = $3,
           price_status = $4, approved_unit_price = $5, updated_at = NOW(), updated_by = $6
         WHERE id = $7 AND project_id = $8`,
        [nextQty, nextPrice, nextApply, nextStatus, nextApproved, req.user.id, req.params.itemId, req.params.id]
      );

      if (cur[0].is_bundle_component && cur[0].bundle_id) {
        await recalcBundleHeaderTotals(pool, cur[0].bundle_id);
      }

      if (cur[0].is_bundle_header && cur[0].bundle_id && unitPrice == null) {
        const { rows: bk } = await pool.query(
          `SELECT bundle_kind FROM project_item_bundles WHERE id = $1 AND project_id = $2`,
          [cur[0].bundle_id, req.params.id]
        );
        if (bk[0]?.bundle_kind === 'INSTALL') {
          const clientScale = await pool.connect();
          try {
            await clientScale.query('BEGIN');
            await scaleInstallBundleQty(clientScale, {
              projectId: req.params.id,
              bundleId: cur[0].bundle_id,
              nextQty,
              userId: req.user.id,
            });
            await clientScale.query('COMMIT');
          } catch (scaleErr) {
            await clientScale.query('ROLLBACK').catch(() => {});
            throw scaleErr;
          } finally {
            clientScale.release();
          }
        } else {
          await pool.query(
            `UPDATE project_item_bundles SET qty = $1, updated_at = NOW()
             WHERE id = $2 AND project_id = $3`,
            [nextQty, cur[0].bundle_id, req.params.id]
          );
        }
      }

      const { rows: upRows } = await pool.query(`${ITEMS_SELECT} WHERE pi.id = $1`, [req.params.itemId]);

      await resolveRequestIfNoPending(req.params.id, req.user.id);
      await touchProjectUpdated(req.params.id);
      await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_UPDATE');

      logAuditEvent({
        projectId: req.params.id,
        eventType: 'BUDGET_ITEM_UPDATE',
        actorId: req.user.id,
        prevData: prevSnap,
        newData: mapItem(upRows[0]),
        ip,
      });

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const mapped = all.map(mapItem);

      return res.json({
        success: true,
        data: itemsResponse(mapped, {
          item: mapItem(upRows[0]),
          totals: totalsFromRows(all),
          projectStatus: project.status,
        }),
      });
    } catch (err) {
      console.error('[PROJECT_ITEMS] put:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── POST /api/projects/:id/items/:itemId/price-review — aprobar/rechazar precio ─
router.post(
  '/:id/items/:itemId/price-review',
  requireRole('ADMIN', 'SEMIADMIN', 'SUPERUSER'),
  body('action').isIn(['APPROVE', 'REJECT']),
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    if (!canReviewBudgetPrices(req.user)) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }

    const ip = getClientIp(req);
    const action = String(req.body.action).toUpperCase();

    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      if (!canReadProject(req.user, project, await loadShareContext(req.user, project))) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
      }
      if (!(await canApproveProjectPrices(req.user, project))) {
        return res.status(403).json({
          success: false,
          error: {
            code: 'FORBIDDEN',
            message: 'Solo el semiadmin encargado o un admin pueden aprobar estos precios',
          },
        });
      }
      if (project.deleted_at) {
        return res.status(400).json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
      }

      const { rows: cur } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.id = $1 AND pi.project_id = $2`,
        [req.params.itemId, req.params.id]
      );
      if (!cur[0]) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
      }
      if (String(cur[0].price_status || '').toUpperCase() !== 'PENDING') {
        return res.status(400).json({
          success: false,
          error: { code: 'NOT_PENDING', message: 'Este precio no está pendiente de aprobación' },
        });
      }

      await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_UPDATE');

      const prevSnap = mapItem(cur[0]);
      const approved =
        cur[0].approved_unit_price != null ? Number(cur[0].approved_unit_price) : Number(cur[0].unit_price);
      const nextPrice = action === 'APPROVE' ? Number(cur[0].unit_price) : approved;

      await pool.query(
        `UPDATE project_items SET unit_price = $1, price_status = 'APPROVED', approved_unit_price = $1,
           updated_at = NOW(), updated_by = $2
         WHERE id = $3 AND project_id = $4`,
        [nextPrice, req.user.id, req.params.itemId, req.params.id]
      );

      if (cur[0].is_bundle_component && cur[0].bundle_id) {
        await recalcBundleHeaderTotals(pool, cur[0].bundle_id);
      }

      const { rows: upRows } = await pool.query(`${ITEMS_SELECT} WHERE pi.id = $1`, [req.params.itemId]);
      await resolveRequestIfNoPending(req.params.id, req.user.id);
      await touchProjectUpdated(req.params.id);
      await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_UPDATE');

      logAuditEvent({
        projectId: req.params.id,
        eventType: action === 'APPROVE' ? 'BUDGET_PRICE_APPROVE' : 'BUDGET_PRICE_REJECT',
        actorId: req.user.id,
        prevData: prevSnap,
        newData: mapItem(upRows[0]),
        ip,
      });

      const { rows: all } = await pool.query(
        `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
        [req.params.id]
      );
      const mapped = all.map(mapItem);
      const approval = await loadPriceApprovalState(req.user, project, mapped);

      return res.json({
        success: true,
        data: itemsResponse(mapped, {
          item: mapItem(upRows[0]),
          totals: totalsFromRows(all),
          projectStatus: project.status,
          action,
          ...approval,
        }),
      });
    } catch (err) {
      console.error('[PROJECT_ITEMS] price-review:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── DELETE /api/projects/:id/items/:itemId ────────────────────
router.delete('/:id/items/:itemId', requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'), async (req, res) => {
  const ip = getClientIp(req);
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    const shareCtx = await loadShareContext(req.user, project);
    if (project.deleted_at) {
      return res.status(400).json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
    }

    await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_DELETE');

    const { rows: cur } = await pool.query(
      `${ITEMS_SELECT} WHERE pi.id = $1 AND pi.project_id = $2`,
      [req.params.itemId, req.params.id]
    );
    if (!cur[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Ítem no encontrado' } });
    }

    const prevSnap = mapItem(cur[0]);

    // Kits/zonas: mismo permiso que agregar/editar conjunto (ADMIN lee → puede quitar).
    // Telemetría (TELEMETRY): quien puede escribir el presupuesto.
    // Líneas sueltas: requieren escritura del proyecto.
    if (cur[0].bundle_id) {
      const { rows: kindRows } = await pool.query(
        `SELECT bundle_kind FROM project_item_bundles WHERE id = $1 AND project_id = $2`,
        [cur[0].bundle_id, req.params.id]
      );
      const bundleKind = kindRows[0]?.bundle_kind || 'KIT';
      if (bundleKind === 'TELEMETRY') {
        if (!canWriteProject(req.user, project, shareCtx)) {
          return res.status(403).json({
            success: false,
            error: { code: 'FORBIDDEN', message: 'Acceso denegado' },
          });
        }
      } else if (!canEditProjectKits(req.user, project, shareCtx)) {
        return res.status(403).json({
          success: false,
          error: { code: 'FORBIDDEN', message: 'Solo el dueño o un administrador pueden quitar kits' },
        });
      }
      await pool.query(`DELETE FROM project_item_bundles WHERE id = $1 AND project_id = $2`, [
        cur[0].bundle_id,
        req.params.id,
      ]);
      if (bundleKind === 'TELEMETRY') {
        await pool.query(
          `UPDATE projects SET telemetry_enabled = false, updated_at = NOW() WHERE id = $1`,
          [req.params.id]
        );
      }
    } else {
      if (!canWriteProject(req.user, project, shareCtx)) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
      }
      await pool.query(`DELETE FROM project_items WHERE id = $1`, [req.params.itemId]);
    }

    await touchProjectUpdated(req.params.id);
    await snapshotBudget(req.params.id, req.user, 'BUDGET_ITEM_DELETE');

    logAuditEvent({
      projectId: req.params.id,
      eventType: 'BUDGET_ITEM_DELETE',
      actorId: req.user.id,
      prevData: prevSnap,
      newData: cur[0].bundle_id ? { bundleId: cur[0].bundle_id, bundleDeleted: true } : null,
      ip,
    });

    const { rows: all } = await pool.query(
      `${ITEMS_SELECT} WHERE pi.project_id = $1 ORDER BY pi.sort_order ASC, pi.created_at ASC`,
      [req.params.id]
    );
    const mapped = all.map(mapItem);

    return res.json({
      success: true,
      data: itemsResponse(mapped, {
        totals: totalsFromRows(all),
        projectStatus: project.status,
      }),
    });
  } catch (err) {
    console.error('[PROJECT_ITEMS] delete one:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── DELETE /api/projects/:id/items — vaciar presupuesto ───────
router.delete('/:id/items', requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'), async (req, res) => {
  const ip = getClientIp(req);
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    if (!canWriteProject(req.user, project, await loadShareContext(req.user, project))) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }
    if (project.deleted_at) {
      return res.status(400).json({ success: false, error: { code: 'PROJECT_ARCHIVED', message: 'Proyecto archivado' } });
    }

    await snapshotBudget(req.params.id, req.user, 'BUDGET_CLEAR');

    await pool.query(`DELETE FROM project_item_bundles WHERE project_id = $1`, [req.params.id]);
    const { rowCount } = await pool.query(`DELETE FROM project_items WHERE project_id = $1`, [req.params.id]);
    await touchProjectUpdated(req.params.id);
    await snapshotBudget(req.params.id, req.user, 'BUDGET_CLEAR');

    logAuditEvent({
      projectId: req.params.id,
      eventType: 'BUDGET_CLEAR',
      actorId: req.user.id,
      prevData: { removedCount: rowCount },
      newData: null,
      ip,
    });

    return res.json({
      success: true,
      data: itemsResponse([], {
        totals: { activos: 0, consumibles: 0, lista: 0 },
        cleared: rowCount,
        projectStatus: project.status,
      }),
    });
  } catch (err) {
    console.error('[PROJECT_ITEMS] clear:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
