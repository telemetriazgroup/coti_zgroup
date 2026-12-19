import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { api, postFormData } from '../lib/api';

export function SuperuserPage() {
  const [auditRows, setAuditRows] = useState([]);
  const [auditLoading, setAuditLoading] = useState(true);
  const [lockouts, setLockouts] = useState([]);
  const [lockoutsLoading, setLockoutsLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [importPreview, setImportPreview] = useState(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importMode, setImportMode] = useState('merge');
  const [odooHealth, setOdooHealth] = useState(null);
  const [odooSettings, setOdooSettings] = useState(null);
  const [odooForm, setOdooForm] = useState({
    url: '',
    db: '',
    user: '',
    apiKey: '',
    syncEnabled: true,
  });
  const [odooSaveBusy, setOdooSaveBusy] = useState(false);
  const [odooTestBusy, setOdooTestBusy] = useState(false);
  const [odooBusy, setOdooBusy] = useState(false);
  const [odooProjectBusy, setOdooProjectBusy] = useState(false);
  const [odooLink, setOdooLink] = useState(null);
  const fileRef = useRef(null);
  const [unlockEmail, setUnlockEmail] = useState('');
  const [demoPc, setDemoPc] = useState(null);
  const [demoPcBusy, setDemoPcBusy] = useState(false);
  const [kitRegLogs, setKitRegLogs] = useState([]);
  const [kitRegLoading, setKitRegLoading] = useState(true);
  const [kitRegBusyId, setKitRegBusyId] = useState(null);
  const [kitRegDetail, setKitRegDetail] = useState(null);

  const loadDemoPc = useCallback(async () => {
    try {
      const data = await api.get('/api/superuser/demo-pc');
      setDemoPc(data);
    } catch (e) {
      setDemoPc({ error: e.message });
    }
  }, []);

  const loadKitRegLogs = useCallback(async () => {
    setKitRegLoading(true);
    try {
      const data = await api.get('/api/superuser/kit-regularize-log?limit=100');
      setKitRegLogs(Array.isArray(data) ? data : []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setKitRegLoading(false);
    }
  }, []);

  const loadAudit = useCallback(async () => {
    setAuditLoading(true);
    setErr(null);
    try {
      const data = await api.get('/api/superuser/audit?limit=200');
      setAuditRows(Array.isArray(data) ? data : []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setAuditLoading(false);
    }
  }, []);

  const loadLockouts = useCallback(async () => {
    setLockoutsLoading(true);
    try {
      const data = await api.get('/api/superuser/login-lockouts?all=true');
      setLockouts(Array.isArray(data) ? data : []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLockoutsLoading(false);
    }
  }, []);

  const loadOdooSettings = useCallback(async () => {
    try {
      const data = await api.get('/api/odoo/sync/settings');
      setOdooSettings(data);
      setOdooForm({
        url: data.url || '',
        db: data.db || '',
        user: data.user || '',
        apiKey: '',
        syncEnabled: data.configSource === 'none' ? true : Boolean(data.syncEnabled),
      });
    } catch (e) {
      setOdooSettings({ error: e.message });
    }
  }, []);

  const loadOdooHealth = useCallback(async () => {
    try {
      const data = await api.get('/api/odoo/sync/health');
      setOdooHealth(data);
    } catch (e) {
      setOdooHealth({ error: e.message });
    }
    try {
      const link = await api.get('/api/odoo/sync/clients-link');
      setOdooLink(link);
    } catch {
      setOdooLink(null);
    }
  }, []);

  useEffect(() => {
    loadAudit();
    loadLockouts();
    loadOdooHealth();
    loadOdooSettings();
    loadDemoPc();
    loadKitRegLogs();
  }, [loadAudit, loadLockouts, loadOdooHealth, loadOdooSettings, loadDemoPc, loadKitRegLogs]);

  async function revertKitReg(row) {
    if (!row?.id) return;
    if (
      !window.confirm(
        `¿Revertir la regularización de ${row.itemCodigo || row.catalogItemId}? Se restaurará el BOM LEGACY original.`
      )
    ) {
      return;
    }
    setErr(null);
    setMsg(null);
    setKitRegBusyId(row.id);
    try {
      const data = await api.post(`/api/superuser/kit-regularize-log/${row.id}/revert`);
      setMsg(data.message || 'Migración revertida.');
      setKitRegDetail(null);
      await loadKitRegLogs();
    } catch (e) {
      setErr(e.message);
    } finally {
      setKitRegBusyId(null);
    }
  }

  async function activateDemoPc() {
    setErr(null);
    setMsg(null);
    setDemoPcBusy(true);
    try {
      const data = await api.post('/api/superuser/demo-pc/activate');
      setDemoPc(data);
      setMsg(data.message || 'Modo demo PC activado.');
    } catch (e) {
      setErr(e.message);
    } finally {
      setDemoPcBusy(false);
    }
  }

  async function deactivateDemoPc() {
    setErr(null);
    setMsg(null);
    setDemoPcBusy(true);
    try {
      const data = await api.post('/api/superuser/demo-pc/deactivate');
      setDemoPc(data);
      setMsg(data.message || 'Modo demo PC desactivado.');
    } catch (e) {
      setErr(e.message);
    } finally {
      setDemoPcBusy(false);
    }
  }

  async function triggerOdooProject() {
    setErr(null);
    setMsg(null);
    setOdooProjectBusy(true);
    try {
      const data = await api.post('/api/odoo/sync/project-clients');
      setMsg(
        `CRM actualizado: ${data.upserted} empresas, ${data.deactivated} archivadas, ${data.link?.linked || 0} RUC vinculados, ${data.link?.ambiguousN || 0} ambiguos.`
      );
      await loadOdooHealth();
    } catch (e) {
      setErr(e.message);
    } finally {
      setOdooProjectBusy(false);
    }
  }

  function patchOdooForm(field, value) {
    setOdooForm((f) => ({ ...f, [field]: value }));
  }

  async function saveOdooLink(e) {
    e.preventDefault();
    setErr(null);
    setMsg(null);
    setOdooSaveBusy(true);
    try {
      const data = await api.put('/api/odoo/sync/settings', {
        url: odooForm.url.trim(),
        db: odooForm.db.trim(),
        user: odooForm.user.trim(),
        apiKey: odooForm.apiKey,
        syncEnabled: odooForm.syncEnabled,
      });
      setOdooForm((f) => ({ ...f, apiKey: '' }));
      setMsg(
        data.syncEnabled && data.configured
          ? 'Vínculo guardado. Los contactos se copian a la base local y se vuelven a pedir cada 5 minutos.'
          : 'Vínculo guardado. La sincronización automática quedó apagada; la copia que ya está en la base se conserva.'
      );
      await loadOdooSettings();
      await loadOdooHealth();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setOdooSaveBusy(false);
    }
  }

  async function testOdooLink() {
    setErr(null);
    setMsg(null);
    setOdooTestBusy(true);
    try {
      const data = await api.post('/api/odoo/sync/settings/test', {
        url: odooForm.url.trim(),
        db: odooForm.db.trim(),
        user: odooForm.user.trim(),
        apiKey: odooForm.apiKey,
      });
      setMsg(
        `Conexión correcta${data.serverVersion ? ` · Odoo ${data.serverVersion}` : ''}${
          data.uid ? ` · uid ${data.uid}` : ''
        }. Guarde el vínculo para empezar a copiar contactos.`
      );
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setOdooTestBusy(false);
    }
  }

  async function triggerOdooPull() {
    setErr(null);
    setMsg(null);
    setOdooBusy(true);
    try {
      await api.post('/api/odoo/sync/partners', { force: true });
      setMsg('Sincronización de contactos Odoo encolada. El estado se actualiza abajo.');
      await new Promise((r) => setTimeout(r, 2000));
      await loadOdooHealth();
    } catch (e) {
      setErr(e.message);
    } finally {
      setOdooBusy(false);
    }
  }

  async function resetLockout(row) {
    setErr(null);
    try {
      const data = await api.post('/api/superuser/login-lockouts/reset', {
        email: row.email,
        userId: row.userId || undefined,
      });
      setMsg(data?.message || `Cuenta desbloqueada: ${row.userEmail || row.email}`);
      loadLockouts();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function resetLockoutByEmail(e) {
    e.preventDefault();
    const email = unlockEmail.trim();
    if (!email) return;
    setErr(null);
    try {
      const data = await api.post('/api/superuser/login-lockouts/reset', { email });
      setMsg(data?.message || `Login reiniciado: ${email}`);
      setUnlockEmail('');
      loadLockouts();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function exportAll() {
    setErr(null);
    setMsg(null);
    try {
      const data = await api.get('/api/superuser/export');
      const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `zgroup-export-${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(a.href);
      setMsg('Exportación descargada.');
    } catch (e) {
      setErr(e.message);
    }
  }

  async function previewImport(file) {
    if (!file) return;
    setErr(null);
    setImportPreview(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      const data = await postFormData('/api/superuser/import/preview', fd);
      setImportPreview(data);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function applyImport() {
    const file = fileRef.current?.files?.[0];
    if (!file) {
      setErr('Seleccione un archivo JSON');
      return;
    }
    if (
      importMode === 'replace' &&
      !window.confirm(
        'Modo REEMPLAZO: borra proyectos, catálogo, telemetría, clientes, usuarios y las acciones del SUPERUSER (auditoría y actividad). Se conserva solo el acceso del SUPERUSER conectado (email y contraseña). Luego se carga el backup. ¿Continuar?'
      )
    ) {
      return;
    }
    setImportBusy(true);
    setErr(null);
    try {
      const fd = new FormData();
      fd.append('file', file);
      fd.append('mode', importMode);
      const data = await postFormData('/api/superuser/import/apply', fd);
      setMsg(`Importación OK (${data.mode}): ${JSON.stringify(data.stats)}`);
      setImportPreview(null);
      if (fileRef.current) fileRef.current.value = '';
      loadAudit();
    } catch (e) {
      setErr(e.message);
    } finally {
      setImportBusy(false);
    }
  }

  return (
    <section className="view-active">
      <div className="page-header">
        <h1 className="page-title">Superusuario — Sistema</h1>
        <p className="page-sub muted">
          Exportación/importación masiva de todos los módulos y auditoría global del sistema.{' '}
          <Link to="/superusuario/virtualizar">Virtualizar un usuario</Link> para ver su interfaz y dar soporte.
        </p>
      </div>

      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}
      {msg && (
        <div className="banner banner--ok mono" style={{ marginBottom: 12 }}>
          {msg}
        </div>
      )}

      <div className="panel" style={{ marginBottom: 16 }}>
        <h2 className="panel-title">Modo demo — PC Alienware</h2>
        <p className="muted mono" style={{ fontSize: 12, marginBottom: 12 }}>
          Catálogo de referencia (no se carga al arrancar). Actívelo para simular productos finales anidados,
          defaults, precio NAT/INTL y grupos de opción. Productos clave: DPF-0001 (módulo GPU), DPF-0002 (Aurora
          configurador), DPF-0003 (LEGACY), DPF-0004 (export intl).
        </p>
        {demoPc?.error ? (
          <p className="muted">{demoPc.error}</p>
        ) : demoPc ? (
          <div className="kpi-grid dash-analytics__kpis" style={{ marginBottom: 12 }}>
            <div className="kpi-card">
              <div className="kpi-label mono">Estado</div>
              <div className="kpi-value" style={{ fontSize: 16 }}>
                {demoPc.active ? 'Activo' : demoPc.installed ? 'Instalado (off)' : 'No instalado'}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label mono">Categorías</div>
              <div className="kpi-value" style={{ fontSize: 16 }}>
                {demoPc.categoriesActive || 0}/{demoPc.categories || 0}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label mono">Ítems activos</div>
              <div className="kpi-value" style={{ fontSize: 16 }}>{demoPc.itemsActive || 0}</div>
            </div>
          </div>
        ) : (
          <p className="muted mono" style={{ fontSize: 12 }}>Cargando estado…</p>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button
            type="button"
            className="btn btn-primary"
            disabled={demoPcBusy}
            onClick={activateDemoPc}
          >
            {demoPcBusy ? 'Aplicando…' : demoPc?.active ? 'Reactivar / actualizar demo' : 'Activar modo demo'}
          </button>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={demoPcBusy || !demoPc?.installed}
            onClick={deactivateDemoPc}
          >
            Desactivar demo
          </button>
          <button type="button" className="btn btn-ghost" disabled={demoPcBusy} onClick={loadDemoPc}>
            Actualizar estado
          </button>
        </div>
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <h2 className="panel-title">Regularizaciones LEGACY → BUILDER</h2>
        <p className="muted mono" style={{ fontSize: 12, marginBottom: 12 }}>
          Historial de migraciones de productos finales (antes / después / excluidos). Puede revertir un registro
          APPLIED para restaurar el BOM LEGACY original.
        </p>
        <div style={{ display: 'flex', gap: 8, marginBottom: 10 }}>
          <button type="button" className="btn btn-ghost" disabled={kitRegLoading} onClick={loadKitRegLogs}>
            {kitRegLoading ? 'Cargando…' : 'Actualizar'}
          </button>
        </div>
        {kitRegLoading && kitRegLogs.length === 0 ? (
          <p className="muted mono" style={{ fontSize: 12 }}>
            Cargando…
          </p>
        ) : kitRegLogs.length === 0 ? (
          <p className="muted mono" style={{ fontSize: 12 }}>
            Sin migraciones registradas.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table">
              <thead>
                <tr>
                  <th>Fecha</th>
                  <th>Código</th>
                  <th>Descripción</th>
                  <th>Antes</th>
                  <th>Después</th>
                  <th>Excl.</th>
                  <th>Estado</th>
                  <th>Actor</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {kitRegLogs.map((row) => {
                  const beforeN = row.beforeSnapshot?.dependencies?.length ?? '—';
                  const afterN = row.afterSnapshot?.dependencies?.length ?? '—';
                  const exclN = Array.isArray(row.excludedDeps) ? row.excludedDeps.length : 0;
                  return (
                    <tr key={row.id}>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {row.migratedAt ? new Date(row.migratedAt).toLocaleString() : '—'}
                      </td>
                      <td className="mono">{row.itemCodigo || '—'}</td>
                      <td>{row.itemDescripcion || '—'}</td>
                      <td className="mono">{beforeN}</td>
                      <td className="mono">{afterN}</td>
                      <td className="mono">{exclN}</td>
                      <td className="mono">{row.status}</td>
                      <td className="mono" style={{ fontSize: 11 }}>
                        {row.migratedByEmail || '—'}
                      </td>
                      <td>
                        <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
                          <button
                            type="button"
                            className="btn btn-ghost mono"
                            style={{ fontSize: 11 }}
                            onClick={() => setKitRegDetail(row)}
                          >
                            Ver
                          </button>
                          {row.status === 'APPLIED' && (
                            <button
                              type="button"
                              className="btn btn-ghost mono"
                              style={{ fontSize: 11, color: 'var(--amber)' }}
                              disabled={kitRegBusyId === row.id}
                              onClick={() => revertKitReg(row)}
                            >
                              {kitRegBusyId === row.id ? 'Revirtiendo…' : 'Revertir'}
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
        {kitRegDetail && (
          <div style={{ marginTop: 12 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, marginBottom: 8 }}>
              <h3 className="mono" style={{ fontSize: 13, margin: 0 }}>
                Detalle {kitRegDetail.itemCodigo}
              </h3>
              <button type="button" className="btn btn-ghost mono" style={{ fontSize: 11 }} onClick={() => setKitRegDetail(null)}>
                Cerrar
              </button>
            </div>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
              <div>
                <div className="fg-lbl" style={{ marginBottom: 4 }}>
                  Antes
                </div>
                <pre className="mono audit-json" style={{ fontSize: 11, maxHeight: 220, overflow: 'auto' }}>
                  {JSON.stringify(kitRegDetail.beforeSnapshot, null, 2)}
                </pre>
              </div>
              <div>
                <div className="fg-lbl" style={{ marginBottom: 4 }}>
                  Después
                </div>
                <pre className="mono audit-json" style={{ fontSize: 11, maxHeight: 220, overflow: 'auto' }}>
                  {JSON.stringify(
                    {
                      after: kitRegDetail.afterSnapshot,
                      excluded: kitRegDetail.excludedDeps,
                    },
                    null,
                    2
                  )}
                </pre>
              </div>
            </div>
          </div>
        )}
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <h2 className="panel-title">Contactos Odoo</h2>
        <p className="muted mono" style={{ fontSize: 12, marginBottom: 12 }}>
          Los clientes de la pantalla Clientes se leen de PostgreSQL. Este vínculo baja res.partner, lo deja en la
          base y lo vuelve a pedir cada 5 minutos. La clave API no se muestra de nuevo.
        </p>
        <form className="stack-form" style={{ maxWidth: 560, marginBottom: 16 }} onSubmit={saveOdooLink}>
          <label>
            <span className="fg-lbl">URL de Odoo</span>
            <input
              className="form-input"
              value={odooForm.url}
              onChange={(e) => patchOdooForm('url', e.target.value)}
              placeholder="https://zgroup.odoo.com"
              autoComplete="off"
            />
          </label>
          <label>
            <span className="fg-lbl">Base de datos</span>
            <input
              className="form-input"
              value={odooForm.db}
              onChange={(e) => patchOdooForm('db', e.target.value)}
              placeholder="zgroup"
              autoComplete="off"
            />
          </label>
          <label>
            <span className="fg-lbl">Usuario técnico</span>
            <input
              className="form-input"
              value={odooForm.user}
              onChange={(e) => patchOdooForm('user', e.target.value)}
              placeholder="integracion.ztrack"
              autoComplete="off"
            />
          </label>
          <label>
            <span className="fg-lbl">Clave API</span>
            <input
              className="form-input"
              type="password"
              value={odooForm.apiKey}
              onChange={(e) => patchOdooForm('apiKey', e.target.value)}
              placeholder={
                odooSettings?.apiKeySet
                  ? `Guardada (${odooSettings.apiKeyHint || '••••'}). Déjela vacía para conservarla.`
                  : 'Pegue la clave API de Odoo'
              }
              autoComplete="new-password"
            />
          </label>
          <label style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <input
              type="checkbox"
              checked={odooForm.syncEnabled}
              onChange={(e) => patchOdooForm('syncEnabled', e.target.checked)}
            />
            <span className="fg-lbl" style={{ margin: 0 }}>
              Sincronizar contactos cada 5 minutos
            </span>
          </label>
          {odooSettings?.configSource && odooSettings.configSource !== 'none' && (
            <p className="muted mono" style={{ fontSize: 11, margin: 0 }}>
              Origen actual: {odooSettings.configSource === 'database' ? 'esta pantalla' : 'variables de entorno del servidor'}
              {odooSettings.configured ? '' : ' · aún incompleto'}
            </p>
          )}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="submit" className="btn btn-primary" disabled={odooSaveBusy || odooTestBusy}>
              {odooSaveBusy ? 'Guardando…' : 'Guardar vínculo'}
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={odooSaveBusy || odooTestBusy}
              onClick={testOdooLink}
            >
              {odooTestBusy ? 'Probando…' : 'Probar conexión'}
            </button>
          </div>
        </form>
        {odooHealth?.error ? (
          <p className="muted">{odooHealth.error}</p>
        ) : odooHealth ? (
          <div className="kpi-grid dash-analytics__kpis" style={{ marginBottom: 12 }}>
            <div className="kpi-card">
              <div className="kpi-label mono">Configurado</div>
              <div className="kpi-value" style={{ fontSize: 16 }}>{odooHealth.configured ? 'Sí' : 'No'}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label mono">Cron {odooHealth.intervalMinutes || 5} min</div>
              <div className="kpi-value" style={{ fontSize: 16 }}>{odooHealth.syncEnabled ? 'ON' : 'OFF'}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label mono">Caché contactos</div>
              <div className="kpi-value">{odooHealth.counts?.total ?? '—'}</div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label mono">CRM Odoo / local</div>
              <div className="kpi-value" style={{ fontSize: 16 }}>
                {odooHealth.crm
                  ? `${odooHealth.crm.odoo + odooHealth.crm.linked} / ${odooHealth.crm.local}`
                  : '—'}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label mono">Última OK</div>
              <div className="kpi-value" style={{ fontSize: 14 }}>
                {odooHealth.state?.lastOkAt
                  ? new Date(odooHealth.state.lastOkAt).toLocaleString('es-PE')
                  : 'nunca'}
              </div>
            </div>
            <div className="kpi-card">
              <div className="kpi-label mono">Outbox</div>
              <div className="kpi-value" style={{ fontSize: 16 }}>
                {odooHealth.outbox
                  ? `${odooHealth.outbox.pending || 0} pend. / ${odooHealth.outbox.failed || 0} fail / ${odooHealth.outbox.conflict || 0} conf.`
                  : '—'}
              </div>
            </div>
          </div>
        ) : (
          <p className="muted">Cargando estado…</p>
        )}
        {odooHealth?.stale && (
          <p className="muted" style={{ marginBottom: 8 }}>
            Última sync con más de 15 min. Si el cron está OFF, pulse actualizar.
          </p>
        )}
        {odooHealth?.state?.lastError && (
          <p className="banner banner--err mono" style={{ marginBottom: 8 }}>
            {odooHealth.state.lastError}
          </p>
        )}
        <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" disabled={odooBusy} onClick={triggerOdooPull}>
            {odooBusy ? 'Encolando…' : 'Actualizar contactos'}
          </button>
          <button type="button" className="btn btn-ghost" disabled={odooProjectBusy} onClick={triggerOdooProject}>
            {odooProjectBusy ? 'Proyectando…' : 'Proyectar a CRM'}
          </button>
          <button type="button" className="btn btn-ghost" onClick={loadOdooHealth}>
            Refrescar estado
          </button>
        </div>
        {odooLink && (odooLink.ambiguousN > 0 || odooLink.unmatched > 0) && (
          <p className="muted mono" style={{ fontSize: 11, marginTop: 10 }}>
            RUC 1:1 pendientes: {odooLink.linked} vinculables, {odooLink.unmatched} sin match, {odooLink.ambiguousN}{' '}
            ambiguos (no se fusionan).
          </p>
        )}
      </div>

      <div className="panel" style={{ marginBottom: 16 }}>
        <h2 className="panel-title">Datos del sistema</h2>
          <p className="muted mono" style={{ fontSize: 12, marginBottom: 12 }}>
            Exporta usuarios, empleados, clientes, catálogo, telemetría, proyectos, conjuntos KIT, líneas,
            compartidos y auditoría en un JSON único. En <strong>Reemplazar</strong> se borra todo el contenido
            operativo (incluidas las acciones del SUPERUSER) y se conserva solo su acceso (email y contraseña);
            después se carga el archivo.
          </p>
        <div className="page-header-actions" style={{ flexWrap: 'wrap', gap: 8 }}>
          <button type="button" className="btn btn-primary" onClick={exportAll}>
            Exportar todo (JSON)
          </button>
          <a href="#/superusuario/datos" className="btn btn-ghost mono">
            Explorador de datos BD →
          </a>
        </div>

        <hr style={{ borderColor: 'var(--border-dim)', margin: '16px 0' }} />

        <h3 className="mono" style={{ fontSize: 13, marginBottom: 8 }}>
          Importación masiva
        </h3>
        <div className="stack-form" style={{ maxWidth: 480 }}>
          <label>
            <span className="fg-lbl">Archivo JSON</span>
            <input
              ref={fileRef}
              type="file"
              accept="application/json,.json"
              className="form-input"
              onChange={(e) => previewImport(e.target.files?.[0])}
            />
          </label>
          <label>
            <span className="fg-lbl">Modo</span>
            <select className="form-input" value={importMode} onChange={(e) => setImportMode(e.target.value)}>
              <option value="merge">Fusionar (upsert por ID)</option>
              <option value="replace">
                Reemplazar: borrar todo salvo el acceso SUPERUSER y cargar el backup
              </option>
            </select>
          </label>
          {importPreview && (
            <pre className="mono audit-json" style={{ fontSize: 11, maxHeight: 120, overflow: 'auto' }}>
              {JSON.stringify(importPreview, null, 2)}
            </pre>
          )}
          <button type="button" className="btn btn-amber" disabled={importBusy} onClick={applyImport}>
            {importBusy ? 'Importando…' : 'Aplicar importación'}
          </button>
        </div>
      </div>

      <div className="panel panel--flush" style={{ marginBottom: 16 }}>
        <div className="panel-title" style={{ padding: '12px 16px' }}>
          Cuentas bloqueadas por login
          <button
            type="button"
            className="btn btn-ghost mono"
            style={{ float: 'right', fontSize: 11 }}
            onClick={loadLockouts}
          >
            Actualizar
          </button>
        </div>
        <p className="muted mono" style={{ fontSize: 12, padding: '0 16px 8px' }}>
          Tras 5 intentos fallidos la cuenta se bloquea 5 minutos. El superadmin puede reiniciar el conteo al
          instante (por correo, no por IP).
        </p>
        <form
          className="stack-form"
          onSubmit={resetLockoutByEmail}
          style={{ padding: '0 16px 12px', display: 'flex', gap: 8, alignItems: 'flex-end', flexWrap: 'wrap' }}
        >
          <label style={{ flex: '1 1 220px', marginBottom: 0 }}>
            <span className="fg-lbl">Desbloquear por correo</span>
            <input
              className="form-input mono"
              type="email"
              placeholder="usuario@zgroup.pe"
              value={unlockEmail}
              onChange={(ev) => setUnlockEmail(ev.target.value)}
            />
          </label>
          <button type="submit" className="btn btn-primary" disabled={!unlockEmail.trim()}>
            Reiniciar bloqueo
          </button>
        </form>
        <div className="table-wrap" style={{ maxHeight: 240, overflow: 'auto' }}>
          <table className="data-table data-table--compact">
            <thead>
              <tr>
                <th>Email</th>
                <th>Intentos</th>
                <th>Bloqueado hasta</th>
                <th className="actions-col">Acción</th>
              </tr>
            </thead>
            <tbody>
              {lockoutsLoading ? (
                <tr>
                  <td colSpan={4} className="muted mono">
                    Cargando…
                  </td>
                </tr>
              ) : lockouts.length === 0 ? (
                <tr>
                  <td colSpan={4} className="muted">
                    Sin cuentas bloqueadas
                  </td>
                </tr>
              ) : (
                lockouts.map((row) => (
                  <tr key={row.email}>
                    <td className="mono" style={{ fontSize: 11 }}>
                      {row.userEmail || row.email}
                    </td>
                    <td className="mono num">{row.failedCount}</td>
                    <td className="mono" style={{ fontSize: 11 }}>
                      {row.lockedUntil ? new Date(row.lockedUntil).toLocaleString() : '—'}
                    </td>
                    <td className="actions-col">
                      <button type="button" className="btn-link mono" onClick={() => resetLockout(row)}>
                        Desbloquear
                      </button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel panel--flush">
        <div className="panel-title" style={{ padding: '12px 16px' }}>
          Auditoría global
          <button type="button" className="btn btn-ghost mono" style={{ float: 'right', fontSize: 11 }} onClick={loadAudit}>
            Actualizar
          </button>
        </div>
        <div className="table-wrap" style={{ maxHeight: 480, overflow: 'auto' }}>
          <table className="data-table data-table--compact">
            <thead>
              <tr>
                <th>Fecha</th>
                <th>Proyecto</th>
                <th>Creador proj.</th>
                <th>Evento</th>
                <th>Actor</th>
                <th>Detalle</th>
              </tr>
            </thead>
            <tbody>
              {auditLoading ? (
                <tr>
                  <td colSpan={6} className="muted mono">
                    Cargando…
                  </td>
                </tr>
              ) : auditRows.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    Sin eventos
                  </td>
                </tr>
              ) : (
                auditRows.map((a) => (
                  <tr key={a.id}>
                    <td className="mono" style={{ fontSize: 11, whiteSpace: 'nowrap' }}>
                      {new Date(a.createdAt).toLocaleString()}
                    </td>
                    <td>{a.projectNombre || '—'}</td>
                    <td className="mono" style={{ fontSize: 11 }}>
                      {a.projectCreatorEmail || '—'}
                    </td>
                    <td className="mono">{a.eventType}</td>
                    <td className="mono" style={{ fontSize: 11 }}>
                      {a.actorName || a.actorEmail || a.actorId?.slice(0, 8) || '—'}
                    </td>
                    <td className="mono audit-json">
                      <pre>{JSON.stringify(a.newData || a.prevData, null, 0)}</pre>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </section>
  );
}
