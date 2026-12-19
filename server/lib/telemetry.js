/** Telemetría: prefijo reservado y grupo dentro del kit. Sin I/O. */

const TELEMETRY_PREFIX = 'TEL';
const TELEMETRY_GROUP_KEY = 'telemetry';
const TELEMETRY_GROUP_LABEL = 'INSTALACIÓN DE TELEMETRÍA';
/** Un solo bloque anidado en el modal de zona (todas las líneas TEL comparten este sort). */
const TELEMETRY_GROUP_SORT = 1000;

function isTelemetryGroupKey(key) {
  return String(key || '') === TELEMETRY_GROUP_KEY;
}

/**
 * «Puede usar telemetría»: no kit/PF ni categoría TEL. Las dependencias (BOM o formas) sí se permiten.
 * @param {{ isKit?: boolean, isTelemetryCategory?: boolean }} opts
 */
function canMarkTelemetryEligible(opts = {}) {
  if (opts.isKit === true || opts.isTelemetryCategory === true) {
    return {
      ok: false,
      code: 'TELEMETRY_ELIGIBLE_INVALID',
      message:
        '«Puede usar telemetría» solo aplica a ítems que no son producto final ni de la categoría Telemetría',
    };
  }
  return { ok: true };
}

/**
 * Suma qty de líneas (presupuesto o zona) cuyo catálogo es elegible.
 * Excluye el bloque telemetría y cabeceras/opacos de kit anidado.
 * @param {Array} lines
 * @param {Set<string>|Map<string, boolean>} eligibleIds — ids con telemetry_eligible
 */
function sumEquivalentTelemetryQty(lines, eligibleIds) {
  const has = (id) => {
    if (!id) return false;
    if (eligibleIds instanceof Set) return eligibleIds.has(id);
    if (eligibleIds instanceof Map) return eligibleIds.get(id) === true;
    return !!eligibleIds?.[id];
  };
  let n = 0;
  for (const line of lines || []) {
    if (line?.included === false) continue;
    if (isTelemetryGroupKey(line?.componentGroupKey)) continue;
    if (line?.isNestedKit === true) continue;
    const isHeader = line?.isBundleHeader === true || line?.is_bundle_header === true;
    if (isHeader) {
      // Cabecera KIT/PF y TELEMETRY no cuentan; la cabecera INSTALL sí (p. ej. SF-0003).
      const kind = String(line.bundleKind || line.bundle_kind || '').toUpperCase();
      if (kind !== 'INSTALL') continue;
    }
    if (!has(line?.catalogItemId)) continue;
    const q = Number(line.qty);
    if (Number.isFinite(q) && q > 0) n += q;
  }
  return Math.round(n * 1000) / 1000;
}

/**
 * Cantidad según modo de plantilla.
 * @param {'ONE'|'EQUIV'|'ZONE'} qtyMode
 * @param {{ equivalentQty?: number, zoneCount?: number }} ctx
 */
function resolveTelemetryQty(qtyMode, ctx = {}) {
  const mode = String(qtyMode || 'ONE').toUpperCase();
  if (mode === 'EQUIV') return Math.max(0, Number(ctx.equivalentQty) || 0);
  if (mode === 'ZONE') return Math.max(0, Number(ctx.zoneCount) || 0);
  return 1;
}

/**
 * TEL solo lo usa la categoría Telemetría. Ninguna otra puede tomarlo.
 * @param {string|null} prefix
 * @param {boolean} isTelemetryCategory
 */
function prefixReservedForTelemetry(prefix, isTelemetryCategory) {
  const p = String(prefix || '').trim().toUpperCase();
  if (p === TELEMETRY_PREFIX && !isTelemetryCategory) {
    return {
      ok: false,
      code: 'PREFIX_RESERVED',
      message: 'El prefijo TEL está reservado para Telemetría. Ninguna otra categoría puede usarlo.',
    };
  }
  if (isTelemetryCategory && p && p !== TELEMETRY_PREFIX) {
    return {
      ok: false,
      code: 'TELEMETRY_PREFIX',
      message: 'La categoría Telemetría debe usar el prefijo TEL.',
    };
  }
  return { ok: true };
}

/**
 * Check apagado: se quitan las líneas del grupo y el resto del kit queda igual.
 * Check ausente: se conserva el grupo si ya viene en las líneas (import / revisión).
 */
function applyTelemetryFlag(lines, telemetryEnabled) {
  const list = Array.isArray(lines) ? lines : [];
  if (telemetryEnabled === false) {
    return {
      lines: list.filter((line) => !isTelemetryGroupKey(line?.componentGroupKey)),
      enabled: false,
    };
  }
  const has = list.some((line) => isTelemetryGroupKey(line?.componentGroupKey));
  return { lines: list, enabled: telemetryEnabled === true || has };
}

module.exports = {
  TELEMETRY_PREFIX,
  TELEMETRY_GROUP_KEY,
  TELEMETRY_GROUP_LABEL,
  TELEMETRY_GROUP_SORT,
  isTelemetryGroupKey,
  canMarkTelemetryEligible,
  sumEquivalentTelemetryQty,
  resolveTelemetryQty,
  prefixReservedForTelemetry,
  applyTelemetryFlag,
};
