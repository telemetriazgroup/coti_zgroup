/**
 * Catálogo DEMO de referencia: PC personalizada tipo Alienware.
 *
 * Sirve para que admin / semiadmin / comercial / viewer prueben:
 *  - Categorías de componentes (activos y consumibles)
 *  - Precios internacionales distintos (has_dual_price + %)
 *  - Productos finales BUILDER (fijos + grupos de opción)
 *  - Producto final anidado (módulo GPU) dentro de otro PF
 *  - Producto final LEGACY (componentes opcionales libres)
 *  - Grupo de ajuste intl masivo
 *
 * Idempotente por código (DCPU-/DRAM-/…/DPF-).
 *
 * Uso:
 *   node server/db/seed-demo-alienware.js
 *   (también se invoca desde seed.js al arrancar Docker)
 */

'use strict';

require('dotenv').config();

const { pool, initSchema } = require('../config/db');

const DEMO_TAG = 'DEMO PC';

/** Categorías demo (prefijos exclusivos para no chocar con el catálogo ZGROUP). */
const CATEGORIES = [
  {
    nombre: `${DEMO_TAG} · Procesadores`,
    prefix: 'DCPU',
    sort: 910,
    kit: false,
  },
  { nombre: `${DEMO_TAG} · Memorias`, prefix: 'DRAM', sort: 911, kit: false },
  { nombre: `${DEMO_TAG} · Almacenamiento`, prefix: 'DSSD', sort: 912, kit: false },
  { nombre: `${DEMO_TAG} · Gráficas`, prefix: 'DGPU', sort: 913, kit: false },
  { nombre: `${DEMO_TAG} · Placas madre`, prefix: 'DMBD', sort: 914, kit: false },
  { nombre: `${DEMO_TAG} · Fuentes`, prefix: 'DPSU', sort: 915, kit: false },
  { nombre: `${DEMO_TAG} · Gabinetes`, prefix: 'DCASE', sort: 916, kit: false },
  { nombre: `${DEMO_TAG} · Periféricos`, prefix: 'DPER', sort: 917, kit: false },
  { nombre: `${DEMO_TAG} · Software`, prefix: 'DSW', sort: 918, kit: false },
  { nombre: `${DEMO_TAG} · Consumibles`, prefix: 'DCON', sort: 919, kit: false },
  {
    nombre: `${DEMO_TAG} · Productos finales`,
    prefix: 'DPF',
    sort: 920,
    kit: true,
  },
];

/**
 * Ítems demo.
 * intlPct: si se define → has_dual_price + intl_price_adjust_pct + unit_price_intl calculado.
 * intlAbs: precio intl absoluto (sin %).
 */
