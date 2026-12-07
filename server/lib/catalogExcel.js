const XLSX = require('xlsx');
const { pool } = require('../config/db');

const EXPORT_HEADERS = [
  'Categoría',
  'Prefijo',
  'Código',
  'Descripción',
  'Unidad',
  'Tipo',
  'Precio USD',
  'Precio Intl USD',
  'Dual Intl',
  'Ajuste Intl %',
];

const DEP_HEADERS = [
  'Código padre',
  'Código hijo',
  'Cantidad',
  'Rol',
  'Grupo',
  'Etiqueta grupo',
  'Default',
];

function stripAccents(s) {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function mapHeaderCell(h) {
  const s = stripAccents(h);
  if (s.includes('categor')) return 'categoria';
  if (s.includes('prefij')) return 'prefijo';
  if (s === 'codigo' || (s.includes('codig') && !s.includes('padre') && !s.includes('hijo'))) return 'codigo';
  if (s.includes('descrip')) return 'descripcion';
  if (s.includes('unidad')) return 'unidad';
  if (s === 'tipo') return 'tipo';
  if (s.includes('ajuste') && s.includes('%')) return 'ajusteIntl';
  if (s.includes('precio') && (s.includes('intl') || s.includes('intern'))) return 'precioIntl';
  if (s.includes('dual')) return 'dual';
  if (s.includes('precio')) return 'precio';
  return '';
}

function mapDepHeaderCell(h) {
  const s = stripAccents(h);
  if (s.includes('padre')) return 'padre';
  if (s.includes('hijo')) return 'hijo';
  if (s.includes('cant')) return 'qty';
  if (s === 'rol' || s.includes('role')) return 'role';
  if (s.includes('etiqueta')) return 'groupLabel';
  if (s === 'grupo' || s.includes('group')) return 'group';
  if (s.includes('default') || s.includes('predet')) return 'isDefault';
  return '';
}

function normalizeUnidad(u) {
  const s = String(u || 'UND').trim().toUpperCase().slice(0, 30);
  return s || 'UND';
}

function computeIntlFromPct(national, pct) {
  const n = Number(national);
  const p = Number(pct);
  if (!Number.isFinite(n) || !Number.isFinite(p)) return null;
  return Math.round(n * (1 + p / 100) * 100) / 100;
}

/**
 * Genera buffer .xlsx desde el mismo shape que GET /api/catalog.
 * Incluye hoja Dependencias con el BOM.
 */
async function buildCatalogXlsx(data) {
  const { categories, items } = data;
  const catById = new Map((categories || []).map((c) => [c.id, c]));
  const matrix = [EXPORT_HEADERS];
  for (const it of items || []) {
    const cat = catById.get(it.categoryId);
    matrix.push([
      cat?.nombre || '',
      cat?.codigoPrefix || '',
      it.codigo,
      it.descripcion,
      it.unidad,
      it.tipo,
      it.unitPrice != null ? Number(it.unitPrice) : 0,
      it.unitPriceIntl != null ? Number(it.unitPriceIntl) : '',
      it.hasDualPrice === true ? 'SI' : 'NO',
      it.intlPriceAdjustPct != null ? Number(it.intlPriceAdjustPct) : '',
    ]);
  }
  const wb = XLSX.utils.book_new();
  const ws = XLSX.utils.aoa_to_sheet(matrix);
  XLSX.utils.book_append_sheet(wb, ws, 'Catálogo');

  const { rows: depRows } = await pool.query(
    `SELECT p.codigo AS parent_codigo, c.codigo AS child_codigo,
            d.qty, d.dep_role, d.option_group_key, d.option_group_label, d.is_default
     FROM catalog_item_dependencies d
     JOIN catalog_items p ON p.id = d.parent_item_id
     JOIN catalog_items c ON c.id = d.child_item_id
     ORDER BY p.codigo, d.sort_order, c.codigo`
  );
  const depMatrix = [DEP_HEADERS];
  for (const d of depRows) {
    depMatrix.push([
      d.parent_codigo,
      d.child_codigo,
      d.qty != null ? Number(d.qty) : 1,
      d.dep_role || 'OPTION',
      d.option_group_key || '',
      d.option_group_label || '',
      d.is_default === true ? 'SI' : '',
    ]);
  }
  const wsDep = XLSX.utils.aoa_to_sheet(depMatrix);
  XLSX.utils.book_append_sheet(wb, wsDep, 'Dependencias');

  return XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' });
}

function parseSheetRows(sheet, mapFn) {
  const matrix = XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '', raw: false });
  if (!matrix.length) return { rows: [], col: {}, parseError: 'Hoja vacía' };
  const headerCells = matrix[0] || [];
  const col = {};
  headerCells.forEach((cell, i) => {
    const key = mapFn(cell);
    if (key && col[key] === undefined) col[key] = i;
  });
  const rows = [];
  for (let r = 1; r < matrix.length; r++) {
    const line = matrix[r] || [];
    const gv = (k) => {
      const i = col[k];
      return i === undefined ? '' : line[i];
    };
    rows.push({ rowIndex: r + 1, gv, line });
  }
  return { rows, col, parseError: null };
}

