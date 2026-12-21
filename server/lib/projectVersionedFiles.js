const express = require('express');
const path = require('path');
const multer = require('multer');
const { v4: uuidv4 } = require('uuid');
const { pool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { logAuditEvent } = require('../middleware/audit');
const { getClientIp } = require('../utils/ip');
const { canReadProject, canWriteProject, rejectPlanManager } = require('../utils/projectAccess');
const { loadShareContext } = require('../utils/projectShare');
const { isSuperuser, hasAdminPanelAccess } = require('../utils/userRoles');
const storage = require('../services/storage.service');

function mapRow(row) {
  return {
    id: row.id,
    projectId: row.project_id,
    nombreOriginal: row.nombre_original,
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

function safeBasename(name, fallback) {
  const b = path.basename(name || fallback).replace(/[/\\]/g, '_');
  return b.slice(0, 200).toLowerCase() || fallback;
}

function canSeeHistory(user) {
  return hasAdminPanelAccess(user);
}

function canAccessVersion(user, row) {
  return canSeeHistory(user) || row.is_current;
}

/**
 * Archivos versionados de proyecto con la misma política que planos.
 */
function createVersionedFileRouter(opts) {
  const {
    table,
    route,
    listKey,
    extensions,
    rejectMessage,
    mimeType,
    storagePrefix,
    fallbackName,
    validateBuffer,
    auditUpload,
    auditDelete,
    notFoundMessage,
    inlineType,
    uploadRoles = ['ADMIN', 'SEMIADMIN', 'COMERCIAL', 'SUPERUSER'],
  } = opts;

  const allowed = new Set(extensions);
  const upload = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: 25 * 1024 * 1024, files: 25 },
    fileFilter(req, file, cb) {
      const ext = path.extname(file.originalname || '').replace(/^\./, '').toLowerCase();
      if (!allowed.has(ext)) return cb(new Error(rejectMessage));
      cb(null, true);
    },
  });

  const router = express.Router();
  router.use(requireAuth);

  router.get(`/:id/${route}`, async (req, res) => {
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      const seeHistory = canSeeHistory(req.user);
      const sql = seeHistory
        ? `SELECT p.*, u.email AS uploaded_by_email
           FROM ${table} p
           LEFT JOIN users u ON u.id = p.uploaded_by
           WHERE p.project_id = $1
           ORDER BY p.version DESC, p.uploaded_at DESC`
        : `SELECT p.*, u.email AS uploaded_by_email
           FROM ${table} p
           LEFT JOIN users u ON u.id = p.uploaded_by
           WHERE p.project_id = $1 AND p.is_current = true
           ORDER BY p.version DESC`;
      const { rows } = await pool.query(sql, [req.params.id]);
      const { rows: cc } = await pool.query(
        `SELECT COUNT(*)::int AS n FROM ${table} WHERE project_id = $1 AND is_current = true`,
        [req.params.id]
      );
      res.json({
        success: true,
        data: {
          [listKey]: rows.map(mapRow),
          count: cc[0].n,
          countVersions: rows.length,
          storageConfigured: storage.isStorageConfigured(),
          canUpload:
            uploadRoles.includes(req.user.role) && canWriteProject(req.user, project, project._shareCtx),
          canSeeHistory: seeHistory,
        },
      });
    } catch (err) {
      console.error(`[${route}] list:`, err);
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

  router.post(
    `/:id/${route}`,
    requireRole(...uploadRoles),
    runUpload,
    async (req, res) => {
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
        if (files.some((file) => !validateBuffer(file.buffer))) {
          return res.status(400).json({ success: false, error: { code: 'UPLOAD_ERROR', message: rejectMessage } });
        }

        const notasRevision = (req.body && String(req.body.notasRevision || '').trim()) || null;
        const created = [];
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          for (const file of files) {
            const nombreOriginal = safeBasename(file.originalname, fallbackName);
            const { rows: maxNameRow } = await client.query(
              `SELECT COALESCE(MAX(version), 0) AS mv FROM ${table} WHERE project_id = $1`,
              [req.params.id]
            );
            const nextVer = Number(maxNameRow[0].mv) + 1;
            await client.query(`UPDATE ${table} SET is_current = false WHERE project_id = $1`, [req.params.id]);
            const fileId = uuidv4();
            const s3Key = `${storagePrefix}/${req.params.id}/${fileId}/${nombreOriginal}`;
            await storage.uploadObject(s3Key, file.buffer, mimeType);
            const { rows: ins } = await client.query(
              `INSERT INTO ${table}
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
            created.push(mapRow(row));
          }
          await client.query('COMMIT');
        } catch (e) {
          await client.query('ROLLBACK');
          throw e;
        } finally {
          client.release();
        }

        for (const item of created) {
          logAuditEvent({
            projectId: req.params.id,
            eventType: auditUpload,
            actorId: req.user.id,
            newData: { id: item.id, nombreOriginal: item.nombreOriginal, version: item.version },
            ip: getClientIp(req),
          });
        }
        res.status(201).json({ success: true, data: { [listKey]: created } });
      } catch (err) {
        console.error(`[${route}] upload:`, err);
        res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
      }
    }
  );

  router.get(`/:id/${route}/:fileId/file`, async (req, res) => {
    if (!storage.isStorageConfigured()) {
      return res.status(503).json({
        success: false,
        error: { code: 'STORAGE_UNAVAILABLE', message: 'Almacenamiento no configurado' },
      });
    }
    try {
      const project = await loadProject(req, res, req.params.id);
      if (!project) return;
      const { rows } = await pool.query(`SELECT * FROM ${table} WHERE id = $1 AND project_id = $2`, [
        req.params.fileId,
        req.params.id,
      ]);
      if (!rows[0]) {
        return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: notFoundMessage } });
      }
      const row = rows[0];
      if (!canAccessVersion(req.user, row)) {
        return res.status(403).json({ success: false, error: { code: 'FORBIDDEN', message: 'Solo la versión actual' } });
      }
      const { body } = await storage.getObjectStream(row.s3_key);
      res.setHeader('Content-Type', inlineType || mimeType);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'private, max-age=120');
      const safeName = safeBasename(row.nombre_original, fallbackName);
      const disposition = req.query.download === '1' ? 'attachment' : 'inline';
      res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(safeName)}`);
      if (body && typeof body.pipe === 'function') {
        body.on('error', (err) => {
          if (!res.headersSent) {
            res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error leyendo archivo' } });
          } else {
            res.end();
          }
          console.error(`[${route}] file stream:`, err);
        });
        body.pipe(res);
      } else {
        return res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
      }
    } catch (err) {
      console.error(`[${route}] file:`, err);
      if (!res.headersSent) {
        res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
      }
    }
  });

  router.delete(
    `/:id/${route}/:fileId`,
    requireRole(...uploadRoles),
    async (req, res) => {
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
        const { rows } = await pool.query(`SELECT * FROM ${table} WHERE id = $1 AND project_id = $2`, [
          req.params.fileId,
          req.params.id,
        ]);
        if (!rows[0]) {
          return res.status(404).json({ success: false, error: { code: 'NOT_FOUND', message: notFoundMessage } });
        }
        const row = rows[0];
        if (row.is_current && !isSuperuser(req.user)) {
          return res.status(403).json({
            success: false,
            error: { code: 'FORBIDDEN', message: 'Solo el SUPERUSER puede eliminar la versión actual' },
          });
        }
        await storage.deleteObject(row.s3_key);
        const client = await pool.connect();
        try {
          await client.query('BEGIN');
          await client.query(`DELETE FROM ${table} WHERE id = $1`, [row.id]);
          if (row.is_current) {
            const { rows: rest } = await client.query(
              `SELECT id FROM ${table} WHERE project_id = $1 ORDER BY version DESC, uploaded_at DESC LIMIT 1`,
              [req.params.id]
            );
            if (rest[0]) {
              await client.query(`UPDATE ${table} SET is_current = true WHERE id = $1`, [rest[0].id]);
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
          eventType: auditDelete,
          actorId: req.user.id,
          prevData: { id: row.id, nombreOriginal: row.nombre_original, version: row.version },
          ip: getClientIp(req),
        });
        res.json({ success: true, data: { deleted: true } });
      } catch (err) {
        console.error(`[${route}] delete:`, err);
        res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
      }
    }
  );

  return router;
}

module.exports = { createVersionedFileRouter };
