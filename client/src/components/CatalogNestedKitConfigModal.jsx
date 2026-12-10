import React, { useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { Modal } from './Modal';

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

/**
 * Modal de catálogo: al anidar un PF, revisar/cambiar las opciones predeterminadas
 * del hijo (is_default por grupo). Persiste en el BOM del PF anidado.
 */
export function CatalogNestedKitConfigModal({
  open,
  nestedItem,
  disabled = false,
  onClose,
  onSaved,
}) {
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [deps, setDeps] = useState([]);
  const [kitMode, setKitMode] = useState('LEGACY');

  const itemId = nestedItem?.id || nestedItem?.childItemId || null;
  const titulo = nestedItem
    ? `${nestedItem.codigo || ''} — ${nestedItem.descripcion || 'PF anidado'}`.trim()
    : 'PF anidado';

  useEffect(() => {
    if (!open || !itemId) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setErr(null);
      try {
        const data = await api.get(`/api/catalog/items/${itemId}/dependencies`);
        if (cancelled) return;
        const list = (data?.dependencies || []).map((d) => ({
          childItemId: d.childItemId,
          qty: d.qty ?? 1,
          role: d.role === 'FIXED' ? 'FIXED' : 'OPTION',
          optionGroupKey: d.optionGroupKey || '',
          optionGroupLabel: d.optionGroupLabel || '',
          optionGroupSort: d.optionGroupSort ?? 0,
          isDefault: d.isDefault === true,
          childInstallFormId: d.childInstallFormId || null,
          child: d.child || null,
        }));
        setDeps(list);
        const modeFromChild =
          nestedItem?.kitConfigMode ||
          list.find((d) => d.child?.kitConfigMode)?.child?.kitConfigMode ||
          'LEGACY';
        setKitMode(String(modeFromChild).toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY');
      } catch (e) {
        if (!cancelled) setErr(e.message || 'No se pudo cargar el PF anidado');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, itemId, nestedItem?.kitConfigMode]);

  const builder = kitMode === 'BUILDER';

  const fixed = useMemo(
    () => deps.filter((d) => (d.role || 'OPTION') === 'FIXED'),
    [deps]
  );

  const groups = useMemo(() => {
    const map = new Map();
    deps.forEach((d, idx) => {
      if ((d.role || 'OPTION') !== 'OPTION') return;
      const key = d.optionGroupKey || '_ungrouped';
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: d.optionGroupLabel || key,
          sort: Number(d.optionGroupSort) || 0,
          rows: [],
        });
      }
      map.get(key).rows.push({ d, idx });
    });
    return [...map.values()].sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));
  }, [deps]);

  function setDefaultInGroup(groupKey, childItemId) {
    setDeps((prev) =>
      prev.map((row) => {
        if ((row.role || 'OPTION') !== 'OPTION' || (row.optionGroupKey || '') !== groupKey) {
          return row;
        }
        return { ...row, isDefault: row.childItemId === childItemId };
      })
    );
  }

  async function save() {
    if (!itemId || disabled) return;
    setBusy(true);
    setErr(null);
    try {
      const payload = deps.map((d) => ({
        childItemId: d.childItemId,
        qty: Number(d.qty) || 1,
        role: d.role === 'FIXED' ? 'FIXED' : 'OPTION',
        optionGroupKey: d.role === 'OPTION' ? d.optionGroupKey || null : null,
        optionGroupLabel: d.role === 'OPTION' ? d.optionGroupLabel || null : null,
        optionGroupSort: d.role === 'OPTION' ? Number(d.optionGroupSort) || 0 : 0,
        isDefault: d.role === 'OPTION' && d.isDefault === true,
        childInstallFormId: d.childInstallFormId || null,
      }));
      await api.put(`/api/catalog/items/${itemId}/dependencies`, { dependencies: payload });
      onSaved?.(payload);
      onClose?.();
    } catch (e) {
      setErr(e.message || 'No se pudo guardar');
    } finally {
      setBusy(false);
    }
  }

  if (!open) return null;

  return (
    <Modal
      wide
      title={`PF anidado — ${titulo}`}
      onClose={() => !busy && onClose?.()}
      footer={
        <>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
            {builder ? 'Usar predeterminados' : 'Cerrar'}
          </button>
          {builder && !disabled && (
            <button type="button" className="btn btn-primary" disabled={busy || loading} onClick={save}>
              {busy ? 'Guardando…' : 'Guardar opciones'}
            </button>
          )}
        </>
      }
    >
      <p className="muted mono" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.45 }}>
        {builder
          ? 'Elija la opción predeterminada de cada grupo del producto final anidado. Al cotizar el padre se usará esta configuración (puede cambiarse en presupuesto con «Cambiar»).'
          : 'Este PF anidado está en modo componentes opcionales (sin grupos). Sus piezas se eligen al cotizar.'}
      </p>
      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 10 }}>
          {err}
        </div>
      )}
      {loading ? (
        <p className="muted mono">Cargando configuración…</p>
      ) : deps.length === 0 ? (
        <p className="muted mono">
          Este producto final no tiene componentes. Defina su BOM editando el ítem en el catálogo.
        </p>
      ) : (
        <div className="catalog-nested-kit-config">
          {fixed.length > 0 && (
            <div className="catalog-deps-editor__section">
              <div className="catalog-deps-editor__head">
                <span className="fg-lbl" style={{ color: 'var(--amber)' }}>
                  Equipos fijos
                </span>
              </div>
              <ul className="catalog-deps-editor__list catalog-nested-kit-config__list">
                {fixed.map((d) => (
                  <li key={d.childItemId} className="catalog-nested-kit-config__row mono">
                    <span className="tag tag--ok" style={{ fontSize: 9 }}>
                      fijo
                    </span>
                    <span>
                      {d.child?.codigo || '—'} — {d.child?.descripcion || ''}
                    </span>
                    <span className="muted">×{d.qty}</span>
                    <span>{formatUsd(d.child?.unitPrice)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {builder &&
            groups.map((g) => (
              <div key={g.key} className="catalog-deps-editor__group" style={{ marginTop: 10 }}>
                <div className="catalog-deps-editor__group-head">
                  <span className="fg-lbl" style={{ color: 'var(--violet)', margin: 0 }}>
                    {g.label === '_ungrouped' ? 'Sin grupo' : g.label}
                  </span>
                  <span className="muted mono catalog-deps-editor__group-meta">
                    elija 1 predeterminada
                  </span>
                </div>
                <ul className="catalog-deps-editor__list catalog-nested-kit-config__list">
                  {g.rows.map(({ d }) => (
                    <li key={d.childItemId} className="catalog-nested-kit-config__row">
                      <label className="catalog-nested-kit-config__radio">
                        <input
                          type="radio"
                          name={`nested-def-${g.key}`}
                          checked={d.isDefault === true}
                          disabled={disabled || busy}
                          onChange={() => setDefaultInGroup(g.key, d.childItemId)}
                        />
                        <span className="mono">
                          {d.child?.codigo || '—'} — {d.child?.descripcion || ''}
                        </span>
                      </label>
                      <span className="muted mono">×{d.qty}</span>
                      <span className="mono">{formatUsd(d.child?.unitPrice)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          {!builder && (
            <ul className="catalog-deps-editor__list catalog-nested-kit-config__list">
              {deps.map((d) => (
                <li key={d.childItemId} className="catalog-nested-kit-config__row mono">
                  <span>
                    {d.child?.codigo || '—'} — {d.child?.descripcion || ''}
                  </span>
                  <span className="muted">×{d.qty}</span>
                  <span>{formatUsd(d.child?.unitPrice)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Modal>
  );
}
