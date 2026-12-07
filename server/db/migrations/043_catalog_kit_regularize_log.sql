-- Historial de migraciones LEGACY → BUILDER (REGULARIZAR) para auditoría / revertir (SUPERUSER)

CREATE TABLE IF NOT EXISTS catalog_kit_regularize_log (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  catalog_item_id   UUID NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  item_codigo       VARCHAR(50),
  item_descripcion  VARCHAR(300),
  before_snapshot   JSONB NOT NULL,
  after_snapshot    JSONB NOT NULL,
  excluded_deps     JSONB NOT NULL DEFAULT '[]'::jsonb,
  status            VARCHAR(16) NOT NULL DEFAULT 'APPLIED'
                      CHECK (status IN ('APPLIED', 'REVERTED')),
  migrated_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  migrated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reverted_by       UUID REFERENCES users(id) ON DELETE SET NULL,
  reverted_at       TIMESTAMPTZ,
  notes             TEXT
);

CREATE INDEX IF NOT EXISTS idx_kit_reg_log_item ON catalog_kit_regularize_log(catalog_item_id);
CREATE INDEX IF NOT EXISTS idx_kit_reg_log_status ON catalog_kit_regularize_log(status);
CREATE INDEX IF NOT EXISTS idx_kit_reg_log_migrated ON catalog_kit_regularize_log(migrated_at DESC);
