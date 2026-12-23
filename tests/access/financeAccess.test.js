const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  pickSemiAdminFinancePatch,
  canEditAllFinance,
  financeEditableKeys,
  stampFinanceModuleSetters,
  pickSemiAdminModuleTogglePatch,
  semiadminMayToggleFinanceModules,
} = require('../../server/lib/financeAccess');

describe('permisos financieros por rol', () => {
  it('admin y superuser editan todo', () => {
    assert.strictEqual(canEditAllFinance({ role: 'ADMIN' }), true);
    assert.strictEqual(canEditAllFinance({ role: 'SUPERUSER' }), true);
    assert.strictEqual(financeEditableKeys({ role: 'ADMIN' }), null);
  });

  it('comercial no edita params financieros vía financeEditableKeys del server', () => {
    assert.deepStrictEqual(financeEditableKeys({ role: 'COMERCIAL' }), []);
  });

  it('semiadmin solo persiste plazos CP/LP y moneda de vista', () => {
    const patch = pickSemiAdminFinancePatch({
      adjPct: 8,
      adjType: 'discount',
      cpPlazo: 9,
      lpN: 36,
      lpNContrato: 48,
      displayCurrency: 'PEN',
      lpMargen: 99,
      estOp: 12,
      cmpPeriod: 60,
      commercialShowCp: true,
      lpVariantsEnabled: true,
    });
    assert.deepStrictEqual(patch, {
      cpPlazo: 9,
      displayCurrency: 'PEN',
      lpN: 36,
      lpNContrato: 48,
    });
  });

  it('semiadmin activa CP/LP en proyecto propio y no pisa tasas', () => {
    const result = pickSemiAdminModuleTogglePatch(
      { enableCp: true, enableLp: false, lpMargen: 40 },
      { enableCp: false, enableLp: true, commercialShowLp: true },
      { allowedScope: true }
    );
    assert.deepStrictEqual(result.patch, {
      enableCp: true,
      enableLp: false,
      commercialShowLp: false,
    });
  });

  it('semiadmin no cambia un módulo que dejó un admin', () => {
    const result = pickSemiAdminModuleTogglePatch(
      { enableCp: false },
      { enableCp: true, cpModuleSetByRole: 'ADMIN' },
      { allowedScope: true }
    );
    assert.strictEqual(result.errorCode, 'FINANCE_MODULE_ADMIN_LOCKED');
  });

  it('semiadmin sí altera un módulo que dejó el superusuario', () => {
    const result = pickSemiAdminModuleTogglePatch(
      { enableLp: false },
      { enableLp: true, lpModuleSetByRole: 'SUPERUSER', commercialShowLp: true },
      { allowedScope: true }
    );
    assert.deepStrictEqual(result.patch, { enableLp: false, commercialShowLp: false });
  });

  it('el sello de admin se conserva si el admin guarda sin mover el toggle', () => {
    const next = stampFinanceModuleSetters(
      { enableCp: true, cpModuleSetByRole: 'ADMIN' },
      { enableCp: true, cpPlazo: 8, cpModuleSetByRole: 'SUPERUSER' },
      'ADMIN'
    );
    assert.strictEqual(next.cpModuleSetByRole, 'ADMIN');
  });

  it('un cambio del superusuario libera el módulo para el semiadmin', () => {
    const next = stampFinanceModuleSetters(
      { enableCp: true, cpModuleSetByRole: 'ADMIN' },
      { enableCp: false },
      'SUPERUSER'
    );
    assert.strictEqual(next.enableCp, false);
    assert.strictEqual(next.cpModuleSetByRole, 'SUPERUSER');
  });

  it('semiadmin solo mueve módulos de su proyecto o de su comercial', () => {
    const semi = { id: 'semi-1', role: 'SEMIADMIN' };
    assert.strictEqual(semiadminMayToggleFinanceModules(semi, { created_by: 'semi-1' }, {}), true);
    assert.strictEqual(
      semiadminMayToggleFinanceModules(semi, { created_by: 'com-1' }, { isTeamCommercial: true }),
      true
    );
    assert.strictEqual(
      semiadminMayToggleFinanceModules(semi, { created_by: 'other' }, { isGroupAccess: true }),
      false
    );
  });
});
