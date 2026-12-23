# Niveles de permisos de usuarios

El sistema de cotizaciones técnicas de ZGROUP usa un único rol por cuenta. El rol vive en PostgreSQL como el enum `user_role` y viaja en el JWT de acceso (`Authorization: Bearer`). Cada petición autenticada se evalúa con ese rol; no hay permisos sueltos por pantalla salvo los flags financieros del comercial.

Jerarquía, de mayor a menor alcance:

| Rol | Para qué existe |
| --- | --- |
| `SUPERUSER` | Operación del sistema: backup, base de datos, Odoo, auditoría, virtualización y proyectos archivados. |
| `ADMIN` | Gestión del negocio: ve todos los proyectos activos, mantiene el catálogo y los parámetros financieros globales. |
| `SEMIADMIN` | Jefe de un equipo comercial. Ve y edita lo de su equipo y, si pertenece a un grupo, lo de los semiadmin del mismo grupo. |
| `COMERCIAL` | Arma cotizaciones propias y las que le comparten. No cambia el catálogo ni los datos de cabecera del proyecto. |
| `PLANOS` | Manejador de planos. Ve todos los proyectos activos y solo opera planos y SVG: historial, carga y borrado de versiones actuales e históricas. |
| `VIEWER` | Lectura de un proyecto concreto. No ve precios unitarios ni módulos financieros. |

En el código, `isAdmin()` trata a `SUPERUSER` como administrador. `SEMIADMIN` entra al panel de administración, pero no hereda el catálogo ni las finanzas completas del `ADMIN`.

## Cómo entra alguien al sistema

Cualquier rol activo inicia sesión con email y contraseña. El access token dura unos 15 minutos. El refresh token va en cookie `httpOnly` (unos 7 días). Tras varios fallos, la cuenta se bloquea por email, no por IP. Si la contraseña es la temporal, el primer ingreso obliga a cambiarla en **Mi perfil**. Nadie puede desactivar su propia cuenta.

## Qué ve cada rol en el menú

| Pantalla | SUPERUSER | ADMIN | SEMIADMIN | COMERCIAL | PLANOS | VIEWER |
| --- | --- | --- | --- | --- | --- | --- |
| Dashboard | Sí | Sí | Sí | Sí | No | Sí |
| Proyectos | Sí | Sí | Sí | Sí | Sí | Sí |
| Mi perfil y guía | Sí | Sí | Sí | Sí | Sí | Sí |
| Catálogo | Sí | Sí | Sí | Sí | No | No |
| Clientes | Sí | Sí | Sí | Sí | No | Sí (consulta) |
| Usuarios | Sí | Sí | Sí | Sí (solo los que creó) | No | No |
| Empleados y medidas | Sí | Sí | Sí | No | No | No |
| Finanzas predeterminadas | Sí | Sí | No | No | No | No |
| Telemetría (plantilla de zona) | Sí | Sí | No | No | No | No |
| Mi equipo comercial | No | No | Sí | No | No | No |
| Sistema, backup, datos BD, grupos, virtualizar | Sí | No | No | No | No | No |

La ruta bloquea el acceso aunque alguien escriba la URL. El menú solo refleja esa misma regla.

## Alcance de proyectos

Un proyecto se ve o se edita según el rol y la relación con quien lo creó.

| Relación | Quién |
| --- | --- |
| Todos los proyectos activos | `SUPERUSER`, `ADMIN` y `PLANOS` |
| Los que creó, los de sus comerciales y los compartidos con él | `SEMIADMIN` |
| Los de otros semiadmin del mismo grupo, y los de los comerciales de esos pares | `SEMIADMIN` miembro del grupo |
| Los que creó y los compartidos con él | `COMERCIAL` |
| Solo el proyecto cuyo `assigned_viewer` es él | `VIEWER` |

Los archivados (`deleted_at`) desaparecen del listado. Solo el `SUPERUSER` puede pedirlos con `includeDeleted` y solo él puede restaurarlos.

### Qué puede hacer sobre un proyecto que ya ve

