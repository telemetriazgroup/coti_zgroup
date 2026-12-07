-- Productos finales: modo builder (fijos + grupos) y rango de precios

ALTER TABLE catalog_items
  ADD COLUMN IF NOT EXISTS kit_config_mode VARCHAR(16) NOT NULL DEFAULT 'LEGACY'
    CHECK (kit_config_mode IN ('LEGACY', 'BUILDER'));

ALTER TABLE catalog_items
  ADD COLUMN IF NOT EXISTS unit_price_min NUMERIC(12,2);

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS dep_role VARCHAR(16) NOT NULL DEFAULT 'OPTION'
    CHECK (dep_role IN ('FIXED', 'OPTION'));

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS option_group_key VARCHAR(64);

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS option_group_label VARCHAR(300);

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS option_group_sort INT NOT NULL DEFAULT 0;

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS is_default BOOLEAN NOT NULL DEFAULT false;

CREATE INDEX IF NOT EXISTS idx_catalog_item_deps_group
  ON catalog_item_dependencies(parent_item_id, option_group_key);