function parseImportBuffer(buffer) {
  const wb = XLSX.read(buffer, { type: 'buffer', cellDates: true });
  const sheetName =
    wb.SheetNames.find((n) => stripAccents(n).includes('catalog')) || wb.SheetNames[0];
  const sheet = wb.Sheets[sheetName];
  if (!sheet) {
    return { rows: [], deps: [], parseError: 'No se encontró hoja de catálogo' };
  }
  const parsed = parseSheetRows(sheet, mapHeaderCell);
  if (parsed.col.categoria === undefined || parsed.col.codigo === undefined || parsed.col.descripcion === undefined) {
    return {
      rows: [],
      deps: [],
      parseError:
        'La fila 1 debe incluir columnas: Categoría, Código, Descripción (opcionales: Prefijo, Unidad, Tipo, Precio USD, Precio Intl, Dual, Ajuste %).',
    };
  }
  const rows = [];
  for (const { rowIndex, gv } of parsed.rows) {
    const categoria = String(gv('categoria') ?? '').trim();
    const codigo = String(gv('codigo') ?? '').trim();
    const descripcion = String(gv('descripcion') ?? '').trim();
    const unidad = String(gv('unidad') ?? '').trim();
    const prefijo = String(gv('prefijo') ?? '').trim();
    const tipoRaw = gv('tipo');
    const precioRaw = gv('precio');
    const precioIntlRaw = gv('precioIntl');
    const dualRaw = String(gv('dual') ?? '').trim().toUpperCase();
    const ajusteRaw = gv('ajusteIntl');
    if (!categoria && !codigo && !descripcion) continue;
    rows.push({
      rowIndex,
      categoria,
      prefijo,
      codigo,
      descripcion,
      unidad,
      tipoRaw,
      precioRaw,
      precioIntlRaw,
      dualRaw,
      ajusteRaw,
    });
  }

  let deps = [];
  const depSheetName = wb.SheetNames.find((n) => stripAccents(n).includes('depend'));
  if (depSheetName) {
    const depParsed = parseSheetRows(wb.Sheets[depSheetName], mapDepHeaderCell);
    if (depParsed.col.padre != null && depParsed.col.hijo != null) {
      for (const { rowIndex, gv } of depParsed.rows) {
        const padre = String(gv('padre') ?? '').trim();
        const hijo = String(gv('hijo') ?? '').trim();
        if (!padre && !hijo) continue;
        deps.push({
          rowIndex,
          padre,
          hijo,
          qtyRaw: gv('qty'),
          roleRaw: gv('role'),
          group: String(gv('group') ?? '').trim(),
          groupLabel: String(gv('groupLabel') ?? '').trim(),
          isDefaultRaw: String(gv('isDefault') ?? '').trim().toUpperCase(),
        });
      }
    }
  }

  return { rows, deps, parseError: null };
}

/**
 * Validación: duplicados en lote (código y descripción) y conflictos con BD.
 */
