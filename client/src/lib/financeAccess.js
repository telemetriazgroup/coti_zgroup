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

/** null = todos los campos; array = solo esas claves. */
export function financeEditableKeys(user) {
  if (canEditAllFinance(user)) return null;
  if (user?.role === 'SEMIADMIN') return [...SEMIADMIN_FINANCE_KEYS];
  if (user?.role === 'COMERCIAL') return [...COMERCIAL_FINANCE_KEYS];
  return [];
}
