import React, { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api';
import {
  mergeFinanceParams,
  CP_PLAZO_OPTIONS,
  LP_PLAZO_OPTIONS,
} from '@shared/finance-engine.js';
import { LpVariantsEditor } from '../components/finance/LpVariantsEditor';

const MARKETS = ['NACIONAL', 'INTERNACIONAL'];

/** Secciones por módulo: campos compactos en grilla, enable como cabecera. */
const SECTIONS = [
  {
    id: 'm1',
    title: 'M1 · Venta directa',
    tone: 'cyan',
    fields: [
      {
        key: 'adjType',
        label: 'Tipo de ajuste',
        type: 'select',
        options: [
          { value: 'margin', label: 'margen' },
          { value: 'discount', label: 'descuento' },
        ],
      },
      { key: 'adjPct', label: '% margen / descuento', type: 'number', step: 0.5 },
    ],
  },
  {
    id: 'cp',
    title: 'M2 · Corto plazo',
    tone: 'amber',
    enableKey: 'enableCp',
    fields: [
      {
        key: 'cpPlazo',
        label: 'Plazo contrato (meses)',
        type: 'select',
        options: CP_PLAZO_OPTIONS.map((m) => ({ value: String(m), label: `${m} meses` })),
      },
      { key: 'cpVida', label: 'Vida útil (meses)', type: 'number' },
      { key: 'cpOp', label: 'Gtos. op. %', type: 'number', step: 0.5 },
      { key: 'cpRoa', label: 'ROA %', type: 'number', step: 0.5 },
      { key: 'cpPeMaxPct', label: 'Máx. recuperación %', type: 'number', step: 1 },
      { key: 'cpMerma', label: 'Merma %', type: 'number', step: 0.5 },
    ],
  },
  {
    id: 'lp',
    title: 'M3 · Largo plazo',
    tone: 'green',
    enableKey: 'enableLp',
    fields: [
      {
        key: 'lpN',
        label: 'Plazo préstamo (meses)',
        type: 'select',
        options: LP_PLAZO_OPTIONS.map((m) => ({ value: String(m), label: `${m} meses` })),
      },
      { key: 'lpNContrato', label: 'Plazo contrato (meses)', type: 'number' },
      { key: 'lpVida', label: 'Vida útil (meses)', type: 'number' },
      { key: 'lpTeaBanco', label: 'TEA banco %', type: 'number', step: 0.1 },
      { key: 'lpMargen', label: 'Margen ZGROUP %', type: 'number', step: 0.5 },
      { key: 'lpOp', label: 'Gtos. op. %', type: 'number', step: 0.5 },
      { key: 'lpForm', label: 'Formalización USD', type: 'number', step: 1 },
      { key: 'lpPostPct', label: 'Renta post % F1', type: 'number', step: 1 },
      { key: 'lpFondoRep', label: 'Fondo rep. %', type: 'number', step: 0.5 },
    ],
  },
  {
    id: 'est',
    title: 'M4 · Estacionalidad',
    tone: 'violet',
    enableKey: 'enableEst',
    fields: [
      { key: 'estOp', label: 'Meses operativos', type: 'number' },
      { key: 'estSb', label: 'Meses standby', type: 'number' },
    ],
  },
  {
    id: 'm5',
    title: 'M5 · Panel gerencial',
    tone: 'panel',
    fields: [{ key: 'cmpPeriod', label: 'Horizonte (meses)', type: 'number' }],
  },
];

function normalizeByMarket(raw) {
  const shared = raw && typeof raw === 'object' ? raw : {};
  const nacional = mergeFinanceParams(shared.NACIONAL || shared);
  const internacional = mergeFinanceParams(shared.INTERNACIONAL || shared.NACIONAL || shared);
  return {
    NACIONAL: nacional,
    INTERNACIONAL: internacional,
  };
}

function FieldControl({ field, value, onChange }) {
  if (field.type === 'select') {
    const isNumeric = field.key === 'cpPlazo' || field.key === 'lpN';
    return (
      <select
        className="form-input mono"
        value={value != null && value !== '' ? String(value) : field.options[0]?.value || 'margin'}
        onChange={(e) =>
          onChange(isNumeric ? parseInt(e.target.value, 10) || 0 : e.target.value)
        }
      >
        {field.options.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    );
  }
  return (
    <input
      type="number"
      step={field.step || 1}
      className="form-input mono"
      value={value ?? ''}
      onChange={(e) => onChange(parseFloat(e.target.value) || 0)}
    />
  );
}

function MarketPanel({ market, values, onPatch }) {
  return (
    <section className="fin-defaults-market">
      <header className="fin-defaults-market__hdr">
        <span className="fin-defaults-market__badge mono">{market === 'NACIONAL' ? 'NAT' : 'INTL'}</span>
        <h2 className="fin-defaults-market__title">{market}</h2>
      </header>

      <div className="fin-defaults-sections">
        {SECTIONS.map((sec) => {
          const enabled = !sec.enableKey || values?.[sec.enableKey] !== false;
          return (
            <div
              key={sec.id}
              className={`fin-defaults-sec fin-defaults-sec--${sec.tone}${
                sec.enableKey && !enabled ? ' fin-defaults-sec--off' : ''
              }`}
            >
              <div className="fin-defaults-sec__hdr">
                {sec.enableKey ? (
                  <label className="fin-defaults-sec__enable">
                    <input
                      type="checkbox"
                      checked={enabled}
                      onChange={(e) => onPatch({ [sec.enableKey]: e.target.checked })}
                    />
                    <span className="fin-defaults-sec__title">{sec.title}</span>
                  </label>
                ) : (
                  <span className="fin-defaults-sec__title">{sec.title}</span>
                )}
              </div>
              <div className="fin-defaults-sec__body">
                <div
                  className={`fin-grid fin-grid--3${
                    sec.fields.length <= 2 ? ' fin-grid--defaults-2' : ''
                  }`}
                >
                  {sec.fields.map((f) => (
                    <label key={f.key} className="fin-param">
                      <span className="fin-param__label">{f.label}</span>
                      <FieldControl
                        field={f}
                        value={values?.[f.key]}
                        onChange={(v) => onPatch({ [f.key]: v })}
                      />
                    </label>
                  ))}
                </div>
                {sec.id === 'lp' && (
                  <LpVariantsEditor
                    params={values}
                    onChange={(next) => onPatch(next)}
                  />
                )}
              </div>
            </div>
          );
        })}
      </div>
    </section>
  );
}

export function FinanceDefaultsPage() {
  const [form, setForm] = useState(() => normalizeByMarket({}));
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);

  const load = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const data = await api.get('/api/settings/finance-defaults');
      setForm(normalizeByMarket(data || {}));
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  async function save(e) {
    e.preventDefault();
    setBusy(true);
    setErr(null);
    setMsg(null);
    try {
      const payload = {
        NACIONAL: mergeFinanceParams(form.NACIONAL || {}),
        INTERNACIONAL: mergeFinanceParams(form.INTERNACIONAL || {}),
      };
      const data = await api.put('/api/settings/finance-defaults', payload);
      setForm(normalizeByMarket(data || payload));
      setMsg('Predeterminados guardados. Los proyectos nuevos los copian al crearse.');
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setBusy(false);
    }
  }

  function patchMarket(market, next) {
    setForm((prev) => ({
      ...prev,
      [market]: {
        ...(prev[market] || {}),
        ...next,
      },
    }));
  }

  return (
    <section className="view-active">
      <div className="page-header">
        <h1 className="page-title">Parámetros financieros predeterminados</h1>
        <p className="page-sub muted">
          Solo admin y superusuario. Cada proyecto nuevo copia la configuración de su mercado
          (`NACIONAL` o `INTERNACIONAL`). Comercial y semiadmin solo editan el plazo en cada
          cotización; pueden definir variantes LP por plazos (p. ej. 12–18 vs 24–30).
        </p>
      </div>
      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}
      {msg && (
        <div className="banner banner--ok mono" style={{ marginBottom: 12 }}>
          {msg}
        </div>
      )}
      {loading ? (
        <p className="muted mono">Cargando…</p>
      ) : (
        <form className="panel fin-defaults" onSubmit={save}>
          <div className="fin-defaults-markets">
            {MARKETS.map((market) => (
              <MarketPanel
                key={market}
                market={market}
                values={form[market]}
                onPatch={(next) => patchMarket(market, next)}
              />
            ))}
          </div>
          <div className="fin-defaults-actions">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Guardando…' : 'Guardar predeterminados'}
            </button>
          </div>
        </form>
      )}
    </section>
  );
}
