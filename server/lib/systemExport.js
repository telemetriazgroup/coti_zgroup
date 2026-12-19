/**
 * Exportación / importación masiva del sistema (SUPERUSER).
 */
const { pool } = require('../config/db');
const { planUserImport, remapUserId } = require('./systemExportUsers');
const { resequenceProjectItems } = require('./projectItemBundles');

const EXPORT_VERSION = 2;

/**
 * Orden FK-seguro del wipe en modo Reemplazar.
 * Conserva filas SUPERUSER (email/clave/sesión). Borra acciones, catálogo y datos operativos.
 */
const WIPE_SQL = [
  `DELETE FROM user_activity_log`,
  `DELETE FROM project_audit_log`,
  `DELETE FROM project_shares`,
  `DELETE FROM admin_project_reviews`,
  `DELETE FROM project_budget_revisions`,
  `DELETE FROM project_budget_snapshots`,
  `DELETE FROM project_finance_edits`,
  `DELETE FROM project_price_approval_requests`,
  `DELETE FROM project_contract_conditions`,
  `DELETE FROM project_contract_terms`,
  `DELETE FROM project_htmls`,
  `DELETE FROM project_quotes`,
  `DELETE FROM project_svgs`,
  `DELETE FROM project_plans`,
  `DELETE FROM project_items`,
  `DELETE FROM project_item_bundles`,
  `DELETE FROM projects`,
  `DELETE FROM catalog_item_requests`,
  `DELETE FROM catalog_kit_regularize_log`,
  `DELETE FROM catalog_change_log`,
  `DELETE FROM telemetry_template_lines`,
  `UPDATE telemetry_template SET updated_by = NULL`,
  `DELETE FROM catalog_item_dependencies`,
  `DELETE FROM catalog_install_forms`,
  `DELETE FROM catalog_intl_price_group_items`,
  `DELETE FROM catalog_intl_price_groups`,
  `DELETE FROM catalog_items`,
  `DELETE FROM catalog_categories`,
  `DELETE FROM client_change_log`,
  `DELETE FROM odoo_outbox`,
  `DELETE FROM clients`,
  `DELETE FROM odoo_sync_locks`,
  `DELETE FROM odoo_partners`,
  `DELETE FROM odoo_sync_state`,
  `DELETE FROM admin_commercial_assignments`,
  `DELETE FROM admin_group_members`,
  `DELETE FROM admin_groups`,
  `DELETE FROM login_lockouts WHERE user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE role = 'SUPERUSER')`,
  `DELETE FROM refresh_tokens WHERE user_id NOT IN (SELECT id FROM users WHERE role = 'SUPERUSER')`,
  `DELETE FROM employees WHERE user_id IS NULL OR user_id NOT IN (SELECT id FROM users WHERE role = 'SUPERUSER')`,
  `UPDATE users SET created_by = NULL WHERE role <> 'SUPERUSER'`,
  `DELETE FROM users WHERE role <> 'SUPERUSER'`,
];

let savepointSeq = 0;

/** Un error SQL aborta toda la transacción; SAVEPOINT permite seguir. */
async function withSavepoint(client, fn) {
  const name = `imp_sp_${++savepointSeq}`;
  await client.query(`SAVEPOINT ${name}`);
  try {
    const result = await fn();
    await client.query(`RELEASE SAVEPOINT ${name}`);
    return result;
  } catch (err) {
    await client.query(`ROLLBACK TO SAVEPOINT ${name}`);
    throw err;
  }
}

async function deleteFrom(client, sql, params) {
  try {
    await withSavepoint(client, () => client.query(sql, params));
  } catch (err) {
    if (err.code === '42P01') return;
    throw err;
  }
}

function existingFormId(formIds, id) {
  if (!id) return null;
  return formIds.has(id) ? id : null;
}

/** Borra datos operativos y todos los usuarios salvo SUPERUSER. */
async function wipeOperationalKeepingSuperuser(client) {
  for (const sql of WIPE_SQL) {
    await deleteFrom(client, sql);
  }
}

