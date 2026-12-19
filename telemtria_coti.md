# Telemetría en la cotización — implicancias

**Fecha:** 2026-12-07  
**Estado:** plantilla por zona (módulo Telemetría). Prefijo: **TEL** (exclusivo).

## Modelo actual

1. Categoría **Telemetría** (`is_telemetry_category`), prefijo **TEL**.
2. Check de catálogo **«Puede usar telemetría»** (`telemetry_eligible`): ítems que **no** son kit/PF y **no** son TEL. Pueden tener dependencias o formas de instalación. Sirve para **contar** equipos en la zona (incluye la cabecera INSTALL del equipo).
3. Módulo **Telemetría** (`/telemetry`, ADMIN/SUPERUSER): CRUD implícito vía catálogo TEL + **plantilla global** (`telemetry_template` / `telemetry_template_lines`):
   - FIXED + `qty_mode=ONE` → 1 unidad
   - FIXED + `qty_mode=EQUIV` → cantidad = N (equivalente de zona)
   - OPTION + grupos con exactamente un `is_default`
4. En el kit/zona, check **«Tiene telemetría»** abre el configurador de la plantilla (no selector libre).
5. El bloque se guarda como líneas `component_group_key = telemetry` **dentro del mismo conjunto** (sin segunda cabecera).
6. Con bloque presente el check queda bloqueado; hay que **Eliminar telemetría** para quitarlo. **Editar telemetría** reabre el configurador.

## Cantidad equivalente N

`N = suma(qty)` de todas las líneas de la zona (plantilla, fijos, opciones, **hojas nested:***) con `included !== false`, `isNestedKit !== true`, grupo ≠ telemetry, y cuyo `catalog_item_id` tiene `telemetry_eligible`.

Ejemplo: Starcool×3 suelto + PF con 2 Starcool + otro elegible×1 → N = 6. Todo en la misma zona; no se trata por separado.

Al **guardar** el conjunto, el servidor recalcula N y normaliza las líneas EQUIV (anti-fraude cliente).

## Qué no entra en la plantilla

Ítems TEL del catálogo que no están en `telemetry_template_lines` no aparecen al activar telemetría en zona. Siguen existiendo para inventario/catálogo.

## Legacy

Conjuntos con telemetría armada a mano (ítems fuera de plantilla): al guardar, la API responde `TELEMETRY_LEGACY_LINES` y pide eliminar el bloque y reconfigurar con la plantilla.

## Precio y documentos

Sin cambio: líneas TEL suman al bruto del kit, descuento del conjunto, activos/consumibles por `tipo`. PDF y finanzas iguales. Semiadmin/comercial no ven desglose de P. unit. de componentes (regla de kit).

## Roles

| Acción | Quién |
| --- | --- |
| Plantilla + ítems TEL (escritura catálogo) | ADMIN, SUPERUSER |
| Activar / editar / eliminar telemetría en zona | Quien ya puede editar kits |
| Ver check / bloque | Comercial/semiadmin en kits editables |

## Archivos clave

- `server/lib/telemetry.js`, `telemetryTemplate.js`, `telemetryAccess.js`
- `server/routes/telemetry.js`, migración `044_telemetry_template.sql`
- `client/src/pages/TelemetryPage.jsx`, `KitInstanceModal.jsx`
