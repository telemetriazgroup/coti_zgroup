import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../lib/api';
import { SearchableSelect } from '../components/SearchableSelect';

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

function emptyLine(partial = {}) {
  return {
    catalogItemId: '',
    lineRole: 'FIXED',
    qtyMode: 'ONE',
    optionGroupKey: '',
    optionGroupLabel: '',
    optionGroupSort: 0,
    isDefault: false,
    optionGroupHasDefault: true,
    sortOrder: 0,
    ...partial,
  };
}

export function TelemetryPage() {
  const [items, setItems] = useState([]);
  const [lines, setLines] = useState([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [ok, setOk] = useState(null);
  const [addId, setAddId] = useState('');

  const load = useCallback(async () => {
    setErr(null);
    try {
      const [tpl, tel] = await Promise.all([
        api.get('/api/telemetry/template'),
        api.get('/api/telemetry/items?includeInactive=true'),
      ]);
      setItems(tel.items || []);
      setLines(
        (tpl.lines || []).map((l, i) => ({
          catalogItemId: l.catalogItemId,
          lineRole: l.lineRole || 'FIXED',
          qtyMode: l.qtyMode || 'ONE',
          optionGroupKey: l.optionGroupKey || '',
          optionGroupLabel: l.optionGroupLabel || '',
          optionGroupSort: l.optionGroupSort || 0,
          isDefault: l.isDefault === true,
          optionGroupHasDefault: l.optionGroupHasDefault !== false,
          sortOrder: l.sortOrder != null ? l.sortOrder : i,
        }))
      );
    } catch (e) {
      setErr(e.message || 'No se pudo cargar telemetría');
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  const byId = useMemo(() => new Map(items.map((it) => [it.id, it])), [items]);
  const used = useMemo(() => new Set(lines.map((l) => l.catalogItemId).filter(Boolean)), [lines]);
  const addOptions = useMemo(
    () =>
      items
        .filter((it) => it.active !== false)
        .map((it) => ({
          value: it.id,
          label: `${it.codigo} — ${it.descripcion}`,
          searchText: `${it.codigo} ${it.descripcion}`,
          disabledOption: used.has(it.id),
        })),
    [items, used]
  );

  function addLine() {
    if (!addId || used.has(addId)) return;
    setLines((prev) => [...prev, emptyLine({ catalogItemId: addId, sortOrder: prev.length })]);
    setAddId('');
  }

  function updateLine(idx, patch) {
    setLines((prev) => prev.map((l, i) => (i === idx ? { ...l, ...patch } : l)));
  }

  function setGroupHasDefault(groupKey, hasDefault) {
    setLines((prev) =>
      prev.map((row) => {
        if (row.lineRole !== 'OPTION' || row.optionGroupKey !== groupKey) return row;
        if (hasDefault) {
          return { ...row, optionGroupHasDefault: true };
        }
        return { ...row, optionGroupHasDefault: false, isDefault: false };
      })
    );
  }

  function removeLine(idx) {
    setLines((prev) => prev.filter((_, i) => i !== idx));
  }

  async function save() {
    setBusy(true);
    setErr(null);
    setOk(null);
    try {
      const payload = lines.map((l, i) => ({
        catalogItemId: l.catalogItemId,
        lineRole: l.lineRole,
        qtyMode: l.lineRole === 'FIXED' ? l.qtyMode : 'ONE',
        optionGroupKey: l.lineRole === 'OPTION' ? l.optionGroupKey.trim() : null,
        optionGroupLabel: l.lineRole === 'OPTION' ? l.optionGroupLabel.trim() || null : null,
        optionGroupSort: l.lineRole === 'OPTION' ? Number(l.optionGroupSort) || 0 : 0,
        isDefault: l.lineRole === 'OPTION' ? l.isDefault === true : false,
        optionGroupHasDefault:
          l.lineRole === 'OPTION' ? l.optionGroupHasDefault !== false : true,
        sortOrder: i,
      }));
      await api.put('/api/telemetry/template', { lines: payload });
      setOk('Plantilla guardada');
      await load();
    } catch (e) {
      setErr(e.message || 'No se pudo guardar');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="page">
      <header className="page-hdr">
        <div>
          <h1 className="page-title">Telemetría</h1>
          <p className="muted" style={{ margin: 0, maxWidth: 720 }}>
            Plantilla a nivel <strong>presupuesto</strong> (no por zona). El check «Tiene telemetría» está
            en la cotización, junto a los módulos financieros. Defina fijos (1 / proporcional N / por
            zonas) y grupos de opciones; cada grupo puede tener o no una predeterminada. Alta de códigos
            TEL: <Link to="/catalog">Catálogo</Link>.
          </p>
        </div>
      </header>

      {err && (
        <div className="banner banner--err" role="alert">
          {err}
        </div>
      )}
      {ok && (
        <div className="banner" role="status">
          {ok}
        </div>
      )}

      <section className="card" style={{ marginBottom: 16, padding: 16 }}>
        <h2 className="section-title" style={{ marginTop: 0 }}>
          Plantilla de presupuesto
        </h2>
        <p className="muted mono" style={{ fontSize: 12 }}>
          <strong>1 unidad</strong> = único por proyecto · <strong>Equivalente (N)</strong> = suma de qty
          con «Puede usar telemetría» en todo el presupuesto · <strong>Por zonas</strong> = cantidad de
          conjuntos KIT del proyecto.
        </p>
        <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 12 }}>
          <label style={{ flex: 1 }}>
            <span className="fg-lbl">Agregar ítem TEL</span>
            <SearchableSelect
              className="form-input mono"
              value={addId}
              onChange={setAddId}
              options={addOptions}
              placeholder="TEL-…"
              emptyLabel="Sin ítems TEL"
              disabled={busy}
            />
          </label>
          <button type="button" className="btn btn-ghost" disabled={busy || !addId} onClick={addLine}>
            + Línea
          </button>
        </div>

        <div className="table-wrap">
          <table className="data-table data-table--compact">
            <thead>
              <tr>
                <th>Ítem</th>
                <th>Rol</th>
                <th>Cant.</th>
                <th>Grupo / predeterminada</th>
                <th className="num">P. unit.</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {lines.length === 0 ? (
                <tr>
                  <td colSpan={6} className="muted">
                    Sin líneas. Agregue ítems TEL para armar la plantilla.
                  </td>
                </tr>
              ) : (
                lines.map((l, idx) => {
                  const it = byId.get(l.catalogItemId);
                  return (
                    <tr key={`${l.catalogItemId}-${idx}`}>
                      <td className="mono">
                        {it ? `${it.codigo} — ${it.descripcion}` : l.catalogItemId}
                      </td>
                      <td>
                        <select
                          className="form-input mono"
                          value={l.lineRole}
                          disabled={busy}
                          onChange={(e) =>
                            updateLine(idx, {
                              lineRole: e.target.value,
                              qtyMode: e.target.value === 'OPTION' ? 'ONE' : l.qtyMode,
                              isDefault: e.target.value === 'OPTION' ? l.isDefault : false,
                              optionGroupHasDefault:
                                e.target.value === 'OPTION' ? l.optionGroupHasDefault !== false : true,
                            })
                          }
                        >
                          <option value="FIXED">Fijo</option>
                          <option value="OPTION">Opción</option>
                        </select>
                      </td>
                      <td>
                        {l.lineRole === 'FIXED' ? (
                          <select
                            className="form-input mono"
                            value={l.qtyMode}
                            disabled={busy}
                            onChange={(e) => updateLine(idx, { qtyMode: e.target.value })}
                          >
                            <option value="ONE">1 unidad (proyecto)</option>
                            <option value="EQUIV">Equivalente N (presupuesto)</option>
                            <option value="ZONE">Por zonas (KIT)</option>
                          </select>
                        ) : (
                          <span className="muted mono">1</span>
                        )}
                      </td>
                      <td>
                        {l.lineRole === 'OPTION' ? (
                          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                            <input
                              className="form-input mono"
                              placeholder="clave grupo"
                              value={l.optionGroupKey}
                              disabled={busy}
                              onChange={(e) => updateLine(idx, { optionGroupKey: e.target.value })}
                            />
                            <input
                              className="form-input"
                              placeholder="etiqueta (ej. Comunicación)"
                              value={l.optionGroupLabel}
                              disabled={busy}
                              onChange={(e) => updateLine(idx, { optionGroupLabel: e.target.value })}
                            />
                            <label className="chk-row">
                              <input
                                type="checkbox"
                                checked={l.optionGroupHasDefault !== false}
                                disabled={busy || !l.optionGroupKey}
                                onChange={(e) =>
                                  setGroupHasDefault(l.optionGroupKey, e.target.checked)
                                }
                              />
                              <span>Grupo con predeterminada</span>
                            </label>
                            {l.optionGroupHasDefault !== false ? (
                              <label className="chk-row">
                                <input
                                  type="checkbox"
                                  checked={l.isDefault === true}
                                  disabled={busy}
                                  onChange={(e) => {
                                    const on = e.target.checked;
                                    setLines((prev) =>
                                      prev.map((row, i) => {
                                        if (i === idx) return { ...row, isDefault: on };
                                        if (
                                          on &&
                                          row.lineRole === 'OPTION' &&
                                          row.optionGroupKey === l.optionGroupKey
                                        ) {
                                          return { ...row, isDefault: false };
                                        }
                                        return row;
                                      })
                                    );
                                  }}
                                />
                                <span>Esta es la predeterminada</span>
                              </label>
                            ) : (
                              <span className="muted mono" style={{ fontSize: 11 }}>
                                Sin default: en presupuesto puede quedar sin seleccionar
                              </span>
                            )}
                          </div>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      <td className="num mono">{formatUsd(it?.unitPrice)}</td>
                      <td>
                        <button
                          type="button"
                          className="btn btn-ghost mono"
                          disabled={busy}
                          onClick={() => removeLine(idx)}
                        >
                          ×
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        <div style={{ marginTop: 12, display: 'flex', gap: 8 }}>
          <button type="button" className="btn btn-primary" disabled={busy} onClick={save}>
            {busy ? 'Guardando…' : 'Guardar plantilla'}
          </button>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={load}>
            Recargar
          </button>
        </div>
      </section>
    </div>
  );
}
