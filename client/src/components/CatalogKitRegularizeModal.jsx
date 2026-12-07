import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

function newGroupKey() {
  return `g-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}

function normalizeDraftRows(rows) {
  return (rows || [])
    .filter((r) => r.childItemId)
    .map((r) => ({
      childItemId: r.childItemId,
      qty: String(r.qty ?? 1),
      role: 'UNCLASSIFIED',
      optionGroupKey: '',
      optionGroupLabel: '',
      optionGroupSort: '0',
      isDefault: false,
      codigo: r.codigo || '',
      descripcion: r.descripcion || '',
      unitPrice: r.unitPrice != null ? Number(r.unitPrice) : null,
    }));
}

function statusLabel(role) {
  if (role === 'FIXED') return 'Fijo';
  if (role === 'OPTION') return 'Grupo';
  if (role === 'EXCLUDED') return 'Excluido';
  return 'Pendiente';
}

/**
 * Modal REGULARIZAR — 2 secciones:
 * 1) BOM original (siempre visible)
 * 2) Destino: fijos + grupos + excluidos
 * onApply({ dependencies, excluded })
 */
export function CatalogKitRegularizeModal({
  open,
  title,
  dependencies = [],
  catalogItems = [],
  busy = false,
  onClose,
  onApply,
}) {
  const [rows, setRows] = useState([]);
  const [groupsMeta, setGroupsMeta] = useState([]);
  const [err, setErr] = useState(null);
  const [assignTarget, setAssignTarget] = useState({}); // childItemId -> 'fixed' | groupKey | 'excluded'

  useEffect(() => {
    if (!open) return;
    const enriched = normalizeDraftRows(dependencies).map((r) => {
      const it = (catalogItems || []).find((x) => x.id === r.childItemId);
      return {
        ...r,
        codigo: r.codigo || it?.codigo || '',
        descripcion: r.descripcion || it?.descripcion || '',
        unitPrice: r.unitPrice != null ? r.unitPrice : it?.unitPrice != null ? Number(it.unitPrice) : null,
      };
    });
    setRows(enriched);
    setGroupsMeta([]);
    setAssignTarget({});
    setErr(null);
  }, [open, dependencies, catalogItems]);

  const pending = useMemo(() => rows.filter((r) => r.role === 'UNCLASSIFIED'), [rows]);
  const fixed = useMemo(() => rows.filter((r) => r.role === 'FIXED'), [rows]);
  const excluded = useMemo(() => rows.filter((r) => r.role === 'EXCLUDED'), [rows]);
  const optionRows = useMemo(() => rows.filter((r) => r.role === 'OPTION'), [rows]);

  const groups = useMemo(() => {
    const map = new Map();
    for (const g of groupsMeta) {
      map.set(g.key, { ...g, rows: [] });
    }
    for (const r of optionRows) {
      const key = r.optionGroupKey || '_ungrouped';
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: r.optionGroupLabel || key,
          sort: Number(r.optionGroupSort) || 0,
          rows: [],
        });
      }
      map.get(key).rows.push(r);
    }
    return [...map.values()].sort((a, b) => a.sort - b.sort || String(a.label).localeCompare(String(b.label)));
  }, [groupsMeta, optionRows]);

  const assignedCount = rows.length - pending.length;

  function setRowRole(childItemId, patch) {
    setRows((prev) => prev.map((r) => (r.childItemId === childItemId ? { ...r, ...patch } : r)));
  }

  function moveToFixed(childItemId) {
    setRowRole(childItemId, {
      role: 'FIXED',
      optionGroupKey: '',
      optionGroupLabel: '',
      optionGroupSort: '0',
      isDefault: false,
    });
  }

  function moveToPending(childItemId) {
    setRowRole(childItemId, {
      role: 'UNCLASSIFIED',
      optionGroupKey: '',
      optionGroupLabel: '',
      optionGroupSort: '0',
      isDefault: false,
    });
  }

  function moveToExcluded(childItemId) {
    setRowRole(childItemId, {
      role: 'EXCLUDED',
      optionGroupKey: '',
      optionGroupLabel: '',
      optionGroupSort: '0',
      isDefault: false,
    });
  }

  function moveToGroup(childItemId, groupKey) {
    const g = groupsMeta.find((x) => x.key === groupKey) || groups.find((x) => x.key === groupKey);
    if (!g) return;
    setRows((prev) => {
      const inGroup = prev.filter(
        (r) => r.role === 'OPTION' && r.optionGroupKey === groupKey && r.childItemId !== childItemId
      );
      const needDefault = !inGroup.some((r) => r.isDefault);
      return prev.map((r) => {
        if (r.childItemId !== childItemId) return r;
        return {
          ...r,
          role: 'OPTION',
          optionGroupKey: g.key,
          optionGroupLabel: g.label,
          optionGroupSort: String(g.sort ?? 0),
          isDefault: needDefault,
        };
      });
    });
  }

  function applyAssign(childItemId) {
    const target = assignTarget[childItemId];
    if (!target) return;
    if (target === 'fixed') moveToFixed(childItemId);
    else if (target === 'excluded') moveToExcluded(childItemId);
    else moveToGroup(childItemId, target);
  }

  function addGroup() {
    const key = newGroupKey();
    const sort = groupsMeta.length;
    setGroupsMeta((prev) => [...prev, { key, label: `Grupo ${sort + 1}`, sort }]);
  }

  function renameGroup(key, label) {
    setGroupsMeta((prev) => prev.map((g) => (g.key === key ? { ...g, label } : g)));
    setRows((prev) =>
      prev.map((r) =>
        r.role === 'OPTION' && r.optionGroupKey === key ? { ...r, optionGroupLabel: label } : r
      )
    );
  }

  function removeGroup(key) {
    setGroupsMeta((prev) => prev.filter((g) => g.key !== key));
    setRows((prev) =>
      prev.map((r) =>
        r.role === 'OPTION' && r.optionGroupKey === key
          ? {
              ...r,
              role: 'UNCLASSIFIED',
              optionGroupKey: '',
              optionGroupLabel: '',
              optionGroupSort: '0',
              isDefault: false,
            }
          : r
      )
    );
  }

  function setDefault(groupKey, childItemId) {
    setRows((prev) =>
      prev.map((r) => {
        if (r.role !== 'OPTION' || r.optionGroupKey !== groupKey) return r;
        return { ...r, isDefault: r.childItemId === childItemId };
      })
    );
  }

  function ensureDefaults(list) {
    const byGroup = new Map();
    for (const r of list) {
      if (r.role !== 'OPTION' || !r.optionGroupKey) continue;
      if (!byGroup.has(r.optionGroupKey)) byGroup.set(r.optionGroupKey, []);
      byGroup.get(r.optionGroupKey).push(r);
    }
    const defaults = new Map();
    for (const [key, opts] of byGroup) {
      const hit = opts.find((o) => o.isDefault) || opts[0];
      if (hit) defaults.set(key, hit.childItemId);
    }
    return list.map((r) => {
      if (r.role !== 'OPTION' || !r.optionGroupKey) return { ...r, isDefault: false };
      return { ...r, isDefault: defaults.get(r.optionGroupKey) === r.childItemId };
    });
  }

  function handleApply() {
    setErr(null);
    if (pending.length > 0) {
      setErr(`Quedan ${pending.length} ítem(s) sin asignar en el BOM original. Mueva cada uno a fijo, a un grupo o exclúyalo.`);
      return;
    }
    if (fixed.length < 1 && groups.length < 1) {
      setErr('Debe haber al menos un fijo o un grupo con opciones (no puede excluir todo).');
      return;
    }
    for (const g of groups) {
      if (g.rows.length < 1) {
        setErr(`El grupo «${g.label}» está vacío. Elimínelo o asigne opciones.`);
        return;
      }
    }
    const active = ensureDefaults(
      rows
        .filter((r) => r.role === 'FIXED' || r.role === 'OPTION')
        .map((r) => ({
          childItemId: r.childItemId,
          qty: r.qty,
          role: r.role === 'FIXED' ? 'FIXED' : 'OPTION',
          optionGroupKey: r.role === 'OPTION' ? r.optionGroupKey : '',
          optionGroupLabel: r.role === 'OPTION' ? r.optionGroupLabel : '',
          optionGroupSort: r.role === 'OPTION' ? r.optionGroupSort : '0',
          isDefault: r.role === 'OPTION' && r.isDefault === true,
          codigo: r.codigo,
          descripcion: r.descripcion,
        }))
    );
    if (active.some((r) => r.role === 'OPTION' && !r.optionGroupKey)) {
      setErr('Cada opción debe pertenecer a un grupo.');
      return;
    }
    const excludedPayload = excluded.map((r) => ({
      childItemId: r.childItemId,
      qty: r.qty,
      codigo: r.codigo,
      descripcion: r.descripcion,
      reason: 'EXCLUDED',
    }));
    onApply?.({ dependencies: active, excluded: excludedPayload });
  }

  if (!open) return null;

  const destOptions = [
    { value: 'fixed', label: 'Fijos' },
    ...groupsMeta.map((g) => ({ value: g.key, label: g.label || g.key })),
    { value: 'excluded', label: 'Excluir del nuevo BOM' },
  ];

  function renderOriginalRow(r) {
    const badge =
      r.role === 'FIXED'
        ? 'kit-regularize__badge kit-regularize__badge--fixed'
        : r.role === 'OPTION'
          ? 'kit-regularize__badge kit-regularize__badge--option'
          : r.role === 'EXCLUDED'
            ? 'kit-regularize__badge kit-regularize__badge--excluded'
            : 'kit-regularize__badge kit-regularize__badge--pending';
    return (
      <li key={r.childItemId} className={`kit-regularize__row ${r.role !== 'UNCLASSIFIED' ? 'is-assigned' : ''}`}>
        <div className="kit-regularize__info">
          <span className={badge}>{statusLabel(r.role)}</span>
          <span className="mono kit-regularize__code">{r.codigo || '—'}</span>
          <span className="kit-regularize__desc">{r.descripcion || ''}</span>
          <span className="muted mono">×{r.qty}</span>
          <span className="mono">{r.unitPrice != null ? formatUsd(r.unitPrice) : '—'}</span>
          {r.role === 'OPTION' && r.optionGroupLabel ? (
            <span className="muted mono">· {r.optionGroupLabel}</span>
          ) : null}
        </div>
        <div className="kit-regularize__actions">
          {r.role === 'UNCLASSIFIED' ? (
            <>
              <select
                className="form-input mono kit-regularize__dest"
                value={assignTarget[r.childItemId] || ''}
                disabled={busy}
                onChange={(e) =>
                  setAssignTarget((prev) => ({ ...prev, [r.childItemId]: e.target.value }))
                }
              >
                <option value="">Asignar a…</option>
                {destOptions.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </select>
              <button
                type="button"
                className="btn btn-ghost mono"
                style={{ fontSize: 11 }}
                disabled={busy || !assignTarget[r.childItemId]}
                onClick={() => applyAssign(r.childItemId)}
              >
                Ir
              </button>
              <button
                type="button"
                className="btn btn-ghost mono"
                style={{ fontSize: 11 }}
                disabled={busy}
                onClick={() => moveToFixed(r.childItemId)}
              >
                Fijo
              </button>
              <button
                type="button"
                className="btn btn-ghost mono"
                style={{ fontSize: 11 }}
                disabled={busy}
                onClick={() => moveToExcluded(r.childItemId)}
                title="No pertenecerá al nuevo producto; queda registrado para revertir"
              >
                Excluir
              </button>
            </>
          ) : (
            <button
              type="button"
              className="btn btn-ghost mono"
              style={{ fontSize: 11 }}
              disabled={busy}
              onClick={() => moveToPending(r.childItemId)}
            >
              Devolver
            </button>
          )}
        </div>
      </li>
    );
  }

  function renderDestRow(r, zone) {
    return (
      <li key={r.childItemId} className="kit-regularize__row kit-regularize__row--dest">
        <div className="kit-regularize__info">
          <span className="mono kit-regularize__code">{r.codigo || '—'}</span>
          <span className="kit-regularize__desc">{r.descripcion || ''}</span>
          <span className="muted mono">×{r.qty}</span>
        </div>
        <div className="kit-regularize__actions">
          {zone === 'option' && (
            <label className="kit-regularize__default" title="Predeterminada">
              <input
                type="radio"
                name={`reg-def-${r.optionGroupKey}`}
                checked={r.isDefault === true}
                disabled={busy}
                onChange={() => setDefault(r.optionGroupKey, r.childItemId)}
              />
              <span className="muted mono">pred.</span>
            </label>
          )}
          <button
            type="button"
            className="btn btn-ghost mono"
            style={{ fontSize: 11 }}
            disabled={busy}
            onClick={() => moveToPending(r.childItemId)}
          >
            Quitar
          </button>
        </div>
      </li>
    );
  }

  return (
    <Modal
      wide
      panelClassName="modal-panel--kit modal-panel--kit-regularize"
      title={title || 'Regularizar producto final'}
      onClose={() => !busy && onClose?.()}
      footer={
        <>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={handleApply}>
            {busy ? 'Aplicando…' : 'Aplicar y pasar a modo configuración'}
          </button>
        </>
      }
    >
      <p className="muted mono" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.45 }}>
        Izquierda: BOM <strong>original</strong> ({rows.length}). Derecha: cómo quedará el producto —{' '}
        <strong>fijos</strong>, <strong>grupos</strong> y opcionalmente <strong>excluidos</strong> (no forman parte
        del nuevo BOM; se guardan en el historial para que el superusuario pueda revertir).
      </p>
      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 10 }}>
          {err}
        </div>
      )}
      {rows.length === 0 ? (
        <p className="muted mono">Sin dependencias. Agregue componentes al BOM antes de regularizar.</p>
      ) : (
        <div className="kit-regularize kit-regularize--split">
          <section className="kit-regularize__panel kit-regularize__panel--source">
            <header className="kit-regularize__hdr">
              <span className="fg-lbl" style={{ color: 'var(--amber)' }}>
                Ítems originales
              </span>
              <span className="muted mono">
                {assignedCount}/{rows.length} asignados · {pending.length} pendientes
              </span>
            </header>
            <ul className="kit-regularize__list">{rows.map((r) => renderOriginalRow(r))}</ul>
          </section>

          <section className="kit-regularize__panel kit-regularize__panel--dest">
            <header className="kit-regularize__hdr">
              <span className="fg-lbl" style={{ color: 'var(--cyan)' }}>
                Nuevo BOM (fijos + grupos)
              </span>
              <button
                type="button"
                className="btn btn-ghost mono"
                style={{ fontSize: 11 }}
                disabled={busy}
                onClick={addGroup}
              >
                + Nuevo grupo
              </button>
            </header>

            <div className="kit-regularize__dest-block">
              <div className="kit-regularize__subhdr">
                <span className="fg-lbl" style={{ color: 'var(--amber)' }}>
                  Equipos fijos
                </span>
                <span className="muted mono">{fixed.length}</span>
              </div>
              {fixed.length === 0 ? (
                <p className="muted mono catalog-deps-editor__empty">Sin fijos aún.</p>
              ) : (
                <ul className="kit-regularize__list">{fixed.map((r) => renderDestRow(r, 'fixed'))}</ul>
              )}
            </div>

            <div className="kit-regularize__dest-block kit-regularize__dest-block--groups">
              <div className="kit-regularize__subhdr">
                <span className="fg-lbl" style={{ color: 'var(--violet)' }}>
                  Grupos de opción
                </span>
                <span className="muted mono">{groups.length}</span>
              </div>
              {groups.length === 0 ? (
                <p className="muted mono catalog-deps-editor__empty">
                  Cree un grupo y asigne alternativas excluyentes desde la izquierda.
                </p>
              ) : (
                groups.map((g) => (
                  <div key={g.key} className="kit-regularize__group">
                    <div className="kit-regularize__group-head">
                      <input
                        className="form-input mono"
                        value={g.label}
                        disabled={busy}
                        placeholder="Nombre del grupo"
                        onChange={(e) => renameGroup(g.key, e.target.value)}
                      />
                      <span className="muted mono">{g.rows.length} opc.</span>
                      <button
                        type="button"
                        className="btn-link btn-link--danger mono"
                        disabled={busy}
                        onClick={() => removeGroup(g.key)}
                      >
                        Quitar grupo
                      </button>
                    </div>
                    {g.rows.length === 0 ? (
                      <p className="muted mono" style={{ fontSize: 11, margin: '6px 0' }}>
                        Vacío — asigne ítems desde «Ítems originales».
                      </p>
                    ) : (
                      <ul className="kit-regularize__list">{g.rows.map((r) => renderDestRow(r, 'option'))}</ul>
                    )}
                    {g.rows.length === 1 && (
                      <p className="muted mono" style={{ fontSize: 10, marginTop: 4 }}>
                        Un grupo con una sola opción es válido, pero suele bastar como fijo.
                      </p>
                    )}
                  </div>
                ))
              )}
            </div>

            <div className="kit-regularize__dest-block kit-regularize__dest-block--excluded">
              <div className="kit-regularize__subhdr">
                <span className="fg-lbl" style={{ color: 'var(--red)' }}>
                  Excluidos del nuevo producto
                </span>
                <span className="muted mono">{excluded.length}</span>
              </div>
              {excluded.length === 0 ? (
                <p className="muted mono catalog-deps-editor__empty">
                  Ninguno. Use «Excluir» si un componente ya no debe pertenecer al PF.
                </p>
              ) : (
                <ul className="kit-regularize__list">{excluded.map((r) => renderDestRow(r, 'excluded'))}</ul>
              )}
            </div>
          </section>
        </div>
      )}
    </Modal>
  );
}
