const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  commercialModuleAllowed,
  hasExplicitFinanceModuleFlags,
  resolveCommercialAllowedModules,
  resolveCommercialModules,
  pickCommercialShowPatch,
  sanitizeBudgetItemsResponse,
} = require('../../server/lib/commercialVisibility');

describe('visibilidad financiera del comercial', () => {
  const comercialM1 = {
    role: 'COMERCIAL',
    can_see_finance_m1: true,
    can_see_finance_cp: false,
    can_see_finance_lp: false,
    can_see_finance_est: false,
  };

  it('con venta directa autorizada, M1 va a la propuesta aunque commercialShowM1 esté apagado', () => {
    assert.strictEqual(hasExplicitFinanceModuleFlags(comercialM1), true);
    assert.strictEqual(commercialModuleAllowed(comercialM1, 'm1'), true);
    assert.strictEqual(commercialModuleAllowed(comercialM1, 'cp'), false);
    const mods = resolveCommercialModules(comercialM1, { commercialShowM1: false });
    assert.strictEqual(mods.m1, true);
    assert.strictEqual(mods.cp, false);
  });

  it('CP/LP/Est requieren inclusión en la cotización además del permiso', () => {
    const user = {
      role: 'COMERCIAL',
      can_see_finance_m1: true,
      can_see_finance_cp: true,
    };
    const off = resolveCommercialModules(user, { commercialShowCp: false, enableCp: true });
    assert.strictEqual(off.cp, false);
    const on = resolveCommercialModules(user, { commercialShowCp: true, enableCp: true });
    assert.strictEqual(on.cp, true);
  });

  it('con M1 persiste margen/descuento y no parámetros internos de otros módulos', () => {
    const patch = pickCommercialShowPatch(
      {
        commercialShowM1: true,
        commercialShowCp: true,
        adjPct: 12.5,
        adjType: 'discount',
        lpMargen: 99,
      },
      comercialM1
    );
    assert.deepStrictEqual(patch, {
      commercialShowM1: true,
      adjPct: 12.5,
      adjType: 'discount',
    });
  });

  it('sin permiso M1 no persiste margen ni descuento', () => {
    const user = { role: 'COMERCIAL', can_see_finance_cp: true };
    const patch = pickCommercialShowPatch(
      { adjPct: 40, adjType: 'margin', commercialShowCp: true },
      user
    );
    assert.deepStrictEqual(patch, { commercialShowCp: true });
  });

  it('sin flags explícitos puede activar cualquier módulo en la cotización', () => {
    const user = { role: 'COMERCIAL' };
    const allowed = resolveCommercialAllowedModules(user);
    assert.deepStrictEqual(allowed, { m1: true, cp: true, lp: true, est: true });
    const mods = resolveCommercialModules(user, { commercialShowM1: false });
    assert.strictEqual(mods.m1, false);
  });

  it('el comercial ve precios unitarios de partidas (el cambio de catálogo va por solicitud)', () => {
    const data = sanitizeBudgetItemsResponse(comercialM1, {
      items: [{ id: '1', unitPrice: 100, subtotal: 200, applyAdjustment: true }],
      totals: { lista: 200, listaAdj: 200, listaExempt: 0, activos: 200, consumibles: 0 },
    });
    assert.strictEqual(data.items[0].unitPrice, 100);
    assert.strictEqual(data.items[0].applyAdjustment, true);
    assert.strictEqual(data.totals.lista, 200);
    assert.strictEqual(data.priceVisibility, 'kit_total_only');
  });

  it('oculta precios de componentes de kit a comercial y semiadmin; admin sí los ve', () => {
    const raw = {
      items: [
        {
          id: 'h1',
          isBundleHeader: true,
          unitPrice: 1000,
          subtotal: 1000,
        },
        {
          id: 'c1',
          isBundleComponent: true,
          unitPrice: 400,
          officialUnitPrice: 400,
          subtotal: 400,
        },
        { id: 's1', unitPrice: 50, subtotal: 50 },
      ],
      totals: { lista: 1050 },
    };
    const com = sanitizeBudgetItemsResponse({ role: 'COMERCIAL' }, raw);
    const semi = sanitizeBudgetItemsResponse({ role: 'SEMIADMIN' }, raw);
    const admin = sanitizeBudgetItemsResponse({ role: 'ADMIN' }, raw);
    const su = sanitizeBudgetItemsResponse({ role: 'SUPERUSER' }, raw);

    assert.strictEqual(com.items[0].unitPrice, 1000);
    assert.strictEqual(com.items[1].unitPrice, null);
    assert.strictEqual(com.items[1].officialUnitPrice, null);
    assert.strictEqual(com.items[1].subtotal, null);
    assert.strictEqual(com.items[2].unitPrice, 50);
    assert.strictEqual(com.priceVisibility, 'kit_total_only');

    assert.strictEqual(semi.items[1].unitPrice, null);
    assert.strictEqual(semi.priceVisibility, 'kit_total_only');

    assert.strictEqual(admin.items[1].unitPrice, 400);
    assert.strictEqual(admin.priceVisibility, 'full');
    assert.strictEqual(su.items[1].unitPrice, 400);
    assert.strictEqual(su.priceVisibility, 'full');
  });

  it('oculta ítems no liberados a comercial y semiadmin', () => {
    const { sanitizeCatalogData } = require('../../server/lib/commercialVisibility');
    const raw = {
      categories: [],
      items: [
        { id: 'a', released: true, unitPrice: 10 },
        { id: 'b', released: false, unitPrice: 99 },
      ],
    };
    const com = sanitizeCatalogData({ role: 'COMERCIAL' }, raw);
    const semi = sanitizeCatalogData({ role: 'SEMIADMIN' }, raw);
    const admin = sanitizeCatalogData({ role: 'ADMIN' }, raw);
    assert.strictEqual(com.items.length, 1);
    assert.strictEqual(semi.items.length, 1);
    assert.strictEqual(admin.items.length, 2);
  });
});
