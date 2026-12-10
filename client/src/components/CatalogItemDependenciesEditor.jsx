import React, { useEffect, useMemo, useState } from 'react';
import { SearchableSelect } from './SearchableSelect';
import { CatalogNestedKitConfigModal } from './CatalogNestedKitConfigModal';
import { computeKitPriceRangeRecursive, formatKitPriceRange } from '@shared/kitPriceRange.cjs';

function emptyRow(role = 'OPTION') {
  return {
    childItemId: '',
    qty: '1',
    role,
    optionGroupKey: '',
    optionGroupLabel: '',
    optionGroupSort: '0',
    isDefault: false,
    childInstallFormId: '',
  };
}

function emptyGroup() {
  const key = `g-${Date.now().toString(36)}`;
  return {
    key,
    label: 'Nuevo grupo',
    sort: 0,
  };
}

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

function itemPrice(catalogItems, id) {
  const it = (catalogItems || []).find((x) => x.id === id);
  return it?.unitPrice != null ? Number(it.unitPrice) : 0;
}

function formTotalFromCache(formsCache, childItemId, formId) {
  const entry = formsCache[childItemId];
  if (!entry?.forms?.length) return null;
  const f =
    (formId && entry.forms.find((x) => x.id === formId)) ||
    entry.forms.find((x) => x.id === entry.defaultFormId) ||
    entry.forms[0];
  return f?.total != null ? Number(f.total) : null;
}

function computeFormTotals(formsPayload, baseUnitPrice) {
  const forms = (formsPayload?.forms || []).map((f) => {
    const deps = f.dependencies || [];
    let total = Number(baseUnitPrice) || 0;
    for (const d of deps) {
      total += (Number(d.qty) || 1) * (Number(d.child?.unitPrice) || 0);
    }
    return {
      id: f.id,
      code: f.code,
      label: f.label,
      isDefault: f.isDefault === true,
      total: Math.round(total * 100) / 100,
      depCount: deps.length,
    };
  });
  const defaultFormId =
    formsPayload?.defaultFormId ||
    forms.find((f) => f.isDefault)?.id ||
    forms[0]?.id ||
    null;
  return {
    installFormsEnabled: formsPayload?.installFormsEnabled === true && forms.length > 0,
    forms,
    defaultFormId,
    minTotal: forms.length ? Math.min(...forms.map((f) => f.total)) : null,
    maxTotal: forms.length ? Math.max(...forms.map((f) => f.total)) : null,
  };
}