| Acción | SUPERUSER | ADMIN | SEMIADMIN | COMERCIAL | PLANOS | VIEWER |
| --- | --- | --- | --- | --- | --- | --- |
| Crear proyecto | Sí | Sí | Sí | Sí | No | No |
| Editar líneas del presupuesto | Sí | Sí (cualquier proyecto activo) | Sí, en propios, equipo, grupo o compartidos | Sí, en propios o compartidos | No | No |
| Subir planos y SVG | Sí | Sí (cualquier proyecto activo) | Sí, en propios, equipo, grupo o compartidos | Sí, en propios o compartidos | Sí, en cualquier proyecto activo | No |
| Ver planos, SVG, HTML y cotización PDF | Sí, todas las versiones | Sí, todas las versiones | Sí, todas las versiones de los proyectos que ve | Solo la versión actual de los proyectos que ve | Planos y SVG, todas las versiones | Solo la versión actual del proyecto asignado |
| Eliminar versión actual de planos | Sí | Sí, en cualquier proyecto activo | No | No | Sí | No |
| Eliminar versión actual de SVG | Sí | No | No | No | Sí | No |
| Eliminar versión actual de HTML o cotización | Sí | No | No | No | No | No |
| Eliminar versiones anteriores de planos y SVG | Sí | Sí, en proyectos activos | Sí, si puede escribir el proyecto | Sí, si puede escribir el proyecto | Sí | No |
| Eliminar versiones anteriores de HTML o cotización | Sí | Sí, en proyectos activos | Sí, si puede escribir el proyecto | Sí, si puede escribir el proyecto | No | No |
| Subir o eliminar HTML (no actual) | Sí | Sí, en cualquier proyecto activo | No, solo consulta | No, solo consulta | No | No, solo consulta |
| Subir o eliminar cotización PDF (no actual) | Sí | Sí, en cualquier proyecto activo | Sí, si puede escribir el proyecto | Sí, si puede escribir el proyecto | No | No |
| Editar kits | Sí | Sí, si puede leer el proyecto | Igual que ADMIN | Solo si es el dueño | No | No |
| Cambiar nombre, cliente o referencia Odoo | Sí | Sí, en cualquier proyecto activo | Solo equipo propio (un proyecto de otro semiadmin del grupo no) | No | No | No |
| Cambiar estado, moneda y tipo de cambio | Sí | Sí, si puede escribir | Sí, si puede escribir | Sí, si puede escribir | No | No |
| Cambiar mercado nacional / internacional | Sí | Sí | No | No | No | No |
| Clonar | Sí | Sí, si puede leerlo | Sí, si puede leerlo | Sí, si puede escribirlo | No | No |
| Compartir | Sí | Sí, en cualquier proyecto activo | Sí, en propios y en los de su equipo o grupo | No | No | No |
| Archivar (borrado lógico) | Sí | Sí, en cualquier proyecto activo | Sí, si es el dueño | No | No | No |
| Restaurar archivado | Sí | No | No | No | No | No |
| Ver bitácora del proyecto | Sí | No | No | No | No | No |
| PDF Cliente | Sí | Sí | Sí | Sí, si no hay precios pendientes | No | No |
| PDF Gerencia | Sí | Sí | Sí | No | No | No |

Al compartir, el destino solo puede ser un usuario activo `ADMIN`, `SEMIADMIN` o `COMERCIAL`. Un `VIEWER` no recibe un proyecto por esa vía: su acceso es el campo `assigned_viewer`. La regla de negocio reserva esa asignación al comercial dueño o al superusuario. Hoy no hay un endpoint HTTP que escriba ese campo; el valor se conserva al clonar o al restaurar un backup.

Un usuario que solo tiene el proyecto compartido puede editar líneas, pero no los kits. Los kits los edita el dueño o un `ADMIN`, `SEMIADMIN` o `SUPERUSER` que pueda leer el proyecto.

## Catálogo y precios del presupuesto

El catálogo maestro (categorías, precios, importación Excel, activar o desactivar, historial) lo escriben `ADMIN` y `SUPERUSER`.

