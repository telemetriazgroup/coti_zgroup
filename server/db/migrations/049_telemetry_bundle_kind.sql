-- Telemetría del presupuesto como conjunto (bundle_kind = TELEMETRY):
-- cabecera «INSTALACIÓN DE TELEMETRÍA» + componentes TEL.

ALTER TABLE project_item_bundles
  DROP CONSTRAINT IF EXISTS project_item_bundles_bundle_kind_check;

ALTER TABLE project_item_bundles
  ADD CONSTRAINT project_item_bundles_bundle_kind_check
  CHECK (bundle_kind IN ('KIT', 'INSTALL', 'TELEMETRY'));

-- Migrar líneas TEL planas (pre-bundle) a un conjunto TELEMETRY por proyecto.
DO $$
DECLARE
  r RECORD;
  bid UUID;
  bsort INT;
  isort INT;
  hdr_price NUMERIC(12,2);
BEGIN
  FOR r IN
    SELECT DISTINCT project_id
    FROM project_items
    WHERE component_group_key = 'telemetry'
      AND bundle_id IS NULL
      AND COALESCE(is_bundle_header, false) = false
  LOOP
    SELECT COALESCE(MAX(sort_order), -1) + 1 INTO bsort
    FROM project_item_bundles
    WHERE project_id = r.project_id;

    INSERT INTO project_item_bundles
      (project_id, catalog_item_id, instance_label, display_name, unit_price, discount_pct, qty,
       sort_order, created_by, telemetry_enabled, bundle_kind)
    VALUES
      (r.project_id, NULL, 'TEL', 'INSTALACIÓN DE TELEMETRÍA', 0, 0, 1,
       bsort, NULL, true, 'TELEMETRY')
    RETURNING id INTO bid;

    SELECT COALESCE(SUM(ROUND(unit_price * qty, 2)), 0) INTO hdr_price
    FROM project_items
    WHERE project_id = r.project_id
      AND component_group_key = 'telemetry'
      AND bundle_id IS NULL
      AND COALESCE(is_bundle_header, false) = false;

    SELECT COALESCE(MIN(sort_order), 0) - 1 INTO isort
    FROM project_items
    WHERE project_id = r.project_id
      AND component_group_key = 'telemetry'
      AND bundle_id IS NULL;

    INSERT INTO project_items
      (project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
       qty, is_custom, sort_order, category_id, apply_adjustment,
       bundle_id, is_bundle_header, is_bundle_component)
    VALUES
      (r.project_id, NULL, 'TEL', 'INSTALACIÓN DE TELEMETRÍA', 'UND', 'ACTIVO',
       hdr_price, hdr_price, 1, false, isort, NULL, true,
       bid, true, false);

    UPDATE project_items
    SET bundle_id = bid,
        is_bundle_component = true,
        is_bundle_header = false,
        apply_adjustment = false,
        component_group_label = 'INSTALACIÓN DE TELEMETRÍA',
        updated_at = NOW()
    WHERE project_id = r.project_id
      AND component_group_key = 'telemetry'
      AND bundle_id IS NULL
      AND COALESCE(is_bundle_header, false) = false;

    UPDATE project_item_bundles
    SET unit_price = hdr_price, updated_at = NOW()
    WHERE id = bid;
  END LOOP;
END $$;
