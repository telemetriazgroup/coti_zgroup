export function isSuperuser(user) {
  return user?.role === 'SUPERUSER';
}

export function isSemiAdmin(user) {
  return user?.role === 'SEMIADMIN';
}

/** Manejador de planos: lista proyectos y opera solo planos/SVG. */
export function isPlanManager(user) {
  return user?.role === 'PLANOS';
}

/** ADMIN estricto (no incluye SEMIADMIN). */
export function isAdmin(user) {
  return user?.role === 'ADMIN' || isSuperuser(user);
}

/** Panel admin: ADMIN, SEMIADMIN o SUPERUSER. */
export function hasAdminPanelAccess(user) {
  return isAdmin(user) || isSemiAdmin(user);
}

/** Alta/edición de categorías, precios y productos del catálogo. */
export function canManageCatalog(user) {
  return isAdmin(user);
}

/** Aprobar solicitudes de precio/alta del comercial. */
export function canReviewCatalogRequests(user) {
  return hasAdminPanelAccess(user);
}

/** Productos no liberados: solo ADMIN / SUPERUSER. */
export function canSeeUnreleasedCatalog(user) {
  return isAdmin(user);
}

export function canShareProjects(user) {
  return user?.role === 'ADMIN' || isSemiAdmin(user) || isSuperuser(user);
}

export function canViewArchivedProjects(user) {
  return isSuperuser(user);
}

export function canViewInactiveCatalog(user) {
  return user?.role === 'ADMIN' || isSuperuser(user);
}

export function canWriteProjects(user) {
  return hasAdminPanelAccess(user) || user?.role === 'COMERCIAL';
}

/** Subir planos/SVG: quien escribe el proyecto, o el manejador de planos. */
export function canManagePlanFiles(user) {
  return canWriteProjects(user) || isPlanManager(user);
}

/** Historial de planos/SVG: panel admin o manejador de planos. */
export function canSeePlanHistory(user) {
  return hasAdminPanelAccess(user) || isPlanManager(user);
}

/** Borrar versión actual de planos y SVG: ADMIN, SUPERUSER o manejador de planos. */
export function canDeleteCurrentPlanFiles(user) {
  return isAdmin(user) || isPlanManager(user);
}

export function canWriteClients(user) {
  return canWriteProjects(user);
}

/** Mercado de un proyecto o del usuario: solo ADMIN y SUPERUSER. SEMIADMIN no cambia nacional/internacional. */
export function canChangeQuotationMarket(user) {
  return isAdmin(user);
}

/** Correo de usuarios: solo ADMIN y SUPERUSER, si no hay duplicado. */
export function canChangeUserEmail(user) {
  return isAdmin(user);
}
