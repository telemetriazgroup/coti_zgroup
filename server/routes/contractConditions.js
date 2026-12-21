const express = require('express');
const { pool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { isAdmin } = require('../utils/userRoles');

const router = express.Router();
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

function mapRow(row) {
  return {
    id: row.id,
    code: row.code,
    title: row.title,
    blocks: Array.isArray(row.blocks) ? row.blocks : [],
    sortOrder: row.sort_order,
    archivedAt: row.archived_at,
    archived: Boolean(row.archived_at),
    updatedAt: row.updated_at,
  };
}

function normalizeBlocks(raw) {
  if (!Array.isArray(raw)) return null;
  const blocks = [];
  for (const block of raw) {
    if (!block || typeof block !== 'object') return null;
    const title = String(block.title || '').trim().slice(0, 300);
    const lines = Array.isArray(block.lines)
      ? block.lines.map((line) => String(line || '').trim()).filter(Boolean)
      : [];
    if (!title && !lines.length) continue;
    blocks.push({ title, lines });
  }
  return blocks;
}

function canManage(user) {
  return isAdmin(user);
}

router.get('/', async (req, res) => {
  try {
    const includeArchived = req.query.includeArchived === 'true' && canManage(req.user);
    const sql = includeArchived
      ? `SELECT * FROM contract_conditions ORDER BY sort_order ASC, title ASC`
      : `SELECT * FROM contract_conditions WHERE archived_at IS NULL ORDER BY sort_order ASC, title ASC`;
    const { rows } = await pool.query(sql);
    res.json({ success: true, data: { conditions: rows.map(mapRow), canManage: canManage(req.user) } });
  } catch (err) {
    console.error('[CONDITIONS] list:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim().slice(0, 300);
    const blocks = normalizeBlocks(req.body?.blocks);
    if (!title) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'El título es obligatorio' } });
    }
    if (!blocks) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'La estructura de la condición no es válida' } });
    }
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : 0;
    const code = `custom-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    const { rows } = await pool.query(
      `INSERT INTO contract_conditions (code, title, blocks, sort_order)
       VALUES ($1, $2, $3::jsonb, $4)
       RETURNING *`,
      [code, title, JSON.stringify(blocks), sortOrder]
    );
    res.status(201).json({ success: true, data: mapRow(rows[0]) });
  } catch (err) {
    console.error('[CONDITIONS] create:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.put('/:id', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const title = String(req.body?.title || '').trim().slice(0, 300);
    const blocks = normalizeBlocks(req.body?.blocks);
    if (!title) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'El título es obligatorio' } });
    }
    if (!blocks) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'La estructura de la condición no es válida' } });
    }
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : 0;
    const { rows } = await pool.query(
      `UPDATE contract_conditions
       SET title = $2, blocks = $3::jsonb, sort_order = $4, updated_at = NOW()
       WHERE id = $1
       RETURNING *`,
      [req.params.id, title, JSON.stringify(blocks), sortOrder]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Condición no encontrada' } });
    }
    res.json({ success: true, data: mapRow(rows[0]) });
  } catch (err) {
    console.error('[CONDITIONS] update:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/:id/archive', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE contract_conditions SET archived_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Condición no encontrada' } });
    }
    res.json({ success: true, data: mapRow(rows[0]) });
  } catch (err) {
    console.error('[CONDITIONS] archive:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/:id/restore', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE contract_conditions SET archived_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Condición no encontrada' } });
    }
    res.json({ success: true, data: mapRow(rows[0]) });
  } catch (err) {
    console.error('[CONDITIONS] restore:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