async function validateImportRows(parsedRows) {
  const { rows: catRows } = await pool.query(`SELECT id, nombre FROM catalog_categories WHERE active = true`);
  const catIdByLowerName = new Map(catRows.map((c) => [c.nombre.toLowerCase().trim(), c.id]));

  const { rows: dbItems } = await pool.query(
    `SELECT i.codigo, i.descripcion, i.category_id, c.nombre AS cat_nombre
     FROM catalog_items i
     JOIN catalog_categories c ON c.id = i.category_id
     WHERE i.active = true`
  );
  const dbByCatCode = new Set(
    dbItems.map((r) => `${r.category_id}::${String(r.codigo).toLowerCase().trim()}`)
  );
  const dbDescLower = new Set(dbItems.map((r) => String(r.descripcion).toLowerCase().trim()));

  const lotKeyCount = new Map();
  const lotDescCount = new Map();
  for (const r of parsedRows) {
    const catId = catIdByLowerName.get(r.categoria.toLowerCase().trim());
    const k = catId ? `${catId}::${r.codigo.toLowerCase()}` : `__nocat__::${r.codigo.toLowerCase()}`;
    lotKeyCount.set(k, (lotKeyCount.get(k) || 0) + 1);
    const d = r.descripcion.toLowerCase().trim();
    if (d) lotDescCount.set(d, (lotDescCount.get(d) || 0) + 1);
  }

  const out = [];
  for (const r of parsedRows) {
    const issues = [];
    if (!r.categoria) issues.push('FALTA_CATEGORIA');
    if (!r.codigo) issues.push('FALTA_CODIGO');
    if (!r.descripcion) issues.push('FALTA_DESCRIPCION');

    const catId = r.categoria ? catIdByLowerName.get(r.categoria.toLowerCase().trim()) : null;
    if (r.categoria && !catId) issues.push('CATEGORIA_NO_EXISTE');

    const tr = String(r.tipoRaw ?? '').trim().toUpperCase();
    let tipo = 'ACTIVO';
    if (!tr || tr === 'ACTIVO' || tr === 'A') {
      tipo = 'ACTIVO';
    } else if (tr === 'CONSUMIBLE') {
      tipo = 'CONSUMIBLE';
    } else {
      issues.push('TIPO_INVALIDO');
      tipo = 'ACTIVO';
    }

    const precio = parseFloat(String(r.precioRaw ?? '').replace(',', '.'));
    if (!Number.isFinite(precio) || precio < 0) issues.push('PRECIO_INVALIDO');

    let hasDualPrice = ['SI', 'S', 'YES', 'Y', '1', 'TRUE'].includes(String(r.dualRaw || '').toUpperCase());
    let intlPriceAdjustPct = null;
    const ajuste = parseFloat(String(r.ajusteRaw ?? '').replace(',', '.'));
    if (Number.isFinite(ajuste)) {
      intlPriceAdjustPct = ajuste;
      hasDualPrice = true;
    }
    let unitPriceIntl = null;
    const pi = parseFloat(String(r.precioIntlRaw ?? '').replace(',', '.'));
    if (Number.isFinite(pi) && pi >= 0) {
      unitPriceIntl = pi;
      hasDualPrice = true;
    } else if (intlPriceAdjustPct != null && Number.isFinite(precio)) {
      unitPriceIntl = computeIntlFromPct(precio, intlPriceAdjustPct);
    }

    if (catId && r.codigo) {
      const k = `${catId}::${r.codigo.toLowerCase().trim()}`;
      if ((lotKeyCount.get(k) || 0) > 1) issues.push('DUP_CODIGO_LOTE');
      if (dbByCatCode.has(k)) issues.push('CODIGO_EN_BD');
    }

    const dNorm = r.descripcion.toLowerCase().trim();
    if (dNorm) {
      if ((lotDescCount.get(dNorm) || 0) > 1) issues.push('DUP_DESC_LOTE');
      if (dbDescLower.has(dNorm)) issues.push('DESC_EN_BD');
    }

    out.push({
      rowIndex: r.rowIndex,
      categoria: r.categoria,
      prefijo: r.prefijo || '',
      codigo: r.codigo,
      descripcion: r.descripcion,
      unidad: normalizeUnidad(r.unidad),
      tipo,
      precio,
      unitPriceIntl,
      hasDualPrice,
      intlPriceAdjustPct,
      issues: [...new Set(issues)],
    });
  }

  const canApply = out.length > 0 && out.every((row) => row.issues.length === 0);
  return { rows: out, canApply };
}

