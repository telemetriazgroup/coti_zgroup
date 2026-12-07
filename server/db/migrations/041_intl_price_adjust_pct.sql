-- Porcentaje de ajuste internacional relativo al precio nacional (descuento negativo / incremento positivo)

ALTER TABLE catalog_items
  ADD COLUMN IF NOT EXISTS intl_price_adjust_pct NUMERIC(8,2);

COMMENT ON COLUMN catalog_items.intl_price_adjust_pct IS
  'Ajuste % sobre unit_price para calcular unit_price_intl. Negativo=descuento, positivo=incremento. NULL=precio intl manual.';