| Capacidad | SUPERUSER | ADMIN | SEMIADMIN | COMERCIAL | PLANOS | VIEWER |
| --- | --- | --- | --- | --- | --- | --- |
| Consultar ítems liberados | Sí | Sí | Sí | Sí | No | La API responde, sin precios unitarios |
| Ver ítems no liberados | Sí | Sí | No (salvo PF anidado dentro de un kit liberado al configurar/cambiar) | No (igual: solo anidado en kit liberado) | No | No |
| Ver desglose de precios en KIT / conjuntos | Sí | Sí | No (solo total del conjunto) | No (solo total del conjunto) | No | No |
| Ver ítems inactivos | Sí | Sí | No | No | No | No |
| Crear o editar categorías e ítems | Sí | Sí | No | No | No | No |
| Plantilla telemetría (fijos ONE/EQUIV/ZONE + opciones con/sin default) | Sí | Sí | No | No | No | No |
| Marcar «Puede usar telemetría» (no producto final ni TEL; puede tener deps) | Sí | Sí | No | No | No | No |
| Activar/editar telemetría del presupuesto (junto a módulos financieros) | Sí | Sí (cualquier proyecto activo) | Sí, si edita presupuesto | Dueño del proyecto | No | No |
| Pedir alta o cambio de precio | No hace falta | No hace falta | No | Sí | No | No |
| Aprobar esas solicitudes | Sí, todas | Sí, de sus comerciales | Sí, de sus comerciales | No | No | No |
| Regularizar prefijos de código | Sí | No | No | No | No | No |

Si un comercial cambia el precio unitario de una línea, el precio queda `PENDING` y se conserva el precio ya aprobado. `ADMIN` y `SUPERUSER` aprueban cualquier proyecto. El `SEMIADMIN` aprueba solo si el comercial del proyecto está en su equipo (lo creó él o el superusuario se lo asignó). Mientras haya precios pendientes, el comercial no puede generar el PDF.

El `VIEWER` recibe las líneas del presupuesto y del catálogo con precio unitario en blanco. Sigue viendo totales de lista. No abre el panel financiero.

## Módulos financieros

`ADMIN` y `SUPERUSER` editan todos los parámetros del proyecto (M1 a M5) y la pantalla **Finanzas predeterminadas**, que fija los valores iniciales de las cotizaciones nuevas. Esos predeterminados se guardan por mercado: un bloque `NACIONAL` y otro `INTERNACIONAL`.

El `SEMIADMIN` ve el módulo financiero solo si en su ficha tiene habilitado `can_see_finance_summary`. Si lo ve, solo puede guardar estas claves:

- plazo de corto plazo (`cpPlazo`)
- plazos de largo plazo (`lpN`, `lpNContrato`)
- moneda de visualización (`displayCurrency`)
- activar o desactivar corto plazo (`enableCp`) y largo plazo (`enableLp`), solo en sus proyectos y en los de sus comerciales. No en proyectos de otro semiadmin del grupo ni en uno que solo le compartieron.

Si un `ADMIN` fue quien dejó activo o apagado ese módulo, el semiadmin no puede cambiarlo. Si quien lo dejó así fue un `SUPERUSER`, el semiadmin sí puede alterarlo. El resto de tasas, margen M1, ROA, merma, estacionalidad, toggles comerciales y reglas del motor no se persisten si las envía un semiadmin.

Cada guardado del módulo financiero queda en el historial financiero con el usuario que hizo el cambio.

En corto plazo, el `ROA` del proyecto se interpreta como **mínimo base**. Además existe el parámetro `cpPeMaxPct`: si el punto de equilibrio supera `cpPlazo + (cpPlazo × cpPeMaxPct)`, el sistema sube automáticamente el ROA hasta cumplir esa meta. Nunca lo baja por debajo del valor base configurado por `ADMIN` o `SUPERUSER`.

El comercial no ve el detalle interno (ROA, spreads, panel gerencial). Lo que sí puede ver se controla con flags en su ficha, puestos por `ADMIN`, `SEMIADMIN` o `SUPERUSER`:

- `can_see_finance_m1` — venta directa
- `can_see_finance_cp` — corto plazo
- `can_see_finance_lp` — largo plazo
- `can_see_finance_est` — estacionalidad
- `can_see_finance_summary` — atajo legado: autoriza los cuatro

Si ningún flag está marcado, el comercial puede activar los módulos en la cotización. Si hay al menos un flag, solo entran los módulos marcados. En el PDF Cliente, corto plazo, largo plazo y estacionalidad salen además solo si esa cotización los incluye (`commercialShow*`). El PDF Gerencia no se genera para el comercial.

## Clientes, empleados y medidas

Cualquier usuario autenticado, salvo `PLANOS`, puede listar y abrir la ficha de clientes (caché Odoo). Crear, editar, refrescar el picker y consultar SUNAT: `ADMIN`, `SEMIADMIN`, `COMERCIAL` y `SUPERUSER`. La importación Excel de clientes es solo `SUPERUSER`. El historial de cambios de un cliente no lo ve el `VIEWER`. `PLANOS` no entra al CRM.