const ITEMS = [
  // ── Procesadores (activos, varios con intl) ──
  {
    codigo: 'DCPU-0001',
    cat: 'DCPU',
    desc: 'DEMO · Intel Core i7-14700KF',
    tipo: 'ACTIVO',
    price: 389.0,
    intlPct: -8,
    sort: 1,
  },
  {
    codigo: 'DCPU-0002',
    cat: 'DCPU',
    desc: 'DEMO · Intel Core i9-14900KF',
    tipo: 'ACTIVO',
    price: 549.0,
    intlPct: -10,
    sort: 2,
  },
  {
    codigo: 'DCPU-0003',
    cat: 'DCPU',
    desc: 'DEMO · AMD Ryzen 9 7950X',
    tipo: 'ACTIVO',
    price: 529.0,
    intlPct: -12,
    sort: 3,
  },
  {
    codigo: 'DCPU-0004',
    cat: 'DCPU',
    desc: 'DEMO · Intel Core i5-14400F (oficina)',
    tipo: 'ACTIVO',
    price: 199.0,
    intlPct: -5,
    sort: 4,
  },

  // ── Memorias ──
  {
    codigo: 'DRAM-0001',
    cat: 'DRAM',
    desc: 'DEMO · DDR5 32GB (2x16) 5600 Alienware kit',
    tipo: 'ACTIVO',
    price: 129.0,
    intlPct: -15,
    sort: 1,
  },
  {
    codigo: 'DRAM-0002',
    cat: 'DRAM',
    desc: 'DEMO · DDR5 64GB (2x32) 6000 RGB',
    tipo: 'ACTIVO',
    price: 249.0,
    intlPct: -15,
    sort: 2,
  },
  {
    codigo: 'DRAM-0003',
    cat: 'DRAM',
    desc: 'DEMO · DDR5 128GB (4x32) Extreme',
    tipo: 'ACTIVO',
    price: 489.0,
    intlPct: -18,
    sort: 3,
  },
  {
    codigo: 'DRAM-0004',
    cat: 'DRAM',
    desc: 'DEMO · DDR5 16GB (2x8) oficina',
    tipo: 'ACTIVO',
    price: 59.0,
    intlAbs: 52.0,
    sort: 4,
  },

  // ── Almacenamiento ──
  {
    codigo: 'DSSD-0001',
    cat: 'DSSD',
    desc: 'DEMO · NVMe 1TB Gen4',
    tipo: 'ACTIVO',
    price: 89.0,
    intlPct: -10,
    sort: 1,
  },
  {
    codigo: 'DSSD-0002',
    cat: 'DSSD',
    desc: 'DEMO · NVMe 2TB Gen4',
    tipo: 'ACTIVO',
    price: 159.0,
    intlPct: -12,
    sort: 2,
  },
  {
    codigo: 'DSSD-0003',
    cat: 'DSSD',
    desc: 'DEMO · NVMe 4TB Gen5',
    tipo: 'ACTIVO',
    price: 349.0,
    intlPct: -14,
    sort: 3,
  },
  {
    codigo: 'DSSD-0004',
    cat: 'DSSD',
    desc: 'DEMO · SSD SATA 512GB (oficina)',
    tipo: 'ACTIVO',
    price: 45.0,
    intlPct: -6,
    sort: 4,
  },

  // ── Gráficas ──
  {
    codigo: 'DGPU-0001',
    cat: 'DGPU',
    desc: 'DEMO · NVIDIA RTX 4070 12GB',
    tipo: 'ACTIVO',
    price: 599.0,
    intlPct: -9,
    sort: 1,
  },
  {
    codigo: 'DGPU-0002',
    cat: 'DGPU',
    desc: 'DEMO · NVIDIA RTX 4080 SUPER 16GB',
    tipo: 'ACTIVO',
    price: 999.0,
    intlPct: -11,
    sort: 2,
  },
  {
    codigo: 'DGPU-0003',
    cat: 'DGPU',
    desc: 'DEMO · NVIDIA RTX 4090 24GB',
    tipo: 'ACTIVO',
    price: 1799.0,
    intlPct: -13,
    sort: 3,
  },
  {
    codigo: 'DGPU-0004',
    cat: 'DGPU',
    desc: 'DEMO · Intel Arc A750 (oficina/gráficos)',
    tipo: 'ACTIVO',
    price: 229.0,
    intlAbs: 199.0,
    sort: 4,
  },

  // ── Placas / fuentes / gabinetes (fijos típicos) ──
  {
    codigo: 'DMBD-0001',
    cat: 'DMBD',
    desc: 'DEMO · Placa Alienware Z790 Aurora',
    tipo: 'ACTIVO',
    price: 320.0,
    intlPct: -7,
    sort: 1,
  },
  {
    codigo: 'DMBD-0002',
    cat: 'DMBD',
    desc: 'DEMO · Placa B760 oficina',
    tipo: 'ACTIVO',
    price: 149.0,
    intlPct: -5,
    sort: 2,
  },
  {
    codigo: 'DPSU-0001',
    cat: 'DPSU',
    desc: 'DEMO · Fuente 1000W 80+ Gold modular',
    tipo: 'ACTIVO',
    price: 189.0,
    intlPct: -8,
    sort: 1,
  },
  {
    codigo: 'DPSU-0002',
    cat: 'DPSU',
    desc: 'DEMO · Fuente 650W 80+ Bronze',
    tipo: 'ACTIVO',
    price: 79.0,
    intlPct: -5,
    sort: 2,
  },
  {
    codigo: 'DCASE-0001',
    cat: 'DCASE',
    desc: 'DEMO · Gabinete Alienware Aurora R16',
    tipo: 'ACTIVO',
    price: 249.0,
    intlPct: -10,
    sort: 1,
  },
  {
    codigo: 'DCASE-0002',
    cat: 'DCASE',
    desc: 'DEMO · Gabinete torre oficina mini',
    tipo: 'ACTIVO',
    price: 69.0,
    intlAbs: 62.0,
    sort: 2,
  },

  // ── Periféricos (mix activo) ──
  {
    codigo: 'DPER-0001',
    cat: 'DPER',
    desc: 'DEMO · Teclado mecánico AW510K',
    tipo: 'ACTIVO',
    price: 119.0,
    intlPct: -15,
    sort: 1,
  },
  {
    codigo: 'DPER-0002',
    cat: 'DPER',
    desc: 'DEMO · Mouse AW720M',
    tipo: 'ACTIVO',
    price: 89.0,
    intlPct: -15,
    sort: 2,
  },
  {
    codigo: 'DPER-0003',
    cat: 'DPER',
    desc: 'DEMO · Monitor 27" QHD 165Hz',
    tipo: 'ACTIVO',
    price: 349.0,
    intlPct: -12,
    sort: 3,
  },
  {
    codigo: 'DPER-0004',
    cat: 'DPER',
    desc: 'DEMO · Headset AW920H',
    tipo: 'ACTIVO',
    price: 159.0,
    intlPct: -10,
    sort: 4,
  },

  // ── Software (consumibles / licencias) ──
  {
    codigo: 'DSW-0001',
    cat: 'DSW',
    desc: 'DEMO · Windows 11 Home OEM',
    tipo: 'CONSUMIBLE',
    price: 99.0,
    intlPct: -20,
    sort: 1,
  },
  {
    codigo: 'DSW-0002',
    cat: 'DSW',
    desc: 'DEMO · Windows 11 Pro OEM',
    tipo: 'CONSUMIBLE',
    price: 139.0,
    intlPct: -18,
    sort: 2,
  },
  {
    codigo: 'DSW-0003',
    cat: 'DSW',
    desc: 'DEMO · Microsoft 365 Apps (1 año)',
    tipo: 'CONSUMIBLE',
    price: 99.0,
    intlPct: -25,
    sort: 3,
  },
  {
    codigo: 'DSW-0004',
    cat: 'DSW',
    desc: 'DEMO · Adobe Creative Cloud (1 mes promo)',
    tipo: 'CONSUMIBLE',
    price: 54.99,
    intlAbs: 49.99,
    sort: 4,
  },

  // ── Consumibles físicos ──
  {
    codigo: 'DCON-0001',
    cat: 'DCON',
    desc: 'DEMO · Pasta térmica Cryonaut (jeringa)',
    tipo: 'CONSUMIBLE',
    price: 12.5,
    intlPct: -5,
    sort: 1,
  },
  {
    codigo: 'DCON-0002',
    cat: 'DCON',
    desc: 'DEMO · Kit cable management (bridas + velcro)',
    tipo: 'CONSUMIBLE',
    price: 8.0,
    intlAbs: 7.5,
    sort: 2,
  },
  {
    codigo: 'DCON-0003',
    cat: 'DCON',
    desc: 'DEMO · Alcohol isopropílico 99% 250ml',
    tipo: 'CONSUMIBLE',
    price: 6.5,
    intlPct: 0,
    sort: 3,
  },
  {
    codigo: 'DCON-0004',
    cat: 'DCON',
    desc: 'DEMO · Almohadillas térmicas GPU (set)',
    tipo: 'CONSUMIBLE',
    price: 14.0,
    intlPct: -8,
    sort: 4,
  },

  // ── Productos finales (kits) ──
  {
    codigo: 'DPF-0001',
    cat: 'DPF',
    desc: 'DEMO · Módulo GPU Alienware (anidable)',
    tipo: 'ACTIVO',
    price: 0,
    kitMode: 'BUILDER',
    sort: 1,
  },
  {
    codigo: 'DPF-0002',
    cat: 'DPF',
    desc: 'DEMO · Alienware Aurora R16 (configurador)',
    tipo: 'ACTIVO',
    price: 0,
    kitMode: 'BUILDER',
    sort: 2,
  },
  {
    codigo: 'DPF-0003',
    cat: 'DPF',
    desc: 'DEMO · PC Oficina Essential (opcionales libres)',
    tipo: 'ACTIVO',
    price: 0,
    kitMode: 'LEGACY',
    sort: 3,
  },
  {
    codigo: 'DPF-0004',
    cat: 'DPF',
    desc: 'DEMO · Bundle Export Gaming (precios intl)',
    tipo: 'ACTIVO',
    price: 0,
    kitMode: 'BUILDER',
    sort: 4,
  },
];