async function applyImportRows(validatedRows, userId, deps = []) {
  const { rows: catRows } = await pool.query(`SELECT id, nombre FROM catalog_categories WHERE active = true`);
  const catIdByLowerName = new Map(catRows.map((c) => [c.nombre.toLowerCase().trim(), c.id]));

  const client = await pool.connect();
  let inserted = 0;
  let depsUpserted = 0;
  let prefixesUpdated = 0;
  try {
    await client.query('BEGIN');
    for (const row of validatedRows) {
      if (row.issues && row.issues.length) continue;
      const catId = catIdByLowerName.get(row.categoria.toLowerCase().trim());
      if (!catId) throw new Error('Categoría inválida');
      if (row.prefijo) {
        const prefix = String(row.prefijo).trim().toUpperCase().slice(0, 20);
        await client.query(
          `UPDATE catalog_categories SET codigo_prefix = $1, updated_at = NOW() WHERE id = $2`,
          [prefix, catId]
        );
        prefixesUpdated += 1;
      }
      const { rows: so } = await client.query(
        `SELECT COALESCE(MAX(sort_order), -1) + 1 AS n FROM catalog_items WHERE category_id = $1`,
        [catId]
      );
      const dual = row.hasDualPrice === true;
      const intl =
        dual && row.unitPriceIntl != null
          ? row.unitPriceIntl
          : row.precio;
      await client.query(
        `INSERT INTO catalog_items
          (category_id, codigo, descripcion, unidad, tipo, unit_price, unit_price_intl, has_dual_price,
           intl_price_adjust_pct, sort_order, active, created_by)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, true, $11)`,
        [
          catId,
          row.codigo.trim(),
          row.descripcion.trim(),
          row.unidad,
          row.tipo,
          row.precio,
          intl,
          dual,
          row.intlPriceAdjustPct,
          so[0].n,
          userId,
        ]
      );
      inserted += 1;
    }

    if (Array.isArray(deps) && deps.length) {
      const { rows: allItems } = await client.query(
        `SELECT id, codigo FROM catalog_items WHERE active = true`
      );
      const byCodigo = new Map();
      for (const it of allItems) {
        const k = String(it.codigo).toLowerCase().trim();
        if (!byCodigo.has(k)) byCodigo.set(k, []);
        byCodigo.get(k).push(it.id);
      }
      function resolveCodigo(code) {
        const list = byCodigo.get(String(code).toLowerCase().trim()) || [];
        return list[0] || null;
      }
      for (const d of deps) {
        const parentId = resolveCodigo(d.padre);
        const childId = resolveCodigo(d.hijo);
        if (!parentId || !childId || parentId === childId) continue;
        const qty = parseFloat(String(d.qtyRaw ?? '1').replace(',', '.'));
        const role = String(d.roleRaw || 'OPTION').toUpperCase() === 'FIXED' ? 'FIXED' : 'OPTION';
        const isDefault = ['SI', 'S', 'YES', '1', 'TRUE'].includes(String(d.isDefaultRaw || ''));
        await client.query(
          `INSERT INTO catalog_item_dependencies
             (parent_item_id, child_item_id, qty, sort_order, dep_role,
              option_group_key, option_group_label, option_group_sort, is_default)
           VALUES ($1,$2,$3,0,$4,$5,$6,0,$7)
           ON CONFLICT (parent_item_id, child_item_id) DO UPDATE SET
             qty = EXCLUDED.qty,
             dep_role = EXCLUDED.dep_role,
             option_group_key = EXCLUDED.option_group_key,
             option_group_label = EXCLUDED.option_group_label,
             is_default = EXCLUDED.is_default`,
          [
            parentId,
            childId,
            Number.isFinite(qty) && qty > 0 ? qty : 1,
            role,
            role === 'OPTION' && d.group ? d.group.slice(0, 64) : null,
            role === 'OPTION' && d.groupLabel ? d.groupLabel.slice(0, 300) : null,
            role === 'OPTION' && isDefault,
          ]
        );
        depsUpserted += 1;
      }
    }

    await client.query('COMMIT');
  } catch (e) {
    await client.query('ROLLBACK');
    throw e;
  } finally {
    client.release();
  }
  return { inserted, depsUpserted, prefixesUpdated };
}

module.exports = {
  buildCatalogXlsx,
  parseImportBuffer,
  validateImportRows,
  applyImportRows,
  computeIntlFromPct,
  EXPORT_HEADERS,
};
