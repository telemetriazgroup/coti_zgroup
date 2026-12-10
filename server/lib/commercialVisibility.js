async function loadUserFlags(userId) {
  const { pool } = require('../config/db');
  const { rows } = await pool.query(
    `SELECT id, role, can_see_finance_summary,
            can_see_finance_m1, can_see_finance_cp, can_see_finance_lp, can_see_finance_est
     FROM users WHERE id = $1`,
    [userId]
  );
  return rows[0] || null;
}

function isCommercialRole(userOrRole) {
  const role = typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
  return role === 'COMERCIAL';
}

/** VIEWER no ve precios. Comercial sí los ve (solo lectura; el cambio va por solicitud). */
function canSeeItemPrices(userRow) {
  if (!userRow) return true;
  if (userRow.role === 'VIEWER') return false;
  return true;
}

/**
 * Desglose de precios de componentes en KIT / conjuntos con dependencias:
 * solo ADMIN y SUPERUSER. Semiadmin/comercial ven el total del conjunto.
 */
function canSeeKitBreakdownPrices(userRow) {
  const role = userRow?.role;
  return role === 'ADMIN' || role === 'SUPERUSER';
}

function canSeeUnreleasedCatalog(userRow) {
  const role = userRow?.role;
  return role === 'ADMIN' || role === 'SUPERUSER';
}

/** Comercial no ve tablas/formulas M1–M5 salvo resumen autorizado. */
function canSeeFinanceDetail(userRow) {
  if (!userRow) return true;
  if (userRow.role === 'VIEWER') return false;
  if (userRow.role === 'COMERCIAL') return false;
  return true;
}

/** Cuotas / montos por módulo sin detalle — flags granulares del admin. */
function canSeeFinanceSummary(userRow) {
  if (!userRow) return true;
  if (userRow.role !== 'COMERCIAL') return true;
  if (userRow.can_see_finance_summary === true) return true;
  return (
    userRow.can_see_finance_m1 === true ||
    userRow.can_see_finance_cp === true ||
    userRow.can_see_finance_lp === true ||
    userRow.can_see_finance_est === true
  );
}

function mapCommercialFinanceAccess(userRow) {
  if (!userRow || userRow.role !== 'COMERCIAL') {
    return { m1: true, cp: true, lp: true, est: true };
  }
  const legacy = userRow.can_see_finance_summary === true;
  return {
    m1: legacy || userRow.can_see_finance_m1 === true,
    cp: legacy || userRow.can_see_finance_cp === true,
    lp: legacy || userRow.can_see_finance_lp === true,
    est: legacy || userRow.can_see_finance_est === true,
  };
}

function commercialModuleFlags(userRow) {
  if (!userRow) {
    return { m1: false, cp: false, lp: false, est: false };
  }
  const legacy = userRow.can_see_finance_summary === true;
  return {
    m1: legacy || userRow.can_see_finance_m1 === true,
    cp: legacy || userRow.can_see_finance_cp === true,
    lp: legacy || userRow.can_see_finance_lp === true,
    est: legacy || userRow.can_see_finance_est === true,
  };
}

function hasExplicitFinanceModuleFlags(userRow) {
  if (!userRow || userRow.role !== 'COMERCIAL') return false;
  return (
    userRow.can_see_finance_summary === true ||
    userRow.can_see_finance_m1 === true ||
    userRow.can_see_finance_cp === true ||
    userRow.can_see_finance_lp === true ||
    userRow.can_see_finance_est === true
  );
}

function commercialModuleAllowed(userRow, module) {
  if (!userRow || userRow.role !== 'COMERCIAL') return true;
  const flags = commercialModuleFlags(userRow);
  if (!hasExplicitFinanceModuleFlags(userRow)) return true;
  return flags[module] === true;
}