async function exportSystemData() {
  const [
    users,
    employees,
    clients,
    categories,
    catalogItems,
    catalogItemDependencies,
    catalogInstallForms,
    telemetryTemplate,
    telemetryTemplateLines,
    projects,
    projectItems,
    projectBundles,
    projectShares,
    auditLog,
    odooPartners,
    odooSyncState,
  ] = await Promise.all([
    pool.query(
      `SELECT id, email, password_hash, role, active, created_at, updated_at FROM users ORDER BY email`
    ),
    pool.query(`SELECT * FROM employees ORDER BY apellidos, nombres`),
    pool.query(`SELECT * FROM clients ORDER BY razon_social`),
    pool.query(`SELECT * FROM catalog_categories ORDER BY sort_order, nombre`),
    pool.query(`SELECT * FROM catalog_items ORDER BY category_id, sort_order, codigo`),
    pool.query(
      `SELECT * FROM catalog_item_dependencies ORDER BY parent_item_id, sort_order, child_item_id`
    ),
    pool.query(`SELECT * FROM catalog_install_forms ORDER BY parent_item_id, sort_order, code`),
    pool.query(`SELECT * FROM telemetry_template ORDER BY created_at`),
    pool.query(
      `SELECT * FROM telemetry_template_lines ORDER BY option_group_sort, sort_order, catalog_item_id`
    ),
    pool.query(`SELECT * FROM projects ORDER BY created_at`),
    pool.query(`SELECT * FROM project_items ORDER BY project_id, sort_order`),
    pool.query(`SELECT * FROM project_item_bundles ORDER BY project_id, sort_order, created_at`),
    pool.query(`SELECT * FROM project_shares ORDER BY project_id, user_id`),
    pool.query(
      `SELECT id, project_id, event_type, actor_id, prev_data, new_data, ip_address, created_at
       FROM project_audit_log ORDER BY created_at`
    ),
    pool.query(`SELECT * FROM odoo_partners ORDER BY odoo_id`),
    pool.query(`SELECT * FROM odoo_sync_state ORDER BY model`),
  ]);

  return {
    version: EXPORT_VERSION,
    exportedAt: new Date().toISOString(),
    modules: {
      users: users.rows,
      employees: employees.rows,
      clients: clients.rows,
      catalogCategories: categories.rows,
      catalogItems: catalogItems.rows,
      catalogItemDependencies: catalogItemDependencies.rows,
      catalogInstallForms: catalogInstallForms.rows,
      telemetryTemplate: telemetryTemplate.rows,
      telemetryTemplateLines: telemetryTemplateLines.rows,
      projects: projects.rows,
      projectItems: projectItems.rows,
      projectBundles: projectBundles.rows,
      projectShares: projectShares.rows,
      projectAuditLog: auditLog.rows,
      odooPartners: odooPartners.rows,
      odooSyncState: odooSyncState.rows,
    },
  };
}

