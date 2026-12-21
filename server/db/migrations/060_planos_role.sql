-- Rol PLANOS: manejador de planos y SVG. Ve la lista de proyectos activos
-- y solo opera planos/SVG (historial, alta y borrado de versiones actuales e históricas).
ALTER TYPE user_role ADD VALUE IF NOT EXISTS 'PLANOS';
