import React, { useEffect, useId, useMemo, useState, Fragment } from 'react';
import { CatalogDependencyAddModal } from './CatalogDependencyAddModal';
import { Modal } from './Modal';
import { SearchableSelect } from './SearchableSelect';

function formatUsd(n) {
  const x = Number(n);
  if (!Number.isFinite(x)) return '—';
  return x.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2 });
}

function buildDisplayNameClient(baseDesc, instanceLabel) {
  const base = String(baseDesc || '').trim();
  const label = String(instanceLabel || '').trim();
  if (!label) return base;
  if (!base) return label;
  return `${label} - ${base}`;
}

function kitBaseFromTemplate(template) {
  if (!template) return '';
  if (template.kitBaseDesc) return String(template.kitBaseDesc).trim();
  const desc = String(template.descripcion || '').trim();
  const label = String(template.instanceLabel || '').trim();
  if (label && desc.startsWith(`${label} - `)) {
    return desc.slice(label.length + 3).trim();
  }
  return desc;
}

/** Modal al agregar o editar producto final (KIT) en presupuesto. */
export function KitInstanceModal({
  open,
  template,
  suggestedLabel = 'ZONA 1',
  editMode = false,
  catalogItems = [],
  onClose,
  onConfirm,
  fetchDependencyBundle,
  fetchKitTemplate,
  busy = false,
  hidePrices = false,
}) {
  const [lines, setLines] = useState([]);
  const [instanceLabel, setInstanceLabel] = useState('ZONA 1');
  const [displayName, setDisplayName] = useState('');
  const [addItemId, setAddItemId] = useState('');
  const [discountPct, setDiscountPct] = useState(0);
  const [pickErr, setPickErr] = useState(null);
  const [extraAddBusy, setExtraAddBusy] = useState(false);
  const [pendingExtraDep, setPendingExtraDep] = useState(null);
  const [telemetryOn, setTelemetryOn] = useState(false);
  const [telItemId, setTelItemId] = useState('');
  const [telBusy, setTelBusy] = useState(false);
  const [nestedPick, setNestedPick] = useState(null); // { parentKey, parentLine, nestedTemplate }
  const [nestedBusy, setNestedBusy] = useState(false);
  /** Alta: confirmar si se aceptan opciones predeterminadas de PF anidados o se modifican. */
  const [nestedDefaultsAsk, setNestedDefaultsAsk] = useState(false);
  /** Único por instancia: el footer usa form=… y dos modales abiertos no pueden compartir el mismo id. */
  const formId = useId();

  const kitBase = useMemo(() => kitBaseFromTemplate(template), [template]);
  const isBuilder = String(template?.kitConfigMode || 'LEGACY').toUpperCase() === 'BUILDER';

  useEffect(() => {
    if (open && template) {
      const initLines = [...(template.lines || [])]
        .map((l) => ({ ...l }))
        .sort((a, b) => {
          const ga = Number(a.componentGroupSort) || 0;
          const gb = Number(b.componentGroupSort) || 0;
          if (ga !== gb) return ga - gb;
          return String(a.codigo || '').localeCompare(String(b.codigo || ''), 'es', { numeric: true });
        });
      setLines(initLines);
      const initLabel =
        (editMode ? template.instanceLabel : suggestedLabel) || suggestedLabel || 'ZONA 1';
      setInstanceLabel(initLabel);
      setDisplayName(buildDisplayNameClient(kitBase, initLabel));
      setAddItemId('');
      setDiscountPct(Number(template.discountPct) > 0 ? Number(template.discountPct) : 0);
      const seeded = (template.lines || []).some((l) => l.componentGroupKey === 'telemetry');
      setTelemetryOn(template.telemetryEnabled === true || seeded);
      setTelItemId('');
      setPickErr(null);
      const hasNestedDefaults =
        template.nestedDefaultsApplied === true ||
        initLines.some((l) => l.nestedDefault === true);
      setNestedDefaultsAsk(!editMode && hasNestedDefaults);
    } else {
      setNestedDefaultsAsk(false);
    }
  }, [open, template, suggestedLabel, editMode, kitBase]);

  useEffect(() => {
    if (!open || !template) return;
    setDisplayName(buildDisplayNameClient(kitBase, instanceLabel));
  }, [open, template, kitBase, instanceLabel]);

  const total = useMemo(() => {
    const included = lines.filter((l) => l.included !== false);
    return Math.round(included.reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice), 0) * 100) / 100;
  }, [lines]);
  const discount = Math.min(100, Math.max(0, Number(discountPct) || 0));
  const totalNet = Math.round(total * (1 - discount / 100) * 100) / 100;

  const consolidatedPreview = useMemo(() => {
    const map = new Map();
    for (const l of lines) {
      if (l.included === false) continue;
      const k = l.catalogItemId;
      const q = Number(l.qty) || 0;
      if (!map.has(k)) {
        map.set(k, { codigo: l.codigo, descripcion: l.descripcion, qty: q });
      } else {
        const ex = map.get(k);
        ex.qty = Math.round((ex.qty + q) * 1000) / 1000;
      }
    }
    return [...map.values()].sort((a, b) => String(a.codigo || '').localeCompare(String(b.codigo || '')));
  }, [lines]);

  const addOptions = useMemo(() => {
    const used = new Set(lines.map((l) => l.catalogItemId));
    return (catalogItems || [])
      .filter((it) => it.active !== false && !it.isKit && !it.isTelemetry && it.id !== template?.catalogItemId)
      .map((it) => ({
        value: it.id,
        label: `${it.codigo} — ${it.descripcion}`,
        searchText: [it.codigo, it.descripcion, it.categoryNombre].filter(Boolean).join(' '),
        disabledOption: used.has(it.id),
      }));
  }, [catalogItems, lines, template?.catalogItemId]);

  const telemetryOptions = useMemo(() => {
    return (catalogItems || [])
      .filter((it) => it.active !== false && it.released !== false && it.id !== template?.catalogItemId)
      .filter((it) => it.isTelemetry === true || it.telemetryEligible === true || it.isKit === true)
      .map((it) => ({
        value: it.id,
        label: `${it.codigo} — ${it.descripcion}${it.isKit ? ' (kit)' : ''}`,
        searchText: [it.codigo, it.descripcion, it.categoryNombre].filter(Boolean).join(' '),
      }));
  }, [catalogItems, template?.catalogItemId]);

  if (!open || !template) return null;

  function lineKey(l, idx) {
    if (l.lineId) return `id:${l.lineId}`;
    return `${l.catalogItemId}::${l.componentGroupKey || 'template'}::${l.componentGroupSort ?? 0}::${idx}`;
  }

  function nestedGroupKey(parentId) {
    return `nested:${parentId}`;
  }

  function hydrateNestedTemplate(nestedTemplate, selectedLeafIds) {
    const ids = new Set((selectedLeafIds || []).filter(Boolean));
    const lines = (nestedTemplate.lines || []).map((l) => {
      const copy = { ...l };
      if (ids.size && copy.catalogItemId && ids.has(copy.catalogItemId)) {
        copy.included = true;
      }
      return copy;
    });
    // Si hay hojas previas, forzar radios del builder según esas hojas
    if (ids.size) {
      const byGroup = new Map();
      for (const l of lines) {
        if (l.depRole !== 'OPTION' || !l.optionGroupKey) continue;
        if (!byGroup.has(l.optionGroupKey)) byGroup.set(l.optionGroupKey, []);
        byGroup.get(l.optionGroupKey).push(l);
      }
      for (const opts of byGroup.values()) {
        const hit = opts.find((o) => ids.has(o.catalogItemId));
        for (const o of opts) {
          o.included = hit ? o.catalogItemId === hit.catalogItemId : o.included;
        }
      }
    }
    return { ...nestedTemplate, lines, expandNestedDefaults: false };
  }

  async function openNestedConfig(parentLine, parentKey, { hydrateFromLines = true } = {}) {
    if (!fetchKitTemplate || !parentLine?.catalogItemId) {
      setPickErr('No se puede cargar el producto final anidado.');
      return;
    }
    setNestedBusy(true);
    setPickErr(null);
    try {
      const rootKitId = template?.rootKitId || template?.catalogItemId || null;
      const raw = await fetchKitTemplate(parentLine.catalogItemId, Number(parentLine.qty) || 1, {
        expandNested: false,
        rootKitId,
      });
      if (!raw?.lines?.length) {
        setPickErr('El producto final anidado no tiene componentes configurables.');
        return;
      }
      let nestedTemplate = {
        ...raw,
        rootKitId: raw.rootKitId || rootKitId,
      };
      if (hydrateFromLines) {
        const gKey = nestedGroupKey(parentLine.catalogItemId);
        const leafIds = lines
          .filter((l) => (l.componentGroupKey || '') === gKey && l.included !== false)
          .map((l) => l.catalogItemId);
        nestedTemplate = hydrateNestedTemplate(nestedTemplate, leafIds);
      }
      setNestedPick({ parentKey: parentKey || null, parentLine, nestedTemplate });
    } catch (e) {
      setPickErr(e.message || 'No se pudo abrir el producto final anidado.');
    } finally {
      setNestedBusy(false);
    }
  }

  function openNestedChange(nestedParentId) {
    const sample = lines.find(
      (l) => l.nestedParentId === nestedParentId || (l.componentGroupKey || '') === nestedGroupKey(nestedParentId)
    );
    const parentLine = {
      catalogItemId: nestedParentId,
      codigo: sample?.nestedParentCodigo || sample?.componentGroupLabel?.replace(/^Anidado — /, '') || '',
      descripcion: sample?.componentGroupLabel || '',
      qty: 1,
      depRole: sample?.depRole || 'FIXED',
      optionGroupKey: sample?.optionGroupKey || null,
      optionGroupLabel: sample?.optionGroupLabel || null,
      componentGroupSort: Number(sample?.componentGroupSort) || 0,
    };
    openNestedConfig(parentLine, null, { hydrateFromLines: true });
  }

  function firstNestedParentIdFromDefaults() {
    for (const l of lines) {
      if (l.nestedDefault === true && l.nestedParentId) return l.nestedParentId;
      if (String(l.componentGroupKey || '').startsWith('nested:') && l.nestedDefault === true) {
        return String(l.componentGroupKey).replace(/^nested:/, '');
      }
    }
    const nestKit = lines.find((l) => l.isNestedKit && l.included !== false);
    return nestKit?.catalogItemId || null;
  }

  function acceptNestedDefaults() {
    setNestedDefaultsAsk(false);
  }

  function modifyNestedDefaults() {
    setNestedDefaultsAsk(false);
    const parentId = firstNestedParentIdFromDefaults();
    if (parentId) openNestedChange(parentId);
  }

  function applyNestedSelection(payload) {
    if (!nestedPick) return;
    const { parentKey, parentLine } = nestedPick;
    const nestedLines = (payload.lines || []).filter((l) => l.included !== false);
    if (!nestedLines.length) {
      setPickErr('Seleccione al menos un componente del producto final anidado.');
      return;
    }
    const groupKey = nestedGroupKey(parentLine.catalogItemId);
    const groupLabel = `Anidado — ${parentLine.codigo || parentLine.descripcion || 'PF'}`;
    const groupSort = Number(parentLine.componentGroupSort) || maxGroupSort(lines) + 1;
    setLines((prev) => {
      const withoutParentAndOldNested = prev.filter((l, i) => {
        if (parentKey != null && lineKey(l, i) === parentKey) return false;
        if ((l.componentGroupKey || '') === groupKey) return false;
        if (l.catalogItemId === parentLine.catalogItemId && l.isNestedKit) return false;
        return true;
      });
      const expanded = nestedLines.map((l) => ({
        catalogItemId: l.catalogItemId,
        codigo: l.codigo,
        descripcion: l.descripcion,
        unidad: l.unidad,
        tipo: l.tipo,
        unitPrice: Number(l.unitPrice) || 0,
        qty: Number(l.qty) || 1,
        included: true,
        fromTemplate: true,
        fromDefault: false,
        nestedDefault: false,
        depRole: parentLine.depRole || 'OPTION',
        optionGroupKey: parentLine.optionGroupKey || null,
        optionGroupLabel: parentLine.optionGroupLabel || null,
        isNestedKit: false,
        nestedConfigured: true,
        nestedParentId: parentLine.catalogItemId,
        nestedParentCodigo: parentLine.codigo || null,
        componentGroupKey: groupKey,
        componentGroupLabel: groupLabel,
        componentGroupSort: groupSort,
      }));
      return [...withoutParentAndOldNested, ...expanded].sort((a, b) => {
        const ga = Number(a.componentGroupSort) || 0;
        const gb = Number(b.componentGroupSort) || 0;
        if (ga !== gb) return ga - gb;
        return String(a.codigo || '').localeCompare(String(b.codigo || ''), 'es', { numeric: true });
      });
    });
    setNestedPick(null);
    setPickErr(null);
  }

  function toggleLine(key) {
    setPickErr(null);
    const target = lines.find((l, i) => lineKey(l, i) === key);
    if (target?.depRole === 'FIXED' && isBuilder) return;
    if (target?.isNestedKit && target.included === false) {
      // Al incluir un PF anidado, abrir configurador
      setLines((prev) =>
        prev.map((l, i) => (lineKey(l, i) === key ? { ...l, included: true } : l))
      );
      openNestedConfig(target, key);
      return;
    }
    if (isBuilder && target?.depRole === 'OPTION' && target.optionGroupKey) {
      setLines((prev) =>
        prev.map((l, i) => {
          if (l.optionGroupKey === target.optionGroupKey && l.depRole === 'OPTION') {
            const on = lineKey(l, i) === key;
            return { ...l, included: on };
          }
          return l;
        })
      );
      const next = { ...target, included: true };
      if (next.isNestedKit) openNestedConfig(next, key);
      return;
    }
    setLines((prev) =>
      prev.map((l, i) => (lineKey(l, i) === key ? { ...l, included: !l.included } : l))
    );
  }

  function setLineQty(key, qty) {
    setPickErr(null);
    setLines((prev) => prev.map((l, i) => (lineKey(l, i) === key ? { ...l, qty } : l)));
  }

  function setLinePrice(key, unitPrice) {
    setPickErr(null);
    setLines((prev) => prev.map((l, i) => (lineKey(l, i) === key ? { ...l, unitPrice } : l)));
  }

  function setAllIncluded(included) {
    setPickErr(null);
    if (isBuilder) return;
    setLines((prev) =>
      prev.map((l) => {
        if (l.isNestedKit && included) return l; // anidados se configuran aparte
        return { ...l, included };
      })
    );
  }

  function maxGroupSort(list) {
    return (list || []).reduce((m, l) => Math.max(m, Number(l.componentGroupSort) || 0), 0);
  }

  function mapLinePayload(l) {
    return {
      catalogItemId: l.catalogItemId,
      codigo: l.codigo,
      descripcion: l.descripcion,
      unidad: l.unidad,
      tipo: l.tipo,
      unitPrice: Number(l.unitPrice) || 0,
      qty: Number(l.qty) || 1,
      included: l.included !== false,
      fromTemplate: l.fromTemplate === true,
      componentGroupKey: l.componentGroupKey || 'template',
      componentGroupLabel: l.componentGroupLabel || null,
      componentGroupSort: Number(l.componentGroupSort) || 0,
    };
  }

  function appendExtraLines(selectedLines, { groupKey, groupLabel, groupSort, warnDuplicates = true } = {}) {
    const dupCodes = [];
    for (const l of selectedLines) {
      if (lines.some((x) => x.catalogItemId === l.catalogItemId)) {
        dupCodes.push(l.codigo || l.descripcion || 'ítem');
      }
    }
    if (warnDuplicates && dupCodes.length) {
      setPickErr(
        `Aviso: se agregarán ítems duplicados (${[...new Set(dupCodes)].join(', ')}). En presupuesto consolidado se sumarán las cantidades.`
      );
    } else {
      setPickErr(null);
    }
    setLines((prev) => [
      ...prev,
      ...selectedLines.map((l) =>
        mapLinePayload({
          ...l,
          included: true,
          fromTemplate: false,
          componentGroupKey: groupKey || l.componentGroupKey || `extra-${l.catalogItemId}`,
          componentGroupLabel: groupLabel || l.componentGroupLabel || l.descripcion,
          componentGroupSort: groupSort != null ? groupSort : maxGroupSort(prev) + 1,
        })
      ),
    ]);
    return true;
  }

  async function addExtraLine() {
    if (!addItemId || extraAddBusy) return;
    const it = catalogItems.find((x) => x.id === addItemId);
    if (!it) return;
    if (lines.some((l) => l.catalogItemId === addItemId)) {
      setPickErr('Ese ítem ya está en la lista. Puede agregarlo en otro sub-grupo; se mostrará aviso de duplicado.');
    }

    const depCount = Number(it.dependencyCount) || 0;
    const hasDeps = depCount > 0 || it.hasDependencies === true;

    if (hasDeps && fetchDependencyBundle) {
      setExtraAddBusy(true);
      setPickErr(null);
      try {
        const bundle = await fetchDependencyBundle(it.id, 1, {
          rootKitId: template?.rootKitId || template?.catalogItemId,
        });
        const hasOptionalDeps = (bundle?.lines || []).some((l) => !l.isMain);
        if (hasOptionalDeps) {
          setPendingExtraDep({ bundle });
          setAddItemId('');
          return;
        }
      } catch (e) {
        setPickErr(e.message || 'No se pudieron cargar las dependencias.');
        return;
      } finally {
        setExtraAddBusy(false);
      }
    }

    setPickErr(null);
    const groupSort = maxGroupSort(lines) + 1;
    appendExtraLines(
      [
        {
          catalogItemId: it.id,
          codigo: it.codigo,
          descripcion: it.descripcion,
          unidad: it.unidad,
          tipo: it.tipo,
          unitPrice: Number(it.unitPrice) || 0,
          qty: 1,
        },
      ],
      {
        groupKey: `extra-${it.id}-${Date.now()}`,
        groupLabel: it.descripcion,
        groupSort,
        warnDuplicates: true,
      }
    );
    setAddItemId('');
  }

  async function addTelemetryItem() {
    if (!telemetryOn || !telItemId || telBusy) return;
    const it = catalogItems.find((x) => x.id === telItemId);
    if (!it) return;
    setTelBusy(true);
    setPickErr(null);
    try {
      if (it.isKit && fetchKitTemplate) {
        const kit = await fetchKitTemplate(it.id);
        const parts = (kit?.lines || []).filter((l) => l.catalogItemId);
        if (!parts.length) {
          setPickErr('Ese kit no tiene componentes para aplanar en telemetría.');
          return;
        }
        const label = `Telemetría — ${it.descripcion}`;
        const groupSort = nextTelemetrySort(lines, label);
        appendExtraLines(
          parts.map((l) => ({
            catalogItemId: l.catalogItemId,
            codigo: l.codigo,
            descripcion: l.descripcion,
            unidad: l.unidad,
            tipo: l.tipo,
            unitPrice: Number(l.unitPrice) || 0,
            qty: Number(l.qty) || 1,
          })),
          { groupKey: 'telemetry', groupLabel: label, groupSort, warnDuplicates: true }
        );
      } else if ((Number(it.dependencyCount) || 0) > 0 && fetchDependencyBundle) {
        const bundle = await fetchDependencyBundle(it.id, 1, {
          rootKitId: template?.rootKitId || template?.catalogItemId,
        });
        const parts = bundle?.lines || [];
        if (!parts.length) {
          setPickErr('No se pudieron cargar las dependencias.');
          return;
        }
        const label = 'Telemetría';
        const groupSort = nextTelemetrySort(lines, label);
        appendExtraLines(
          parts.map((l) => ({
            catalogItemId: l.catalogItemId,
            codigo: l.codigo,
            descripcion: l.descripcion,
            unidad: l.unidad,
            tipo: l.tipo,
            unitPrice: Number(l.unitPrice) || 0,
            qty: Number(l.qty) || 1,
          })),
          { groupKey: 'telemetry', groupLabel: label, groupSort, warnDuplicates: true }
        );
      } else {
        const label = 'Telemetría';
        const groupSort = nextTelemetrySort(lines, label);
        appendExtraLines(
          [
            {
              catalogItemId: it.id,
              codigo: it.codigo,
              descripcion: it.descripcion,
              unidad: it.unidad,
              tipo: it.tipo,
              unitPrice: Number(it.unitPrice) || 0,
              qty: 1,
            },
          ],
          { groupKey: 'telemetry', groupLabel: label, groupSort, warnDuplicates: false }
        );
      }
      setTelItemId('');
    } catch (e) {
      setPickErr(e.message || 'No se pudo agregar a telemetría.');
    } finally {
      setTelBusy(false);
    }
  }

  function confirmExtraDepAdd(selectedLines) {
    const main = selectedLines.find((l) => l.isMain) || selectedLines[0];
    const groupKey = `extra-${main?.catalogItemId || 'dep'}-${Date.now()}`;
    const groupLabel = main?.descripcion || main?.codigo || 'Componente extra';
    const groupSort = maxGroupSort(lines) + 1;
    const rows = selectedLines.map((l) => ({
      catalogItemId: l.catalogItemId,
      codigo: l.codigo,
      descripcion: l.descripcion,
      unidad: l.unidad,
      tipo: l.tipo,
      unitPrice: l.unitPrice,
      qty: l.qty,
    }));
    if (appendExtraLines(rows, { groupKey, groupLabel, groupSort, warnDuplicates: true })) {
      setPendingExtraDep(null);
    }
  }

  function isFixedRequiredLine(l) {
    if (!l) return false;
    // Hojas de PF anidado: no se quitan a mano (usar Cambiar)
    if (String(l.componentGroupKey || '').startsWith('nested:')) return true;
    return l.depRole === 'FIXED' || (isBuilder && l.componentGroupKey === 'fixed');
  }

  function removeLine(key) {
    const target = lines.find((l, i) => lineKey(l, i) === key);
    if (isFixedRequiredLine(target)) {
      setPickErr('No se puede quitar un componente fijo obligatorio del conjunto.');
      return;
    }
    setPickErr(null);
    setLines((prev) => prev.filter((l, i) => lineKey(l, i) !== key));
  }

  function submit(e) {
    e.preventDefault();
    const selected = [];
    for (const l of lines) {
      if (l.included === false) continue;
      if (l.isNestedKit && l.nestedConfigured !== true) {
        setPickErr(`Configure el producto final anidado ${l.codigo || ''} para fijar su precio.`);
        return;
      }
      const q = parseFloat(String(l.qty).replace(',', '.'));
      if (!Number.isFinite(q) || q < 0.001) {
        setPickErr(`Cantidad inválida en ${l.codigo || 'dependencia'}.`);
        return;
      }
      selected.push({
        catalogItemId: l.catalogItemId,
        qty: q,
        componentGroupKey: l.componentGroupKey || 'template',
        componentGroupLabel: l.componentGroupLabel || null,
        componentGroupSort: Number(l.componentGroupSort) || 0,
        fromTemplate: l.fromTemplate === true,
        depRole: l.depRole || null,
        optionGroupKey: l.optionGroupKey || null,
        optionGroupLabel: l.optionGroupLabel || null,
        isNestedKit: false,
        nestedConfigured: (l.componentGroupKey || '').startsWith('nested:') || l.nestedConfigured === true,
        ...(hidePrices ? {} : { unitPrice: Number(l.unitPrice) }),
        included: true,
      });
    }
    if (selected.filter((l) => l.componentGroupKey !== 'telemetry').length < 1) {
      setPickErr('Seleccione al menos un componente del producto final.');
      return;
    }
    if (isBuilder) {
      const fixedRequired = (template.lines || []).filter(
        (l) =>
          !l.isNestedKit &&
          !(String(l.componentGroupKey || '').startsWith('nested:')) &&
          (l.depRole === 'FIXED' || l.componentGroupKey === 'fixed')
      );
      for (const f of fixedRequired) {
        if (!selected.some((s) => s.catalogItemId === f.catalogItemId)) {
          setPickErr(
            `El componente fijo ${f.codigo || ''} es obligatorio y no se puede quitar del conjunto.`
          );
          return;
        }
      }
      const nestedParentsNeeded = new Set();
      for (const l of template.lines || []) {
        if (l.isNestedKit && l.depRole === 'FIXED') nestedParentsNeeded.add(l.catalogItemId);
        if (l.nestedParentId && (l.nestedDefault || l.depRole === 'FIXED')) {
          nestedParentsNeeded.add(l.nestedParentId);
        }
      }
      for (const parentId of nestedParentsNeeded) {
        const covered = selected.some((s) => (s.componentGroupKey || '') === nestedGroupKey(parentId));
        if (!covered) {
          setPickErr('Configure el producto final anidado fijo para fijar su precio.');
          return;
        }
      }
      const groups = new Map();
      for (const l of lines) {
        if (l.depRole !== 'OPTION' || !l.optionGroupKey) continue;
        if (!groups.has(l.optionGroupKey)) groups.set(l.optionGroupKey, []);
        groups.get(l.optionGroupKey).push(l);
      }
      for (const [gKey, opts] of groups) {
        const sel = opts.filter((l) => {
          if (l.isNestedKit) {
            return selected.some((s) => (s.componentGroupKey || '') === `nested:${l.catalogItemId}`);
          }
          return l.included !== false;
        });
        // también contar hojas nested ya expandidas
        const nestedSel = opts.filter((o) =>
          selected.some((s) => (s.componentGroupKey || '') === `nested:${o.catalogItemId}`)
        );
        const count = new Set([
          ...sel.filter((l) => !l.isNestedKit).map((l) => l.catalogItemId),
          ...nestedSel.map((l) => l.catalogItemId),
        ]).size;
        if (count !== 1) {
          setPickErr(`Seleccione exactamente una opción en «${opts[0]?.optionGroupLabel || gKey}».`);
          return;
        }
      }
    }
    const label = instanceLabel.trim();
    if (!label) {
      setPickErr('Indique una etiqueta de instancia (zona).');
      return;
    }
    if (label.length > 50) {
      setPickErr('La etiqueta no puede superar 50 caracteres.');
      return;
    }
    const name = buildDisplayNameClient(kitBase, label);
    onConfirm({
      instanceLabel: label,
      displayName: name,
      qty: template.mainQty || 1,
      lines: telemetryOn ? selected : selected.filter((l) => l.componentGroupKey !== 'telemetry'),
      discountPct: discount,
      telemetryEnabled: telemetryOn,
      ...(hidePrices ? {} : { unitPrice: totalNet }),
    });
  }

  function setTelemetry(on) {
    if (!on && lines.some((l) => l.componentGroupKey === 'telemetry')) {
      const ok = window.confirm(
        'Se quitarán las líneas de telemetría de este conjunto. El resto del kit no cambia.'
      );
      if (!ok) return;
      setLines((prev) => prev.filter((l) => l.componentGroupKey !== 'telemetry'));
    }
    setTelemetryOn(on);
    setPickErr(null);
  }

  function nextTelemetrySort(prev, label) {
    const tel = prev.filter((l) => l.componentGroupKey === 'telemetry');
    const same = tel.find((l) => (l.componentGroupLabel || 'Telemetría') === label);
    if (same) return Number(same.componentGroupSort) || 1000;
    const max = tel.reduce((m, l) => Math.max(m, Number(l.componentGroupSort) || 0), 999);
    return max + 1;
  }

  const helpText = isBuilder
    ? editMode
      ? 'Modo configuración: los fijos van siempre; elija una opción por grupo. Un PF anidado debe configurarse para fijar precio.'
      : 'Modo configuración: equipos fijos incluidos; seleccione exactamente una opción por grupo. Configure PF anidados para obtener el precio.'
    : editMode
      ? hidePrices
        ? 'Edite sub-grupos y, si desea, un descuento % al conjunto. Abajo ve la vista consolidada del presupuesto.'
        : 'Edite cantidades y precios de cada componente. El descuento % aplica al total del conjunto (precio original tachado).'
      : hidePrices
        ? 'Marque al menos una dependencia, agregue extras y, si desea, un descuento % al conjunto.'
        : 'Marque al menos una dependencia, edite precios y, si aplica, un descuento % al conjunto.';

  return (
    <>
    <Modal
      wide
      panelClassName="modal-panel--kit"
      title={`${editMode ? 'Editar conjunto' : 'Producto final'} — ${template.descripcion}`}
      onClose={() => !busy && onClose()}
      footer={
        <>
          <button type="button" className="btn btn-ghost" disabled={busy} onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form={formId} className="btn btn-primary" disabled={busy}>
            {busy
              ? editMode
                ? 'Guardando…'
                : 'Agregando…'
              : editMode
                ? Number.isFinite(totalNet)
                  ? `Guardar cambios (${formatUsd(totalNet)})`
                  : 'Guardar cambios'
                : Number.isFinite(totalNet)
                  ? `Agregar conjunto (${formatUsd(totalNet)})`
                  : 'Agregar conjunto'}
          </button>
        </>
      }
    >
      <p className="muted mono" style={{ fontSize: 12, marginBottom: 12, lineHeight: 1.45 }}>
        {helpText}
        {hidePrices ? (
          <>
            {' '}
            Solo se muestra el <strong>precio total</strong> del conjunto (sin desglose por componente).
          </>
        ) : null}
      </p>
      {hidePrices && Number.isFinite(totalNet) && (
        <p className="mono" style={{ fontSize: 13, marginBottom: 10, color: 'var(--cyan)' }}>
          Total del conjunto: {formatUsd(totalNet)}
          {discountPct > 0 ? ` (con ${discountPct}% desc.)` : ''}
        </p>
      )}
      {nestedDefaultsAsk && (
        <div
          className="banner"
          style={{
            marginBottom: 12,
            display: 'flex',
            flexWrap: 'wrap',
            alignItems: 'center',
            gap: 10,
            borderColor: 'rgba(206, 147, 216, 0.45)',
            background: 'rgba(168, 85, 247, 0.08)',
          }}
          role="status"
        >
          <p className="mono" style={{ margin: 0, flex: '1 1 220px', fontSize: 12, lineHeight: 1.45 }}>
            Este conjunto incluye productos finales anidados con su{' '}
            <strong style={{ color: 'var(--violet)' }}>configuración predeterminada</strong>. ¿La deja así o la
            modifica ahora? (también puede usar «Cambiar» en cada bloque anidado).
          </p>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button type="button" className="btn btn-ghost mono" style={{ fontSize: 11 }} onClick={acceptNestedDefaults}>
              Usar predeterminados
            </button>
            <button type="button" className="btn btn-primary mono" style={{ fontSize: 11 }} onClick={modifyNestedDefaults}>
              Modificar…
            </button>
          </div>
        </div>
      )}
      {!hidePrices && template.unitPriceMin != null && template.unitPriceMax != null && (
        <p className="mono" style={{ fontSize: 12, marginBottom: 10, color: 'var(--cyan)' }}>
          Rango de catálogo:{' '}
          {Number(template.unitPriceMin) === Number(template.unitPriceMax)
            ? formatUsd(template.unitPriceMax)
            : `${formatUsd(template.unitPriceMin)} – ${formatUsd(template.unitPriceMax)}`}
        </p>
      )}
      <div className="stack-form" style={{ marginBottom: 14 }}>
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label>
            <span className="fg-lbl">Etiqueta instancia (zona)</span>
            <input
              className="form-input mono"
              value={instanceLabel}
              disabled={busy}
              maxLength={50}
              placeholder="ZONA 1, Bodega A, Sala fría…"
              onChange={(e) => {
                setPickErr(null);
                setInstanceLabel(e.target.value);
              }}
            />
          </label>
          <label>
            <span className="fg-lbl">Nombre en presupuesto</span>
            <input
              className="form-input"
              value={displayName}
              disabled
              readOnly
              title="Se genera como: etiqueta — nombre del producto final"
            />
          </label>
        </div>
      </div>
      {pickErr && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {pickErr}
        </div>
      )}
      <form id={formId} onSubmit={submit}>
        {lines.length > 0 && !isBuilder && (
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
                <th style={{ width: 36 }} title="Incluir dependencia">
                  +
                </th>
                <th>Código</th>
                <th>Descripción</th>
                <th className="num">Cant.</th>
                {!hidePrices && <th className="num">P. unit.</th>}
                {!hidePrices && <th className="num">Subtotal</th>}
                <th style={{ width: 36 }} />
              </tr>
            </thead>
            <tbody>
              <tr className="catalog-dep-row--main">
                <td>
                  <input
                    type="checkbox"
                    checked
                    disabled
                    title="Producto final (siempre incluido)"
                  />
                </td>
                <td className="mono">
                  {template.codigo}
                  <span className="tag tag--ok" style={{ marginLeft: 6, fontSize: 9 }}>
                    principal
                  </span>
                </td>
                <td>{template.descripcion}</td>
                <td className="num mono">{template.mainQty || 1}</td>
                {!hidePrices && <td className="num mono">—</td>}
                {!hidePrices && <td className="num mono">—</td>}
                <td />
              </tr>
              {lines.map((l, idx) => {
                const sub = (Number(l.qty) || 0) * (Number(l.unitPrice) || 0);
                const groupSort = Number(l.componentGroupSort) || 0;
                const subClass =
                  groupSort > 0 ? ` kit-modal-sub-${((groupSort - 1) % 4) + 1}` : '';
                const key = lineKey(l, idx);
                const prev = idx > 0 ? lines[idx - 1] : null;
                const groupSig = `${l.componentGroupKey || 'template'}::${groupSort}`;
                const prevSig = prev
                  ? `${prev.componentGroupKey || 'template'}::${Number(prev.componentGroupSort) || 0}`
                  : null;
                const showGroupHdr = groupSort > 0 && groupSig !== prevSig;
                return (
                  <Fragment key={key}>
                    {showGroupHdr && (
                      <tr className={`kit-modal-group-hdr${subClass}`}>
                        <td colSpan={hidePrices ? 5 : 7}>
                          <div className="kit-modal-group-hdr__row">
                            <span>{l.componentGroupLabel || `Sub-grupo ${groupSort}`}</span>
                            {String(l.componentGroupKey || '').startsWith('nested:') && (
                              <span className="kit-modal-group-hdr__actions">
                                {l.nestedDefault === true && (
                                  <span className="tag" style={{ fontSize: 9 }} title="Configuración predeterminada">
                                    predeterminado
                                  </span>
                                )}
                                {!hidePrices && (
                                  <span className="mono" style={{ fontSize: 11, color: 'var(--cyan)' }}>
                                    {formatUsd(
                                      lines
                                        .filter(
                                          (x) =>
                                            (x.componentGroupKey || '') === l.componentGroupKey &&
                                            x.included !== false
                                        )
                                        .reduce(
                                          (s, x) => s + Number(x.qty) * Number(x.unitPrice),
                                          0
                                        )
                                    )}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-ghost mono"
                                  style={{ fontSize: 10 }}
                                  disabled={busy || nestedBusy}
                                  onClick={() =>
                                    openNestedChange(
                                      l.nestedParentId ||
                                        String(l.componentGroupKey || '').replace(/^nested:/, '')
                                    )
                                  }
                                >
                                  {nestedBusy ? '…' : 'Cambiar'}
                                </button>
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                    <tr className={(l.included === false ? 'kit-line--off' : '') + subClass}>
                      <td>
                        {isBuilder && l.depRole === 'FIXED' ? (
                          <input type="checkbox" checked disabled title="Componente fijo" />
                        ) : isBuilder && l.depRole === 'OPTION' && l.optionGroupKey ? (
                          <input
                            type="radio"
                            name={`kit-opt-${l.optionGroupKey}`}
                            checked={l.included !== false}
                            disabled={busy || nestedBusy}
                            onChange={() => toggleLine(key)}
                            title="Elegir esta opción"
                          />
                        ) : (
                          <input
                            type="checkbox"
                            checked={l.included !== false}
                            disabled={busy || nestedBusy}
                            onChange={() => toggleLine(key)}
                            title="Incluir dependencia"
                          />
                        )}
                      </td>
                      <td className="mono">
                        {l.codigo}
                        {l.isNestedKit ? (
                          <span className="tag" style={{ marginLeft: 6, fontSize: 9, borderColor: 'var(--violet)', color: 'var(--violet)' }}>
                            PF
                          </span>
                        ) : null}
                        {l.depRole === 'FIXED' ? (
                          <span className="tag tag--ok" style={{ marginLeft: 6, fontSize: 9 }}>
                            fijo
                          </span>
                        ) : null}
                      </td>
                      <td>
                        {l.descripcion}
                        {l.isNestedKit && (
                          <button
                            type="button"
                            className="btn btn-ghost mono"
                            style={{ fontSize: 10, marginLeft: 8 }}
                            disabled={busy || nestedBusy}
                            onClick={() => openNestedConfig(l, key)}
                          >
                            {nestedBusy ? '…' : 'Configurar'}
                          </button>
                        )}
                      </td>
                      <td className="num">
                        <input
                          type="number"
                          min="0.001"
                          step="any"
                          className="form-input table-input mono"
                          style={{ width: 72 }}
                          value={l.qty}
                          disabled={busy || l.included === false}
                          onChange={(e) => setLineQty(key, e.target.value)}
                        />
                      </td>
                      {!hidePrices && (
                        <td className="num">
                          <input
                            type="number"
                            min="0"
                            step="0.01"
                            className="form-input table-input mono"
                            style={{ width: 96 }}
                            value={l.unitPrice}
                            disabled={busy || l.included === false}
                            aria-label={`Precio unitario ${l.codigo || ''}`}
                            onChange={(e) => setLinePrice(key, e.target.value)}
                          />
                        </td>
                      )}
                      {!hidePrices && (
                        <td className="num mono">{l.included !== false ? formatUsd(sub) : '—'}</td>
                      )}
                      <td>
                        {isFixedRequiredLine(l) ? (
                          <span className="muted mono" style={{ fontSize: 10 }} title="Componente fijo obligatorio">
                            fijo
                          </span>
                        ) : (editMode || !l.fromTemplate) ? (
                          <button
                            type="button"
                            className="btn btn-ghost btn-icon"
                            disabled={busy}
                            title="Quitar del conjunto"
                            onClick={() => removeLine(key)}
                          >
                            ×
                          </button>
                        ) : null}
                      </td>
                    </tr>
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
        <div className="kit-discount-row" style={{ marginTop: 14, display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
          <label>
            <span className="fg-lbl">Descuento del conjunto (%)</span>
            <input
              type="number"
              min="0"
              max="100"
              step="0.5"
              className="form-input mono"
              disabled={busy}
              value={discountPct}
              onChange={(e) => setDiscountPct(e.target.value)}
            />
          </label>
          {!hidePrices && (
            <div>
              <span className="fg-lbl">Total conjunto</span>
              <div className="mono" style={{ marginTop: 8 }}>
                {discount > 0 && (
                  <div className="budget-punit-official" title="Total antes del descuento del conjunto">
                    {formatUsd(total)}
                  </div>
                )}
                <strong>{formatUsd(totalNet)}</strong>
                {discount > 0 && (
                  <span className="muted" style={{ marginLeft: 8 }}>
                    −{discount.toFixed(1)}%
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
        {consolidatedPreview.length > 0 && (
          <div className="kit-modal-consolidated" style={{ marginTop: 14 }}>
            <span className="fg-lbl">Vista consolidada (presupuesto)</span>
            <div className="table-wrap" style={{ marginTop: 6 }}>
              <table className="data-table data-table--compact">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Descripción</th>
                    <th className="num">Cant.</th>
                  </tr>
                </thead>
                <tbody>
                  {consolidatedPreview.map((r) => (
                    <tr key={`${r.codigo}-${r.qty}`}>
                      <td className="mono">{r.codigo}</td>
                      <td>{r.descripcion}</td>
                      <td className="num mono">{r.qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
        <div className="kit-telemetry" style={{ marginTop: 14, padding: 10, border: '1px solid var(--border-dim)', borderRadius: 8 }}>
          <label className="chk-row">
            <input
              type="checkbox"
              checked={telemetryOn}
              disabled={busy || telBusy}
              onChange={(e) => setTelemetry(e.target.checked)}
            />
            <span>Tiene telemetría</span>
          </label>
          <p className="muted mono" style={{ fontSize: 11, margin: '6px 0 8px', lineHeight: 1.4 }}>
            Apagado por defecto. Al activarlo, las piezas van dentro de este conjunto, no como otra cotización.
          </p>
          {telemetryOn && (
            <div style={{ display: 'flex', gap: 8, alignItems: 'flex-end' }}>
              <label style={{ flex: 1 }}>
                <span className="fg-lbl">Agregar a telemetría</span>
                <SearchableSelect
                  className="form-input mono"
                  value={telItemId}
                  onChange={setTelItemId}
                  options={telemetryOptions}
                  placeholder="Insumo TEL, ítem habilitado o kit…"
                  emptyLabel="Sin ítems de telemetría"
                  disabled={busy || telBusy}
                />
              </label>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={busy || telBusy || !telItemId}
                onClick={addTelemetryItem}
              >
                {telBusy ? 'Cargando…' : '+ Telemetría'}
              </button>
            </div>
          )}
        </div>
        <div className="kit-instance-add" style={{ marginTop: 12, display: 'flex', gap: 8, alignItems: 'flex-end' }}>
          <label style={{ flex: 1 }}>
            <span className="fg-lbl">Agregar componente extra</span>
            <SearchableSelect
              className="form-input mono"
              value={addItemId}
              onChange={setAddItemId}
              options={addOptions}
              placeholder="Buscar ítem del catálogo…"
              emptyLabel="Sin ítems"
              disabled={busy}
            />
          </label>
          <button
            type="button"
            className="btn btn-ghost"
            disabled={busy || extraAddBusy || !addItemId}
            onClick={addExtraLine}
          >
            {extraAddBusy ? 'Cargando…' : '+ Agregar'}
          </button>
        </div>
      </form>
    </Modal>

      <CatalogDependencyAddModal
        open={!!pendingExtraDep}
        bundle={pendingExtraDep?.bundle}
        busy={false}
        hidePrices={hidePrices}
        onClose={() => setPendingExtraDep(null)}
        onConfirm={confirmExtraDepAdd}
      />

      {nestedPick && (
        <KitInstanceModal
          open={!!nestedPick}
          template={nestedPick.nestedTemplate}
          suggestedLabel={nestedPick.parentLine?.codigo || 'ANIDADO'}
          editMode={false}
          catalogItems={catalogItems}
          busy={false}
          hidePrices={hidePrices}
          onClose={() => setNestedPick(null)}
          onConfirm={applyNestedSelection}
          fetchDependencyBundle={fetchDependencyBundle}
          fetchKitTemplate={fetchKitTemplate}
        />
      )}
    </>
  );
}
