/** Dependencias entre ítems de catálogo (componentes / BOM). */

const { pool } = require('../config/db');
const { fetchInstallForms } = require('./catalogInstallForms');

function mapDepRow(row, child = null) {
  return {
    id: row.id,
    parentItemId: row.parent_item_id,
    childItemId: row.child_item_id,
    qty: row.qty != null ? Number(row.qty) : 1,
    sortOrder: row.sort_order,
    role: row.dep_role || 'OPTION',
    optionGroupKey: row.option_group_key || null,
    optionGroupLabel: row.option_group_label || null,
    optionGroupSort: row.option_group_sort != null ? Number(row.option_group_sort) : 0,
    optionGroupSelection:
      String(row.option_group_selection || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE',
    isDefault: row.is_default === true,
    installFormId: row.install_form_id || null,
    childInstallFormId: row.child_install_form_id || null,
    child: child
      ? {
          id: child.id,
          codigo: child.codigo,
          descripcion: child.descripcion,
          unidad: child.unidad,
          tipo: child.tipo,
          unitPrice: child.unit_price != null ? Number(child.unit_price) : 0,
          unitPriceMin: child.unit_price_min != null ? Number(child.unit_price_min) : null,
          unitPriceIntl: child.unit_price_intl != null ? Number(child.unit_price_intl) : null,
          hasDualPrice: child.has_dual_price === true,
          active: child.active !== false,
          categoryId: child.category_id,
          isKit: child.is_kit_category === true,
          kitConfigMode: child.kit_config_mode || 'LEGACY',
          installFormsEnabled: child.install_forms_enabled === true,
        }
      : undefined,
  };
}

function round2(n) {
  return Math.round((Number(n) || 0) * 100) / 100;
}

/**
 * Totales por forma de instalación de un ítem (precio principal + deps de la forma).
 * @returns {Promise<null|{ enabled:true, forms: Array, defaultFormId: string, minTotal: number, maxTotal: number }>}
 */
async function computeInstallFormTotals(itemId, client = null) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT id, unit_price, install_forms_enabled FROM catalog_items WHERE id = $1`,
    [itemId]
  );
  if (!rows[0] || rows[0].install_forms_enabled !== true) return null;
  const forms = await fetchInstallForms(itemId, client);
  if (!forms.length) return null;
  const mainPrice = Number(rows[0].unit_price) || 0;
  const out = [];
  for (const f of forms) {
    const deps = await fetchDirectDependencies(itemId, client, { formId: f.id });
    let total = mainPrice;
    for (const d of deps) {
      if (d.childItemId === itemId) continue;
      total += (Number(d.qty) || 1) * (Number(d.child?.unitPrice) || 0);
    }
    out.push({
      id: f.id,
      code: f.code,
      label: f.label,
      isDefault: f.isDefault === true,
      total: round2(total),
    });
  }
  const def = out.find((f) => f.isDefault) || out[0];
  return {
    enabled: true,
    forms: out,
    defaultFormId: def.id,
    minTotal: Math.min(...out.map((f) => f.total)),
    maxTotal: Math.max(...out.map((f) => f.total)),
  };
}

async function fetchDirectDependencies(parentItemId, client = null, { formId = null } = {}) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const params = [parentItemId];
  let formFilter = '';
  if (formId) {
    params.push(formId);
    formFilter = ` AND d.install_form_id = $${params.length}`;
  }
  const { rows } = await q(
    `SELECT d.*,
            c.id AS c_id, c.codigo AS c_codigo, c.descripcion AS c_descripcion,
            c.unidad AS c_unidad, c.tipo AS c_tipo, c.unit_price AS c_unit_price,
            c.unit_price_min AS c_unit_price_min,
            c.unit_price_intl AS c_unit_price_intl,
            c.has_dual_price AS c_has_dual_price,
            c.active AS c_active, c.category_id AS c_category_id,
            c.kit_config_mode AS c_kit_config_mode,
            c.install_forms_enabled AS c_install_forms_enabled,
            cat.is_kit_category AS c_is_kit_category
     FROM catalog_item_dependencies d
     INNER JOIN catalog_items c ON c.id = d.child_item_id
     INNER JOIN catalog_categories cat ON cat.id = c.category_id
     WHERE d.parent_item_id = $1
     ${formFilter}
     ORDER BY
       CASE WHEN d.dep_role = 'FIXED' THEN 0 ELSE 1 END,
       d.option_group_sort ASC,
       d.sort_order ASC,
       c.codigo ASC`,
    params
  );
  return rows.map((r) =>
    mapDepRow(r, {
      id: r.c_id,
      codigo: r.c_codigo,
      descripcion: r.c_descripcion,
      unidad: r.c_unidad,
      tipo: r.c_tipo,
      unit_price: r.c_unit_price,
      unit_price_min: r.c_unit_price_min,
      unit_price_intl: r.c_unit_price_intl,
      has_dual_price: r.c_has_dual_price,
      active: r.c_active,
      category_id: r.c_category_id,
      kit_config_mode: r.c_kit_config_mode,
      install_forms_enabled: r.c_install_forms_enabled,
      is_kit_category: r.c_is_kit_category,
    })
  );
}

async function wouldCreateCycle(parentItemId, childItemId, client = null) {
  if (parentItemId === childItemId) return true;
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const visited = new Set();
  const stack = [childItemId];
  while (stack.length) {
    const cur = stack.pop();
    if (cur === parentItemId) return true;
    if (visited.has(cur)) continue;
    visited.add(cur);
    const { rows } = await q(
      `SELECT child_item_id FROM catalog_item_dependencies WHERE parent_item_id = $1`,
      [cur]
    );
    for (const r of rows) stack.push(r.child_item_id);
  }
  return false;
}

function normalizeDepRole(raw) {
  const r = String(raw || 'OPTION').toUpperCase();
  return r === 'FIXED' ? 'FIXED' : 'OPTION';
}

function normalizeGroupSelection(raw) {
  return String(raw || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE';
}

async function validateDependencies(parentItemId, deps, client = null, { kitConfigMode = 'LEGACY' } = {}) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const seen = new Set();
  const normalized = [];
  const mode = String(kitConfigMode || 'LEGACY').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';

  for (let i = 0; i < deps.length; i++) {
    const d = deps[i];
    const childItemId = d.childItemId || d.child_item_id;
    const qty = Number(d.qty);
    const role = mode === 'BUILDER' ? normalizeDepRole(d.role || d.depRole || d.dep_role) : 'OPTION';
    let optionGroupKey = d.optionGroupKey || d.option_group_key || null;
    let optionGroupLabel = d.optionGroupLabel || d.option_group_label || null;
    let optionGroupSort =
      d.optionGroupSort != null
        ? Number(d.optionGroupSort)
        : d.option_group_sort != null
          ? Number(d.option_group_sort)
          : 0;
    let optionGroupSelection = normalizeGroupSelection(
      d.optionGroupSelection || d.option_group_selection
    );
    const isDefault = d.isDefault === true || d.is_default === true;

    if (mode === 'LEGACY' || role === 'FIXED') {
      optionGroupKey = null;
      optionGroupLabel = null;
      optionGroupSort = 0;
      optionGroupSelection = 'SINGLE';
    } else if (mode === 'BUILDER' && role === 'OPTION') {
      if (!optionGroupKey || !String(optionGroupKey).trim()) {
        return {
          ok: false,
          code: 'KIT_BUILDER_GROUP_REQUIRED',
          message: 'Cada opción del modo configuración debe pertenecer a un grupo',
        };
      }
      optionGroupKey = String(optionGroupKey).trim().slice(0, 64);
      if (optionGroupLabel) optionGroupLabel = String(optionGroupLabel).trim().slice(0, 300);
      if (!Number.isFinite(optionGroupSort)) optionGroupSort = 0;
    }

    if (!childItemId) {
      return { ok: false, code: 'INVALID_DEP', message: 'Dependencia sin ítem hijo' };
    }
    if (childItemId === parentItemId) {
      return { ok: false, code: 'SELF_REFERENCE', message: 'Un ítem no puede depender de sí mismo' };
    }
    if (seen.has(childItemId)) {
      return { ok: false, code: 'DUPLICATE_DEP', message: 'Ítem dependiente repetido en la lista' };
    }
    seen.add(childItemId);
    if (!Number.isFinite(qty) || qty <= 0) {
      return { ok: false, code: 'INVALID_QTY', message: 'Cantidad de dependencia inválida' };
    }
    const { rows: child } = await q(`SELECT id, active FROM catalog_items WHERE id = $1`, [childItemId]);
    if (!child[0]) {
      return { ok: false, code: 'NOT_FOUND', message: 'Ítem dependiente no encontrado' };
    }
    if (child[0].active === false) {
      return { ok: false, code: 'INACTIVE_CHILD', message: 'El ítem dependiente debe estar activo' };
    }
    if (await wouldCreateCycle(parentItemId, childItemId, client)) {
      return { ok: false, code: 'CYCLE', message: 'La dependencia crearía un ciclo en el catálogo' };
    }

    let childInstallFormId =
      d.childInstallFormId || d.child_install_form_id || null;
    const { rows: childMeta } = await q(
      `SELECT install_forms_enabled FROM catalog_items WHERE id = $1`,
      [childItemId]
    );
    const childHasForms = childMeta[0]?.install_forms_enabled === true;
    if (childHasForms) {
      const forms = await fetchInstallForms(childItemId, client);
      if (!forms.length) {
        return {
          ok: false,
          code: 'CHILD_FORMS_REQUIRED',
          message: 'El ítem hijo tiene formas activas pero no hay formas configuradas',
        };
      }
      if (childInstallFormId && !forms.some((f) => f.id === childInstallFormId)) {
        return {
          ok: false,
          code: 'INVALID_CHILD_FORM',
          message: 'La forma de instalación no pertenece al ítem hijo',
        };
      }
      if (!childInstallFormId) {
        childInstallFormId = forms.find((f) => f.isDefault)?.id || forms[0].id;
      }
    } else {
      childInstallFormId = null;
    }

    normalized.push({
      childItemId,
      qty,
      sortOrder: i,
      role,
      optionGroupKey,
      optionGroupLabel,
      optionGroupSort,
      optionGroupSelection: mode === 'BUILDER' && role === 'OPTION' ? optionGroupSelection : 'SINGLE',
      isDefault: mode === 'BUILDER' && role === 'OPTION' ? isDefault : false,
      childInstallFormId,
    });
  }

  if (mode === 'BUILDER' && normalized.length) {
    const options = normalized.filter((d) => d.role === 'OPTION');
    const byGroup = new Map();
    for (const d of options) {
      if (!byGroup.has(d.optionGroupKey)) byGroup.set(d.optionGroupKey, []);
      byGroup.get(d.optionGroupKey).push(d);
    }
    for (const [, list] of byGroup) {
      // Misma clave → mismo modo de selección
      const modeVotes = list.map((d) => d.optionGroupSelection);
      const groupSelection = modeVotes.includes('MULTI') ? 'MULTI' : 'SINGLE';
      for (const d of list) d.optionGroupSelection = groupSelection;

      const defaults = list.filter((d) => d.isDefault);
      if (groupSelection === 'SINGLE' && defaults.length > 1) {
        let kept = false;
        for (const d of list) {
          if (d.isDefault && !kept) {
            kept = true;
          } else {
            d.isDefault = false;
          }
        }
      }
      // MULTI: se permiten 0..N is_default
    }
  }

  return { ok: true, deps: normalized };
}

async function setItemDependencies(parentItemId, deps, client = null, opts = {}) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  let kitConfigMode = opts.kitConfigMode;
  if (!kitConfigMode) {
    const { rows } = await q(
      `SELECT i.kit_config_mode, c.is_kit_category
       FROM catalog_items i
       INNER JOIN catalog_categories c ON c.id = i.category_id
       WHERE i.id = $1`,
      [parentItemId]
    );
    kitConfigMode = rows[0]?.is_kit_category ? rows[0].kit_config_mode || 'LEGACY' : 'LEGACY';
  }
  const v = await validateDependencies(parentItemId, deps, client, { kitConfigMode });
  if (!v.ok) {
    const err = new Error(v.message);
    err.code = v.code;
    throw err;
  }
  // Modo clásico: limpia formas y deps form-scoped
  await q(`DELETE FROM catalog_item_dependencies WHERE parent_item_id = $1`, [parentItemId]);
  await q(`DELETE FROM catalog_install_forms WHERE parent_item_id = $1`, [parentItemId]);
  await q(
    `UPDATE catalog_items SET install_forms_enabled = false, updated_at = NOW() WHERE id = $1`,
    [parentItemId]
  );
  for (const d of v.deps) {
    await q(
      `INSERT INTO catalog_item_dependencies
        (parent_item_id, child_item_id, qty, sort_order, dep_role,
         option_group_key, option_group_label, option_group_sort, option_group_selection, is_default,
         install_form_id, child_install_form_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, NULL, $11)`,
      [
        parentItemId,
        d.childItemId,
        d.qty,
        d.sortOrder,
        d.role,
        d.optionGroupKey,
        d.optionGroupLabel,
        d.optionGroupSort,
        d.optionGroupSelection || 'SINGLE',
        d.isDefault,
        d.childInstallFormId || null,
      ]
    );
  }
  return v.deps.length;
}

/**
 * Expande dependencias directas para el modal de presupuesto (sin transitivas).
 * @param {string} rootItemId
 * @param {number} rootQty cantidad del ítem principal
 * @param {{ formId?: string|null }} opts
 */
async function resolveDependencyBundle(rootItemId, rootQty = 1, client = null, opts = {}) {
  const q = client ? client.query.bind(client) : pool.query.bind(pool);
  const qtyMain = Math.max(0.001, Number(rootQty) || 1);
  const requestedFormId = opts.formId || null;

  const { rows: rootRows } = await q(`SELECT * FROM catalog_items WHERE id = $1 AND active = true`, [
    rootItemId,
  ]);
  if (!rootRows[0]) {
    return null;
  }
  const root = rootRows[0];
  const installFormsEnabled = root.install_forms_enabled === true;
  let forms = [];
  let selectedForm = null;

  if (installFormsEnabled) {
    forms = await fetchInstallForms(rootItemId, client);
    if (!forms.length) {
      return {
        mainItemId: rootItemId,
        mainQty: qtyMain,
        installFormsEnabled: true,
        forms: [],
        defaultFormId: null,
        selectedFormId: null,
        dependencyCount: 0,
        lines: [
          {
            catalogItemId: rootItemId,
            codigo: root.codigo,
            descripcion: root.descripcion,
            unidad: root.unidad,
            tipo: root.tipo,
            unitPrice: Number(root.unit_price),
            qty: qtyMain,
            isMain: true,
            included: true,
          },
        ],
        errorCode: 'FORMS_REQUIRED',
        message: 'El ítem tiene formas activas pero no hay formas configuradas',
      };
    }
    selectedForm =
      (requestedFormId && forms.find((f) => f.id === requestedFormId)) ||
      forms.find((f) => f.isDefault) ||
      forms[0];
  }

  const deps = await fetchDirectDependencies(rootItemId, client, {
    formId: selectedForm ? selectedForm.id : null,
  });
  // Sin modo formas: solo deps sin install_form_id
  const effectiveDeps = installFormsEnabled
    ? deps
    : deps.filter((d) => !d.installFormId);

  const lines = [
    {
      catalogItemId: rootItemId,
      codigo: root.codigo,
      descripcion: root.descripcion,
      unidad: root.unidad,
      tipo: root.tipo,
      unitPrice: Number(root.unit_price),
      qty: qtyMain,
      isMain: true,
      included: true,
    },
  ];

  for (const dep of effectiveDeps) {
    if (dep.childItemId === rootItemId) continue;
    const child = dep.child;
    if (!child || child.active === false) continue;
    const perMain = Number(dep.qty) || 1;
    lines.push({
      catalogItemId: dep.childItemId,
      codigo: child.codigo || '',
      descripcion: child.descripcion || '',
      unidad: child.unidad || 'UND',
      tipo: child.tipo || 'ACTIVO',
      unitPrice: child.unitPrice != null ? Number(child.unitPrice) : 0,
      qty: Math.round(perMain * qtyMain * 1000) / 1000,
      qtyPerMain: perMain,
      isMain: false,
      included: installFormsEnabled ? true : false,
      isNestedKit: child.isKit === true,
      installFormsEnabled: child.installFormsEnabled === true,
    });
  }

  return {
    mainItemId: rootItemId,
    mainQty: qtyMain,
    installFormsEnabled,
    forms,
    defaultFormId: forms.find((f) => f.isDefault)?.id || forms[0]?.id || null,
    selectedFormId: selectedForm?.id || null,
    selectedFormCode: selectedForm?.code || null,
    selectedFormLabel: selectedForm?.label || null,
    dependencyCount: lines.length - 1,
    lines,
  };
}

module.exports = {
  fetchDirectDependencies,
  wouldCreateCycle,
  validateDependencies,
  setItemDependencies,
  resolveDependencyBundle,
  computeInstallFormTotals,
};
