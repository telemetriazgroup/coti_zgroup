const express = require('express');
const { pool } = require('../config/db');
const { requireAuth } = require('../middleware/auth');
const { canReadProject, canWriteProject, rejectPlanManager } = require('../utils/projectAccess');
const { loadShareContext } = require('../utils/projectShare');
const { isSuperuser } = require('../utils/userRoles');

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

function mapCondition(row) {
  return {
    id: row.id,
    title: row.title,
    blocks: Array.isArray(row.blocks) ? row.blocks : [],
    archived: Boolean(row.archived_at),
    sortOrder: row.link_sort,
  };
}

router.get('/:id/contract-conditions', async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    const { rows } = await pool.query(
      `SELECT c.*, pc.sort_order AS link_sort
       FROM project_contract_conditions pc
       JOIN contract_conditions c ON c.id = pc.condition_id
       WHERE pc.project_id = $1
       ORDER BY pc.sort_order ASC, c.title ASC`,
      [req.params.id]
    );
    res.json({
      success: true,
      data: {
        conditions: rows.map(mapCondition),
        canEdit: canWriteProject(req.user, project, project._shareCtx),
      },
    });
  } catch (err) {
    console.error('[CONDITIONS] project list:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.put('/:id/contract-conditions', async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    if (!canWriteProject(req.user, project, project._shareCtx)) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }
    const ids = Array.isArray(req.body?.conditionIds) ? req.body.conditionIds.map(String) : null;
    if (!ids) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Indique las condiciones' } });
    }
    const unique = [...new Set(ids)];
    if (unique.length) {
      const { rows } = await pool.query(
        `SELECT id, archived_at FROM contract_conditions WHERE id = ANY($1::uuid[])`,
        [unique]
      );
      if (rows.length !== unique.length) {
        return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Alguna condición no existe' } });
      }
      const { rows: current } = await pool.query(
        `SELECT condition_id FROM project_contract_conditions WHERE project_id = $1`,
        [req.params.id]
      );
      const already = new Set(current.map((r) => r.condition_id));
      const blocked = rows.find((r) => r.archived_at && !already.has(r.id));
      if (blocked) {
        return res.status(400).json({
          success: false,
          error: { code: 'VALIDATION_ERROR', message: 'No se puede agregar una condición archivada' },
        });
      }
    }

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM project_contract_conditions WHERE project_id = $1`, [req.params.id]);
      for (let i = 0; i < unique.length; i += 1) {
        await client.query(
          `INSERT INTO project_contract_conditions (project_id, condition_id, sort_order) VALUES ($1, $2, $3)`,
          [req.params.id, unique[i], i + 1]
        );
      }
      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    const { rows } = await pool.query(
      `SELECT c.*, pc.sort_order AS link_sort
       FROM project_contract_conditions pc
       JOIN contract_conditions c ON c.id = pc.condition_id
       WHERE pc.project_id = $1
       ORDER BY pc.sort_order ASC`,
      [req.params.id]
    );
    res.json({ success: true, data: { conditions: rows.map(mapCondition) } });
  } catch (err) {
    console.error('[CONDITIONS] project save:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
