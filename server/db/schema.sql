-- ═══════════════════════════════════════════════════════════════
-- ZGROUP Cotizaciones Técnicas — Schema PostgreSQL
-- Sprint 0 base: users, employees, refresh_tokens
-- Sprint 1+: clients, projects, audit log
-- Sprint 2+: catalog_categories, catalog_items
-- Sprint 3+: project_items
-- Sprint 5+: project_plans
-- Sprint 6+: project_budget_snapshots
-- ═══════════════════════════════════════════════════════════════

-- Extensiones
CREATE EXTENSION IF NOT EXISTS "uuid-ossp";
CREATE EXTENSION IF NOT EXISTS "pgcrypto";
CREATE EXTENSION IF NOT EXISTS pg_trgm;

-- ─── ENUM TYPES ────────────────────────────────────────────────

CREATE TYPE user_role AS ENUM ('SUPERUSER', 'ADMIN', 'SEMIADMIN', 'COMERCIAL', 'VIEWER', 'PLANOS');

CREATE TYPE project_status AS ENUM (
  'BORRADOR',
  'EN_SEGUIMIENTO',
  'PRESENTADA',
  'ACEPTADA',
  'RECHAZADA',
  'EN_NEGOCIACION'
);

CREATE TYPE item_tipo AS ENUM ('ACTIVO', 'CONSUMIBLE');

CREATE TYPE pricing_market AS ENUM ('NACIONAL', 'INTERNACIONAL');

CREATE TYPE snapshot_kind AS ENUM ('CLIENTE', 'GERENCIA', 'INTERNO');

CREATE TYPE budget_revision_kind AS ENUM ('AUTO', 'RESTORE');

CREATE TYPE audit_event AS ENUM (
  'PROJECT_CREATE',
  'PROJECT_UPDATE',
  'PROJECT_DELETE',
  'PROJECT_RESTORE',
  'PROJECT_CLONE',
  'PROJECT_STATUS_CHANGE',
  'BUDGET_ITEM_ADD',
  'BUDGET_ITEM_UPDATE',
  'BUDGET_ITEM_DELETE',
  'BUDGET_CLEAR',
  'BUDGET_SNAPSHOT',
  'BUDGET_BUNDLE_ADD',
  'BUDGET_BUNDLE_UPDATE',
  'BUDGET_IMPORT_APPLY',
  'BUDGET_RESTORE',
  'PLAN_UPLOAD',
  'PLAN_DELETE',
  'CLIENT_ASSIGN',
  'PROJECT_SHARE',
  'PROJECT_UNSHARE'
);

-- ─── USERS ─────────────────────────────────────────────────────

