-- Plantilla global de telemetría (FIXED ONE/EQUIV + OPTION groups).
-- Limpia flags inválidos de «puede usar telemetría».

UPDATE catalog_items i
SET telemetry_eligible = false
FROM catalog_categories c
WHERE i.category_id = c.id
  AND i.telemetry_eligible IS TRUE
  AND (
    c.is_kit_category IS TRUE
    OR c.is_telemetry_category IS TRUE
    OR EXISTS (
      SELECT 1 FROM catalog_item_dependencies d WHERE d.parent_item_id = i.id
    )
  );

CREATE TABLE IF NOT EXISTS telemetry_template (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_telemetry_template_singleton
  ON telemetry_template ((active))
  WHERE active IS TRUE;

CREATE TABLE IF NOT EXISTS telemetry_template_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  template_id UUID NOT NULL REFERENCES telemetry_template(id) ON DELETE CASCADE,
  catalog_item_id UUID NOT NULL REFERENCES catalog_items(id) ON DELETE RESTRICT,
  line_role VARCHAR(16) NOT NULL DEFAULT 'FIXED'
    CHECK (line_role IN ('FIXED', 'OPTION')),
  qty_mode VARCHAR(16) NOT NULL DEFAULT 'ONE'
    CHECK (qty_mode IN ('ONE', 'EQUIV')),
  option_group_key VARCHAR(64),
  option_group_label VARCHAR(300),
  option_group_sort INT NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT false,
  sort_order INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT telemetry_template_lines_unique UNIQUE (template_id, catalog_item_id)
);

CREATE INDEX IF NOT EXISTS idx_telemetry_template_lines_template
  ON telemetry_template_lines(template_id, sort_order);

CREATE INDEX IF NOT EXISTS idx_telemetry_template_lines_group
  ON telemetry_template_lines(template_id, option_group_key);

INSERT INTO telemetry_template (active)
SELECT true
WHERE NOT EXISTS (SELECT 1 FROM telemetry_template WHERE active IS TRUE);
