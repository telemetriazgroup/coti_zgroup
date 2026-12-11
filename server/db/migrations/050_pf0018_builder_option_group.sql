-- HISTÓRICO: antes forzaba OPTION en hijos de PF-0012/PF-0018.
-- Eso era incorrecto: esos hijos son FIJOS; la elección es solo en PF-0014
-- (PF-0012 | PF-0018). La corrección está en 052_pf0012_pf0018_fixed_children.sql.
-- Este archivo queda como no-op para no romper el historial de migraciones.

SELECT 1;
