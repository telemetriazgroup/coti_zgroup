-- Formas de dependencia de instalación (modo opcional por ítem de catálogo)

ALTER TABLE catalog_items
  ADD COLUMN IF NOT EXISTS install_forms_enabled BOOLEAN NOT NULL DEFAULT false;

CREATE TABLE IF NOT EXISTS catalog_install_forms (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  parent_item_id  UUID NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  code            VARCHAR(64) NOT NULL,
  label           VARCHAR(300) NOT NULL,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  is_default      BOOLEAN NOT NULL DEFAULT false,
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT catalog_install_forms_code_unique UNIQUE (parent_item_id, code)
);

CREATE INDEX IF NOT EXISTS idx_catalog_install_forms_parent
  ON catalog_install_forms(parent_item_id);

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS install_form_id UUID REFERENCES catalog_install_forms(id) ON DELETE CASCADE;

ALTER TABLE catalog_item_dependencies
  DROP CONSTRAINT IF EXISTS catalog_item_deps_unique;

CREATE UNIQUE INDEX IF NOT EXISTS catalog_item_deps_unique_no_form
  ON catalog_item_dependencies (parent_item_id, child_item_id)
  WHERE install_form_id IS NULL;

CREATE UNIQUE INDEX IF NOT EXISTS catalog_item_deps_unique_with_form
  ON catalog_item_dependencies (parent_item_id, child_item_id, install_form_id)
  WHERE install_form_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_catalog_item_deps_form
  ON catalog_item_dependencies(install_form_id);

ALTER TABLE project_item_bundles
  ADD COLUMN IF NOT EXISTS bundle_kind VARCHAR(16) NOT NULL DEFAULT 'KIT'
    CHECK (bundle_kind IN ('KIT', 'INSTALL'));

ALTER TABLE project_item_bundles
  ADD COLUMN IF NOT EXISTS install_form_id UUID REFERENCES catalog_install_forms(id) ON DELETE SET NULL;

ALTER TABLE project_item_bundles
  ADD COLUMN IF NOT EXISTS install_form_code VARCHAR(64);

ALTER TABLE project_item_bundles
  ADD COLUMN IF NOT EXISTS install_form_label VARCHAR(300);

ALTER TABLE project_items
  ADD COLUMN IF NOT EXISTS qty_per_main NUMERIC(10,3);
