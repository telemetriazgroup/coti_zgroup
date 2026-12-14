import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';

function emptyBlock() {
  return { title: '', lines: [''] };
}

function emptyForm() {
  return { title: '', sortOrder: '0', blocks: [emptyBlock()] };
}

export function ContractConditionsPage() {
  const { isAdmin } = useAuth();
  const canManage = isAdmin();
  const [list, setList] = useState([]);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [showArchived, setShowArchived] = useState(true);
  const [modal, setModal] = useState(null);
  const [form, setForm] = useState(emptyForm());
  const [saving, setSaving] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await api.get('/api/contract-conditions?includeArchived=true');
      setList(data.conditions || []);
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
    setForm(emptyForm());
    setModal('new');
  }

  function openEdit(row) {
    setForm({
      _id: row.id,
      title: row.title,
      sortOrder: String(row.sortOrder ?? 0),
      blocks: (row.blocks || []).length
        ? row.blocks.map((b) => ({ title: b.title || '', lines: (b.lines || []).length ? [...b.lines] : [''] }))
        : [emptyBlock()],
    });
    setModal('edit');
  }

  function updateBlock(index, patch) {
    setForm((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b, i) => (i === index ? { ...b, ...patch } : b)),
    }));
  }

  function updateLine(blockIndex, lineIndex, value) {
    setForm((prev) => ({
      ...prev,
      blocks: prev.blocks.map((b, i) => {
        if (i !== blockIndex) return b;
        return { ...b, lines: b.lines.map((line, j) => (j === lineIndex ? value : line)) };
      }),
    }));
  }

  async function save(e) {
    e.preventDefault();
    if (!canManage) return;
    setSaving(true);
    setErr(null);
    const body = {
      title: form.title.trim(),
      sortOrder: parseInt(form.sortOrder, 10) || 0,
      blocks: form.blocks.map((b) => ({
        title: b.title.trim(),
        lines: b.lines.map((line) => line.trim()).filter(Boolean),
      })),
    };
    try {
      if (modal === 'new') await api.post('/api/contract-conditions', body);
      else await api.put(`/api/contract-conditions/${form._id}`, body);
      setModal(null);
      await load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setSaving(false);
    }
  }

  async function archive(row) {
    setErr(null);
    try {
      await api.post(`/api/contract-conditions/${row.id}/archive`, {});
      await load();
    } catch (e) {
      setErr(e.message);
    }
  }

  async function restore(row) {
    setErr(null);
    try {
      await api.post(`/api/contract-conditions/${row.id}/restore`, {});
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
          <h1 className="page-title">Condiciones</h1>
          <p className="page-sub muted mono">Condiciones del contrato para los presupuestos y el PDF</p>
        </div>
        {canManage && (
          <button type="button" className="btn btn-primary" onClick={openNew}>
            Agregar condición
          </button>
        )}
      </div>

      {err && <div className="banner banner--err mono">{err}</div>}

      <label className="mono" style={{ display: 'inline-flex', gap: 8, alignItems: 'center', marginBottom: 12 }}>
        <input type="checkbox" checked={showArchived} onChange={(e) => setShowArchived(e.target.checked)} />
        Mostrar archivadas
      </label>

      {loading ? (
        <p className="muted mono">Cargando condiciones…</p>
      ) : (
        <div className="conditions-list">
          {visible.map((row) => (
            <article key={row.id} className={'panel conditions-card' + (row.archived ? ' conditions-card--archived' : '')}>
              <div className="page-header--row" style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}>
                <div>
                  <h2 className="budget-panel-title" style={{ margin: 0 }}>
                    {row.title}
                  </h2>
                  <p className="muted mono" style={{ fontSize: 11, margin: '4px 0 0' }}>
                    Orden {row.sortOrder}
                    {row.archived ? ' · Archivada' : ''}
                  </p>
                </div>
                {canManage && (
                  <div className="plans-row__actions">
                    <button type="button" className="btn-link mono" onClick={() => openEdit(row)}>
                      Editar
                    </button>
                    {row.archived ? (
                      <button type="button" className="btn-link mono" onClick={() => restore(row)}>
                        Restaurar
                      </button>
                    ) : (
                      <button type="button" className="btn-link btn-link--danger mono" onClick={() => archive(row)}>
                        Archivar
                      </button>
                    )}
                  </div>
                )}
              </div>
              {(row.blocks || []).map((block, i) => (
                <div key={i} style={{ marginTop: 10 }}>
                  {block.title ? <strong className="mono">{block.title}</strong> : null}
                  <ul className="conditions-card__lines">
                    {(block.lines || []).map((line, j) => (
                      <li key={j}>{line}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </article>
          ))}
          {!visible.length && <p className="muted mono">No hay condiciones.</p>}
        </div>
      )}

      {modal && (
        <Modal title={modal === 'new' ? 'Nueva condición' : 'Editar condición'} onClose={() => setModal(null)}>
          <form onSubmit={save} className="conditions-editor">
            <label className="fg-lbl">
              Título
              <input
                className="form-input"
                value={form.title}
                onChange={(e) => setForm((prev) => ({ ...prev, title: e.target.value }))}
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
            {form.blocks.map((block, i) => (
              <div key={i} className="conditions-editor__block">
                <label className="fg-lbl">
                  Sección
                  <input
                    className="form-input"
                    value={block.title}
                    onChange={(e) => updateBlock(i, { title: e.target.value })}
                    placeholder="Ej. Incluye"
                  />
                </label>
                {block.lines.map((line, j) => (
                  <div key={j} className="conditions-editor__line">
                    <input
                      className="form-input"
                      value={line}
                      onChange={(e) => updateLine(i, j, e.target.value)}
                      placeholder="Punto de la condición"
                    />
                    <button
                      type="button"
                      className="btn btn-ghost"
                      onClick={() =>
                        updateBlock(i, { lines: block.lines.filter((_, idx) => idx !== j) })
                      }
                    >
                      Quitar
                    </button>
                  </div>
                ))}
                <div className="plans-row__actions">
                  <button
                    type="button"
                    className="btn-link mono"
                    onClick={() => updateBlock(i, { lines: [...block.lines, ''] })}
                  >
                    Agregar punto
                  </button>
                  <button
                    type="button"
                    className="btn-link btn-link--danger mono"
                    onClick={() =>
                      setForm((prev) => ({ ...prev, blocks: prev.blocks.filter((_, idx) => idx !== i) }))
                    }
                  >
                    Quitar sección
                  </button>
                </div>
              </div>
            ))}
            <button
              type="button"
              className="btn btn-ghost"
              onClick={() => setForm((prev) => ({ ...prev, blocks: [...prev.blocks, emptyBlock()] }))}
            >
              Agregar sección
            </button>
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
