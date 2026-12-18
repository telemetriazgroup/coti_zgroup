/**
 * Rangos de precio para Productos Finales (KIT).
 * Puro: sin I/O. Compatible CJS (Node) y Vite (import named).
 *
 * Legacy: min = mínimo (qty×price) de una sola dep; max = suma de todas.
 * Builder SINGLE: min/max = Σ(fijos) + Σ_grupos(min|max de una opción).
 * Builder MULTI: por grupo min += 0; max += suma de todas las opciones.
 *
 * Recursivo: un hijo KIT aporta min/max de su propio BOM (hasta maxDepth).
 */

const MAX_NEST_DEPTH = 3;

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

function normalizeMode(mode) {
  return String(mode || 'LEGACY').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';
}

function normalizeMarket(market) {
  return String(market || 'NACIONAL').toUpperCase() === 'INTERNACIONAL'
    ? 'INTERNACIONAL'
    : 'NACIONAL';
}

/**
 * Precio unitario de una hoja según mercado.
 * @param {object} node
 * @param {'NACIONAL'|'INTERNACIONAL'} market
 */
function nodeUnitPrice(node, market = 'NACIONAL') {
  const nat = Number(node?.unitPrice ?? node?.unit_price ?? 0) || 0;
  if (normalizeMarket(market) === 'INTERNACIONAL') {
    const hasDual = node?.hasDualPrice === true || node?.has_dual_price === true;
    const intl = node?.unitPriceIntl ?? node?.unit_price_intl;
    if (hasDual && intl != null && Number.isFinite(Number(intl))) return Number(intl);
  }
  return nat;
}

function lineAmount(dep, market = 'NACIONAL') {
  const qty = Number(dep.qty) || 0;
  return qty * nodeUnitPrice(dep, market);
}

function depRole(dep) {
  return String(dep.role || dep.depRole || 'OPTION').toUpperCase() === 'FIXED' ? 'FIXED' : 'OPTION';
}

function groupKeyOf(dep) {
  return dep.optionGroupKey || dep.option_group_key || '_ungrouped';
}

function sortDeps(a, b) {
  const sa = Number(a.sortOrder ?? a.optionGroupSort ?? a.sort ?? 0);
  const sb = Number(b.sortOrder ?? b.optionGroupSort ?? b.sort ?? 0);
  if (sa !== sb) return sa - sb;
  return String(a.codigo || a.childItemId || '').localeCompare(String(b.codigo || b.childItemId || ''), 'es', {
    numeric: true,
  });
}

function groupSelectionOf(dep) {
  return String(dep.optionGroupSelection || dep.option_group_selection || 'SINGLE').toUpperCase() ===
    'MULTI'
    ? 'MULTI'
    : 'SINGLE';
}

/**
 * Selecciona deps por defecto de un nivel.
 * BUILDER SINGLE: todos FIXED + una OPTION por grupo (isDefault o primera).
 * BUILDER MULTI: todos FIXED + todas las isDefault del grupo (puede ser 0).
 * LEGACY: todas las deps.
 * @param {Array} deps
 * @param {'LEGACY'|'BUILDER'} mode
 * @returns {Array}
 */
function selectDefaultDeps(deps, mode = 'LEGACY') {
  const list = Array.isArray(deps) ? [...deps] : [];
  const cfg = normalizeMode(mode);
  if (cfg !== 'BUILDER') return list;

  const selected = [];
  for (const d of list) {
    if (depRole(d) === 'FIXED') selected.push(d);
  }

  const groups = new Map();
  for (const d of list) {
    if (depRole(d) !== 'OPTION') continue;
    const g = groupKeyOf(d);
    if (!groups.has(g)) groups.set(g, { selection: 'SINGLE', opts: [] });
    const entry = groups.get(g);
    if (groupSelectionOf(d) === 'MULTI') entry.selection = 'MULTI';
    entry.opts.push(d);
  }
  for (const entry of groups.values()) {
    entry.opts.sort(sortDeps);
    if (entry.selection === 'MULTI') {
      const defaults = entry.opts.filter((o) => o.isDefault === true || o.is_default === true);
      selected.push(...defaults);
      continue;
    }
    const def = entry.opts.find((o) => o.isDefault === true || o.is_default === true);
    selected.push(def || entry.opts[0]);
  }
  return selected.filter(Boolean);
}

function isKitNode(dep) {
  return (
    dep?.isKit === true ||
    dep?.child?.isKit === true ||
    Array.isArray(dep?.nestedDeps)
  );
}

