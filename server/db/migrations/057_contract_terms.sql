CREATE TABLE IF NOT EXISTS contract_term_fields (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code        VARCHAR(80) UNIQUE NOT NULL,
  label       VARCHAR(200) NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contract_term_fields_sort ON contract_term_fields(sort_order, label);

CREATE TABLE IF NOT EXISTS contract_term_options (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  field_id    UUID NOT NULL REFERENCES contract_term_fields(id) ON DELETE CASCADE,
  code        VARCHAR(80) UNIQUE NOT NULL,
  label       VARCHAR(400) NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contract_term_options_field ON contract_term_options(field_id, sort_order);

CREATE TABLE IF NOT EXISTS project_contract_terms (
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  field_id      UUID NOT NULL REFERENCES contract_term_fields(id) ON DELETE RESTRICT,
  option_id     UUID NOT NULL REFERENCES contract_term_options(id) ON DELETE RESTRICT,
  field_label   VARCHAR(200) NOT NULL,
  option_label  VARCHAR(400) NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, field_id)
);
