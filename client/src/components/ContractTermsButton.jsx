import React, { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { Modal } from './Modal';

export function ContractTermsButton({ projectId, canEdit }) {
  const [open, setOpen] = useState(false);
  const [fields, setFields] = useState([]);
  const [choices, setChoices] = useState({});
  const [selections, setSelections] = useState([]);
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);
  const [loaded, setLoaded] = useState(false);

  async function load() {
    const data = await api.get(`/api/projects/${projectId}/contract-terms`);
    setFields(data.fields || []);
    setSelections(data.selections || []);
    const next = {};
    for (const field of data.fields || []) next[field.id] = '';
    for (const row of data.selections || []) next[row.fieldId] = row.optionId;
    setChoices(next);
    setLoaded(true);
  }

  useEffect(() => {
    let alive = true;
    api
      .get(`/api/projects/${projectId}/contract-terms`)
      .then((data) => {
        if (!alive) return;
        setFields(data.fields || []);
        setSelections(data.selections || []);
        const next = {};
        for (const field of data.fields || []) next[field.id] = '';
        for (const row of data.selections || []) next[row.fieldId] = row.optionId;
        setChoices(next);
        setLoaded(true);
      })
      .catch((e) => {
        if (alive) setErr(e.message);
      });
    return () => {
      alive = false;
    };
  }, [projectId]);

  async function openModal() {
    setErr(null);
    try {
      await load();
      setOpen(true);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function save(e) {
    e.preventDefault();
    if (!canEdit) return;
    setSaving(true);
    setErr(null);
    try {
      const selectionsBody = fields
        .map((field) => ({ fieldId: field.id, optionId: choices[field.id] || null }))
        .filter((row) => row.optionId);
      const data = await api.put(`/api/projects/${projectId}/contract-terms`, { selections: selectionsBody });
      setSelections(data.selections || []);
      setOpen(false);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="budget-terms-block">
      <button type="button" className="btn btn-primary" onClick={openModal}>
        Términos
      </button>
      {loaded && selections.length > 0 && (
        <ul className="terms-summary">
          {selections.map((row) => (
            <li key={row.fieldId}>
              <strong>{row.fieldLabel}:</strong> {row.optionLabel}
            </li>
          ))}
        </ul>
      )}
      {err && !open && <div className="banner banner--err mono">{err}</div>}
      {open && (
        <Modal title="Términos" onClose={() => setOpen(false)} wide>
          <form onSubmit={save} className="terms-modal-form">
            <p className="muted mono" style={{ fontSize: 12 }}>
              Elija una opción para cada campo. Los términos aparecen en el PDF antes de las condiciones del contrato.
            </p>
            {err && <div className="banner banner--err mono">{err}</div>}
            {fields.map((field) => (
              <label key={field.id} className="fg-lbl">
                {field.label}
                {field.archived ? ' (archivado)' : ''}
                <select
                  className="form-input"
                  value={choices[field.id] || ''}
                  disabled={!canEdit || saving}
                  onChange={(e) => setChoices((prev) => ({ ...prev, [field.id]: e.target.value }))}
                >
                  <option value="">Sin seleccionar</option>
                  {(field.options || []).map((option) => (
                    <option key={option.id} value={option.id}>
                      {option.label}
                      {option.archived ? ' (archivada)' : ''}
                    </option>
                  ))}
                </select>
              </label>
            ))}
            {!fields.length && <p className="muted mono">No hay campos de términos disponibles.</p>}
            <div className="modal-actions" style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}>
              <button type="button" className="btn btn-ghost" onClick={() => setOpen(false)}>
                Cerrar
              </button>
              {canEdit && (
                <button type="submit" className="btn btn-primary" disabled={saving}>
                  Guardar
                </button>
              )}
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
}