function nestedModeOf(dep) {
  return normalizeMode(
    dep.nestedMode || dep.kitConfigMode || dep.child?.kitConfigMode || dep.child?.kit_config_mode || 'LEGACY'
  );
}

function nestedDepsOf(dep) {
  if (Array.isArray(dep.nestedDeps)) return dep.nestedDeps;
  if (Array.isArray(dep.children)) return dep.children;
  return null;
}

/**
 * Monto min/max de una dep (hoja o KIT anidado).
 */
function depRangeAmount(dep, opts) {
  const qty = Number(dep.qty) || 0;
  const depth = opts.depth || 0;
  const maxDepth = opts.maxDepth != null ? opts.maxDepth : MAX_NEST_DEPTH;
  const market = normalizeMarket(opts.market);
  const nested = nestedDepsOf(dep);

  if (isKitNode(dep) && nested && nested.length && depth < maxDepth) {
    const inner = computeKitPriceRangeRecursive(nested, nestedModeOf(dep), {
      ...opts,
      depth: depth + 1,
      market,
    });
    return { min: round2(inner.min * qty), max: round2(inner.max * qty) };
  }

  // KIT sin árbol cargado: usar unitPriceMin/Max del hijo si existen
  if (isKitNode(dep) && (dep.unitPriceMin != null || dep.child?.unitPriceMin != null)) {
    const amin = Number(dep.unitPriceMin ?? dep.child?.unitPriceMin ?? nodeUnitPrice(dep, market)) || 0;
    const amax = Number(dep.unitPriceMax ?? dep.child?.unitPriceMax ?? nodeUnitPrice(dep, market)) || 0;
    return { min: round2(amin * qty), max: round2(amax * qty) };
  }

  // Ítem con formas de instalación: rango entre totales de formas (o precio de la forma elegida)
  if (
    dep.installFormsEnabled === true &&
    (dep.unitPriceMin != null || dep.unitPriceMax != null)
  ) {
    const amin = Number(dep.unitPriceMin ?? nodeUnitPrice(dep, market)) || 0;
    const amax = Number(dep.unitPriceMax ?? nodeUnitPrice(dep, market)) || 0;
    return { min: round2(amin * qty), max: round2(amax * qty) };
  }

  const amt = lineAmount(dep, market);
  return { min: amt, max: amt };
}

/**
 * @param {Array} deps
 * @param {'LEGACY'|'BUILDER'} mode
 * @returns {{ min: number, max: number, priceDisplay: string|null }}
 */
function computeKitPriceRange(deps, mode = 'LEGACY') {
  return computeKitPriceRangeRecursive(deps, mode, { depth: 0, maxDepth: 0 });
}

/**
 * Rango con recursión en hijos KIT (`nestedDeps`).
 * @param {Array} deps
 * @param {'LEGACY'|'BUILDER'} mode
 * @param {object} [opts]
 * @param {number} [opts.maxDepth=3]
 * @param {'NACIONAL'|'INTERNACIONAL'} [opts.market]
 * @param {number} [opts.depth] interno
 */
function computeKitPriceRangeRecursive(deps, mode = 'LEGACY', opts = {}) {
  const list = Array.isArray(deps) ? deps : [];
  if (list.length === 0) {
    return { min: 0, max: 0, priceDisplay: null };
  }

  const cfg = normalizeMode(mode);
  const market = normalizeMarket(opts.market);
  const rangeOpts = { ...opts, market };

  if (cfg === 'LEGACY') {
    const amounts = list.map((d) => depRangeAmount(d, rangeOpts)).filter((a) => Number.isFinite(a.min));
    if (!amounts.length) return { min: 0, max: 0, priceDisplay: null };
    const min = round2(Math.min(...amounts.map((a) => a.min)));
    const max = round2(amounts.reduce((s, a) => s + a.max, 0));
    return {
      min,
      max,
      priceDisplay: min === max ? 'SINGLE' : 'RANGE',
    };
  }

  let fixedMin = 0;
  let fixedMax = 0;
  const groups = new Map();
  for (const dep of list) {
    const role = depRole(dep);
    const amt = depRangeAmount(dep, rangeOpts);
    if (role === 'FIXED') {
      fixedMin += amt.min;
      fixedMax += amt.max;
      continue;
    }
    const gKey = groupKeyOf(dep);
    if (!groups.has(gKey)) {
      groups.set(gKey, { selection: groupSelectionOf(dep), amounts: [] });
    }
    const g = groups.get(gKey);
    if (groupSelectionOf(dep) === 'MULTI') g.selection = 'MULTI';
    g.amounts.push(amt);
  }

  let min = fixedMin;
  let max = fixedMax;
  for (const g of groups.values()) {
    if (!g.amounts.length) continue;
    if (g.selection === 'MULTI') {
      // 0..N: mínimo sin opciones; máximo = suma de todas
      max += g.amounts.reduce((s, a) => s + a.max, 0);
      continue;
    }
    min += Math.min(...g.amounts.map((a) => a.min));
    max += Math.max(...g.amounts.map((a) => a.max));
  }

  min = round2(min);
  max = round2(max);
  return {
    min,
    max,
    priceDisplay: min === max ? 'SINGLE' : 'RANGE',
  };
}

