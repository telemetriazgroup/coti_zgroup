import { describe, it } from 'vitest';
import assert from 'node:assert';
import {
  computeKitPriceRange,
  computeKitPriceRangeRecursive,
  selectDefaultDeps,
  expandDefaultLeaves,
  computeKitDefaultPrice,
  formatKitPriceRange,
} from '../../shared/kitPriceRange.cjs';
import { validateKitSelection } from '../../server/lib/catalogKit.js';

describe('kitPriceRange', () => {
  it('legacy: min = más barato, max = suma (200 a 900)', () => {
    const range = computeKitPriceRange(
      [
        { qty: 1, unitPrice: 200 },
        { qty: 1, unitPrice: 300 },
        { qty: 1, unitPrice: 400 },
      ],
      'LEGACY'
    );
    assert.strictEqual(range.min, 200);
    assert.strictEqual(range.max, 900);
    assert.strictEqual(range.priceDisplay, 'RANGE');
  });

  it('builder SINGLE: fijos + min/max por grupo', () => {
    const range = computeKitPriceRange(
      [
        { qty: 1, unitPrice: 100, role: 'FIXED' },
        { qty: 1, unitPrice: 50, role: 'OPTION', optionGroupKey: 'ram' },
        { qty: 1, unitPrice: 80, role: 'OPTION', optionGroupKey: 'ram' },
        { qty: 1, unitPrice: 200, role: 'OPTION', optionGroupKey: 'cpu' },
        { qty: 1, unitPrice: 400, role: 'OPTION', optionGroupKey: 'cpu' },
      ],
      'BUILDER'
    );
    assert.strictEqual(range.min, 100 + 50 + 200);
    assert.strictEqual(range.max, 100 + 80 + 400);
  });

  it('builder MULTI: min = fijos (0 opciones); max = fijos + suma del grupo', () => {
    const range = computeKitPriceRange(
      [
        { qty: 1, unitPrice: 100, role: 'FIXED' },
        {
          qty: 1,
          unitPrice: 50,
          role: 'OPTION',
          optionGroupKey: 'extras',
          optionGroupSelection: 'MULTI',
        },
        {
          qty: 1,
          unitPrice: 80,
          role: 'OPTION',
          optionGroupKey: 'extras',
          optionGroupSelection: 'MULTI',
        },
        {
          qty: 1,
          unitPrice: 200,
          role: 'OPTION',
          optionGroupKey: 'cpu',
          optionGroupSelection: 'SINGLE',
        },
        {
          qty: 1,
          unitPrice: 400,
          role: 'OPTION',
          optionGroupKey: 'cpu',
          optionGroupSelection: 'SINGLE',
        },
      ],
      'BUILDER'
    );
    assert.strictEqual(range.min, 100 + 200);
    assert.strictEqual(range.max, 100 + 50 + 80 + 400);
  });

  it('formatea rango', () => {
    assert.ok(formatKitPriceRange(200, 900).includes('200.00'));
    assert.ok(formatKitPriceRange(200, 900).includes('900.00'));
  });
});

