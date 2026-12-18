/** KIT / Productos finales — precio rollup, rango y plantilla para presupuesto. */

const {
  computeKitPriceRange,
  computeKitPriceRangeRecursive,
  expandDefaultLeaves,
  selectDefaultDeps,
  nodeUnitPrice,
  MAX_NEST_DEPTH,
  normalizeMarket,
} = require('../../shared/kitPriceRange.cjs');

function fetchDirectDependencies(parentItemId, client) {
  return require('./catalogItemDependencies').fetchDirectDependencies(parentItemId, client);
}

function computeInstallFormTotals(itemId, client) {
  return require('./catalogItemDependencies').computeInstallFormTotals(itemId, client);
}

function resolveDependencyBundle(itemId, qty, client, opts) {
  return require('./catalogItemDependencies').resolveDependencyBundle(itemId, qty, client, opts);
}

function installGroupKey(parentId) {
  return `install:${parentId}`;
}

function getPool() {
  return require('../config/db').pool;
}

async function fetchItemWithCategory(itemId, client = null) {
  const pool = getPool();
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT i.*, c.is_kit_category, c.nombre AS category_nombre
     FROM catalog_items i
     INNER JOIN catalog_categories c ON c.id = i.category_id
     WHERE i.id = $1`,
    [itemId]
  );
  return rows[0] || null;
}

async function isKitItem(catalogItemId, client = null) {
  const row = await fetchItemWithCategory(catalogItemId, client);
  return !!(row && row.is_kit_category);
}

async function isKitCategory(categoryId, client = null) {
  const pool = getPool();
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(`SELECT is_kit_category FROM catalog_categories WHERE id = $1`, [categoryId]);
  return rows[0]?.is_kit_category === true;
}

function kitConfigModeOf(item) {
  const m = String(item?.kit_config_mode || item?.kitConfigMode || 'LEGACY').toUpperCase();
  return m === 'BUILDER' ? 'BUILDER' : 'LEGACY';
}

function depsForRange(deps, market = 'NACIONAL') {
  return (deps || []).map((dep) => mapDepToRangeNode(dep, market));
}

function mapDepToRangeNode(dep, market = 'NACIONAL') {
  const child = dep.child || {};
  return {
    qty: dep.qty,
    unitPrice: child.unitPrice != null ? Number(child.unitPrice) : Number(dep.unitPrice) || 0,
    unitPriceIntl: child.unitPriceIntl != null ? Number(child.unitPriceIntl) : null,
    hasDualPrice: child.hasDualPrice === true,
    role: dep.role || dep.depRole || 'OPTION',
    optionGroupKey: dep.optionGroupKey || null,
    optionGroupSelection:
      String(dep.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE',
    isDefault: dep.isDefault === true,
    sortOrder: dep.sortOrder,
    optionGroupSort: dep.optionGroupSort,
    childItemId: dep.childItemId,
    codigo: child.codigo || dep.codigo,
    descripcion: child.descripcion || dep.descripcion,
    unidad: child.unidad || dep.unidad,
    tipo: child.tipo || dep.tipo,
    isKit: child.isKit === true || dep.isKit === true,
    nestedMode: kitConfigModeOf(child),
    nestedDeps: dep.nestedDeps || null,
    unitPriceMin: child.unitPriceMin != null ? Number(child.unitPriceMin) : null,
    unitPriceMax: child.unitPrice != null ? Number(child.unitPrice) : null,
    installFormsEnabled: child.installFormsEnabled === true,
    childInstallFormId: dep.childInstallFormId || null,
  };
}

/**
 * Adjunta rango de totales por forma (principal + deps).
 * Mantiene unitPrice base del hijo; el rango usa unitPriceMin/Max (= totales forma).
 */
async function applyInstallFormPricingToNode(node, dep, client) {
  if (!node.installFormsEnabled || !dep?.childItemId) return node;
  const stats = await computeInstallFormTotals(dep.childItemId, client);
  if (!stats) return node;
  const preferredId = dep.childInstallFormId || stats.defaultFormId;
  const chosen =
    stats.forms.find((f) => f.id === preferredId) ||
    stats.forms.find((f) => f.id === stats.defaultFormId) ||
    stats.forms[0];
  node.childInstallFormId = chosen?.id || preferredId || null;
  node.installFormId = node.childInstallFormId;
  node.unitPriceMin = stats.minTotal;
  node.unitPriceMax = stats.maxTotal;
  return node;
}

/**
 * Carga BOM en árbol (hijos KIT con nestedDeps) hasta maxDepth.
 * Detecta ciclos por stack de ids.
 */
async function loadDepsTree(parentItemId, client = null, opts = {}) {
  const depth = opts.depth || 0;
  const maxDepth = opts.maxDepth != null ? opts.maxDepth : MAX_NEST_DEPTH;
  const stack = opts.stack || [];
  const cache = opts.cache || new Map();

  if (stack.includes(parentItemId)) {
    const err = new Error('Ciclo detectado en dependencias de producto final');
    err.code = 'KIT_BOM_CYCLE';
    throw err;
  }
  if (cache.has(parentItemId)) return cache.get(parentItemId);

  const deps = await fetchDirectDependencies(parentItemId, client);
  const market = normalizeMarket(opts.market);
  const nodes = [];

  for (const dep of deps) {
    const node = mapDepToRangeNode(dep, market);
    node.unitPrice = nodeUnitPrice(node, market);
    if (node.installFormsEnabled) {
      await applyInstallFormPricingToNode(node, dep, client);
    }
    if (node.isKit && depth < maxDepth) {
      node.nestedDeps = await loadDepsTree(dep.childItemId, client, {
        ...opts,
        depth: depth + 1,
        maxDepth,
        stack: [...stack, parentItemId],
        cache,
        market,
      });
    }
    nodes.push(node);
  }

  cache.set(parentItemId, nodes);
  return nodes;
}

async function computeKitCatalogPrice(parentItemId, client = null, opts = {}) {
  const range = await computeKitCatalogPriceRange(parentItemId, client, opts);
  return range.max;
}

async function computeKitCatalogPriceRange(parentItemId, client = null, opts = {}) {
  const item = await fetchItemWithCategory(parentItemId, client);
  const mode = kitConfigModeOf(item);
  const market = normalizeMarket(opts.market);
  try {
    const tree = await loadDepsTree(parentItemId, client, {
      maxDepth: opts.maxDepth != null ? opts.maxDepth : MAX_NEST_DEPTH,
      market,
    });
    return computeKitPriceRangeRecursive(tree, mode, { maxDepth: MAX_NEST_DEPTH, market });
  } catch (err) {
    if (err.code === 'KIT_BOM_CYCLE') {
      const deps = await fetchDirectDependencies(parentItemId, client);
      return computeKitPriceRange(depsForRange(deps, market), mode);
    }
    throw err;
  }
}

async function recalcKitItemPrice(parentItemId, client = null) {
  const pool = getPool();
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const item = await fetchItemWithCategory(parentItemId, client);
  if (!item?.is_kit_category) return null;
  const range = await computeKitCatalogPriceRange(parentItemId, client);
  await q(
    `UPDATE catalog_items
     SET unit_price = $1, unit_price_min = $2, updated_at = NOW()
     WHERE id = $3`,
    [range.max, range.min, parentItemId]
  );
  return range;
}

/** Recalcula el precio de todos los KITs que tienen a childItemId como dependencia (cascada 1 nivel). */
async function recalcParentKitPrices(childItemId, client = null) {
  const pool = getPool();
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT DISTINCT d.parent_item_id
     FROM catalog_item_dependencies d
     INNER JOIN catalog_items i ON i.id = d.parent_item_id
     INNER JOIN catalog_categories c ON c.id = i.category_id
     WHERE d.child_item_id = $1 AND c.is_kit_category = true`,
    [childItemId]
  );
  const results = [];
  for (const r of rows) {
    results.push({ parentItemId: r.parent_item_id, range: await recalcKitItemPrice(r.parent_item_id, client) });
  }
  return results;
}

