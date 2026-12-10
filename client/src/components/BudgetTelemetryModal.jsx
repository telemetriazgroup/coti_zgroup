import React, { Fragment, useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';
import { api } from '../lib/api';

function suggestedQty(line, equivalentQty, zoneCount) {
  const mode = String(line.qtyMode || 'ONE').toUpperCase();
  if (mode === 'EQUIV') return Math.max(0, Number(equivalentQty) || 0);
  if (mode === 'ZONE') return Math.max(0, Number(zoneCount) || 0);
  return 1;
}

/**
 * Modal de telemetría a nivel presupuesto.
 * Muestra toda la plantilla: se puede desactivar ítem/grupo y editar cantidades; no se eliminan filas.
 */
export function BudgetTelemetryModal({
  open,
  projectId,
  equivalentQty = 0,
  zoneCount = 0,
  initialItems = [],
  busy = false,
  onClose,
  onConfirm,
}) {
  const [template, setTemplate] = useState(null);
  /** catalogItemId → { included, qty } */
  const [rowState, setRowState] = useState({});
  /** optionGroupKey → catalogItemId | '' */
  const [groupPick, setGroupPick] = useState({});
  /** optionGroupKey → grupo incluido */
  const [groupOn, setGroupOn] = useState({});
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState(null);

  useEffect(() => {
    if (!open) return;
    let cancelled = false;
    (async () => {
      setLoading(true);
      setErr(null);
      try {
        const data = await api.get('/api/telemetry/template');
        if (cancelled) return;
        setTemplate(data);

        const existing = new Map(
          (initialItems || []).map((it) => [it.catalogItemId, it])
        );
        const hasExisting = existing.size > 0;

        const nextRows = {};
        const nextPick = {};
        const nextGroupOn = {};

        const byGroup = new Map();
        for (const l of data.lines || []) {
          if (l.lineRole === 'OPTION' && l.optionGroupKey) {
            if (!byGroup.has(l.optionGroupKey)) byGroup.set(l.optionGroupKey, []);
            byGroup.get(l.optionGroupKey).push(l);
          }
        }

        for (const l of data.lines || []) {
          if (l.lineRole === 'OPTION') continue;
          const prev = existing.get(l.catalogItemId);
          const base = suggestedQty(l, equivalentQty, zoneCount);
          nextRows[l.catalogItemId] = {
            included: hasExisting ? !!prev : base > 0 || l.qtyMode === 'ONE',
            qty: prev?.qty != null ? Number(prev.qty) : Math.max(base, l.qtyMode === 'ONE' ? 1 : base),
          };
          if (!hasExisting && base <= 0 && l.qtyMode !== 'ONE') {
            nextRows[l.catalogItemId].included = false;
            nextRows[l.catalogItemId].qty = 1;
          }
        }

        for (const [gKey, opts] of byGroup) {
          const hasDefault = opts[0]?.optionGroupHasDefault !== false;
          const hit = opts.find((o) => existing.has(o.catalogItemId));
          if (hit) {
            nextPick[gKey] = hit.catalogItemId;
            nextGroupOn[gKey] = true;
          } else if (hasExisting) {
            nextPick[gKey] = '';
            nextGroupOn[gKey] = false;
          } else if (hasDefault) {
            const def = opts.find((o) => o.isDefault) || opts[0];
            nextPick[gKey] = def?.catalogItemId || '';
            nextGroupOn[gKey] = !!nextPick[gKey];
          } else {
            nextPick[gKey] = '';
            nextGroupOn[gKey] = false;
          }
          for (const o of opts) {
            const prev = existing.get(o.catalogItemId);
            nextRows[o.catalogItemId] = {
              included: nextGroupOn[gKey] && nextPick[gKey] === o.catalogItemId,
              qty: prev?.qty != null ? Number(prev.qty) : 1,
            };
          }
        }

        setRowState(nextRows);
        setGroupPick(nextPick);
        setGroupOn(nextGroupOn);
      } catch (e) {
        if (!cancelled) setErr(e.message || 'No se pudo cargar la plantilla');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [open, projectId, equivalentQty, zoneCount, initialItems]);

  const fixedLines = useMemo(
    () => (template?.lines || []).filter((l) => l.lineRole === 'FIXED'),
    [template]
  );

  const groups = useMemo(() => {
    const map = new Map();
    for (const l of template?.lines || []) {
      if (l.lineRole !== 'OPTION' || !l.optionGroupKey) continue;
      if (!map.has(l.optionGroupKey)) {
        map.set(l.optionGroupKey, {
          key: l.optionGroupKey,
          label: l.optionGroupLabel || l.optionGroupKey,
          hasDefault: l.optionGroupHasDefault !== false,
          options: [],
        });
      }
      map.get(l.optionGroupKey).options.push(l);
    }
    return [...map.values()];
  }, [template]);

  function patchRow(id, patch) {
    setRowState((prev) => ({
      ...prev,
      [id]: { ...(prev[id] || { included: false, qty: 1 }), ...patch },
    }));
  }

  function setGroupActive(gKey, on, options) {
    setGroupOn((prev) => ({ ...prev, [gKey]: on }));
    if (!on) {
      setGroupPick((prev) => ({ ...prev, [gKey]: '' }));
      setRowState((prev) => {
        const next = { ...prev };
        for (const o of options) {
          next[o.catalogItemId] = {
            ...(next[o.catalogItemId] || { qty: 1 }),
            included: false,
          };
        }
        return next;
      });
      return;
    }
    setGroupPick((prev) => {
      const cur = prev[gKey];
      const pick =
        cur ||
        options.find((o) => o.isDefault)?.catalogItemId ||
        options[0]?.catalogItemId ||
        '';
      setRowState((rs) => {
        const next = { ...rs };
        for (const o of options) {
          next[o.catalogItemId] = {
            ...(next[o.catalogItemId] || { qty: 1 }),
            included: o.catalogItemId === pick,
          };
        }
        return next;
      });
      return { ...prev, [gKey]: pick };
    });
  }

  function pickOption(gKey, catalogItemId, options) {
    setGroupOn((prev) => ({ ...prev, [gKey]: true }));
    setGroupPick((prev) => ({ ...prev, [gKey]: catalogItemId }));
    setRowState((prev) => {
      const next = { ...prev };
      for (const o of options) {
        next[o.catalogItemId] = {
          ...(next[o.catalogItemId] || { qty: 1 }),
          included: o.catalogItemId === catalogItemId,
        };
      }
      return next;
    });
  }

  function confirm() {
    const lines = [];
    for (const l of template?.lines || []) {
      const st = rowState[l.catalogItemId];
      if (!st?.included) continue;
      const qty = Number(st.qty);
      if (!Number.isFinite(qty) || qty < 0.001) {
        setErr(`Cantidad inválida en ${l.codigo || 'ítem'}`);
        return;
      }
      lines.push({
        catalogItemId: l.catalogItemId,
        qty,
        included: true,
      });
    }
    if (!lines.length) {
      setErr('Active al menos un ítem de telemetría, o cancele y desmarque «Tiene telemetría».');
      return;
    }
    setErr(null);
    onConfirm?.({ lines, selectedOptionIds: lines.map((l) => l.catalogItemId) });
  }

  if (!open) return null;

  return (
    <Modal wide title="Telemetría del presupuesto" onClose={busy ? undefined : onClose}>
      {err && (
        <div className="banner banner--err" role="alert">
          {err}
        </div>
      )}
      <p className="muted mono" style={{ fontSize: 12, marginTop: 0, lineHeight: 1.45 }}>
        N (equivalente presupuesto) = <strong>{equivalentQty}</strong>
        {' · '}
        Zonas KIT = <strong>{zoneCount}</strong>
        <br />
        Puede <strong>desactivar</strong> ítems o grupos (siguen visibles) y <strong>cambiar
        cantidades</strong>. No se eliminan de la plantilla.
      </p>

      {loading ? (
        <p className="muted">Cargando plantilla…</p>
      ) : (
        <div className="table-wrap">
          <table className="data-table data-table--compact">
            <thead>
              <tr>
                <th style={{ width: 72 }}>Activo</th>
                <th>Ítem</th>
                <th>Rol</th>
                <th className="num" style={{ width: 110 }}>
                  Cant.
                </th>
              </tr>
            </thead>
            <tbody>
              {fixedLines.map((l) => {
                const st = rowState[l.catalogItemId] || { included: false, qty: 1 };
                const hint =
                  l.qtyMode === 'EQUIV'
                    ? `sug. N=${equivalentQty}`
                    : l.qtyMode === 'ZONE'
                      ? `sug. zonas=${zoneCount}`
                      : 'sug. 1';
                return (
                  <tr
                    key={l.catalogItemId}
                    style={st.included ? undefined : { opacity: 0.55 }}
                  >
                    <td>
                      <label className="chk-row" style={{ justifyContent: 'center' }}>
                        <input
                          type="checkbox"
                          checked={st.included === true}
                          disabled={busy}
                          onChange={(e) =>
                            patchRow(l.catalogItemId, { included: e.target.checked })
                          }
                        />
                      </label>
                    </td>
                    <td className="mono">
                      {l.codigo} — {l.descripcion}
                      <div className="muted" style={{ fontSize: 10 }}>
                        {hint}
                      </div>
                    </td>
                    <td>
                      <span className="tag tag--ok" style={{ fontSize: 9 }}>
                        fijo {l.qtyMode || 'ONE'}
                      </span>
                    </td>
                    <td className="num">
                      <input
                        type="number"
                        min="0.001"
                        step="any"
                        className="form-input mono table-input"
                        style={{ width: 88 }}
                        value={st.qty}
                        disabled={busy || !st.included}
                        onChange={(e) => patchRow(l.catalogItemId, { qty: e.target.value })}
                      />
                    </td>
                  </tr>
                );
              })}

              {groups.map((g) => (
                <Fragment key={g.key}>
                  <tr className="kit-modal-group-hdr">
                    <td>
                      <label className="chk-row" style={{ justifyContent: 'center' }} title="Incluir grupo">
                        <input
                          type="checkbox"
                          checked={groupOn[g.key] === true}
                          disabled={busy}
                          onChange={(e) => setGroupActive(g.key, e.target.checked, g.options)}
                        />
                      </label>
                    </td>
                    <td colSpan={3}>
                      {g.label}
                      {!g.hasDefault && (
                        <span className="muted" style={{ marginLeft: 8, fontWeight: 400, fontSize: 11 }}>
                          (sin predeterminada obligatoria)
                        </span>
                      )}
                    </td>
                  </tr>
                  {!groupOn[g.key] && !g.hasDefault && (
                    <tr style={{ opacity: 0.55 }}>
                      <td />
                      <td colSpan={3} className="muted mono" style={{ fontSize: 11 }}>
                        Grupo desactivado — ninguna opción cuenta en el presupuesto
                      </td>
                    </tr>
                  )}
                  {g.options.map((o) => {
                    const st = rowState[o.catalogItemId] || { included: false, qty: 1 };
                    const picked = groupOn[g.key] && groupPick[g.key] === o.catalogItemId;
                    return (
                      <tr key={o.catalogItemId} style={picked ? undefined : { opacity: 0.55 }}>
                        <td>
                          <label className="chk-row" style={{ justifyContent: 'center' }}>
                            <input
                              type="radio"
                              name={`tel-opt-${g.key}`}
                              checked={picked}
                              disabled={busy || groupOn[g.key] !== true}
                              onChange={() => pickOption(g.key, o.catalogItemId, g.options)}
                            />
                          </label>
                        </td>
                        <td className="mono">
                          {o.codigo} — {o.descripcion}
                          {o.isDefault ? ' (predet.)' : ''}
                        </td>
                        <td>
                          <span className="tag" style={{ fontSize: 9 }}>
                            opción
                          </span>
                        </td>
                        <td className="num">
                          <input
                            type="number"
                            min="0.001"
                            step="any"
                            className="form-input mono table-input"
                            style={{ width: 88 }}
                            value={st.qty}
                            disabled={busy || !picked}
                            onChange={(e) => patchRow(o.catalogItemId, { qty: e.target.value })}
                          />
                        </td>
                      </tr>
                    );
                  })}
                </Fragment>
              ))}

              {!fixedLines.length && !groups.length && (
                <tr>
                  <td colSpan={4} className="muted">
                    La plantilla está vacía. Configure ítems TEL en Telemetría.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      )}

      <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 16 }}>
        <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
          Cancelar
        </button>
        <button
          type="button"
          className="btn btn-primary"
          disabled={busy || loading || !!err && !template}
          onClick={confirm}
        >
          {busy ? 'Guardando…' : 'Aplicar telemetría'}
        </button>
      </div>
    </Modal>
  );
}