describe('selectDefaultDeps / expandDefaultLeaves', () => {
  const gpuModule = [
    { childItemId: 'pad', qty: 1, role: 'FIXED', unitPrice: 14, codigo: 'DCON-0004' },
    {
      childItemId: 'gpu4070',
      qty: 1,
      role: 'OPTION',
      optionGroupKey: 'gpu',
      isDefault: true,
      unitPrice: 599,
      codigo: 'DGPU-0001',
    },
    {
      childItemId: 'gpu4080',
      qty: 1,
      role: 'OPTION',
      optionGroupKey: 'gpu',
      unitPrice: 999,
      codigo: 'DGPU-0002',
    },
    {
      childItemId: 'paste',
      qty: 1,
      role: 'OPTION',
      optionGroupKey: 'thermal',
      isDefault: true,
      unitPrice: 12.5,
      codigo: 'DCON-0001',
    },
    {
      childItemId: 'alcohol',
      qty: 1,
      role: 'OPTION',
      optionGroupKey: 'thermal',
      unitPrice: 6.5,
      codigo: 'DCON-0003',
    },
  ];

  const aurora = [
    { childItemId: 'case', qty: 1, role: 'FIXED', unitPrice: 249, codigo: 'DCASE-0001' },
    { childItemId: 'mb', qty: 1, role: 'FIXED', unitPrice: 320, codigo: 'DMBD-0001' },
    {
      childItemId: 'cpu',
      qty: 1,
      role: 'OPTION',
      optionGroupKey: 'cpu',
      isDefault: true,
      unitPrice: 389,
      codigo: 'DCPU-0001',
    },
    {
      childItemId: 'cpu2',
      qty: 1,
      role: 'OPTION',
      optionGroupKey: 'cpu',
      unitPrice: 549,
      codigo: 'DCPU-0002',
    },
    {
      childItemId: 'gpu-mod',
      qty: 1,
      role: 'FIXED',
      isKit: true,
      nestedMode: 'BUILDER',
      nestedDeps: gpuModule,
      unitPrice: 0,
      codigo: 'DPF-0001',
    },
  ];

  it('elige is_default por grupo; si no hay, la primera', () => {
    const sel = selectDefaultDeps(
      [
        { childItemId: 'a', role: 'OPTION', optionGroupKey: 'g', unitPrice: 10, sortOrder: 2 },
        { childItemId: 'b', role: 'OPTION', optionGroupKey: 'g', unitPrice: 20, sortOrder: 1 },
      ],
      'BUILDER'
    );
    assert.strictEqual(sel.length, 1);
    assert.strictEqual(sel[0].childItemId, 'b');
  });

  it('MULTI: selecciona todas las isDefault (puede ser 0)', () => {
    const none = selectDefaultDeps(
      [
        {
          childItemId: 'a',
          role: 'OPTION',
          optionGroupKey: 'g',
          optionGroupSelection: 'MULTI',
          unitPrice: 10,
        },
        {
          childItemId: 'b',
          role: 'OPTION',
          optionGroupKey: 'g',
          optionGroupSelection: 'MULTI',
          unitPrice: 20,
        },
      ],
      'BUILDER'
    );
    assert.strictEqual(none.length, 0);

    const both = selectDefaultDeps(
      [
        {
          childItemId: 'a',
          role: 'OPTION',
          optionGroupKey: 'g',
          optionGroupSelection: 'MULTI',
          isDefault: true,
          unitPrice: 10,
        },
        {
          childItemId: 'b',
          role: 'OPTION',
          optionGroupKey: 'g',
          optionGroupSelection: 'MULTI',
          isDefault: true,
          unitPrice: 20,
        },
        {
          childItemId: 'c',
          role: 'OPTION',
          optionGroupKey: 'g',
          optionGroupSelection: 'MULTI',
          unitPrice: 30,
        },
      ],
      'BUILDER'
    );
    assert.strictEqual(both.length, 2);
    assert.deepStrictEqual(
      both.map((d) => d.childItemId).sort(),
      ['a', 'b']
    );
  });

  it('DPF-0001 default leaves: pad + 4070 + paste', () => {
    const { total, leaves } = computeKitDefaultPrice(gpuModule, 'BUILDER');
    assert.strictEqual(leaves.length, 3);
    assert.strictEqual(total, round2(14 + 599 + 12.5));
  });

  it('DPF-0002 ⊃ DPF-0001: precio default incluye módulo GPU', () => {
    const { total, leaves } = computeKitDefaultPrice(aurora, 'BUILDER');
    assert.ok(leaves.some((l) => l.codigo === 'DGPU-0001'));
    assert.ok(leaves.some((l) => l.codigo === 'DCASE-0001'));
    assert.ok(!leaves.some((l) => l.codigo === 'DPF-0001'));
    assert.strictEqual(total, round2(249 + 320 + 389 + 14 + 599 + 12.5));
  });

  it('rango recursivo: min/max del padre incluye rango del módulo GPU', () => {
    const range = computeKitPriceRangeRecursive(aurora, 'BUILDER', { maxDepth: 3 });
    // Rango del hijo usa min/max de opciones (no solo defaults): thermal min=6.5
    const gpuMin = 14 + 599 + 6.5;
    const gpuMax = 14 + 999 + 12.5;
    assert.strictEqual(range.min, round2(249 + 320 + gpuMin + 389));
    assert.strictEqual(range.max, round2(249 + 320 + gpuMax + 549));
    assert.strictEqual(range.priceDisplay, 'RANGE');
  });

  it('mercado INTERNACIONAL usa unitPriceIntl en hojas', () => {
    const deps = [
      {
        childItemId: 'x',
        qty: 1,
        role: 'FIXED',
        unitPrice: 100,
        hasDualPrice: true,
        unitPriceIntl: 85,
      },
    ];
    const nat = computeKitDefaultPrice(deps, 'BUILDER', { market: 'NACIONAL' });
    const intl = computeKitDefaultPrice(deps, 'BUILDER', { market: 'INTERNACIONAL' });
    assert.strictEqual(nat.total, 100);
    assert.strictEqual(intl.total, 85);
  });

  it('expandDefaultLeaves anida nestedParentId del módulo', () => {
    const leaves = expandDefaultLeaves(aurora, 'BUILDER');
    const gpuLeaf = leaves.find((l) => l.codigo === 'DGPU-0001');
    assert.ok(gpuLeaf);
    assert.strictEqual(gpuLeaf.nestedParentId, 'gpu-mod');
  });
});

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