/**
 * Dependencias BOM.
 * role FIXED | OPTION; groupKey/groupLabel/groupSort/isDefault para OPTION en BUILDER.
 */
const DEPS = {
  // Módulo GPU anidable
  'DPF-0001': [
    { child: 'DCON-0004', qty: 1, role: 'FIXED', sort: 0 },
    {
      child: 'DGPU-0001',
      qty: 1,
      role: 'OPTION',
      groupKey: 'gpu',
      groupLabel: 'Tarjeta gráfica',
      groupSort: 0,
      isDefault: true,
      sort: 10,
    },
    {
      child: 'DGPU-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'gpu',
      groupLabel: 'Tarjeta gráfica',
      groupSort: 0,
      isDefault: false,
      sort: 11,
    },
    {
      child: 'DGPU-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'gpu',
      groupLabel: 'Tarjeta gráfica',
      groupSort: 0,
      isDefault: false,
      sort: 12,
    },
    {
      child: 'DCON-0001',
      qty: 1,
      role: 'OPTION',
      groupKey: 'thermal',
      groupLabel: 'Pasta térmica',
      groupSort: 1,
      isDefault: true,
      sort: 20,
    },
    {
      child: 'DCON-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'thermal',
      groupLabel: 'Pasta térmica',
      groupSort: 1,
      isDefault: false,
      sort: 21,
    },
  ],

  // Aurora R16 — fijos + opciones + PF anidado
  'DPF-0002': [
    { child: 'DCASE-0001', qty: 1, role: 'FIXED', sort: 0 },
    { child: 'DMBD-0001', qty: 1, role: 'FIXED', sort: 1 },
    { child: 'DPSU-0001', qty: 1, role: 'FIXED', sort: 2 },
    { child: 'DCON-0001', qty: 1, role: 'FIXED', sort: 3 },
    { child: 'DCON-0002', qty: 1, role: 'FIXED', sort: 4 },
    {
      child: 'DCPU-0001',
      qty: 1,
      role: 'OPTION',
      groupKey: 'cpu',
      groupLabel: 'Procesador',
      groupSort: 0,
      isDefault: true,
      sort: 10,
    },
    {
      child: 'DCPU-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'cpu',
      groupLabel: 'Procesador',
      groupSort: 0,
      isDefault: false,
      sort: 11,
    },
    {
      child: 'DCPU-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'cpu',
      groupLabel: 'Procesador',
      groupSort: 0,
      isDefault: false,
      sort: 12,
    },
    {
      child: 'DRAM-0001',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ram',
      groupLabel: 'Memoria RAM',
      groupSort: 1,
      isDefault: true,
      sort: 20,
    },
    {
      child: 'DRAM-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ram',
      groupLabel: 'Memoria RAM',
      groupSort: 1,
      isDefault: false,
      sort: 21,
    },
    {
      child: 'DRAM-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ram',
      groupLabel: 'Memoria RAM',
      groupSort: 1,
      isDefault: false,
      sort: 22,
    },
    {
      child: 'DSSD-0001',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ssd',
      groupLabel: 'Almacenamiento',
      groupSort: 2,
      isDefault: true,
      sort: 30,
    },
    {
      child: 'DSSD-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ssd',
      groupLabel: 'Almacenamiento',
      groupSort: 2,
      isDefault: false,
      sort: 31,
    },
    {
      child: 'DSSD-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ssd',
      groupLabel: 'Almacenamiento',
      groupSort: 2,
      isDefault: false,
      sort: 32,
    },
    // PF anidado obligatorio
    { child: 'DPF-0001', qty: 1, role: 'FIXED', sort: 40 },
    {
      child: 'DSW-0001',
      qty: 1,
      role: 'OPTION',
      groupKey: 'os',
      groupLabel: 'Sistema operativo',
      groupSort: 3,
      isDefault: true,
      sort: 50,
    },
    {
      child: 'DSW-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'os',
      groupLabel: 'Sistema operativo',
      groupSort: 3,
      isDefault: false,
      sort: 51,
    },
    {
      child: 'DPER-0001',
      qty: 1,
      role: 'OPTION',
      groupKey: 'peri',
      groupLabel: 'Periférico incluido',
      groupSort: 4,
      isDefault: true,
      sort: 60,
    },
    {
      child: 'DPER-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'peri',
      groupLabel: 'Periférico incluido',
      groupSort: 4,
      isDefault: false,
      sort: 61,
    },
    {
      child: 'DPER-0004',
      qty: 1,
      role: 'OPTION',
      groupKey: 'peri',
      groupLabel: 'Periférico incluido',
      groupSort: 4,
      isDefault: false,
      sort: 62,
    },
  ],

  // Oficina LEGACY — todo opcional, comercial elige uno o varios
  'DPF-0003': [
    { child: 'DCASE-0002', qty: 1, role: 'OPTION', sort: 0 },
    { child: 'DMBD-0002', qty: 1, role: 'OPTION', sort: 1 },
    { child: 'DPSU-0002', qty: 1, role: 'OPTION', sort: 2 },
    { child: 'DCPU-0004', qty: 1, role: 'OPTION', sort: 3 },
    { child: 'DRAM-0004', qty: 1, role: 'OPTION', sort: 4 },
    { child: 'DSSD-0004', qty: 1, role: 'OPTION', sort: 5 },
    { child: 'DGPU-0004', qty: 1, role: 'OPTION', sort: 6 },
    { child: 'DSW-0001', qty: 1, role: 'OPTION', sort: 7 },
    { child: 'DSW-0003', qty: 1, role: 'OPTION', sort: 8 },
    { child: 'DCON-0002', qty: 1, role: 'OPTION', sort: 9 },
  ],

  // Bundle export — foco precios intl + opciones premium
  'DPF-0004': [
    { child: 'DCASE-0001', qty: 1, role: 'FIXED', sort: 0 },
    { child: 'DMBD-0001', qty: 1, role: 'FIXED', sort: 1 },
    { child: 'DPSU-0001', qty: 1, role: 'FIXED', sort: 2 },
    {
      child: 'DCPU-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'cpu',
      groupLabel: 'Procesador export',
      groupSort: 0,
      isDefault: true,
      sort: 10,
    },
    {
      child: 'DCPU-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'cpu',
      groupLabel: 'Procesador export',
      groupSort: 0,
      isDefault: false,
      sort: 11,
    },
    {
      child: 'DRAM-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ram',
      groupLabel: 'RAM export',
      groupSort: 1,
      isDefault: true,
      sort: 20,
    },
    {
      child: 'DRAM-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'ram',
      groupLabel: 'RAM export',
      groupSort: 1,
      isDefault: false,
      sort: 21,
    },
    {
      child: 'DGPU-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'gpu',
      groupLabel: 'GPU export',
      groupSort: 2,
      isDefault: true,
      sort: 30,
    },
    {
      child: 'DGPU-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'gpu',
      groupLabel: 'GPU export',
      groupSort: 2,
      isDefault: false,
      sort: 31,
    },
    {
      child: 'DPER-0003',
      qty: 1,
      role: 'OPTION',
      groupKey: 'mon',
      groupLabel: 'Monitor',
      groupSort: 3,
      isDefault: true,
      sort: 40,
    },
    {
      child: 'DPER-0004',
      qty: 1,
      role: 'OPTION',
      groupKey: 'mon',
      groupLabel: 'Monitor',
      groupSort: 3,
      isDefault: false,
      sort: 41,
    },
    {
      child: 'DSW-0002',
      qty: 1,
      role: 'OPTION',
      groupKey: 'os',
      groupLabel: 'OS export',
      groupSort: 4,
      isDefault: true,
      sort: 50,
    },
    {
      child: 'DSW-0004',
      qty: 1,
      role: 'OPTION',
      groupKey: 'os',
      groupLabel: 'OS export',
      groupSort: 4,
      isDefault: false,
      sort: 51,
    },
  ],
};