/**
 * Expande un BOM a hojas con selección por defecto (recursivo).
 * @param {Array} deps
 * @param {'LEGACY'|'BUILDER'} mode
 * @param {object} [opts]
 * @returns {Array<{ catalogItemId, codigo, descripcion, unidad, tipo, qty, unitPrice, nestedParentId, nestedPath, fromDefault }>}
 */
function expandDefaultLeaves(deps, mode = 'LEGACY', opts = {}) {
  const depth = opts.depth || 0;
  const maxDepth = opts.maxDepth != null ? opts.maxDepth : MAX_NEST_DEPTH;
  const market = normalizeMarket(opts.market);
  const parentKitId = opts.parentKitId || null;
  const nestedPath = opts.nestedPath || [];
  const qtyScale = Number(opts.qtyScale) || 1;
  const selected = selectDefaultDeps(deps, mode);
  const leaves = [];

  for (const dep of selected) {
    const qty = round2((Number(dep.qty) || 1) * qtyScale);
    const childId = dep.childItemId || dep.catalogItemId || dep.child?.id;
    const nested = nestedDepsOf(dep);

    if (isKitNode(dep) && nested && nested.length && depth < maxDepth) {
      const inner = expandDefaultLeaves(nested, nestedModeOf(dep), {
        ...opts,
        depth: depth + 1,
        market,
        parentKitId: childId,
        nestedPath: childId ? [...nestedPath, childId] : nestedPath,
        qtyScale: qty,
      });
      for (const leaf of inner) {
        leaves.push({
          ...leaf,
          nestedParentId: leaf.nestedParentId || childId,
          fromDefault: true,
        });
      }
      continue;
    }

    if (isKitNode(dep) && (!nested || !nested.length)) {
      // KIT opaco sin BOM: no aporta hoja de precio útil
      continue;
    }

    leaves.push({
      catalogItemId: childId,
      codigo: dep.codigo || dep.child?.codigo || '',
      descripcion: dep.descripcion || dep.child?.descripcion || '',
      unidad: dep.unidad || dep.child?.unidad || 'UND',
      tipo: dep.tipo || dep.child?.tipo || 'ACTIVO',
      qty,
      unitPrice: nodeUnitPrice(dep, market),
      hasDualPrice: dep.hasDualPrice === true || dep.child?.hasDualPrice === true,
      unitPriceIntl:
        dep.unitPriceIntl != null
          ? Number(dep.unitPriceIntl)
          : dep.child?.unitPriceIntl != null
            ? Number(dep.child.unitPriceIntl)
            : null,
      installFormsEnabled: dep.installFormsEnabled === true || dep.child?.installFormsEnabled === true,
      installFormId: dep.childInstallFormId || dep.installFormId || null,
      childInstallFormId: dep.childInstallFormId || null,
      nestedParentId: parentKitId,
      nestedPath,
      fromDefault: true,
      fromTemplate: true,
    });
  }

  return leaves;
}

/**
 * Precio de la configuración por defecto (suma de hojas).
 */
function computeKitDefaultPrice(deps, mode = 'LEGACY', opts = {}) {
  const leaves = expandDefaultLeaves(deps, mode, opts);
  const total = leaves.reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice), 0);
  return { total: round2(total), leaves };
}

function formatKitPriceRange(min, max, { locale = 'en-US' } = {}) {
  const a = Number(min);
  const b = Number(max);
  if (!Number.isFinite(a) && !Number.isFinite(b)) return '—';
  const fmt = (n) =>
    Number(n).toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  if (!Number.isFinite(a)) return fmt(b);
  if (!Number.isFinite(b)) return fmt(a);
  if (a === b) return fmt(a);
  return `${fmt(a)} – ${fmt(b)}`;
}

module.exports = {
  MAX_NEST_DEPTH,
  computeKitPriceRange,
  computeKitPriceRangeRecursive,
  selectDefaultDeps,
  expandDefaultLeaves,
  computeKitDefaultPrice,
  nodeUnitPrice,
  formatKitPriceRange,
  round2,
  normalizeMode,
  normalizeMarket,
};
