-- Forma de instalación del hijo en deps de un PF/KIT (p. ej. opción Puerta → PU-0004 + forma ISO).
-- Distinto de install_form_id (deps propias del modo formas del ítem padre).

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS child_install_form_id UUID
    REFERENCES catalog_install_forms(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_catalog_item_deps_child_form
  ON catalog_item_dependencies(child_install_form_id);
