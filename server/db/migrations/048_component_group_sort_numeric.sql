-- Sort de grupos de kit: el cotizador usa fracciones (p. ej. padre+0.5 para Forma)
-- para colocar el bloque Forma justo después del anidado sin colisionar.
ALTER TABLE project_items
  ALTER COLUMN component_group_sort TYPE NUMERIC(12, 4)
  USING ROUND(component_group_sort::numeric, 4);

ALTER TABLE project_items
  ALTER COLUMN component_group_sort SET DEFAULT 0;

COMMENT ON COLUMN project_items.component_group_sort IS
  'Orden de bloque UI (permite decimales; p.ej. Forma = sort del padre + 0.5).';