async function importSystemData(payload, { mode = 'merge', keepUserId = null } = {}) {
  if (!payload || typeof payload !== 'object' || !payload.modules) {
    throw new Error('Archivo inválido: falta modules');
  }
  const m = payload.modules;
  const stats = {
    users: 0,
    employees: 0,
    clients: 0,
    catalogCategories: 0,
    catalogItems: 0,
    catalogItemDependencies: 0,
    catalogInstallForms: 0,
    telemetryTemplateLines: 0,
    projects: 0,
    projectItems: 0,
    projectBundles: 0,
    projectShares: 0,
    odooPartners: 0,
    odooSyncState: 0,
  };

  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    if (mode === 'replace') {
      await wipeOperationalKeepingSuperuser(client);
    }

    const { rows: keptSuperusers } = await client.query(
      `SELECT id, email FROM users WHERE role = 'SUPERUSER'`
    );
    const planned = planUserImport(m.users, keptSuperusers, keepUserId);
    const userIdMap = planned.userIdMap;
    const uid = (id) => remapUserId(id, userIdMap);

    const { rows: keepEmpRows } = await client.query(
      `SELECT id, user_id FROM employees WHERE user_id = ANY($1::uuid[])`,
      [keptSuperusers.map((s) => s.id)]
    );
    const keepEmpIds = new Set(keepEmpRows.map((r) => r.id));
    const keepUserIds = planned.keptIds;

    for (const row of planned.toInsert) {
      const { rows: byEmail } = await client.query(`SELECT id FROM users WHERE lower(email) = lower($1)`, [
        row.email,
      ]);
      if (byEmail[0]) {
        userIdMap.set(row.id, byEmail[0].id);
        await client.query(
          `UPDATE users SET
             role = $2, active = $3,
             password_hash = CASE WHEN $4 = '' THEN password_hash ELSE $4 END,
             updated_at = NOW()
           WHERE id = $1 AND role <> 'SUPERUSER'`,
          [
            byEmail[0].id,
            row.role,
            row.active !== false,
            row.password_hash || '',
          ]
        );
        stats.users++;
        continue;
      }

      await client.query(
        `INSERT INTO users (id, email, password_hash, role, active, created_at, updated_at, created_by)
         VALUES ($1, $2, COALESCE(NULLIF($3, ''), '$2b$12$INVALIDPLACEHOLDER000000000000000000000000000000000'), $4, $5, $6, $7, $8)
         ON CONFLICT (id) DO UPDATE SET
           email = EXCLUDED.email,
           role = EXCLUDED.role,
           active = EXCLUDED.active,
           password_hash = CASE WHEN EXCLUDED.password_hash LIKE '$2b$12$INVALIDPLACEHOLDER%' THEN users.password_hash ELSE EXCLUDED.password_hash END,
           updated_at = NOW()
         WHERE users.role <> 'SUPERUSER'`,
        [
          row.id,
          row.email,
          row.password_hash || '',
          row.role,
          row.active !== false,
          row.created_at || new Date(),
          row.updated_at || new Date(),
          null,
        ]
      );
      stats.users++;
    }

    for (const row of planned.toInsert) {
      const actualId = userIdMap.get(row.id) || row.id;
      const creator = uid(row.created_by);
      if (!actualId || !creator || creator === actualId) continue;
      await client.query(
        `UPDATE users SET created_by = $2 WHERE id = $1 AND role <> 'SUPERUSER'`,
        [actualId, creator]
      );
    }

    for (const row of m.employees || []) {
      const userId = uid(row.user_id);
      if (!userId || keepUserIds.has(userId) || keepEmpIds.has(row.id)) continue;
      const { rows: existingEmp } = await client.query(`SELECT id FROM employees WHERE user_id = $1`, [userId]);
      if (existingEmp[0]) {
        await client.query(
          `UPDATE employees SET
             nombres = $2, apellidos = $3, cargo = $4, telefono = $5, updated_at = NOW()
           WHERE user_id = $1`,
          [userId, row.nombres, row.apellidos, row.cargo, row.telefono]
        );
        stats.employees++;
        continue;
      }
      await client.query(
        `INSERT INTO employees (id, user_id, nombres, apellidos, cargo, telefono, dni, foto_url, fecha_ingreso, notas, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
         ON CONFLICT (id) DO UPDATE SET
           nombres = EXCLUDED.nombres, apellidos = EXCLUDED.apellidos, cargo = EXCLUDED.cargo,
           telefono = EXCLUDED.telefono, updated_at = NOW()`,
        [
          row.id,
          userId,
          row.nombres,
          row.apellidos,
          row.cargo,
          row.telefono,
          row.dni,
          row.foto_url,
          row.fecha_ingreso,
          row.notas,
          row.created_at || new Date(),
          row.updated_at || new Date(),
        ]
      );
      stats.employees++;
    }

    for (const row of m.odooPartners || []) {
      await client.query(
        `INSERT INTO odoo_partners (
           odoo_id, x_ztrack_uid, raw, name, display_name, vat, email, phone, mobile, city,
           is_company, parent_odoo_id, type, active, customer_rank, supplier_rank, category_ids,
           odoo_write_date, last_pushed_write_date, sync_status, updated_at
         ) VALUES (
           $1,$2,$3::jsonb,$4,$5,$6,$7,$8,$9,$10,
           $11,$12,$13,$14,$15,$16,$17,
           $18,$19,$20,$21
         )
         ON CONFLICT (odoo_id) DO UPDATE SET
           raw = EXCLUDED.raw, name = EXCLUDED.name, vat = EXCLUDED.vat,
           odoo_write_date = EXCLUDED.odoo_write_date, sync_status = EXCLUDED.sync_status,
           updated_at = NOW()`,
        [
          row.odoo_id,
          row.x_ztrack_uid || null,
          JSON.stringify(row.raw || {}),
          row.name,
          row.display_name,
          row.vat,
          row.email,
          row.phone,
          row.mobile,
          row.city,
          row.is_company === true,
          row.parent_odoo_id || null,
          row.type || null,
          row.active !== false,
          row.customer_rank || 0,
          row.supplier_rank || 0,
          row.category_ids || [],
          row.odoo_write_date,
          row.last_pushed_write_date || null,
          row.sync_status || 'sincronizado',
          row.updated_at || new Date(),
        ]
      );
      stats.odooPartners++;
    }

    for (const row of m.odooSyncState || []) {
      await client.query(
        `INSERT INTO odoo_sync_state (
           model, watermark, last_run_at, last_ok_at, duration_ms,
           created_n, updated_n, error_n, last_error,
           category_cliente_id, category_proveedor_id, category_contacto_id, updated_at
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (model) DO UPDATE SET
           watermark = EXCLUDED.watermark, last_ok_at = EXCLUDED.last_ok_at,
           category_cliente_id = EXCLUDED.category_cliente_id,
           category_proveedor_id = EXCLUDED.category_proveedor_id,
           category_contacto_id = EXCLUDED.category_contacto_id,
           updated_at = NOW()`,
        [
          row.model,
          row.watermark || null,
          row.last_run_at || null,
          row.last_ok_at || null,
          row.duration_ms || null,
          row.created_n || 0,
          row.updated_n || 0,
          row.error_n || 0,
          row.last_error || null,
          row.category_cliente_id || null,
          row.category_proveedor_id || null,
          row.category_contacto_id || null,
          row.updated_at || new Date(),
        ]
      );
      stats.odooSyncState++;
    }

    for (const row of m.clients || []) {
      await client.query(
        `INSERT INTO clients (
           id, active, razon_social, ruc, contacto_nombre, contacto_email, contacto_telefono,
           direccion, ciudad, notas, created_by, created_at, updated_at,
           odoo_id, odoo_parent_id, odoo_contact_id, sync_origin, odoo_write_date
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
         ON CONFLICT (id) DO UPDATE SET
           razon_social = EXCLUDED.razon_social, ruc = EXCLUDED.ruc, active = EXCLUDED.active,
           odoo_id = EXCLUDED.odoo_id, sync_origin = EXCLUDED.sync_origin, updated_at = NOW()`,
        [
          row.id,
          row.active !== false,
          row.razon_social,
          row.ruc,
          row.contacto_nombre,
          row.contacto_email,
          row.contacto_telefono,
          row.direccion,
          row.ciudad,
          row.notas,
          uid(row.created_by),
          row.created_at || new Date(),
          row.updated_at || new Date(),
          row.odoo_id || null,
          row.odoo_parent_id || null,
          row.odoo_contact_id || null,
          row.sync_origin || 'local',
          row.odoo_write_date || null,
        ]
      );
      stats.clients++;
    }

    for (const row of m.catalogCategories || []) {
      await client.query(
        `INSERT INTO catalog_categories (
           id, nombre, sort_order, active, created_at, updated_at,
           codigo_prefix, next_seq, default_apply_adjustment, is_kit_category, is_telemetry_category
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
         ON CONFLICT (id) DO UPDATE SET
           nombre = EXCLUDED.nombre,
           sort_order = EXCLUDED.sort_order,
           active = EXCLUDED.active,
           codigo_prefix = COALESCE(EXCLUDED.codigo_prefix, catalog_categories.codigo_prefix),
           next_seq = COALESCE(EXCLUDED.next_seq, catalog_categories.next_seq),
           default_apply_adjustment = EXCLUDED.default_apply_adjustment,
           is_kit_category = EXCLUDED.is_kit_category,
           is_telemetry_category = EXCLUDED.is_telemetry_category,
           updated_at = NOW()`,
        [
          row.id,
          row.nombre,
          row.sort_order != null ? row.sort_order : 0,
          row.active !== false,
          row.created_at || new Date(),
          row.updated_at || new Date(),
          row.codigo_prefix || null,
          row.next_seq != null ? row.next_seq : 1,
          row.default_apply_adjustment !== false,
          row.is_kit_category === true,
          row.is_telemetry_category === true,
        ]
      );
      stats.catalogCategories++;
    }

    for (const row of m.catalogItems || []) {
      const dual = row.has_dual_price === true;
      const unitPrice = row.unit_price != null ? row.unit_price : 0;
      const unitPriceIntl =
        dual && row.unit_price_intl != null ? row.unit_price_intl : unitPrice;
      const kitMode =
        String(row.kit_config_mode || 'LEGACY').toUpperCase() === 'BUILDER' ? 'BUILDER' : 'LEGACY';
      await client.query(
        `INSERT INTO catalog_items (
           id, category_id, codigo, descripcion, unidad, tipo,
           unit_price, unit_price_min, unit_price_intl, has_dual_price,
           kit_config_mode, intl_price_adjust_pct,
           install_forms_enabled,
           active, released, telemetry_eligible, sort_order,
           created_by, created_at, updated_at
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20)
         ON CONFLICT (id) DO UPDATE SET
           category_id = EXCLUDED.category_id,
           codigo = EXCLUDED.codigo,
           descripcion = EXCLUDED.descripcion,
           unidad = EXCLUDED.unidad,
           tipo = EXCLUDED.tipo,
           unit_price = EXCLUDED.unit_price,
           unit_price_min = EXCLUDED.unit_price_min,
           unit_price_intl = EXCLUDED.unit_price_intl,
           has_dual_price = EXCLUDED.has_dual_price,
           kit_config_mode = EXCLUDED.kit_config_mode,
           intl_price_adjust_pct = EXCLUDED.intl_price_adjust_pct,
           install_forms_enabled = EXCLUDED.install_forms_enabled,
           active = EXCLUDED.active,
           released = EXCLUDED.released,
           telemetry_eligible = EXCLUDED.telemetry_eligible,
           sort_order = EXCLUDED.sort_order,
           updated_at = NOW()`,
        [
          row.id,
          row.category_id,
          row.codigo,
          row.descripcion,
          row.unidad || 'UND',
          row.tipo || 'ACTIVO',
          unitPrice,
          row.unit_price_min != null ? row.unit_price_min : null,
          unitPriceIntl,
          dual,
          kitMode,
          row.intl_price_adjust_pct != null ? row.intl_price_adjust_pct : null,
          row.install_forms_enabled === true,
          row.active !== false,
          row.released !== false,
          row.telemetry_eligible === true,
          row.sort_order != null ? row.sort_order : 0,
          uid(row.created_by),
          row.created_at || new Date(),
          row.updated_at || new Date(),
        ]
      );
      stats.catalogItems++;
    }

    const formRows = m.catalogInstallForms || m.catalog_install_forms || [];
    const depRows = m.catalogItemDependencies || m.catalog_item_dependencies || [];
    const formParentIds = [
      ...new Set(formRows.map((f) => f.parent_item_id || f.parentItemId).filter(Boolean)),
    ];
    const depParentIds = [
      ...new Set(depRows.map((d) => d.parent_item_id || d.parentItemId).filter(Boolean)),
    ];
    if (mode === 'merge') {
      const parentsToReset = [...new Set([...formParentIds, ...depParentIds])];
      if (parentsToReset.length) {
        await client.query(
          `DELETE FROM catalog_item_dependencies WHERE parent_item_id = ANY($1::uuid[])`,
          [parentsToReset]
        );
      }
      if (formParentIds.length) {
        await client.query(
          `DELETE FROM catalog_install_forms WHERE parent_item_id = ANY($1::uuid[])`,
          [formParentIds]
        );
      }
    }
    if (formRows.length) {
      for (const row of formRows) {
        const parentId = row.parent_item_id || row.parentItemId;
        if (!row.id || !parentId || !row.code) continue;
        try {
          await withSavepoint(client, () =>
            client.query(
              `INSERT INTO catalog_install_forms (
                 id, parent_item_id, code, label, sort_order, is_default, active, created_at, updated_at
               ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
               ON CONFLICT (id) DO UPDATE SET
                 parent_item_id = EXCLUDED.parent_item_id,
                 code = EXCLUDED.code,
                 label = EXCLUDED.label,
                 sort_order = EXCLUDED.sort_order,
                 is_default = EXCLUDED.is_default,
                 active = EXCLUDED.active,
                 updated_at = NOW()`,
              [
                row.id,
                parentId,
                row.code,
                row.label || row.code,
                row.sort_order != null ? row.sort_order : 0,
                row.is_default === true,
                row.active !== false,
                row.created_at || new Date(),
                row.updated_at || new Date(),
              ]
            )
          );
          stats.catalogInstallForms++;
        } catch (formErr) {
          if (formErr.code !== '23503' && formErr.code !== '23505') throw formErr;
        }
      }
    }

    // Dependencias BOM (después de ítems y formas).
    if (depRows.length) {
      const { rows: formIdRows } = await client.query(`SELECT id FROM catalog_install_forms`);
      const formIds = new Set(formIdRows.map((r) => r.id));
      for (const row of depRows) {
        const parentId = row.parent_item_id || row.parentItemId;
        const childId = row.child_item_id || row.childItemId;
        if (!parentId || !childId || parentId === childId) continue;
        const role =
          String(row.dep_role || row.role || 'OPTION').toUpperCase() === 'FIXED' ? 'FIXED' : 'OPTION';
        // Backup viejo: la dep trae install_form_id pero el JSON no trae las formas.
        const installFormId = existingFormId(formIds, row.install_form_id || row.installFormId || null);
        const childInstallFormId = existingFormId(
          formIds,
          row.child_install_form_id || row.childInstallFormId || null
        );
        try {
          await withSavepoint(client, () =>
            client.query(
              `INSERT INTO catalog_item_dependencies (
                 id, parent_item_id, child_item_id, qty, sort_order,
                 dep_role, option_group_key, option_group_label, option_group_sort,
                 option_group_selection, is_default, install_form_id, child_install_form_id, created_at
               )
               VALUES (
                 COALESCE($1::uuid, uuid_generate_v4()), $2, $3, $4, $5,
                 $6, $7, $8, $9, $10, $11, $12, $13, $14
               )
               ON CONFLICT DO NOTHING`,
              [
                row.id || null,
                parentId,
                childId,
                row.qty != null ? row.qty : 1,
                row.sort_order != null ? row.sort_order : 0,
                role,
                row.option_group_key || row.optionGroupKey || null,
                row.option_group_label || row.optionGroupLabel || null,
                row.option_group_sort != null
                  ? row.option_group_sort
                  : row.optionGroupSort != null
                    ? row.optionGroupSort
                    : 0,
                String(row.option_group_selection || row.optionGroupSelection || 'SINGLE').toUpperCase() ===
                'MULTI'
                  ? 'MULTI'
                  : 'SINGLE',
                row.is_default === true || row.isDefault === true,
                installFormId,
                childInstallFormId,
                row.created_at || new Date(),
              ]
            )
          );
          stats.catalogItemDependencies++;
        } catch (depErr) {
          // Ítem padre/hijo inexistente en este lote: omitir
          if (depErr.code !== '23503' && depErr.code !== '23505') throw depErr;
        }
      }
    }

    await importTelemetryTemplate(client, m, { mode, keepUserId, stats });

    for (const row of m.projects || []) {
      await client.query(
        `INSERT INTO projects (id, nombre, odoo_ref, client_id, status, created_by, assigned_viewer, currency, tc, finance_params, deleted_at, created_at, updated_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10::jsonb,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET
           nombre = EXCLUDED.nombre, status = EXCLUDED.status, finance_params = EXCLUDED.finance_params, updated_at = NOW()`,
        [
          row.id,
          row.nombre,
          row.odoo_ref,
          row.client_id,
          row.status,
          uid(row.created_by),
          uid(row.assigned_viewer),
          row.currency || 'USD',
          row.tc,
          JSON.stringify(row.finance_params || {}),
          row.deleted_at,
          row.created_at || new Date(),
          row.updated_at || new Date(),
        ]
      );
      stats.projects++;
    }

    const inferredBundles = [];
    const haveBundle = new Set((m.projectBundles || []).map((b) => b.id).filter(Boolean));
    for (const it of m.projectItems || []) {
      const bid = it.bundle_id;
      if (!bid || haveBundle.has(bid)) continue;
      haveBundle.add(bid);
      const header = (m.projectItems || []).find((x) => x.bundle_id === bid && x.is_bundle_header === true);
      inferredBundles.push({
        id: bid,
        project_id: it.project_id,
        catalog_item_id: header?.catalog_item_id || null,
        instance_label: 'ZONA 1',
        display_name: header?.descripcion || 'KIT',
        unit_price: header?.unit_price || 0,
        qty: header?.qty || 1,
        sort_order: header?.sort_order || 0,
        created_by: header?.created_by || null,
        created_at: header?.created_at || new Date(),
        updated_at: header?.updated_at || new Date(),
      });
    }
    const bundlesToInsert = [...(m.projectBundles || []), ...inferredBundles];
    for (const row of bundlesToInsert) {
      if (!row.id || !row.project_id) continue;
      await client.query(
        `INSERT INTO project_item_bundles
           (id, project_id, catalog_item_id, instance_label, display_name, unit_price, discount_pct, qty, sort_order, created_by, created_at, updated_at, telemetry_enabled)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)
         ON CONFLICT (id) DO UPDATE SET
           instance_label = EXCLUDED.instance_label,
           display_name = EXCLUDED.display_name,
           unit_price = EXCLUDED.unit_price,
           discount_pct = EXCLUDED.discount_pct,
           qty = EXCLUDED.qty,
           sort_order = EXCLUDED.sort_order,
           telemetry_enabled = EXCLUDED.telemetry_enabled,
           updated_at = NOW()`,
        [
          row.id,
          row.project_id,
          row.catalog_item_id || null,
          row.instance_label || 'ZONA 1',
          row.display_name || 'KIT',
          row.unit_price != null ? row.unit_price : 0,
          row.discount_pct != null ? row.discount_pct : 0,
          row.qty != null ? row.qty : 1,
          row.sort_order != null ? row.sort_order : 0,
          uid(row.created_by),
          row.created_at || new Date(),
          row.updated_at || new Date(),
          row.telemetry_enabled === true,
        ]
      );
      stats.projectBundles++;
    }

    const { rows: bundleOkRows } = await client.query(`SELECT id FROM project_item_bundles`);
    const bundleOk = new Set(bundleOkRows.map((r) => r.id));

    for (const row of m.projectItems || []) {
      const bundleId = row.bundle_id && bundleOk.has(row.bundle_id) ? row.bundle_id : null;
      await client.query(
        `INSERT INTO project_items (
           id, project_id, catalog_item_id, codigo, descripcion, unidad, tipo, unit_price, official_unit_price,
           qty, is_custom, category_id, sort_order, apply_adjustment, created_by, updated_by, created_at, updated_at,
           bundle_id, is_bundle_header, is_bundle_component,
           component_group_key, component_group_label, component_group_sort
         )
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,$23,$24)
         ON CONFLICT (id) DO UPDATE SET
           qty = EXCLUDED.qty, unit_price = EXCLUDED.unit_price,
           bundle_id = EXCLUDED.bundle_id, is_bundle_header = EXCLUDED.is_bundle_header,
           is_bundle_component = EXCLUDED.is_bundle_component,
           component_group_key = EXCLUDED.component_group_key,
           component_group_label = EXCLUDED.component_group_label,
           component_group_sort = EXCLUDED.component_group_sort,
           sort_order = EXCLUDED.sort_order,
           updated_at = NOW()`,
        [
          row.id,
          row.project_id,
          row.catalog_item_id,
          row.codigo,
          row.descripcion,
          row.unidad,
          row.tipo,
          row.unit_price,
          row.official_unit_price,
          row.qty,
          row.is_custom,
          row.category_id,
          row.sort_order,
          row.apply_adjustment !== false,
          uid(row.created_by) || null,
          uid(row.updated_by) || null,
          row.created_at || new Date(),
          row.updated_at || new Date(),
          bundleId,
          row.is_bundle_header === true,
          row.is_bundle_component === true,
          row.component_group_key || null,
          row.component_group_label || null,
          row.component_group_sort != null ? row.component_group_sort : 0,
        ]
      );
      stats.projectItems++;
    }

    const projectIds = new Set((m.projectItems || []).map((r) => r.project_id).filter(Boolean));
    for (const pid of projectIds) {
      await resequenceProjectItems(client, pid);
    }

    for (const row of m.projectShares || []) {
      const shareUser = uid(row.user_id);
      const shareBy = uid(row.shared_by);
      if (!shareUser || !shareBy) continue;
      await client.query(
        `INSERT INTO project_shares (id, project_id, user_id, shared_by, created_at)
         VALUES ($1,$2,$3,$4,$5)
         ON CONFLICT (project_id, user_id) DO NOTHING`,
        [row.id, row.project_id, shareUser, shareBy, row.created_at || new Date()]
      );
      stats.projectShares++;
    }

    await client.query('COMMIT');
    return stats;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

async function importTelemetryTemplate(client, modules, { mode, keepUserId, stats }) {
  const lines = modules.telemetryTemplateLines || modules.telemetry_template_lines || [];
  if (!lines.length && mode === 'merge') return;

  let templateId = null;
  try {
    const found = await withSavepoint(client, () =>
      client.query(`SELECT id FROM telemetry_template WHERE active IS TRUE LIMIT 1`)
    );
    templateId = found.rows[0]?.id || null;
    if (!templateId) {
      const ins = await client.query(
        `INSERT INTO telemetry_template (active, updated_by) VALUES (true, $1) RETURNING id`,
        [keepUserId || null]
      );
      templateId = ins.rows[0].id;
    }
  } catch (err) {
    if (err.code === '42P01') return;
    throw err;
  }

  await client.query(`DELETE FROM telemetry_template_lines WHERE template_id = $1`, [templateId]);
  for (const row of lines) {
    const catalogItemId = row.catalog_item_id || row.catalogItemId;
    if (!catalogItemId) continue;
    const role = String(row.line_role || row.lineRole || 'FIXED').toUpperCase() === 'OPTION'
      ? 'OPTION'
      : 'FIXED';
    const qtyModeRaw = String(row.qty_mode || row.qtyMode || 'ONE').toUpperCase();
    const qtyMode = role === 'OPTION' ? 'ONE' : qtyModeRaw === 'EQUIV' || qtyModeRaw === 'ZONE' ? qtyModeRaw : 'ONE';
    try {
      await withSavepoint(client, () =>
        client.query(
          `INSERT INTO telemetry_template_lines (
             id, template_id, catalog_item_id, line_role, qty_mode,
             option_group_key, option_group_label, option_group_sort,
             is_default, option_group_has_default, sort_order, active, created_at
           ) VALUES (
             COALESCE($1::uuid, uuid_generate_v4()), $2, $3, $4, $5,
             $6, $7, $8, $9, $10, $11, $12, $13
           )`,
          [
            row.id || null,
            templateId,
            catalogItemId,
            role,
            qtyMode,
            row.option_group_key || row.optionGroupKey || null,
            row.option_group_label || row.optionGroupLabel || null,
            row.option_group_sort != null
              ? row.option_group_sort
              : row.optionGroupSort != null
                ? row.optionGroupSort
                : 0,
            row.is_default === true || row.isDefault === true,
            row.option_group_has_default !== false && row.optionGroupHasDefault !== false,
            row.sort_order != null ? row.sort_order : row.sortOrder != null ? row.sortOrder : 0,
            row.active !== false,
            row.created_at || new Date(),
          ]
        )
      );
      stats.telemetryTemplateLines++;
    } catch (telErr) {
      if (telErr.code !== '23503' && telErr.code !== '23505') throw telErr;
    }
  }
  await client.query(
    `UPDATE telemetry_template SET updated_by = $1, updated_at = NOW() WHERE id = $2`,
    [keepUserId || null, templateId]
  );
}

module.exports = {
  exportSystemData,
  importSystemData,
  EXPORT_VERSION,
  WIPE_SQL,
  planUserImport,
  remapUserId,
  existingFormId,
};
