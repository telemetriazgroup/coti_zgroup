-- Modo de selección por grupo de opción en kits BUILDER:
-- SINGLE = radio (exactamente 1), MULTI = 0..N (multiopción / opcional)

ALTER TABLE catalog_item_dependencies
  ADD COLUMN IF NOT EXISTS option_group_selection VARCHAR(16) NOT NULL DEFAULT 'SINGLE';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conname = 'catalog_item_deps_option_group_selection_chk'
  ) THEN
    ALTER TABLE catalog_item_dependencies
      ADD CONSTRAINT catalog_item_deps_option_group_selection_chk
      CHECK (option_group_selection IN ('SINGLE', 'MULTI'));
  END IF;
END $$;

UPDATE catalog_item_dependencies
SET option_group_selection = 'SINGLE'
WHERE option_group_selection IS NULL
   OR option_group_selection NOT IN ('SINGLE', 'MULTI');
