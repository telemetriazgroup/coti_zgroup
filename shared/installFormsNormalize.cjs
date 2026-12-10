/**
 * Normaliza payload de formas + deps asociadas (puro, sin I/O).
 * @param {Array} forms [{ id?, code, label, sortOrder, isDefault, active?, dependencies: [{ childItemId, qty }] }]
 */
function normalizeFormsPayload(forms) {
  if (!Array.isArray(forms)) {
    return { ok: false, code: 'INVALID_FORMS', message: 'Formas inválidas' };
  }
  const seenCodes = new Set();
  const normalized = [];
  for (let i = 0; i < forms.length; i++) {
    const f = forms[i] || {};
    const code = String(f.code || '').trim().slice(0, 64).toUpperCase();
    const label = String(f.label || f.code || '').trim().slice(0, 300);
    if (!code) {
      return { ok: false, code: 'FORM_CODE_REQUIRED', message: 'Cada forma requiere un código' };
    }
    if (seenCodes.has(code)) {
      return { ok: false, code: 'FORM_CODE_DUP', message: `Código de forma duplicado: ${code}` };
    }
    seenCodes.add(code);
    const depsRaw = Array.isArray(f.dependencies) ? f.dependencies : [];
    const depSeen = new Set();
    const deps = [];
    for (const d of depsRaw) {
      const childItemId = d.childItemId || d.child_item_id;
      const qty = Number(d.qty);
      if (!childItemId) continue;
      if (depSeen.has(childItemId)) {
        return {
          ok: false,
          code: 'DUPLICATE_DEP',
          message: `Ítem dependiente repetido en forma ${code}`,
        };
      }
      if (!Number.isFinite(qty) || qty <= 0) {
        return { ok: false, code: 'INVALID_QTY', message: `Cantidad inválida en forma ${code}` };
      }
      depSeen.add(childItemId);
      deps.push({ childItemId, qty });
    }
    if (!deps.length) {
      return {
        ok: false,
        code: 'FORM_EMPTY',
        message: `La forma ${code} debe tener al menos una dependencia`,
      };
    }
    normalized.push({
      id: f.id && String(f.id).trim() ? String(f.id) : null,
      code,
      label: label || code,
      sortOrder: Number.isFinite(Number(f.sortOrder ?? f.sort_order))
        ? Number(f.sortOrder ?? f.sort_order)
        : i,
      isDefault: f.isDefault === true || f.is_default === true,
      active: f.active !== false,
      dependencies: deps,
    });
  }
  if (!normalized.length) {
    return {
      ok: false,
      code: 'FORMS_REQUIRED',
      message: 'Active el modo formas con al menos una forma',
    };
  }
  const defaults = normalized.filter((f) => f.isDefault && f.active);
  if (defaults.length === 0) {
    normalized[0].isDefault = true;
  } else if (defaults.length > 1) {
    let kept = false;
    for (const f of normalized) {
      if (f.isDefault && !kept) {
        kept = true;
      } else {
        f.isDefault = false;
      }
    }
  }
  return { ok: true, forms: normalized };
}

module.exports = { normalizeFormsPayload };
