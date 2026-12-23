-- Repara cabeceras INSTALL cuyo precio quedó igual a la suma de dependencias
-- (el recálculo de KIT omitía el precio del ítem principal).
-- approved_unit_price de la cabecera INSTALL guarda el precio del principal.

WITH principal AS (
  SELECT
    h.id AS header_id,
    h.bundle_id,
    GREATEST(h.qty, 0.001) AS qty,
    CASE
      WHEN p.quotation_market = 'INTERNACIONAL'
        AND ci.has_dual_price IS TRUE
        AND ci.unit_price_intl IS NOT NULL
      THEN ci.unit_price_intl
      ELSE ci.unit_price
    END AS principal_price,
    COALESCE((
      SELECT ROUND(SUM(c.unit_price * c.qty)::numeric, 2)
      FROM project_items c
      WHERE c.bundle_id = h.bundle_id
        AND c.is_bundle_component = true
    ), 0) AS components_total
  FROM project_items h
  JOIN project_item_bundles b ON b.id = h.bundle_id AND b.bundle_kind = 'INSTALL'
  JOIN projects p ON p.id = h.project_id
  JOIN catalog_items ci ON ci.id = h.catalog_item_id
  WHERE h.is_bundle_header = true
)
UPDATE project_items h
SET
  approved_unit_price = pr.principal_price,
  official_unit_price = pr.principal_price,
  unit_price = ROUND(((pr.principal_price * pr.qty) + pr.components_total) / pr.qty, 2),
  price_status = 'APPROVED',
  updated_at = NOW()
FROM principal pr
WHERE h.id = pr.header_id;

UPDATE project_item_bundles b
SET unit_price = h.unit_price,
    updated_at = NOW()
FROM project_items h
WHERE h.bundle_id = b.id
  AND h.is_bundle_header = true
  AND b.bundle_kind = 'INSTALL';