Empleados y unidades de medida: `ADMIN`, `SEMIADMIN` y `SUPERUSER`. Una ficha de empleado se vincula a un usuario que no sea `VIEWER` (incluye `PLANOS`).

La sincronización Odoo (pull, push y worker expuesto por API) es solo `SUPERUSER`.

## Quién administra a quién

Cada usuario guarda `created_by`. El superusuario, además, asigna comerciales a un admin o semiadmin (`admin_commercial_assignments`) y arma grupos de semiadmin (`admin_groups`).

| Creador | Roles que puede dar de alta |
| --- | --- |
| `SUPERUSER` | `ADMIN`, `SEMIADMIN`, `COMERCIAL`, `PLANOS`, `VIEWER`. La API también acepta otro `SUPERUSER`; el listado de roles del formulario no lo ofrece. |
| `ADMIN` | `ADMIN`, `SEMIADMIN`, `COMERCIAL`, `PLANOS`, `VIEWER` |
| `SEMIADMIN` | `COMERCIAL` |
| `COMERCIAL` | `VIEWER` |
| `PLANOS` | Ninguno |
| `VIEWER` | Ninguno |

El mismo límite aplica al cambiar el rol de otra persona. Nadie cambia su propio rol desde esa pantalla.

Qué listado ve cada uno:

- `SUPERUSER`: todas las cuentas.
- `ADMIN`: él mismo, las cuentas que creó, y todos los `SEMIADMIN`, `COMERCIAL` y `PLANOS`. No ve al `SUPERUSER`.
- `SEMIADMIN`: él mismo, las cuentas que creó y todos los `COMERCIAL`.
- `COMERCIAL`: solo las cuentas que él creó (sus `VIEWER`).

Otras reglas de cuentas:

| Acción | SUPERUSER | ADMIN | SEMIADMIN | COMERCIAL |
| --- | --- | --- | --- | --- |
| Cambiar el correo de otro usuario | Sí, si no está duplicado | Sí | No | No |
| Cambiar el mercado del usuario | Sí | Sí | No. El comercial nuevo hereda el mercado de quien lo crea | No |
| Activar flags financieros del comercial | Sí | Sí | Sí, en comerciales que gestiona | No |
| Reiniciar contraseña | Cualquier cuenta activa, menos la propia | Cuentas que gestiona | Solo cuentas que él creó | Solo cuentas que él creó |
| Desactivar | Cualquiera menos él | Cuentas que gestiona, nunca un `SUPERUSER` | Cuentas que creó o comerciales que tiene asignados | Solo un `VIEWER` que él creó |
| Excel de usuarios | Sí. El archivo admite `ADMIN`, `SEMIADMIN`, `COMERCIAL` y `VIEWER`, no `SUPERUSER` | Sí | Sí. El endpoint no vuelve a filtrar el rol del Excel | No |

## Equipo y grupos de semiadmin

El `SUPERUSER` asigna comerciales a un `ADMIN` o `SEMIADMIN` y define grupos. Un semiadmin abre **Mi equipo comercial** y ve los comerciales que creó más los que el superusuario le asignó.

Si dos semiadmin están en el mismo grupo, cada uno ve y puede editar presupuestos de:

- los proyectos creados por el otro semiadmin
- los proyectos de los comerciales de ese par

Ese acceso de grupo no autoriza a cambiar el nombre, el cliente ni la referencia Odoo de un proyecto ajeno. Eso queda en el dueño o en el jefe directo del comercial.

## Dashboard

| Rol | Números que muestra |
| --- | --- |
| `SUPERUSER` y `ADMIN` | Clientes y proyectos activos de toda la base, más el panel gerencial global (pipeline, estados, cierre, récord por comercial). |
| `SEMIADMIN` | Lo mismo, limitado a los proyectos que puede ver. |
| `COMERCIAL` | Proyectos propios y compartidos, clientes vinculados y suma de lista. |
| `VIEWER` | Solo proyectos donde está asignado como visor. |

Actividad de uso y analítica de superusuario: solo `SUPERUSER`. Cualquier rol autenticado puede registrar su propia actividad; no puede leer la de los demás.

## Virtualización

Solo el `SUPERUSER` puede entrar como otro usuario activo que no sea superusuario. La sesión sigue anclada a su refresh token. El access token lleva al usuario efectivo y, en `imp`, al superusuario real. Así la auditoría distingue quién actuó de quién estaba virtualizado. No se puede virtualizar a otro `SUPERUSER`.

