-- Claves nested:{outerId}/{innerId} superan VARCHAR(64) (≈80 chars).
ALTER TABLE project_items
  ALTER COLUMN component_group_key TYPE VARCHAR(160);
