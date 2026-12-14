CREATE TABLE IF NOT EXISTS contract_conditions (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code        VARCHAR(80) UNIQUE NOT NULL,
  title       VARCHAR(300) NOT NULL,
  blocks      JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_contract_conditions_archived ON contract_conditions(archived_at);
CREATE INDEX IF NOT EXISTS idx_contract_conditions_sort ON contract_conditions(sort_order, title);

CREATE TABLE IF NOT EXISTS project_contract_conditions (
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  condition_id  UUID NOT NULL REFERENCES contract_conditions(id) ON DELETE RESTRICT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, condition_id)
);

CREATE INDEX IF NOT EXISTS idx_project_contract_conditions_project
  ON project_contract_conditions(project_id, sort_order);
