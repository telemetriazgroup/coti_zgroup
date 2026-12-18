import React, { useCallback, useEffect, useId, useMemo, useState, Fragment } from 'react';
import { api } from '../lib/api';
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

/** Cabecera de bloque anidado: código + descripción del PF (como se ve la opción en un grupo). */
function nestedGroupLabel(codigo, descripcion) {
  const code = String(codigo || '').trim();
  const desc = String(descripcion || '').trim();
  if (code && desc) return `Anidado — ${code} — ${desc}`;
  return `Anidado — ${code || desc || 'PF'}`;
}

function enrichLineFromCatalog(line, catalogItems) {
  if (!line) return line;
  const hit = (catalogItems || []).find((it) => it.id === line.catalogItemId);
  if (!hit) return line;
  return {
    ...line,
    codigo: line.codigo || hit.codigo || '',
    descripcion: line.descripcion || hit.descripcion || '',
    unidad: line.unidad || hit.unidad || 'UND',
    tipo: line.tipo || hit.tipo || 'ACTIVO',
    installFormsEnabled:
      line.installFormsEnabled === true || hit.installFormsEnabled === true,
  };
}

function installGroupKey(parentId) {
  return `install:${parentId}`;
}

/**
 * Sort del bloque Forma (NUMERIC en BD). Justo después del padre/anidado:
 * parentSort + 0.5. Si el bloque ya existe con otro sort, se reutiliza.
 */
function resolveInstallFormGroupSort(parentLine, allLines, gKey) {
  const parentSort = toGroupSort(parentLine?.componentGroupSort);
  const existing = (allLines || []).find((l) => (l.componentGroupKey || '') === gKey);
  const existingSort = existing != null ? toGroupSort(existing.componentGroupSort) : NaN;
  if (Number.isFinite(existingSort) && existingSort > 0 && existingSort !== parentSort) {
    return existingSort;
  }
  return roundGroupSort(parentSort + 0.5);
}

function groupKeyRank(key) {
  const k = String(key || '');
  if (k.startsWith('nested:')) return 1;
  if (k.startsWith('install:')) return 2;
  if (k === 'telemetry') return 9;
  return 0;
}

