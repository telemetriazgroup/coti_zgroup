const PLAZO_FINANCE_KEYS = ['cpPlazo', 'lpN', 'lpNContrato'];

const SEMIADMIN_FINANCE_KEYS = [...PLAZO_FINANCE_KEYS, 'displayCurrency'];

const MODULE_TOGGLE_KEYS = ['enableCp', 'enableLp'];

const MODULE_SET_BY_ROLE = {
  enableCp: 'cpModuleSetByRole',
  enableLp: 'lpModuleSetByRole',
};

const MODULE_COMMERCIAL_SHOW = {
  enableCp: 'commercialShowCp',
  enableLp: 'commercialShowLp',
};

function roleOf(userOrRole) {
  return typeof userOrRole === 'string' ? userOrRole : userOrRole?.role;
}

function canEditAllFinance(userOrRole) {
  const role = roleOf(userOrRole);
  return role === 'ADMIN' || role === 'SUPERUSER';
}

function financeEditableKeys(userOrRole) {
  const role = roleOf(userOrRole);
  if (canEditAllFinance(role)) return null;
  if (role === 'SEMIADMIN') return [...SEMIADMIN_FINANCE_KEYS];
  return [];
}

function pickAllowedFinancePatch(incoming, userOrRole, extraKeys = []) {
  if (!incoming || typeof incoming !== 'object') return {};
  if (canEditAllFinance(userOrRole)) return incoming;
  const allowed = new Set([...(financeEditableKeys(userOrRole) || []), ...extraKeys]);
  const patch = {};
  for (const key of allowed) {
    if (incoming[key] !== undefined) patch[key] = incoming[key];
  }
  return patch;
}

function pickSemiAdminFinancePatch(incoming) {
  return pickAllowedFinancePatch(incoming, 'SEMIADMIN');
}

function moduleLockedByAdmin(financeParams, enableKey) {
  const roleKey = MODULE_SET_BY_ROLE[enableKey];
  if (!roleKey) return false;
  return financeParams?.[roleKey] === 'ADMIN';
}

/** Semiadmin: proyectos propios o de comerciales de su equipo. No el grupo ni un compartido ajeno. */
function semiadminMayToggleFinanceModules(user, project, shareCtx = {}) {
  if (!user || user.role !== 'SEMIADMIN' || !project) return false;
  if (project.created_by === user.id || project.createdBy === user.id) return true;
  return shareCtx.isTeamCommercial === true;
}

/**
 * El rol que dejó activo o apagado CP/LP lo escribe el servidor.
 * Un cambio de ADMIN bloquea al semiadmin; SUPERUSER, SEMIADMIN o sin marca no bloquean.
 */
function stampFinanceModuleSetters(prevFinance, nextFinance, actorRole) {
  const prev = prevFinance && typeof prevFinance === 'object' ? prevFinance : {};
  const next = { ...(nextFinance && typeof nextFinance === 'object' ? nextFinance : {}) };
  for (const enableKey of MODULE_TOGGLE_KEYS) {
    const roleKey = MODULE_SET_BY_ROLE[enableKey];
    if (prev[roleKey] === 'ADMIN' || prev[roleKey] === 'SUPERUSER' || prev[roleKey] === 'SEMIADMIN') {
      next[roleKey] = prev[roleKey];
    } else {
      delete next[roleKey];
    }
    const prevOn = prev[enableKey] === true;
    const nextOn = next[enableKey] === true;
    if (prevOn !== nextOn && (actorRole === 'ADMIN' || actorRole === 'SUPERUSER' || actorRole === 'SEMIADMIN')) {
      next[roleKey] = actorRole;
    }
  }
  return next;
}

/**
 * Aplica enableCp/enableLp de un semiadmin.
 * Devuelve { patch } o { errorCode, message }.
 */
function pickSemiAdminModuleTogglePatch(incoming, prevFinance, { allowedScope } = {}) {
  if (!incoming || typeof incoming !== 'object') return { patch: {} };
  const prev = prevFinance && typeof prevFinance === 'object' ? prevFinance : {};
  const patch = {};
  for (const enableKey of MODULE_TOGGLE_KEYS) {
    if (incoming[enableKey] === undefined) continue;
    const nextOn = incoming[enableKey] === true;
    const prevOn = prev[enableKey] === true;
    if (nextOn === prevOn) continue;
    if (!allowedScope) {
      return {
        errorCode: 'FORBIDDEN',
        message: 'Solo puede activar o desactivar corto y largo plazo en sus proyectos y en los de sus comerciales',
      };
    }
    if (moduleLockedByAdmin(prev, enableKey)) {
      return {
        errorCode: 'FINANCE_MODULE_ADMIN_LOCKED',
        message:
          enableKey === 'enableCp'
            ? 'Corto plazo fue configurado por un administrador y no se puede cambiar'
            : 'Largo plazo fue configurado por un administrador y no se puede cambiar',
      };
    }
    patch[enableKey] = nextOn;
    if (!nextOn) patch[MODULE_COMMERCIAL_SHOW[enableKey]] = false;
  }
  return { patch };
}

module.exports = {
  PLAZO_FINANCE_KEYS,
  SEMIADMIN_FINANCE_KEYS,
  MODULE_TOGGLE_KEYS,
  canEditAllFinance,
  financeEditableKeys,
  pickAllowedFinancePatch,
  pickSemiAdminFinancePatch,
  moduleLockedByAdmin,
  semiadminMayToggleFinanceModules,
  stampFinanceModuleSetters,
  pickSemiAdminModuleTogglePatch,
};