const INTL_GROUP = {
  nombre: 'DEMO · Export PC Latam −12%',
  adjustPct: -12,
  notes:
    'Grupo de referencia para ajuste masivo de precios internacionales (catálogo DEMO PC).',
  itemCodigos: [
    'DCPU-0001',
    'DCPU-0002',
    'DRAM-0001',
    'DRAM-0002',
    'DSSD-0001',
    'DSSD-0002',
    'DGPU-0001',
    'DGPU-0002',
    'DPER-0001',
    'DPER-0002',
    'DPER-0003',
    'DSW-0001',
    'DSW-0002',
  ],
};

function round2(n) {
  return Math.round(Number(n) * 100) / 100;
}

function resolveIntl(item) {
  const nat = Number(item.price) || 0;
  if (item.intlPct != null && Number.isFinite(Number(item.intlPct))) {
    const pct = Number(item.intlPct);
    return {
      hasDual: true,
      pct,
      intl: round2(nat * (1 + pct / 100)),
    };
  }
  if (item.intlAbs != null && Number.isFinite(Number(item.intlAbs))) {
    return { hasDual: true, pct: null, intl: round2(item.intlAbs) };
  }
  return { hasDual: false, pct: null, intl: null };
}

async function upsertCategory(client, def) {
  const { rows: existing } = await client.query(
    `SELECT id FROM catalog_categories WHERE nombre = $1`,
    [def.nombre]
  );
  if (existing.length) {
    await client.query(
      `UPDATE catalog_categories
       SET codigo_prefix = $2, sort_order = $3, active = true,
           is_kit_category = $4, is_telemetry_category = false,
           default_apply_adjustment = true, updated_at = NOW()
       WHERE id = $1`,
      [existing[0].id, def.prefix, def.sort, def.kit === true]
    );
    return existing[0].id;
  }
  const { rows } = await client.query(
    `INSERT INTO catalog_categories
      (nombre, codigo_prefix, sort_order, active, default_apply_adjustment,
       is_kit_category, is_telemetry_category, next_seq)
     VALUES ($1, $2, $3, true, true, $4, false, 1)
     RETURNING id`,
    [def.nombre, def.prefix, def.sort, def.kit === true]
  );
  return rows[0].id;
}