function isMultiOptionGroup(lineOrOpts) {
  if (Array.isArray(lineOrOpts)) {
    return lineOrOpts.some(
      (l) => String(l?.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI'
    );
  }
  return String(lineOrOpts?.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI';
}

/**
 * Como Editar ítem: opciones del grupo juntas,
 * y debajo los anidados de las opciones seleccionadas (1 o varias en multi).
 */
function sortKitModalLines(list) {
  const items = list || [];
  /** optionGroupKey → Set de catalogItemId seleccionados */
  const selectedByOpt = new Map();
  for (const l of items) {
    if (l.depRole !== 'OPTION' || !l.optionGroupKey || l.included === false) continue;
    if (!selectedByOpt.has(l.optionGroupKey)) selectedByOpt.set(l.optionGroupKey, new Set());
    selectedByOpt.get(l.optionGroupKey).add(l.catalogItemId);
  }
  const cluster = (l) => {
    const opt =
      l.depRole === 'OPTION' && l.optionGroupKey
        ? l.optionGroupKey
        : l.nestedParentOptionGroupKey || null;
    if (!opt || !selectedByOpt.has(opt)) return null;
    const selectedIds = selectedByOpt.get(opt);
    // band 0 = opciones del grupo; band 1 = anidados de las elegidas
    if (l.depRole === 'OPTION' && l.optionGroupKey === opt) {
      return {
        opt,
        band: 0,
        sub: Number(l.optionGroupSort) || 0,
        code: String(l.codigo || ''),
      };
    }
    if (!l.isNestedKit && l.nestedRootParentId && selectedIds.has(l.nestedRootParentId)) {
      return { opt, band: 1, sub: 0, code: String(l.nestedRootParentId || '') };
    }
    if (l.nestedParentOptionGroupKey === opt) {
      return {
        opt,
        band: 1,
        sub: 1,
        code: String(l.nestedRootParentId || l.nestedParentId || ''),
      };
    }
    return { opt, band: 2, sub: 0, code: '' };
  };
  return [...items].sort((a, b) => {
    const ga = toGroupSort(a.componentGroupSort);
    const gb = toGroupSort(b.componentGroupSort);
    if (Math.floor(ga) !== Math.floor(gb)) return Math.floor(ga) - Math.floor(gb);
    const ca = cluster(a);
    const cb = cluster(b);
    if (ca && cb && ca.opt === cb.opt) {
      if (ca.band !== cb.band) return ca.band - cb.band;
      if (ca.sub !== cb.sub) return ca.sub - cb.sub;
      if (ca.band === 0 && ca.code !== cb.code) {
        return ca.code.localeCompare(cb.code, 'es', { numeric: true });
      }
      if (ga !== gb) return ga - gb;
    } else if (ga !== gb) {
      return ga - gb;
    }
    const ra = groupKeyRank(a.componentGroupKey);
    const rb = groupKeyRank(b.componentGroupKey);
    if (ra !== rb) return ra - rb;
    const ka = String(a.componentGroupKey || '');
    const kb = String(b.componentGroupKey || '');
    if (ka !== kb) return ka.localeCompare(kb);
    return String(a.codigo || '').localeCompare(String(b.codigo || ''), 'es', { numeric: true });
  });
}

function toGroupSort(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return 0;
  return roundGroupSort(n);
}

function roundGroupSort(n) {
  return Math.round(Number(n) * 10000) / 10000;
}

function parseNestedGroupKey(key) {
  const k = String(key || '');
  if (!k.startsWith('nested:')) return null;
  const rest = k.slice('nested:'.length);
  if (rest.includes('/')) {
    const [rootId, nestId] = rest.split('/');
    return { rootId, nestId };
  }
  return { rootId: rest, nestId: rest };
}

/**
 * Embebe el hijo en el padre: jerarquía tipo índice.
 * Capítulos = PF opción (PF-0012); subcapítulos = PF internos (PF-0011); ítems locked.
 * Un solo sort por bloque (evita encabezados Anidado duplicados).
 */
function embedChildLinesForParentDisplay(childLines, outerLine, parentCodigo, parentDesc, groupSort) {
  const outerId = outerLine.catalogItemId;
  const selectedInnerPfs = (childLines || []).filter(
    (c) =>
      c &&
      c.isNestedKit === true &&
      c.included !== false &&
      (c.nestedBlockStub === true || c.nestedConfigured === true)
  );
  const sortByKey = new Map();
  let nextSort = roundGroupSort((Number(groupSort) || 0) + 0.01);
  const sortFor = (key) => {
    if (!sortByKey.has(key)) {
      sortByKey.set(key, nextSort);
      nextSort = roundGroupSort(nextSort + 0.01);
    }
    return sortByKey.get(key);
  };

  const out = [];
  for (const cl of childLines || []) {
    if (!cl || cl.included === false) continue;
    if (cl.isNestedKit) continue;

    const gKey = String(cl.componentGroupKey || '');
    let nestId = null;
    let nestCodigo = parentCodigo;
    let nestDesc = parentDesc;

    if (gKey.startsWith('nested:')) {
      const parsed = parseNestedGroupKey(gKey);
      nestId = cl.nestedParentId || parsed?.nestId || gKey.slice('nested:'.length);
      nestCodigo = cl.nestedParentCodigo || nestCodigo;
      nestDesc = cl.nestedParentDescripcion || nestDesc;
    } else if (cl.nestedParentId) {
      nestId = cl.nestedParentId;
      nestCodigo = cl.nestedParentCodigo || nestCodigo;
      nestDesc = cl.nestedParentDescripcion || nestDesc;
    } else if (cl.depRole === 'OPTION' && cl.optionGroupKey) {
      const inner = selectedInnerPfs.find((p) => p.optionGroupKey !== cl.optionGroupKey);
      nestId = inner?.catalogItemId || outerId;
      nestCodigo = inner?.codigo || parentCodigo;
      nestDesc = inner?.descripcion || parentDesc;
    } else {
      nestId = outerId;
      nestCodigo = parentCodigo;
      nestDesc = parentDesc;
    }

    const isDeeper = nestId && nestId !== outerId;
    // nested:PF-0012/PF-0011 → capítulo PF-0012, subcapítulo PF-0011
    const nestKey = isDeeper ? `nested:${outerId}/${nestId}` : `nested:${outerId}`;
    const nestLabel = isDeeper
      ? `Anidado — ${parentCodigo || 'PF'} › ${nestCodigo || 'PF'}${
          nestDesc ? ` — ${nestDesc}` : ''
        }`
      : nestedGroupLabel(nestCodigo, nestDesc);

    out.push({
      ...cl,
      depRole: 'FIXED',
      optionGroupKey: null,
      optionGroupLabel: null,
      isNestedKit: false,
      nestedConfigured: true,
      nestedBlockStub: false,
      nestedDefault: cl.nestedDefault === true || cl.fromDefault === true,
      nestedRootParentId: outerId,
      nestedRootParentCodigo: parentCodigo || null,
      nestedRootParentDescripcion: parentDesc || null,
      nestedParentOptionGroupKey: outerLine.optionGroupKey || null,
      nestedParentId: nestId,
      nestedParentCodigo: nestCodigo || null,
      nestedParentDescripcion: nestDesc || null,
      componentGroupKey: nestKey,
      componentGroupLabel: nestLabel,
      componentGroupSort: sortFor(nestKey),
      nestedDepth: isDeeper ? 2 : 1,
    });
  }
  return out;
}

/** Un solo bloque «Telemetría» en el modal (mismo sort para todas las líneas TEL). */
const TELEMETRY_GROUP_SORT = 1000;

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
  /** Ruta de anidación: [{ codigo, descripcion }] del más externo al padre inmediato */
  nestPath = null,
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
  const [telBusy, setTelBusy] = useState(false);
  /** Panel configurador plantilla telemetría (alta o editar). */
  const [telConfigOpen, setTelConfigOpen] = useState(false);
  const [telTemplate, setTelTemplate] = useState(null);
  /** optionGroupKey → catalogItemId elegido */
  const [telSelections, setTelSelections] = useState({});
  const [nestedPick, setNestedPick] = useState(null); // { parentKey, parentLine, nestedTemplate }
  const [nestedBusy, setNestedBusy] = useState(false);
  /** Alta: confirmar si se aceptan opciones predeterminadas de PF anidados o se modifican. */
  const [nestedDefaultsAsk, setNestedDefaultsAsk] = useState(false);
  /** catalogItemId → { forms, selectedFormId } cache para opciones con formas */
  const [installFormMeta, setInstallFormMeta] = useState({});
  /** Único por instancia: el footer usa form=… y dos modales abiertos no pueden compartir el mismo id. */
  const formId = useId();

  const kitBase = useMemo(() => kitBaseFromTemplate(template), [template]);
  const isBuilder = String(template?.kitConfigMode || 'LEGACY').toUpperCase() === 'BUILDER';

  /** Sustituye un PF anidado opaco por la plantilla del hijo (opciones + anidados). */
  const expandOpaqueNestedLine = useCallback(
    async (parentLine, parentKey, list) => {
      if (!fetchKitTemplate || !parentLine?.catalogItemId) return list;
      const rootKitId = template?.rootKitId || template?.catalogItemId || null;
      const raw = await fetchKitTemplate(parentLine.catalogItemId, Number(parentLine.qty) || 1, {
        expandNested: true,
        rootKitId,
      });
      const childLines = raw?.lines || [];
      if (!childLines.length) return list;
      const groupKey = `nested:${parentLine.catalogItemId}`;
      const parentCodigo = parentLine.codigo || raw.codigo || '';
      const parentDesc = parentLine.descripcion || raw.descripcion || raw.kitBaseDesc || '';
      const groupLabel = nestedGroupLabel(parentCodigo, parentDesc);
      const groupSort =
        Number(parentLine.componentGroupSort) ||
        list.reduce((m, l) => Math.max(m, Number(l.componentGroupSort) || 0), 0) + 1;
      const without = list.filter((l, i) => {
        const key =
          l.lineId != null
            ? `id:${l.lineId}`
            : `${l.catalogItemId}::${l.componentGroupKey || 'template'}::${l.componentGroupSort ?? 0}::${i}`;
        if (parentKey != null && key === parentKey) return false;
        if ((l.componentGroupKey || '') === groupKey) return false;
        if (l.nestedRootParentId === parentLine.catalogItemId) return false;
        if (l.catalogItemId === parentLine.catalogItemId && l.isNestedKit) return false;
        return true;
      });
      const isOptionNested = parentLine.depRole === 'OPTION' && parentLine.optionGroupKey;
      const stub = isOptionNested
        ? {
            catalogItemId: parentLine.catalogItemId,
            codigo: parentCodigo,
            descripcion: parentDesc,
            unidad: parentLine.unidad || 'UND',
            tipo: parentLine.tipo || 'ACTIVO',
            unitPrice: 0,
            qty: Number(parentLine.qty) || 1,
            included: true,
            fromTemplate: true,
            depRole: 'OPTION',
            optionGroupKey: parentLine.optionGroupKey,
            optionGroupLabel: parentLine.optionGroupLabel || null,
            optionGroupSort: Number(parentLine.optionGroupSort) || 0,
            isDefault: parentLine.isDefault === true,
            isNestedKit: true,
            nestedConfigured: true,
            nestedBlockStub: true,
            nestedDefault: true,
            componentGroupKey: parentLine.componentGroupKey || `opt:${parentLine.optionGroupKey}`,
            componentGroupLabel: parentLine.optionGroupLabel || parentLine.componentGroupLabel || null,
            componentGroupSort: groupSort,
          }
        : null;
      const enrichedChildren = childLines.map((l) => enrichLineFromCatalog(l, catalogItems));
      const expanded = embedChildLinesForParentDisplay(
        enrichedChildren,
        { ...parentLine, catalogItemId: parentLine.catalogItemId },
        parentCodigo,
        parentDesc,
        groupSort
      );
      return sortKitModalLines([...without, ...(stub ? [stub] : []), ...expanded]);
    },
    [fetchKitTemplate, template?.rootKitId, template?.catalogItemId, catalogItems]
  );

  useEffect(() => {
    if (open && template) {
      const mapped = [...(template.lines || [])].map((l) => {
        const enriched = enrichLineFromCatalog({ ...l }, catalogItems);
        const gKey = String(enriched.componentGroupKey || '');
        if (gKey === 'telemetry') {
          enriched.componentGroupKey = 'telemetry';
          enriched.componentGroupLabel = enriched.componentGroupLabel || 'Telemetría';
          enriched.componentGroupSort = TELEMETRY_GROUP_SORT;
        } else if (gKey.startsWith('nested:')) {
          const parentId = enriched.nestedParentId || gKey.slice('nested:'.length);
          const cat = (catalogItems || []).find((it) => it.id === parentId);
          const code = enriched.nestedParentCodigo || cat?.codigo || '';
          const desc = enriched.nestedParentDescripcion || cat?.descripcion || '';
          if (code || desc) {
            enriched.nestedParentCodigo = code || enriched.nestedParentCodigo || null;
            enriched.nestedParentDescripcion = desc || enriched.nestedParentDescripcion || null;
            enriched.componentGroupLabel = nestedGroupLabel(code, desc);
          }
          // Hojas anidadas nunca son radios de opción del padre BUILDER
          if (!enriched.isNestedKit) {
            enriched.depRole = 'FIXED';
            enriched.optionGroupKey = null;
            enriched.optionGroupLabel = null;
          }
        }
        return enriched;
      });
      // Forma: si chocaba con el sort del anidado, subir a padre+0.5 (NUMERIC en BD).
      const initLines = sortKitModalLines(
        mapped.map((l) => {
          const gKey = String(l.componentGroupKey || '');
          const own = toGroupSort(l.componentGroupSort);
          if (!gKey.startsWith('install:')) {
            return own === Number(l.componentGroupSort) ? l : { ...l, componentGroupSort: own };
          }
          const parentId = l.installParentId || gKey.slice('install:'.length);
          const parent = mapped.find(
            (p) => p.catalogItemId === parentId && !p.installParentId
          );
          const parentSort = toGroupSort(parent?.componentGroupSort);
          if (own === parentSort || own <= 0) {
            return { ...l, componentGroupSort: roundGroupSort(parentSort + 0.5) };
          }
          return { ...l, componentGroupSort: own };
        })
      );
      setLines(initLines);
      const initLabel =
        (editMode ? template.instanceLabel : suggestedLabel) || suggestedLabel || 'ZONA 1';
      setInstanceLabel(initLabel);
      setDisplayName(buildDisplayNameClient(kitBase, initLabel));
      setAddItemId('');
      setDiscountPct(Number(template.discountPct) > 0 ? Number(template.discountPct) : 0);
      const seeded = (template.lines || []).some((l) => l.componentGroupKey === 'telemetry');
      setTelemetryOn(template.telemetryEnabled === true || seeded);
      setTelConfigOpen(false);
      setTelTemplate(null);
      setTelSelections({});
      setInstallFormMeta({});
      setPickErr(null);
      const hasNestedDefaults =
        template.nestedDefaultsApplied === true ||
        initLines.some((l) => l.nestedDefault === true);
      // En Cambiar anidado ya hay selección previa: no insistir con el banner de defaults
      setNestedDefaultsAsk(
        !editMode && hasNestedDefaults && template.suppressNestedDefaultsAsk !== true
      );

      // PF anidados opacos → expandir con defaults (no exigir «Configurar» para guardar)
      const opaque = initLines.filter(
        (l) => l.isNestedKit && l.included !== false && l.nestedConfigured !== true
      );
      // Opciones/fijos con formas: aplicar forma predeterminada si aún no hay deps de forma
      const needsForm = initLines.filter(
        (l) =>
          l.installFormsEnabled &&
          l.included !== false &&
          !l.installParentId &&
          !l.isNestedKit &&
          !initLines.some(
            (x) =>
              x.installParentId === l.catalogItemId ||
              (x.componentGroupKey || '') === `install:${l.catalogItemId}`
          )
      );
      if ((opaque.length && fetchKitTemplate) || (needsForm.length && fetchDependencyBundle)) {
        let cancelled = false;
        setNestedBusy(true);
        (async () => {
          try {
            let next = initLines;
            for (const parent of opaque) {
              if (cancelled) return;
              const gKey = `nested:${parent.catalogItemId}`;
              const alreadyExpanded = next.some(
                (l) => (l.componentGroupKey || '') === gKey && l.isNestedKit !== true
              );
              if (alreadyExpanded) {
                next = next.filter(
                  (l) => !(l.catalogItemId === parent.catalogItemId && l.isNestedKit)
                );
                continue;
              }
              next = await expandOpaqueNestedLine(parent, null, next);
            }
            for (const parent of needsForm) {
              if (cancelled) return;
              const formId =
                parent.installFormId ||
                parent.childInstallFormId ||
                (await ensureInstallFormsMeta(parent))?.selectedFormId;
              if (formId) {
                // applyInstallFormForParent usa setLines; aquí expandimos sobre `next`
                const bundle = await fetchDependencyBundle(parent.catalogItemId, Number(parent.qty) || 1, {
                  formId,
                  rootKitId: template?.rootKitId || template?.catalogItemId,
                });
                const gKey = installGroupKey(parent.catalogItemId);
                const formCode = bundle.selectedFormCode || '';
                const groupSort = resolveInstallFormGroupSort(parent, next, gKey);
                const deps = (bundle.lines || [])
                  .filter((l) => !l.isMain)
                  .map((l) => ({
                    catalogItemId: l.catalogItemId,
                    codigo: l.codigo,
                    descripcion: l.descripcion,
                    unidad: l.unidad,
                    tipo: l.tipo,
                    unitPrice: l.unitPrice,
                    qty: l.qty,
                    qtyPerMain: l.qtyPerMain,
                    included: true,
                    fromTemplate: true,
                    installParentId: parent.catalogItemId,
                    installFormId: formId,
                    componentGroupKey: gKey,
                    componentGroupLabel: `Forma ${formCode} — ${parent.codigo || ''}`,
                    componentGroupSort: groupSort,
                  }));
                next = sortKitModalLines(
                  next
                    .filter(
                      (l) =>
                        (l.componentGroupKey || '') !== gKey &&
                        l.installParentId !== parent.catalogItemId
                    )
                    .map((l) =>
                      l.catalogItemId === parent.catalogItemId && !l.installParentId
                        ? {
                            ...l,
                            included: true,
                            installFormId: formId,
                            installFormsEnabled: true,
                          }
                        : l
                    )
                    .concat(deps)
                );
                setInstallFormMeta((prev) => ({
                  ...prev,
                  [parent.catalogItemId]: {
                    forms: bundle.forms || prev[parent.catalogItemId]?.forms || [],
                    selectedFormId: formId,
                    formCode: bundle.selectedFormCode,
                    formLabel: bundle.selectedFormLabel,
                  },
                }));
              }
            }
            if (!cancelled) setLines(next);
          } catch {
            /* el usuario puede Configurar manualmente */
          } finally {
            if (!cancelled) setNestedBusy(false);
          }
        })();
        return () => {
          cancelled = true;
        };
      }
    } else {
      setNestedDefaultsAsk(false);
    }
  }, [
    open,
    template,
    suggestedLabel,
    editMode,
    kitBase,
    fetchKitTemplate,
    fetchDependencyBundle,
    expandOpaqueNestedLine,
    catalogItems,
  ]);

  useEffect(() => {
    if (!open || !template) return;
    setDisplayName(buildDisplayNameClient(kitBase, instanceLabel));
  }, [open, template, kitBase, instanceLabel]);

  const total = useMemo(() => {
    const included = lines.filter(
      (l) =>
        l.included !== false &&
        !l.nestedBlockStub &&
        !(l.isNestedKit && l.nestedConfigured) &&
        !(l.isNestedKit && l.depRole === 'OPTION')
    );
    return Math.round(included.reduce((s, l) => s + Number(l.qty) * Number(l.unitPrice), 0) * 100) / 100;
  }, [lines]);
  const discount = Math.min(100, Math.max(0, Number(discountPct) || 0));
  const totalNet = Math.round(total * (1 - discount / 100) * 100) / 100;

  const consolidatedPreview = useMemo(() => {
    const map = new Map();
    for (const l of lines) {
      if (l.included === false) continue;
      if (l.nestedBlockStub || l.isNestedKit) continue;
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

  const eligibleById = useMemo(() => {
    const m = new Map();
    for (const it of catalogItems || []) {
      if (it.telemetryEligible === true) m.set(it.id, true);
    }
    return m;
  }, [catalogItems]);

  const equivalentTelemetryQty = useMemo(() => {
    let n = 0;
    for (const l of lines) {
      if (l.included === false) continue;
      if ((l.componentGroupKey || '') === 'telemetry') continue;
      if (l.isNestedKit === true) continue;
      if (!eligibleById.get(l.catalogItemId)) continue;
      const q = Number(l.qty);
      if (Number.isFinite(q) && q > 0) n += q;
    }
    return Math.round(n * 1000) / 1000;
  }, [lines, eligibleById]);

  const hasTelemetryBlock = useMemo(
    () => lines.some((l) => (l.componentGroupKey || '') === 'telemetry' && l.included !== false),
    [lines]
  );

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
    // Si hay hojas previas, forzar selección del builder según esas hojas
    if (ids.size) {
      const byGroup = new Map();
      for (const l of lines) {
        if (l.depRole !== 'OPTION' || !l.optionGroupKey) continue;
        if (!byGroup.has(l.optionGroupKey)) byGroup.set(l.optionGroupKey, []);
        byGroup.get(l.optionGroupKey).push(l);
      }
      for (const opts of byGroup.values()) {
        if (isMultiOptionGroup(opts)) {
          for (const o of opts) {
            o.included = ids.has(o.catalogItemId);
          }
          continue;
        }
        const hit = opts.find((o) => ids.has(o.catalogItemId));
        for (const o of opts) {
          o.included = hit ? o.catalogItemId === hit.catalogItemId : o.included;
        }
      }
    }
    return {
      ...nestedTemplate,
      lines,
      expandNestedDefaults: false,
      suppressNestedDefaultsAsk: true,
    };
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
      // Expandir defaults de PF anidados internos (p.ej. PF-0010 dentro de PF-0025)
      // para no forzar «Configurar» si el usuario solo quiere ajustar opciones del padre.
      const raw = await fetchKitTemplate(parentLine.catalogItemId, Number(parentLine.qty) || 1, {
        expandNested: true,
        rootKitId,
      });
      if (!raw?.lines?.length) {
        setPickErr('El producto final anidado no tiene componentes configurables.');
        return;
      }
      let nestedTemplate = {
        ...raw,
        rootKitId: raw.rootKitId || rootKitId,
        // Al abrir desde Cambiar/Configurar, mantener selección existente sin banner
        suppressNestedDefaultsAsk: true,
      };
      if (hydrateFromLines) {
        const pid = parentLine.catalogItemId;
        const leafIds = lines
          .filter((l) => {
            if (l.included === false || l.isNestedKit) return false;
            if (l.nestedParentId === pid) return true;
            if (l.nestedRootParentId === pid) return true;
            const g = String(l.componentGroupKey || '');
            if (g === nestedGroupKey(pid)) return true;
            if (g.startsWith(`nested:${pid}/`)) return true;
            if (g.endsWith(`/${pid}`)) return true;
            return false;
          })
          .map((l) => l.catalogItemId);
        nestedTemplate = hydrateNestedTemplate(nestedTemplate, leafIds);
      }
      setNestedPick({
        parentKey: parentKey || null,
        parentLine,
        nestedTemplate,
        displayRoot: parentLine.displayRoot || null,
      });
    } catch (e) {
      setPickErr(e.message || 'No se pudo abrir el producto final anidado.');
    } finally {
      setNestedBusy(false);
    }
  }

  function openNestedChange(nestedParentId) {
    const stub = lines.find((l) => l.isNestedKit && l.catalogItemId === nestedParentId);
    const sample = lines.find(
      (l) =>
        l.nestedParentId === nestedParentId ||
        l.nestedRootParentId === nestedParentId ||
        (l.componentGroupKey || '') === nestedGroupKey(nestedParentId) ||
        String(l.componentGroupKey || '').includes(`/${nestedParentId}`)
    );
    const cat = (catalogItems || []).find((it) => it.id === nestedParentId);
    const fromLabel = String(sample?.componentGroupLabel || '').replace(/^Anidado — /, '');
    const labelParts = fromLabel.split(/\s+—\s+/);
    const codigo =
      stub?.codigo ||
      sample?.nestedParentCodigo ||
      (sample?.nestedRootParentId === nestedParentId ? sample?.nestedRootParentCodigo : null) ||
      cat?.codigo ||
      labelParts[0] ||
      '';
    const descripcion =
      stub?.descripcion ||
      sample?.nestedParentDescripcion ||
      (sample?.nestedRootParentId === nestedParentId ? sample?.nestedRootParentDescripcion : null) ||
      cat?.descripcion ||
      (labelParts.length > 1 ? labelParts.slice(1).join(' — ') : '') ||
      '';
    // Solo el stub de radio del nivel actual es OPTION; un PF interno (subcapítulo) es FIXED aquí.
    const isOptionStub = Boolean(stub && stub.depRole === 'OPTION' && stub.isNestedKit);
    // Si editamos un subcapítulo, conservar el capítulo raíz (p.ej. PF-0012 › PF-0011).
    const rootId = sample?.nestedRootParentId;
    const displayRoot =
      rootId && rootId !== nestedParentId
        ? {
            id: rootId,
            codigo: sample.nestedRootParentCodigo || '',
            descripcion: sample.nestedRootParentDescripcion || '',
            optionGroupKey: sample.nestedParentOptionGroupKey || stub?.optionGroupKey || null,
            componentGroupSort: Number(sample.componentGroupSort) || 0,
          }
        : null;
    const parentLine = {
      catalogItemId: nestedParentId,
      codigo,
      descripcion,
      qty: Number(stub?.qty) || 1,
      depRole: isOptionStub ? 'OPTION' : 'FIXED',
      optionGroupKey: isOptionStub ? stub.optionGroupKey : null,
      optionGroupLabel: isOptionStub ? stub.optionGroupLabel || null : null,
      componentGroupKey: stub?.componentGroupKey || null,
      componentGroupSort: Number(stub?.componentGroupSort || sample?.componentGroupSort) || 0,
      displayRoot,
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
    const { parentKey, parentLine, nestedTemplate, displayRoot } = nestedPick;
    const nestedLines = (payload.lines || []).filter((l) => l.included !== false);
    if (!nestedLines.length) {
      setPickErr('Seleccione al menos un componente del producto final anidado.');
      return;
    }
    const nestId = parentLine.catalogItemId;
    const parentCodigo = parentLine.codigo || nestedTemplate?.codigo || '';
    const parentDesc =
      parentLine.descripcion || nestedTemplate?.descripcion || nestedTemplate?.kitBaseDesc || '';
    const groupSort =
      Number(displayRoot?.componentGroupSort || parentLine.componentGroupSort) ||
      maxGroupSort(lines) + 1;
    setLines((prev) => {
      const withoutParentAndOldNested = prev.filter((l, i) => {
        if (parentKey != null && lineKey(l, i) === parentKey) return false;
        if (l.catalogItemId === nestId && l.isNestedKit) return false;
        // Quitar hojas del PF que se está reconfigurando (capítulo o subcapítulo)
        if (l.nestedRootParentId === nestId) return false;
        if (l.nestedParentId === nestId) return false;
        const g = String(l.componentGroupKey || '');
        if (g === nestedGroupKey(nestId)) return false;
        if (g.startsWith(`nested:${nestId}/`)) return false;
        if (g.endsWith(`/${nestId}`)) return false;
        return true;
      });
      const isOptionNested = parentLine.depRole === 'OPTION' && parentLine.optionGroupKey;
      const stub = isOptionNested
        ? {
            catalogItemId: nestId,
            codigo: parentCodigo,
            descripcion: parentDesc,
            unidad: parentLine.unidad || 'UND',
            tipo: parentLine.tipo || 'ACTIVO',
            unitPrice: 0,
            qty: Number(parentLine.qty) || 1,
            included: true,
            fromTemplate: true,
            depRole: 'OPTION',
            optionGroupKey: parentLine.optionGroupKey,
            optionGroupLabel: parentLine.optionGroupLabel || null,
            isNestedKit: true,
            nestedConfigured: true,
            nestedBlockStub: true,
            nestedDefault: false,
            componentGroupKey: parentLine.componentGroupKey || `opt:${parentLine.optionGroupKey}`,
            componentGroupLabel: parentLine.optionGroupLabel || null,
            componentGroupSort: groupSort,
          }
        : null;

      // Capítulo raíz (p.ej. PF-0012) vs PF editado (puede ser el mismo o un subcapítulo)
      const rootId = displayRoot?.id || nestId;
      const rootCodigo = displayRoot?.codigo || parentCodigo;
      const rootDesc = displayRoot?.descripcion || parentDesc;
      const rootOptKey = displayRoot?.optionGroupKey || parentLine.optionGroupKey || null;
      const outerLine = {
        catalogItemId: rootId,
        optionGroupKey: rootOptKey,
      };
      let expanded = embedChildLinesForParentDisplay(
        nestedLines.map((l) => enrichLineFromCatalog(l, catalogItems)),
        outerLine,
        rootCodigo,
        rootDesc,
        groupSort
      );
      // Si editamos un subcapítulo, forzar que las hojas cuelguen de ese PF bajo el capítulo
      if (displayRoot?.id && displayRoot.id !== nestId) {
        const nestKey = `nested:${rootId}/${nestId}`;
        const nestLabel = `Anidado — ${rootCodigo || 'PF'} › ${parentCodigo || 'PF'}${
          parentDesc ? ` — ${parentDesc}` : ''
        }`;
        expanded = expanded.map((cl) => ({
          ...cl,
          nestedRootParentId: rootId,
          nestedRootParentCodigo: rootCodigo || null,
          nestedRootParentDescripcion: rootDesc || null,
          nestedParentOptionGroupKey: rootOptKey,
          nestedParentId: nestId,
          nestedParentCodigo: parentCodigo || null,
          nestedParentDescripcion: parentDesc || null,
          componentGroupKey: nestKey,
          componentGroupLabel: nestLabel,
          componentGroupSort: roundGroupSort(groupSort + 0.01),
          nestedDepth: 2,
        }));
      }

      const optGroup = isOptionNested ? parentLine.optionGroupKey : null;
      const cleaned = withoutParentAndOldNested.filter((l) => {
        if (!optGroup) return true;
        if (l.depRole === 'OPTION' && l.optionGroupKey === optGroup && l.isNestedKit) {
          return l.catalogItemId === nestId;
        }
        if (l.nestedRootParentId && l.nestedParentOptionGroupKey === optGroup) {
          return l.nestedRootParentId === nestId;
        }
        return true;
      });
      const siblingRows = [];
      if (optGroup) {
        for (const l of template?.lines || []) {
          if (l.depRole !== 'OPTION' || l.optionGroupKey !== optGroup) continue;
          if (l.catalogItemId === nestId) continue;
          if (cleaned.some((x) => x.catalogItemId === l.catalogItemId && x.isNestedKit)) continue;
          siblingRows.push({
            ...l,
            included: false,
            isNestedKit: true,
            nestedConfigured: false,
            nestedBlockStub: false,
          });
        }
      }
      return sortKitModalLines([
        ...cleaned,
        ...(stub ? [stub] : []),
        ...expanded,
        ...siblingRows,
      ]);
    });
    setNestedPick(null);
    setPickErr(null);
  }

  async function applyInstallFormForParent(parentLine, formId) {
    if (!fetchDependencyBundle || !parentLine?.catalogItemId || !formId) return;
    const parentId = parentLine.catalogItemId;
    const gKey = installGroupKey(parentId);
    const parentQty = Math.max(0.001, Number(parentLine.qty) || 1);
    try {
      setNestedBusy(true);
      const bundle = await fetchDependencyBundle(parentId, parentQty, {
        formId,
        rootKitId: template?.rootKitId || template?.catalogItemId,
      });
      setInstallFormMeta((prev) => ({
        ...prev,
        [parentId]: {
          forms: bundle.forms || prev[parentId]?.forms || [],
          selectedFormId: formId,
          formCode: bundle.selectedFormCode,
          formLabel: bundle.selectedFormLabel,
        },
      }));
      const deps = (bundle.lines || []).filter((l) => !l.isMain);
      const formCode = bundle.selectedFormCode || '';
      setLines((prev) => {
        const groupSort = resolveInstallFormGroupSort(parentLine, prev, gKey);
        const expanded = deps.map((l) => ({
          catalogItemId: l.catalogItemId,
          codigo: l.codigo,
          descripcion: l.descripcion,
          unidad: l.unidad,
          tipo: l.tipo,
          unitPrice: l.unitPrice,
          qty: l.qty,
          qtyPerMain: l.qtyPerMain,
          included: true,
          fromTemplate: false,
          installParentId: parentId,
          installFormId: formId,
          componentGroupKey: gKey,
          componentGroupLabel: `Forma ${formCode} — ${parentLine.codigo || ''}`,
          componentGroupSort: groupSort,
        }));
        const without = prev.filter(
          (l) =>
            (l.componentGroupKey || '') !== gKey && l.installParentId !== parentId
        );
        const parentKept = prev
          .filter((l) => l.catalogItemId === parentId && !l.installParentId)
          .map((l) => ({
            ...l,
            included: true,
            installFormId: formId,
            installFormsEnabled: true,
          }));
        const others = without.filter(
          (l) => !(l.catalogItemId === parentId && !l.installParentId)
        );
        return sortKitModalLines([
          ...others,
          ...(parentKept.length
            ? parentKept
            : [
                {
                  ...parentLine,
                  included: true,
                  installFormId: formId,
                  installFormsEnabled: true,
                },
              ]),
          ...expanded,
        ]);
      });
      setPickErr(null);
    } catch (e) {
      setPickErr(e.message || 'No se pudo cargar la forma de instalación');
    } finally {
      setNestedBusy(false);
    }
  }

  async function ensureInstallFormsMeta(parentLine) {
    const parentId = parentLine.catalogItemId;
    if (installFormMeta[parentId]?.forms?.length) {
      const prefer =
        parentLine.installFormId ||
        parentLine.childInstallFormId ||
        installFormMeta[parentId].selectedFormId;
      if (prefer && prefer !== installFormMeta[parentId].selectedFormId) {
        const next = { ...installFormMeta[parentId], selectedFormId: prefer };
        setInstallFormMeta((prev) => ({ ...prev, [parentId]: next }));
        return next;
      }
      return installFormMeta[parentId];
    }
    if (!fetchDependencyBundle) return null;
    const preferForm =
      parentLine.installFormId || parentLine.childInstallFormId || null;
    const bundle = await fetchDependencyBundle(parentId, Number(parentLine.qty) || 1, {
      formId: preferForm,
      rootKitId: template?.rootKitId || template?.catalogItemId,
    });
    const meta = {
      forms: bundle.forms || [],
      selectedFormId:
        preferForm ||
        bundle.selectedFormId ||
        bundle.defaultFormId ||
        bundle.forms?.[0]?.id,
      formCode: bundle.selectedFormCode,
      formLabel: bundle.selectedFormLabel,
    };
    setInstallFormMeta((prev) => ({ ...prev, [parentId]: meta }));
    return meta;
  }

  function toggleLine(key) {
    setPickErr(null);
    const target = lines.find((l, i) => lineKey(l, i) === key);
    if (target?.depRole === 'FIXED' && isBuilder) return;
    // Hojas de bloque anidado: no se marcan/desmarcan a mano
    if (String(target?.componentGroupKey || '').startsWith('nested:') && !target?.isNestedKit) {
      return;
    }
    if (target?.isNestedKit && target.included === false && !(isBuilder && target.depRole === 'OPTION')) {
      // Al incluir un PF anidado fijo, abrir configurador
      setLines((prev) =>
        prev.map((l, i) => (lineKey(l, i) === key ? { ...l, included: true } : l))
      );
      openNestedConfig(target, key);
      return;
    }
    if (isBuilder && target?.depRole === 'OPTION' && target.optionGroupKey) {
      const optGroup = target.optionGroupKey;
      const selectedId = target.catalogItemId;

      const optionMeta = [];
      const seenOpt = new Set();
      const pushOpt = (l) => {
        if (!l?.catalogItemId || seenOpt.has(l.catalogItemId)) return;
        if (l.depRole !== 'OPTION' || l.optionGroupKey !== optGroup) return;
        seenOpt.add(l.catalogItemId);
        optionMeta.push(l);
      };
      for (const l of lines) pushOpt(l);
      for (const l of template?.lines || []) pushOpt(l);

      const multi = isMultiOptionGroup(target) || isMultiOptionGroup(optionMeta);
      const nestedOptionIds = new Set(
        optionMeta.filter((l) => l.isNestedKit === true).map((l) => l.catalogItemId)
      );
      const groupHasNestedPf = nestedOptionIds.size > 0 || target.isNestedKit === true;
      const turningOn = multi ? target.included === false : true;

      function belongsToOptionTree(l, optionId) {
        if (l.nestedRootParentId === optionId || l.nestedParentId === optionId) return true;
        const gKey = String(l.componentGroupKey || '');
        if (gKey.startsWith('nested:')) {
          const parsed = parseNestedGroupKey(gKey);
          if (parsed?.rootId === optionId || parsed?.nestId === optionId) return true;
        }
        if (l.installParentId === optionId) return true;
        return false;
      }

      // MULTI hoja: checkbox 0..N
      if (multi && !groupHasNestedPf) {
        setLines((prev) =>
          sortKitModalLines(
            prev
              .map((l) => {
                if (l.optionGroupKey === optGroup && l.depRole === 'OPTION' && l.catalogItemId === selectedId) {
                  return { ...l, included: turningOn };
                }
                if (!turningOn && l.installParentId === selectedId) return null;
                return l;
              })
              .filter(Boolean)
          )
        );
        if (turningOn && target.installFormsEnabled) {
          (async () => {
            const meta = await ensureInstallFormsMeta({ ...target, included: true });
            const formId = meta?.selectedFormId;
            if (formId) await applyInstallFormForParent({ ...target, included: true }, formId);
          })();
        }
        return;
      }

      // MULTI PF anidados: varios stubs nested a la vez
      if (multi && groupHasNestedPf) {
        if (!turningOn) {
          const cleared = lines
            .map((l) => {
              if (l.optionGroupKey === optGroup && l.depRole === 'OPTION' && l.catalogItemId === selectedId) {
                return {
                  ...l,
                  included: false,
                  nestedConfigured: false,
                  nestedBlockStub: false,
                  nestedDefault: false,
                };
              }
              return l;
            })
            .filter((l) => !belongsToOptionTree(l, selectedId) || (l.catalogItemId === selectedId && l.isNestedKit));
          setLines(sortKitModalLines(cleared));
          return;
        }

        const switched = lines.map((l) => {
          if (l.optionGroupKey === optGroup && l.depRole === 'OPTION' && l.catalogItemId === selectedId) {
            return { ...l, included: true };
          }
          return l;
        });

        let withSiblings = switched;
        for (const opt of optionMeta) {
          if (!opt.isNestedKit) continue;
          const hasRow = withSiblings.some(
            (l) => l.catalogItemId === opt.catalogItemId && l.isNestedKit
          );
          if (hasRow) continue;
          withSiblings = [
            ...withSiblings,
            {
              ...opt,
              included: false,
              isNestedKit: true,
              nestedConfigured: false,
              nestedBlockStub: false,
              unitPrice: Number(opt.unitPrice) || 0,
            },
          ];
        }

        if (target.isNestedKit) {
          (async () => {
            try {
              setNestedBusy(true);
              const expanded = await expandOpaqueNestedLine(
                { ...target, included: true, nestedConfigured: false, nestedBlockStub: false },
                key,
                withSiblings
              );
              setLines(expanded);
            } catch (e) {
              setPickErr(e.message || 'No se pudo cargar la opción del producto final.');
              setLines(sortKitModalLines(withSiblings));
            } finally {
              setNestedBusy(false);
            }
          })();
          return;
        }
        setLines(sortKitModalLines(withSiblings));
        if (target.installFormsEnabled) {
          (async () => {
            const meta = await ensureInstallFormsMeta({ ...target, included: true });
            const formId = meta?.selectedFormId;
            if (formId) await applyInstallFormForParent({ ...target, included: true }, formId);
          })();
        }
        return;
      }

      // SINGLE hoja (TE-*): radio, sin inventar filas PF
      if (!groupHasNestedPf) {
        setLines((prev) =>
          sortKitModalLines(
            prev
              .map((l) => {
                if (l.optionGroupKey === optGroup && l.depRole === 'OPTION') {
                  return { ...l, included: l.catalogItemId === selectedId };
                }
                if (
                  l.installParentId &&
                  optGroup &&
                  prev.some(
                    (p) =>
                      p.optionGroupKey === optGroup &&
                      p.catalogItemId === l.installParentId &&
                      p.catalogItemId !== selectedId
                  )
                ) {
                  return null;
                }
                return l;
              })
              .filter(Boolean)
          )
        );
        if (target.installFormsEnabled) {
          (async () => {
            const meta = await ensureInstallFormsMeta({ ...target, included: true });
            const formId = meta?.selectedFormId;
            if (formId) await applyInstallFormForParent({ ...target, included: true }, formId);
          })();
        }
        return;
      }

      const switched = lines
        .map((l) => {
          if (l.optionGroupKey === optGroup && l.depRole === 'OPTION' && l.isNestedKit) {
            const on = l.catalogItemId === selectedId;
            return {
              ...l,
              included: on,
              ...(on
                ? {}
                : { nestedConfigured: false, nestedBlockStub: false, nestedDefault: false }),
            };
          }
          if (l.optionGroupKey === optGroup && l.depRole === 'OPTION' && !l.isNestedKit) {
            return { ...l, included: l.catalogItemId === selectedId };
          }
          if (
            l.installParentId &&
            optGroup &&
            lines.some(
              (p) =>
                p.optionGroupKey === optGroup &&
                p.catalogItemId === l.installParentId &&
                p.catalogItemId !== selectedId
            )
          ) {
            return null;
          }
          return l;
        })
        .filter(Boolean)
        .filter((l) => {
          if (l.nestedRootParentId && nestedOptionIds.has(l.nestedRootParentId)) {
            return l.nestedRootParentId === selectedId;
          }
          const gKey = String(l.componentGroupKey || '');
          if (gKey.startsWith('nested:')) {
            const parsed = parseNestedGroupKey(gKey);
            const rootId = l.nestedRootParentId || parsed?.rootId;
            if (rootId && nestedOptionIds.has(rootId)) return rootId === selectedId;
            const parentId = l.nestedParentId || parsed?.nestId;
            if (parentId && nestedOptionIds.has(parentId)) return parentId === selectedId;
          }
          return true;
        });

      let withSiblings = switched;
      for (const opt of optionMeta) {
        if (!opt.isNestedKit) continue;
        if (opt.catalogItemId === selectedId) continue;
        const hasRow = withSiblings.some(
          (l) => l.catalogItemId === opt.catalogItemId && l.isNestedKit
        );
        if (hasRow) continue;
        withSiblings = [
          ...withSiblings,
          {
            ...opt,
            included: false,
            isNestedKit: true,
            nestedConfigured: false,
            nestedBlockStub: false,
            unitPrice: Number(opt.unitPrice) || 0,
          },
        ];
      }

      if (target.isNestedKit) {
        (async () => {
          try {
            setNestedBusy(true);
            const expanded = await expandOpaqueNestedLine(
              { ...target, included: true, nestedConfigured: false, nestedBlockStub: false },
              key,
              withSiblings
            );
            setLines(expanded);
          } catch (e) {
            setPickErr(e.message || 'No se pudo cargar la opción del producto final.');
            setLines(sortKitModalLines(withSiblings));
          } finally {
            setNestedBusy(false);
          }
        })();
        return;
      }
      setLines(sortKitModalLines(withSiblings));
      if (target.installFormsEnabled) {
        (async () => {
          const meta = await ensureInstallFormsMeta({ ...target, included: true });
          const formId = meta?.selectedFormId;
          if (formId) await applyInstallFormForParent({ ...target, included: true }, formId);
        })();
      }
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
      componentGroupSort: toGroupSort(l.componentGroupSort),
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
    const hasDeps =
      depCount > 0 ||
      it.hasDependencies === true ||
      it.installFormsEnabled === true;

    if (hasDeps && fetchDependencyBundle) {
      setExtraAddBusy(true);
      setPickErr(null);
      try {
        const bundle = await fetchDependencyBundle(it.id, 1, {
          rootKitId: template?.rootKitId || template?.catalogItemId,
        });
        const hasOptionalDeps =
          bundle?.installFormsEnabled === true ||
          (bundle?.lines || []).some((l) => !l.isMain);
        if (hasOptionalDeps) {
          setPendingExtraDep({ bundle, catalogItemId: it.id });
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

  async function openTelemetryConfigurator({ edit = false } = {}) {
    setTelBusy(true);
    setPickErr(null);
    try {
      const tpl = await api.get('/api/telemetry/template');
      if (!(tpl?.lines || []).length) {
        setPickErr(
          'No hay plantilla de telemetría. Un administrador debe configurarla en Telemetría.'
        );
        setTelemetryOn(hasTelemetryBlock);
        return;
      }
      if (equivalentTelemetryQty <= 0) {
        setPickErr(
          'La zona no tiene equipos con «Puede usar telemetría». Agregue o marque ítems elegibles antes de activar telemetría.'
        );
        setTelemetryOn(hasTelemetryBlock);
        return;
      }
      const selections = {};
      const optionLines = (tpl.lines || []).filter((l) => l.lineRole === 'OPTION');
      const byGroup = new Map();
      for (const l of optionLines) {
        if (!byGroup.has(l.optionGroupKey)) byGroup.set(l.optionGroupKey, []);
        byGroup.get(l.optionGroupKey).push(l);
      }
      for (const [gKey, opts] of byGroup) {
        const fromLines = lines.find(
          (row) =>
            (row.componentGroupKey || '') === 'telemetry' &&
            opts.some((o) => o.catalogItemId === row.catalogItemId)
        );
        const def = opts.find((o) => o.isDefault) || opts[0];
        selections[gKey] = fromLines?.catalogItemId || def?.catalogItemId;
      }
      setTelSelections(selections);
      setTelTemplate(tpl);
      setTelConfigOpen(true);
      setTelemetryOn(true);
      if (!edit && !hasTelemetryBlock) {
        /* solo abre panel; aplica al confirmar */
      }
    } catch (e) {
      setPickErr(e.message || 'No se pudo cargar la plantilla de telemetría.');
      setTelemetryOn(hasTelemetryBlock);
    } finally {
      setTelBusy(false);
    }
  }

  async function applyTelemetryConfigurator() {
    if (!telTemplate) return;
    setTelBusy(true);
    setPickErr(null);
    try {
      const selectedOptionIds = Object.values(telSelections).filter(Boolean);
      const resolved = await api.post('/api/telemetry/template/resolve', {
        equivalentQty: equivalentTelemetryQty,
        selectedOptionIds,
      });
      const telRows = (resolved.lines || []).map((l, i) => {
        const cat = (catalogItems || []).find((it) => it.id === l.catalogItemId);
        const price =
          l.unitPrice != null && Number.isFinite(Number(l.unitPrice))
            ? Number(l.unitPrice)
            : Number(cat?.unitPrice) || 0;
        return {
          catalogItemId: l.catalogItemId,
          codigo: l.codigo || cat?.codigo || '',
          descripcion: l.descripcion || cat?.descripcion || '',
          unidad: l.unidad || cat?.unidad || 'UND',
          tipo: l.tipo || cat?.tipo || 'ACTIVO',
          unitPrice: price,
          qty: Number(l.qty) || 1,
          included: true,
          fromTemplate: true,
          componentGroupKey: 'telemetry',
          componentGroupLabel: 'Telemetría',
          componentGroupSort: TELEMETRY_GROUP_SORT,
          optionGroupKey: l.optionGroupKey || null,
          optionGroupLabel: l.optionGroupLabel || null,
        };
      });
      if (!telRows.length) {
        setPickErr('La plantilla no generó líneas para esta zona.');
        return;
      }
      setLines((prev) => [
        ...prev.filter((l) => (l.componentGroupKey || '') !== 'telemetry'),
        ...telRows,
      ]);
      setTelemetryOn(true);
      setTelConfigOpen(false);
      setTelTemplate(null);
    } catch (e) {
      setPickErr(e.message || 'No se pudo aplicar telemetría.');
    } finally {
      setTelBusy(false);
    }
  }

  function removeTelemetryBlock() {
    const ok = window.confirm(
      '¿Eliminar el bloque de telemetría de este conjunto? El resto de la zona no cambia.'
    );
    if (!ok) return;
    setLines((prev) => prev.filter((l) => (l.componentGroupKey || '') !== 'telemetry'));
    setTelemetryOn(false);
    setTelConfigOpen(false);
    setTelTemplate(null);
    setPickErr(null);
  }

  async function reloadPendingExtraForm(formId, qty) {
    if (!pendingExtraDep || !fetchDependencyBundle) return;
    const catalogItemId =
      pendingExtraDep.catalogItemId ||
      pendingExtraDep.bundle?.mainItemId ||
      pendingExtraDep.bundle?.lines?.find((l) => l.isMain)?.catalogItemId;
    if (!catalogItemId || !formId) return;
    try {
      const bundle = await fetchDependencyBundle(catalogItemId, qty || 1, {
        formId,
        rootKitId: template?.rootKitId || template?.catalogItemId,
      });
      setPendingExtraDep((prev) =>
        prev
          ? {
              ...prev,
              catalogItemId,
              bundle: { ...bundle, selectedFormId: formId },
            }
          : prev
      );
    } catch (e) {
      setPickErr(e.message || 'No se pudo cargar la forma.');
    }
  }

  async function confirmExtraDepAdd(payload) {
    // Formas de instalación: el modal entrega { mode:'install', ... } (no un array).
    if (payload && !Array.isArray(payload) && payload.mode === 'install') {
      if (!fetchDependencyBundle) {
        setPickErr('No se pueden cargar las dependencias de la forma.');
        return;
      }
      setExtraAddBusy(true);
      setPickErr(null);
      try {
        const mainQty = Math.max(0.001, Number(payload.qty) || 1);
        const bundle = await fetchDependencyBundle(payload.catalogItemId, mainQty, {
          formId: payload.formId,
          rootKitId: template?.rootKitId || template?.catalogItemId,
        });
        const formCode = bundle.selectedFormCode || '';
        const formLabel = bundle.selectedFormLabel || formCode;
        const mainLine = (bundle.lines || []).find((l) => l.isMain);
        if (!mainLine) {
          setPickErr('No se encontró el ítem principal de la forma.');
          return;
        }
        const overrides = payload.lineQtyOverrides || {};
        const gKey = installGroupKey(payload.catalogItemId);
        const groupSort = maxGroupSort(lines) + 1;
        const groupLabel = `Forma ${formCode} — ${mainLine.codigo || mainLine.descripcion || ''}`;

        setInstallFormMeta((prev) => ({
          ...prev,
          [payload.catalogItemId]: {
            forms: bundle.forms || prev[payload.catalogItemId]?.forms || [],
            selectedFormId: payload.formId,
            formCode,
            formLabel,
          },
        }));

        const parentRow = {
          catalogItemId: mainLine.catalogItemId,
          codigo: mainLine.codigo,
          descripcion: `${mainLine.descripcion || ''}${formCode ? ` [${formCode}]` : ''}`.trim(),
          unidad: mainLine.unidad,
          tipo: mainLine.tipo,
          unitPrice: mainLine.unitPrice,
          qty: mainQty,
          included: true,
          fromTemplate: false,
          installFormsEnabled: true,
          installFormId: payload.formId,
          componentGroupKey: gKey,
          componentGroupLabel: groupLabel,
          componentGroupSort: groupSort,
        };
        const depRows = (bundle.lines || [])
          .filter((l) => !l.isMain)
          .map((l) => {
            const o = overrides[l.catalogItemId];
            const q =
              o != null && Number.isFinite(Number(o)) && Number(o) >= 0.001
                ? Number(o)
                : Number(l.qty) || 1;
            return {
              catalogItemId: l.catalogItemId,
              codigo: l.codigo,
              descripcion: l.descripcion,
              unidad: l.unidad,
              tipo: l.tipo,
              unitPrice: l.unitPrice,
              qty: q,
              qtyPerMain: l.qtyPerMain,
              included: true,
              fromTemplate: false,
              installParentId: payload.catalogItemId,
              installFormId: payload.formId,
              componentGroupKey: gKey,
              componentGroupLabel: groupLabel,
              componentGroupSort: groupSort,
            };
          });

        appendExtraLines([parentRow, ...depRows], {
          groupKey: gKey,
          groupLabel,
          groupSort,
          warnDuplicates: true,
        });
        setPendingExtraDep(null);
      } catch (e) {
        setPickErr(e.message || 'No se pudo agregar la forma al conjunto.');
      } finally {
        setExtraAddBusy(false);
      }
      return;
    }

    const selectedLines = Array.isArray(payload) ? payload : [];
    if (!selectedLines.length) {
      setPickErr('No hay líneas para agregar.');
      return;
    }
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
    // Telemetría: eliminar el bloque completo, no líneas sueltas
    if (String(l.componentGroupKey || '') === 'telemetry') return true;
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

  async function submit(e) {
    e.preventDefault();
    let working = lines;
    // Si quedan PF anidados opacos, aplicar defaults automáticamente (no bloquear al usuario)
    const opaque = working.filter(
      (l) => l.isNestedKit && l.included !== false && l.nestedConfigured !== true
    );
    if (opaque.length && fetchKitTemplate) {
      setNestedBusy(true);
      setPickErr(null);
      try {
        for (const parent of opaque) {
          const idx = working.findIndex(
            (l, i) => l.catalogItemId === parent.catalogItemId && l.isNestedKit
          );
          const key = idx >= 0 ? lineKey(working[idx], idx) : null;
          working = await expandOpaqueNestedLine(parent, key, working);
        }
        setLines(working);
      } catch (err) {
        setPickErr(
          err.message ||
            `No se pudo aplicar la configuración predeterminada de ${opaque[0]?.codigo || 'PF anidado'}.`
        );
        setNestedBusy(false);
        return;
      } finally {
        setNestedBusy(false);
      }
    }

    const selected = [];
    for (const l of working) {
      if (l.included === false) continue;
      // Stub del PF opción: solo UI (radio); el precio va en las hojas nested:*
      if (l.nestedBlockStub || (l.isNestedKit && l.nestedConfigured === true)) continue;
      if (l.isNestedKit && l.nestedConfigured !== true) {
        setPickErr(
          `Configure el producto final anidado ${l.codigo || ''} para fijar su precio (o deje los predeterminados).`
        );
        return;
      }
      const q = parseFloat(String(l.qty).replace(',', '.'));
      if (!Number.isFinite(q) || q < 0.001) {
        setPickErr(`Cantidad inválida en ${l.codigo || 'dependencia'}.`);
        return;
      }
      const enriched = enrichLineFromCatalog(l, catalogItems);
      const gKey = enriched.componentGroupKey || 'template';
      selected.push({
        catalogItemId: enriched.catalogItemId,
        codigo: enriched.codigo || '',
        descripcion: enriched.descripcion || '',
        unidad: enriched.unidad || 'UND',
        tipo: enriched.tipo || 'ACTIVO',
        qty: q,
        componentGroupKey: gKey,
        componentGroupLabel:
          gKey === 'telemetry' ? 'Telemetría' : enriched.componentGroupLabel || null,
        componentGroupSort:
          gKey === 'telemetry' ? TELEMETRY_GROUP_SORT : Number(enriched.componentGroupSort) || 0,
        fromTemplate: enriched.fromTemplate === true,
        depRole: enriched.depRole || null,
        optionGroupKey: enriched.optionGroupKey || null,
        optionGroupLabel: enriched.optionGroupLabel || null,
        nestedParentId: enriched.nestedParentId || null,
        nestedParentCodigo: enriched.nestedParentCodigo || null,
        nestedParentDescripcion: enriched.nestedParentDescripcion || null,
        isNestedKit: false,
        nestedConfigured:
          (enriched.componentGroupKey || '').startsWith('nested:') ||
          enriched.nestedConfigured === true,
        ...(hidePrices ? {} : { unitPrice: Number(enriched.unitPrice) }),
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
      // Solo el árbol actual (working). El template inicial no vale: al pasar
      // PF-0012→PF-0018 seguía exigiendo padres de la opción anterior (p.ej. PF-0012).
      for (const l of working) {
        if (l.included === false) continue;
        if (l.isNestedKit && !l.nestedBlockStub && l.nestedConfigured !== true) {
          setPickErr(
            `Configure el producto final anidado ${l.codigo || ''} para fijar su precio.`
          );
          return;
        }
      }
      // Opciones del nivel actual (opt:* / stubs PF). Ignorar hojas nested.
      const groups = new Map();
      for (const l of working) {
        if (l.depRole !== 'OPTION' || !l.optionGroupKey) continue;
        const g = String(l.componentGroupKey || '');
        if (g.startsWith('nested:') || g.startsWith('install:')) continue;
        if (l.nestedRootParentId || (l.nestedParentId && !l.isNestedKit)) continue;
        if (!groups.has(l.optionGroupKey)) groups.set(l.optionGroupKey, []);
        groups.get(l.optionGroupKey).push(l);
      }
      for (const [gKey, opts] of groups) {
        const byId = new Map();
        for (const l of opts) {
          if (!l.catalogItemId) continue;
          const prev = byId.get(l.catalogItemId);
          if (!prev || (l.included !== false && prev.included === false)) {
            byId.set(l.catalogItemId, l);
          }
        }
        const selectedOptIds = [...byId.values()]
          .filter((l) => l.included !== false)
          .map((l) => l.catalogItemId);
        const multi = isMultiOptionGroup(opts);
        if (!multi && selectedOptIds.length !== 1) {
          setPickErr(`Seleccione exactamente una opción en «${opts[0]?.optionGroupLabel || gKey}».`);
          return;
        }
        for (const selectedId of selectedOptIds) {
          const sel = byId.get(selectedId);
          if (sel?.isNestedKit) {
            const hasLeaves = selected.some((s) => {
              if (s.nestedRootParentId === selectedId || s.nestedParentId === selectedId) return true;
              const gk = String(s.componentGroupKey || '');
              return gk === `nested:${selectedId}` || gk.startsWith(`nested:${selectedId}/`);
            });
            if (!hasLeaves && sel.nestedConfigured !== true && !sel.nestedBlockStub) {
              setPickErr(
                `Configure el producto final anidado ${sel.codigo || ''} para fijar su precio.`
              );
              return;
            }
          }
        }
        for (const o of byId.values()) {
          if (o.included === false || !o.installFormsEnabled) continue;
          const hasFormLines = selected.some(
            (s) => (s.componentGroupKey || '') === installGroupKey(o.catalogItemId)
          );
          if (!hasFormLines && !o.installFormId) {
            setPickErr(
              `Seleccione la forma de instalación de «${o.codigo || o.descripcion || 'opción'}».`
            );
            return;
          }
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
      lines: selected.filter((l) => l.componentGroupKey !== 'telemetry'),
      discountPct: discount,
      telemetryEnabled: false,
      ...(hidePrices ? {} : { unitPrice: totalNet }),
    });
  }

  function setTelemetry(on) {
    if (hasTelemetryBlock) {
      setPickErr('Elimine el bloque de telemetría para desactivar el check.');
      return;
    }
    if (on) {
      openTelemetryConfigurator({ edit: false });
      return;
    }
    setTelemetryOn(false);
    setTelConfigOpen(false);
    setPickErr(null);
  }

  const helpText = isBuilder
    ? editMode
      ? 'Elija una opción por grupo en este nivel. El detalle de cada PF anidado se ve en «Anidado»; use «Cambiar» para entrar a ese producto final y ajustar sus opciones.'
      : 'En este nivel: fijos + una opción por grupo. Los PF anidados aparecen como bloques «Anidado» (solo lectura aquí). «Cambiar» abre ese PF para elegir sus opciones internas.'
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
      {Array.isArray(nestPath) && nestPath.length > 0 ? (
        <p
          className="mono"
          style={{
            fontSize: 12,
            marginBottom: 10,
            lineHeight: 1.45,
            color: 'var(--cyan)',
            letterSpacing: '0.02em',
          }}
          title="Ruta de productos finales anidados"
        >
          {nestPath.map((step, i) => (
            <span key={`${step.codigo || 'x'}-${i}`}>
              {i > 0 ? <span style={{ opacity: 0.55 }}> › </span> : null}
              <strong>{step.codigo || 'PF'}</strong>
              {step.descripcion ? (
                <span style={{ opacity: 0.85 }}>
                  {' '}
                  — {String(step.descripcion).slice(0, 48)}
                  {String(step.descripcion).length > 48 ? '…' : ''}
                </span>
              ) : null}
            </span>
          ))}
          <span style={{ opacity: 0.55 }}> › </span>
          <strong>{template?.codigo || '…'}</strong>
        </p>
      ) : null}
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
                const isTelGroup = String(l.componentGroupKey || '') === 'telemetry';
                const isInstallGroup = String(l.componentGroupKey || '').startsWith('install:');
                const groupSort = isTelGroup
                  ? TELEMETRY_GROUP_SORT
                  : Number(l.componentGroupSort) || 0;
                const nestParsed = parseNestedGroupKey(l.componentGroupKey);
                const nestDepth = Number(l.nestedDepth) || (nestParsed && nestParsed.rootId !== nestParsed.nestId ? 2 : nestParsed ? 1 : 0);
                const subTone = Math.max(1, Math.floor(groupSort) || nestDepth || 1);
                const subClass =
                  groupSort > 0 || nestDepth > 0 ? ` kit-modal-sub-${((subTone - 1) % 4) + 1}` : '';
                const key = lineKey(l, idx);
                const prev = idx > 0 ? lines[idx - 1] : null;
                const gKeyStr = String(l.componentGroupKey || '');
                const isNestedGroup = gKeyStr.startsWith('nested:');
                // nested / tel / install: un encabezado por clave (no partir por sort)
                const groupSig = isTelGroup
                  ? 'telemetry'
                  : isInstallGroup || isNestedGroup
                    ? gKeyStr
                    : `${gKeyStr || 'template'}::${groupSort}`;
                const prevGKey = prev ? String(prev.componentGroupKey || '') : '';
                const prevIsTel = prevGKey === 'telemetry';
                const prevIsInstall = prevGKey.startsWith('install:');
                const prevIsNested = prevGKey.startsWith('nested:');
                const prevSig = !prev
                  ? null
                  : prevIsTel
                    ? 'telemetry'
                    : prevIsInstall || prevIsNested
                      ? prevGKey
                      : `${prevGKey || 'template'}::${Number(prev.componentGroupSort) || 0}`;
                const showGroupHdr = (groupSort > 0 || isNestedGroup) && groupSig !== prevSig;
                const isDeepNest = Boolean(nestParsed && nestParsed.rootId !== nestParsed.nestId);
                // Capítulo = PF opción (PF-0012) o anidado de 1er nivel (PF-0001)
                const showChapterHdr =
                  showGroupHdr &&
                  isNestedGroup &&
                  l.nestedRootParentId &&
                  (!prev || prev.nestedRootParentId !== l.nestedRootParentId);
                // Subcapítulo solo si hay PF interno distinto del capítulo
                const showSubHdr = showGroupHdr && isDeepNest;
                // Capítulo fijo (sin radio): separar visualmente del bloque de opciones
                const isFixedChapter =
                  showChapterHdr &&
                  !l.nestedParentOptionGroupKey &&
                  !(isBuilder && l.depRole === 'OPTION');
                // Ítem directo del capítulo cuando también hay subcapítulo
                // (p.ej. TE-0134 bajo PF-0012, no dentro de PF-0011)
                const chapterHasSub =
                  Boolean(l.nestedRootParentId) &&
                  lines.some(
                    (x) =>
                      x.nestedRootParentId === l.nestedRootParentId &&
                      (Number(x.nestedDepth) > 1 ||
                        (parseNestedGroupKey(x.componentGroupKey)?.rootId !==
                          parseNestedGroupKey(x.componentGroupKey)?.nestId &&
                          parseNestedGroupKey(x.componentGroupKey)?.rootId === l.nestedRootParentId))
                  );
                const isChapterDirect =
                  isNestedGroup && nestDepth === 1 && !isDeepNest && chapterHasSub;
                const chapterCodigo =
                  l.nestedRootParentCodigo ||
                  (catalogItems || []).find((it) => it.id === l.nestedRootParentId)?.codigo ||
                  'PF';
                const chapterDesc =
                  l.nestedRootParentDescripcion ||
                  (catalogItems || []).find((it) => it.id === l.nestedRootParentId)?.descripcion ||
                  '';
                const groupTotal = lines
                  .filter(
                    (x) =>
                      (x.componentGroupKey || '') === l.componentGroupKey && x.included !== false
                  )
                  .reduce((s, x) => s + Number(x.qty) * Number(x.unitPrice), 0);
                const chapterTotal = showChapterHdr
                  ? lines
                      .filter(
                        (x) =>
                          x.nestedRootParentId === l.nestedRootParentId && x.included !== false
                      )
                      .reduce((s, x) => s + Number(x.qty) * Number(x.unitPrice), 0)
                  : 0;
                const isOptRow = isBuilder && l.depRole === 'OPTION' && l.optionGroupKey;
                const isOptPfStub = Boolean(isOptRow && l.isNestedKit);
                const optGroupKey = isOptRow ? l.optionGroupKey : null;
                const showOptGroupHdr =
                  Boolean(optGroupKey) &&
                  (!prev ||
                    prev.depRole !== 'OPTION' ||
                    prev.optionGroupKey !== optGroupKey);
                const optGroupOpts = optGroupKey
                  ? lines.filter(
                      (x) => x.depRole === 'OPTION' && x.optionGroupKey === optGroupKey
                    )
                  : [];
                const optGroupCount = optGroupOpts.length;
                const optGroupMulti = isMultiOptionGroup(optGroupOpts.length ? optGroupOpts : l);
                const optGroupLabel =
                  l.optionGroupLabel || l.componentGroupLabel || 'Grupo de opción';
                return (
                  <Fragment key={key}>
                    {showOptGroupHdr && (
                      <tr className="kit-modal-group-hdr kit-modal-group-hdr--options">
                        <td colSpan={hidePrices ? 5 : 7}>
                          <div className="kit-modal-group-hdr__row">
                            <span>
                              {optGroupLabel}
                              <span className="tag" style={{ marginLeft: 8, fontSize: 9 }}>
                                {optGroupMulti
                                  ? `multiopción · 0–${optGroupCount} de ${optGroupCount}`
                                  : `radio · 1 de ${optGroupCount}`}
                              </span>
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {showChapterHdr && (
                      <tr
                        className={`kit-modal-group-hdr kit-modal-group-hdr--chapter${
                          isFixedChapter ? ' kit-modal-group-hdr--fixed-sep' : ''
                        }${subClass}`}
                      >
                        <td colSpan={hidePrices ? 5 : 7}>
                          <div className="kit-modal-group-hdr__row">
                            <span>
                              {nestedGroupLabel(chapterCodigo, chapterDesc)}
                              <span className="tag" style={{ marginLeft: 8, fontSize: 9 }}>
                                {isFixedChapter ? 'fijo' : 'capítulo'}
                              </span>
                              {l.nestedDefault === true && !showSubHdr && (
                                <span className="tag" style={{ marginLeft: 6, fontSize: 9 }} title="Configuración predeterminada">
                                  predeterminado
                                </span>
                              )}
                            </span>
                            <span className="kit-modal-group-hdr__actions">
                              {!hidePrices && (
                                <span className="mono" style={{ fontSize: 11, color: 'var(--cyan)' }}>
                                  {formatUsd(chapterTotal)}
                                </span>
                              )}
                              <button
                                type="button"
                                className="btn btn-ghost mono"
                                style={{ fontSize: 10 }}
                                disabled={busy || nestedBusy}
                                onClick={() => openNestedChange(l.nestedRootParentId)}
                                title="Modificar este producto final (abre su modal)"
                              >
                                {nestedBusy ? '…' : 'Cambiar'}
                              </button>
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {showSubHdr && (
                      <tr className={`kit-modal-group-hdr kit-modal-group-hdr--sub${subClass}`}>
                        <td colSpan={hidePrices ? 5 : 7}>
                          <div className="kit-modal-group-hdr__row" style={{ paddingLeft: 14 }}>
                            <span>
                              {nestedGroupLabel(
                                l.nestedParentCodigo || nestParsed?.nestId,
                                l.nestedParentDescripcion
                              )}
                              <span className="tag" style={{ marginLeft: 8, fontSize: 9 }}>
                                subcapítulo
                              </span>
                              {l.nestedDefault === true && (
                                <span className="tag" style={{ marginLeft: 6, fontSize: 9 }} title="Configuración predeterminada">
                                  predeterminado
                                </span>
                              )}
                            </span>
                            <span className="kit-modal-group-hdr__actions">
                              {!hidePrices && (
                                <span className="mono" style={{ fontSize: 11, color: 'var(--cyan)' }}>
                                  {formatUsd(groupTotal)}
                                </span>
                              )}
                              <button
                                type="button"
                                className="btn btn-ghost mono"
                                style={{ fontSize: 10 }}
                                disabled={busy || nestedBusy}
                                onClick={() =>
                                  openNestedChange(
                                    l.nestedParentId || nestParsed?.nestId || nestParsed?.rootId
                                  )
                                }
                                title="Modificar el PF interno (abre su modal)"
                              >
                                {nestedBusy ? '…' : 'Cambiar'}
                              </button>
                            </span>
                          </div>
                        </td>
                      </tr>
                    )}
                    {showGroupHdr && !isNestedGroup && (
                      <tr className={`kit-modal-group-hdr${subClass}`}>
                        <td colSpan={hidePrices ? 5 : 7}>
                          <div className="kit-modal-group-hdr__row">
                            <span>{l.componentGroupLabel || `Sub-grupo ${groupSort}`}</span>
                            {isTelGroup && (
                              <span className="kit-modal-group-hdr__actions">
                                {!hidePrices && (
                                  <span className="mono" style={{ fontSize: 11, color: 'var(--cyan)' }}>
                                    {formatUsd(groupTotal)}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  className="btn btn-ghost mono"
                                  style={{ fontSize: 10 }}
                                  disabled={busy || telBusy}
                                  onClick={() => openTelemetryConfigurator({ edit: true })}
                                >
                                  {telBusy ? '…' : 'Editar'}
                                </button>
                              </span>
                            )}
                          </div>
                        </td>
                      </tr>
                    )}
                    <tr
                      className={
                        (l.included === false ? 'kit-line--off' : '') +
                        subClass +
                        (nestDepth > 1 ? ` kit-modal-row--nested-${nestDepth}` : '') +
                        (isChapterDirect ? ' kit-modal-row--chapter-direct' : '')
                      }
                    >
                      <td>
                        {String(l.componentGroupKey || '').startsWith('nested:') && !l.isNestedKit ? (
                          <input
                            type="checkbox"
                            checked
                            disabled
                            title="Componente del bloque anidado (use Cambiar en el PF)"
                          />
                        ) : isBuilder && l.depRole === 'FIXED' ? (
                          <input type="checkbox" checked disabled title="Componente fijo" />
                        ) : isOptRow ? (
                          <input
                            type={optGroupMulti ? 'checkbox' : 'radio'}
                            name={optGroupMulti ? undefined : `kit-opt-${l.optionGroupKey}`}
                            checked={l.included !== false}
                            disabled={busy || nestedBusy}
                            onChange={() => toggleLine(key)}
                            title={
                              optGroupMulti
                                ? 'Incluir o quitar esta opción (0…N)'
                                : 'Elegir este producto final'
                            }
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
                      <td className={`mono${isChapterDirect ? ' kit-modal-code--direct' : ''}`}>
                        {l.codigo}
                        {l.isNestedKit ? (
                          <span className="tag" style={{ marginLeft: 6, fontSize: 9, borderColor: 'var(--violet)', color: 'var(--violet)' }}>
                            PF
                          </span>
                        ) : null}
                        {isChapterDirect ? (
                          <span className="tag" style={{ marginLeft: 6, fontSize: 9 }} title="Componente directo del capítulo (no del subcapítulo)">
                            directo
                          </span>
                        ) : null}
                        {l.depRole === 'FIXED' && !String(l.componentGroupKey || '').startsWith('nested:') ? (
                          <span className="tag tag--ok" style={{ marginLeft: 6, fontSize: 9 }}>
                            fijo
                          </span>
                        ) : null}
                      </td>
                      <td>
                        {l.descripcion}
                        {isOptPfStub && l.included !== false ? (
                          <span className="tag" style={{ marginLeft: 8, fontSize: 9, borderColor: 'var(--violet)', color: 'var(--violet)' }}>
                            seleccionado
                          </span>
                        ) : null}
                        {l.isNestedKit &&
                        l.included !== false &&
                        (l.nestedConfigured || l.nestedBlockStub) &&
                        !isOptPfStub ? (
                          <button
                            type="button"
                            className="btn btn-ghost mono"
                            style={{ fontSize: 10, marginLeft: 8 }}
                            disabled={busy || nestedBusy}
                            onClick={() => openNestedChange(l.catalogItemId)}
                          >
                            {nestedBusy ? '…' : 'Cambiar'}
                          </button>
                        ) : null}
                        {l.isNestedKit && l.included !== false && !l.nestedConfigured && !l.nestedBlockStub && (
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
                        {l.installFormsEnabled && l.included !== false && !l.installParentId && (
                          <select
                            className="form-input mono"
                            style={{ marginLeft: 8, width: 'auto', maxWidth: 160, fontSize: 11 }}
                            disabled={busy || nestedBusy}
                            value={
                              l.installFormId ||
                              installFormMeta[l.catalogItemId]?.selectedFormId ||
                              ''
                            }
                            onFocus={() => {
                              if (!installFormMeta[l.catalogItemId]) {
                                ensureInstallFormsMeta(l).catch(() => {});
                              }
                            }}
                            onChange={(e) => {
                              const fid = e.target.value;
                              if (fid) applyInstallFormForParent(l, fid);
                            }}
                            title="Forma de instalación"
                          >
                            {!(
                              l.installFormId ||
                              installFormMeta[l.catalogItemId]?.selectedFormId
                            ) && <option value="">Forma…</option>}
                            {(installFormMeta[l.catalogItemId]?.forms || []).map((f) => (
                              <option key={f.id} value={f.id}>
                                {f.code}
                                {f.isDefault ? ' *' : ''}
                              </option>
                            ))}
                          </select>
                        )}
                      </td>
                      <td className="num">
                        {isOptPfStub || l.nestedBlockStub || (l.isNestedKit && l.nestedConfigured) ? (
                          <span className="mono muted">{l.qty}</span>
                        ) : (
                          <input
                            type="number"
                            min="0.001"
                            step="any"
                            className="form-input table-input mono"
                            style={{ width: 72 }}
                            value={l.qty}
                            disabled={
                              busy ||
                              l.included === false ||
                              (String(l.componentGroupKey || '').startsWith('nested:') && !l.isNestedKit)
                            }
                            onChange={(e) => setLineQty(key, e.target.value)}
                          />
                        )}
                      </td>
                      {!hidePrices && (
                        <td className="num">
                          {isOptPfStub || l.nestedBlockStub || (l.isNestedKit && l.nestedConfigured) ? (
                            <span
                              className="mono muted"
                              title="El total está en el bloque anidado al seleccionar la opción"
                            >
                              —
                            </span>
                          ) : (
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              className="form-input table-input mono"
                              style={{ width: 96 }}
                              value={l.unitPrice}
                              disabled={
                                busy ||
                                l.included === false ||
                                (String(l.componentGroupKey || '').startsWith('nested:') && !l.isNestedKit)
                              }
                              aria-label={`Precio unitario ${l.codigo || ''}`}
                              onChange={(e) => setLinePrice(key, e.target.value)}
                            />
                          )}
                        </td>
                      )}
                      {!hidePrices && (
                        <td className="num mono">
                          {isOptPfStub || l.nestedBlockStub || (l.isNestedKit && l.nestedConfigured)
                            ? '—'
                            : l.included !== false
                              ? formatUsd(sub)
                              : '—'}
                        </td>
                      )}
                      <td>
                        {isOptPfStub || l.nestedBlockStub || (l.isNestedKit && l.nestedConfigured) ? (
                          <span className="muted mono" style={{ fontSize: 10 }} title="Seleccione el PF; detalle debajo">
                            opción
                          </span>
                        ) : isFixedRequiredLine(l) ? (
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
        <div className="kit-instance-add" style={{ marginTop: 14, display: 'flex', gap: 8, alignItems: 'flex-end' }}>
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
        <p className="muted mono" style={{ fontSize: 11, marginTop: 12, lineHeight: 1.4 }}>
          Telemetría se configura a nivel <strong>presupuesto</strong> (panel de módulos financieros), no
          por zona. Equivalente de esta zona (referencia): {equivalentTelemetryQty}.
        </p>
      </form>
    </Modal>

      <CatalogDependencyAddModal
        open={!!pendingExtraDep}
        bundle={pendingExtraDep?.bundle}
        busy={extraAddBusy}
        hidePrices={hidePrices}
        confirmLabel="Agregar al conjunto"
        onClose={() => !extraAddBusy && setPendingExtraDep(null)}
        onConfirm={confirmExtraDepAdd}
        onFormChange={(formId, qty) => reloadPendingExtraForm(formId, qty)}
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
          nestPath={[
            ...(Array.isArray(nestPath) ? nestPath : []),
            {
              codigo: template?.codigo || '',
              descripcion: template?.descripcion || template?.kitBaseDesc || '',
            },
          ]}
          onClose={() => setNestedPick(null)}
          onConfirm={applyNestedSelection}
          fetchDependencyBundle={fetchDependencyBundle}
          fetchKitTemplate={fetchKitTemplate}
        />
      )}
    </>
  );
}
