-- Telemetría a nivel presupuesto (no por zona/kit).
-- qty_mode ZONE = cantidad de zonas (bundles KIT) del proyecto.
-- option_group_has_default = el grupo OPTION puede o no exigir predeterminada.

ALTER TABLE projects
  ADD COLUMN IF NOT EXISTS telemetry_enabled BOOLEAN NOT NULL DEFAULT false;

-- Ampliar qty_mode: ONE | EQUIV | ZONE
ALTER TABLE telemetry_template_lines
  DROP CONSTRAINT IF EXISTS telemetry_template_lines_qty_mode_check;

ALTER TABLE telemetry_template_lines
  ADD CONSTRAINT telemetry_template_lines_qty_mode_check
  CHECK (qty_mode IN ('ONE', 'EQUIV', 'ZONE'));

ALTER TABLE telemetry_template_lines
  ADD COLUMN IF NOT EXISTS option_group_has_default BOOLEAN NOT NULL DEFAULT true;
