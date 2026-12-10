import React, { useEffect, useMemo, useState } from 'react';
import { Modal } from './Modal';

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

/** Modal al agregar ítem con dependencias / formas de instalación al presupuesto. */
export function CatalogDependencyAddModal({
  open,
  bundle,
  onClose,
  onConfirm,
  busy = false,
  hidePrices = false,
  editMode = false,
  onFormChange = null,
  /** Texto del botón de confirmación (p. ej. «Agregar al conjunto» dentro de un KIT). */
  confirmLabel = null,
}) {
  const [lines, setLines] = useState([]);
  const [pickErr, setPickErr] = useState(null);
  const [selectedFormId, setSelectedFormId] = useState(null);
  const [mainQty, setMainQty] = useState('1');

  const installFormsEnabled = bundle?.installFormsEnabled === true;
  const forms = bundle?.forms || [];

  useEffect(() => {
    if (open && bundle?.lines) {
      setLines(bundle.lines.map((l) => ({ ...l })));
      setPickErr(null);
      setSelectedFormId(bundle.selectedFormId || bundle.defaultFormId || forms[0]?.id || null);
      const main = bundle.lines.find((l) => l.isMain);
      setMainQty(String(main?.qty ?? bundle.mainQty ?? 1));
    }
  }, [open, bundle]);

  const selectedForm = useMemo(
    () => forms.find((f) => f.id === selectedFormId) || null,
    [forms, selectedFormId]
  );

  if (!open || !bundle) return null;

  function toggleLine(catalogItemId) {
    if (installFormsEnabled) return;
    const row = lines.find((l) => l.catalogItemId === catalogItemId);
    if (row?.isMain) return;
    setPickErr(null);
    setLines((prev) =>
      prev.map((l) => (l.catalogItemId === catalogItemId ? { ...l, included: !l.included } : l))
    );
  }

  function setLineQty(catalogItemId, rawQty) {
    setPickErr(null);
    setLines((prev) =>
      prev.map((l) => {
        if (l.catalogItemId !== catalogItemId) return l;
        return { ...l, qty: rawQty };
      })
    );
  }

  function setAllIncluded(included) {
    if (installFormsEnabled) return;
    setPickErr(null);
    setLines((prev) => prev.map((l) => (l.isMain ? l : { ...l, included })));
  }

  function handleFormChange(formId) {
    setSelectedFormId(formId);
    setPickErr(null);
    if (typeof onFormChange === 'function') {
      const q = parseFloat(String(mainQty).replace(',', '.'));
      onFormChange(formId, Number.isFinite(q) ? q : 1);
    }
  }

  function onMainQtyChange(raw) {
    setMainQty(raw);
    if (!installFormsEnabled) {
      setLineQty(lines.find((l) => l.isMain)?.catalogItemId, raw);
      return;
    }
    const q = parseFloat(String(raw).replace(',', '.'));
    if (!Number.isFinite(q) || q < 0.001) return;
    setLines((prev) =>
      prev.map((l) => {
        if (l.isMain) return { ...l, qty: raw };
        const per = Number(l.qtyPerMain) || 1;
        return { ...l, qty: String(Math.round(per * q * 1000) / 1000) };
      })
    );
  }

  const depLines = lines.filter((l) => !l.isMain);
  const totalSelected = Math.round(
    lines
      .filter((l) => l.isMain || l.included !== false)
      .reduce((s, l) => s + (Number(l.qty) || 0) * (Number(l.unitPrice) || 0), 0) * 100
  ) / 100;

  function submit(e) {
    e.preventDefault();
    const main = lines.find((l) => l.isMain);
    if (!main) {
      setPickErr('No se encontró el ítem principal.');
      return;
    }
    const mq = parseFloat(String(mainQty).replace(',', '.'));
    if (!Number.isFinite(mq) || mq < 0.001) {
      setPickErr('Cantidad del ítem principal inválida.');
      return;
    }
    if (installFormsEnabled) {
      if (!selectedFormId) {
        setPickErr('Seleccione una forma de instalación.');
        return;
      }
      const lineQtyOverrides = {};
      for (const l of lines) {
        if (l.isMain) continue;
        const q = parseFloat(String(l.qty).replace(',', '.'));
        if (!Number.isFinite(q) || q < 0.001) {
          setPickErr(`Cantidad inválida en ${l.codigo || 'dependencia'}.`);
          return;
        }
        lineQtyOverrides[l.catalogItemId] = q;
      }
      onConfirm({
        mode: 'install',
        formId: selectedFormId,
        qty: mq,
        lineQtyOverrides,
        catalogItemId: main.catalogItemId,
        unitPrice: main.unitPrice,
      });
      return;
    }

    const selected = [{ ...main, qty: mq, included: true }];
    for (const l of lines) {
      if (l.isMain || !l.included) continue;
      const q = parseFloat(String(l.qty).replace(',', '.'));
      if (!Number.isFinite(q) || q < 0.001) {
        setPickErr(`Cantidad inválida en ${l.codigo || 'dependencia'}.`);
        return;
      }
      selected.push({ ...l, qty: q });
    }
    onConfirm(selected);
  }

  const title = installFormsEnabled
    ? editMode
      ? 'Editar forma de instalación'
      : 'Forma de instalación'
    : 'Componentes del ítem';

  const defaultConfirm = editMode ? 'Guardar' : 'Agregar al presupuesto';
  const actionLabel = (confirmLabel && String(confirmLabel).trim()) || defaultConfirm;

  return (
    <Modal
      wide
      title={title}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="catalog-dep-add-form" className="btn btn-primary" disabled={busy}>
            {busy
              ? editMode
                ? 'Guardando…'
                : 'Agregando…'
              : Number.isFinite(totalSelected)
                ? `${actionLabel} (${formatUsd(totalSelected)})`
                : actionLabel}
          </button>
        </>
      }
    >
      {installFormsEnabled ? (
        <p className="muted mono" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.45 }}>
          Seleccionada:{' '}
          <strong style={{ color: 'var(--cyan)' }}>
            {selectedForm ? `${selectedForm.code} — ${selectedForm.label}` : '—'}
          </strong>
          . Puede cambiarla. Las dependencias van unidas al ítem; al cambiar la cantidad del principal se
          escalan proporcionalmente.
          {hidePrices ? ' Solo se muestra el precio total.' : ''}
        </p>
      ) : (
        <p className="muted mono" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.45 }}>
          El ítem principal siempre se agrega. Marque las dependencias opcionales que desee incluir (puede elegir
          ninguna, una o varias) y ajuste las cantidades antes de confirmar.
          {hidePrices ? ' Solo se muestra el precio total (sin desglose por componente).' : ''}
        </p>
      )}
      {hidePrices && Number.isFinite(totalSelected) && (
        <p className="mono" style={{ fontSize: 13, marginBottom: 10, color: 'var(--cyan)' }}>
          Total: {formatUsd(totalSelected)}
        </p>
      )}
      {pickErr && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {pickErr}
        </div>
      )}
      <form id="catalog-dep-add-form" onSubmit={submit}>
        {installFormsEnabled && (
          <div className="form-grid" style={{ marginBottom: 12 }}>
            <label>
              <span className="fg-lbl">Forma *</span>
              <select
                className="form-input mono"
                value={selectedFormId || ''}
                disabled={busy}
                onChange={(e) => handleFormChange(e.target.value)}
              >
                {forms.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.code} — {f.label}
                    {f.isDefault ? ' (predet.)' : ''}
                  </option>
                ))}
              </select>
            </label>
            <label>
              <span className="fg-lbl">Cant. principal</span>
              <input
                type="number"
                min="0.001"
                step="any"
                className="form-input mono"
                value={mainQty}
                disabled={busy}
                onChange={(e) => onMainQtyChange(e.target.value)}
              />
            </label>
          </div>
        )}
        {!installFormsEnabled && depLines.length > 0 && (
          <div className="dep-bulk-actions">
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setAllIncluded(true)}
            >
              Seleccionar todo
            </button>
            <button
              type="button"
              className="btn btn-ghost"
              disabled={busy}
              onClick={() => setAllIncluded(false)}
            >
              Quitar todo
            </button>
          </div>
        )}
        <div className="table-wrap">
          <table className="data-table data-table--compact">
            <thead>
              <tr>
                {!installFormsEnabled && (
                  <th style={{ width: 36 }} title="Incluir dependencia">
                    +
                  </th>
                )}
                <th>Código</th>
                <th>Descripción</th>
                <th className="num">Cant.</th>
                {!hidePrices && <th className="num">P. unit.</th>}
              </tr>
            </thead>
            <tbody>
              {lines.map((l) => (
                <tr key={l.catalogItemId} className={l.isMain ? 'catalog-dep-row--main' : ''}>
                  {!installFormsEnabled && (
                    <td>
                      <input
                        type="checkbox"
                        checked={l.isMain ? true : l.included}
                        disabled={busy || l.isMain}
                        onChange={() => toggleLine(l.catalogItemId)}
                        title={l.isMain ? 'Ítem principal (siempre incluido)' : 'Incluir dependencia'}
                      />
                    </td>
                  )}
                  <td className="mono">
                    {l.codigo}
                    {l.isMain && (
                      <span className="tag tag--ok" style={{ marginLeft: 6, fontSize: 9 }}>
                        principal
                      </span>
                    )}
                  </td>
                  <td>{l.descripcion}</td>
                  <td className="num">
                    <input
                      type="number"
                      min="0.001"
                      step="any"
                      className="form-input table-input mono"
                      style={{ width: 72 }}
                      value={l.isMain ? mainQty : l.qty}
                      disabled={
                        busy ||
                        (installFormsEnabled
                          ? l.isMain
                          : !l.isMain && !l.included)
                      }
                      onChange={(e) =>
                        l.isMain
                          ? onMainQtyChange(e.target.value)
                          : setLineQty(l.catalogItemId, e.target.value)
                      }
                    />
                  </td>
                  {!hidePrices && <td className="num mono">{formatUsd(l.unitPrice)}</td>}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </form>
    </Modal>
  );
}