CREATE TABLE users (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  email       VARCHAR(255) UNIQUE NOT NULL,
  password_hash VARCHAR(255) NOT NULL,
  must_change_password BOOLEAN NOT NULL DEFAULT false,
  role        user_role NOT NULL DEFAULT 'COMERCIAL',
  active      BOOLEAN NOT NULL DEFAULT true,
  pricing_market pricing_market NOT NULL DEFAULT 'NACIONAL',
  can_see_finance_summary BOOLEAN NOT NULL DEFAULT false,
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  last_login_at TIMESTAMPTZ,
  last_login_ip VARCHAR(64),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_users_email ON users(email);
CREATE INDEX idx_users_role ON users(role);
CREATE INDEX idx_users_created_by ON users(created_by);

-- ─── ADMIN ↔ COMERCIAL (asignación por superusuario) ───────────

CREATE TABLE admin_commercial_assignments (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  admin_id      UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  commercial_id UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by   UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (admin_id, commercial_id)
);

CREATE INDEX idx_admin_commercial_admin ON admin_commercial_assignments(admin_id);
CREATE INDEX idx_admin_commercial_com ON admin_commercial_assignments(commercial_id);

-- ─── GRUPOS DE SEMIADMIN (visibilidad cruzada de proyectos) ─────

CREATE TABLE admin_groups (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  nombre      VARCHAR(120) NOT NULL,
  created_by  UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE admin_group_members (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  group_id    UUID NOT NULL REFERENCES admin_groups(id) ON DELETE CASCADE,
  admin_id    UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  assigned_by UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (group_id, admin_id)
);

CREATE INDEX idx_admin_group_members_group ON admin_group_members(group_id);
CREATE INDEX idx_admin_group_members_admin ON admin_group_members(admin_id);

-- ─── EMPLOYEES ─────────────────────────────────────────────────

CREATE TABLE employees (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id         UUID UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  nombres         VARCHAR(100) NOT NULL,
  apellidos       VARCHAR(100) NOT NULL,
  cargo           VARCHAR(100),
  telefono        VARCHAR(20),
  dni             VARCHAR(20),
  foto_url        TEXT,
  fecha_ingreso   DATE,
  notas           TEXT,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_employees_user_id ON employees(user_id);

-- ─── REFRESH TOKENS ────────────────────────────────────────────

CREATE TABLE refresh_tokens (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  VARCHAR(255) UNIQUE NOT NULL,
  expires_at  TIMESTAMPTZ NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  revoked_at  TIMESTAMPTZ,
  ip_address  VARCHAR(45),
  user_agent  TEXT,
  impersonate_user_id UUID REFERENCES users(id) ON DELETE SET NULL
);

CREATE INDEX idx_refresh_tokens_user_id ON refresh_tokens(user_id);
CREATE INDEX idx_refresh_tokens_token_hash ON refresh_tokens(token_hash);
CREATE INDEX idx_refresh_tokens_expires_at ON refresh_tokens(expires_at);
CREATE INDEX idx_refresh_tokens_impersonate ON refresh_tokens (impersonate_user_id)
  WHERE impersonate_user_id IS NOT NULL;

-- ─── LOGIN LOCKOUTS (por email, no por IP) ─────────────────────

CREATE TABLE login_lockouts (
  email_normalized VARCHAR(255) PRIMARY KEY,
  user_id          UUID REFERENCES users(id) ON DELETE SET NULL,
  failed_count     INTEGER NOT NULL DEFAULT 0,
  locked_until     TIMESTAMPTZ,
  last_attempt_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_login_lockouts_locked_until ON login_lockouts(locked_until);
CREATE INDEX idx_login_lockouts_user_id ON login_lockouts(user_id);

-- ─── CLIENTS ───────────────────────────────────────────────────

CREATE TABLE clients (
  id                UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  active            BOOLEAN NOT NULL DEFAULT true,
  razon_social      VARCHAR(512) NOT NULL,
  ruc               VARCHAR(32),
  contacto_nombre   VARCHAR(150),
  contacto_email    VARCHAR(255),
  contacto_telefono VARCHAR(64),
  direccion         TEXT,
  ciudad            VARCHAR(128),
  notas             TEXT,
  created_by        UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at        TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  odoo_id           INTEGER UNIQUE,
  odoo_parent_id    INTEGER,
  odoo_contact_id   INTEGER,
  sync_origin       VARCHAR(16) NOT NULL DEFAULT 'local'
                    CHECK (sync_origin IN ('local', 'odoo', 'linked')),
  odoo_write_date   TIMESTAMPTZ,
  x_ztrack_uid      UUID
);

CREATE INDEX idx_clients_active ON clients(active);
CREATE INDEX idx_clients_razon_social ON clients(razon_social);
CREATE INDEX idx_clients_ruc ON clients(ruc);
CREATE INDEX idx_clients_created_by ON clients(created_by);
CREATE INDEX idx_clients_odoo_id ON clients(odoo_id);
CREATE INDEX idx_clients_sync_origin ON clients(sync_origin);
CREATE UNIQUE INDEX idx_clients_x_ztrack_uid ON clients (x_ztrack_uid) WHERE x_ztrack_uid IS NOT NULL;

CREATE TABLE client_change_log (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  client_id      UUID NOT NULL REFERENCES clients(id) ON DELETE CASCADE,
  client_label   VARCHAR(200),
  field_name     VARCHAR(50) NOT NULL,
  old_value      TEXT,
  new_value      TEXT,
  change_source  VARCHAR(30) NOT NULL DEFAULT 'DIRECT',
  actor_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_client_change_client ON client_change_log(client_id);
CREATE INDEX idx_client_change_created ON client_change_log(created_at DESC);

-- ─── ODOO PARTNERS (caché etapa 2; pull en etapa 3) ────────────

CREATE TABLE odoo_partners (
  odoo_id                   INTEGER PRIMARY KEY,
  x_ztrack_uid              UUID UNIQUE,
  raw                       JSONB NOT NULL DEFAULT '{}'::jsonb,
  name                      VARCHAR(512),
  display_name              VARCHAR(512),
  vat                       VARCHAR(32),
  email                     VARCHAR(255),
  phone                     VARCHAR(64),
  mobile                    VARCHAR(64),
  city                      VARCHAR(128),
  is_company                BOOLEAN NOT NULL DEFAULT false,
  parent_odoo_id            INTEGER,
  type                      VARCHAR(32),
  active                    BOOLEAN NOT NULL DEFAULT true,
  customer_rank             INTEGER NOT NULL DEFAULT 0,
  supplier_rank             INTEGER NOT NULL DEFAULT 0,
  category_ids              INTEGER[] NOT NULL DEFAULT '{}',
  odoo_write_date           TIMESTAMPTZ NOT NULL,
  last_pushed_write_date    TIMESTAMPTZ,
  sync_status               VARCHAR(24) NOT NULL DEFAULT 'sincronizado'
    CHECK (sync_status IN ('sincronizado', 'pendiente', 'conflicto', 'borrado_en_odoo')),
  updated_at                TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_odoo_partners_vat ON odoo_partners (vat);
CREATE INDEX idx_odoo_partners_name ON odoo_partners (name);
CREATE INDEX idx_odoo_partners_name_trgm ON odoo_partners USING gin (name gin_trgm_ops);
CREATE INDEX idx_odoo_partners_parent ON odoo_partners (parent_odoo_id);
CREATE INDEX idx_odoo_partners_write_date ON odoo_partners (odoo_write_date);
CREATE INDEX idx_odoo_partners_status ON odoo_partners (sync_status);
CREATE INDEX idx_odoo_partners_category_ids ON odoo_partners USING gin (category_ids);
CREATE INDEX idx_odoo_partners_active_company ON odoo_partners (active, is_company);

CREATE TABLE odoo_sync_state (
  model                  VARCHAR(64) PRIMARY KEY,
  watermark              TIMESTAMPTZ,
  last_run_at            TIMESTAMPTZ,
  last_ok_at             TIMESTAMPTZ,
  duration_ms            INTEGER,
  created_n              INTEGER NOT NULL DEFAULT 0,
  updated_n              INTEGER NOT NULL DEFAULT 0,
  error_n                INTEGER NOT NULL DEFAULT 0,
  last_error             TEXT,
  category_cliente_id    INTEGER,
  category_proveedor_id  INTEGER,
  category_contacto_id   INTEGER,
  updated_at             TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO odoo_sync_state (model, category_cliente_id, category_proveedor_id, category_contacto_id)
VALUES ('res.partner', 3, 4, 5)
ON CONFLICT (model) DO NOTHING;

CREATE TABLE odoo_sync_locks (
  lock_key    VARCHAR(64) PRIMARY KEY,
  holder      VARCHAR(80),
  expires_at  TIMESTAMPTZ NOT NULL
);

-- Outbox de escritura hacia Odoo (etapa 5). El POST HTTP no llama a XML-RPC.
CREATE TABLE odoo_outbox (
  id                  UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  op                  VARCHAR(16) NOT NULL CHECK (op IN ('create', 'write')),
  client_id           UUID REFERENCES clients(id) ON DELETE SET NULL,
  odoo_id             INTEGER,
  x_ztrack_uid        UUID NOT NULL,
  payload             JSONB NOT NULL DEFAULT '{}'::jsonb,
  expected_write_date TIMESTAMPTZ,
  attempts            INTEGER NOT NULL DEFAULT 0,
  next_attempt_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  status              VARCHAR(16) NOT NULL DEFAULT 'pendiente'
                      CHECK (status IN ('pendiente', 'enviado', 'fallido', 'conflicto')),
  last_error          TEXT,
  actor_id            UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_odoo_outbox_status_next ON odoo_outbox (status, next_attempt_at);
CREATE INDEX idx_odoo_outbox_client ON odoo_outbox (client_id);
CREATE INDEX idx_odoo_outbox_uid ON odoo_outbox (x_ztrack_uid);

-- ─── PROJECTS ──────────────────────────────────────────────────

CREATE TABLE projects (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  nombre          VARCHAR(200) NOT NULL,
  odoo_ref        VARCHAR(50),
  client_id       UUID REFERENCES clients(id) ON DELETE SET NULL,
  status          project_status NOT NULL DEFAULT 'BORRADOR',
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  assigned_viewer UUID REFERENCES users(id) ON DELETE SET NULL,
  currency        VARCHAR(3) NOT NULL DEFAULT 'USD',
  tc              NUMERIC(8,4) DEFAULT 3.75,
  quotation_market pricing_market NOT NULL DEFAULT 'NACIONAL',
  finance_params  JSONB NOT NULL DEFAULT '{}',
  telemetry_enabled BOOLEAN NOT NULL DEFAULT false,
  deleted_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_projects_created_by ON projects(created_by);
CREATE INDEX idx_projects_client_id ON projects(client_id);
CREATE INDEX idx_projects_status ON projects(status);
CREATE INDEX idx_projects_deleted_at ON projects(deleted_at);
CREATE INDEX idx_projects_assigned_viewer ON projects(assigned_viewer);

-- ─── PROJECT SHARES (ADMIN → ADMIN/COMERCIAL) ─────────────────

CREATE TABLE project_shares (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  shared_by   UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, user_id)
);

CREATE INDEX idx_project_shares_project ON project_shares(project_id);
CREATE INDEX idx_project_shares_user ON project_shares(user_id);

-- ─── ADMIN PROJECT REVIEWS (modal de login) ────────────────────

CREATE TABLE admin_project_reviews (
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (user_id, project_id)
);

CREATE INDEX idx_admin_project_reviews_user ON admin_project_reviews (user_id, reviewed_at DESC);

-- ─── CATALOG CATEGORIES ────────────────────────────────────────

CREATE TABLE catalog_categories (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  nombre      VARCHAR(100) NOT NULL,
  codigo_prefix VARCHAR(20),
  next_seq    INTEGER NOT NULL DEFAULT 1,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT true,
  default_apply_adjustment BOOLEAN NOT NULL DEFAULT true,
  is_kit_category BOOLEAN NOT NULL DEFAULT false,
  is_telemetry_category BOOLEAN NOT NULL DEFAULT false,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- ─── CATALOG ITEMS ─────────────────────────────────────────────

CREATE TABLE catalog_items (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  category_id   UUID NOT NULL REFERENCES catalog_categories(id) ON DELETE RESTRICT,
  codigo        VARCHAR(50) NOT NULL,
  descripcion   VARCHAR(300) NOT NULL,
  unidad        VARCHAR(30) NOT NULL DEFAULT 'UND',
  tipo          item_tipo NOT NULL DEFAULT 'ACTIVO',
  unit_price    NUMERIC(12,2) NOT NULL DEFAULT 0,
  unit_price_min NUMERIC(12,2),
  unit_price_intl NUMERIC(12,2),
  has_dual_price BOOLEAN NOT NULL DEFAULT false,
  intl_price_adjust_pct NUMERIC(8,2),
  kit_config_mode VARCHAR(16) NOT NULL DEFAULT 'LEGACY'
                    CHECK (kit_config_mode IN ('LEGACY', 'BUILDER')),
  install_forms_enabled BOOLEAN NOT NULL DEFAULT false,
  active        BOOLEAN NOT NULL DEFAULT true,
  released      BOOLEAN NOT NULL DEFAULT true,
  telemetry_eligible BOOLEAN NOT NULL DEFAULT false,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_by    UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_catalog_items_category ON catalog_items(category_id);
CREATE INDEX idx_catalog_items_tipo ON catalog_items(tipo);
CREATE INDEX idx_catalog_items_active ON catalog_items(active);
CREATE INDEX idx_catalog_items_released ON catalog_items(released);
CREATE UNIQUE INDEX idx_catalog_items_category_codigo ON catalog_items(category_id, codigo);

CREATE TABLE catalog_install_forms (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  parent_item_id  UUID NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  code            VARCHAR(64) NOT NULL,
  label           VARCHAR(300) NOT NULL,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  is_default      BOOLEAN NOT NULL DEFAULT false,
  active          BOOLEAN NOT NULL DEFAULT true,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT catalog_install_forms_code_unique UNIQUE (parent_item_id, code)
);

CREATE INDEX idx_catalog_install_forms_parent ON catalog_install_forms(parent_item_id);

CREATE TABLE catalog_item_dependencies (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  parent_item_id  UUID NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  child_item_id   UUID NOT NULL REFERENCES catalog_items(id) ON DELETE RESTRICT,
  qty             NUMERIC(10,3) NOT NULL DEFAULT 1 CHECK (qty > 0),
  sort_order      INTEGER NOT NULL DEFAULT 0,
  dep_role        VARCHAR(16) NOT NULL DEFAULT 'OPTION'
                    CHECK (dep_role IN ('FIXED', 'OPTION')),
  option_group_key VARCHAR(64),
  option_group_label VARCHAR(300),
  option_group_sort INT NOT NULL DEFAULT 0,
  option_group_selection VARCHAR(16) NOT NULL DEFAULT 'SINGLE'
                    CHECK (option_group_selection IN ('SINGLE', 'MULTI')),
  is_default      BOOLEAN NOT NULL DEFAULT false,
  install_form_id UUID REFERENCES catalog_install_forms(id) ON DELETE CASCADE,
  -- Forma del hijo cuando el hijo tiene install_forms_enabled (deps de un PF/KIT).
  child_install_form_id UUID REFERENCES catalog_install_forms(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT catalog_item_deps_no_self CHECK (parent_item_id <> child_item_id)
);

CREATE UNIQUE INDEX catalog_item_deps_unique_no_form
  ON catalog_item_dependencies (parent_item_id, child_item_id)
  WHERE install_form_id IS NULL;

CREATE UNIQUE INDEX catalog_item_deps_unique_with_form
  ON catalog_item_dependencies (parent_item_id, child_item_id, install_form_id)
  WHERE install_form_id IS NOT NULL;

CREATE INDEX idx_catalog_item_deps_parent ON catalog_item_dependencies(parent_item_id);
CREATE INDEX idx_catalog_item_deps_child ON catalog_item_dependencies(child_item_id);
CREATE INDEX idx_catalog_item_deps_group ON catalog_item_dependencies(parent_item_id, option_group_key);
CREATE INDEX idx_catalog_item_deps_form ON catalog_item_dependencies(install_form_id);
CREATE INDEX idx_catalog_item_deps_child_form ON catalog_item_dependencies(child_install_form_id);

-- Historial REGULARIZAR LEGACY → BUILDER (revertible por SUPERUSER)
CREATE TABLE catalog_kit_regularize_log (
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

CREATE INDEX idx_kit_reg_log_item ON catalog_kit_regularize_log(catalog_item_id);
CREATE INDEX idx_kit_reg_log_status ON catalog_kit_regularize_log(status);
CREATE INDEX idx_kit_reg_log_migrated ON catalog_kit_regularize_log(migrated_at DESC);

-- Grupos de ítems con % de ajuste internacional compartido
CREATE TABLE catalog_intl_price_groups (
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

CREATE TABLE catalog_intl_price_group_items (
  group_id        UUID NOT NULL REFERENCES catalog_intl_price_groups(id) ON DELETE CASCADE,
  catalog_item_id UUID NOT NULL REFERENCES catalog_items(id) ON DELETE CASCADE,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (group_id, catalog_item_id)
);

CREATE INDEX idx_catalog_intl_price_group_items_item
  ON catalog_intl_price_group_items(catalog_item_id);

-- ─── MEASURE UNITS (sufijos: UND, GLN, …) ─────────────────────

CREATE TABLE measure_units (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  suffix      VARCHAR(30) NOT NULL,
  nombre      VARCHAR(100) NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  active      BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  CONSTRAINT measure_units_suffix_unique UNIQUE (suffix)
);

CREATE INDEX idx_measure_units_active ON measure_units(active);
CREATE INDEX idx_measure_units_sort ON measure_units(sort_order);

-- ─── CATALOG ITEM REQUESTS (aprobación comercial → admin) ───────

CREATE TYPE catalog_request_kind AS ENUM ('CREATE', 'UPDATE');
CREATE TYPE catalog_request_status AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

CREATE TABLE catalog_item_requests (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  kind             catalog_request_kind NOT NULL,
  status           catalog_request_status NOT NULL DEFAULT 'PENDING',
  requested_by     UUID NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
  reviewed_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  catalog_item_id  UUID REFERENCES catalog_items(id) ON DELETE SET NULL,
  category_id      UUID NOT NULL REFERENCES catalog_categories(id) ON DELETE RESTRICT,
  codigo           VARCHAR(50) NOT NULL,
  descripcion      VARCHAR(300) NOT NULL,
  unidad           VARCHAR(30) NOT NULL DEFAULT 'UND',
  tipo             item_tipo NOT NULL DEFAULT 'ACTIVO',
  unit_price       NUMERIC(12,2) NOT NULL DEFAULT 0,
  prev_descripcion VARCHAR(300),
  prev_unit_price  NUMERIC(12,2),
  request_notes    TEXT,
  review_notes     TEXT,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  reviewed_at      TIMESTAMPTZ,
  updated_at       TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_catalog_requests_status ON catalog_item_requests(status);
CREATE INDEX idx_catalog_requests_requested_by ON catalog_item_requests(requested_by);
CREATE INDEX idx_catalog_requests_pending ON catalog_item_requests(status) WHERE status = 'PENDING';

-- ─── CATALOG CHANGE LOG ────────────────────────────────────────

CREATE TYPE catalog_entity_type AS ENUM ('CATEGORY', 'ITEM');

CREATE TABLE catalog_change_log (
  id             UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  entity_type    catalog_entity_type NOT NULL,
  entity_id      UUID NOT NULL,
  entity_label   VARCHAR(300),
  field_name     VARCHAR(50) NOT NULL,
  old_value      TEXT,
  new_value      TEXT,
  change_source  VARCHAR(30) NOT NULL DEFAULT 'DIRECT',
  actor_id       UUID REFERENCES users(id) ON DELETE SET NULL,
  request_id     UUID REFERENCES catalog_item_requests(id) ON DELETE SET NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_catalog_change_entity ON catalog_change_log(entity_type, entity_id);
CREATE INDEX idx_catalog_change_created ON catalog_change_log(created_at DESC);

-- ─── PROJECT ITEMS ─────────────────────────────────────────────

CREATE TABLE project_items (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  catalog_item_id UUID REFERENCES catalog_items(id) ON DELETE SET NULL,
  codigo          VARCHAR(50) NOT NULL,
  descripcion     VARCHAR(300) NOT NULL,
  unidad          VARCHAR(30) NOT NULL DEFAULT 'UND',
  tipo            item_tipo NOT NULL DEFAULT 'ACTIVO',
  unit_price        NUMERIC(12,2) NOT NULL DEFAULT 0,
  -- Precio de lista / catálogo al incorporar la línea (trazabilidad). unit_price = precio asumido en cotización.
  official_unit_price NUMERIC(12,2),
  qty             NUMERIC(10,3) NOT NULL DEFAULT 1,
  subtotal        NUMERIC(14,2) GENERATED ALWAYS AS (unit_price * qty) STORED,
  is_custom       BOOLEAN NOT NULL DEFAULT false,
  category_id     UUID REFERENCES catalog_categories(id) ON DELETE SET NULL,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  apply_adjustment BOOLEAN NOT NULL DEFAULT true,
  bundle_id       UUID,
  is_bundle_header BOOLEAN NOT NULL DEFAULT false,
  is_bundle_component BOOLEAN NOT NULL DEFAULT false,
  component_group_key VARCHAR(160),
  component_group_label VARCHAR(300),
  component_group_sort NUMERIC(12, 4) NOT NULL DEFAULT 0,
  qty_per_main    NUMERIC(10,3),
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Comercial puede cambiar unit_price; queda PENDING hasta semiadmin/admin.
  price_status    VARCHAR(16) NOT NULL DEFAULT 'APPROVED'
                    CHECK (price_status IN ('APPROVED', 'PENDING')),
  approved_unit_price NUMERIC(12,2)
);

CREATE INDEX idx_project_items_project_id ON project_items(project_id);
CREATE INDEX idx_project_items_price_pending ON project_items(project_id)
  WHERE price_status = 'PENDING';
CREATE INDEX idx_project_items_created_by ON project_items(created_by);
CREATE INDEX idx_project_items_updated_by ON project_items(updated_by);
CREATE INDEX idx_project_items_tipo ON project_items(tipo);
CREATE INDEX idx_project_items_category_id ON project_items(category_id);
CREATE INDEX idx_project_items_bundle ON project_items(bundle_id);

CREATE TABLE project_price_approval_requests (
  id            UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  requested_by  UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  status        VARCHAR(16) NOT NULL DEFAULT 'PENDING',
  requested_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  resolved_at   TIMESTAMPTZ,
  resolved_by   UUID REFERENCES users(id) ON DELETE SET NULL
);
CREATE UNIQUE INDEX idx_price_approval_req_open
  ON project_price_approval_requests (project_id)
  WHERE status = 'PENDING';

-- ─── PROJECT ITEM BUNDLES (KIT / productos finales) ────────────

CREATE TABLE project_item_bundles (
  id              UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id      UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  catalog_item_id UUID REFERENCES catalog_items(id) ON DELETE SET NULL,
  instance_label  VARCHAR(50) NOT NULL DEFAULT '1',
  display_name    VARCHAR(300) NOT NULL,
  unit_price      NUMERIC(12,2) NOT NULL DEFAULT 0,
  discount_pct    NUMERIC(6,2) NOT NULL DEFAULT 0,
  qty             NUMERIC(10,3) NOT NULL DEFAULT 1,
  sort_order      INTEGER NOT NULL DEFAULT 0,
  telemetry_enabled BOOLEAN NOT NULL DEFAULT false,
  bundle_kind     VARCHAR(16) NOT NULL DEFAULT 'KIT'
                    CHECK (bundle_kind IN ('KIT', 'INSTALL', 'TELEMETRY')),
  install_form_id UUID REFERENCES catalog_install_forms(id) ON DELETE SET NULL,
  install_form_code VARCHAR(64),
  install_form_label VARCHAR(300),
  created_by      UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_project_item_bundles_project ON project_item_bundles(project_id);

ALTER TABLE project_items
  ADD CONSTRAINT project_items_bundle_id_fkey
  FOREIGN KEY (bundle_id) REFERENCES project_item_bundles(id) ON DELETE CASCADE;

-- ─── PROJECT PLANS (Technical drawings) ────────────────────────

CREATE TABLE project_plans (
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

CREATE INDEX idx_project_plans_project_id ON project_plans(project_id);
CREATE INDEX idx_project_plans_is_current ON project_plans(is_current);

-- ─── PROJECT SVGS (diseños 3D del presupuesto) ──────────────────

CREATE TABLE project_svgs (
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

CREATE INDEX idx_project_svgs_project_id ON project_svgs(project_id);
CREATE INDEX idx_project_svgs_is_current ON project_svgs(is_current);

-- ─── PROJECT HTML (archivos HTML versionados) ──────────────────

CREATE TABLE project_htmls (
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

CREATE INDEX idx_project_htmls_project_id ON project_htmls(project_id);
CREATE INDEX idx_project_htmls_is_current ON project_htmls(is_current);

-- ─── PROJECT QUOTES (PDF de cotización para el cliente) ────────

CREATE TABLE project_quotes (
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

CREATE INDEX idx_project_quotes_project_id ON project_quotes(project_id);
CREATE INDEX idx_project_quotes_is_current ON project_quotes(is_current);

-- ─── CONTRACT CONDITIONS ───────────────────────────────────────

CREATE TABLE contract_conditions (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code        VARCHAR(80) UNIQUE NOT NULL,
  title       VARCHAR(300) NOT NULL,
  blocks      JSONB NOT NULL DEFAULT '[]'::jsonb,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_contract_conditions_archived ON contract_conditions(archived_at);
CREATE INDEX idx_contract_conditions_sort ON contract_conditions(sort_order, title);

CREATE TABLE project_contract_conditions (
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  condition_id  UUID NOT NULL REFERENCES contract_conditions(id) ON DELETE RESTRICT,
  sort_order    INTEGER NOT NULL DEFAULT 0,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, condition_id)
);

CREATE INDEX idx_project_contract_conditions_project
  ON project_contract_conditions(project_id, sort_order);

-- ─── CONTRACT TERMS ────────────────────────────────────────────

CREATE TABLE contract_term_fields (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  code        VARCHAR(80) UNIQUE NOT NULL,
  label       VARCHAR(200) NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_contract_term_fields_sort ON contract_term_fields(sort_order, label);

CREATE TABLE contract_term_options (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  field_id    UUID NOT NULL REFERENCES contract_term_fields(id) ON DELETE CASCADE,
  code        VARCHAR(80) UNIQUE NOT NULL,
  label       VARCHAR(400) NOT NULL,
  sort_order  INTEGER NOT NULL DEFAULT 0,
  archived_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_contract_term_options_field ON contract_term_options(field_id, sort_order);

CREATE TABLE project_contract_terms (
  project_id    UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  field_id      UUID NOT NULL REFERENCES contract_term_fields(id) ON DELETE RESTRICT,
  option_id     UUID NOT NULL REFERENCES contract_term_options(id) ON DELETE RESTRICT,
  field_label   VARCHAR(200) NOT NULL,
  option_label  VARCHAR(400) NOT NULL,
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  PRIMARY KEY (project_id, field_id)
);

-- ─── PROJECT BUDGET SNAPSHOTS ──────────────────────────────────

CREATE TABLE project_budget_snapshots (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind        snapshot_kind NOT NULL DEFAULT 'INTERNO',
  label       VARCHAR(200),
  payload     JSONB NOT NULL DEFAULT '{}',
  created_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_snapshots_project_id ON project_budget_snapshots(project_id);
CREATE INDEX idx_snapshots_kind ON project_budget_snapshots(kind);

-- ─── PROJECT BUDGET REVISIONS (historial restaurable) ──────────

CREATE TABLE project_budget_revisions (
  id               UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id       UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  seq              INTEGER NOT NULL,
  kind             budget_revision_kind NOT NULL DEFAULT 'AUTO',
  cause            VARCHAR(64),
  restored_from_id UUID REFERENCES project_budget_revisions(id) ON DELETE SET NULL,
  actor_id         UUID REFERENCES users(id) ON DELETE SET NULL,
  payload          JSONB NOT NULL DEFAULT '{}',
  content_hash     VARCHAR(64) NOT NULL,
  item_count       INTEGER NOT NULL DEFAULT 0,
  added_count      INTEGER NOT NULL DEFAULT 0,
  removed_count    INTEGER NOT NULL DEFAULT 0,
  changed_count    INTEGER NOT NULL DEFAULT 0,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (project_id, seq)
);

CREATE INDEX idx_budget_revisions_project_seq ON project_budget_revisions(project_id, seq DESC);
CREATE INDEX idx_budget_revisions_project_created ON project_budget_revisions(project_id, created_at DESC);
CREATE INDEX idx_budget_revisions_hash ON project_budget_revisions(project_id, content_hash);

-- ─── PROJECT AUDIT LOG ─────────────────────────────────────────

CREATE TABLE project_audit_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id  UUID REFERENCES projects(id) ON DELETE SET NULL,
  event_type  audit_event NOT NULL,
  actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  prev_data   JSONB,
  new_data    JSONB,
  ip_address  VARCHAR(45),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_audit_project_id ON project_audit_log(project_id);
CREATE INDEX idx_audit_event_type ON project_audit_log(event_type);
CREATE INDEX idx_audit_actor_id ON project_audit_log(actor_id);
CREATE INDEX idx_audit_created_at ON project_audit_log(created_at);

-- ─── EDICIONES DEL MÓDULO FINANCIERO ───────────────────────────

CREATE TABLE project_finance_edits (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  project_id  UUID NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  actor_id    UUID REFERENCES users(id) ON DELETE SET NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_project_finance_edits_project
  ON project_finance_edits (project_id, created_at DESC);

-- ─── USER ACTIVITY (accesos y módulo/proyecto) ─────────────────

CREATE TABLE user_activity_log (
  id          UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  user_id     UUID NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  kind        VARCHAR(40) NOT NULL,
  project_id  UUID REFERENCES projects(id) ON DELETE SET NULL,
  summary     VARCHAR(400),
  path        VARCHAR(200),
  ip_address  VARCHAR(64),
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX idx_user_activity_user_created ON user_activity_log (user_id, created_at DESC);
CREATE INDEX idx_user_activity_created ON user_activity_log (created_at DESC);

-- ─── TRIGGERS: updated_at automático ──────────────────────────

CREATE OR REPLACE FUNCTION update_updated_at()
RETURNS TRIGGER AS $$
BEGIN
  NEW.updated_at = NOW();
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_users_updated_at
  BEFORE UPDATE ON users
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_employees_updated_at
  BEFORE UPDATE ON employees
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_clients_updated_at
  BEFORE UPDATE ON clients
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ─── AJUSTES GLOBALES ──────────────────────────────────────────
CREATE TABLE app_settings (
  key         TEXT PRIMARY KEY,
  value       JSONB NOT NULL,
  updated_by  UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TRIGGER trg_projects_updated_at
  BEFORE UPDATE ON projects
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_catalog_categories_updated_at
  BEFORE UPDATE ON catalog_categories
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_catalog_items_updated_at
  BEFORE UPDATE ON catalog_items
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_project_items_updated_at
  BEFORE UPDATE ON project_items
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE OR REPLACE FUNCTION trg_project_items_approved_price()
RETURNS trigger AS $$
BEGIN
  IF NEW.approved_unit_price IS NULL THEN
    NEW.approved_unit_price := NEW.unit_price;
  END IF;
  IF NEW.price_status IS NULL OR NEW.price_status = '' THEN
    NEW.price_status := 'APPROVED';
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_project_items_approved_price
  BEFORE INSERT ON project_items
  FOR EACH ROW EXECUTE FUNCTION trg_project_items_approved_price();

CREATE TRIGGER trg_odoo_partners_updated_at
  BEFORE UPDATE ON odoo_partners
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_odoo_sync_state_updated_at
  BEFORE UPDATE ON odoo_sync_state
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

CREATE TRIGGER trg_catalog_intl_price_groups_updated_at
  BEFORE UPDATE ON catalog_intl_price_groups
  FOR EACH ROW EXECUTE FUNCTION update_updated_at();

-- ─── TELEMETRY TEMPLATE (plantilla global de zona) ─────────────

CREATE TABLE telemetry_template (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  active BOOLEAN NOT NULL DEFAULT true,
  updated_by UUID REFERENCES users(id) ON DELETE SET NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX uq_telemetry_template_singleton
  ON telemetry_template ((active))
  WHERE active IS TRUE;

CREATE TABLE telemetry_template_lines (
  id UUID PRIMARY KEY DEFAULT uuid_generate_v4(),
  template_id UUID NOT NULL REFERENCES telemetry_template(id) ON DELETE CASCADE,
  catalog_item_id UUID NOT NULL REFERENCES catalog_items(id) ON DELETE RESTRICT,
  line_role VARCHAR(16) NOT NULL DEFAULT 'FIXED'
                    CHECK (line_role IN ('FIXED', 'OPTION')),
  qty_mode VARCHAR(16) NOT NULL DEFAULT 'ONE'
                    CHECK (qty_mode IN ('ONE', 'EQUIV', 'ZONE')),
  option_group_key VARCHAR(64),
  option_group_label VARCHAR(300),
  option_group_sort INT NOT NULL DEFAULT 0,
  is_default BOOLEAN NOT NULL DEFAULT false,
  -- Si false, el grupo puede quedar sin selección en el presupuesto.
  option_group_has_default BOOLEAN NOT NULL DEFAULT true,
  sort_order INT NOT NULL DEFAULT 0,
  active BOOLEAN NOT NULL DEFAULT true,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT telemetry_template_lines_unique UNIQUE (template_id, catalog_item_id)
);

CREATE INDEX idx_telemetry_template_lines_template
  ON telemetry_template_lines(template_id, sort_order);

CREATE INDEX idx_telemetry_template_lines_group
  ON telemetry_template_lines(template_id, option_group_key);
