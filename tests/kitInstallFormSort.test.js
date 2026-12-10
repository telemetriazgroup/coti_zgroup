/**
 * Agrupación Forma ISO/MARCO en KitInstanceModal: un solo sector contiguo.
 */
import { describe, it, expect } from 'vitest';

function installGroupKey(parentId) {
  return `install:${parentId}`;
}

function resolveInstallFormGroupSort(parentLine, allLines, gKey) {
  const parentSort = Number(parentLine?.componentGroupSort) || 0;
  const existing = (allLines || []).find((l) => (l.componentGroupKey || '') === gKey);
  const existingSort = existing != null ? Number(existing.componentGroupSort) : NaN;
  if (Number.isFinite(existingSort) && existingSort > 0 && existingSort !== parentSort) {
    return existingSort;
  }
  return parentSort + 0.5;
}

function sortKitModalLines(list) {
  return [...(list || [])].sort((a, b) => {
    const ga = Number(a.componentGroupSort) || 0;
    const gb = Number(b.componentGroupSort) || 0;
    if (ga !== gb) return ga - gb;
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

describe('kit install form grouping', () => {
  const parentId = 'pu-0004-id';
  const nestedKey = 'nested:pf-0025';
  const installKey = installGroupKey(parentId);

  it('no reutiliza el sort entero del anidado (evita intercalado AC/TE)', () => {
    const parent = { catalogItemId: parentId, componentGroupSort: 2, codigo: 'PU-0004' };
    const lines = [
      { codigo: 'AC-0019', componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'PU-0004', catalogItemId: parentId, componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'TE-0004', componentGroupKey: nestedKey, componentGroupSort: 2 },
    ];
    expect(resolveInstallFormGroupSort(parent, lines, installKey)).toBe(2.5);
  });

  it('al cambiar ISO→MARCO conserva el sort del bloque Forma existente', () => {
    const parent = { catalogItemId: parentId, componentGroupSort: 2, codigo: 'PU-0004' };
    const lines = [
      { codigo: 'TE-0012', componentGroupKey: installKey, componentGroupSort: 3, installParentId: parentId },
      { codigo: 'TE-0014', componentGroupKey: installKey, componentGroupSort: 3, installParentId: parentId },
    ];
    expect(resolveInstallFormGroupSort(parent, lines, installKey)).toBe(3);
  });

  it('si el bloque Forma ya chocaba con el sort del anidado, lo separa a +0.5', () => {
    const parent = { catalogItemId: parentId, componentGroupSort: 2, codigo: 'PU-0004' };
    const lines = [
      { codigo: 'AC-0021', componentGroupKey: installKey, componentGroupSort: 2, installParentId: parentId },
    ];
    expect(resolveInstallFormGroupSort(parent, lines, installKey)).toBe(2.5);
  });

  it('tras ordenar, Forma MARCO queda en un solo sector aunque códigos se intercalen con anidado', () => {
    const mixed = [
      { codigo: 'AC-0021', componentGroupKey: installKey, componentGroupSort: 2, installParentId: parentId },
      { codigo: 'AC-0019', componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'AC-0117', componentGroupKey: installKey, componentGroupSort: 2, installParentId: parentId },
      { codigo: 'PU-0004', componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'TE-0012', componentGroupKey: installKey, componentGroupSort: 2, installParentId: parentId },
      { codigo: 'TE-0004', componentGroupKey: nestedKey, componentGroupSort: 2 },
      { codigo: 'TE-0014', componentGroupKey: installKey, componentGroupSort: 2, installParentId: parentId },
    ];
    // Mismo sort → se intercalaba → 2 encabezados Forma
    expect(countFormHeaders(sortKitModalLines(mixed))).toBe(1);

    const fixed = mixed.map((l) =>
      l.componentGroupKey === installKey ? { ...l, componentGroupSort: 2.5 } : l
    );
    const sorted = sortKitModalLines(fixed);
    expect(countFormHeaders(sorted)).toBe(1);
    const formIdx = sorted
      .map((l, i) => (l.componentGroupKey === installKey ? i : -1))
      .filter((i) => i >= 0);
    expect(formIdx[formIdx.length - 1] - formIdx[0] + 1).toBe(formIdx.length);
  });
});
