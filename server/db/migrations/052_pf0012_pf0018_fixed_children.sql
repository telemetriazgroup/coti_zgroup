-- PF-0012 / PF-0018: el comercial los elige en PF-0014 (grupo SISTEMA BLAST CHILLER).
-- Sus hijos son FIJOS (capítulo con subcapítulos), no radios internos.
-- Revierte el forzado OPTION de la migración 050 si se reaplicó o se editó mal.

UPDATE catalog_item_dependencies d
SET
  dep_role = 'FIXED',
  option_group_key = NULL,
  option_group_label = NULL,
  option_group_sort = 0,
  is_default = false
FROM catalog_items p, catalog_items ch
WHERE d.parent_item_id = p.id
  AND d.child_item_id = ch.id
  AND p.codigo = 'PF-0012'
  AND ch.codigo IN ('PF-0011', 'TE-0134');

UPDATE catalog_item_dependencies d
SET
  dep_role = 'FIXED',
  option_group_key = NULL,
  option_group_label = NULL,
  option_group_sort = 0,
  is_default = false
FROM catalog_items p, catalog_items ch
WHERE d.parent_item_id = p.id
  AND d.child_item_id = ch.id
  AND p.codigo = 'PF-0018'
  AND ch.codigo IN ('PF-0011', 'FAB-0002');

UPDATE catalog_items
SET kit_config_mode = 'BUILDER', updated_at = NOW()
WHERE codigo IN ('PF-0012', 'PF-0018');
