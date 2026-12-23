import React, { useCallback, useMemo, useState } from 'react';
import {
  computeFinance,
  mergeFinanceParams,
  CP_PLAZO_OPTIONS,
  LP_PLAZO_OPTIONS,
} from '@shared/finance-engine.js';
import { LpVariantsEditor } from './LpVariantsEditor';

function formatUsd(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD' }).format(n);
}

function formatPen(n) {
  if (n == null || Number.isNaN(n)) return '—';
  return new Intl.NumberFormat('es-PE', { style: 'currency', currency: 'PEN' }).format(n);
}

/** USD base del motor; PEN = nUsd * tc (referencial). */
function formatDisplay(nUsd, displayCurrency, tc) {
  if (nUsd == null || Number.isNaN(nUsd)) return '—';
  const tcN = Number(tc) > 0 ? Number(tc) : 3.75;
  if (displayCurrency === 'PEN') return formatPen(nUsd * tcN);
  return formatUsd(nUsd);
}

/** Etiqueta + texto explicativo + control (UX módulos financieros) */
function FinParam({ label, hint, children }) {
  return (
    <label className="fin-param">
      <span className="fin-param__label">{label}</span>
      {hint ? <p className="fin-param__hint">{hint}</p> : null}
      {children}
    </label>
  );
}

const HINT = {
  adjPct:
    'Porcentaje aplicado solo sobre líneas con checkbox «Ajuste» ✓ en el presupuesto: en modo «Margen» se suma; en «Descuento» se resta. Las líneas sin ✓ quedan exentas.',
  cpPlazo:
    'Duración del contrato de arriendo en corto plazo (meses). Reparte merma y consumibles en el tiempo y fija el horizonte de la cuota CP.',
  cpVida:
    'Meses en los que se deprecia el activo en CP. A mayor vida útil, menor depreciación mensual y suele bajar la renta.',
  cpOp:
    'Gastos operativos anuales expresados como % del valor de venta. Se convierten a costo mensual fijo en el modelo.',
  cpRoa:
    'ROA anual base mínimo. Si el punto de equilibrio supera el máximo permitido, el sistema eleva este ROA hasta cumplir el objetivo sin bajar del valor base.',
  cpPeMaxPct:
    'Margen máximo sobre el plazo del contrato para recuperar la inversión. Ej.: 50% con contrato 6 meses obliga a recuperar en máximo 9 meses.',
  cpMerma:
    'Pérdida de valor por montaje / desmontaje repartida en el plazo del contrato (sobre el valor de venta).',
  lpVida:
    'Vida útil contable del equipo en largo plazo (meses). Se usa para umbrales (p. ej. fondo reposición) y contexto del contrato.',
  lpN:
    'Plazo del préstamo bancario en meses (sistema francés): define cuotas banco/cliente hasta liquidación.',
  lpNContrato:
    'Duración total del contrato con el cliente (≥ plazo préstamo). Después del préstamo sigue la fase F2 con otra renta.',
  lpTeaBanco:
    'Tasa Efectiva Anual del financiamiento bancario. Entra en la cuota del préstamo (sistema francés).',
  lpMargen:
    'Modelo Cost-Plus (v12): porcentaje sobre el costo base (cuota banco + gastos op.). A mayor plazo de préstamo, la cuota bancaria baja y, con ello, la renta al cliente; el margen % se aplica sobre ese costo base.',
  lpOp:
    'Gastos operativos anualizados sobre el valor de venta, convertidos a costo mensual en LP (como en CP).',
  lpForm:
    'Gastos únicos de formalización (USD) que capitalizan el monto financiado al inicio del préstamo.',
  lpPostPct:
    'Tras pagar el préstamo, la renta F2 se expresa como porcentaje de la renta de Fase 1.',
  lpFondoRep:
    'Porcentaje anual sobre el activo para fondo de reposición cuando el contrato supera el umbral de vida útil.',
  estOp:
    'Meses al año con operación a plena renta de referencia (estacionalidad M4).',
  estSb:
    'Meses al año en régimen standby (menor ingreso); el % de ajuste aplica sobre la renta de referencia.',
  estSeguro:
    'Costo de seguro anual como porcentaje del valor de venta (referencia de costo fijo).',
  estSbPct:
    'Porcentaje de la renta F1 que se aplica como ingreso en meses standby (regla operativa del modelo).',
  cmpPeriod:
    'Cantidad de meses para acumular utilidades CP vs LP y emitir el veredicto comparativo (M5 y PDF Gerencia).',
};

function FinRecoveryChart({ curve, paybackTarget, fmt, title = 'Recuperación acumulada' }) {
  if (!curve?.length) return null;
  const w = 300;
  const h = 100;
  const pad = 12;
  const maxY = Math.max(paybackTarget || 0, ...curve.map((p) => p.cumUtil), 1);
  const toX = (i) => pad + (i / Math.max(curve.length - 1, 1)) * (w - pad * 2);
  const toY = (v) => h - pad - (v / maxY) * (h - pad * 2);
  const linePts = curve.map((p, i) => `${toX(i)},${toY(p.cumUtil)}`).join(' ');
  const last = curve[curve.length - 1];
  const paybackY = paybackTarget > 0 ? toY(paybackTarget) : null;

  return (
    <div className="fin-recovery-chart">
      <div className="fin-recovery-chart__hdr mono">
        <span>{title}</span>
        <span className="muted">
          m{curve.length} · acum. {fmt(last.cumUtil)}
        </span>
      </div>
      <svg viewBox={`0 0 ${w} ${h}`} className="fin-recovery-chart__svg" role="img" aria-label={title}>
        {paybackY != null && (
          <line
            x1={pad}
            y1={paybackY}
            x2={w - pad}
            y2={paybackY}
            stroke="var(--amber)"
            strokeWidth="1"
            strokeDasharray="4 3"
            opacity="0.7"
          />
        )}
        <polyline fill="none" stroke="var(--cyan)" strokeWidth="2" points={linePts} />
        <polyline
          fill="url(#finRecoveryFill)"
          stroke="none"
          points={`${pad},${h - pad} ${linePts} ${toX(curve.length - 1)},${h - pad}`}
          opacity="0.15"
        />
        <defs>
          <linearGradient id="finRecoveryFill" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor="var(--cyan)" />
            <stop offset="100%" stopColor="transparent" />
          </linearGradient>
        </defs>
      </svg>
      {paybackTarget > 0 && (
        <p className="fin-recovery-chart__legend mono muted">
          Línea ámbar: inversión venta {fmt(paybackTarget)}
        </p>
      )}
    </div>
  );
}