function resolveCommercialAllowedModules(userRow) {
  if (!userRow || userRow.role !== 'COMERCIAL') return null;
  return {
    m1: commercialModuleAllowed(userRow, 'm1'),
    cp: commercialModuleAllowed(userRow, 'cp'),
    lp: commercialModuleAllowed(userRow, 'lp'),
    est: commercialModuleAllowed(userRow, 'est'),
  };
}

/**
 * Módulos en PDF/panel comercial.
 * M1 (venta directa): si el admin autorizó el módulo al usuario, va en la propuesta
 * (es la cotización base). CP/LP/Est requieren además «Vista comercial» del proyecto.
 */
function resolveCommercialModules(userRow, financeParams) {
  if (!userRow || userRow.role !== 'COMERCIAL') return null;
  const fp =
    financeParams && typeof financeParams === 'object'
      ? financeParams
      : {};
  const allowed = resolveCommercialAllowedModules(userRow);
  const explicit = hasExplicitFinanceModuleFlags(userRow);
  return {
    m1: allowed.m1 && (explicit ? true : fp.commercialShowM1 === true),
    cp: allowed.cp && fp.commercialShowCp === true && fp.enableCp !== false,
    lp: allowed.lp && fp.commercialShowLp === true && fp.enableLp !== false,
    est: allowed.est && fp.commercialShowEst === true && fp.enableEst !== false,
  };
}

/**
 * Comercial persiste inclusión de módulos autorizados y, si tiene M1,
 * el tipo/porcentaje de margen o descuento.
 */
function pickCommercialShowPatch(financeParams, userRow) {
  if (!financeParams || typeof financeParams !== 'object') return {};
  const keys = [
    ['commercialShowM1', 'm1'],
    ['commercialShowCp', 'cp'],
    ['commercialShowLp', 'lp'],
    ['commercialShowEst', 'est'],
  ];
  const patch = {};
  for (const [paramKey, mod] of keys) {
    if (financeParams[paramKey] === undefined) continue;
    if (!commercialModuleAllowed(userRow, mod)) continue;
    patch[paramKey] = financeParams[paramKey] === true;
  }
  if (commercialModuleAllowed(userRow, 'm1')) {
    if (financeParams.adjType === 'margin' || financeParams.adjType === 'discount') {
      patch.adjType = financeParams.adjType;
    }
    if (financeParams.adjPct !== undefined && financeParams.adjPct !== null) {
      const n = Number(financeParams.adjPct);
      if (Number.isFinite(n)) {
        patch.adjPct = Math.min(100, Math.max(0, n));
      }
    }
  }
  if (commercialModuleAllowed(userRow, 'cp') && financeParams.cpPlazo !== undefined) {
    const n = parseInt(financeParams.cpPlazo, 10);
    if (Number.isFinite(n)) patch.cpPlazo = Math.min(12, Math.max(1, n));
  }
  if (commercialModuleAllowed(userRow, 'lp')) {
    if (financeParams.lpN !== undefined) {
      const n = parseInt(financeParams.lpN, 10);
      if (Number.isFinite(n) && n > 0) patch.lpN = n;
    }
    if (financeParams.lpNContrato !== undefined) {
      const n = parseInt(financeParams.lpNContrato, 10);
      if (Number.isFinite(n) && n > 0) patch.lpNContrato = n;
    }
  }
  return patch;
}

function sanitizeBudgetItem(item) {
  if (!item || typeof item !== 'object') return item;
  return {
    ...item,
    unitPrice: null,
    officialUnitPrice: null,
    subtotal: null,
  };
}

/** Semiadmin/comercial: sin precios unitarios de componentes de kit / dependencias. */
function sanitizeKitComponentPrices(item) {
  if (!item || typeof item !== 'object') return item;
  if (item.isBundleComponent !== true && item.is_bundle_component !== true) return item;
  return {
    ...item,
    unitPrice: null,
    officialUnitPrice: null,
    subtotal: null,
    priceVisibility: 'kit_component_hidden',
  };
}

