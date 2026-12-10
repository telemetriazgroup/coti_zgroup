const { describe, it } = require('node:test');
const assert = require('node:assert');
const {
  pickSemiAdminFinancePatch,
  canEditAllFinance,
  financeEditableKeys,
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
});
