import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '../lib/api';
import { Modal } from './Modal';
import { SearchableSelect } from './SearchableSelect';

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

/** Panel ADMIN/SUPERUSER: descuento/incremento masivo intl + grupos compartidos. */
export function CatalogIntlPriceAdjustPanel({ categories = [], catalogItems = [], onApplied }) {
  const [pct, setPct] = useState('-15');
  const [categoryId, setCategoryId] = useState('');
  const [groupId, setGroupId] = useState('');
  const [onlyActive, setOnlyActive] = useState(true);
  const [onlyWithDual, setOnlyWithDual] = useState(false);
  const [enableDual, setEnableDual] = useState(true);
  const [preview, setPreview] = useState(null);
  const [loading, setLoading] = useState(false);
  const [applying, setApplying] = useState(false);
  const [err, setErr] = useState(null);
  const [msg, setMsg] = useState(null);
  const [confirmOpen, setConfirmOpen] = useState(false);

  const [groups, setGroups] = useState([]);
  const [groupModal, setGroupModal] = useState(null); // 'new' | 'edit'
  const [groupForm, setGroupForm] = useState({
    nombre: '',
    adjustPct: '-15',
    notes: '',
    itemIds: [],
  });
  const [addItemId, setAddItemId] = useState('');
  const [groupBusy, setGroupBusy] = useState(false);

  const itemOptions = useMemo(() => {
    const used = new Set(groupForm.itemIds || []);
    return (catalogItems || [])
      .filter((it) => it.active !== false && !it.isKit)
      .map((it) => ({
        value: it.id,
        label: `${it.codigo} — ${it.descripcion}`,
        searchText: [it.codigo, it.descripcion, it.categoryNombre].filter(Boolean).join(' '),
        disabledOption: used.has(it.id),
      }));
  }, [catalogItems, groupForm.itemIds]);

  const selectedItems = useMemo(() => {
    const byId = new Map((catalogItems || []).map((it) => [it.id, it]));
    return (groupForm.itemIds || []).map((id) => byId.get(id)).filter(Boolean);
  }, [catalogItems, groupForm.itemIds]);

  const loadGroups = useCallback(async () => {
    try {
      const data = await api.get('/api/catalog/intl-price-groups');
      setGroups(data.groups || []);
    } catch (e) {
      setErr(e.message);
    }
  }, []);

  useEffect(() => {
    loadGroups();
  }, [loadGroups]);

  async function analyze() {
    setLoading(true);
    setErr(null);
    setMsg(null);
    try {
      const qs = new URLSearchParams({
        onlyActive: onlyActive ? 'true' : 'false',
        onlyWithDual: onlyWithDual ? 'true' : 'false',
        enableDual: enableDual ? 'true' : 'false',
      });
      if (groupId) {
        qs.set('groupId', groupId);
        // Si hay grupo, el % del formulario manda; si vacío, usa el del grupo
        if (String(pct).trim() !== '') qs.set('pct', String(pct));
      } else {
        qs.set('pct', String(pct));
        if (categoryId) qs.set('categoryId', categoryId);
      }
      const data = await api.get(`/api/catalog/intl-price-adjust/preview?${qs}`);
      setPreview(data);
      if (data?.pct != null) setPct(String(data.pct));
    } catch (e) {
      setErr(e.message);
      setPreview(null);
    } finally {
      setLoading(false);
    }
  }

  async function apply() {
    setApplying(true);
    setErr(null);
    try {
      const data = await api.post('/api/catalog/intl-price-adjust/apply', {
        pct: Number(pct),
        categoryId: groupId ? null : categoryId || null,
        groupId: groupId || null,
        onlyActive,
        onlyWithDual,
        enableDual,
        confirm: true,
        syncGroupPct: !!groupId,
      });
      setMsg(
        `Aplicado ${data.pct}% a ${data.updated} ítem(s)` +
          (data.groupId ? ' del grupo (el % del grupo quedó sincronizado).' : '.')
      );
      setConfirmOpen(false);
      await loadGroups();
      await analyze();
      onApplied?.();
    } catch (e) {
      setErr(e.message);
    } finally {
      setApplying(false);
    }
  }

  function openNewGroup() {
    setGroupForm({
      nombre: '',
      adjustPct: pct || '-15',
      notes: '',
      itemIds: [],
    });
    setAddItemId('');
    setGroupModal('new');
  }

  async function openEditGroup(id) {
    setGroupBusy(true);
    setErr(null);
    try {
      const g = await api.get(`/api/catalog/intl-price-groups/${id}`);
      setGroupForm({
        _id: g.id,
        nombre: g.nombre || '',
        adjustPct: g.adjustPct != null ? String(g.adjustPct) : '0',
        notes: g.notes || '',
        itemIds: (g.items || []).map((it) => it.id),
      });
      setAddItemId('');
      setGroupModal('edit');
    } catch (e) {
      setErr(e.message);
    } finally {
      setGroupBusy(false);
    }
  }

  function addItemToGroup() {
    if (!addItemId) return;
    setGroupForm((f) => ({
      ...f,
      itemIds: f.itemIds.includes(addItemId) ? f.itemIds : [...f.itemIds, addItemId],
    }));
    setAddItemId('');
  }

  function removeItemFromGroup(id) {
    setGroupForm((f) => ({ ...f, itemIds: f.itemIds.filter((x) => x !== id) }));
  }

  async function saveGroup() {
    setGroupBusy(true);
    setErr(null);
    try {
      const body = {
        nombre: groupForm.nombre.trim(),
        adjustPct: parseFloat(String(groupForm.adjustPct).replace(',', '.')),
        notes: groupForm.notes || null,
        itemIds: groupForm.itemIds,
      };
      if (!body.nombre) {
        setErr('Indique un nombre para el grupo.');
        return;
      }
      if (!Number.isFinite(body.adjustPct)) {
        setErr('Porcentaje inválido.');
        return;
      }
      if (groupModal === 'edit' && groupForm._id) {
        await api.put(`/api/catalog/intl-price-groups/${groupForm._id}`, body);
        setMsg(`Grupo «${body.nombre}» actualizado (${body.itemIds.length} ítems, ${body.adjustPct}%).`);
      } else {
        const created = await api.post('/api/catalog/intl-price-groups', body);
        setMsg(`Grupo «${body.nombre}» creado.`);
        setGroupId(created.id);
        setPct(String(body.adjustPct));
      }
      setGroupModal(null);
      await loadGroups();
    } catch (e) {
      setErr(e.message);
    } finally {
      setGroupBusy(false);
    }
  }

  async function deleteGroup(id, nombre) {
    if (!window.confirm(`¿Eliminar el grupo «${nombre}»? No borra ítems del catálogo.`)) return;
    setErr(null);
    try {
      await api.del(`/api/catalog/intl-price-groups/${id}`);
      if (groupId === id) setGroupId('');
      setMsg(`Grupo «${nombre}» eliminado.`);
      await loadGroups();
    } catch (e) {
      setErr(e.message);
    }
  }

  return (
    <div className="panel" style={{ padding: 16 }}>
      <div className="panel-hdr" style={{ marginBottom: 12 }}>
        <span className="panel-title">Ajuste masivo precio internacional</span>
      </div>
      <p className="muted mono" style={{ fontSize: 12, marginBottom: 14, lineHeight: 1.45 }}>
        Aplica un porcentaje sobre el precio nacional (no kits). Ejemplo: 500 y <strong>−15%</strong> → 425. Puede
        filtrar por categoría o usar un <strong>grupo de ítems</strong> con un % compartido.
      </p>

      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}
      {msg && (
        <div className="banner mono" style={{ marginBottom: 12, borderColor: 'var(--green)', color: 'var(--green)' }}>
          {msg}
        </div>
      )}

      <div
        className="catalog-deps-editor__section"
        style={{
          marginBottom: 18,
          padding: 12,
          border: '1px solid var(--border-dim)',
          borderRadius: 6,
        }}
      >
        <div className="catalog-deps-editor__head" style={{ marginBottom: 10 }}>
          <span className="fg-lbl" style={{ color: 'var(--violet)' }}>
            Grupos de ajuste compartido
          </span>
          <button type="button" className="btn btn-ghost mono" style={{ fontSize: 11 }} onClick={openNewGroup}>
            + Crear grupo
          </button>
        </div>
        {groups.length === 0 ? (
          <p className="muted mono" style={{ fontSize: 11, margin: 0 }}>
            Sin grupos. Cree uno para reunir ítems (de distintas categorías) con el mismo % internacional.
          </p>
        ) : (
          <div className="table-wrap">
            <table className="data-table data-table--compact">
              <thead>
                <tr>
                  <th>Nombre</th>
                  <th className="num">%</th>
                  <th className="num">Ítems</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {groups.map((g) => (
                  <tr key={g.id} className={groupId === g.id ? 'catalog-dep-row--main' : ''}>
                    <td>
                      <button
                        type="button"
                        className="btn-link mono"
                        onClick={() => {
                          setGroupId(g.id);
                          setPct(String(g.adjustPct));
                          setCategoryId('');
                          setPreview(null);
                        }}
                        title="Usar este grupo en el ajuste"
                      >
                        {g.nombre}
                      </button>
                    </td>
                    <td className="num mono">{g.adjustPct}%</td>
                    <td className="num mono">{g.itemCount}</td>
                    <td style={{ whiteSpace: 'nowrap' }}>
                      <button type="button" className="btn btn-ghost mono" style={{ fontSize: 11 }} onClick={() => openEditGroup(g.id)}>
                        Editar
                      </button>
                      <button
                        type="button"
                        className="btn-link btn-link--danger mono"
                        style={{ fontSize: 11, marginLeft: 8 }}
                        onClick={() => deleteGroup(g.id, g.nombre)}
                      >
                        Eliminar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div
        style={{
          display: 'grid',
          gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))',
          gap: 12,
          marginBottom: 14,
        }}
      >
        <label>
          <span className="fg-lbl">Porcentaje (− descuento / + incremento)</span>
          <input
            type="number"
            step="0.01"
            className="form-input mono"
            value={pct}
            onChange={(e) => setPct(e.target.value)}
          />
        </label>
        <label>
          <span className="fg-lbl">Grupo (opcional)</span>
          <select
            className="form-input"
            value={groupId}
            onChange={(e) => {
              const id = e.target.value;
              setGroupId(id);
              setCategoryId('');
              const g = groups.find((x) => x.id === id);
              if (g) setPct(String(g.adjustPct));
              setPreview(null);
            }}
          >
            <option value="">Ninguno (usar categoría / todos)</option>
            {groups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.nombre} ({g.adjustPct}% · {g.itemCount} ítems)
              </option>
            ))}
          </select>
        </label>
        <label>
          <span className="fg-lbl">Categoría (opcional)</span>
          <select
            className="form-input"
            value={categoryId}
            disabled={!!groupId}
            onChange={(e) => setCategoryId(e.target.value)}
          >
            <option value="">Todas</option>
            {(categories || [])
              .filter((c) => !c.isKitCategory)
              .map((c) => (
                <option key={c.id} value={c.id}>
                  {c.nombre}
                </option>
              ))}
          </select>
        </label>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 14, marginBottom: 14 }}>
        <label className="chk-row">
          <input type="checkbox" checked={onlyActive} onChange={(e) => setOnlyActive(e.target.checked)} />
          <span>Solo activos</span>
        </label>
        <label className="chk-row">
          <input type="checkbox" checked={onlyWithDual} onChange={(e) => setOnlyWithDual(e.target.checked)} />
          <span>Solo los que ya tienen precio dual</span>
        </label>
        <label className="chk-row">
          <input type="checkbox" checked={enableDual} onChange={(e) => setEnableDual(e.target.checked)} />
          <span>Activar precio dual al aplicar</span>
        </label>
      </div>

      <div style={{ display: 'flex', flexWrap: 'wrap', gap: 10, marginBottom: 16 }}>
        <button type="button" className="btn btn-primary mono" disabled={loading} onClick={analyze}>
          {loading ? 'Analizando…' : 'Previsualizar'}
        </button>
        {preview && preview.count > 0 && (
          <button
            type="button"
            className="btn btn-ghost mono"
            style={{ color: 'var(--amber)' }}
            disabled={applying}
            onClick={() => setConfirmOpen(true)}
          >
            Autorizar y aplicar ({preview.count})
          </button>
        )}
      </div>

      {preview && (
        <>
          <p className="mono" style={{ fontSize: 12, marginBottom: 8, color: 'var(--cyan)' }}>
            {preview.count} ítem(s) · ajuste {preview.pct}%
            {preview.groupId ? ' · filtro por grupo' : ''}
          </p>
          <div className="table-wrap">
            <table className="data-table data-table--compact">
              <thead>
                <tr>
                  <th>Código</th>
                  <th>Descripción</th>
                  <th>Categoría</th>
                  <th className="num">Nacional</th>
                  <th className="num">Intl actual</th>
                  <th className="num">Intl nuevo</th>
                </tr>
              </thead>
              <tbody>
                {(preview.items || []).slice(0, 100).map((r) => (
                  <tr key={r.id}>
                    <td className="mono">{r.codigo}</td>
                    <td>{r.descripcion}</td>
                    <td>{r.categoryNombre}</td>
                    <td className="num mono">{formatUsd(r.unitPrice)}</td>
                    <td className="num mono">{formatUsd(r.unitPriceIntlBefore)}</td>
                    <td className="num mono" style={{ color: 'var(--amber)' }}>
                      {formatUsd(r.unitPriceIntlAfter)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {preview.count > 100 && (
            <p className="muted mono" style={{ fontSize: 11, marginTop: 8 }}>
              Mostrando 100 de {preview.count}. Al aplicar se actualizarán todos.
            </p>
          )}
        </>
      )}

      {confirmOpen && (
        <Modal
          title="Confirmar ajuste masivo"
          onClose={() => !applying && setConfirmOpen(false)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" disabled={applying} onClick={() => setConfirmOpen(false)}>
                Cancelar
              </button>
              <button type="button" className="btn btn-primary" disabled={applying} onClick={apply}>
                {applying ? 'Aplicando…' : `Aplicar ${pct}% a ${preview?.count || 0} ítems`}
              </button>
            </>
          }
        >
          <p className="mono" style={{ fontSize: 13, lineHeight: 1.5 }}>
            Se actualizará el precio internacional y el porcentaje de ajuste en el catálogo
            {groupId ? ' y se sincronizará el % del grupo seleccionado' : ''}.
          </p>
        </Modal>
      )}

      {groupModal && (
        <Modal
          title={groupModal === 'new' ? 'Nuevo grupo de ajuste intl' : 'Editar grupo'}
          lg
          onClose={() => !groupBusy && setGroupModal(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" disabled={groupBusy} onClick={() => setGroupModal(null)}>
                Cancelar
              </button>
              <button type="button" className="btn btn-primary" disabled={groupBusy} onClick={saveGroup}>
                {groupBusy ? 'Guardando…' : 'Guardar grupo'}
              </button>
            </>
          }
        >
          <div className="stack-form">
            <label>
              <span className="fg-lbl">Nombre *</span>
              <input
                className="form-input"
                value={groupForm.nombre}
                disabled={groupBusy}
                onChange={(e) => setGroupForm((f) => ({ ...f, nombre: e.target.value }))}
                placeholder="ej. Aire acondicionado promo Q2"
              />
            </label>
            <label>
              <span className="fg-lbl">Porcentaje compartido *</span>
              <input
                type="number"
                step="0.01"
                className="form-input mono"
                value={groupForm.adjustPct}
                disabled={groupBusy}
                onChange={(e) => setGroupForm((f) => ({ ...f, adjustPct: e.target.value }))}
              />
            </label>
            <label>
              <span className="fg-lbl">Notas</span>
              <input
                className="form-input"
                value={groupForm.notes}
                disabled={groupBusy}
                onChange={(e) => setGroupForm((f) => ({ ...f, notes: e.target.value }))}
              />
            </label>

            <div className="catalog-deps-editor" style={{ marginTop: 8 }}>
              <div className="catalog-deps-editor__head">
                <span className="fg-lbl">Ítems del grupo</span>
                <span className="muted mono" style={{ fontSize: 11 }}>
                  {groupForm.itemIds.length} seleccionado(s)
                </span>
              </div>
              <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end', marginBottom: 10 }}>
                <label style={{ flex: 1 }}>
                  <span className="fg-lbl">Agregar ítem</span>
                  <SearchableSelect
                    className="form-input mono"
                    value={addItemId}
                    onChange={setAddItemId}
                    options={itemOptions}
                    placeholder="Buscar código o descripción…"
                    emptyLabel="Sin ítems"
                    disabled={groupBusy}
                  />
                </label>
                <button
                  type="button"
                  className="btn btn-ghost"
                  disabled={groupBusy || !addItemId}
                  onClick={addItemToGroup}
                >
                  + Agregar
                </button>
              </div>
              {selectedItems.length === 0 ? (
                <p className="muted mono" style={{ fontSize: 11 }}>
                  Agregue al menos un ítem (no kits).
                </p>
              ) : (
                <ul className="catalog-deps-editor__list">
                  {selectedItems.map((it) => (
                    <li key={it.id} className="catalog-deps-editor__row">
                      <span className="mono" style={{ flex: 1 }}>
                        {it.codigo} — {it.descripcion}
                      </span>
                      <span className="muted mono" style={{ fontSize: 11 }}>
                        {formatUsd(it.unitPrice)}
                      </span>
                      <button
                        type="button"
                        className="btn-link btn-link--danger mono"
                        disabled={groupBusy}
                        onClick={() => removeItemFromGroup(it.id)}
                      >
                        Quitar
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}
