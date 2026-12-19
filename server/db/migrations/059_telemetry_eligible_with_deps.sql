-- «Puede usar telemetría» ya no exige ítem sin dependencias.
-- Sigue prohibido en productos finales y en la categoría Telemetría.

UPDATE catalog_items i
SET telemetry_eligible = false
FROM catalog_categories c
WHERE i.category_id = c.id
  AND i.telemetry_eligible IS TRUE
  AND (
    c.is_kit_category IS TRUE
    OR c.is_telemetry_category IS TRUE
  );