async function upsertItem(client, item, categoryId, createdBy) {
  const intl = resolveIntl(item);
  const kitMode = item.kitMode === 'BUILDER' ? 'BUILDER' : 'LEGACY';
  const { rows: existing } = await client.query(
    `SELECT id FROM catalog_items WHERE codigo = $1 AND category_id = $2`,
    [item.codigo, categoryId]
  );
  if (existing.length) {
    await client.query(
      `UPDATE catalog_items SET
         descripcion = $2, unidad = 'UND', tipo = $3::item_tipo,
         unit_price = $4, unit_price_intl = $5, has_dual_price = $6,
         intl_price_adjust_pct = $7, kit_config_mode = $8,
         active = true, released = true, sort_order = $9, updated_at = NOW()
       WHERE id = $1`,
      [
        existing[0].id,
        item.desc,
        item.tipo,
        round2(item.price),
        intl.intl,
        intl.hasDual,
        intl.pct,
        kitMode,
        item.sort || 0,
      ]
    );
    return existing[0].id;
  }
  const { rows } = await client.query(
    `INSERT INTO catalog_items
      (category_id, codigo, descripcion, unidad, tipo, unit_price,
       unit_price_intl, has_dual_price, intl_price_adjust_pct, kit_config_mode,
       active, released, sort_order, created_by)
     VALUES ($1, $2, $3, 'UND', $4::item_tipo, $5, $6, $7, $8, $9, true, true, $10, $11)
     RETURNING id`,
    [
      categoryId,
      item.codigo,
      item.desc,
      item.tipo,
      round2(item.price),
      intl.intl,
      intl.hasDual,
      intl.pct,
      kitMode,
      item.sort || 0,
      createdBy || null,
    ]
  );
  return rows[0].id;
}