/** Panel derecho estilo zgroup-cotizaciones-v10-final.html (mod-hdr + mod-badge + colores por módulo). */
function ModSection({ modId, badgeNum, tone, title, titleExtra, headerRight, open, onToggle, children, disabled }) {
  return (
    <div className={`fin-mod ${disabled ? 'fin-mod--off' : ''} fin-mod--tone-${tone}`}>
      <button
        type="button"
        className="fin-mod-hdr"
        onClick={() => onToggle(modId)}
        aria-expanded={open}
      >
        <div className={`fin-mod-badge fin-mod-badge--${tone}`}>
          <span>{badgeNum}</span>
        </div>
        <div className="fin-mod-hdr-titles">
          <span className="fin-mod-title">{title}</span>
          {titleExtra ? <span className="fin-mod-title-extra mono">{titleExtra}</span> : null}
        </div>
        {headerRight ? <span className="fin-mod-hdr-val mono">{headerRight}</span> : null}
        <span className="fin-mod-chev">{open ? '▼' : '▶'}</span>
      </button>
      {open && <div className="fin-mod-body">{children}</div>}
    </div>
  );
}

function M1AdjEditor({ p, m1, patch, disabled }) {
  return (
    <div className="fin-m1-editor">
      <div className="fin-row fin-row--modes" role="group" aria-label="Tipo de ajuste M1">
        <button
          type="button"
          className={`fin-pill fin-pill--mode${m1.adjType === 'margin' ? ' fin-pill--on' : ''}`}
          disabled={disabled}
          onClick={() => patch({ adjType: 'margin' })}
        >
          Margen seguridad
        </button>
        <button
          type="button"
          className={`fin-pill fin-pill--mode${m1.adjType === 'discount' ? ' fin-pill--on' : ''}`}
          disabled={disabled}
          onClick={() => patch({ adjType: 'discount' })}
        >
          Descuento
        </button>
      </div>
      <div className="fin-grid fin-grid--m1">
        <FinParam
          label={m1.adjType === 'margin' ? 'Margen (+) %' : 'Descuento (−) %'}
          hint={HINT.adjPct}
        >
          <input
            type="number"
            step="0.5"
            min="0"
            max="100"
            className="form-input mono fin-input-lg fin-m1-pct-input"
            disabled={disabled}
            value={p.adjPct ?? 0}
            onChange={(e) => patch({ adjPct: parseFloat(e.target.value) || 0 })}
          />
        </FinParam>
      </div>
    </div>
  );
}

function FinCurrencyBar({ displayCurrency, onDisplayCurrency, tc, onTcChange, disabled }) {
  const pen = displayCurrency === 'PEN';
  return (
    <div className="fin-cur-bar">
      <span className="fin-cur-bar__hint mono">Vista importes</span>
      <div className="fin-cur-bar__inner">
        <button
          type="button"
          className={`fin-cur-btn ${!pen ? 'fin-cur-btn--on' : ''}`}
          disabled={disabled}
          onClick={() => onDisplayCurrency('USD')}
        >
          USD $
        </button>
        <span className="fin-cur-sep">|</span>
        <button
          type="button"
          className={`fin-cur-btn ${pen ? 'fin-cur-btn--on' : ''}`}
          disabled={disabled}
          onClick={() => onDisplayCurrency('PEN')}
        >
          PEN S/
        </button>
        {pen && (
          <div className="fin-tc-row">
            <span className="mono fin-tc-lbl">T.C.</span>
            <input
              type="number"
              min="1"
              step="0.01"
              className="fin-tc-input mono"
              disabled={disabled}
              value={tc}
              onChange={(e) => onTcChange(parseFloat(e.target.value) || 0)}
            />
            <span className="fin-tc-unit mono">PEN/USD</span>
          </div>
        )}
      </div>
    </div>
  );
}

