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

function canManage(user) {
  return isAdmin(user);
}

function mapOption(row) {
  return {
    id: row.id,
    fieldId: row.field_id,
    code: row.code,
    label: row.label,
    sortOrder: row.sort_order,
    archivedAt: row.archived_at,
    archived: Boolean(row.archived_at),
  };
}

function mapField(row, options) {
  return {
    id: row.id,
    code: row.code,
    label: row.label,
    sortOrder: row.sort_order,
    archivedAt: row.archived_at,
    archived: Boolean(row.archived_at),
    options: options || [],
  };
}

async function loadCatalog(includeArchived) {
  const fieldSql = includeArchived
    ? `SELECT * FROM contract_term_fields ORDER BY sort_order ASC, label ASC`
    : `SELECT * FROM contract_term_fields WHERE archived_at IS NULL ORDER BY sort_order ASC, label ASC`;
  const { rows: fields } = await pool.query(fieldSql);
  if (!fields.length) return [];
  const ids = fields.map((f) => f.id);
  const optionSql = includeArchived
    ? `SELECT * FROM contract_term_options WHERE field_id = ANY($1::uuid[]) ORDER BY sort_order ASC, label ASC`
    : `SELECT * FROM contract_term_options WHERE field_id = ANY($1::uuid[]) AND archived_at IS NULL ORDER BY sort_order ASC, label ASC`;
  const { rows: options } = await pool.query(optionSql, [ids]);
  const byField = new Map();
  for (const option of options) {
    if (!byField.has(option.field_id)) byField.set(option.field_id, []);
    byField.get(option.field_id).push(mapOption(option));
  }
  return fields.map((field) => mapField(field, byField.get(field.id) || []));
}

function newCode(prefix) {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

router.get('/', async (req, res) => {
  try {
    const includeArchived = req.query.includeArchived === 'true' && canManage(req.user);
    const fields = await loadCatalog(includeArchived);
    res.json({ success: true, data: { fields, canManage: canManage(req.user) } });
  } catch (err) {
    console.error('[TERMS] list:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/fields', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const label = String(req.body?.label || '').trim().slice(0, 200);
    if (!label) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'El nombre del campo es obligatorio' } });
    }
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : 0;
    const { rows } = await pool.query(
      `INSERT INTO contract_term_fields (code, label, sort_order) VALUES ($1, $2, $3) RETURNING *`,
      [newCode('term-field'), label, sortOrder]
    );
    const optionsIn = Array.isArray(req.body?.options) ? req.body.options : [];
    const created = [];
    for (let i = 0; i < optionsIn.length; i += 1) {
      const optionLabel = String(optionsIn[i]?.label || optionsIn[i] || '').trim().slice(0, 400);
      if (!optionLabel) continue;
      const inserted = await pool.query(
        `INSERT INTO contract_term_options (field_id, code, label, sort_order) VALUES ($1, $2, $3, $4) RETURNING *`,
        [rows[0].id, newCode('term-opt'), optionLabel, i + 1]
      );
      created.push(mapOption(inserted.rows[0]));
    }
    res.status(201).json({ success: true, data: mapField(rows[0], created) });
  } catch (err) {
    console.error('[TERMS] create field:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.put('/fields/:id', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const label = String(req.body?.label || '').trim().slice(0, 200);
    if (!label) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'El nombre del campo es obligatorio' } });
    }
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : 0;
    const { rows } = await pool.query(
      `UPDATE contract_term_fields SET label = $2, sort_order = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id, label, sortOrder]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Campo no encontrado' } });
    }
    await pool.query(
      `UPDATE project_contract_terms SET field_label = $2, updated_at = NOW() WHERE field_id = $1`,
      [rows[0].id, rows[0].label]
    );
    res.json({ success: true, data: mapField(rows[0]) });
  } catch (err) {
    console.error('[TERMS] update field:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/fields/:id/archive', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE contract_term_fields SET archived_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Campo no encontrado' } });
    }
    res.json({ success: true, data: mapField(rows[0]) });
  } catch (err) {
    console.error('[TERMS] archive field:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/fields/:id/restore', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE contract_term_fields SET archived_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Campo no encontrado' } });
    }
    res.json({ success: true, data: mapField(rows[0]) });
  } catch (err) {
    console.error('[TERMS] restore field:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/fields/:id/options', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const { rows: fields } = await pool.query(`SELECT id FROM contract_term_fields WHERE id = $1`, [req.params.id]);
    if (!fields[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Campo no encontrado' } });
    }
    const label = String(req.body?.label || '').trim().slice(0, 400);
    if (!label) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'La opción es obligatoria' } });
    }
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : 0;
    const { rows } = await pool.query(
      `INSERT INTO contract_term_options (field_id, code, label, sort_order) VALUES ($1, $2, $3, $4) RETURNING *`,
      [req.params.id, newCode('term-opt'), label, sortOrder]
    );
    res.status(201).json({ success: true, data: mapOption(rows[0]) });
  } catch (err) {
    console.error('[TERMS] create option:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.put('/options/:id', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const label = String(req.body?.label || '').trim().slice(0, 400);
    if (!label) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'La opción es obligatoria' } });
    }
    const sortOrder = Number.isFinite(Number(req.body?.sortOrder)) ? Number(req.body.sortOrder) : 0;
    const { rows } = await pool.query(
      `UPDATE contract_term_options SET label = $2, sort_order = $3, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id, label, sortOrder]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Opción no encontrada' } });
    }
    await pool.query(
      `UPDATE project_contract_terms SET option_label = $2, updated_at = NOW() WHERE option_id = $1`,
      [rows[0].id, rows[0].label]
    );
    res.json({ success: true, data: mapOption(rows[0]) });
  } catch (err) {
    console.error('[TERMS] update option:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/options/:id/archive', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE contract_term_options SET archived_at = NOW(), updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Opción no encontrada' } });
    }
    res.json({ success: true, data: mapOption(rows[0]) });
  } catch (err) {
    console.error('[TERMS] archive option:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/options/:id/restore', requireRole('ADMIN', 'SUPERUSER'), async (req, res) => {
  try {
    const { rows } = await pool.query(
      `UPDATE contract_term_options SET archived_at = NULL, updated_at = NOW() WHERE id = $1 RETURNING *`,
      [req.params.id]
    );
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Opción no encontrada' } });
    }
    res.json({ success: true, data: mapOption(rows[0]) });
  } catch (err) {
    console.error('[TERMS] restore option:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
module.exports.loadCatalog = loadCatalog;
