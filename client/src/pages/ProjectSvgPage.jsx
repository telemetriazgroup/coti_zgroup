import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, getBlob, postFormDataWithProgress } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import {
  canManagePlanFiles,
  canSeePlanHistory,
  canWriteProjects,
  isPlanManager,
  isSuperuser,
} from '../lib/userRoles';
import { Modal } from '../components/Modal';
import { ProjectWorkNav } from '../components/ProjectWorkNav';
import { QuotationStatusFlow } from '../components/QuotationStatusFlow';
import { STATUS_LABEL } from '../lib/quotationStatus';

function formatBytes(n) {
  if (n == null) return '—';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  return `${(n / (1024 * 1024)).toFixed(2)} MB`;
}

function formatDate(iso) {
  if (!iso) return '—';
  try {
    return new Date(iso).toLocaleString('es-PE', { dateStyle: 'short', timeStyle: 'short' });
  } catch {
    return iso;
  }
}

function onlySvg(fileList) {
  return Array.from(fileList || []).filter((f) => /\.svg$/i.test(f.name || ''));
}

export function ProjectSvgPage() {
  const { projectId } = useParams();
  const { user } = useAuth();
  const canWrite = canManagePlanFiles(user);
  const canChangeStatus = canWriteProjects(user);
  const canSeeHistory = canSeePlanHistory(user);
  const canDeleteCurrent = isSuperuser(user) || isPlanManager(user);
  const viewerMode = user?.role === 'VIEWER';

  const [project, setProject] = useState(null);
  const [svgs, setSvgs] = useState([]);
  const [storageConfigured, setStorageConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [uploadPct, setUploadPct] = useState(null);
  const [notas, setNotas] = useState('');
  const [preview, setPreview] = useState(null);
  const [delSvg, setDelSvg] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setErr(null);
    try {
      const [proj, data] = await Promise.all([
        api.get(`/api/projects/${projectId}`),
        api.get(`/api/projects/${projectId}/svgs`),
      ]);
      setProject(proj);
      setSvgs(data.svgs || []);
      if (typeof data.storageConfigured === 'boolean') setStorageConfigured(data.storageConfigured);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  const grouped = useMemo(() => {
    const m = new Map();
    for (const p of svgs) {
      const k = p.nombreOriginal || p.id;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(p);
    }
    for (const arr of m.values()) {
      arr.sort((a, b) => b.version - a.version);
    }
    return m;
  }, [svgs]);

  function closePreview() {
    setPreview((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return null;
    });
  }

  async function openPreview(svg) {
    setErr(null);
    try {
      const blob = await getBlob(`/api/projects/${projectId}/svgs/${svg.id}/file`);
      const blobUrl = URL.createObjectURL(blob);
      setPreview((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return {
          url: blobUrl,
          blobUrl,
          nombreOriginal: svg.nombreOriginal,
          svg,
        };
      });
    } catch (e) {
      setErr(e.message);
    }
  }

  async function doUpload(fileList) {
    if (!canWrite || !fileList?.length) return;
    const files = onlySvg(fileList);
    if (files.length !== fileList.length) {
      setErr('Solo se permiten archivos SVG');
      if (!files.length) return;
    } else {
      setErr(null);
    }
    setUploadPct(0);
    const fd = new FormData();
    for (const f of files) {
      fd.append('files', f);
    }
    if (notas.trim()) fd.append('notasRevision', notas.trim());
    try {
      await postFormDataWithProgress(`/api/projects/${projectId}/svgs`, fd, (p) => setUploadPct(p));
      setNotas('');
      setUploadPct(null);
      await load();
      window.dispatchEvent(new CustomEvent('zgroup:svgs-changed'));
    } catch (e) {
      setUploadPct(null);
      setErr(e.message);
    }
  }

  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    if (!canWrite) return;
    const files = e.dataTransfer?.files;
    if (files?.length) doUpload(files);
  }

  async function removeSvg(svg) {
    if (!canWrite) return;
    setErr(null);
    try {
      await api.del(`/api/projects/${projectId}/svgs/${svg.id}`);
      setDelSvg(null);
      await load();
      window.dispatchEvent(new CustomEvent('zgroup:svgs-changed'));
    } catch (e) {
      setErr(e.message);
    }
  }

  if (loading && !project) {
    return (
      <section className="view-active">
        <p className="muted mono">Cargando diseños SVG…</p>
      </section>
    );
  }

  if (err && !project) {
    return (
      <section className="view-active">
        <div className="banner banner--err mono">{err}</div>
        <Link to="/projects" className="btn btn-ghost">
          Volver a proyectos
        </Link>
      </section>
    );
  }

  return (
    <section className="view-active budget-view">
      <div className="page-header page-header--row">
        <div>
          <p className="mono muted" style={{ marginBottom: 4, fontSize: 11 }}>
            <Link to="/projects" className="budget-back-link">
              ← Proyectos
            </Link>
          </p>
          <h1 className="page-title">{project?.nombre || 'SVG'}</h1>
          <p className="page-sub muted mono">
            {STATUS_LABEL[project?.status] || project?.status} · Diseños 3D SVG
          </p>
        </div>
      </div>

      {user?.role !== 'PLANOS' && (
      <QuotationStatusFlow
        projectId={projectId}
        status={project?.status}
        canWrite={canChangeStatus}
        viewerMode={viewerMode}
        onStatusChange={(data) => setProject(data)}
      />
      )}

      <ProjectWorkNav />

      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}

      {canWrite && !storageConfigured && (
        <div className="banner banner--warn mono" style={{ marginBottom: 12 }}>
          Almacenamiento de diseños no configurado (S3_ENDPOINT). Contacte al administrador para habilitar cargas.
        </div>
      )}

      {canWrite && storageConfigured && (
        <div
          className={`plans-dropzone ${dragOver ? 'plans-dropzone--active' : ''}`}
          onDragOver={(e) => {
            e.preventDefault();
            setDragOver(true);
          }}
          onDragLeave={() => setDragOver(false)}
          onDrop={onDrop}
        >
          <div className="plans-dropzone__inner">
            <p className="mono" style={{ marginBottom: 8 }}>
              Arrastra diseños SVG aquí o elige desde tu equipo
            </p>
            <p className="muted mono" style={{ fontSize: 11, marginBottom: 12 }}>
              Solo SVG · máx. 25 MB por archivo. Cada carga nueva queda como versión actual y la anterior pasa al historial.
            </p>
            <label className="btn btn-primary mono plans-file-btn">
              Seleccionar SVG
              <input
                type="file"
                multiple
                className="plans-file-input"
                accept=".svg,image/svg+xml"
                onChange={(e) => {
                  const f = e.target.files;
                  if (f?.length) doUpload(f);
                  e.target.value = '';
                }}
              />
            </label>
            <label className="plans-notas">
              <span className="fg-lbl">Notas de revisión (opcional)</span>
              <input
                className="form-input mono"
                placeholder="Ej. Diseño 3D revisión 12/03"
                value={notas}
                onChange={(e) => setNotas(e.target.value)}
              />
            </label>
            {uploadPct != null && (
              <div className="plans-progress mono">
                <div className="plans-progress__bar">
                  <div className="plans-progress__fill" style={{ width: `${Math.round(uploadPct * 100)}%` }} />
                </div>
                <span>{Math.round(uploadPct * 100)}%</span>
              </div>
            )}
          </div>
        </div>
      )}

      <h2 className="budget-panel-title" style={{ marginTop: 20 }}>
        Diseños SVG
      </h2>
      {svgs.length === 0 ? (
        <p className="muted mono">No hay diseños SVG cargados.</p>
      ) : (
        <div className="plans-list">
          {Array.from(grouped.entries()).map(([nombre, versions]) => (
            <div key={nombre} className="plans-group">
              <div className="plans-group__title mono">
                {nombre}
                {canSeeHistory && versions.length > 1 && (
                  <span className="muted" style={{ fontWeight: 400, marginLeft: 8 }}>
                    ({versions.length} versiones)
                  </span>
                )}
              </div>
              <ul className="plans-group__ul">
                {versions.map((sv) => (
                  <li key={sv.id} className={`plans-row ${sv.isCurrent ? 'plans-row--current' : ''}`}>
                    <div className="plans-row__meta">
                      <span className="mono">v{sv.version}</span>
                      {sv.isCurrent && <span className="plans-pill plans-pill--current">actual</span>}
                      <span className="muted mono">{formatBytes(sv.sizeBytes)}</span>
                      <span className="muted mono">{formatDate(sv.uploadedAt)}</span>
                      {sv.uploadedByEmail && (
                        <span className="muted mono" style={{ fontSize: 11 }}>
                          {sv.uploadedByEmail}
                        </span>
                      )}
                    </div>
                    {sv.notasRevision && (
                      <div className="plans-notas-row mono muted" style={{ fontSize: 11 }}>
                        Notas: {sv.notasRevision}
                      </div>
                    )}
                    <div className="plans-row__actions">
                      <button type="button" className="btn-link mono" onClick={() => openPreview(sv)}>
                        Ver / previsualizar
                      </button>
                      {canWrite && (!sv.isCurrent || canDeleteCurrent) && (
                        <button
                          type="button"
                          className="btn-link btn-link--danger mono"
                          onClick={() => setDelSvg(sv)}
                        >
                          Eliminar
                        </button>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}

      {!canSeeHistory && (
        <p className="muted mono" style={{ marginTop: 16, fontSize: 12 }}>
          Solo ves la versión actual del diseño. El historial de versiones está disponible para admin y semiadmin.
        </p>
      )}

      {preview && (
        <Modal
          title={preview.nombreOriginal || preview.svg?.nombreOriginal}
          panelClassName="modal-panel--plan"
          onClose={closePreview}
        >
          <div className="plans-preview">
            <img src={preview.url} alt={preview.nombreOriginal || 'Diseño SVG'} className="plans-preview__img" />
            <p className="muted mono" style={{ fontSize: 11, marginTop: 8 }}>
              Vista del diseño SVG. La descarga pasa por el servidor con la sesión autenticada.
            </p>
          </div>
        </Modal>
      )}

      {delSvg && (
        <Modal
          title="Eliminar diseño SVG"
          onClose={() => setDelSvg(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setDelSvg(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ borderColor: 'var(--red)', color: 'var(--red)' }}
                onClick={() => removeSvg(delSvg)}
              >
                Eliminar
              </button>
            </>
          }
        >
          <p className="muted">
            Se borrará la versión v{delSvg.version} de «{delSvg.nombreOriginal}» del almacenamiento y del historial.
            {delSvg.isCurrent && ' Si hay versiones anteriores, la más reciente pasará a ser la actual.'}
          </p>
        </Modal>
      )}
    </section>
  );
}
