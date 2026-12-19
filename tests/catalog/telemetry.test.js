import { createRequire } from 'module';
import { describe, it, expect } from 'vitest';

const require = createRequire(import.meta.url);
const {
  TELEMETRY_PREFIX,
  prefixReservedForTelemetry,
  applyTelemetryFlag,
  isTelemetryGroupKey,
  canMarkTelemetryEligible,
  sumEquivalentTelemetryQty,
  resolveTelemetryQty,
} = require('../../server/lib/telemetry.js');

describe('prefijo TEL', () => {
  it('reserva TEL para la categoría Telemetría', () => {
    expect(TELEMETRY_PREFIX).toBe('TEL');
    expect(prefixReservedForTelemetry('TEL', false).ok).toBe(false);
    expect(prefixReservedForTelemetry('tel', false).code).toBe('PREFIX_RESERVED');
    expect(prefixReservedForTelemetry('TEL', true).ok).toBe(true);
    expect(prefixReservedForTelemetry('SF', false).ok).toBe(true);
    expect(prefixReservedForTelemetry('EST', true).ok).toBe(false);
  });

  it('con el check apagado quita solo el grupo telemetría', () => {
    const lines = [
      { catalogItemId: 'a', componentGroupKey: 'template', qty: 1 },
      { catalogItemId: 'b', componentGroupKey: 'telemetry', qty: 2 },
    ];
    const off = applyTelemetryFlag(lines, false);
    expect(off.enabled).toBe(false);
    expect(off.lines).toHaveLength(1);
    expect(off.lines[0].catalogItemId).toBe('a');
    const on = applyTelemetryFlag(lines, true);
    expect(on.enabled).toBe(true);
    expect(on.lines).toHaveLength(2);
    expect(isTelemetryGroupKey('telemetry')).toBe(true);
    expect(isTelemetryGroupKey('template')).toBe(false);
  });
});

describe('puede usar telemetría', () => {
  it('permite ítems con dependencias; bloquea kit/PF y categoría TEL', () => {
    expect(canMarkTelemetryEligible({}).ok).toBe(true);
    expect(canMarkTelemetryEligible({ isKit: true }).ok).toBe(false);
    expect(canMarkTelemetryEligible({ isTelemetryCategory: true }).ok).toBe(false);
    expect(canMarkTelemetryEligible({ dependencyCount: 2 }).ok).toBe(true);
  });

  it('suma qty elegible del presupuesto incluyendo anidados y excluye telemetría', () => {
    const eligible = new Set(['sc', 'gs']);
    const n = sumEquivalentTelemetryQty(
      [
        { catalogItemId: 'sc', qty: 3, included: true },
        { catalogItemId: 'gs', qty: 1, componentGroupKey: 'nested:pf1', included: true },
        { catalogItemId: 'other', qty: 9, included: true },
        { catalogItemId: 'sc', qty: 2, componentGroupKey: 'telemetry', included: true },
        { catalogItemId: 'sc', qty: 1, isNestedKit: true, included: true },
        { catalogItemId: 'sc', qty: 2, isBundleHeader: true, bundleKind: 'INSTALL', included: true },
        { catalogItemId: 'sc', qty: 8, isBundleHeader: true, bundleKind: 'KIT', included: true },
      ],
      eligible
    );
    expect(n).toBe(6);
  });

  it('resuelve qty ONE / EQUIV / ZONE', () => {
    expect(resolveTelemetryQty('ONE', { equivalentQty: 5, zoneCount: 3 })).toBe(1);
    expect(resolveTelemetryQty('EQUIV', { equivalentQty: 5, zoneCount: 3 })).toBe(5);
    expect(resolveTelemetryQty('ZONE', { equivalentQty: 5, zoneCount: 3 })).toBe(3);
    expect(resolveTelemetryQty('EQUIV', { equivalentQty: 0 })).toBe(0);
  });
});
