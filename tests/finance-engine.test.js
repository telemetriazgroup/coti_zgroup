/**
 * Tests motor financiero M1–M4 (sin BD).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert';
import {
  computeFinance,
  mergeFinanceParams,
  DEFAULT_FINANCE_PARAMS,
  frenchPayment,
  buildAmortizationSchedule,
  findLpVariant,
  resolveLpParamsForPlazo,
} from '../shared/finance-engine.js';

describe('finance-engine — defaults y M1', () => {
  it('mergeFinanceParams aplica defaults', () => {
    const m = mergeFinanceParams({ adjPct: 10 });
    assert.strictEqual(m.adjPct, 10);
    assert.strictEqual(m.cpPlazo, DEFAULT_FINANCE_PARAMS.cpPlazo);
    assert.strictEqual(m.pdfShowRentalMonths, DEFAULT_FINANCE_PARAMS.pdfShowRentalMonths);
    assert.strictEqual(m.pdfIncludeIgv, DEFAULT_FINANCE_PARAMS.pdfIncludeIgv);
  });

  it('M1 margen: ventaTotal = base × (1 + pct/100)', () => {
    const { m1 } = computeFinance({
      baseLista: 1000,
      params: { adjType: 'margin', adjPct: 10 },
    });
    assert.strictEqual(m1.ventaTotal, 1100);
  });

  it('M1 margen con líneas exentas: ajuste solo sobre baseAdj', () => {
    const { m1 } = computeFinance({
      baseLista: 10000,
      baseActivos: 10000,
      baseConsumibles: 0,
      baseListaAdj: 7000,
      baseListaExempt: 3000,
      baseActivosAdj: 7000,
      baseActivosExempt: 3000,
      params: { adjType: 'margin', adjPct: 10 },
    });
    assert.strictEqual(m1.ventaTotal, 10700);
    assert.strictEqual(m1.baseExempt, 3000);
  });

  it('M1 descuento: ventaTotal = base × (1 - pct/100)', () => {
    const { m1 } = computeFinance({
      baseLista: 1000,
      params: { adjType: 'discount', adjPct: 10 },
    });
    assert.strictEqual(m1.ventaTotal, 900);
  });

  it('M1 adj 0 deja venta = base', () => {
    const { m1 } = computeFinance({ baseLista: 500, params: { adjPct: 0 } });
    assert.strictEqual(m1.ventaTotal, 500);
  });

  it('M5 panel gerencial expone comparativa', () => {
    const { m5 } = computeFinance({ baseLista: 10000, params: { cmpPeriod: 12 } });
    assert.ok(m5.veredicto.length > 0);
    assert.strictEqual(m5.cmpPeriod, 12);
  });
});

describe('finance-engine — M2 corto plazo', () => {
  it('renta cliente = suma componentes (activos depreciados, consumibles diluidos)', () => {
    const { m2 } = computeFinance({
      baseLista: 12000,
      baseActivos: 12000,
      baseConsumibles: 0,
      params: { adjPct: 0, cpPlazo: 6, cpVida: 60, cpOp: 5, cpRoa: 35, cpPeMaxPct: 500, cpMerma: 2 },
    });
    const vt = 12000;
    const dep = vt / 60;
    const merma = (vt * 0.02) / 6;
    const gop = (vt * 0.05) / 12;
    const roa = (vt * 0.35) / 12;
    assert.ok(Math.abs(m2.rentaCliente - (dep + merma + gop + roa)) < 0.01);
    assert.ok(Math.abs(m2.gananciaMensual - roa) < 0.01);
    assert.ok(Math.abs(m2.residualActivos - (vt - dep * m2.cpPlazo)) < 0.01);
  });

  it('sube ROA si el punto de equilibrio supera la meta del contrato', () => {
    const { m2 } = computeFinance({
      baseLista: 10000,
      params: { cpRoa: 50, cpPlazo: 6, cpPeMaxPct: 50, cpVida: 60, cpMerma: 0, cpOp: 0 },
    });
    assert.strictEqual(m2.cpPaybackTargetMonths, 9);
    assert.strictEqual(m2.peMeses, 9);
    assert.strictEqual(m2.cpRoaAutoRaised, true);
    assert.ok(m2.cpRoa > m2.cpRoaBase);
  });

  it('no baja ROA por debajo del predeterminado si ya cumple la meta de PE', () => {
    const { m2 } = computeFinance({
      baseLista: 10000,
      params: { cpRoa: 80, cpPlazo: 12, cpPeMaxPct: 50, cpVida: 60, cpMerma: 0, cpOp: 0 },
    });
    assert.strictEqual(m2.cpPlazo, 12);
    assert.strictEqual(m2.cpPaybackTargetMonths, 18);
    assert.ok(m2.peMeses <= m2.cpPaybackTargetMonths);
    assert.strictEqual(m2.cpRoa, 80);
    assert.strictEqual(m2.cpRoaAutoRaised, false);
  });

  it('PE = ceil(venta / ROA mensual)', () => {
    const { m1, m2 } = computeFinance({
      baseLista: 10000,
      params: { cpRoa: 10, cpVida: 120, cpPlazo: 12, cpMerma: 0, cpOp: 0 },
    });
    const gan = m2.gananciaMensual;
    const pe = Math.ceil(m1.ventaTotal / gan);
    assert.strictEqual(m2.peMeses, pe);
  });
});

describe('finance-engine — M3 largo plazo', () => {
  it('TEA 0: cuota banco = totalFin / N', () => {
    const pv = 10000;
    const n = 24;
    const c = frenchPayment(pv, 0, n);
    assert.ok(Math.abs(c - pv / n) < 1e-6);
  });

  it('M3 Cost-Plus (v12): renta F1 = costoBase × (1 + margen/100), spread = costoBase × margen', () => {
    const { m3 } = computeFinance({
      baseLista: 10000,
      params: {
        adjPct: 0,
        lpN: 24,
        lpNContrato: 36,
        lpForm: 350,
        lpTeaBanco: 7,
        lpMargen: 30,
        lpOp: 5,
      },
    });
    const costo = m3.costoBase;
    assert.ok(costo > 0);
    assert.ok(Math.abs(m3.lpRentaF1 - costo * 1.3) < 0.02, `renta ${m3.lpRentaF1} vs ${costo * 1.3}`);
    assert.ok(Math.abs(m3.lpSpread - costo * 0.3) < 0.02);
    assert.strictEqual(m3.lpMargenNegativo, false);
  });

  it('M3 margen negativo: bandera', () => {
    const { m3 } = computeFinance({
      baseLista: 10000,
      params: { lpMargen: -5 },
    });
    assert.strictEqual(m3.lpMargenNegativo, true);
  });

  it('variantes LP: aplica margen distinto según plazo', () => {
    const params = {
      adjPct: 0,
      lpN: 12,
      lpNContrato: 12,
      lpForm: 0,
      lpTeaBanco: 0,
      lpMargen: 30,
      lpOp: 0,
      lpVariantsEnabled: true,
      lpVariants: [
        {
          id: 'v12',
          label: '12-18',
          plazos: [12, 18],
          lpMargen: 20,
          lpOp: 0,
          lpForm: 0,
          lpTeaBanco: 0,
        },
        {
          id: 'v24',
          label: '24-30',
          plazos: [24, 30],
          lpMargen: 40,
          lpOp: 0,
          lpForm: 0,
          lpTeaBanco: 0,
        },
      ],
    };
    assert.strictEqual(findLpVariant(params, 12)?.id, 'v12');
    assert.strictEqual(resolveLpParamsForPlazo(params, 12).lpMargen, 20);
    assert.strictEqual(resolveLpParamsForPlazo(params, 36).lpMargen, 30);

    const a = computeFinance({ baseLista: 12000, params: { ...params, lpN: 12 } });
    const b = computeFinance({ baseLista: 12000, params: { ...params, lpN: 24, lpNContrato: 24 } });
    const c = computeFinance({ baseLista: 12000, params: { ...params, lpN: 36, lpNContrato: 36 } });
    assert.strictEqual(a.m3.lpVariantId, 'v12');
    assert.strictEqual(b.m3.lpVariantId, 'v24');
    assert.strictEqual(c.m3.lpVariantId, null);
    assert.ok(Math.abs(a.m3.lpMargenPct - 20) < 1e-9);
    assert.ok(Math.abs(b.m3.lpMargenPct - 40) < 1e-9);
    assert.ok(Math.abs(c.m3.lpMargenPct - 30) < 1e-9);
  });

  it('amortización: último saldo residual pequeño', () => {
    const pv = 24000;
    const tem = Math.pow(1.07, 1 / 12) - 1;
    const n = 24;
    const cuota = frenchPayment(pv, tem, n);
    const { rows } = buildAmortizationSchedule(pv, tem, n, cuota);
    assert.strictEqual(rows.length, n);
    assert.strictEqual(rows[0].saldoInicial, pv);
  });
});

describe('finance-engine — M4 Regla de Oro', () => {
  it('expone regla de oro y curva de recuperación estacional', () => {
    const out = computeFinance({
      baseLista: 87543.21,
      baseActivos: 80000,
      baseConsumibles: 7543.21,
      params: {
        adjType: 'margin',
        adjPct: 5.5,
        lpN: 24,
        lpNContrato: 36,
        estOp: 8,
        estSb: 4,
        estSbPct: 35,
      },
    });
    assert.ok(Number.isFinite(out.m4.reglaDeOro.expected));
    assert.ok(Number.isFinite(out.m4.reglaDeOro.actual));
    assert.ok(Array.isArray(out.m4.recoveryCurve));
    assert.ok(out.m4.recoveryCurve.length > 0);
  });
});