async function syncPrefixSeq(client, categoryId, prefix) {
  const { rows } = await client.query(
    `SELECT COALESCE(MAX(
        CASE WHEN codigo ~ ('^' || $2 || '-[0-9]+$')
          THEN NULLIF(regexp_replace(codigo, '^' || $2 || '-', ''), '')::int
          ELSE NULL END
      ), 0) + 1 AS next
     FROM catalog_items WHERE category_id = $1`,
    [categoryId, prefix]
  );
  await client.query(`UPDATE catalog_categories SET next_seq = $2, updated_at = NOW() WHERE id = $1`, [
    categoryId,
    rows[0].next || 1,
  ]);
}

async function replaceDeps(client, parentId, depDefs, idByCodigo) {
  await client.query(`DELETE FROM catalog_item_dependencies WHERE parent_item_id = $1`, [parentId]);
  let i = 0;
  for (const d of depDefs) {
    const childId = idByCodigo.get(d.child);
    if (!childId) {
      console.warn(`  ⚠️  Dep omitida: hijo ${d.child} no encontrado`);
      continue;
    }
    await client.query(
      `INSERT INTO catalog_item_dependencies
        (parent_item_id, child_item_id, qty, sort_order, dep_role,
         option_group_key, option_group_label, option_group_sort, is_default)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9)`,
      [
        parentId,
        childId,
        d.qty || 1,
        d.sort != null ? d.sort : i++,
        d.role === 'FIXED' ? 'FIXED' : 'OPTION',
        d.groupKey || null,
        d.groupLabel || null,
        d.groupSort != null ? d.groupSort : 0,
        d.isDefault === true,
      ]
    );
  }
}