export function FinanceModules({
  baseLista,
  baseActivos,
  baseConsumibles,
  baseListaAdj,
  baseListaExempt,
  baseActivosAdj,
  baseActivosExempt,
  baseConsumiblesAdj,
  baseConsumiblesExempt,
  financeParams,
  onFinanceParamsChange,
  viewerMode,
  commercialModules = null,
  commercialAllowed = null,
  commercialM1Locked = false,
  tc: tcProp,
  onTcChange,
  financeEditableKeys = null,
  finPanelClassName = '',
  financeDirty = false,
  financeSaving = false,
  onSaveFinance = null,
}) {
  const p = useMemo(() => mergeFinanceParams(financeParams), [financeParams]);
  const tc = tcProp != null && Number(tcProp) > 0 ? Number(tcProp) : 3.75;
  const cur = p.displayCurrency === 'PEN' ? 'PEN' : 'USD';
  const fmt = useCallback((n) => formatDisplay(n, cur, tc), [cur, tc]);
  const fin = useMemo(
    () =>
      computeFinance({
        baseLista,
        baseActivos,
        baseConsumibles,
        baseListaAdj,
        baseListaExempt,
        baseActivosAdj,
        baseActivosExempt,
        baseConsumiblesAdj,
        baseConsumiblesExempt,
        params: p,
      }),
    [
      baseLista,
      baseActivos,
      baseConsumibles,
      baseListaAdj,
      baseListaExempt,
      baseActivosAdj,
      baseActivosExempt,
      baseConsumiblesAdj,
      baseConsumiblesExempt,
      p,
    ]
  );

  const [open, setOpen] = useState(() => ({
    m1: true,
    m2: false,
    m3: false,
    m4: false,
    m5: true,
  }));
  const [showAmort, setShowAmort] = useState(false);

  const toggle = (id) => setOpen((o) => ({ ...o, [id]: !o[id] }));

  const hideSensitive = !!viewerMode;
  const editableSet = Array.isArray(financeEditableKeys) ? new Set(financeEditableKeys) : null;
  /** Solo ADMIN/SUPERUSER: null; resto: lista de claves (p. ej. solo plazos). */
  const canEditFullParams = editableSet == null && !hideSensitive;
  const paramLocked = (key) => {
    if (hideSensitive) return true;
    if (editableSet == null) return false;
    return !editableSet.has(key);
  };

  function patch(next) {
    if (editableSet) {
      const filtered = {};
      for (const [k, v] of Object.entries(next)) {
        if (editableSet.has(k)) filtered[k] = v;
      }
      if (Object.keys(filtered).length === 0) return;
      onFinanceParamsChange({ ...p, ...filtered });
      return;
    }
    onFinanceParamsChange({ ...p, ...next });
  }

  function patchCpPlazo(raw) {
    const n = Math.min(12, Math.max(1, parseInt(raw, 10) || 1));
    patch({ cpPlazo: n });
  }

  function patchLpPlazo(raw) {
    const n = parseInt(raw, 10) || 12;
    const next = { lpN: n };
    if ((Number(p.lpNContrato) || 0) < n) next.lpNContrato = n;
    patch(next);
  }

  const cpPlazoSelectValue = CP_PLAZO_OPTIONS.includes(Number(p.cpPlazo))
    ? Number(p.cpPlazo)
    : Math.min(12, Math.max(1, Number(p.cpPlazo) || 6));
  const lpPlazoSelectValue = LP_PLAZO_OPTIONS.includes(Number(p.lpN))
    ? Number(p.lpN)
    : LP_PLAZO_OPTIONS.reduce((best, opt) =>
        Math.abs(opt - (Number(p.lpN) || 24)) < Math.abs(best - (Number(p.lpN) || 24)) ? opt : best
      );

  const { m1, m2, m3, m4, m5 } = fin;
  const handleTc = typeof onTcChange === 'function' ? onTcChange : () => {};
  const setDisplayCurrency = (c) => patch({ displayCurrency: c });
  const isCommercialEditor = commercialAllowed != null;
  const showCommercialView =
    isCommercialEditor ||
    (commercialModules && Object.values(commercialModules).some(Boolean));

  function CommercialToggle({ moduleKey, label, enabled, locked, title }) {
    if (hideSensitive || !enabled) return null;
    const paramKey =
      moduleKey === 'm1'
        ? 'commercialShowM1'
        : moduleKey === 'cp'
          ? 'commercialShowCp'
          : moduleKey === 'lp'
            ? 'commercialShowLp'
            : 'commercialShowEst';
    const checked = locked ? true : p[paramKey] === true;
    return (
      <label
        className="fin-check fin-check--commercial"
        title={title || 'Incluir montos finales en la propuesta al cliente, sin fórmulas'}
      >
        <input
          type="checkbox"
          checked={checked}
          disabled={!!locked || paramLocked(paramKey)}
          onChange={(e) => {
            if (locked || paramLocked(paramKey)) return;
            patch({ [paramKey]: e.target.checked });
          }}
        />
        {label}
      </label>
    );
  }

  const saveBar =
    financeDirty && typeof onSaveFinance === 'function' ? (
      <div className="fin-panel__save-bar" role="status">
        <span className="fin-panel__save-hint mono">Cambios sin guardar</span>
        <button
          type="button"
          className="btn btn-primary budget-fin-update"
          disabled={financeSaving}
          onClick={onSaveFinance}
        >
          {financeSaving ? 'Guardando…' : 'Actualizar'}
        </button>
      </div>
    ) : null;

  if (showCommercialView) {
    const shown = commercialModules || {};
    const allowed = commercialAllowed || shown;
    return (
      <div className={`fin-panel fin-panel--summary-only${finPanelClassName ? ` ${finPanelClassName}` : ''}`}>
        <div className="fin-panel__sticky-top">
          <div className="fin-panel__head">
            <h2 className="fin-panel__title">Propuesta al cliente</h2>
            <p className="fin-panel__intro muted">
              Con venta directa puede aplicar margen de seguridad o descuento sobre las partidas con
              ajuste. Active el resto de modalidades para incluirlas en el PDF (solo montos, sin
              fórmulas internas).
            </p>
          </div>
          {isCommercialEditor && (
            <div className="fin-toggles mono fin-toggles--commercial">
              {allowed.m1 && (
                <div className="fin-toggle-row">
                  <CommercialToggle
                    moduleKey="m1"
                    label="Incluir venta directa (total)"
                    enabled
                    locked={commercialM1Locked}
                    title={
                      commercialM1Locked
                        ? 'Venta directa autorizada: el total se incluye en la propuesta al cliente'
                        : 'Incluir el total de venta directa en el PDF del cliente'
                    }
                  />
                </div>
              )}
              {allowed.cp && (
                <div className="fin-toggle-row">
                  <CommercialToggle
                    moduleKey="cp"
                    label="Incluir corto plazo"
                    enabled={p.enableCp === true}
                    title="Incluir renta y plazo de corto plazo en el PDF del cliente"
                  />
                </div>
              )}
              {allowed.lp && (
                <div className="fin-toggle-row">
                  <CommercialToggle
                    moduleKey="lp"
                    label="Incluir largo plazo"
                    enabled={p.enableLp === true}
                    title="Incluir cuotas y plazos de largo plazo en el PDF del cliente"
                  />
                </div>
              )}
              {allowed.est && (
                <div className="fin-toggle-row">
                  <CommercialToggle
                    moduleKey="est"
                    label="Incluir estacionalidad"
                    enabled={p.enableEst === true}
                    title="Incluir ingreso anual y calendario de estacionalidad en el PDF del cliente"
                  />
                </div>
              )}
            </div>
          )}
          {isCommercialEditor && allowed.m1 && (
            <>
              <M1AdjEditor p={p} m1={m1} patch={patch} disabled={hideSensitive} />
              {m1.discount100Warning && (
                <div className="banner banner--warn mono" style={{ margin: '0 12px 8px' }}>
                  Descuento 100%: venta $0 — revisar parámetros.
                </div>
              )}
            </>
          )}
          {!hideSensitive && (shown.cp || shown.lp) && (
            <div className="fin-grid fin-grid--2" style={{ margin: '8px 12px' }}>
              {shown.cp && !paramLocked('cpPlazo') && (
                <FinParam label="Plazo corto plazo (meses)" hint={HINT.cpPlazo}>
                  <select
                    className="form-input mono fin-input-lg"
                    value={cpPlazoSelectValue}
                    onChange={(e) => patchCpPlazo(e.target.value)}
                  >
                    {CP_PLAZO_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m} meses
                      </option>
                    ))}
                  </select>
                </FinParam>
              )}
              {shown.lp && !paramLocked('lpN') && (
                <FinParam label="Plazo largo plazo (meses)" hint={HINT.lpN}>
                  <select
                    className="form-input mono fin-input-lg"
                    value={lpPlazoSelectValue}
                    onChange={(e) => patchLpPlazo(e.target.value)}
                  >
                    {LP_PLAZO_OPTIONS.map((m) => (
                      <option key={m} value={m}>
                        {m} meses
                      </option>
                    ))}
                  </select>
                </FinParam>
              )}
            </div>
          )}
        </div>
        <div className="fin-result fin-result--cyan mono fin-summary-kpis">
          {shown.m1 && (
            <>
              {(Number(m1.ventaAdj) || 0) !== 0 && (
                <div className="fin-summary-kpi">
                  <span>{m1.adjType === 'margin' ? 'Margen de seguridad' : 'Descuento'}</span>
                  <strong style={{ color: m1.adjType === 'margin' ? 'var(--amber)' : 'var(--red)' }}>
                    {m1.adjType === 'margin' ? '+' : '−'}
                    {fmt(m1.ventaAdj)} ({Number(m1.adjPct || 0).toFixed(1)}%)
                  </strong>
                </div>
              )}
              <div className="fin-summary-kpi">
                <span>Total venta</span>
                <strong>{fmt(m1.ventaTotal)}</strong>
              </div>
            </>
          )}
          {shown.cp && (
            <>
              <div className="fin-summary-kpi">
                <span>Corto plazo — renta/mes</span>
                <strong>{fmt(m2.rentaCliente)}/mes</strong>
              </div>
              <div className="fin-summary-kpi">
                <span>Plazo contrato CP</span>
                <strong>{m2.cpPlazo} meses</strong>
              </div>
            </>
          )}
          {shown.lp && m3?.phase1Detail && (
            <>
              <div className="fin-summary-kpi">
                <span>Largo plazo F1 — renta/mes</span>
                <strong>{fmt(m3.phase1Detail.rentaCliente)}/mes</strong>
              </div>
              <div className="fin-summary-kpi">
                <span>Plazo LP</span>
                <strong>{m3.lpNPrestamo ?? p.lpN} meses</strong>
              </div>
            </>
          )}
          {shown.lp && m3?.phase2Detail && Number(m3.lpNF2) > 0 && (
            <>
              <div className="fin-summary-kpi">
                <span>Largo plazo F2 — renta/mes</span>
                <strong>{fmt(m3.phase2Detail.rentaCliente)}/mes</strong>
              </div>
              <div className="fin-summary-kpi">
                <span>Plazo contrato total LP</span>
                <strong>{m3.lpNContrato ?? p.lpNContrato} meses</strong>
              </div>
            </>
          )}
          {shown.est && (
            <>
              <div className="fin-summary-kpi">
                <span>Estacionalidad — ingreso anual</span>
                <strong>{fmt(m4.estIngTotalYear)}/año</strong>
              </div>
              <div className="fin-summary-kpi">
                <span>Calendario operativo</span>
                <strong>
                  {m4.estOp} meses plenos · {m4.estSb} meses standby
                </strong>
              </div>
            </>
          )}
        </div>
        {saveBar}
      </div>
    );
  }

  return (
    <div className={`fin-panel${finPanelClassName ? ` ${finPanelClassName}` : ''}`}>
      <div className="fin-panel__sticky-top">
        <div className="fin-panel__head">
          <h2 className="fin-panel__title">Módulos financieros</h2>
          <p className="fin-panel__intro">
            <strong>M1</strong> fija el total de venta; <strong>M2–M4</strong> en cascada (CP / LP cost-plus / estacionalidad).
            {canEditFullParams ? (
              <>
                {' '}
                <strong>M5</strong> compara con el PDF Gerencia.
              </>
            ) : null}{' '}
            Importes en USD (motor); vista PEN referencial con T.C.
            {!canEditFullParams ? (
              <> En CP/LP solo puede ajustar el plazo; el resto de parámetros lo define administración.</>
            ) : null}
          </p>
          <FinCurrencyBar
            displayCurrency={cur}
            onDisplayCurrency={setDisplayCurrency}
            tc={tc}
            onTcChange={handleTc}
            disabled={hideSensitive || paramLocked('displayCurrency')}
          />
        </div>

        <div className="fin-toggles mono">
          <div className="fin-toggle-row">
            <span className="fin-toggle-row__label">M1 · Venta directa</span>
            <CommercialToggle moduleKey="m1" label="Vista comercial (total venta)" enabled />
          </div>
          <div className="fin-toggle-row">
            <label className="fin-check">
              <input
                type="checkbox"
                checked={p.enableCp === true}
                disabled={hideSensitive || paramLocked('enableCp')}
                title={
                  p.cpModuleSetByRole === 'ADMIN'
                    ? 'Corto plazo configurado por un administrador'
                    : undefined
                }
                onChange={(e) => {
                  const on = e.target.checked;
                  patch(on ? { enableCp: true } : { enableCp: false, commercialShowCp: false });
                }}
              />
              Corto plazo (CP)
            </label>
            <CommercialToggle moduleKey="cp" label="Vista comercial CP" enabled={p.enableCp === true} />
          </div>
          <div className="fin-toggle-row">
            <label className="fin-check">
              <input
                type="checkbox"
                checked={p.enableLp === true}
                disabled={hideSensitive || paramLocked('enableLp')}
                title={
                  p.lpModuleSetByRole === 'ADMIN'
                    ? 'Largo plazo configurado por un administrador'
                    : undefined
                }
                onChange={(e) => {
                  const on = e.target.checked;
                  patch(on ? { enableLp: true } : { enableLp: false, commercialShowLp: false });
                }}
              />
              Largo plazo (LP)
            </label>
            <CommercialToggle moduleKey="lp" label="Vista comercial LP" enabled={p.enableLp === true} />
          </div>
          <div className="fin-toggle-row">
            <label className="fin-check">
              <input
                type="checkbox"
                checked={p.enableEst === true}
                disabled={hideSensitive || paramLocked('enableEst')}
                onChange={(e) => {
                  const on = e.target.checked;
                  patch(on ? { enableEst: true } : { enableEst: false, commercialShowEst: false });
                }}
              />
              Estacionalidad
            </label>
            <CommercialToggle moduleKey="est" label="Vista comercial est." enabled={p.enableEst === true} />
          </div>
        </div>
      </div>

      <ModSection
        modId="m1"
        badgeNum="1"
        tone="cyan"
        title="VENTA DIRECTA"
        titleExtra="Base lista · ajuste comercial"
        headerRight={fmt(m1.ventaTotal)}
        open={open.m1}
        onToggle={toggle}
      >
        <M1AdjEditor p={p} m1={m1} patch={patch} disabled={hideSensitive || paramLocked('adjPct')} />
        <div className="fin-result fin-result--cyan mono">
          <div className="fin-result__row">
            <span className="muted">Base lista (con ajuste ✓)</span>
            <span>{fmt(m1.baseAdj ?? m1.base)}</span>
          </div>
          {(m1.baseExempt ?? 0) > 0 && (
            <div className="fin-result__row">
              <span className="muted">Líneas sin ajuste</span>
              <span>{fmt(m1.baseExempt)}</span>
            </div>
          )}
          {!hideSensitive && (
            <div className="fin-result__row">
              <span className="muted">{m1.adjType === 'margin' ? '+ Seguridad (solo ✓)' : '− Descuento (solo ✓)'}</span>
              <span style={{ color: m1.adjType === 'margin' ? 'var(--amber)' : 'var(--red)' }}>
                {m1.adjType === 'margin' ? '+' : '−'}
                {fmt(m1.ventaAdj)}
              </span>
            </div>
          )}
          <div className="fin-result__total">
            <span className="fin-result__total-lbl">TOTAL VENTA</span>
            <span className="fin-result__total-val">{fmt(m1.ventaTotal)}</span>
          </div>
        </div>
        {m1.discount100Warning && (
          <div className="banner banner--warn mono" style={{ marginTop: 8 }}>
            Descuento 100%: venta $0 — revisar parámetros.
          </div>
        )}
      </ModSection>

      <ModSection
        modId="m2"
        badgeNum="2"
        tone="amber"
        title="CORTO PLAZO"
        titleExtra="CAPITAL PROPIO"
        headerRight={p.enableCp === true ? `${fmt(m2.rentaCliente)}/mes` : '—'}
        open={open.m2}
        onToggle={toggle}
        disabled={p.enableCp !== true}
      >
        {p.enableCp === true && (
          <>
            {!hideSensitive && (
              <div className={`fin-grid ${canEditFullParams ? 'fin-grid--3' : 'fin-grid--2'}`}>
                {!paramLocked('cpPlazo') && (
                  <FinParam label="Plazo contrato (meses)" hint={HINT.cpPlazo}>
                    <select
                      className="form-input mono fin-input-lg"
                      value={cpPlazoSelectValue}
                      onChange={(e) => patchCpPlazo(e.target.value)}
                    >
                      {CP_PLAZO_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m} meses
                        </option>
                      ))}
                    </select>
                  </FinParam>
                )}
                {canEditFullParams && (
                  <>
                    <FinParam label="Vida útil CP (meses)" hint={HINT.cpVida}>
                      <input
                        type="number"
                        min={1}
                        className="form-input mono fin-input-lg"
                        value={p.cpVida}
                        onChange={(e) => patch({ cpVida: parseInt(e.target.value, 10) || 1 })}
                      />
                    </FinParam>
                    <FinParam label="Gtos. op. % anual" hint={HINT.cpOp}>
                      <input
                        type="number"
                        step="0.5"
                        className="form-input mono fin-input-lg"
                        value={p.cpOp}
                        onChange={(e) => patch({ cpOp: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="ROA % anual" hint={HINT.cpRoa}>
                      <input
                        type="number"
                        step="0.5"
                        className="form-input mono fin-input-lg"
                        value={p.cpRoa}
                        onChange={(e) => patch({ cpRoa: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="Máx. recuperación %" hint={HINT.cpPeMaxPct}>
                      <input
                        type="number"
                        step="1"
                        min="0"
                        className="form-input mono fin-input-lg"
                        value={p.cpPeMaxPct ?? 50}
                        onChange={(e) => patch({ cpPeMaxPct: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="Merma montaje %" hint={HINT.cpMerma}>
                      <input
                        type="number"
                        step="0.5"
                        className="form-input mono fin-input-lg"
                        value={p.cpMerma}
                        onChange={(e) => patch({ cpMerma: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                  </>
                )}
              </div>
            )}
            <div className="fin-table mono fin-table--xl">
              {canEditFullParams && (
                <>
                  <div className="fin-table__row">
                    <span>Depreciación / mes</span>
                    <span>{fmt(m2.depreciationMonthly)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Merma / mes</span>
                    <span>{fmt(m2.mermaMonthly)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Gtos. op. / mes</span>
                    <span>{fmt(m2.gopMonthly)}</span>
                  </div>
                  {baseConsumibles > 0 && (
                    <div className="fin-table__row">
                      <span>Consumibles diluidos / mes (÷ {m2.cpPlazo}m)</span>
                      <span>{fmt(m2.consumiblesMonthly)}</span>
                    </div>
                  )}
                  <div className="fin-table__row">
                    <span>Depreciación acum. al fin contrato</span>
                    <span>{fmt(m2.depreciationAccumulated)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Valor residual activos (fin contrato)</span>
                    <span style={{ color: 'var(--green)' }}>{fmt(m2.residualActivos)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span style={{ color: 'var(--amber)' }}>
                      ROA / mes (ganancia) {m2.cpRoaAutoRaised ? `(auto ${Number(m2.cpRoa).toFixed(1)}%)` : ''}
                    </span>
                    <span style={{ color: 'var(--amber)' }}>{fmt(m2.roaMonthly)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>ROA base / aplicado</span>
                    <span>
                      {Number(m2.cpRoaBase).toFixed(1)}% / {Number(m2.cpRoa).toFixed(1)}%
                    </span>
                  </div>
                  <div className="fin-table__row fin-table__row--hi">
                    <span>Ganancia proyectada contrato ({m2.cpPlazo}m)</span>
                    <span>{fmt(m2.gananciaContrato)}</span>
                  </div>
                </>
              )}
              <div className="fin-table__row fin-table__row--hi">
                <span>Renta al cliente</span>
                <span>{fmt(m2.rentaCliente)}/mes</span>
              </div>
              {!canEditFullParams && !hideSensitive && (
                <div className="fin-table__row">
                  <span>Plazo contrato</span>
                  <span>{m2.cpPlazo} meses</span>
                </div>
              )}
            </div>
            {canEditFullParams && (
              <div className="fin-kpi-line">
                <span className="fin-kpi-tag fin-kpi-tag--green">
                  Ganancia / mes {fmt(m2.gananciaMensual)}
                </span>
                <span className="fin-kpi-tag fin-kpi-tag--cyan">
                  Punto equilibrio {m2.peDisplay} / meta {m2.cpPaybackTargetMonths} m
                </span>
              </div>
            )}
            {m2.warningVidaMenorPlazo && canEditFullParams && (
              <div className="banner banner--warn mono" style={{ marginTop: 8 }}>
                Vida útil &lt; plazo contrato: depreciación acumulada excede valor en el plazo.
              </div>
            )}
          </>
        )}
      </ModSection>

      <ModSection
        modId="m3"
        badgeNum="3"
        tone="green"
        title="LARGO PLAZO"
        titleExtra="BANCO + COST-PLUS"
        headerRight={p.enableLp === true ? `${fmt(m3.lpRentaF1)}/m F1` : '—'}
        open={open.m3}
        onToggle={toggle}
        disabled={p.enableLp !== true}
      >
        {p.enableLp === true && (
          <>
            {hideSensitive && (
              <p className="mono" style={{ marginBottom: 8 }}>
                Renta cliente F1: <span style={{ color: 'var(--cyan)' }}>{fmt(m3.lpRentaF1)}/mes</span>
              </p>
            )}
            {!hideSensitive && (
              <div className={`fin-grid ${canEditFullParams ? 'fin-grid--3' : 'fin-grid--2'}`}>
                {!paramLocked('lpN') && (
                  <FinParam label="Plazo préstamo / oferta (meses)" hint={HINT.lpN}>
                    <select
                      className="form-input mono fin-input-lg"
                      value={lpPlazoSelectValue}
                      onChange={(e) => patchLpPlazo(e.target.value)}
                    >
                      {LP_PLAZO_OPTIONS.map((m) => (
                        <option key={m} value={m}>
                          {m} meses
                        </option>
                      ))}
                    </select>
                  </FinParam>
                )}
                {canEditFullParams && (
                  <>
                    <FinParam label="Plazo contrato (meses)" hint={HINT.lpNContrato}>
                      <input
                        type="number"
                        min={1}
                        className="form-input mono fin-input-lg"
                        value={p.lpNContrato}
                        onChange={(e) => {
                          const v = parseInt(e.target.value, 10) || 1;
                          patch({ lpNContrato: Math.max(p.lpN || 24, v) });
                        }}
                      />
                    </FinParam>
                    <FinParam label="Vida útil LP (meses)" hint={HINT.lpVida}>
                      <input
                        type="number"
                        min={1}
                        className="form-input mono fin-input-lg"
                        value={p.lpVida}
                        onChange={(e) => patch({ lpVida: parseInt(e.target.value, 10) || 1 })}
                      />
                    </FinParam>
                    <FinParam label="TEA banco %" hint={HINT.lpTeaBanco}>
                      <input
                        type="number"
                        step="0.1"
                        className="form-input mono fin-input-lg"
                        value={p.lpTeaBanco}
                        onChange={(e) => patch({ lpTeaBanco: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="Margen ZGROUP % (Cost-Plus)" hint={HINT.lpMargen}>
                      <input
                        type="number"
                        step="0.5"
                        min={-100}
                        max={300}
                        className="form-input mono fin-input-lg"
                        value={p.lpMargen ?? 30}
                        onChange={(e) => patch({ lpMargen: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="Gtos. op. % anual" hint={HINT.lpOp}>
                      <input
                        type="number"
                        step="0.5"
                        className="form-input mono fin-input-lg"
                        value={p.lpOp}
                        onChange={(e) => patch({ lpOp: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="Gastos formalización USD" hint={HINT.lpForm}>
                      <input
                        type="number"
                        step="1"
                        className="form-input mono fin-input-lg"
                        value={p.lpForm}
                        onChange={(e) => patch({ lpForm: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="Renta post-préstamo % F1" hint={HINT.lpPostPct}>
                      <input
                        type="number"
                        step="1"
                        className="form-input mono fin-input-lg"
                        value={p.lpPostPct}
                        onChange={(e) => patch({ lpPostPct: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                    <FinParam label="Fondo reposición % anual" hint={HINT.lpFondoRep}>
                      <input
                        type="number"
                        step="0.5"
                        className="form-input mono fin-input-lg"
                        value={p.lpFondoRep}
                        onChange={(e) => patch({ lpFondoRep: parseFloat(e.target.value) || 0 })}
                      />
                    </FinParam>
                  </>
                )}
              </div>
            )}
            {canEditFullParams && (
              <LpVariantsEditor
                params={p}
                disabled={hideSensitive}
                onChange={(next) => patch(next)}
              />
            )}
            {m3.lpVariantId && !hideSensitive && (
              <div className="banner banner--ok mono" style={{ marginTop: 8 }}>
                Cálculo con variante LP
                {m3.lpVariantLabel ? ` «${m3.lpVariantLabel}»` : ''} (plazo {m3.lpNPrestamo}m)
              </div>
            )}
            {m3.lpMargenNegativo && canEditFullParams && (
              <div className="banner banner--err mono">
                Margen Cost-Plus negativo: la renta F1 queda por debajo del costo base. Revise el porcentaje.
              </div>
            )}
            {canEditFullParams && (
              <p className="mono fin-costplus-note" style={{ fontSize: 11, color: 'var(--amber)', lineHeight: 1.5, marginTop: 4 }}>
                Cost-Plus: renta = (cuota banco + gtos. op.) × (1 + margen%). A mayor plazo bancario, la cuota baja y la
                renta baja; el spread en $ es margen% sobre el costo base. Los params base aplican si no hay variante
                para el plazo elegido.
              </p>
            )}
            <div className="fin-timeline mono">
              <div className="fin-timeline__bar">
                <div
                  className="fin-timeline__f1"
                  style={{ flex: `0 0 ${m3.timeline.f1Pct}%` }}
                  title="F1"
                />
                <div
                  className="fin-timeline__f2"
                  style={{ flex: `0 0 ${m3.timeline.f2Pct}%` }}
                  title="F2"
                />
                <div
                  className="fin-timeline__marker"
                  style={{ left: `calc(${m3.timeline.f1Pct}% - 1px)` }}
                />
              </div>
              <div className="fin-timeline__lbl muted" style={{ fontSize: 10 }}>
                F1 {m3.lpNPrestamo}m · F2 {m3.lpNF2}m · Total {m3.lpNContrato}m
              </div>
            </div>
            {!hideSensitive && (
              <div className="fin-table mono fin-table--xl">
                {canEditFullParams && (
                  <>
                    <div className="fin-table__row">
                      <span>Cuota banco</span>
                      <span>{fmt(m3.cuotaBanco)}</span>
                    </div>
                    <div className="fin-table__row">
                      <span>Gtos. op. (/mes, sobre venta)</span>
                      <span>{fmt(m3.lpGop)}</span>
                    </div>
                    <div className="fin-table__row">
                      <span>Costo base (Banco + GtosOp)</span>
                      <span>{fmt(m3.costoBase)}</span>
                    </div>
                    <div className="fin-table__row">
                      <span>Util. F1 / mes (margen {m3.lpMargenPct}%)</span>
                      <span>{fmt(m3.lpSpread)}</span>
                    </div>
                  </>
                )}
                <div className="fin-table__row fin-table__row--hi">
                  <span>Renta F1 (cliente)</span>
                  <span>{fmt(m3.lpRentaF1)}/mes</span>
                </div>
                {m3.lpNF2 > 0 && (
                  <div className="fin-table__row fin-table__row--hi">
                    <span>Renta F2 (cliente)</span>
                    <span>{fmt(m3.lpRentaF2)}/mes</span>
                  </div>
                )}
                {canEditFullParams && (
                  <>
                    <div className="fin-table__row">
                      <span>Util. F1 / mes</span>
                      <span>{fmt(m3.lpGanF1)}</span>
                    </div>
                    <div className="fin-table__row">
                      <span>Util. F2 / mes</span>
                      <span>{fmt(m3.lpGanF2)}</span>
                    </div>
                    <div className="fin-table__row">
                      <span>Total ciclo utilidad</span>
                      <span>{fmt(m3.lpTotalCiclo)}</span>
                    </div>
                    <div className="fin-table__row">
                      <span>PE formalización</span>
                      <span>{m3.lpPEDisplay}</span>
                    </div>
                  </>
                )}
              </div>
            )}
            {canEditFullParams && m3.phase1Detail && (
              <div className="fin-phase-block mono" style={{ marginTop: 12 }}>
                <p className="fin-phase-block__title">Detalle Fase 1</p>
                <div className="fin-table fin-table--xl">
                  <div className="fin-table__row">
                    <span>Cuota banco / mes</span>
                    <span>{fmt(m3.phase1Detail.cuotaBanco)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>GOP / mes</span>
                    <span>{fmt(m3.phase1Detail.gopMensual)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Consumibles diluidos F1 / mes</span>
                    <span>{fmt(m3.phase1Detail.consumiblesMensual)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Depreciación activos / mes</span>
                    <span>{fmt(m3.phase1Detail.depreciacionMensual)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Utilidad ZGROUP / mes</span>
                    <span>{fmt(m3.phase1Detail.gananciaMes)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Total utilidad F1 ({m3.phase1Detail.months}m)</span>
                    <span>{fmt(m3.phase1Detail.totalGanancia)}</span>
                  </div>
                  <div className="fin-table__row fin-table__row--hi">
                    <span>Residual activos fin F1</span>
                    <span>{fmt(m3.phase1Detail.residualActivos)}</span>
                  </div>
                </div>
              </div>
            )}
            {canEditFullParams && m3.phase2Detail && m3.lpNF2 > 0 && (
              <div className="fin-phase-block mono" style={{ marginTop: 12 }}>
                <p className="fin-phase-block__title">Detalle Fase 2</p>
                <div className="fin-table fin-table--xl">
                  <div className="fin-table__row">
                    <span>Renta cliente / mes</span>
                    <span>{fmt(m3.phase2Detail.rentaCliente)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>GOP / mes</span>
                    <span>{fmt(m3.phase2Detail.gopMensual)}</span>
                  </div>
                  {m3.activarFondoReposicion && (
                    <div className="fin-table__row">
                      <span>Fondo reposición / mes</span>
                      <span>{fmt(m3.phase2Detail.fondoReposicionMensual)}</span>
                    </div>
                  )}
                  <div className="fin-table__row">
                    <span>Utilidad ZGROUP / mes</span>
                    <span>{fmt(m3.phase2Detail.gananciaMes)}</span>
                  </div>
                  <div className="fin-table__row">
                    <span>Total utilidad F2 ({m3.phase2Detail.months}m)</span>
                    <span>{fmt(m3.phase2Detail.totalGanancia)}</span>
                  </div>
                  <div className="fin-table__row fin-table__row--hi">
                    <span>Residual activos fin proyecto</span>
                    <span>{fmt(m3.phase2Detail.residualActivos)}</span>
                  </div>
                  {m3.consumiblesPendientesPostF1 > 0 && (
                    <div className="fin-table__row">
                      <span>Consumibles no diluidos en F1</span>
                      <span>{fmt(m3.consumiblesPendientesPostF1)}</span>
                    </div>
                  )}
                </div>
              </div>
            )}
            {canEditFullParams && (
              <div className="fin-table mono fin-table--xl" style={{ marginTop: 10 }}>
                <div className="fin-table__row fin-table__row--hi">
                  <span>Utilidad total proyecto (F1+F2)</span>
                  <span>{fmt(m3.utilidadFinProyecto)}</span>
                </div>
              </div>
            )}
            {m3.activarFondoReposicion && canEditFullParams && (
              <div className="banner banner--warn mono" style={{ marginTop: 8 }}>
                Contrato ({m3.lpNContrato}m) &gt; 80% de vida útil ({m3.contratoUmbralMeses}m): se activa fondo de
                reposición {m3.lpFondoRepPct}% anual ≈ {fmt(m3.lpFondoMensual)}/mes sobre activo.
              </div>
            )}
            {canEditFullParams && (
              <button
                type="button"
                className="btn btn-ghost mono"
                style={{ marginTop: 8 }}
                onClick={() => setShowAmort((s) => !s)}
              >
                {showAmort ? '▲ Ocultar' : '▼'} Tabla amortización banco
              </button>
            )}
            {showAmort && canEditFullParams && (
              <div className="fin-amort-wrap">
                <table className="data-table fin-amort">
                  <thead>
                    <tr>
                      <th>N°</th>
                      <th className="num">Saldo ini.</th>
                      <th className="num">Interés</th>
                      <th className="num">Amort.</th>
                      <th className="num">Cuota</th>
                    </tr>
                  </thead>
                  <tbody>
                    {m3.amortization.map((r) => (
                      <tr key={r.period}>
                        <td className="mono">{r.period}</td>
                        <td className="num mono">{fmt(r.saldoInicial)}</td>
                        <td className="num mono">{fmt(r.interes)}</td>
                        <td className="num mono">{fmt(r.amortizacion)}</td>
                        <td className="num mono">{fmt(r.cuota)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}
      </ModSection>

      <ModSection
        modId="m4"
        badgeNum="4"
        tone="violet"
        title="ESTACIONALIDAD"
        titleExtra="AGRO / STANDBY"
        headerRight={p.enableEst === true ? `${fmt(m4.estIngTotalYear)}/año` : '—'}
        open={open.m4}
        onToggle={toggle}
        disabled={p.enableEst !== true}
      >
        {p.enableEst === true && (
          <>
            {hideSensitive && (
              <p className="mono" style={{ marginBottom: 8 }}>
                Ingreso anual estimado:{' '}
                <span style={{ color: 'var(--cyan)' }}>{fmt(m4.estIngTotalYear)}/año</span>
              </p>
            )}
            {!hideSensitive && (
              <div className="fin-grid fin-grid--3">
                <FinParam label="Meses operativos" hint={HINT.estOp}>
                  <input
                    type="number"
                    min={1}
                    className="form-input mono fin-input-lg"
                    value={p.estOp}
                    disabled={paramLocked('estOp')}
                    onChange={(e) => patch({ estOp: parseInt(e.target.value, 10) || 1 })}
                  />
                </FinParam>
                <FinParam label="Meses standby" hint={HINT.estSb}>
                  <input
                    type="number"
                    min={1}
                    className="form-input mono fin-input-lg"
                    value={p.estSb}
                    disabled={paramLocked('estSb')}
                    onChange={(e) => patch({ estSb: parseInt(e.target.value, 10) || 1 })}
                  />
                </FinParam>
                <FinParam label="Seguro % anual" hint={HINT.estSeguro}>
                  <input
                    type="number"
                    step="0.1"
                    className="form-input mono fin-input-lg"
                    value={p.estSeguro}
                    disabled={paramLocked('estSeguro')}
                    onChange={(e) => patch({ estSeguro: parseFloat(e.target.value) || 0 })}
                  />
                </FinParam>
                <FinParam label="% ajuste standby" hint={HINT.estSbPct}>
                  <input
                    type="number"
                    step="1"
                    className="form-input mono fin-input-lg"
                    value={p.estSbPct}
                    disabled={paramLocked('estSbPct')}
                    onChange={(e) => patch({ estSbPct: parseFloat(e.target.value) || 0 })}
                  />
                </FinParam>
              </div>
            )}
            {m4.standbyBelowMin && !hideSensitive && (
              <div className="banner banner--err mono">
                Standby {fmt(m4.estRentaSb)}/mes &lt; costo mínimo {fmt(m4.estCostoMin)}
                . Subir % standby a ≥ {m4.minStandbyPct}%.
              </div>
            )}
            {!hideSensitive && (
              <div className="fin-kpis mono" style={{ marginTop: 8 }}>
                <div>
                  <span className="muted">Ratio estacional</span> {m4.seasonalRatio.toFixed(4)}
                </div>
                <div>
                  <span className="muted">Regla de Oro (5 años)</span>{' '}
                  {m4.reglaDeOro.ok ? '✓' : '⚠'}{' '}
                  {fmt(m4.reglaDeOro.actual)} vs {fmt(m4.reglaDeOro.expected)}
                </div>
              </div>
            )}
            <div className="table-wrap" style={{ marginTop: 8 }}>
              <table className="data-table fin-5y">
                <thead>
                  <tr>
                    <th>Año</th>
                    <th className="num">Ingreso</th>
                    <th className="num">Deuda banco</th>
                    <th className="num">GOP</th>
                    <th className="num">Util. neta</th>
                    <th className="num">Ingreso ZGROUP</th>
                    <th className="num">Residual act.</th>
                    <th className="num">Acum.</th>
                  </tr>
                </thead>
                <tbody>
                  {m4.fiveYearRows.map((row) => (
                    <React.Fragment key={row.year}>
                      <tr className={row.year % 2 === 0 ? 'fin-5y--even' : ''}>
                        <td className="mono">
                          Año {row.year}
                          <div className="muted" style={{ fontSize: 9 }}>
                            {row.phaseLabel} · m{row.monthStart}–{row.monthEnd}
                          </div>
                        </td>
                        <td className="num mono">{fmt(row.ingBruto)}</td>
                        <td className="num mono">{fmt(row.pagoBanco)}</td>
                        <td className="num mono">{fmt(row.gopYear)}</td>
                        <td className="num mono">{fmt(row.utilNeta)}</td>
                        <td className="num mono">{fmt(row.ingresoZgroup ?? row.utilNeta)}</td>
                        <td className="num mono">{fmt(row.residualActivos)}</td>
                        <td className="num mono">{fmt(row.cumAcum)}</td>
                      </tr>
                      {row.showTransitionBanner && !hideSensitive && (
                        <tr className="fin-5y-banner fin-5y-banner--cyan">
                          <td colSpan={8}>
                            Mes {m3.lpNPrestamo}: banco liquidado — transición F1→F2
                          </td>
                        </tr>
                      )}
                      {row.showF2FullYearBanner && !hideSensitive && (
                        <tr className="fin-5y-banner fin-5y-banner--green">
                          <td colSpan={8}>Pago banco $0 — activo libre</td>
                        </tr>
                      )}
                    </React.Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="mono">
                    <td>Σ 5 años</td>
                    <td className="num">{fmt(m4.totals5y.totIng)}</td>
                    <td className="num">{fmt(m4.totals5y.totBanco)}</td>
                    <td className="num">{fmt(m4.totals5y.totGop)}</td>
                    <td className="num">{fmt(m4.totals5y.totUtil)}</td>
                    <td className="num">{fmt(m4.totals5y.totUtil)}</td>
                    <td className="num">—</td>
                    <td className="num">{fmt(m4.totals5y.cumAcum)}</td>
                  </tr>
                </tfoot>
              </table>
            </div>
            {!hideSensitive && m4.recoveryCurve?.length > 0 && (
              <FinRecoveryChart
                curve={m4.recoveryCurve}
                paybackTarget={m1.ventaTotal}
                fmt={fmt}
                title="Curva recuperación (utilidad acumulada)"
              />
            )}
          </>
        )}
      </ModSection>

      {canEditFullParams && (
        <ModSection
          modId="m5"
          badgeNum="5"
          tone="panel"
          title="PANEL GERENCIAL"
          titleExtra="CP vs LP"
          headerRight={m5.lpMasBaratoCliente ? 'LP ref. favorable' : 'Comparar'}
          open={open.m5}
          onToggle={toggle}
        >
          <div className="fin-grid fin-grid--3" style={{ marginBottom: 12 }}>
            <FinParam label="Horizonte comparativo (meses)" hint={HINT.cmpPeriod}>
              <input
                type="number"
                min={1}
                max={120}
                className="form-input mono fin-input-lg"
                value={p.cmpPeriod ?? 24}
                onChange={(e) =>
                  patch({ cmpPeriod: Math.min(120, Math.max(1, parseInt(e.target.value, 10) || 24)) })
                }
              />
            </FinParam>
          </div>
          <div className="fin-table mono fin-table--xl" style={{ marginBottom: 12 }}>
            <div className="fin-table__row">
              <span>Horizonte</span>
              <span>{m5.cmpPeriod} meses</span>
            </div>
            <div className="fin-table__row">
              <span>Renta al cliente (ref.) · CP</span>
              <span>{fmt(m5.cpRenta)}/mes</span>
            </div>
            <div className="fin-table__row">
              <span>Renta Fase 1 · LP</span>
              <span>{fmt(m5.lpRentaF1)}/mes</span>
            </div>
            <div className="fin-table__row fin-table__row--hi">
              <span>Utilidad acum. en periodo · CP</span>
              <span>{fmt(m5.cpTotPeriodo)}</span>
            </div>
            <div className="fin-table__row fin-table__row--hi">
              <span>Utilidad acum. en periodo · LP</span>
              <span>{fmt(m5.lpTotPeriodo)}</span>
            </div>
            <div className="fin-table__row">
              <span>Ganancia proyectada contrato CP ({m2.cpPlazo}m)</span>
              <span>{fmt(m5.cpGananciaContrato)}</span>
            </div>
            <div className="fin-table__row">
              <span>Utilidad total ciclo LP</span>
              <span>{fmt(m5.lpUtilidadFinProyecto)}</span>
            </div>
            <div className="fin-table__row">
              <span>Residual activos · fin CP</span>
              <span>{fmt(m5.cpResidualActivos)}</span>
            </div>
            <div className="fin-table__row">
              <span>Residual activos · fin F1 LP</span>
              <span>{fmt(m5.lpResidualActivosF1)}</span>
            </div>
            <div className="fin-table__row">
              <span>Residual activos · fin proyecto LP</span>
              <span>{fmt(m5.lpResidualActivosFin)}</span>
            </div>
          </div>
          <div
            className="banner mono"
            style={{ marginBottom: 8, borderLeft: '3px solid var(--cyan)' }}
          >
            <strong>Veredicto</strong>
            <div style={{ marginTop: 6, whiteSpace: 'pre-wrap' }}>{m5.veredicto}</div>
          </div>
          <p className="muted mono" style={{ fontSize: 10, marginTop: 8 }}>
            Solo ADMIN / SUPERUSER. Coincide con el bloque M5 del PDF Gerencia.
          </p>
        </ModSection>
      )}
      {saveBar}
    </div>
  );
}