## Reserva exclusiva del superusuario

Además de ver y restaurar archivados y de leer la bitácora:

- exportar e importar el backup JSON del sistema. **Fusionar** hace upsert por ID. **Reemplazar** borra datos operativos, catálogo, telemetría, usuarios y las acciones del SUPERUSER; conserva solo el acceso (email y contraseña) del SUPERUSER conectado y luego carga el archivo.
- explorar y editar filas en el navegador de base de datos
- ver y levantar bloqueos de login
- sincronizar Odoo
- crear grupos de semiadmin
- regularizar prefijos del catálogo
- consultar y restaurar revisiones del presupuesto (historial tipo versiones)

Esas pantallas viven bajo `/superusuario` y las rutas `/api` correspondientes rechazan cualquier otro rol.


## Productos finales — rangos, modo builder y anidación

Observación de producto (implementado):

1. **Rango de precio (modo legacy):** en catálogo el PF muestra `mín – máx`, donde mín es el componente más barato (qty×precio) y máx la suma de todos. En presupuesto se elige una o más dependencias; el total es la suma de lo incluido (mínimo una).
2. **Editor de dependencias:** al armar el PF se muestra P. unit. y subtotal por componente, no solo cantidades.
3. **Modo configuración (checkbox en el ítem PF, default apagado = legacy):**
   - Sección de **equipos fijos** (siempre incluidos).
   - **Grupos de opción** por modo de selección (`option_group_selection`):
     - **Radio / SINGLE** (default): exactamente una opción (`radio · 1 de N`).
     - **Multiopción / MULTI**: cero o más (`multiopción · 0–N de M`); en catálogo los defaults son checkboxes.
   - Rango de precio del PF: en SINGLE, min/max de una opción por grupo; en MULTI, min sin opciones del grupo (0) y max = suma de todas.
4. **PF dentro de PF:** al cotizar, un hijo que sea producto final no queda como línea opaca: hay que **configurarlo** (selector anidado) y se aplanan sus hojas bajo el grupo `nested:<id>`. El precio de cada hoja respeta el mercado del proyecto (NACIONAL / INTERNACIONAL).
5. Migración segura: ítems existentes quedan en `kit_config_mode = LEGACY` sin cambios de comportamiento salvo el rango en listado y la exigencia de ≥1 componente al guardar el conjunto.


## Formas de dependencia de instalación

Modo opcional en ítems **no-kit** (check en catálogo, default apagado = BOM clásico):

1. Con el check activo se definen **formas** (ISO / MARCO / LATERAL…); cada forma es un paquete de consumibles con qty propias. El mismo hijo puede repetirse en distintas formas con distinta qty.
2. Al agregar al presupuesto se elige forma (predeterminada avisada); se crea un **bundle INSTALL** (principal + deps unidos). Borrar la cabecera elimina el conjunto. Cambiar qty del principal **escala** deps (`qty_per_main`). Se puede cambiar la forma al editar.
3. Misma puerta en varias formas = varias instancias en el presupuesto.
4. En kits: si una opción/FIXED tiene formas, aparece un **desplegable de forma** junto a la opción; las deps se anidan bajo `install:<id>`.
5. Import Excel de líneas no inventa formas; el desglose de precios de componentes sigue la regla ADMIN/SUPERUSER.


## Importación masiva y precio internacional

1. **JSON SUPERUSER (v2):** exporta e importa `catalogItemDependencies`, formas de instalación, plantilla de telemetría, prefijos de categoría (`codigo_prefix`, `next_seq`, flags kit/telemetría) y campos dual/kit del ítem. En **Reemplazar** se vacía la plantilla de telemetría antes de borrar `catalog_items` (si no, Postgres bloquea por FK).
2. **Excel catálogo:** hoja *Catálogo* con Prefijo / Precio Intl / Dual / Ajuste %; hoja *Dependencias* (padre→hijo). Al importar se aplican deps por código y se puede actualizar el prefijo de la categoría.
3. **Precio intl por %:** en el ítem, con dual activo, campo ajuste % (−descuento / +incremento) calcula `unit_price_intl`. Queda en `intl_price_adjust_pct`.
4. **Módulo masivo:** Catálogo → *Precio intl masivo* (ADMIN/SUPERUSER) para previsualizar y aplicar un % a muchos ítems no-kit.