async function assertKitDependencies(parentItemId, client = null) {
  const item = await fetchItemWithCategory(parentItemId, client);
  if (!item?.is_kit_category) return { ok: true };
  const deps = await fetchDirectDependencies(parentItemId, client);
  if (deps.length < 1) {
    return {
      ok: false,
      code: 'KIT_NEEDS_COMPONENTS',
      message: 'Un producto final (KIT) debe tener al menos un componente en catálogo',
    };
  }
  const mode = kitConfigModeOf(item);
  if (mode === 'BUILDER') {
    const fixed = deps.filter((d) => (d.role || 'OPTION') === 'FIXED');
    const options = deps.filter((d) => (d.role || 'OPTION') === 'OPTION');
    const groups = new Set(options.map((d) => d.optionGroupKey).filter(Boolean));
    if (fixed.length < 1 && groups.size < 1) {
      return {
        ok: false,
        code: 'KIT_BUILDER_INCOMPLETE',
        message: 'Modo configuración: agregue al menos un ítem fijo o un grupo de opciones',
      };
    }
    for (const d of options) {
      if (!d.optionGroupKey) {
        return {
          ok: false,
          code: 'KIT_BUILDER_GROUP_REQUIRED',
          message: 'Cada opción del modo configuración debe pertenecer a un grupo',
        };
      }
    }
    let missingDefaultLabel = null;
    for (const gKey of groups) {
      const inGroup = options.filter((d) => d.optionGroupKey === gKey);
      if (inGroup.length < 1) {
        return {
          ok: false,
          code: 'KIT_BUILDER_GROUP_EMPTY',
          message: 'Cada grupo de opciones debe tener al menos una opción',
        };
      }
      const multi = inGroup.some(
        (d) => String(d.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI'
      );
      // MULTI puede no tener predeterminada; SINGLE sí avisa
      if (!multi && !missingDefaultLabel && !inGroup.some((d) => d.isDefault === true)) {
        missingDefaultLabel = inGroup[0]?.optionGroupLabel || gKey;
      }
    }
    if (missingDefaultLabel) {
      return {
        ok: true,
        warning: {
          code: 'KIT_BUILDER_NO_DEFAULT',
          message: `El grupo «${missingDefaultLabel}» no tiene opción predeterminada; se usará la primera`,
        },
      };
    }
  }
  return { ok: true };
}

function buildDisplayName(baseDesc, instanceLabel) {
  const base = String(baseDesc || '').trim();
  const label = String(instanceLabel || '').trim();
  if (!label) return base;
  if (!base) return label;
  return `${label} - ${base}`;
}

function nestedGroupPrefix(childItemId, codigo) {
  const id = childItemId ? String(childItemId) : '';
  const code = codigo ? String(codigo) : '';
  return {
    byId: id ? `nested:${id}` : null,
    byCode: code ? `nested:${code}` : null,
  };
}

function lineCoversNested(lines, childItemId, codigo) {
  const { byId, byCode } = nestedGroupPrefix(childItemId, codigo);
  const id = childItemId ? String(childItemId) : '';
  return (lines || []).some((l) => {
    if (l.included === false) return false;
    // Capítulo / subcapítulo (jerarquía nested:outer/inner)
    if (id && (l.nestedRootParentId === id || l.nestedParentId === id)) return true;
    const key = String(l.componentGroupKey || '');
    if (byId && key === byId) return true;
    if (byCode && key === byCode) return true;
    // nested:{id}/… (subcapítulo) o legado nested:{id}:…
    if (byId && (key.startsWith(`${byId}/`) || key.startsWith(`${byId}:`))) return true;
    if (byCode && (key.startsWith(`${byCode}/`) || key.startsWith(`${byCode}:`))) return true;
    if (id && key.endsWith(`/${id}`)) return true;
    return false;
  });
}

/**
 * Valida líneas seleccionadas de un KIT según modo LEGACY/BUILDER.
 * @param {object} templateMeta — ítem kit o { kit_config_mode }
 * @param {Array} lines — líneas enviadas (incl. extras/telemetría)
 * @param {Array} [catalogDeps] — BOM del kit (recomendado en servidor)
 * @returns {{ ok: true } | { ok: false, code: string, message: string }}
 */
function validateKitSelection(templateMeta, lines, catalogDeps = null) {
  const mode = kitConfigModeOf(templateMeta);
  const included = (lines || []).filter((l) => l.included !== false);
  if (included.length < 1) {
    return {
      ok: false,
      code: 'KIT_EMPTY_SELECTION',
      message: 'Seleccione al menos un componente del producto final',
    };
  }

  // Líneas opacas de KIT anidado sin expandir
  for (const l of included) {
    if (l.isNestedKit === true && l.nestedConfigured !== true) {
      const key = String(l.componentGroupKey || '');
      if (!key.startsWith('nested:')) {
        return {
          ok: false,
          code: 'KIT_NESTED_REQUIRED',
          message: `Configure el producto final anidado ${l.codigo || ''} para fijar su precio`,
        };
      }
    }
  }

  if (mode !== 'BUILDER') return { ok: true };

  const deps = Array.isArray(catalogDeps) ? catalogDeps : null;
  if (deps) {
    const includedIds = new Set(included.map((l) => l.catalogItemId));
    for (const dep of deps) {
      const role = dep.role || dep.depRole || 'OPTION';
      if (role === 'FIXED') {
        const childIsKit = dep.child?.isKit === true;
        if (childIsKit) {
          if (!lineCoversNested(included, dep.childItemId, dep.child?.codigo)) {
            return {
              ok: false,
              code: 'KIT_NESTED_REQUIRED',
              message: `Configure el producto final anidado ${dep.child?.codigo || ''} (fijo)`,
            };
          }
        } else if (!includedIds.has(dep.childItemId)) {
          return {
            ok: false,
            code: 'KIT_FIXED_REQUIRED',
            message: `El componente fijo ${dep.child?.codigo || ''} es obligatorio`,
          };
        }
      }
    }
    const groups = new Map();
    for (const dep of deps) {
      const role = dep.role || 'OPTION';
      if (role !== 'OPTION' || !dep.optionGroupKey) continue;
      if (!groups.has(dep.optionGroupKey)) {
        groups.set(dep.optionGroupKey, {
          label: dep.optionGroupLabel || dep.optionGroupKey,
          selection:
            String(dep.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE',
          options: [],
        });
      }
      const g = groups.get(dep.optionGroupKey);
      if (String(dep.optionGroupSelection || '').toUpperCase() === 'MULTI') g.selection = 'MULTI';
      g.options.push(dep);
    }
    for (const [, g] of groups) {
      let selected = 0;
      for (const opt of g.options) {
        const childIsKit = opt.child?.isKit === true;
        if (childIsKit) {
          if (lineCoversNested(included, opt.childItemId, opt.child?.codigo)) selected += 1;
        } else if (includedIds.has(opt.childItemId)) {
          selected += 1;
        }
      }
      if (g.selection === 'MULTI') {
        // 0..N permitido
        continue;
      }
      if (selected !== 1) {
        return {
          ok: false,
          code: 'KIT_GROUP_SELECT_ONE',
          message: `Seleccione exactamente una opción en «${g.label}»`,
        };
      }
    }
    return { ok: true };
  }

  // Fallback sin BOM (cliente): roles en las líneas
  const templateLines = (lines || []).filter(
    (l) => l.fromTemplate === true || l.depRole === 'FIXED' || l.depRole === 'OPTION'
  );
  const fixed = templateLines.filter((l) => (l.depRole || l.role) === 'FIXED');
  for (const f of fixed) {
    if (f.isNestedKit) {
      if (!lineCoversNested(included, f.catalogItemId, f.codigo) && f.nestedConfigured !== true) {
        return {
          ok: false,
          code: 'KIT_NESTED_REQUIRED',
          message: `Configure el producto final anidado ${f.codigo || ''}`,
        };
      }
    } else if (f.included === false) {
      return {
        ok: false,
        code: 'KIT_FIXED_REQUIRED',
        message: `El componente fijo ${f.codigo || ''} es obligatorio`,
      };
    }
  }

  const optionLines = templateLines.filter((l) => (l.depRole || l.role) === 'OPTION' && l.optionGroupKey);
  const groups = new Map();
  for (const l of optionLines) {
    if (!groups.has(l.optionGroupKey)) {
      groups.set(l.optionGroupKey, {
        selection:
          String(l.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE',
        opts: [],
      });
    }
    const g = groups.get(l.optionGroupKey);
    if (String(l.optionGroupSelection || '').toUpperCase() === 'MULTI') g.selection = 'MULTI';
    g.opts.push(l);
  }
  for (const [gKey, g] of groups) {
    if (g.selection === 'MULTI') continue;
    const selected = g.opts.filter((l) => {
      if (l.isNestedKit) return lineCoversNested(included, l.catalogItemId, l.codigo) || l.nestedConfigured;
      return l.included !== false;
    });
    if (selected.length !== 1) {
      const label = g.opts[0]?.optionGroupLabel || gKey;
      return {
        ok: false,
        code: 'KIT_GROUP_SELECT_ONE',
        message: `Seleccione exactamente una opción en «${label}»`,
      };
    }
  }

  return { ok: true };
}

/**
 * Aplica selección BUILDER:
 * - SINGLE: una opción por grupo (isDefault o primera)
 * - MULTI: todas las isDefault (o ninguna si no hay defaults)
 */
function applyBuilderInclusion(lines) {
  const byGroup = new Map();
  for (const l of lines) {
    if (l.depRole !== 'OPTION' || !l.optionGroupKey) continue;
    if (!byGroup.has(l.optionGroupKey)) byGroup.set(l.optionGroupKey, []);
    byGroup.get(l.optionGroupKey).push(l);
  }
  for (const optsInGroup of byGroup.values()) {
    optsInGroup.sort((a, b) => {
      const sa = Number(a.optionGroupSort) || 0;
      const sb = Number(b.optionGroupSort) || 0;
      if (sa !== sb) return sa - sb;
      return String(a.codigo || '').localeCompare(String(b.codigo || ''), 'es', { numeric: true });
    });
    const multi = optsInGroup.some(
      (l) => String(l.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI'
    );
    if (multi) {
      const anyDefault = optsInGroup.some((l) => l.isDefault);
      for (const l of optsInGroup) {
        l.included = anyDefault ? l.isDefault === true : false;
      }
      continue;
    }
    const def = optsInGroup.find((l) => l.isDefault);
    const keepId = (def || optsInGroup[0])?.catalogItemId;
    for (const l of optsInGroup) {
      l.included = l.catalogItemId === keepId;
    }
  }
}

/**
 * Embebe líneas del hijo en el modal padre (jerarquía tipo índice):
 * nested:{outerId} = capítulo PF opción; nested:{outerId}/{innerId} = subcapítulo.
 * Sin radios internos; un solo sort por bloque.
 */
function embedChildLinesForParentDisplay(childLines, outerLine, parentCodigo, parentDesc, groupSort) {
  const outerId = outerLine.catalogItemId;
  const selectedInnerPfs = (childLines || []).filter(
    (c) =>
      c &&
      c.isNestedKit === true &&
      c.included !== false &&
      (c.nestedBlockStub === true || c.nestedConfigured === true)
  );
  const sortByKey = new Map();
  let nextSort = Math.round(((Number(groupSort) || 0) + 0.01) * 10000) / 10000;
  const sortFor = (key) => {
    if (!sortByKey.has(key)) {
      sortByKey.set(key, nextSort);
      nextSort = Math.round((nextSort + 0.01) * 10000) / 10000;
    }
    return sortByKey.get(key);
  };
  const out = [];

  for (const cl of childLines || []) {
    if (!cl || cl.included === false) continue;
    if (cl.isNestedKit) continue;

    const gKey = String(cl.componentGroupKey || '');
    let nestId = null;
    let nestCodigo = parentCodigo;
    let nestDesc = parentDesc;

    if (gKey.startsWith('nested:')) {
      const rest = gKey.slice('nested:'.length);
      nestId = cl.nestedParentId || (rest.includes('/') ? rest.split('/')[1] : rest);
      nestCodigo = cl.nestedParentCodigo || nestCodigo;
      nestDesc = cl.nestedParentDescripcion || nestDesc;
    } else if (cl.nestedParentId) {
      nestId = cl.nestedParentId;
      nestCodigo = cl.nestedParentCodigo || nestCodigo;
      nestDesc = cl.nestedParentDescripcion || nestDesc;
    } else if (cl.depRole === 'OPTION' && cl.optionGroupKey) {
      const inner = selectedInnerPfs.find((p) => p.optionGroupKey !== cl.optionGroupKey);
      nestId = inner?.catalogItemId || outerId;
      nestCodigo = inner?.codigo || parentCodigo;
      nestDesc = inner?.descripcion || parentDesc;
    } else {
      nestId = outerId;
      nestCodigo = parentCodigo;
      nestDesc = parentDesc;
    }

    const isDeeper = nestId && nestId !== outerId;
    const nestKey = isDeeper ? `nested:${outerId}/${nestId}` : `nested:${outerId}`;
    const nestLabel = isDeeper
      ? `Anidado — ${parentCodigo || 'PF'} › ${nestCodigo || 'PF'}${
          nestDesc ? ` — ${nestDesc}` : ''
        }`
      : nestCodigo && nestDesc
        ? `Anidado — ${nestCodigo} — ${nestDesc}`
        : `Anidado — ${nestCodigo || nestDesc || 'PF'}`;

    out.push({
      ...cl,
      depRole: 'FIXED',
      optionGroupKey: null,
      optionGroupLabel: null,
      isNestedKit: false,
      nestedConfigured: true,
      nestedBlockStub: false,
      nestedDefault: cl.nestedDefault === true || cl.fromDefault === true,
      nestedRootParentId: outerId,
      nestedRootParentCodigo: parentCodigo || null,
      nestedRootParentDescripcion: parentDesc || null,
      nestedParentOptionGroupKey: outerLine.optionGroupKey || null,
      nestedParentId: nestId,
      nestedParentCodigo: nestCodigo || null,
      nestedParentDescripcion: nestDesc || null,
      componentGroupKey: nestKey,
      componentGroupLabel: nestLabel,
      componentGroupSort: sortFor(nestKey),
      nestedDepth: isDeeper ? 2 : 1,
    });
  }
  return out;
}

/**
 * Expande PF anidados incluidos: radio solo del nivel actual; el detalle
 * interno va en bloques Anidado (locked) y se edita con «Cambiar».
 */
async function expandIncludedNestedDefaults(lines, qtyMain, client, opts = {}) {
  const market = normalizeMarket(opts.market);
  const maxDepth = opts.maxDepth != null ? opts.maxDepth : MAX_NEST_DEPTH;
  const depth = opts.depth || 0;
  if (depth >= maxDepth) return lines;

  const out = [];
  let groupSortBase = lines.reduce((m, l) => Math.max(m, Number(l.componentGroupSort) || 0), 0);

  for (const line of lines) {
    if (!line.isNestedKit || line.included === false) {
      out.push(line);
      continue;
    }
    // Stub de opción ya expandido (p.ej. edición de presupuesto): no volver a embeber
    if (line.nestedBlockStub === true && line.nestedConfigured === true) {
      out.push(line);
      continue;
    }
    const alreadyHasLeaves = lines.some((l) => {
      if (l === line || l.included === false) return false;
      const g = String(l.componentGroupKey || '');
      if (!g.startsWith('nested:')) return false;
      return (
        l.nestedRootParentId === line.catalogItemId ||
        l.nestedParentId === line.catalogItemId ||
        g === `nested:${line.catalogItemId}` ||
        g.startsWith(`nested:${line.catalogItemId}/`)
      );
    });
    if (alreadyHasLeaves) {
      out.push({
        ...line,
        nestedConfigured: true,
        nestedBlockStub: line.depRole === 'OPTION',
      });
      continue;
    }

    const childItem = await fetchItemWithCategory(line.catalogItemId, client);
    const parentCodigo = line.codigo || childItem?.codigo || '';
    const parentDesc = line.descripcion || childItem?.descripcion || '';
    groupSortBase += 1;
    const groupSort = Number(line.componentGroupSort) || groupSortBase;
    const isOptionNested = line.depRole === 'OPTION' && line.optionGroupKey;

    let childLines = [];
    try {
      const childTpl = await resolveKitTemplate(line.catalogItemId, Number(line.qty) || 1, client, {
        market,
        expandNestedDefaults: depth + 1 < maxDepth,
        expandInstallForms: true,
        _nestDepth: depth + 1,
        _maxNestDepth: maxDepth,
      });
      childLines = childTpl?.lines || [];
    } catch {
      out.push({ ...line, nestedConfigured: false });
      continue;
    }

    if (!childLines.length) {
      out.push({ ...line, nestedConfigured: false });
      continue;
    }

    // Opción del nivel actual: radio PF (el contenido se ve como Anidado).
    if (isOptionNested) {
      out.push({
        ...line,
        unitPrice: 0,
        included: true,
        isNestedKit: true,
        nestedConfigured: true,
        nestedBlockStub: true,
        nestedDefault: true,
      });
    }

    const embedded = embedChildLinesForParentDisplay(
      childLines,
      line,
      parentCodigo,
      parentDesc,
      groupSort
    );
    if (!embedded.length && !isOptionNested) {
      out.push({ ...line, nestedConfigured: false });
      continue;
    }
    out.push(...embedded);
  }

  return out;
}

/**
 * Expande formas de instalación de líneas incluidas (opción/fijo con installFormsEnabled).
 */
async function expandIncludedInstallForms(lines, client = null) {
  const out = [];
  let groupSortBase = (lines || []).reduce((m, l) => Math.max(m, Number(l.componentGroupSort) || 0), 0);

  for (const line of lines || []) {
    out.push(line);
    if (
      line.included === false ||
      !line.installFormsEnabled ||
      line.installParentId ||
      line.isNestedKit
    ) {
      continue;
    }
    const parentId = line.catalogItemId;
    const already = (lines || []).some(
      (l) => (l.componentGroupKey || '') === installGroupKey(parentId) || l.installParentId === parentId
    );
    if (already) continue;

    const formId = line.installFormId || line.childInstallFormId || null;
    let bundle;
    try {
      bundle = await resolveDependencyBundle(parentId, Number(line.qty) || 1, client, {
        formId,
      });
    } catch {
      continue;
    }
    if (!bundle?.installFormsEnabled || !bundle.selectedFormId) continue;

    groupSortBase += 1;
    const formCode = bundle.selectedFormCode || '';
    const groupLabel = `Forma ${formCode} — ${line.codigo || ''}`.trim();
    const groupSort = Number(line.componentGroupSort) || groupSortBase;

    // Marca la línea padre con la forma seleccionada
    const idx = out.length - 1;
    out[idx] = {
      ...out[idx],
      installFormId: bundle.selectedFormId,
      childInstallFormId: bundle.selectedFormId,
      installFormsEnabled: true,
    };

    for (const l of bundle.lines || []) {
      if (l.isMain) continue;
      out.push({
        catalogItemId: l.catalogItemId,
        codigo: l.codigo,
        descripcion: l.descripcion,
        unidad: l.unidad,
        tipo: l.tipo,
        unitPrice: Number(l.unitPrice) || 0,
        qty: Number(l.qty) || 1,
        qtyPerMain: l.qtyPerMain,
        included: true,
        fromTemplate: true,
        fromDefault: true,
        installParentId: parentId,
        installFormId: bundle.selectedFormId,
        componentGroupKey: installGroupKey(parentId),
        componentGroupLabel: groupLabel,
        componentGroupSort: groupSort,
      });
    }
  }
  return out;
}

/**
 * Plantilla para modal de instancia KIT en presupuesto.
 * @param {string} catalogItemId
 * @param {number} rootQty
 * @param {object} [opts]
 * @param {boolean} [opts.expandNestedMeta] — marca hijos KIT
 * @param {boolean} [opts.expandNestedDefaults=true] — auto-expande anidados incluidos con defaults
 * @param {'NACIONAL'|'INTERNACIONAL'} [opts.market]
 */
async function resolveKitTemplate(catalogItemId, rootQty = 1, client = null, opts = {}) {
  const item = await fetchItemWithCategory(catalogItemId, client);
  if (!item) return null;
  if (!item.is_kit_category) {
    const err = new Error('El ítem no pertenece a una categoría KIT');
    err.code = 'NOT_KIT_ITEM';
    throw err;
  }

  const market = normalizeMarket(opts.market);
  const deps = await fetchDirectDependencies(catalogItemId, client);
  const qtyMain = Math.max(0.001, Number(rootQty) || 1);
  const mode = kitConfigModeOf(item);

  let range;
  try {
    const tree = await loadDepsTree(catalogItemId, client, { market, maxDepth: MAX_NEST_DEPTH });
    range = computeKitPriceRangeRecursive(tree, mode, { maxDepth: MAX_NEST_DEPTH, market });
  } catch {
    range = computeKitPriceRange(depsForRange(deps, market), mode);
  }

  const lines = [];
  for (const dep of deps) {
    const childIsKit = dep.child?.isKit === true;
    const role = dep.role || 'OPTION';
    const isFixed = mode === 'BUILDER' && role === 'FIXED';
    const isDefaultOption =
      mode === 'BUILDER' && role === 'OPTION' && dep.isDefault === true;

    let included = false;
    if (mode === 'BUILDER') {
      if (isFixed) included = true;
      else if (isDefaultOption) included = true;
      else included = false;
    } else {
      included = true;
    }

    const priceNode = mapDepToRangeNode(dep, market);
    const preferredFormId = dep.childInstallFormId || null;
    lines.push({
      catalogItemId: dep.childItemId,
      codigo: dep.child?.codigo || '',
      descripcion: dep.child?.descripcion || '',
      unidad: dep.child?.unidad || 'UND',
      tipo: dep.child?.tipo || 'ACTIVO',
      unitPrice: nodeUnitPrice(priceNode, market),
      unitPriceIntl: dep.child?.unitPriceIntl != null ? Number(dep.child.unitPriceIntl) : null,
      hasDualPrice: dep.child?.hasDualPrice === true,
      qtyPerMain: Number(dep.qty) || 1,
      qty: Math.round(Number(dep.qty) * qtyMain * 1000) / 1000,
      included,
      fromTemplate: true,
      depRole: role,
      optionGroupKey: dep.optionGroupKey || null,
      optionGroupLabel: dep.optionGroupLabel || null,
      optionGroupSort: dep.optionGroupSort != null ? Number(dep.optionGroupSort) : 0,
      optionGroupSelection:
        String(dep.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE',
      isDefault: dep.isDefault === true,
      isNestedKit: childIsKit && opts.expandNestedMeta !== false,
      nestedConfigured: childIsKit ? false : undefined,
      installFormsEnabled: dep.child?.installFormsEnabled === true,
      childInstallFormId: preferredFormId,
      installFormId: preferredFormId,
      componentGroupKey:
        mode === 'BUILDER' && role === 'OPTION' && dep.optionGroupKey
          ? `opt:${dep.optionGroupKey}`
          : mode === 'BUILDER' && role === 'FIXED'
            ? 'fixed'
            : 'template',
      componentGroupLabel:
        mode === 'BUILDER' && role === 'OPTION'
          ? dep.optionGroupLabel || dep.optionGroupKey
          : mode === 'BUILDER' && role === 'FIXED'
            ? 'Equipos fijos'
            : null,
      componentGroupSort:
        mode === 'BUILDER' && role === 'FIXED'
          ? 0
          : mode === 'BUILDER' && role === 'OPTION'
            ? 10 + (Number(dep.optionGroupSort) || 0)
            : 0,
    });
  }

  if (mode === 'BUILDER') {
    applyBuilderInclusion(lines);
  }

  let finalLines = lines;
  const nestDepth = Number(opts._nestDepth) || 0;
  const nestMax = opts._maxNestDepth != null ? Number(opts._maxNestDepth) : MAX_NEST_DEPTH;
  const doExpand = opts.expandNestedDefaults !== false && nestDepth < nestMax;
  if (doExpand) {
    finalLines = await expandIncludedNestedDefaults(lines, qtyMain, client, {
      market,
      maxDepth: nestMax,
      depth: nestDepth,
    });
  }
  if (opts.expandInstallForms !== false) {
    finalLines = await expandIncludedInstallForms(finalLines, client);
  }

  const templatePrice = finalLines
    .filter((l) => l.included !== false)
    .reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice), 0);

  return {
    catalogItemId,
    codigo: item.codigo,
    descripcion: item.descripcion,
    kitBaseDesc: item.descripcion,
    unidad: item.unidad,
    tipo: item.tipo,
    categoryId: item.category_id,
    categoryNombre: item.category_nombre,
    kitConfigMode: mode,
    quotationMarket: market,
    unitPriceMin: range.min,
    unitPriceMax: range.max,
    priceDisplay: range.priceDisplay || 'RANGE',
    mainQty: qtyMain,
    templatePrice: Math.round(templatePrice * 100) / 100,
    nestedDefaultsApplied: doExpand && finalLines.some((l) => l.nestedDefault === true),
    lines: finalLines,
  };
}

function computeLinesTotal(lines) {
  return Math.round(
    lines
      .filter((l) => l.included !== false)
      .reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice), 0) * 100
  ) / 100;
}

function normalizeKitDiscountPct(raw) {
  const n = Number(raw);
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(100, Math.round(n * 100) / 100);
}

/** Precio del conjunto: bruto (suma de componentes) y neto tras descuento %. */
function applyKitDiscount(gross, discountPct) {
  const pct = normalizeKitDiscountPct(discountPct);
  const g = Math.round((Number(gross) || 0) * 100) / 100;
  const net = Math.round(g * (1 - pct / 100) * 100) / 100;
  return { gross: g, net, discountPct: pct };
}

module.exports = {
  fetchItemWithCategory,
  isKitItem,
  isKitCategory,
  kitConfigModeOf,
  computeKitCatalogPrice,
  computeKitCatalogPriceRange,
  loadDepsTree,
  recalcKitItemPrice,
  recalcParentKitPrices,
  assertKitDependencies,
  buildDisplayName,
  resolveKitTemplate,
  validateKitSelection,
  nestedGroupPrefix,
  computeLinesTotal,
  normalizeKitDiscountPct,
  applyKitDiscount,
  expandIncludedNestedDefaults,
  expandIncludedInstallForms,
  applyBuilderInclusion,
  selectDefaultDeps,
};
