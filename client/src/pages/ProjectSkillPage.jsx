import React, { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { api, getToken, resolveAppUrl } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { canWriteProjects } from '../lib/userRoles';
import { Modal } from '../components/Modal';
import { ProjectWorkNav } from '../components/ProjectWorkNav';
import { QuotationStatusFlow } from '../components/QuotationStatusFlow';
import { STATUS_LABEL } from '../lib/quotationStatus';

export function ProjectSkillPage() {
  const { projectId } = useParams();
  const { user, isAdmin } = useAuth();
  const allowed = isAdmin();
  const canWrite = canWriteProjects(user);
  const viewerMode = user?.role === 'VIEWER';

  const [project, setProject] = useState(null);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [open, setOpen] = useState(false);
  const [meta, setMeta] = useState(null);
  const [kind, setKind] = useState('CLIENTE');
  const [pdfName, setPdfName] = useState('');
  const [planName, setPlanName] = useState('');
  const [svgName, setSvgName] = useState('');
  const [busy, setBusy] = useState(false);
  const [modalErr, setModalErr] = useState(null);

  const load = useCallback(async () => {
    if (!projectId) return;
    setLoading(true);
    setErr(null);
    try {
      const proj = await api.get(`/api/projects/${projectId}`);
      setProject(proj);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => {
    load();
  }, [load]);

  async function openSkillModal() {
    setModalErr(null);
    setKind('CLIENTE');
    setBusy(true);
    try {
      const data = await api.get(`/api/projects/${projectId}/skill-pack`);
      setMeta(data);
      setPdfName(data.pdfName || '');
      setPlanName(data.plan?.suggestedName || '');
      setSvgName(data.svg?.suggestedName || '');
      setOpen(true);
    } catch (e) {
      setErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  async function downloadPack() {
    if (!meta?.canDownload) return;
    setBusy(true);
    setModalErr(null);
    try {
      const res = await fetch(resolveAppUrl(`/api/projects/${projectId}/skill-pack`), {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          ...(getToken() ? { Authorization: `Bearer ${getToken()}` } : {}),
        },
        body: JSON.stringify({ kind, pdfName, planName, svgName }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body?.error?.message || `HTTP ${res.status}`);
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = meta.zipName || `${project?.nombre || 'proyecto'}.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      setOpen(false);
    } catch (e) {
      setModalErr(e.message);
    } finally {
      setBusy(false);
    }
  }

  if (!allowed) {
    return (
      <section className="view-active">
        <div className="banner banner--err mono">La pestaña SKILL está disponible para admin y superadmin.</div>
        <Link to="/projects" className="btn btn-ghost">
          Volver a proyectos
        </Link>
      </section>
    );
  }

  if (loading && !project) {
    return (
      <section className="view-active">
        <p className="muted mono">Cargando SKILL…</p>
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

  const missingText = (meta?.missing || [])
    .map((k) => (k === 'plano' ? 'plano' : 'SVG'))
    .join(' y ');

  return (
    <section className="view-active budget-view">
      <div className="page-header page-header--row">
        <div>
          <p className="mono muted" style={{ marginBottom: 4, fontSize: 11 }}>
            <Link to="/projects" className="budget-back-link">
              ← Proyectos
            </Link>
          </p>
          <h1 className="page-title">{project?.nombre || 'SKILL'}</h1>
          <p className="page-sub muted mono">
            {STATUS_LABEL[project?.status] || project?.status} · SKILL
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

      <div className="panel" style={{ padding: 16 }}>
        <p className="muted mono" style={{ fontSize: 12, marginBottom: 12 }}>
          Arma un comprimido con el PDF del presupuesto, el último plano y el último SVG del proyecto.
        </p>
        <button type="button" className="btn btn-primary mono" disabled={busy} onClick={() => void openSkillModal()}>
          {busy && !open ? 'Consultando…' : 'SOLICITAR DATA PARA SKILL'}
        </button>
      </div>

      {open && (
        <Modal
          title="SOLICITAR DATA PARA SKILL"
          onClose={() => !busy && setOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" disabled={busy} onClick={() => setOpen(false)}>
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={busy || !meta?.canDownload}
                onClick={() => void downloadPack()}
              >
                {busy ? 'Preparando…' : 'Descargar'}
              </button>
            </>
          }
        >
          {modalErr && (
            <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
              {modalErr}
            </div>
          )}
          {!meta?.canDownload && (
            <div className="banner banner--warn mono" style={{ marginBottom: 12 }}>
              No se puede descargar: falta {missingText || 'plano o SVG'} en este proyecto. Suba el plano y el SVG
              antes de solicitar la data.
            </div>
          )}

          <fieldset style={{ border: 0, padding: 0, margin: '0 0 14px' }}>
            <legend className="fg-lbl">Versión del reporte de presupuesto</legend>
            <label className="chk mono" style={{ display: 'flex', gap: 8, marginTop: 8 }}>
              <input
                type="radio"
                name="skill-kind"
                value="CLIENTE"
                checked={kind === 'CLIENTE'}
                onChange={() => setKind('CLIENTE')}
              />
              Cliente
            </label>
            <label className="chk mono" style={{ display: 'flex', gap: 8, marginTop: 6 }}>
              <input
                type="radio"
                name="skill-kind"
                value="GERENCIA"
                checked={kind === 'GERENCIA'}
                onChange={() => setKind('GERENCIA')}
              />
              Gerencia
            </label>
          </fieldset>

          <label className="block" style={{ marginBottom: 10 }}>
            <span className="fg-lbl">PDF del presupuesto</span>
            <input className="form-input mono" value={pdfName} onChange={(e) => setPdfName(e.target.value)} />
          </label>

          <label className="block" style={{ marginBottom: 10 }}>
            <span className="fg-lbl">
              Plano
              {meta?.plan ? ` · v${meta.plan.version} · ${meta.plan.nombreOriginal}` : ' · no hay plano subido'}
            </span>
            <input
              className="form-input mono"
              value={planName}
              disabled={!meta?.plan}
              onChange={(e) => setPlanName(e.target.value)}
            />
          </label>

          <label className="block" style={{ marginBottom: 4 }}>
            <span className="fg-lbl">
              SVG
              {meta?.svg ? ` · v${meta.svg.version} · ${meta.svg.nombreOriginal}` : ' · no hay SVG subido'}
            </span>
            <input
              className="form-input mono"
              value={svgName}
              disabled={!meta?.svg}
              onChange={(e) => setSvgName(e.target.value)}
            />
          </label>
          <p className="muted mono" style={{ fontSize: 11, marginTop: 10 }}>
            El comprimido se llamará {meta?.zipName || `${project?.nombre || 'proyecto'}.zip`}.
          </p>
        </Modal>
      )}
    </section>
  );
}
