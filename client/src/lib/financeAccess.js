export const PLAZO_FINANCE_KEYS = ['cpPlazo', 'lpN', 'lpNContrato'];

export const SEMIADMIN_FINANCE_KEYS = [...PLAZO_FINANCE_KEYS, 'displayCurrency'];

/** Comercial: plazos CP/LP + M1 / toggles de vista (servidor filtra el resto). */
export const COMERCIAL_FINANCE_KEYS = [
  ...PLAZO_FINANCE_KEYS,
  'adjPct',
  'adjType',
  'commercialShowM1',
  'commercialShowCp',
  'commercialShowLp',
  'commercialShowEst',
];

export function canEditAllFinance(user) {
  return user?.role === 'ADMIN' || user?.role === 'SUPERUSER';
}

function semiadminOwnsFinanceScope(user, project) {
  if (!user || !project) return false;
  if (project.createdBy === user.id) return true;
  return project.accessKind === 'own' || project.accessKind === 'team';
}

/** null = todos los campos; array = solo esas claves. */
export function financeEditableKeys(user, project = null) {
  if (canEditAllFinance(user)) return null;
  if (user?.role === 'SEMIADMIN') {
    const keys = [...SEMIADMIN_FINANCE_KEYS];
    if (!semiadminOwnsFinanceScope(user, project)) return keys;
    const fp = project?.financeParams && typeof project.financeParams === 'object' ? project.financeParams : {};
    if (fp.cpModuleSetByRole !== 'ADMIN') keys.push('enableCp');
    if (fp.lpModuleSetByRole !== 'ADMIN') keys.push('enableLp');
    return keys;
  }
  if (user?.role === 'COMERCIAL') return [...COMERCIAL_FINANCE_KEYS];
  return [];
}
