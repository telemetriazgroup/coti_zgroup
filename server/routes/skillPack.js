const express = require('express');
const path = require('path');
const { pool } = require('../config/db');
const { requireAuth, requireRole } = require('../middleware/auth');
const { canReadProject, rejectPlanManager } = require('../utils/projectAccess');
const { loadShareContext } = require('../utils/projectShare');
const { isSuperuser } = require('../utils/userRoles');
const storage = require('../services/storage.service');
const pdfService = require('../services/pdf.service');
const { buildZip } = require('../lib/zipStore');
const { logAuditEvent } = require('../middleware/audit');
const { getClientIp } = require('../utils/ip');

const router = express.Router();
router.use(requireAuth);

const skillOnly = requireRole('ADMIN', 'SUPERUSER');

function projectFileBase(nombre) {
  const base = String(nombre || 'proyecto')
    .trim()
    .replace(/\s+/g, '_')
    .replace(/[\\/:*?"<>|]+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^_|_$/g, '');
  return base || 'proyecto';
}

function safeDownloadName(value, fallback, requiredExt) {
  let name = String(value || '')
    .trim()
    .replace(/[\\/:*?"<>|\r\n]+/g, '_')
    .replace(/^\.+/, '');
  if (!name) name = fallback;
  name = path.basename(name).slice(0, 180);
  if (requiredExt) {
    const ext = path.extname(name).toLowerCase();
    if (ext !== requiredExt) name = `${name.replace(/\.[^.]+$/, '')}${requiredExt}`;
  } else if (!path.extname(name) && path.extname(fallback)) {
    name = `${name}${path.extname(fallback)}`;
  }
  return name || fallback;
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
  return p;
}

async function latestCurrent(table, projectId) {
  const { rows } = await pool.query(
    `SELECT id, nombre_original, version, uploaded_at, s3_key, mime_type
     FROM ${table}
     WHERE project_id = $1 AND is_current = true
     ORDER BY uploaded_at DESC, version DESC
     LIMIT 1`,
    [projectId]
  );
  return rows[0] || null;
}

async function objectToBuffer(key) {
  const { body } = await storage.getObjectStream(key);
  const chunks = [];
  for await (const chunk of body) chunks.push(chunk);
  return Buffer.concat(chunks);
}

function packMeta(project, plan, svg) {
  const missing = [];
  if (!plan) missing.push('plano');
  if (!svg) missing.push('svg');
  const pdfName = `${projectFileBase(project.nombre)}.pdf`;
  return {
    projectName: project.nombre,
    zipName: `${String(project.nombre || 'proyecto').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'proyecto'}.zip`,
    pdfName,
    plan: plan
      ? { id: plan.id, nombreOriginal: plan.nombre_original, version: plan.version, suggestedName: plan.nombre_original }
      : null,
    svg: svg
      ? { id: svg.id, nombreOriginal: svg.nombre_original, version: svg.version, suggestedName: svg.nombre_original }
      : null,
    missing,
    canDownload: missing.length === 0,
  };
}

router.get('/:id/skill-pack', skillOnly, async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;
    const plan = await latestCurrent('project_plans', project.id);
    const svg = await latestCurrent('project_svgs', project.id);
    res.json({ success: true, data: packMeta(project, plan, svg) });
  } catch (err) {
    console.error('[SKILL] meta:', err);
    res.status(500).json({ success: false, error: { code: 'SERVER_ERROR', message: 'Error interno' } });
  }
});

router.post('/:id/skill-pack', skillOnly, async (req, res) => {
  try {
    const project = await loadProject(req, res, req.params.id);
    if (!project) return;

    const kind = req.body?.kind === 'GERENCIA' ? 'GERENCIA' : 'CLIENTE';
    const plan = await latestCurrent('project_plans', project.id);
    const svg = await latestCurrent('project_svgs', project.id);
    if (!plan || !svg) {
      const faltan = [!plan ? 'plano' : null, !svg ? 'SVG' : null].filter(Boolean).join(' y ');
      return res.status(400).json({
        success: false,
        error: {
          code: 'SKILL_FILES_MISSING',
          message: `No se puede descargar: el proyecto no tiene ${faltan} subido.`,
        },
      });
    }
    if (!storage.isStorageConfigured()) {
      return res.status(503).json({
        success: false,
        error: { code: 'STORAGE_UNAVAILABLE', message: 'Almacenamiento no configurado' },
      });
    }

    const pdfName = safeDownloadName(req.body?.pdfName, `${projectFileBase(project.nombre)}.pdf`, '.pdf');
    const planName = safeDownloadName(req.body?.planName, plan.nombre_original);
    const svgName = safeDownloadName(req.body?.svgName, svg.nombre_original, '.svg');

    const used = new Set();
    const unique = (name) => {
      let next = name;
      let n = 2;
      while (used.has(next.toLowerCase())) {
        const ext = path.extname(name);
        const stem = ext ? name.slice(0, -ext.length) : name;
        next = `${stem}_${n}${ext}`;
        n += 1;
      }
      used.add(next.toLowerCase());
      return next;
    };

    const [pdfBuf, planBuf, svgBuf] = await Promise.all([
      pdfService.generateProjectPdf(project.id, kind, req.user.id),
      objectToBuffer(plan.s3_key),
      objectToBuffer(svg.s3_key),
    ]);

    const zip = buildZip([
      { name: unique(pdfName), data: pdfBuf },
      { name: unique(planName), data: planBuf },
      { name: unique(svgName), data: svgBuf },
    ]);

    logAuditEvent({
      projectId: project.id,
      eventType: 'SKILL_PACK_DOWNLOAD',
      actorId: req.user.id,
      newData: { kind, pdfName, planName, svgName },
      ip: getClientIp(req),
    });

    const zipName = `${String(project.nombre || 'proyecto').trim().replace(/[\\/:*?"<>|]+/g, '_') || 'proyecto'}.zip`;
    res.setHeader('Content-Type', 'application/zip');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${encodeURIComponent(zipName)}`);
    res.send(zip);
  } catch (err) {
    console.error('[SKILL] pack:', err);
    res.status(500).json({
      success: false,
      error: { code: 'SERVER_ERROR', message: err.message || 'Error al armar el comprimido' },
    });
  }
});

module.exports = router;
