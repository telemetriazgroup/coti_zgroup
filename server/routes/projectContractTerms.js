const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { canReadProject, canWriteProject, rejectPlanManager } = require('../utils/projectAccess');
const { loadShareContext } = require('../utils/projectShare');
const { isSuperuser } = require('../utils/userRoles');
const { loadCatalog } = require('./contractTerms');

const router = express.Router();
router.use(requireAuth);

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
    if (!(req.user.role === 'ADMIN' && p.created_by === req.user.id)) {
      res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'Proyecto no encontrado' } });
      return null;
    }
  }
  p._shareCtx = shareCtx;
  return p;
}

async function loadSelections(projectId) {
  const { rows } = await pool.query(
    `SELECT t.field_id, t.option_id, t.field_label, t.option_label,
            f.label AS current_field_label, f.archived_at AS field_archived,
            o.label AS current_option_label, o.archived_at AS option_archived
     FROM project_contract_terms t
     JOIN contract_term_fields f ON f.id = t.field_id
     JOIN contract_term_options o ON o.id = t.option_id
     WHERE t.project_id = $1
     ORDER BY f.sort_order ASC, f.label ASC`,
    [projectId]
  );
  return rows.map((row) => ({
    fieldId: row.field_id,
    optionId: row.option_id,
    fieldLabel: row.current_field_label || row.field_label,
    optionLabel: row.current_option_label || row.option_label,
    fieldArchived: Boolean(row.field_archived),
    optionArchived: Boolean(row.option_archived),
  }));
}

router.get('/:id/contract-terms', async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    const fields = await loadCatalog(false);
    const selections = await loadSelections(req.params.id);
    const selectedByField = new Map(selections.map((s) => [s.fieldId, s]));
    for (const selection of selections) {
      let field = fields.find((f) => f.id === selection.fieldId);
      if (!field) {
        field = {
          id: selection.fieldId,
          label: selection.fieldLabel,
          sortOrder: 9999,
          archived: selection.fieldArchived,
          options: [],
        };
        fields.push(field);
      }
      if (!field.options.some((o) => o.id === selection.optionId)) {
        field.options.push({
          id: selection.optionId,
          fieldId: selection.fieldId,
          label: selection.optionLabel,
          sortOrder: 9999,
          archived: selection.optionArchived,
        });
      }
    }
    res.json({
      success: true,
      data: {
        fields,
        selections,
        selected: Object.fromEntries([...selectedByField].map(([id, s]) => [id, s.optionId])),
        canEdit: canWriteProject(req.user, project, project._shareCtx),
      },
    });
  } catch (err) {
    console.error('[TERMS] project list:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.put('/:id/contract-terms', async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    if (!canWriteProject(req.user, project, project._shareCtx)) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }
    const raw = Array.isArray(req.body?.selections) ? req.body.selections : null;
    if (!raw) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Indique los términos' } });
    }

    const { rows: current } = await pool.query(
      `SELECT field_id, option_id FROM project_contract_terms WHERE project_id = $1`,
      [req.params.id]
    );
    const already = new Map(current.map((r) => [r.field_id, r.option_id]));

    const next = [];
    const seen = new Set();
    for (const item of raw) {
      const fieldId = String(item?.fieldId || '');
      const optionId = item?.optionId ? String(item.optionId) : '';
      if (!fieldId || !optionId || seen.has(fieldId)) continue;
      seen.add(fieldId);
      const { rows } = await pool.query(
        `SELECT f.id AS field_id, f.label AS field_label, f.archived_at AS field_archived,
                o.id AS option_id, o.label AS option_label, o.archived_at AS option_archived, o.field_id AS option_field
         FROM contract_term_fields f
         JOIN contract_term_options o ON o.id = $2
         WHERE f.id = $1`,
        [fieldId, optionId]
      );
      const row = rows[0];
      if (!row || row.option_field !== row.field_id) {
        return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Alguna opción no corresponde al campo' } });
      }
      const same = already.get(fieldId) === optionId;
      if (!same && (row.field_archived || row.option_archived)) {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'No se puede elegir un campo u opción archivada' },
        });
      }
      next.push(row);
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM project_contract_terms WHERE project_id = $1`, [req.params.id]);
      for (const row of next) {
        await client.query(
          `INSERT INTO project_contract_terms (project_id, field_id, option_id, field_label, option_label)
           VALUES ($1, $2, $3, $4, $5)`,
          [req.params.id, row.field_id, row.option_id, row.field_label, row.option_label]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    const selections = await loadSelections(req.params.id);
    res.json({ success: true, data: { selections } });
  } catch (err) {
    console.error('[TERMS] project save:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
