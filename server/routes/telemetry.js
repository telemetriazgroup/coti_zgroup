const express = require('express');
const { body, validationResult } = require('express-validator');
const { requireAuth, requireRole } = require('../middleware/auth');
const { pool } = require('../config/db');
const {
  fetchTemplateWithLines,
  replaceTemplateLines,
  resolveTemplateForZone,
  resolveTemplateForBudget,
} = require('../lib/telemetryTemplate');
const { loadUserFlags, canSeeItemPrices } = require('../lib/commercialVisibility');

const router = express.Router();
const WRITE = ['ADMIN', 'SUPERUSER'];

router.use(requireAuth);
router.use((req, res, next) => {
  if (req.user?.role === 'PLANOS') {
    return res.status(403).json({
      success: false,
      error: { code: 'FORBIDDEN', message: 'Este perfil solo accede a planos y SVG' },
    });
  }
  next();
});

// ─── GET /api/telemetry/template — plantilla activa (lectura autenticada para presupuesto)
router.get('/template', async (req, res) => {
  try {
    const data = await fetchTemplateWithLines();
    const flags = await loadUserFlags(req.user.id);
    if (!canSeeItemPrices(flags)) {
      return res.json({
        success: true,
        data: {
          ...data,
          lines: (data.lines || []).map((l) => ({ ...l, unitPrice: null })),
        },
      });
    }
    return res.json({ success: true, data });
  } catch (err) {
    console.error('[TELEMETRY] get template:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

// ─── POST /api/telemetry/template/resolve — líneas resueltas (presupuesto)
router.post(
  '/template/resolve',
  [
    body('equivalentQty').optional().isFloat({ min: 0 }),
    body('zoneCount').optional().isFloat({ min: 0 }),
    body('selectedOptionIds').optional().isArray(),
  ],
  async (req, res) => {
    try {
      const resolved = await resolveTemplateForBudget({
        equivalentQty: req.body.equivalentQty != null ? Number(req.body.equivalentQty) : 0,
        zoneCount: req.body.zoneCount != null ? Number(req.body.zoneCount) : 0,
        selectedOptionIds: req.body.selectedOptionIds || [],
      });
      return res.json({ success: true, data: resolved });
    } catch (err) {
      console.error('[TELEMETRY] resolve:', err);
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
);

// ─── PUT /api/telemetry/template — reemplazar líneas (ADMIN/SUPERUSER)
router.put(
  '/template',
  requireRole(...WRITE),
  [body('lines').isArray()],
  async (req, res) => {
    const errors = validationResult(req);
    if (!errors.isEmpty()) {
      return res.status(400).json({
        success: false,
        error: { code: 'VALIDATION_ERROR', message: errors.array()[0].msg },
      });
    }
    try {
      const data = await replaceTemplateLines(req.body.lines, req.user.id);
      return res.json({ success: true, data });
    } catch (err) {
      const code = err.code || 'SERVER_ERROR';
      const status = typeof code === 'string' && code.startsWith('TELEMETRY') ? 400 : 500;
      if (status === 500) console.error('[TELEMETRY] put template:', err);
      return res.status(status).json({
        success: false,
        error: { code, message: err.message || 'Error al guardar plantilla' },
      });
    }
  }
);

// ─── GET /api/telemetry/items — ítems categoría TEL (atajo admin)
router.get('/items', requireRole(...WRITE), async (req, res) => {
  try {
    const includeInactive = req.query.includeInactive === '1' || req.query.includeInactive === 'true';
    const { rows } = await pool.query(
      `SELECT i.*, c.nombre AS category_nombre, c.is_telemetry_category, c.is_kit_category
       FROM catalog_items i
       JOIN catalog_categories c ON c.id = i.category_id
       WHERE c.is_telemetry_category IS TRUE
         AND ($1::boolean OR i.active IS TRUE)
       ORDER BY i.codigo ASC`,
      [includeInactive]
    );
    return res.json({
      success: true,
      data: {
        items: rows.map((row) => ({
          id: row.id,
          codigo: row.codigo,
          descripcion: row.descripcion,
          unidad: row.unidad,
          tipo: row.tipo,
          unitPrice: row.unit_price != null ? Number(row.unit_price) : 0,
          active: row.active !== false,
          released: row.released !== false,
          categoryId: row.category_id,
          categoryNombre: row.category_nombre,
        })),
      },
    });
  } catch (err) {
    console.error('[TELEMETRY] list items:', err);
    return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
