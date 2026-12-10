const { describe, expect, it } = require('vitest');
const { normalizeFormsPayload } = require('../shared/installFormsNormalize.cjs');

describe('normalizeFormsPayload', () => {
  it('rejects empty forms', () => {
    const r = normalizeFormsPayload([]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('FORMS_REQUIRED');
  });

  it('allows same child in different forms with different qty', () => {
    const child = '11111111-1111-1111-1111-111111111111';
    const r = normalizeFormsPayload([
      {
        code: 'ISO',
        label: 'ISO',
        isDefault: true,
        dependencies: [{ childItemId: child, qty: 2.5 }],
      },
      {
        code: 'MARCO',
        label: 'MARCO',
        dependencies: [
          { childItemId: child, qty: 3 },
          { childItemId: '22222222-2222-2222-2222-222222222222', qty: 2 },
        ],
      },
    ]);
    expect(r.ok).toBe(true);
    expect(r.forms).toHaveLength(2);
    expect(r.forms[0].dependencies[0].qty).toBe(2.5);
    expect(r.forms[1].dependencies[0].qty).toBe(3);
    expect(r.forms.filter((f) => f.isDefault)).toHaveLength(1);
  });

  it('rejects duplicate child within same form', () => {
    const child = '11111111-1111-1111-1111-111111111111';
    const r = normalizeFormsPayload([
      {
        code: 'ISO',
        dependencies: [
          { childItemId: child, qty: 1 },
          { childItemId: child, qty: 2 },
        ],
      },
    ]);
    expect(r.ok).toBe(false);
    expect(r.code).toBe('DUPLICATE_DEP');
  });
});