async function upsertIntlGroup(client, createdBy, idByCodigo) {
  const { rows: existing } = await client.query(
    `SELECT id FROM catalog_intl_price_groups WHERE nombre = $1`,
    [INTL_GROUP.nombre]
  );
  let groupId;
  if (existing.length) {
    groupId = existing[0].id;
    await client.query(
      `UPDATE catalog_intl_price_groups
       SET adjust_pct = $2, notes = $3, active = true, updated_at = NOW()
       WHERE id = $1`,
      [groupId, INTL_GROUP.adjustPct, INTL_GROUP.notes]
    );
  } else {
    const { rows } = await client.query(
      `INSERT INTO catalog_intl_price_groups (nombre, adjust_pct, notes, active, created_by)
       VALUES ($1, $2, $3, true, $4) RETURNING id`,
      [INTL_GROUP.nombre, INTL_GROUP.adjustPct, INTL_GROUP.notes, createdBy || null]
    );
    groupId = rows[0].id;
  }
  await client.query(`DELETE FROM catalog_intl_price_group_items WHERE group_id = $1`, [groupId]);
  for (const codigo of INTL_GROUP.itemCodigos) {
    const itemId = idByCodigo.get(codigo);
    if (!itemId) continue;
    await client.query(
      `INSERT INTO catalog_intl_price_group_items (group_id, catalog_item_id)
       VALUES ($1, $2) ON CONFLICT DO NOTHING`,
      [groupId, itemId]
    );
  }
  return groupId;
}

/**
 * @param {import('pg').PoolClient} client
 * @param {string|null} createdBy
 */
async function seedDemoAlienware(client, createdBy = null) {
  console.log('🎮 Seed DEMO Alienware / PC personalizada…');

  const catIdByPrefix = new Map();
  for (const def of CATEGORIES) {
    const id = await upsertCategory(client, def);
    catIdByPrefix.set(def.prefix, id);
  }

  const idByCodigo = new Map();
  let upserted = 0;
  for (const item of ITEMS) {
    const categoryId = catIdByPrefix.get(item.cat);
    if (!categoryId) throw new Error(`Categoría ${item.cat} no resuelta`);
    const id = await upsertItem(client, item, categoryId, createdBy);
    idByCodigo.set(item.codigo, id);
    upserted += 1;
  }

  for (const def of CATEGORIES) {
    await syncPrefixSeq(client, catIdByPrefix.get(def.prefix), def.prefix);
  }

  for (const [parentCodigo, deps] of Object.entries(DEPS)) {
    const parentId = idByCodigo.get(parentCodigo);
    if (!parentId) continue;
    await replaceDeps(client, parentId, deps, idByCodigo);
  }

  await upsertIntlGroup(client, createdBy, idByCodigo);

  // Recalcular rangos KIT (recursivo: DPF-0001 antes que padres)
  try {
    const { recalcKitItemPrice } = require('../lib/catalogKit');
    for (const code of ['DPF-0001', 'DPF-0003', 'DPF-0004', 'DPF-0002']) {
      const id = idByCodigo.get(code);
      if (id) await recalcKitItemPrice(id, client);
    }
  } catch (e) {
    console.warn('  ⚠️  Recalc precios DEMO PF:', e.message);
  }

  console.log(
    `✅ DEMO PC: ${CATEGORIES.length} categorías, ${upserted} ítems, ` +
      `${Object.keys(DEPS).length} BOMs, 1 grupo intl «${INTL_GROUP.nombre}»`
  );
  console.log(
    '   Referencia: DPF-0002 (BUILDER+anidado), DPF-0003 (LEGACY), DPF-0004 (export intl)'
  );

  return { categories: CATEGORIES.length, items: upserted };
}