describe('validateKitSelection', () => {
  it('legacy exige al menos un componente', () => {
    const r = validateKitSelection({ kit_config_mode: 'LEGACY' }, []);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.code, 'KIT_EMPTY_SELECTION');
  });

  it('builder SINGLE exige una opción por grupo', () => {
    const deps = [
      { childItemId: 'f1', role: 'FIXED', child: { codigo: 'F1', isKit: false } },
      {
        childItemId: 'a',
        role: 'OPTION',
        optionGroupKey: 'ram',
        optionGroupLabel: 'RAM',
        optionGroupSelection: 'SINGLE',
        child: { codigo: 'A', isKit: false },
      },
      {
        childItemId: 'b',
        role: 'OPTION',
        optionGroupKey: 'ram',
        optionGroupLabel: 'RAM',
        optionGroupSelection: 'SINGLE',
        child: { codigo: 'B', isKit: false },
      },
    ];
    const bad = validateKitSelection(
      { kit_config_mode: 'BUILDER' },
      [
        { catalogItemId: 'f1', included: true },
        { catalogItemId: 'a', included: true },
        { catalogItemId: 'b', included: true },
      ],
      deps
    );
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.code, 'KIT_GROUP_SELECT_ONE');

    const ok = validateKitSelection(
      { kit_config_mode: 'BUILDER' },
      [
        { catalogItemId: 'f1', included: true },
        { catalogItemId: 'a', included: true },
      ],
      deps
    );
    assert.strictEqual(ok.ok, true);
  });

  it('builder MULTI permite 0..N opciones', () => {
    const deps = [
      { childItemId: 'f1', role: 'FIXED', child: { codigo: 'F1', isKit: false } },
      {
        childItemId: 'a',
        role: 'OPTION',
        optionGroupKey: 'extras',
        optionGroupLabel: 'Extras',
        optionGroupSelection: 'MULTI',
        child: { codigo: 'A', isKit: false },
      },
      {
        childItemId: 'b',
        role: 'OPTION',
        optionGroupKey: 'extras',
        optionGroupLabel: 'Extras',
        optionGroupSelection: 'MULTI',
        child: { codigo: 'B', isKit: false },
      },
    ];
    const none = validateKitSelection(
      { kit_config_mode: 'BUILDER' },
      [{ catalogItemId: 'f1', included: true }],
      deps
    );
    assert.strictEqual(none.ok, true);

    const both = validateKitSelection(
      { kit_config_mode: 'BUILDER' },
      [
        { catalogItemId: 'f1', included: true },
        { catalogItemId: 'a', included: true },
        { catalogItemId: 'b', included: true },
      ],
      deps
    );
    assert.strictEqual(both.ok, true);
  });

  it('builder exige configurar PF anidado fijo', () => {
    const deps = [
      {
        childItemId: 'nested-kit',
        role: 'FIXED',
        child: { codigo: 'PF-2', isKit: true },
      },
    ];
    const bad = validateKitSelection(
      { kit_config_mode: 'BUILDER' },
      [{ catalogItemId: 'leaf', included: true, componentGroupKey: 'template' }],
      deps
    );
    assert.strictEqual(bad.ok, false);
    assert.strictEqual(bad.code, 'KIT_NESTED_REQUIRED');

    const ok = validateKitSelection(
      { kit_config_mode: 'BUILDER' },
      [
        {
          catalogItemId: 'leaf',
          included: true,
          componentGroupKey: 'nested:nested-kit',
        },
      ],
      deps
    );
    assert.strictEqual(ok.ok, true);
  });
});
