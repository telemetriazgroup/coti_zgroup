import React, { useCallback, useEffect, useRef, useState } from 'react';
import { useAuth } from '../context/AuthContext';
import { api, getBlob, postFormData } from '../lib/api';
import { Modal } from '../components/Modal';
import { MarketIcon } from '../components/MarketIcon';
import { MIN_PASSWORD_LENGTH } from '../lib/passwordPolicy';

const ISSUE_LABELS = {
  FALTA_EMAIL: 'Falta email',
  EMAIL_INVALIDO: 'Email inválido',
  EMAIL_DUP_LOTE: 'Email repetido en el archivo',
  EMAIL_EN_BD: 'Email ya registrado',
  PASSWORD_INVALIDO: `Contraseña obligatoria (mín. ${MIN_PASSWORD_LENGTH} caracteres)`,
  ROL_INVALIDO: 'Rol inválido',
  FALTA_NOMBRES: 'Nombres obligatorios para este rol',
  FALTA_APELLIDOS: 'Apellidos obligatorios para este rol',
};

const ROLE_LABELS = {
  SUPERUSER: 'SUPERUSER',
  ADMIN: 'ADMIN',
  SEMIADMIN: 'SEMIADMIN',
  COMERCIAL: 'COMERCIAL',
  PLANOS: 'Manejador de planos',
  VIEWER: 'VIEWER',
};

const emptyCreate = {
  email: '',
  password: '',
  role: 'VIEWER',
  nombres: '',
  apellidos: '',
  cargo: '',
  telefono: '',
  dni: '',
  canSeeFinanceSummary: false,
  canSeeFinanceM1: false,
  canSeeFinanceCp: false,
  canSeeFinanceLp: false,
  canSeeFinanceEst: false,
  pricingMarket: 'NACIONAL',
};

