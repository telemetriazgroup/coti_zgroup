import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';

function emptyFieldForm() {
  return { label: '', sortOrder: '0', optionsText: '' };
}

export function ContractTermsPage() {
  const { isAdmin } = useAuth();
  const canManage = isAdmin();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [showArchived, setShowArchived] = useState(true);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(emptyFieldForm());
  const [optionDrafts, setOptionDrafts] = useState({});
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await api.get('/api/contract-terms?includeArchived=true');
      setList(data.fields || []);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  function openNew() {
    setForm(emptyFieldForm());
    setModal('new');
  }

  function openEdit(row) {
    setForm({ _id: row.id, label: row.label, sortOrder: String(row.sortOrder ?? 0), optionsText: '' });
    setModal('edit');
  }

  async function saveField(e) {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    setErr(null);
    try {
      if (modal === 'new') {
        const options = form.optionsText
          .split('\n')
          .map((line) => line.trim())
          .filter(Boolean)
          .map((label) => ({ label }));
        await api.post('/api/contract-terms/fields', {
          label: form.label.trim(),
          sortOrder: parseInt(form.sortOrder, 10) || 0,
          options,
        });
      } else {
        await api.put(`/api/contract-terms/fields/${form._id}`, {
          label: form.label.trim(),
          sortOrder: parseInt(form.sortOrder, 10) || 0,
        });
      }
      setModal(null);
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setSaving(false);
    }
  }

  async function archiveField(row) {
    setErr(null);
    try {
      await api.post(`/api/contract-terms/fields/${row.id}/archive`, {});
      await load();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function restoreField(row) {
    setErr(null);
    try {
      await api.post(`/api/contract-terms/fields/${row.id}/restore`, {});
      await load();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function addOption(field) {
    const draft = optionDrafts[field.id] || { label: '', sortOrder: String((field.options || []).length + 1) };
    if (!draft.label.trim()) return;
    setErr(null);
    try {
      await api.post(`/api/contract-terms/fields/${field.id}/options`, {
        label: draft.label.trim(),
        sortOrder: parseInt(draft.sortOrder, 10) || 0,
      });
      setOptionDrafts((prev) => ({ ...prev, [field.id]: { label: '', sortOrder: '' } }));
      await load();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function saveOption(option) {
    const draft = optionDrafts[option.id];
    if (!draft) return;
    setErr(null);
    try {
      await api.put(`/api/contract-terms/options/${option.id}`, {
        label: draft.label.trim(),
        sortOrder: parseInt(draft.sortOrder, 10) || 0,
      });
      setOptionDrafts((prev) => {
        const next = { ...prev };
        delete next[option.id];
        return next;
      });
      await load();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function archiveOption(option) {
    setErr(null);
    try {
      await api.post(`/api/contract-terms/options/${option.id}/archive`, {});
      await load();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function restoreOption(option) {
    setErr(null);
    try {
      await api.post(`/api/contract-terms/options/${option.id}/restore`, {});
      await load();
    } catch (e) {
      setErr(e.message);
    }
  }

  const visible = list.filter((row) => showArchived || !row.archived);

  return (
    <section className="view-active">
      <div className="page-header page-header--row">
        <div>
          <h1 className="page-title">Términos</h1>
          <p className="page-sub muted mono">Campos y opciones para el presupuesto y el PDF</p>
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary" onClick={openNew}>
            Agregar campo
          </button>
        )}
      </div>

      {err && <div className="banner banner--err mono">{err}</div>}

      <label className="mono" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
        Mostrar archivados
      </label>

      {loading ? (
        <p className="muted mono">Cargando términos…</p>
      ) : (
        <div className="conditions-list">
          {visible.map((field) => (
            <article key={field.id} className={'panel conditions-card' + (field.archived ? ' conditions-card--archived' : '')}>
              <div className="page-header--row" style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <h2 className="budget-panel-title" style={{ margin: 0 }}>
                    {field.label}
                  </h2>
                  <p className="muted mono" style={{ fontSize: 11, margin: '4px 0 0' }}>
                    Orden {field.sortOrder}
                    {field.archived ? ' · Archivado' : ''}
                  </p>
                </div>
                {canManage && (
                  <div className="plans-row__actions">
                    <button type="button" className="btn-link mono" onClick={() => openEdit(field)}>
                      Editar
                    </button>
                    {field.archived ? (
                      <button type="button" className="btn-link mono" onClick={() => restoreField(field)}>
                        Restaurar
                      </button>
                    ) : (
                      <button type="button" className="btn-link btn-link--danger mono" onClick={() => archiveField(field)}>
                        Archivar
                      </button>
                    )}
                  </div>
                )}
              </div>
              <div className="terms-options">
                {(field.options || [])
                  .filter((option) => showArchived || !option.archived)
                  .map((option) => {
                    const draft = optionDrafts[option.id];
                    return (
                      <div key={option.id} className="terms-option-row">
                        {draft ? (
                          <>
                            <input
                              className="form-input"
                              value={draft.label}
                              onChange={(e) =>
                                setOptionDrafts((prev) => ({ ...prev, [option.id]: { ...draft, label: e.target.value } }))
                              }
                              aria-label={`Opción de ${field.label}`}
                            />
                            <input
                              className="form-input mono terms-option-order"
                              value={draft.sortOrder}
                              onChange={(e) =>
                                setOptionDrafts((prev) => ({ ...prev, [option.id]: { ...draft, sortOrder: e.target.value } }))
                              }
                              aria-label={`Orden de ${option.label}`}
                            />
                            <button type="button" className="btn-link mono" onClick={() => saveOption(option)}>
                              Guardar
                            </button>
                            <button
                              type="button"
                              className="btn-link mono"
                              onClick={() =>
                                setOptionDrafts((prev) => {
                                  const next = { ...prev };
                                  delete next[option.id];
                                  return next;
                                })
                              }
                            >
                              Cancelar
                            </button>
                          </>
                        ) : (
                          <>
                            <span>
                              {option.label}
                              {option.archived ? ' · Archivada' : ''}
                            </span>
                            {canManage && (
                              <div className="plans-row__actions">
                                <button
                                  type="button"
                                  className="btn-link mono"
                                  onClick={() =>
                                    setOptionDrafts((prev) => ({
                                      ...prev,
                                      [option.id]: { label: option.label, sortOrder: String(option.sortOrder ?? 0) },
                                    }))
                                  }
                                >
                                  Editar
                                </button>
                                {option.archived ? (
                                  <button type="button" className="btn-link mono" onClick={() => restoreOption(option)}>
                                    Restaurar
                                  </button>
                                ) : (
                                  <button type="button" className="btn-link btn-link--danger mono" onClick={() => archiveOption(option)}>
                                    Archivar
                                  </button>
                                )}
                              </div>
                            )}
                          </>
                        )}
                      </div>
                    );
                  })}
                {!(field.options || []).length && <p className="muted mono">Sin opciones.</p>}
              </div>
              {canManage && !field.archived && (
                <div className="terms-option-row" style={{ marginTop: 8 }}>
                  <input
                    className="form-input"
                    placeholder="Nueva opción"
                    value={optionDrafts[field.id]?.label || ''}
                    onChange={(e) =>
                      setOptionDrafts((prev) => ({
                        ...prev,
                        [field.id]: { label: e.target.value, sortOrder: prev[field.id]?.sortOrder || String((field.options || []).length + 1) },
                      }))
                    }
                  />
                  <button type="button" className="btn btn-ghost" onClick={() => addOption(field)}>
                    Agregar opción
                  </button>
                </div>
              )}
            </article>
          ))}
          {!visible.length && <p className="muted mono">No hay campos de términos.</p>}
        </div>
      )}

      {modal && (
        <Modal title={modal === 'new' ? 'Nuevo campo' : 'Editar campo'} onClose={() => setModal(null)}>
          <form onSubmit={saveField} className="conditions-editor">
            <label className="fg-lbl">
              Nombre del campo
              <input
                className="form-input"
                value={form.label}
                onChange={(e) => setForm((prev) => ({ ...prev, label: e.target.value }))}
                required
              />
            </label>
            <label className="fg-lbl">
              Orden
              <input
                className="form-input mono"
                value={form.sortOrder}
                onChange={(e) => setForm((prev) => ({ ...prev, sortOrder: e.target.value }))}
              />
            </label>
            {modal === 'new' && (
              <label className="fg-lbl">
                Opciones (una por línea)
                <textarea
                  className="form-input"
                  rows={4}
                  value={form.optionsText}
                  onChange={(e) => setForm((prev) => ({ ...prev, optionsText: e.target.value }))}
                  placeholder={'30 días\n45 días'}
                />
              </label>
            )}
            <div className="modal-actions" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setModal(null)}>
                Cancelar
              </button>
              <button type="submit" className="btn btn-primary" disabled={saving}>
                Guardar
              </button>
            </div>
          </form>
        </Modal>
      )}
    </section>
  );
}