function sanitizeBudgetItemsResponse(userRow, data) {
  if (!canSeeItemPrices(userRow)) {
    const items = (data.items || []).map(sanitizeBudgetItem);
    const t = data.totals || {};
    const num = (v) => (v != null ? Number(v) : 0);
    const totals = {
      lista: num(t.lista),
      activos: num(t.activos),
      consumibles: num(t.consumibles),
      listaAdj: num(t.listaAdj),
      listaExempt: num(t.listaExempt),
      activosAdj: num(t.activosAdj),
      activosExempt: num(t.activosExempt),
      consumiblesAdj: num(t.consumiblesAdj),
      consumiblesExempt: num(t.consumiblesExempt),
    };
    return { ...data, items, totals, priceVisibility: 'total_only' };
  }
  if (!canSeeKitBreakdownPrices(userRow)) {
    return {
      ...data,
      items: (data.items || []).map(sanitizeKitComponentPrices),
      priceVisibility: 'kit_total_only',
    };
  }
  return { ...data, priceVisibility: 'full' };
}

function sanitizeCatalogItem(item) {
  if (!item || typeof item !== 'object') return item;
  return {
    ...item,
    unitPrice: null,
    unitPriceIntl: null,
    unitPriceMin: null,
    unitPriceMax: null,
    priceLabel: null,
    intlPriceAdjustPct: null,
  };
}

function sanitizeCatalogData(userRow, data) {
  let items = data.items || [];
  if (!canSeeUnreleasedCatalog(userRow)) {
    items = items.filter((it) => it.released !== false);
  }
  if (!canSeeItemPrices(userRow)) {
    items = items.map(sanitizeCatalogItem);
  }
  return { ...data, items };
}

function sanitizePriceLine(line) {
  if (!line || typeof line !== 'object') return line;
  return { ...line, unitPrice: null };
}

function sanitizeKitTemplate(userRow, template) {
  if (!template) return template;
  // VIEWER: sin precios de ningún tipo
  if (!canSeeItemPrices(userRow)) {
    return {
      ...template,
      priceVisibility: 'none',
      templatePrice: null,
      unitPrice: null,
      unitPriceMin: null,
      unitPriceMax: null,
      priceLabel: null,
      lines: (template.lines || []).map(sanitizePriceLine),
    };
  }
  // Semiadmin/comercial: precios internos para totalizar; UI no muestra desglose
  if (!canSeeKitBreakdownPrices(userRow)) {
    return { ...template, priceVisibility: 'kit_total_only' };
  }
  return { ...template, priceVisibility: 'full' };
}

function sanitizeDependencyBundle(userRow, bundle) {
  if (!bundle) return bundle;
  if (!canSeeItemPrices(userRow)) {
    return {
      ...bundle,
      priceVisibility: 'none',
      lines: (bundle.lines || []).map(sanitizePriceLine),
    };
  }
  if (!canSeeKitBreakdownPrices(userRow)) {
    return { ...bundle, priceVisibility: 'kit_total_only' };
  }
  return { ...bundle, priceVisibility: 'full' };
}

function sanitizeBundleEditPayload(userRow, payload) {
  if (canSeeItemPrices(userRow) || !payload) return payload;
  return {
    ...payload,
    unitPrice: null,
    lines: (payload.lines || []).map(sanitizePriceLine),
  };
}

module.exports = {
  loadUserFlags,
  isCommercialRole,
  canSeeItemPrices,
  canSeeKitBreakdownPrices,
  canSeeUnreleasedCatalog,
  canSeeFinanceDetail,
  canSeeFinanceSummary,
  mapCommercialFinanceAccess,
  commercialModuleAllowed,
  hasExplicitFinanceModuleFlags,
  resolveCommercialAllowedModules,
  resolveCommercialModules,
  pickCommercialShowPatch,
  sanitizeBudgetItem,
  sanitizeBudgetItemsResponse,
  sanitizeCatalogItem,
  sanitizeCatalogData,
  sanitizeKitTemplate,
  sanitizeDependencyBundle,
  sanitizeBundleEditPayload,
};