/** Editor de dependencias de ítem (componentes BOM). Soporta LEGACY y BUILDER. */
export function CatalogItemDependenciesEditor({
  excludeItemId,
  catalogItems = [],
  value = [],
  onChange,
  disabled = false,
  kitMode = false,
  kitConfigMode = 'LEGACY',
  onNestedKitConfigured,
  fetchInstallForms,
}) {
  const builder = kitMode && String(kitConfigMode).toUpperCase() === 'BUILDER';
  const rows = value?.length ? value : [];
  const [nestedConfig, setNestedConfig] = useState(null); // { id, codigo, descripcion, kitConfigMode }
  const [formsCache, setFormsCache] = useState({}); // childItemId -> { forms, defaultFormId, ... }

  const options = useMemo(() => {
    const used = new Set((value || []).map((d) => d.childItemId).filter(Boolean));
    return (catalogItems || [])
      .filter((it) => it.active !== false && it.id !== excludeItemId)
      .map((it) => ({
        value: it.id,
        label: `${it.codigo} — ${it.descripcion}${it.isKit ? ' (PF)' : ''}`,
        searchText: [it.codigo, it.descripcion, it.categoryNombre].filter(Boolean).join(' '),
        disabledOption: used.has(it.id),
        unitPrice: Number(it.unitPrice) || 0,
        isKit: it.isKit === true,
      }));
  }, [catalogItems, excludeItemId, value]);

  function findCatalogItem(id) {
    return (catalogItems || []).find((x) => x.id === id) || null;
  }

  async function loadFormsFor(childItemId) {
    if (!childItemId || !fetchInstallForms) return null;
    if (formsCache[childItemId]) return formsCache[childItemId];
    const it = findCatalogItem(childItemId);
    if (it && it.installFormsEnabled !== true) {
      const empty = { installFormsEnabled: false, forms: [], defaultFormId: null };
      setFormsCache((prev) => ({ ...prev, [childItemId]: empty }));
      return empty;
    }
    try {
      const data = await fetchInstallForms(childItemId);
      const base = itemPrice(catalogItems, childItemId);
      const computed = computeFormTotals(data, base);
      setFormsCache((prev) => ({ ...prev, [childItemId]: computed }));
      return computed;
    } catch {
      return null;
    }
  }

  useEffect(() => {
    if (!fetchInstallForms) return;
    const ids = [...new Set(rows.map((r) => r.childItemId).filter(Boolean))];
    ids.forEach((id) => {
      const it = findCatalogItem(id);
      if (it?.installFormsEnabled === true && !formsCache[id]) {
        loadFormsFor(id);
      }
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows.map((r) => r.childItemId).join('|'), fetchInstallForms]);

  // Rellena forma predeterminada si el hijo tiene formas y la fila aún no eligió una.
  useEffect(() => {
    if (!Object.keys(formsCache).length) return;
    let changed = false;
    const next = rows.map((r) => {
      if (!r.childItemId || r.childInstallFormId) return r;
      const entry = formsCache[r.childItemId];
      if (!entry?.installFormsEnabled || !entry.defaultFormId) return r;
      changed = true;
      return { ...r, childInstallFormId: entry.defaultFormId };
    });
    if (changed) onChange(next);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [formsCache]);

  function openNestedConfigFor(childItemId) {
    const it = findCatalogItem(childItemId);
    if (!it?.isKit) return;
    setNestedConfig({
      id: it.id,
      codigo: it.codigo,
      descripcion: it.descripcion,
      kitConfigMode: it.kitConfigMode || 'LEGACY',
    });
  }

  async function onPickChild(idx, id) {
    const it = findCatalogItem(id);
    let childInstallFormId = '';
    if (it?.installFormsEnabled && fetchInstallForms) {
      const forms = await loadFormsFor(id);
      childInstallFormId = forms?.defaultFormId || '';
    }
    updateRow(idx, { childItemId: id, childInstallFormId });
    if (it?.isKit) {
      setNestedConfig({
        id: it.id,
        codigo: it.codigo,
        descripcion: it.descripcion,
        kitConfigMode: it.kitConfigMode || 'LEGACY',
      });
    }
  }

  const rangePreview = useMemo(() => {
    if (!kitMode) return null;
    const deps = rows
      .filter((r) => r.childItemId)
      .map((r) => {
        const it = (catalogItems || []).find((x) => x.id === r.childItemId);
        const isKit = it?.isKit === true;
        const qty = parseFloat(String(r.qty).replace(',', '.')) || 0;
        const base = itemPrice(catalogItems, r.childItemId);
        const formsEntry = formsCache[r.childItemId];
        const hasForms = formsEntry?.installFormsEnabled === true;
        const formTotal = hasForms
          ? formTotalFromCache(formsCache, r.childItemId, r.childInstallFormId)
          : null;
        const unitPrice = formTotal != null ? formTotal : base;
        return {
          qty,
          unitPrice,
          unitPriceMin: hasForms
            ? formsEntry.minTotal
            : isKit && it?.unitPriceMin != null
              ? Number(it.unitPriceMin)
              : null,
          unitPriceMax: hasForms
            ? formsEntry.maxTotal
            : isKit && it?.unitPrice != null
              ? Number(it.unitPrice)
              : null,
          installFormsEnabled: hasForms,
          role: r.role || 'OPTION',
          optionGroupKey: r.optionGroupKey || null,
          isDefault: r.isDefault === true,
          isKit,
          codigo: it?.codigo,
        };
      });
    // Recursión superficial vía unitPriceMin/Max de hijos KIT ya calculados en catálogo
    return computeKitPriceRangeRecursive(deps, builder ? 'BUILDER' : 'LEGACY', { maxDepth: 1 });
  }, [rows, catalogItems, kitMode, builder, formsCache]);

  function updateRow(idx, patch) {
    const next = rows.map((r, i) => (i === idx ? { ...r, ...patch } : r));
    onChange(next);
  }

  function addRow(role = 'OPTION', groupMeta = null) {
    const row = emptyRow(role);
    if (groupMeta) {
      row.optionGroupKey = groupMeta.key;
      row.optionGroupLabel = groupMeta.label;
      row.optionGroupSort = String(groupMeta.sort ?? 0);
    }
    onChange([...rows, row]);
  }

  function removeRow(idx) {
    onChange(rows.filter((_, i) => i !== idx));
  }

  const fixedRows = rows
    .map((r, idx) => ({ r, idx }))
    .filter(({ r }) => (r.role || 'OPTION') === 'FIXED');

  const optionGroups = useMemo(() => {
    const map = new Map();
    rows.forEach((r, idx) => {
      if ((r.role || 'OPTION') !== 'OPTION') return;
      const key = r.optionGroupKey || '_ungrouped';
      if (!map.has(key)) {
        map.set(key, {
          key,
          label: r.optionGroupLabel || key,
          sort: Number(r.optionGroupSort) || 0,
          rows: [],
        });
      }
      map.get(key).rows.push({ r, idx });
    });
    return [...map.values()].sort((a, b) => a.sort - b.sort || a.label.localeCompare(b.label));
  }, [rows]);

  const missingDefaultGroups = useMemo(() => {
    if (!builder) return [];
    return optionGroups.filter((g) => g.rows.length > 0 && !g.rows.some(({ r }) => r.isDefault === true));
  }, [builder, optionGroups]);

  function renderRow({ r, idx }, { n, radioGroup = null } = {}) {
    const basePrice = itemPrice(catalogItems, r.childItemId);
    const qty = parseFloat(String(r.qty).replace(',', '.')) || 0;
    const hasRadio = radioGroup != null;
    const childIt = r.childItemId ? findCatalogItem(r.childItemId) : null;
    const childIsKit = childIt?.isKit === true;
    const formsEntry = r.childItemId ? formsCache[r.childItemId] : null;
    const hasForms = formsEntry?.installFormsEnabled === true;
    const formTotal = hasForms
      ? formTotalFromCache(formsCache, r.childItemId, r.childInstallFormId)
      : null;
    const price = formTotal != null ? formTotal : basePrice;
    const sub = price * qty;
    const selectedForm =
      hasForms &&
      (formsEntry.forms.find((f) => f.id === r.childInstallFormId) ||
        formsEntry.forms.find((f) => f.id === formsEntry.defaultFormId) ||
        formsEntry.forms[0]);
    return (
      <li
        key={idx}
        className={
          'catalog-deps-editor__row' +
          (hasRadio ? ' catalog-deps-editor__row--with-default' : '') +
          (childIsKit ? ' catalog-deps-editor__row--nested-kit' : '') +
          (hasForms ? ' catalog-deps-editor__row--with-form' : '')
        }
      >
        <span className="catalog-deps-editor__num mono" title={`#${n}`}>
          {n}
        </span>
        {hasRadio && (
          <label className="catalog-deps-editor__default" title="Opción preseleccionada">
            <input
              type="radio"
              name={`kit-default-${radioGroup}`}
              checked={r.isDefault === true}
              disabled={disabled}
              onChange={() => {
                const next = rows.map((row, i) => ({
                  ...row,
                  isDefault:
                    (row.role || 'OPTION') === 'OPTION' && row.optionGroupKey === radioGroup
                      ? i === idx
                      : row.isDefault,
                }));
                onChange(next);
              }}
            />
          </label>
        )}
        <div className="catalog-deps-editor__pick">
          <SearchableSelect
            className="form-input mono"
            value={r.childItemId}
            onChange={(id) => onPickChild(idx, id)}
            options={options.filter(
              (o) => o.value === r.childItemId || !rows.some((x, i) => i !== idx && x.childItemId === o.value)
            )}
            placeholder="Buscar ítem…"
            emptyLabel="Sin ítems"
            disabled={disabled}
          />
          {childIsKit && (
            <div className="catalog-deps-editor__nested-actions">
              <span className="tag" style={{ fontSize: 9, borderColor: 'var(--violet)', color: 'var(--violet)' }}>
                PF anidado
              </span>
              <button
                type="button"
                className="btn btn-ghost mono"
                style={{ fontSize: 10, padding: '2px 8px' }}
                disabled={!r.childItemId}
                title="Revisar o cambiar opciones predeterminadas del producto final anidado"
                onClick={() => openNestedConfigFor(r.childItemId)}
              >
                Opciones…
              </button>
            </div>
          )}
          {hasForms && (
            <div className="catalog-deps-editor__form-pick" style={{ marginTop: 6 }}>
              <label style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                <span className="muted mono" style={{ fontSize: 10 }}>
                  Forma de instalación
                  {selectedForm ? ` · ${selectedForm.depCount} dep.` : ''}
                </span>
                <select
                  className="form-input mono"
                  style={{ fontSize: 11 }}
                  disabled={disabled}
                  value={r.childInstallFormId || formsEntry.defaultFormId || ''}
                  onChange={(e) => updateRow(idx, { childInstallFormId: e.target.value })}
                  onFocus={() => loadFormsFor(r.childItemId)}
                >
                  {formsEntry.forms.map((f) => (
                    <option key={f.id} value={f.id}>
                      {f.code}
                      {f.isDefault ? ' (predet.)' : ''} — {formatUsd(f.total)}
                    </option>
                  ))}
                </select>
              </label>
            </div>
          )}
        </div>
        <label className="catalog-deps-editor__cell catalog-deps-editor__cell--qty">
          <span className="catalog-deps-editor__cell-lbl muted">Cant.</span>
          <input
            type="number"
            min="0.001"
            step="any"
            className="form-input mono"
            value={r.qty}
            disabled={disabled}
            aria-label={`Cantidad #${n}`}
            onChange={(e) => updateRow(idx, { qty: e.target.value })}
          />
        </label>
        <div
          className="catalog-deps-editor__cell catalog-deps-editor__cell--price mono"
          title={hasForms ? 'Precio forma (ítem + dependencias)' : 'Precio unitario'}
        >
          <span className="catalog-deps-editor__cell-lbl muted">P. unit.</span>
          <span className="catalog-deps-editor__cell-val">
            {r.childItemId
              ? childIsKit && childIt?.unitPriceMin != null && childIt?.unitPrice != null
                ? `${formatUsd(childIt.unitPriceMin)}–${formatUsd(childIt.unitPrice)}`
                : formatUsd(price)
              : '—'}
          </span>
        </div>
        <div className="catalog-deps-editor__cell catalog-deps-editor__cell--price mono" title="Subtotal">
          <span className="catalog-deps-editor__cell-lbl muted">Subtotal</span>
          <span className="catalog-deps-editor__cell-val">{r.childItemId ? formatUsd(sub) : '—'}</span>
        </div>
        {!disabled ? (
          <button
            type="button"
            className="btn-link btn-link--danger mono catalog-deps-editor__remove"
            title="Quitar"
            onClick={() => removeRow(idx)}
          >
            Quitar
          </button>
        ) : (
          <span className="catalog-deps-editor__remove-spacer" aria-hidden />
        )}
      </li>
    );
  }

  const nestedModal = (
    <CatalogNestedKitConfigModal
      open={!!nestedConfig}
      nestedItem={nestedConfig}
      disabled={disabled}
      onClose={() => setNestedConfig(null)}
      onSaved={() => {
        setNestedConfig(null);
        onNestedKitConfigured?.();
      }}
    />
  );

  if (!builder) {
    return (
      <>
        <div className="catalog-deps-editor">
          <div className="catalog-deps-editor__head">
            <span className="fg-lbl">Dependencias (componentes)</span>
            <span className="muted mono" style={{ fontSize: 11 }}>
              {kitMode
                ? 'Opcionales en presupuesto · se puede elegir una o todas'
                : 'Opcional · cantidad por unidad del ítem principal'}
            </span>
          </div>
          {kitMode && rangePreview && rows.some((r) => r.childItemId) && (
            <p className="catalog-deps-editor__range mono">
              Precio estimado: {formatKitPriceRange(rangePreview.min, rangePreview.max)}
              {rangePreview.priceDisplay === 'RANGE' ? ' (mín. una opción → todas)' : ''}
            </p>
          )}
          {rows.length === 0 ? (
            <p className="muted mono catalog-deps-editor__empty">
              Sin dependencias. Al agregar este ítem al presupuesto solo se incluirá el ítem principal.
            </p>
          ) : (
            <div className="catalog-deps-editor__list-scroll">
              <ul className="catalog-deps-editor__list">
                {rows.map((r, idx) => renderRow({ r, idx }, { n: idx + 1 }))}
              </ul>
            </div>
          )}
          {!disabled && (
            <button
              type="button"
              className="btn btn-ghost mono catalog-deps-editor__add"
              onClick={() => addRow('OPTION')}
            >
              + Agregar dependencia
            </button>
          )}
        </div>
        {nestedModal}
      </>
    );
  }

  return (
    <>
    <div className="catalog-deps-editor">
      <div className="catalog-deps-editor__head">
        <span className="fg-lbl">Configuración del producto final</span>
        <span className="muted mono" style={{ fontSize: 11 }}>
          Por defecto todo es fijo; cree grupos solo si hay alternativas excluyentes
        </span>
      </div>
      {rangePreview && rows.some((r) => r.childItemId) && (
        <p className="catalog-deps-editor__range mono">
          Precio estimado: {formatKitPriceRange(rangePreview.min, rangePreview.max)}
          {rangePreview.priceDisplay === 'RANGE' ? ' (rango incl. PF anidados)' : ''}
        </p>
      )}
      {missingDefaultGroups.length > 0 && (
        <p className="muted mono" style={{ fontSize: 11, color: 'var(--amber)', margin: '0 0 8px' }}>
          Sin opción predeterminada en:{' '}
          {missingDefaultGroups.map((g) => g.label || g.key).join(', ')}. Se usará la primera al cotizar.
        </p>
      )}

      <div className="catalog-deps-editor__section">
        <div className="catalog-deps-editor__head">
          <span className="fg-lbl" style={{ color: 'var(--amber)' }}>
            Equipos fijos
          </span>
          <span className="muted mono" style={{ fontSize: 11 }}>
            Siempre incluidos en el presupuesto
          </span>
        </div>
        {fixedRows.length === 0 ? (
          <p className="muted mono catalog-deps-editor__empty">Sin ítems fijos.</p>
        ) : (
          <div className="catalog-deps-editor__list-scroll">
            <ul className="catalog-deps-editor__list">
              {fixedRows.map((entry, i) => renderRow(entry, { n: i + 1 }))}
            </ul>
          </div>
        )}
        {!disabled && (
          <button
            type="button"
            className="btn btn-ghost mono catalog-deps-editor__add"
            onClick={() => addRow('FIXED')}
          >
            + Agregar fijo
          </button>
        )}
      </div>

      <div className="catalog-deps-editor__section catalog-deps-editor__section--groups">
        <div className="catalog-deps-editor__head">
          <span className="fg-lbl" style={{ color: 'var(--violet)' }}>
            Grupos de opción
          </span>
          <span className="muted mono" style={{ fontSize: 11 }}>
            El comercial elige una opción por grupo
          </span>
        </div>
        {optionGroups.length === 0 ? (
          <p className="muted mono catalog-deps-editor__empty">
            Sin grupos (todo queda en fijos). Agregue un grupo solo si el comercial debe elegir entre
            alternativas.
          </p>
        ) : (
          optionGroups.map((g) => (
            <div key={g.key} className="catalog-deps-editor__group">
              <div className="catalog-deps-editor__group-head">
                <input
                  className="form-input mono catalog-deps-editor__group-name"
                  value={g.label === '_ungrouped' ? '' : g.label}
                  disabled={disabled}
                  placeholder="Nombre del grupo (ej. MEMORIA RAM)"
                  onChange={(e) => {
                    const label = e.target.value;
                    const next = rows.map((row) =>
                      row.optionGroupKey === g.key ? { ...row, optionGroupLabel: label } : row
                    );
                    onChange(next);
                  }}
                />
                <span className="muted mono catalog-deps-editor__group-meta">
                  radio · 1 de {g.rows.length}
                </span>
              </div>
              <div className="catalog-deps-editor__list-scroll">
                <ul className="catalog-deps-editor__list">
                  {g.rows.map((entry, i) => renderRow(entry, { n: i + 1, radioGroup: g.key }))}
                </ul>
              </div>
              {!disabled && (
                <button
                  type="button"
                  className="btn btn-ghost mono catalog-deps-editor__add"
                  onClick={() =>
                    addRow('OPTION', {
                      key: g.key,
                      label: g.label === '_ungrouped' ? 'Grupo' : g.label,
                      sort: g.sort,
                    })
                  }
                >
                  + Opción en este grupo
                </button>
              )}
            </div>
          ))
        )}
        {!disabled && (
          <button
            type="button"
            className="btn btn-ghost mono catalog-deps-editor__add"
            onClick={() => {
              const g = emptyGroup();
              addRow('OPTION', { key: g.key, label: g.label, sort: optionGroups.length });
            }}
          >
            + Agregar grupo de opciones
          </button>
        )}
      </div>
    </div>
    {nestedModal}
    </>
  );
}