export function UsersPage() {
  const { hasRole, user: me, isSuperuser, isAdmin, startImpersonation, canChangeQuotationMarket } = useAuth();
  const canImportExport = hasRole('ADMIN', 'SEMIADMIN', 'SUPERUSER');
  const canAssignRoles = hasRole('ADMIN', 'SEMIADMIN', 'SUPERUSER');
  const canAssignMarket = canChangeQuotationMarket();
  const isCommercialOnly = me?.role === 'COMERCIAL';

  const [list, setList] = useState([]);
  const [allowedRoles, setAllowedRoles] = useState(['VIEWER']);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [modal, setModal] = useState(null);
  const [createForm, setCreateForm] = useState(emptyCreate);
  const [editForm, setEditForm] = useState(null);

  const fileInputRef = useRef(null);
  const pendingFileRef = useRef(null);
  const [importModal, setImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importApplying, setImportApplying] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const [data, roles] = await Promise.all([
        api.get('/api/users'),
        api.get('/api/users/allowed-roles'),
      ]);
      setList(data);
      if (Array.isArray(roles) && roles.length) setAllowedRoles(roles);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openCreate() {
    setCreateForm({ ...emptyCreate, role: allowedRoles[0] || 'VIEWER' });
    setModal('create');
  }

  async function submitCreate(e) {
    e.preventDefault();
    setErr(null);
    const body = {
      email: createForm.email.trim().toLowerCase(),
      password: createForm.password,
      role: createForm.role,
    };
    if (createForm.role !== 'VIEWER') {
      body.nombres = createForm.nombres.trim();
      body.apellidos = createForm.apellidos.trim();
      if (createForm.cargo) body.cargo = createForm.cargo;
      if (createForm.telefono) body.telefono = createForm.telefono;
      if (createForm.dni) body.dni = createForm.dni;
    }
    if (canAssignMarket && createForm.role !== 'VIEWER' && createForm.role !== 'PLANOS') {
      body.pricingMarket = createForm.pricingMarket || 'NACIONAL';
    }
    if (canAssignRoles && createForm.role === 'SEMIADMIN') {
      body.canSeeFinanceSummary = !!createForm.canSeeFinanceSummary;
    }
    if (canAssignRoles && createForm.role === 'COMERCIAL') {
      body.canSeeFinanceM1 = !!createForm.canSeeFinanceM1;
      body.canSeeFinanceCp = !!createForm.canSeeFinanceCp;
      body.canSeeFinanceLp = !!createForm.canSeeFinanceLp;
      body.canSeeFinanceEst = !!createForm.canSeeFinanceEst;
    }
    try {
      await api.post('/api/users', body);
      setModal(null);
      load();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function openEdit(row) {
    setErr(null);
    try {
      const data = await api.get(`/api/users/${row.id}`);
      setEditForm({
        id: data.id,
        email: data.email,
        role: data.role,
        active: data.active,
        password: '',
        nombres: data.nombres || '',
        apellidos: data.apellidos || '',
        cargo: data.cargo || '',
        telefono: data.telefono || '',
        dni: data.dni || '',
        notas: data.notas || '',
        pricingMarket: data.pricingMarket || 'NACIONAL',
        canSeeFinanceSummary: data.canSeeFinanceSummary === true,
        canSeeFinanceM1: data.canSeeFinanceM1 === true,
        canSeeFinanceCp: data.canSeeFinanceCp === true,
        canSeeFinanceLp: data.canSeeFinanceLp === true,
        canSeeFinanceEst: data.canSeeFinanceEst === true,
      });
      setModal('edit');
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function submitEdit(e) {
    e.preventDefault();
    if (!editForm) return;
    setErr(null);
    try {
      const body = {
        role: editForm.role,
        active: editForm.active,
        nombres: editForm.nombres || undefined,
        apellidos: editForm.apellidos || undefined,
        cargo: editForm.cargo || undefined,
        telefono: editForm.telefono || undefined,
        dni: editForm.dni || undefined,
        notas: editForm.notas || undefined,
      };
      if (isAdmin() && editForm.email) {
        body.email = editForm.email.trim().toLowerCase();
      }
      if (editForm.password && editForm.password.length >= MIN_PASSWORD_LENGTH) {
        body.password = editForm.password;
      }
      if (canAssignMarket && editForm.role !== 'VIEWER' && editForm.role !== 'PLANOS' && editForm.pricingMarket) {
        body.pricingMarket = editForm.pricingMarket;
      }
      if (canAssignRoles && editForm.role === 'SEMIADMIN') {
        body.canSeeFinanceSummary = !!editForm.canSeeFinanceSummary;
      }
      if (canAssignRoles && editForm.role === 'COMERCIAL') {
        body.canSeeFinanceM1 = !!editForm.canSeeFinanceM1;
        body.canSeeFinanceCp = !!editForm.canSeeFinanceCp;
        body.canSeeFinanceLp = !!editForm.canSeeFinanceLp;
        body.canSeeFinanceEst = !!editForm.canSeeFinanceEst;
      }
      await api.put(`/api/users/${editForm.id}`, body);
      setModal(null);
      setEditForm(null);
      load();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  function canResetPassword(row) {
    if (row.id === me?.id) return false;
    if (isSuperuser()) return true;
    if (me?.role === 'ADMIN') return true;
    return row.created_by === me?.id;
  }

  async function resetPassword(row) {
    if (!canResetPassword(row)) return;
    if (!window.confirm(`¿Reiniciar la contraseña de ${row.email} a 123456789? El usuario deberá cambiarla al ingresar.`)) return;
    setErr(null);
    try {
      const data = await api.post(`/api/users/${row.id}/reset-password`, {});
      window.alert(
        `Contraseña reiniciada.\n\nEmail: ${data.email}\nNueva contraseña: ${data.defaultPassword}\n\nAl ingresar, el sistema le pedirá actualizarla (se sugiere usar la de Odoo).`
      );
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function unlockLogin(row) {
    if (!isSuperuser()) return;
    setErr(null);
    try {
      await api.post('/api/superuser/login-lockouts/reset', {
        email: row.email,
        userId: row.id,
      });
      window.alert(`Login desbloqueado para ${row.email}. Ya puede ingresar.`);
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function downloadExcel() {
    setErr(null);
    try {
      const blob = await getBlob('/api/users/export');
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'zgroup-usuarios.xlsx';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function onImportFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    pendingFileRef.current = f;
    setErr(null);
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const data = await postFormData('/api/users/import/preview', fd);
      setImportPreview(data);
      setImportModal(true);
    } catch (e2) {
      pendingFileRef.current = null;
      setErr(e2.message);
    } finally {
      setImportBusy(false);
    }
  }

  async function applyExcelImport() {
    const f = pendingFileRef.current;
    if (!f || !importPreview?.canApply) return;
    setErr(null);
    setImportApplying(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      await postFormData('/api/users/import/apply', fd);
      setImportModal(false);
      setImportPreview(null);
      pendingFileRef.current = null;
      load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setImportApplying(false);
    }
  }

  async function deactivate(row) {
    if (row.id === me?.id) {
      setErr('No puedes desactivar tu propio usuario');
      return;
    }
    if (!window.confirm(`¿Desactivar a ${row.email}?`)) return;
    setErr(null);
    try {
      await api.del(`/api/users/${row.id}`);
      load();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  return (
    <section className="view-active">
      <div className="page-header page-header--row">
        <div>
          <h1 className="page-title">Usuarios</h1>
          <p className="page-sub muted">
            {isCommercialOnly
              ? 'Alta de usuarios VIEWER'
              : 'Alta, roles y desactivación según su jerarquía'}
          </p>
        </div>
        <div className="page-header-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
          {canImportExport && (
            <>
              <button type="button" className="btn btn-ghost mono" onClick={downloadExcel} disabled={loading}>
                Descargar Excel
              </button>
              <button
                type="button"
                className="btn btn-ghost mono"
                disabled={loading || importBusy}
                onClick={() => fileInputRef.current?.click()}
              >
                {importBusy ? 'Leyendo…' : 'Importar Excel…'}
              </button>
              <input
                ref={fileInputRef}
                type="file"
                accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                style={{ display: 'none' }}
                onChange={onImportFile}
              />
            </>
          )}
          <button type="button" className="btn btn-primary" onClick={openCreate}>
            Nuevo usuario
          </button>
        </div>
      </div>

      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}

      <div className="panel panel--flush">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Email</th>
                <th>Rol</th>
                <th>Nombre</th>
                {canAssignRoles && <th>Mercado</th>}
                {canAssignRoles && <th>Presupuesto</th>}
                <th>Estado</th>
                <th className="actions-col">Acciones</th>
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={canAssignRoles ? 7 : 5} className="muted mono">
                    Cargando…
                  </td>
                </tr>
              ) : (
                list.map((row) => (
                  <tr key={row.id} className={!row.active ? 'row-dim' : ''}>
                    <td className="mono" style={{ fontSize: 12 }}>
                      {row.email}
                    </td>
                    <td>
                      <span className="mono">{row.role}</span>
                    </td>
                    <td>
                      {row.nombres
                        ? `${row.nombres} ${row.apellidos || ''}`.trim()
                        : '—'}
                    </td>
                    {canAssignRoles && (
                      <td>
                        {row.role === 'VIEWER' || row.role === 'PLANOS' ? (
                          <span className="muted">—</span>
                        ) : (
                          <span className="market-cell">
                            <MarketIcon market={row.pricing_market} />
                            <span className="mono" style={{ fontSize: 11 }}>
                              {row.pricing_market === 'INTERNACIONAL' ? 'Internacional' : 'Nacional'}
                            </span>
                          </span>
                        )}
                      </td>
                    )}
                    {canAssignRoles && (
                      <td className="mono" style={{ fontSize: 11 }}>
                        {row.role === 'COMERCIAL' ? (
                          [
                            row.can_see_finance_m1 && 'M1',
                            row.can_see_finance_cp && 'CP',
                            row.can_see_finance_lp && 'LP',
                            row.can_see_finance_est && 'Est',
                          ]
                            .filter(Boolean)
                            .join(', ') || (
                            row.can_see_finance_summary ? (
                              <span className="tag tag--ok">Todo</span>
                            ) : (
                              <span className="muted">Ninguno</span>
                            )
                          )
                        ) : (
                          '—'
                        )}
                      </td>
                    )}
                    <td>{row.active ? <span className="tag tag--ok">Activo</span> : <span className="tag tag--off">Inactivo</span>}</td>
                    <td className="actions-cell">
                      <button type="button" className="btn-link mono" onClick={() => openEdit(row)}>
                        Editar
                      </button>
                      {isSuperuser() && row.active && row.role !== 'SUPERUSER' && row.id !== me?.id && (
                        <button
                          type="button"
                          className="btn-link mono"
                          onClick={() => startImpersonation(row.id).catch((e) => setErr(e.message))}
                        >
                          Ver como
                        </button>
                      )}
                      {canResetPassword(row) && (
                        <button type="button" className="btn-link mono" onClick={() => resetPassword(row)}>
                          Reiniciar clave
                        </button>
                      )}
                      {isSuperuser() && row.id !== me?.id && (
                        <button type="button" className="btn-link mono" onClick={() => unlockLogin(row)}>
                          Desbloquear login
                        </button>
                      )}
                      {row.active && row.id !== me?.id && (
                        <button type="button" className="btn-link btn-link--danger mono" onClick={() => deactivate(row)}>
                          Desactivar
                        </button>
                      )}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {importModal && importPreview && (
        <Modal
          wide
          title="Previsualización de importación"
          onClose={() => {
            setImportModal(false);
            setImportPreview(null);
            pendingFileRef.current = null;
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setImportModal(false);
                  setImportPreview(null);
                  pendingFileRef.current = null;
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!importPreview.canApply || importApplying}
                onClick={applyExcelImport}
              >
                {importApplying ? 'Importando…' : 'Confirmar importación'}
              </button>
            </>
          }
        >
          <p className="muted mono" style={{ fontSize: 12, marginBottom: 10 }}>
            {`Filas: ${importPreview.total}. Email y contraseña (mín. ${MIN_PASSWORD_LENGTH} caracteres) obligatorios; rol ADMIN/COMERCIAL/PLANOS requiere nombres y`}
            apellidos. La confirmación vuelve a enviar el mismo archivo (las contraseñas no viajan por JSON).{' '}
            {importPreview.canApply ? (
              <span style={{ color: 'var(--green)' }}>Listo para importar.</span>
            ) : (
              <span style={{ color: 'var(--red)' }}>Corrija el archivo y vuelva a subir.</span>
            )}
          </p>
          <div className="table-wrap catalog-import-table-wrap">
            <table className="data-table data-table--compact">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Email</th>
                  <th>Rol</th>
                  <th>Nombres</th>
                  <th>Apellidos</th>
                  <th>Contraseña</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {importPreview.rows.map((r) => (
                  <tr key={r.rowIndex} className={r.issues?.length ? 'catalog-import-row--err' : ''}>
                    <td className="mono">{r.rowIndex}</td>
                    <td className="mono">{r.email}</td>
                    <td className="mono">{r.role}</td>
                    <td>{r.nombres || '—'}</td>
                    <td>{r.apellidos || '—'}</td>
                    <td className="mono">{r.passwordOk ? '✓ OK (≥8)' : '✗'}</td>
                    <td className="mono" style={{ fontSize: 10, lineHeight: 1.35 }}>
                      {r.issues?.length ? (
                        r.issues.map((code) => (
                          <div key={code} className="catalog-issue-tag" title={code}>
                            {ISSUE_LABELS[code] || code}
                          </div>
                        ))
                      ) : (
                        <span style={{ color: 'var(--green)' }}>OK</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}

      {modal === 'create' && (
        <Modal
          title="Nuevo usuario"
          onClose={() => setModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setModal(null)}>
                Cancelar
              </button>
              <button type="submit" form="user-create-form" className="btn btn-primary">
                Crear
              </button>
            </>
          }
        >
          <form id="user-create-form" className="stack-form" onSubmit={submitCreate}>
            <label>
              <span className="fg-lbl">Email *</span>
              <input
                className="form-input mono"
                type="email"
                required
                autoComplete="off"
                value={createForm.email}
                onChange={(e) => setCreateForm((f) => ({ ...f, email: e.target.value }))}
              />
            </label>
            <label>
              <span className="fg-lbl">{`Contraseña * (mín. ${MIN_PASSWORD_LENGTH})`}</span>
              <input
                className="form-input mono"
                type="password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                value={createForm.password}
                onChange={(e) => setCreateForm((f) => ({ ...f, password: e.target.value }))}
              />
            </label>
            <label>
              <span className="fg-lbl">Rol *</span>
              <select
                className="form-input"
                value={createForm.role}
                onChange={(e) => setCreateForm((f) => ({ ...f, role: e.target.value }))}
              >
                {allowedRoles.map((r) => (
                  <option key={r} value={r}>
                    {ROLE_LABELS[r] || r}
                  </option>
                ))}
              </select>
            </label>
            {createForm.role !== 'VIEWER' && (
              <>
                <label>
                  <span className="fg-lbl">Nombres *</span>
                  <input
                    className="form-input"
                    required
                    value={createForm.nombres}
                    onChange={(e) => setCreateForm((f) => ({ ...f, nombres: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">Apellidos *</span>
                  <input
                    className="form-input"
                    required
                    value={createForm.apellidos}
                    onChange={(e) => setCreateForm((f) => ({ ...f, apellidos: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">Cargo</span>
                  <input
                    className="form-input"
                    value={createForm.cargo}
                    onChange={(e) => setCreateForm((f) => ({ ...f, cargo: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">Teléfono</span>
                  <input
                    className="form-input mono"
                    value={createForm.telefono}
                    onChange={(e) => setCreateForm((f) => ({ ...f, telefono: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">DNI</span>
                  <input
                    className="form-input mono"
                    value={createForm.dni}
                    onChange={(e) => setCreateForm((f) => ({ ...f, dni: e.target.value }))}
                  />
                </label>
              </>
            )}
            {createForm.role === 'VIEWER' && (
              <p className="muted mono" style={{ fontSize: 12 }}>
                Los usuarios VIEWER no tienen ficha de empleado; solo acceso de lectura a proyectos asignados.
              </p>
            )}
            {canAssignMarket && createForm.role !== 'VIEWER' && createForm.role !== 'PLANOS' && (
              <label>
                <span className="fg-lbl">Precio de mercado de sus cotizaciones</span>
                <select
                  className="form-input"
                  value={createForm.pricingMarket || 'NACIONAL'}
                  onChange={(e) => setCreateForm((f) => ({ ...f, pricingMarket: e.target.value }))}
                >
                  <option value="NACIONAL">Nacional — precios Perú (predeterminado)</option>
                  <option value="INTERNACIONAL">Internacional — precio dual del catálogo</option>
                </select>
                <span className="muted mono" style={{ fontSize: 11 }}>
                  Los proyectos nuevos de este usuario nacerán con este mercado. Un admin puede cambiarlo después.
                </span>
              </label>
            )}
            {canAssignRoles && createForm.role === 'COMERCIAL' && (
              <fieldset className="stack-form" style={{ gap: 8, border: '1px solid var(--border-dim)', padding: 12, borderRadius: 8 }}>
                <legend className="fg-lbl" style={{ padding: '0 6px' }}>
                  Resumen financiero para comercial (solo montos finales)
                </legend>
                <p className="muted mono" style={{ fontSize: 11, margin: '0 0 6px' }}>
                  Autoriza qué módulos puede usar en presupuesto. Venta directa se incluye en la propuesta al cliente. Corto/largo plazo y estacionalidad se activan en cada cotización.
                </p>
                {[
                  ['canSeeFinanceM1', 'Venta directa (total venta)'],
                  ['canSeeFinanceCp', 'Corto plazo (cuota/mes y plazo)'],
                  ['canSeeFinanceLp', 'Largo plazo (cuotas y plazos)'],
                  ['canSeeFinanceEst', 'Estacionalidad (ingreso anual y calendario)'],
                ].map(([key, label]) => (
                  <label key={key} className="chk-row">
                    <input
                      type="checkbox"
                      checked={!!createForm[key]}
                      onChange={(e) => setCreateForm((f) => ({ ...f, [key]: e.target.checked }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {canAssignRoles && createForm.role === 'SEMIADMIN' && (
              <fieldset className="stack-form" style={{ gap: 8, border: '1px solid var(--border-dim)', padding: 12, borderRadius: 8 }}>
                <legend className="fg-lbl" style={{ padding: '0 6px' }}>
                  Módulo financiero para semiadmin
                </legend>
                <label className="chk-row">
                  <input
                    type="checkbox"
                    checked={!!createForm.canSeeFinanceSummary}
                    onChange={(e) => setCreateForm((f) => ({ ...f, canSeeFinanceSummary: e.target.checked }))}
                  />
                  <span>Habilitar visualización del módulo financiero</span>
                </label>
              </fieldset>
            )}
          </form>
        </Modal>
      )}

      {modal === 'edit' && editForm && (
        <Modal
          title="Editar usuario"
          onClose={() => {
            setModal(null);
            setEditForm(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setModal(null);
                  setEditForm(null);
                }}
              >
                Cancelar
              </button>
              <button type="submit" form="user-edit-form" className="btn btn-primary">
                Guardar
              </button>
            </>
          }
        >
          <form id="user-edit-form" className="stack-form" onSubmit={submitEdit}>
            {isAdmin() ? (
              <label>
                <span className="fg-lbl">Correo electrónico</span>
                <input
                  className="form-input mono"
                  type="email"
                  required
                  value={editForm.email}
                  onChange={(e) => setEditForm((f) => ({ ...f, email: e.target.value }))}
                />
              </label>
            ) : (
              <p className="mono muted" style={{ fontSize: 12, marginBottom: 8 }}>
                {editForm.email}
              </p>
            )}
            <label>
              <span className="fg-lbl">{`Nueva contraseña (opcional, mín. ${MIN_PASSWORD_LENGTH})`}</span>
              <input
                className="form-input mono"
                type="password"
                minLength={MIN_PASSWORD_LENGTH}
                autoComplete="new-password"
                placeholder="••••••••"
                value={editForm.password}
                onChange={(e) => setEditForm((f) => ({ ...f, password: e.target.value }))}
              />
            </label>
            {canAssignRoles && editForm.id !== me?.id && (
              <label>
                <span className="fg-lbl">Rol</span>
                <select
                  className="form-input"
                  value={editForm.role}
                  onChange={(e) => setEditForm((f) => ({ ...f, role: e.target.value }))}
                >
                  {(allowedRoles.includes(editForm.role) ? allowedRoles : [...allowedRoles, editForm.role]).map((r) => (
                    <option key={r} value={r}>
                      {ROLE_LABELS[r] || r}
                    </option>
                  ))}
                </select>
              </label>
            )}
            {(canAssignRoles || isCommercialOnly) && editForm.id !== me?.id && (
              <label className="chk-row">
                <input
                  type="checkbox"
                  checked={editForm.active}
                  onChange={(e) => setEditForm((f) => ({ ...f, active: e.target.checked }))}
                />
                <span>Usuario activo</span>
              </label>
            )}
            {canAssignRoles && editForm.id === me?.id && (
              <label className="chk-row">
                <input type="checkbox" checked={editForm.active} disabled />
                <span>Usuario activo</span>
              </label>
            )}
            {canAssignRoles && editForm.role === 'COMERCIAL' && (
              <fieldset className="stack-form" style={{ gap: 8, border: '1px solid var(--border-dim)', padding: 12, borderRadius: 8 }}>
                <legend className="fg-lbl" style={{ padding: '0 6px' }}>
                  Resumen financiero para comercial (solo montos finales)
                </legend>
                <p className="muted mono" style={{ fontSize: 11, margin: '0 0 6px' }}>
                  Autoriza qué módulos puede usar en presupuesto. Venta directa se incluye en la propuesta al cliente. Corto/largo plazo y estacionalidad se activan en cada cotización.
                </p>
                {[
                  ['canSeeFinanceM1', 'Venta directa (total venta)'],
                  ['canSeeFinanceCp', 'Corto plazo (cuota/mes y plazo)'],
                  ['canSeeFinanceLp', 'Largo plazo (cuotas y plazos)'],
                  ['canSeeFinanceEst', 'Estacionalidad (ingreso anual y calendario)'],
                ].map(([key, label]) => (
                  <label key={key} className="chk-row">
                    <input
                      type="checkbox"
                      checked={!!editForm[key]}
                      onChange={(e) => setEditForm((f) => ({ ...f, [key]: e.target.checked }))}
                    />
                    <span>{label}</span>
                  </label>
                ))}
              </fieldset>
            )}
            {canAssignRoles && editForm.role === 'SEMIADMIN' && (
              <fieldset className="stack-form" style={{ gap: 8, border: '1px solid var(--border-dim)', padding: 12, borderRadius: 8 }}>
                <legend className="fg-lbl" style={{ padding: '0 6px' }}>
                  Módulo financiero para semiadmin
                </legend>
                <label className="chk-row">
                  <input
                    type="checkbox"
                    checked={!!editForm.canSeeFinanceSummary}
                    onChange={(e) => setEditForm((f) => ({ ...f, canSeeFinanceSummary: e.target.checked }))}
                  />
                  <span>Habilitar visualización del módulo financiero</span>
                </label>
              </fieldset>
            )}
            {canAssignMarket && editForm.role !== 'VIEWER' && editForm.role !== 'PLANOS' && (
              <label>
                <span className="fg-lbl">Precio de mercado de sus cotizaciones</span>
                <select
                  className="form-input"
                  value={editForm.pricingMarket || 'NACIONAL'}
                  onChange={(e) => setEditForm((f) => ({ ...f, pricingMarket: e.target.value }))}
                >
                  <option value="NACIONAL">Nacional — precios Perú (predeterminado)</option>
                  <option value="INTERNACIONAL">Internacional — precio dual del catálogo</option>
                </select>
                <span className="muted mono" style={{ fontSize: 11 }}>
                  Aplica a proyectos nuevos. El mercado de una cotización ya creada se cambia en el presupuesto.
                </span>
              </label>
            )}
            {canAssignRoles && editForm.role !== 'VIEWER' && (
              <>
                <label>
                  <span className="fg-lbl">Nombres</span>
                  <input
                    className="form-input"
                    value={editForm.nombres}
                    onChange={(e) => setEditForm((f) => ({ ...f, nombres: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">Apellidos</span>
                  <input
                    className="form-input"
                    value={editForm.apellidos}
                    onChange={(e) => setEditForm((f) => ({ ...f, apellidos: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">Cargo</span>
                  <input
                    className="form-input"
                    value={editForm.cargo}
                    onChange={(e) => setEditForm((f) => ({ ...f, cargo: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">Teléfono</span>
                  <input
                    className="form-input mono"
                    value={editForm.telefono}
                    onChange={(e) => setEditForm((f) => ({ ...f, telefono: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">DNI</span>
                  <input
                    className="form-input mono"
                    value={editForm.dni}
                    onChange={(e) => setEditForm((f) => ({ ...f, dni: e.target.value }))}
                  />
                </label>
                <label>
                  <span className="fg-lbl">Notas</span>
                  <textarea
                    className="form-input form-textarea"
                    rows={2}
                    value={editForm.notas}
                    onChange={(e) => setEditForm((f) => ({ ...f, notas: e.target.value }))}
                  />
                </label>
              </>
            )}
          </form>
        </Modal>
      )}
    </section>
  );
}
