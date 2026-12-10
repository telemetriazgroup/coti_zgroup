const { isTelemetryGroupKey, applyTelemetryFlag } = require('./telemetry');
const { validateAndNormalizeTelemetryLines } = require('./telemetryTemplate');

/**
 * Valida y normaliza el bloque telemetría contra la plantilla global.
 * Recalcula cantidades EQUIV desde ítems elegibles de la zona.
 */
async function prepareBundleTelemetry(client, lines, telemetryEnabled, actorRole) {
  const flagged = applyTelemetryFlag(lines, telemetryEnabled);
  const telemetryLines = flagged.lines.filter((line) => isTelemetryGroupKey(line?.componentGroupKey));

  if (!telemetryLines.length) {
    return { lines: flagged.lines, enabled: false };
  }

  const normalized = await validateAndNormalizeTelemetryLines(
    flagged.lines,
    true,
    client
  );
  if (!normalized.ok) {
    return {
      errorCode: normalized.code || 'TELEMETRY_TEMPLATE',
      message: normalized.message || 'Plantilla de telemetría inválida',
    };
  }

  const ids = [
    ...new Set(
      (normalized.lines || [])
        .filter((l) => isTelemetryGroupKey(l.componentGroupKey))
        .map((l) => l.catalogItemId)
        .filter(Boolean)
    ),
  ];
  if (ids.length) {
    const { rows } = await client.query(
      `SELECT i.id, i.active, i.released, c.is_telemetry_category
       FROM catalog_items i
       JOIN catalog_categories c ON c.id = i.category_id
       WHERE i.id = ANY($1::uuid[])`,
      [ids]
    );
    const byId = new Map(rows.map((row) => [row.id, row]));
    for (const id of ids) {
      const row = byId.get(id);
      if (!row || row.active === false) {
        return {
          errorCode: 'TELEMETRY_ITEM',
          message: 'Un ítem de telemetría no está activo en el catálogo',
        };
      }
      if (row.is_telemetry_category !== true) {
        return {
          errorCode: 'TELEMETRY_ITEM',
          message: 'El bloque de telemetría solo admite ítems de la categoría Telemetría',
        };
      }
      if (actorRole === 'COMERCIAL' && row.released === false) {
        return {
          errorCode: 'TELEMETRY_ITEM',
          message: 'Ese ítem de telemetría no está liberado',
        };
      }
    }
  }

  return {
    lines: normalized.lines,
    enabled: normalized.enabled === true,
    equivalentQty: normalized.equivalentQty,
  };
}

module.exports = { prepareBundleTelemetry };