async function runStandalone() {
  await initSchema();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id FROM users WHERE role IN ('ADMIN','SUPERUSER') ORDER BY created_at ASC LIMIT 1`
    );
    await seedDemoAlienware(client, rows[0]?.id || null);
    await client.query('COMMIT');
    try {
      const { invalidateCatalogCache } = require('../lib/catalogRedis');
      await invalidateCatalogCache();
      console.log('♻️  Caché de catálogo invalidada');
    } catch (e) {
      console.warn('Caché no invalidada:', e.message);
    }
  } catch (err) {
    await client.query('ROLLBACK');
    console.error('❌ seed-demo-alienware:', err.message);
    throw err;
  } finally {
    client.release();
    await pool.end();
  }
}

/**
 * Estado del modo demo PC (categorías DEMO PC · …).
 * @param {import('pg').Pool|import('pg').PoolClient} [db]
 */
async function getDemoPcStatus(db = null) {
  const q = db && db.query ? db.query.bind(db) : pool.query.bind(pool);
  const { rows } = await q(
    `SELECT
       COUNT(*)::int AS categories,
       COUNT(*) FILTER (WHERE active IS TRUE)::int AS categories_active,
       (SELECT COUNT(*)::int FROM catalog_items i
         JOIN catalog_categories c ON c.id = i.category_id
         WHERE c.nombre LIKE $1 || '%') AS items,
       (SELECT COUNT(*)::int FROM catalog_items i
         JOIN catalog_categories c ON c.id = i.category_id
         WHERE c.nombre LIKE $1 || '%' AND i.active IS TRUE AND c.active IS TRUE) AS items_active
     FROM catalog_categories
     WHERE nombre LIKE $1 || '%'`,
    [DEMO_TAG]
  );
  const r = rows[0] || {};
  const categories = Number(r.categories) || 0;
  const categoriesActive = Number(r.categories_active) || 0;
  const items = Number(r.items) || 0;
  const itemsActive = Number(r.items_active) || 0;
  return {
    tag: DEMO_TAG,
    installed: categories > 0,
    active: categoriesActive > 0 && itemsActive > 0,
    categories,
    categoriesActive,
    items,
    itemsActive,
    products: ['DPF-0001', 'DPF-0002', 'DPF-0003', 'DPF-0004'],
    hint: 'DPF-0002 = Aurora con módulo GPU anidado (BUILDER + defaults + Cambiar)',
  };
}

/**
 * Desactiva el demo (categorías e ítems DEMO PC → active=false). No borra datos.
 */
async function deactivateDemoPc(client) {
  const { rowCount: catN } = await client.query(
    `UPDATE catalog_categories SET active = false, updated_at = NOW()
     WHERE nombre LIKE $1 || '%'`,
    [DEMO_TAG]
  );
  const { rowCount: itemN } = await client.query(
    `UPDATE catalog_items i SET active = false, updated_at = NOW()
     FROM catalog_categories c
     WHERE i.category_id = c.id AND c.nombre LIKE $1 || '%'`,
    [DEMO_TAG]
  );
  await client.query(
    `UPDATE catalog_intl_price_groups SET active = false, updated_at = NOW()
     WHERE nombre LIKE 'DEMO · Export PC%'`
  );
  return { categoriesDeactivated: catN || 0, itemsDeactivated: itemN || 0 };
}

module.exports = {
  seedDemoAlienware,
  getDemoPcStatus,
  deactivateDemoPc,
  DEMO_TAG,
};

if (require.main === module) {
  runStandalone().catch(() => process.exit(1));
}
