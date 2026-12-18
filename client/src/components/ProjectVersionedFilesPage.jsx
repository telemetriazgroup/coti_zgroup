import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, getBlob, postFormDataWithProgress } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { canWriteProjects, hasAdminPanelAccess, isAdmin, isSuperuser } from '../lib/userRoles';
import { Modal } from './Modal';
import { ProjectWorkNav } from './ProjectWorkNav';
import { QuotationStatusFlow } from './QuotationStatusFlow';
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

export function ProjectVersionedFilesPage({
  apiPath,
  listKey,
  title,
  subtitle,
  loadingText,
  emptyText,
  accept,
  acceptHint,
  dropHint,
  selectLabel,
  notesPlaceholder,
  namePattern,
  rejectMessage,
  previewKind,
  deleteTitle,
  historyNote,
  changedEvent,
  manageMode = 'projectWrite',
}) {
  const { projectId } = useParams();
  const { user } = useAuth();
  const canWrite = canWriteProjects(user);
  const canManageFiles = manageMode === 'adminOnly' ? isAdmin(user) : canWrite;
  const canSeeHistory = hasAdminPanelAccess(user);
  const superuser = isSuperuser(user);
  const viewerMode = user?.role === 'VIEWER';

  const [project, setProject] = useState(null);
  const [files, setFiles] = useState([]);
  const [storageConfigured, setStorageConfigured] = useState(true);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [uploadPct, setUploadPct] = useState(null);
  const [notas, setNotas] = useState('');
  const [preview, setPreview] = useState(null);
  const [delFile, setDelFile] = useState(null);
  const [dragOver, setDragOver] = useState(false);

  const load = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setErr(null);
    try {
      const [proj, data] = await Promise.all([
        api.get(`/api/projects/${projectId}`),
        api.get(`/api/projects/${projectId}/${apiPath}`),
      ]);
      setProject(proj);
      setFiles(data[listKey] || []);
      if (typeof data.storageConfigured === 'boolean') setStorageConfigured(data.storageConfigured);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [projectId, apiPath, listKey]);

  useEffect(() => {
    load();
  }, [load]);

  const grouped = useMemo(() => {
    const m = new Map();
    for (const p of files) {
      const k = p.nombreOriginal || p.id;
      if (!m.has(k)) m.set(k, []);
      m.get(k).push(p);
    }
    for (const arr of m.values()) arr.sort((a, b) => b.version - a.version);
    return m;
  }, [files]);

  function closePreview() {
    setPreview((prev) => {
      if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
      return null;
    });
  }

  async function openPreview(file) {
    setErr(null);
    try {
      const blob = await getBlob(`/api/projects/${projectId}/${apiPath}/${file.id}/file`);
      const typed =
        previewKind === 'html'
          ? new Blob([blob], { type: 'text/html;charset=utf-8' })
          : new Blob([blob], { type: 'application/pdf' });
      const blobUrl = URL.createObjectURL(typed);
      setPreview((prev) => {
        if (prev?.blobUrl) URL.revokeObjectURL(prev.blobUrl);
        return { url: blobUrl, blobUrl, nombreOriginal: file.nombreOriginal, file };
      });
    } catch (e) {
      setErr(e.message);
    }
  }

  async function downloadFile(file) {
    setErr(null);
    try {
      const blob = await getBlob(`/api/projects/${projectId}/${apiPath}/${file.id}/file?download=1`);
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = file.nombreOriginal || 'archivo';
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function doUpload(fileList) {
    if (!canManageFiles || !fileList?.length) return;
    const incoming = Array.from(fileList);
    const accepted = incoming.filter((f) => namePattern.test(f.name || ''));
    if (accepted.length !== incoming.length) {
      setErr(rejectMessage);
      if (!accepted.length) return;
    } else {
      setErr(null);
    }
    setUploadPct(0);
    const fd = new FormData();
    for (const f of accepted) fd.append('files', f);
    if (notas.trim()) fd.append('notasRevision', notas.trim());
    try {
      await postFormDataWithProgress(`/api/projects/${projectId}/${apiPath}`, fd, (p) => setUploadPct(p));
      setNotas('');
      setUploadPct(null);
      await load();
      window.dispatchEvent(new CustomEvent(changedEvent));
    } catch (e) {
      setUploadPct(null);
      setErr(e.message);
    }
  }

  function onDrop(e) {
    e.preventDefault();
    setDragOver(false);
    if (!canManageFiles) return;
    const dropped = e.dataTransfer?.files;
    if (dropped?.length) doUpload(dropped);
  }

  async function removeFile(file) {
    if (!canManageFiles) return;
    setErr(null);
    try {
      await api.del(`/api/projects/${projectId}/${apiPath}/${file.id}`);
      setDelFile(null);
      await load();
      window.dispatchEvent(new CustomEvent(changedEvent));
    } catch (e) {
      setErr(e.message);
    }
  }

  if (loading && !project) {
    return (
      <section className="view-active">
        <p className="muted mono">{loadingText}</p>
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
          <h1 className="page-title">{project?.nombre || title}</h1>
          <p className="page-sub muted mono">
            {STATUS_LABEL[project?.status] || project?.status} · {subtitle}
          </p>
        </div>
      </div>

      <QuotationStatusFlow
        projectId={projectId}
        status={project?.status}
        canWrite={canWrite}
        viewerMode={viewerMode}
        onStatusChange={(data) => setProject(data)}
      />

      <ProjectWorkNav />

      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}

      {canManageFiles && !storageConfigured && (
        <div className="banner banner--warn mono" style={{ marginBottom: 12 }}>
          Almacenamiento no configurado (S3_ENDPOINT). Contacte al administrador para habilitar cargas.
        </div>
      )}

      {canManageFiles && storageConfigured && (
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
              {dropHint}
            </p>
            <p className="muted mono" style={{ fontSize: 11, marginBottom: 12 }}>
              {acceptHint}
            </p>
            <label className="btn btn-primary mono plans-file-btn">
              {selectLabel}
              <input
                type="file"
                multiple
                className="plans-file-input"
                accept={accept}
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
                placeholder={notesPlaceholder}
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
        {title}
      </h2>
      {files.length === 0 ? (
        <p className="muted mono">{emptyText}</p>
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
                {versions.map((file) => (
                  <li key={file.id} className={`plans-row ${file.isCurrent ? 'plans-row--current' : ''}`}>
                    <div className="plans-row__meta">
                      <span className="mono">v{file.version}</span>
                      {file.isCurrent && <span className="plans-pill plans-pill--current">actual</span>}
                      <span className="muted mono">{formatBytes(file.sizeBytes)}</span>
                      <span className="muted mono">{formatDate(file.uploadedAt)}</span>
                      {file.uploadedByEmail && (
                        <span className="muted mono" style={{ fontSize: 11 }}>
                          {file.uploadedByEmail}
                        </span>
                      )}
                    </div>
                    {file.notasRevision && (
                      <div className="plans-notas-row mono muted" style={{ fontSize: 11 }}>
                        Notas: {file.notasRevision}
                      </div>
                    )}
                    <div className="plans-row__actions">
                      <button type="button" className="btn-link mono" onClick={() => openPreview(file)}>
                        {previewKind === 'html' ? 'Ver / ejecutar' : 'Ver / previsualizar'}
                      </button>
                      <button type="button" className="btn-link mono" onClick={() => downloadFile(file)}>
                        Descargar
                      </button>
                      {canManageFiles && (!file.isCurrent || superuser) && (
                        <button
                          type="button"
                          className="btn-link btn-link--danger mono"
                          onClick={() => setDelFile(file)}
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
          {historyNote}
        </p>
      )}

      {preview && (
        <Modal
          title={preview.nombreOriginal}
          panelClassName="modal-panel--plan"
          onClose={closePreview}
        >
          <div className="plans-preview">
            {previewKind === 'html' ? (
              <iframe
                title={preview.nombreOriginal}
                src={preview.url}
                className="plans-preview__frame plans-preview__frame--html"
                sandbox="allow-scripts allow-forms allow-modals allow-popups"
              />
            ) : (
              <iframe title="PDF" src={preview.url} className="plans-preview__frame" />
            )}
            <p className="muted mono" style={{ fontSize: 11, marginTop: 8 }}>
              {previewKind === 'html'
                ? 'Vista del HTML ejecutado. La descarga conserva el archivo original.'
                : 'Vista del PDF de cotización para el cliente.'}
            </p>
          </div>
        </Modal>
      )}

      {delFile && (
        <Modal
          title={deleteTitle}
          onClose={() => setDelFile(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setDelFile(null)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                style={{ borderColor: 'var(--red)', color: 'var(--red)' }}
                onClick={() => removeFile(delFile)}
              >
                Eliminar
              </button>
            </>
          }
        >
          <p className="muted">
            Se borrará la versión v{delFile.version} de «{delFile.nombreOriginal}» del almacenamiento y del historial.
            {delFile.isCurrent && ' Si hay versiones anteriores, la más reciente pasará a ser la actual.'}
          </p>
        </Modal>
      )}
    </section>
  );
}
