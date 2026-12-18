const express = require('express');
const path = require('path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAuditEvent } = require('../middleware/audit');
const { getClientIp } = require('../utils/ip');
const { canReadProject, canWriteProject } = require('../utils/projectAccess');
const { loadShareContext } = require('../utils/projectShare');
const { isSuperuser, hasAdminPanelAccess } = require('../utils/userRoles');
const storage = require('../services/storage.service');

const router = express.Router();
router.use(requireAuth);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024, files: 25 },
  fileFilter(req, file, cb) {
    const ext = path.extname(file.originalname || '').replace(/^\./, '').toLowerCase();
    if (ext !== 'svg') {
      return cb(new Error('Solo se permiten archivos SVG'));
    }
    cb(null, true);
  },
});

function mapSvg(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    nombreOriginal: row.nombre_original,
    s3Key: row.s3_key,
    mimeType: row.mime_type,
    sizeBytes: row.size_bytes != null ? Number(row.size_bytes) : null,
    version: row.version,
    isCurrent: row.is_current,
    uploadedBy: row.uploaded_by,
    uploadedByEmail: row.uploaded_by_email || null,
    uploadedAt: row.uploaded_at,
    notasRevision: row.notas_revision,
  };
}

async function loadProject(req, res, id) {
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

function safeBasename(name) {
  const b = path.basename(name || 'file').replace(/[/\\]/g, '_');
  return b.slice(0, 200).toLowerCase() || 'file.svg';
}

function looksLikeSvg(buffer) {
  if (!buffer || !buffer.length) return false;
  const text = buffer.slice(0, 8000).toString('utf8').replace(/^\uFEFF/, '');
  return /<svg[\s>]/i.test(text);
}

/** ADMIN, SEMIADMIN y SUPERUSER ven todas las versiones; comercial y viewer solo la actual. */
function canSeeSvgHistory(user) {
  return hasAdminPanelAccess(user);
}

function canAccessSvgVersion(user, svg) {
  return canSeeSvgHistory(user) || svg.is_current;
}

router.get('/:id/svgs', async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;

    const seeHistory = canSeeSvgHistory(req.user);
    const sql = seeHistory
      ? `SELECT p.*, u.email AS uploaded_by_email
         FROM project_svgs p
         LEFT JOIN users u ON u.id = p.uploaded_by
         WHERE p.project_id = $1
         ORDER BY p.version DESC, p.uploaded_at DESC`
      : `SELECT p.*, u.email AS uploaded_by_email
         FROM project_svgs p
         LEFT JOIN users u ON u.id = p.uploaded_by
         WHERE p.project_id = $1 AND p.is_current = true
         ORDER BY p.version DESC`;

    const { rows } = await pool.query(sql, [req.params.id]);
    const svgs = rows.map(mapSvg);

    const { rows: cc } = await pool.query(
      `SELECT COUNT(*)::int AS n FROM project_svgs WHERE project_id = $1 AND is_current = true`,
      [req.params.id]
    );

    res.json({
      success: true,
      data: {
        svgs,
        count: cc[0].n,
        countVersions: rows.length,
        storageConfigured: storage.isStorageConfigured(),
        canUpload: canWriteProject(req.user, project, project._shareCtx),
        canSeeHistory: seeHistory,
      },
    });
  } catch (err) {
    console.error('[SVGS] list:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

function runUpload(req, res, next) {
  upload.array('files', 25)(req, res, (err) => {
    if (err) {
      const msg = err.code === 'LIMIT_FILE_SIZE' ? 'Archivo supera 25MB' : err.message || 'Error de subida';
      return res.status(400).json({ success: false, error: { code: 'UPLOAD_ERROR', message: msg } });
    }
    next();
  });
}

router.post('/:id/svgs', requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'), runUpload, async (req, res) => {
  if (!storage.isStorageConfigured()) {
    return res.status(503).json({
      success: false,
      error: { code: 'STORAGE_UNAVAILABLE', message: 'Almacenamiento no configurado (S3_ENDPOINT)' },
    });
  }

  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    if (!canWriteProject(req.user, project, project._shareCtx)) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }

    const files = req.files || [];
    if (!files.length) {
      return res.status(400).json({ success: false, error: { code: 'VALIDATION_ERROR', message: 'Sin archivos' } });
    }

    const invalid = files.find((file) => !looksLikeSvg(file.buffer));
    if (invalid) {
      return res.status(400).json({
        success: false,
        error: { code: 'UPLOAD_ERROR', message: 'Solo se permiten archivos SVG' },
      });
    }

    const notasRevision = (req.body && String(req.body.notasRevision || '').trim()) || null;
    const created = [];
    const client = await pool.connect();

    try {
      await client.query('BEGIN');

      for (const file of files) {
        const nombreOriginal = safeBasename(file.originalname);
        const mimeType = 'image/svg+xml';

        const { rows: maxNameRow } = await client.query(
          `SELECT COALESCE(MAX(version), 0) AS mv FROM project_svgs WHERE project_id = $1`,
          [req.params.id]
        );
        const nextVer = Number(maxNameRow[0].mv) + 1;

        await client.query(`UPDATE project_svgs SET is_current = false WHERE project_id = $1`, [req.params.id]);

        const fileId = uuidv4();
        const s3Key = `svg/${req.params.id}/${fileId}/${nombreOriginal}`;

        await storage.uploadObject(s3Key, file.buffer, mimeType);

        const { rows: ins } = await client.query(
          `INSERT INTO project_svgs
            (project_id, nombre_original, s3_key, s3_bucket, mime_type, size_bytes, version, is_current, uploaded_by, notas_revision)
           VALUES ($1, $2, $3, $4, $5, $6, $7, true, $8, $9)
           RETURNING *`,
          [
            req.params.id,
            nombreOriginal,
            s3Key,
            process.env.S3_BUCKET || 'zgroup-plans',
            mimeType,
            file.size,
            nextVer,
            req.user.id,
            notasRevision,
          ]
        );

        const row = ins[0];
        const { rows: urow } = await client.query(`SELECT email FROM users WHERE id = $1`, [req.user.id]);
        row.uploaded_by_email = urow[0]?.email || null;
        created.push(mapSvg(row));
      }

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    for (const p of created) {
      logAuditEvent({
        projectId: req.params.id,
        eventType: 'SVG_UPLOAD',
        actorId: req.user.id,
        newData: { svgId: p.id, nombreOriginal: p.nombreOriginal, version: p.version },
        ip: getClientIp(req),
      });
    }

    res.status(201).json({ success: true, data: { svgs: created } });
  } catch (err) {
    console.error('[SVGS] upload:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.get('/:id/svgs/:svgId/file', async (req, res) => {
  if (!storage.isStorageConfigured()) {
    return res.status(503).json({
      success: false,
      error: { code: 'STORAGE_UNAVAILABLE', message: 'Almacenamiento no configurado' },
    });
  }

  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;

    const { rows } = await pool.query(`SELECT * FROM project_svgs WHERE id = $1 AND project_id = $2`, [
      req.params.svgId,
      req.params.id,
    ]);
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'SVG no encontrado' } });
    }
    const svg = rows[0];

    if (!canAccessSvgVersion(req.user, svg)) {
      return res
        .status(403)
        .json({ success: false, error: { code: 'FORBIDDEN', message: 'Solo la versión actual' } });
    }

    const { body } = await storage.getObjectStream(svg.s3_key);
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'private, max-age=120');
    const safeName = safeBasename(svg.nombre_original);
    res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${encodeURIComponent(safeName)}`);

    if (body && typeof body.pipe === 'function') {
      body.on('error', (err) => {
        if (!res.headersSent) {
          res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error leyendo archivo' } });
        } else {
          res.end();
        }
        console.error('[SVGS] file stream:', err);
      });
      body.pipe(res);
    } else {
      return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  } catch (err) {
    console.error('[SVGS] file:', err);
    if (!res.headersSent) {
      res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
    }
  }
});

router.delete('/:id/svgs/:svgId', requireRole('ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'), async (req, res) => {
  if (!storage.isStorageConfigured()) {
    return res.status(503).json({
      success: false,
      error: { code: 'STORAGE_UNAVAILABLE', message: 'Almacenamiento no configurado' },
    });
  }

  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    if (!canWriteProject(req.user, project, project._shareCtx)) {
      return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Acceso denegado' } });
    }

    const { rows } = await pool.query(`SELECT * FROM project_svgs WHERE id = $1 AND project_id = $2`, [
      req.params.svgId,
      req.params.id,
    ]);
    if (!rows[0]) {
      return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: 'SVG no encontrado' } });
    }
    const svg = rows[0];
    if (svg.is_current && !isSuperuser(req.user)) {
      return res.status(403).json({
        success: false,
        error: { code: 'FORBIDDEN', message: 'Solo el SUPERUSER puede eliminar la versión actual' },
      });
    }
    const nombreOriginal = svg.nombre_original;
    const wasCurrent = svg.is_current;

    await storage.deleteObject(svg.s3_key);

    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      await client.query(`DELETE FROM project_svgs WHERE id = $1`, [svg.id]);

      if (wasCurrent) {
        const { rows: rest } = await client.query(
          `SELECT id FROM project_svgs WHERE project_id = $1 ORDER BY version DESC, uploaded_at DESC LIMIT 1`,
          [req.params.id]
        );
        if (rest[0]) {
          await client.query(`UPDATE project_svgs SET is_current = true WHERE id = $1`, [rest[0].id]);
        }
      }

      await client.query('COMMIT');
    } catch (e) {
      await client.query('ROLLBACK');
      throw e;
    } finally {
      client.release();
    }

    logAuditEvent({
      projectId: req.params.id,
      eventType: 'SVG_DELETE',
      actorId: req.user.id,
      prevData: { svgId: svg.id, nombreOriginal, version: svg.version },
      ip: getClientIp(req),
    });

    res.json({ success: true, data: { deleted: true } });
  } catch (err) {
    console.error('[SVGS] delete:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

module.exports = router;
