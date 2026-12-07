-- Grupos de ítems con un % de ajuste internacional compartido

CREATE TABLE IF NOT EXISTS catalog_intl_price_groups (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  nombre      VARCHAR(120) NOT NULL,
  adjust_pct  NUMERIC(8,2) NOT NULL DEFAULT 0,
  notes       TEXT,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT catalog_intl_price_groups_nombre_unique UNIQUE (nombre)
);

CREATE TABLE IF NOT EXISTS catalog_intl_price_group_items (
  group_id        UUID NOT NULL REFERENCES catalog_intl_price_groups(id) ON DELETE CASCADE,
  catalog_item_id UUID NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, catalog_item_id)
);

CREATE INDEX IF NOT EXISTS idx_catalog_intl_price_group_items_item
  ON catalog_intl_price_group_items(catalog_item_id);

CREATE TRIGGER trg_catalog_intl_price_groups_updated_at
  BEFORE UPDATE ON catalog_intl_price_groups
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();
