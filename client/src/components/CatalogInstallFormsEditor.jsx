import React, { useMemo } from 'react';
import { SearchableSelect } from './SearchableSelect';

function emptyDep() {
  return { childItemId: '', qty: '1' };
}

function emptyForm(n = 1) {
  return {
    code: `FORMA${n}`,
    label: `Forma ${n}`,
    sortOrder: String(n - 1),
    isDefault: n === 1,
    active: true,
    dependencies: [emptyDep()],
  };
}

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

/** Editor de formas de instalación + deps por forma (modo check ON). */
export function CatalogInstallFormsEditor({
  excludeItemId,
  catalogItems = [],
  forms = [],
  onChange,
  disabled = false,
}) {
  const list = forms?.length ? forms : [];

  const baseOptions = useMemo(() => {
    return (catalogItems || [])
      .filter((it) => it.active !== false && it.id !== excludeItemId && it.isKit !== true)
      .map((it) => ({
        value: it.id,
        label: `${it.codigo} — ${it.descripcion}`,
        searchText: [it.codigo, it.descripcion, it.categoryNombre].filter(Boolean).join(' '),
        unitPrice: Number(it.unitPrice) || 0,
      }));
  }, [catalogItems, excludeItemId]);

  function updateForm(idx, patch) {
    onChange(list.map((f, i) => (i === idx ? { ...f, ...patch } : f)));
  }

  function setDefault(idx) {
    onChange(list.map((f, i) => ({ ...f, isDefault: i === idx })));
  }

  function addForm() {
    const n = list.length + 1;
    const next = emptyForm(n);
    if (!list.length) next.isDefault = true;
    onChange([...list, next]);
  }

  function removeForm(idx) {
    const next = list.filter((_, i) => i !== idx);
    if (next.length && !next.some((f) => f.isDefault)) next[0].isDefault = true;
    onChange(next);
  }

  function updateDep(formIdx, depIdx, patch) {
    const form = list[formIdx];
    const deps = (form.dependencies || []).map((d, i) => (i === depIdx ? { ...d, ...patch } : d));
    updateForm(formIdx, { dependencies: deps });
  }

  function addDep(formIdx) {
    const form = list[formIdx];
    updateForm(formIdx, { dependencies: [...(form.dependencies || []), emptyDep()] });
  }

  function removeDep(formIdx, depIdx) {
    const form = list[formIdx];
    updateForm(formIdx, {
      dependencies: (form.dependencies || []).filter((_, i) => i !== depIdx),
    });
  }

  return (
    <div className="catalog-install-forms">
      <div className="catalog-deps-editor__head" style={{ marginBottom: 10 }}>
        <span className="fg-lbl">Formas de instalación</span>
        {!disabled && (
          <button type="button" className="btn btn-ghost mono" style={{ fontSize: 11 }} onClick={addForm}>
            + Forma
          </button>
        )}
      </div>
      <p className="muted mono" style={{ fontSize: 11, marginBottom: 12, lineHeight: 1.4 }}>
        Cada forma define un paquete fijo de consumibles. El mismo ítem puede tener distintas qty según la forma
        (p. ej. ISO / MARCO / LATERAL). Una forma debe estar marcada como predeterminada.
      </p>
      {!list.length && (
        <p className="muted" style={{ fontSize: 12 }}>
          No hay formas. Agregue al menos una.
        </p>
      )}
      {list.map((form, fi) => {
        const deps = form.dependencies || [];
        const usedInForm = new Set(deps.map((d) => d.childItemId).filter(Boolean));
        return (
          <div
            key={fi}
            className="catalog-install-forms__card"
            style={{
              border: '1px solid var(--border-dim)',
              borderRadius: 6,
              padding: 12,
              marginBottom: 12,
              background: 'var(--card)',
            }}
          >
            <div className="form-grid" style={{ marginBottom: 8 }}>
              <label>
                <span className="fg-lbl">Código *</span>
                <input
                  className="form-input mono"
                  value={form.code}
                  disabled={disabled}
                  onChange={(e) => updateForm(fi, { code: e.target.value.toUpperCase() })}
                  placeholder="ISO"
                />
              </label>
              <label>
                <span className="fg-lbl">Etiqueta</span>
                <input
                  className="form-input"
                  value={form.label}
                  disabled={disabled}
                  onChange={(e) => updateForm(fi, { label: e.target.value })}
                  placeholder="Instalación ISO"
                />
              </label>
            </div>
            <div style={{ display: 'flex', gap: 16, alignItems: 'center', marginBottom: 10 }}>
              <label className="chk-row" style={{ margin: 0 }}>
                <input
                  type="radio"
                  name="install-form-default"
                  checked={form.isDefault === true}
                  disabled={disabled}
                  onChange={() => setDefault(fi)}
                />
                <span>Predeterminada</span>
              </label>
              {!disabled && (
                <button
                  type="button"
                  className="btn-link btn-link--danger mono"
                  style={{ fontSize: 11 }}
                  onClick={() => removeForm(fi)}
                >
                  Quitar forma
                </button>
              )}
            </div>
            <ul className="catalog-deps-editor__list" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
              {deps.map((d, di) => {
                const it = (catalogItems || []).find((x) => x.id === d.childItemId);
                const price = Number(it?.unitPrice) || 0;
                const qty = parseFloat(String(d.qty).replace(',', '.')) || 0;
                return (
                  <li
                    key={di}
                    className="catalog-deps-editor__row"
                    style={{ display: 'grid', gridTemplateColumns: '1fr 90px 90px auto', gap: 8, marginBottom: 6 }}
                  >
                    <SearchableSelect
                      className="form-input mono"
                      value={d.childItemId}
                      onChange={(id) => updateDep(fi, di, { childItemId: id })}
                      options={baseOptions.filter(
                        (o) => o.value === d.childItemId || !usedInForm.has(o.value)
                      )}
                      placeholder="Consumible…"
                      emptyLabel="Sin ítems"
                      disabled={disabled}
                    />
                    <input
                      type="number"
                      min="0.001"
                      step="any"
                      className="form-input mono"
                      value={d.qty}
                      disabled={disabled}
                      aria-label="Cantidad por unidad principal"
                      onChange={(e) => updateDep(fi, di, { qty: e.target.value })}
                    />
                    <span className="mono" style={{ fontSize: 12, alignSelf: 'center' }}>
                      {d.childItemId ? formatUsd(price * qty) : '—'}
                    </span>
                    {!disabled && (
                      <button
                        type="button"
                        className="btn-link btn-link--danger mono"
                        style={{ fontSize: 10 }}
                        onClick={() => removeDep(fi, di)}
                      >
                        Quitar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
            {!disabled && (
              <button
                type="button"
                className="btn btn-ghost mono"
                style={{ fontSize: 11, marginTop: 6 }}
                onClick={() => addDep(fi)}
              >
                + Dependencia
              </button>
            )}
          </div>
        );
      })}
    </div>
  );
}

export { emptyForm as emptyInstallForm };
