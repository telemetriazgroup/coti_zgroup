import { describe, it } from 'vitest';
import assert from 'node:assert';
import { WIPE_SQL, existingFormId } from '../../server/lib/systemExport.js';

function indexOfSql(fragment) {
  return WIPE_SQL.findIndex((sql) => sql.includes(fragment));
}

describe('wipe replace — conservar SUPERUSER', () => {
  it('borra la plantilla de telemetría antes que catalog_items', () => {
    const tel = indexOfSql('DELETE FROM telemetry_template_lines');
    const items = indexOfSql('DELETE FROM catalog_items');
    assert.ok(tel >= 0, 'falta DELETE telemetry_template_lines');
    assert.ok(items >= 0, 'falta DELETE catalog_items');
    assert.ok(tel < items);
  });

  it('borra dependencias y formas antes que catalog_items', () => {
    const deps = indexOfSql('DELETE FROM catalog_item_dependencies');
    const forms = indexOfSql('DELETE FROM catalog_install_forms');
    const items = indexOfSql('DELETE FROM catalog_items');
    assert.ok(deps < items);
    assert.ok(forms < items);
  });

  it('conserva usuarios SUPERUSER y borra el resto', () => {
    assert.ok(WIPE_SQL.some((sql) => sql.includes(`DELETE FROM users WHERE role <> 'SUPERUSER'`)));
    assert.ok(
      WIPE_SQL.some((sql) =>
        sql.includes(`refresh_tokens WHERE user_id NOT IN (SELECT id FROM users WHERE role = 'SUPERUSER')`)
      )
    );
  });
});

describe('import deps — formas de instalación ausentes', () => {
  it('anula install_form_id si la forma no está en el backup', () => {
    const ids = new Set(['form-ok']);
    assert.strictEqual(existingFormId(ids, 'form-ok'), 'form-ok');
    assert.strictEqual(existingFormId(ids, '37439f20-d60a-4d5e-b388-7f9a5d3004c9'), null);
    assert.strictEqual(existingFormId(ids, null), null);
  });
});

