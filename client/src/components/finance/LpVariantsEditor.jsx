import React from 'react';
import {
  DEFAULT_FINANCE_PARAMS,
  LP_PLAZO_OPTIONS,
  LP_VARIANT_PARAM_KEYS,
} from '@shared/finance-engine.js';

const VARIANT_FIELDS = [
  { key: 'lpVida', label: 'Vida útil (meses)', step: 1 },
  { key: 'lpTeaBanco', label: 'TEA banco %', step: 0.1 },
  { key: 'lpMargen', label: 'Margen ZGROUP %', step: 0.5 },
  { key: 'lpOp', label: 'Gtos. op. %', step: 0.5 },
  { key: 'lpForm', label: 'Formalización USD', step: 1 },
  { key: 'lpPostPct', label: 'Renta post % F1', step: 1 },
  { key: 'lpFondoRep', label: 'Fondo rep. %', step: 0.5 },
];

function newVariantId() {
  return `lp-var-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

function blankVariant(base) {
  const out = {
    id: newVariantId(),
    label: '',
    plazos: [],
  };
  for (const k of LP_VARIANT_PARAM_KEYS) {
    out[k] = base?.[k] ?? DEFAULT_FINANCE_PARAMS[k];
  }
  return out;
}

/**
 * Admin: variantes de parámetros LP por plazos concretos.
 * Por defecto desactivado → una sola config base para todos los plazos.
 */
export function LpVariantsEditor({ params, onChange, disabled }) {
  const enabled = params?.lpVariantsEnabled === true;
  const variants = Array.isArray(params?.lpVariants) ? params.lpVariants : [];

  function setEnabled(on) {
    onChange({
      lpVariantsEnabled: on,
      lpVariants: on && variants.length === 0 ? [blankVariant(params)] : variants,
    });
  }

  function updateVariant(id, patch) {
    onChange({
      lpVariants: variants.map((v) => (v.id === id ? { ...v, ...patch } : v)),
    });
  }

  function togglePlazo(id, months, checked) {
    const v = variants.find((x) => x.id === id);
    if (!v) return;
    const set = new Set((v.plazos || []).map(Number));
    if (checked) set.add(months);
    else set.delete(months);
    updateVariant(id, { plazos: [...set].sort((a, b) => a - b) });
  }

  function removeVariant(id) {
    onChange({ lpVariants: variants.filter((v) => v.id !== id) });
  }

  function addVariant() {
    onChange({ lpVariants: [...variants, blankVariant(params)] });
  }

  return (
    <div className="lp-variants">
      <label className="fin-check lp-variants__enable">
        <input
          type="checkbox"
          checked={enabled}
          disabled={disabled}
          onChange={(e) => setEnabled(e.target.checked)}
        />
        Variantes de parámetros LP por plazo
      </label>
      <p className="muted mono lp-variants__hint">
        Sin variantes: la configuración base aplica a todos los plazos (12–48). Con variantes,
        cada grupo de plazos puede usar TEA, margen, GOP, etc. distintos; los plazos sin match
        siguen con la config base.
      </p>
      {enabled && (
        <div className="lp-variants__list">
          {variants.map((v, idx) => (
            <div key={v.id || idx} className="lp-variants__card">
              <div className="lp-variants__card-hdr">
                <input
                  type="text"
                  className="form-input mono"
                  placeholder={`Variante ${idx + 1}`}
                  value={v.label || ''}
                  disabled={disabled}
                  onChange={(e) => updateVariant(v.id, { label: e.target.value })}
                />
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  disabled={disabled}
                  onClick={() => removeVariant(v.id)}
                >
                  Quitar
                </button>
              </div>
              <div className="lp-variants__plazos">
                <span className="fin-param__label">Plazos</span>
                <div className="lp-variants__plazos-row">
                  {LP_PLAZO_OPTIONS.map((m) => {
                    const on = (v.plazos || []).map(Number).includes(m);
                    return (
                      <label key={m} className="fin-check lp-variants__plazo">
                        <input
                          type="checkbox"
                          checked={on}
                          disabled={disabled}
                          onChange={(e) => togglePlazo(v.id, m, e.target.checked)}
                        />
                        {m}m
                      </label>
                    );
                  })}
                </div>
              </div>
              <div className="fin-grid fin-grid--3">
                {VARIANT_FIELDS.map((f) => (
                  <label key={f.key} className="fin-param">
                    <span className="fin-param__label">{f.label}</span>
                    <input
                      type="number"
                      step={f.step}
                      className="form-input mono fin-input-lg"
                      value={v[f.key] ?? ''}
                      disabled={disabled}
                      onChange={(e) =>
                        updateVariant(v.id, { [f.key]: parseFloat(e.target.value) || 0 })
                      }
                    />
                  </label>
                ))}
              </div>
            </div>
          ))}
          <button type="button" className="btn btn-secondary btn-sm" disabled={disabled} onClick={addVariant}>
            + Añadir variante
          </button>
        </div>
      )}
    </div>
  );
}
