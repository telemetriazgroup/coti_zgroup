/**
 * Agrupación Forma ISO/MARCO: sector único con sort decimal (padre+0.5).
 */
import { describe, it, expect } from 'vitest';

function installGroupKey(parentId) {
  return `install:${parentId}`;
}

function roundGroupSort(n) {
  return Math.round(Number(n) * 10000) / 10000;
}

function toGroupSort(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return roundGroupSort(n);
}

function resolveInstallFormGroupSort(parentLine, allLines, gKey) {
  const parentSort = toGroupSort(parentLine?.componentGroupSort);
  const existing = (allLines || []).find((l) => (l.componentGroupKey || '') === gKey);
  const existingSort = existing != null ? toGroupSort(existing.componentGroupSort) : NaN;
  if (Number.isFinite(existingSort) && existingSort > 0 && existingSort !== parentSort) {
    return existingSort;
  }
  return roundGroupSort(parentSort + 0.5);
}

function groupKeyRank(key) {
  const k = String(key || '');
  if (k.startsWith('nested:')) return 1;
  if (k.startsWith('install:')) return 2;
  if (k === 'telemetry') return 9;
  return 0;
}

function sortKitModalLines(list) {
  return [...(list || [])].sort((a, b) => {
    const ga = toGroupSort(a.componentGroupSort);
    const gb = toGroupSort(b.componentGroupSort);
    if (ga !== gb) return ga - gb;
    const ra = groupKeyRank(a.componentGroupKey);
    const rb = groupKeyRank(b.componentGroupKey);
    if (ra !== rb) return ra - rb;
    const ka = String(a.componentGroupKey || '');
    const kb = String(b.componentGroupKey || '');
    if (ka !== kb) return ka.localeCompare(kb);
    return String(a.codigo || '').localeCompare(String(b.codigo || ''), 'es', { numeric: true });
  });
}

function countFormHeaders(lines) {
  let n = 0;
  let prevSig = null;
  for (const l of lines) {
    const gKey = String(l.componentGroupKey || '');
    if (!gKey.startsWith('install:')) {
      prevSig = gKey || 'template';
      continue;
    }
    if (gKey !== prevSig) n += 1;
    prevSig = gKey;
  }
  return n;
}

describe('kit install form grouping (decimal sort)', () => {
  const parentId = 'pu-0004-id';
  const nestedKey = 'nested:pf-0025';
  const installKey = installGroupKey(parentId);

  it('asigna padre+0.5 cuando no hay bloque Forma previo', () => {
    const parent = { catalogItemId: parentId, componentGroupSort: 2, codigo: 'PU-0004' };
    const lines = [
      { codigo: 'AC-0019', componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'PU-0004', catalogItemId: parentId, componentGroupKey: nestedKey, componentGroupSort: 2 },
    ];
    expect(resolveInstallFormGroupSort(parent, lines, installKey)).toBe(2.5);
  });

  it('conserva sort decimal existente al cambiar ISO→MARCO', () => {
    const parent = { catalogItemId: parentId, componentGroupSort: 2, codigo: 'PU-0004' };
    const lines = [
      { codigo: 'TE-0012', componentGroupKey: installKey, componentGroupSort: 2.5, installParentId: parentId },
    ];
    expect(resolveInstallFormGroupSort(parent, lines, installKey)).toBe(2.5);
  });

  it('si Forma chocaba con el anidado, lo separa a +0.5', () => {
    const parent = { catalogItemId: parentId, componentGroupSort: 3, codigo: 'PU-0004' };
    const lines = [
      { codigo: 'AC-0021', componentGroupKey: installKey, componentGroupSort: 3, installParentId: parentId },
    ];
    expect(resolveInstallFormGroupSort(parent, lines, installKey)).toBe(3.5);
  });

  it('con padre+0.5, Forma queda en un solo sector después del anidado', () => {
    const lines = [
      { codigo: 'AC-0021', componentGroupKey: installKey, componentGroupSort: 2.5, installParentId: parentId },
      { codigo: 'AC-0019', componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'TE-0014', componentGroupKey: installKey, componentGroupSort: 2.5, installParentId: parentId },
      { codigo: 'PU-0004', componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'TE-0012', componentGroupKey: installKey, componentGroupSort: 2.5, installParentId: parentId },
      { codigo: 'TE-0004', componentGroupKey: nestedKey, componentGroupSort: 2 },
    ];
    const sorted = sortKitModalLines(lines);
    expect(countFormHeaders(sorted)).toBe(1);
    const lastNested = Math.max(
      ...sorted.map((l, i) => (l.componentGroupKey === nestedKey ? i : -1))
    );
    const firstForm = sorted.findIndex((l) => l.componentGroupKey === installKey);
    expect(firstForm).toBeGreaterThan(lastNested);
  });
});
