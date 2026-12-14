-- Una sola versión actual por proyecto en planos, SVG, HTML y cotización.
-- Las cargas anteriores quedan como historial, aunque el nombre del archivo sea distinto.

WITH ordered AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY uploaded_at ASC, id ASC) AS rn,
         COUNT(*) OVER (PARTITION BY project_id) AS total
  FROM project_plans
)
UPDATE project_plans p
SET version = ordered.rn,
    is_current = (ordered.rn = ordered.total)
FROM ordered
WHERE p.id = ordered.id;

WITH ordered AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY uploaded_at ASC, id ASC) AS rn,
         COUNT(*) OVER (PARTITION BY project_id) AS total
  FROM project_svgs
)
UPDATE project_svgs p
SET version = ordered.rn,
    is_current = (ordered.rn = ordered.total)
FROM ordered
WHERE p.id = ordered.id;

WITH ordered AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY uploaded_at ASC, id ASC) AS rn,
         COUNT(*) OVER (PARTITION BY project_id) AS total
  FROM project_htmls
)
UPDATE project_htmls p
SET version = ordered.rn,
    is_current = (ordered.rn = ordered.total)
FROM ordered
WHERE p.id = ordered.id;

WITH ordered AS (
  SELECT id,
         ROW_NUMBER() OVER (PARTITION BY project_id ORDER BY uploaded_at ASC, id ASC) AS rn,
         COUNT(*) OVER (PARTITION BY project_id) AS total
  FROM project_quotes
)
UPDATE project_quotes p
SET version = ordered.rn,
    is_current = (ordered.rn = ordered.total)
FROM ordered
WHERE p.id = ordered.id;
