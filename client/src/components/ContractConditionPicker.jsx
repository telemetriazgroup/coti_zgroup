import React, { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../lib/api';
import { ContractTermsButton } from './ContractTermsButton';

export function ContractConditionPicker({ projectId, canEdit }) {
  const wrapRef = useRef(null);
  const [options, setOptions] = useState([]);
  const [selected, setSelected] = useState([]);
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [err, setErr] = useState(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let alive = true;
    Promise.all([
      api.get('/api/contract-conditions'),
      api.get(`/api/projects/${projectId}/contract-conditions`),
    ])
      .then(([all, mine]) => {
        if (!alive) return;
        setOptions(all.conditions || []);
        setSelected(mine.conditions || []);
      })
      .catch((e) => {
        if (alive) setErr(e.message);
      });
    return () => {
      alive = false;
    };
  }, [projectId]);

  useEffect(() => {
    function onDoc(e) {
      if (wrapRef.current && !wrapRef.current.contains(e.target)) setOpen(false);
    }
    document.addEventListener('mousedown', onDoc);
    return () => document.removeEventListener('mousedown', onDoc);
  }, []);

  const selectedIds = useMemo(() => new Set(selected.map((c) => c.id)), [selected]);

  const filtered = useMemo(() => {
    const qq = q.trim().toLowerCase();
    return options.filter((c) => {
      if (selectedIds.has(c.id)) return false;
      if (!qq) return true;
      return (c.title || '').toLowerCase().includes(qq);
    });
  }, [options, q, selectedIds]);

  async function persist(next) {
    setSaving(true);
    setErr(null);
    try {
      const data = await api.put(`/api/projects/${projectId}/contract-conditions`, {
        conditionIds: next.map((c) => c.id),
      });
      setSelected(data.conditions || next);
    } catch (e) {
      setErr(e.message);
    } finally {
      setSaving(false);
    }
  }

  function add(condition) {
    if (!canEdit) return;
    const next = [...selected, condition];
    setSelected(next);
    setQ('');
    persist(next);
  }

  function remove(id) {
    if (!canEdit) return;
    const next = selected.filter((c) => c.id !== id);
    setSelected(next);
    persist(next);
  }

  return (
    <div className="panel budget-conditions-panel">
      <div className="panel-hdr budget-conditions-head">
        <span className="panel-title">Condiciones del contrato</span>
        <ContractTermsButton projectId={projectId} canEdit={canEdit} />
      </div>
      <p className="muted mono" style={{ fontSize: 12, lineHeight: 1.5 }}>
        Seleccione una o varias condiciones. Se agregan al final del PDF como condiciones del contrato.
      </p>
      {err && <div className="banner banner--err mono">{err}</div>}
      <div className="conditions-chips">
        {selected.map((c) => (
          <span key={c.id} className="conditions-chip">
            {c.title}
            {c.archived ? ' (archivada)' : ''}
            {canEdit && (
              <button type="button" className="conditions-chip__x" onClick={() => remove(c.id)} aria-label={`Quitar ${c.title}`}>
                ×
              </button>
            )}
          </span>
        ))}
        {!selected.length && <span className="muted mono">Sin condiciones seleccionadas.</span>}
      </div>
      {canEdit && (
        <div className="searchable-select conditions-picker" ref={wrapRef}>
          <input
            type="search"
            className="form-input"
            placeholder="Buscar condición…"
            value={q}
            disabled={saving}
            onChange={(e) => {
              setQ(e.target.value);
              setOpen(true);
            }}
            onFocus={() => setOpen(true)}
            autoComplete="off"
          />
          {open && (
            <ul className="searchable-select__list zgroup-scroll" role="listbox">
              {filtered.length === 0 ? (
                <li className="searchable-select__empty muted">Sin coincidencias</li>
              ) : (
                filtered.map((c) => (
                  <li key={c.id}>
                    <button type="button" className="searchable-select__opt" onClick={() => add(c)}>
                      {c.title}
                    </button>
                  </li>
                ))
              )}
            </ul>
          )}
        </div>
      )}
      {selected.map((c) => (
        <div key={c.id} className="conditions-preview">
          <strong>{c.title}</strong>
          {(c.blocks || []).map((block, i) => (
            <div key={i}>
              {block.title ? <div className="mono conditions-preview__sec">{block.title}</div> : null}
              <ul>
                {(block.lines || []).map((line, j) => (
                  <li key={j}>{line}</li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      ))}
    </div>
  );
}
