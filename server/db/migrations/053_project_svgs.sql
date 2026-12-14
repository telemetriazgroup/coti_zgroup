-- Diseños SVG 3D del presupuesto, versionados como los planos técnicos.

CREATE TABLE IF NOT EXISTS project_svgs (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  nombre_original VARCHAR(255) NOT NULL,
  s3_key          VARCHAR(500) NOT NULL,
  s3_bucket       VARCHAR(100),
  mime_type       VARCHAR(100),
  size_bytes      BIGINT,
  version         INTEGER NOT NULL DEFAULT 1,
  is_current      BOOLEAN NOT NULL DEFAULT true,
  uploaded_by     UUID REFERENCES users(id) ON DELETE SET NULL,
  uploaded_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  notas_revision  TEXT
);

CREATE INDEX IF NOT EXISTS idx_project_svgs_project_id ON project_svgs(project_id);
CREATE INDEX IF NOT EXISTS idx_project_svgs_is_current ON project_svgs(is_current);
