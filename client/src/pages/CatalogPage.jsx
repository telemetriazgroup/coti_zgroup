import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { api, getBlob, postFormData } from '../lib/api';
import { fetchCatalog } from '../lib/catalogApi';
import { clearLocalCatalog } from '../lib/catalogLocalCache';
import { useAuth } from '../context/AuthContext';
import { Modal } from '../components/Modal';
import { CatalogRequestsPanel } from '../components/CatalogRequestsPanel';
import { CatalogHistoryModal } from '../components/CatalogHistoryModal';
import { CatalogPrefixRegularizePanel } from '../components/CatalogPrefixRegularizePanel';
import { CatalogIntlPriceAdjustPanel } from '../components/CatalogIntlPriceAdjustPanel';
import { fetchCategoryNextCodigo, regularizeCategoryCodigos } from '../lib/catalogCodigoApi';
import { MeasureUnitSelect } from '../components/MeasureUnitSelect';
import { CatalogItemDependenciesEditor } from '../components/CatalogItemDependenciesEditor';
import {
  CatalogInstallFormsEditor,
  emptyInstallForm,
} from '../components/CatalogInstallFormsEditor';
import { CatalogKitRegularizeModal } from '../components/CatalogKitRegularizeModal';
import { computeKitPriceRangeRecursive } from '@shared/kitPriceRange.cjs';

const ISSUE_LABELS = {
  FALTA_CATEGORIA: 'Falta categoría',
  FALTA_CODIGO: 'Falta código',
  FALTA_DESCRIPCION: 'Falta descripción',
  TIPO_INVALIDO: 'Tipo inválido (use ACTIVO o CONSUMIBLE)',
  PRECIO_INVALIDO: 'Precio inválido',
  DUP_CODIGO_LOTE: 'Código repetido en el archivo (misma categoría)',
  DUP_DESC_LOTE: 'Descripción repetida en el archivo',
  CODIGO_EN_BD: 'Código ya existe en esa categoría',
  DESC_EN_BD: 'Descripción ya existe en el catálogo',
  CATEGORIA_NO_EXISTE: 'Categoría no encontrada (créela antes o corrija el nombre)',
};

function mapDepToForm(d) {
  return {
    childItemId: d.childItemId,
    qty: String(d.qty ?? 1),
    role: d.role === 'FIXED' ? 'FIXED' : 'OPTION',
    optionGroupKey: d.optionGroupKey || '',
    optionGroupLabel: d.optionGroupLabel || '',
    optionGroupSort: String(d.optionGroupSort ?? 0),
    optionGroupSelection:
      String(d.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI' ? 'MULTI' : 'SINGLE',
    isDefault: d.isDefault === true,
    childInstallFormId: d.childInstallFormId || '',
  };
}

function mapDepToPayload(d) {
  const role = d.role === 'FIXED' ? 'FIXED' : 'OPTION';
  return {
    childItemId: d.childItemId,
    qty: parseFloat(String(d.qty).replace(',', '.')) || 1,
    role,
    optionGroupKey: role === 'OPTION' ? d.optionGroupKey || null : null,
    optionGroupLabel: role === 'OPTION' ? d.optionGroupLabel || null : null,
    optionGroupSort: role === 'OPTION' ? Number(d.optionGroupSort) || 0 : 0,
    optionGroupSelection:
      role === 'OPTION' && String(d.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI'
        ? 'MULTI'
        : 'SINGLE',
    isDefault: role === 'OPTION' && d.isDefault === true,
    childInstallFormId: d.childInstallFormId || null,
  };
}

export function CatalogPage() {
  const location = useLocation();
  const { canManageCatalog, hasRole, isSuperuser, canViewInactiveCatalog, hasAdminPanelAccess } = useAuth();
  const isAdmin = canManageCatalog();
  const canReview = hasAdminPanelAccess();
  const isCommercial = hasRole('COMERCIAL');
  const hideCatalogPrices = false;
  const superuser = isSuperuser();
  const showRequests = canReview || isCommercial;

  const [pageView, setPageView] = useState('catalog');
  const [pendingCount, setPendingCount] = useState(0);
  const [loading, setLoading] = useState(true);
  const [err, setErr] = useState(null);
  const [fromCache, setFromCache] = useState(false);
  const [categories, setCategories] = useState([]);
  const [items, setItems] = useState([]);
  const [showInactive, setShowInactive] = useState(false);

  const [filterCat, setFilterCat] = useState('');
  const [q, setQ] = useState('');
  const [filterTipo, setFilterTipo] = useState('');

  const [modalCat, setModalCat] = useState(null);
  const [modalItem, setModalItem] = useState(null);
  const [catForm, setCatForm] = useState({
    nombre: '',
    sortOrder: '',
    codigoPrefix: '',
    active: true,
    defaultApplyAdjustment: true,
    isKitCategory: false,
  });
  const [itemForm, setItemForm] = useState({
    categoryId: '',
    codigo: '',
    descripcion: '',
    unidad: 'UND',
    tipo: 'ACTIVO',
    unitPrice: '',
    unitPriceIntl: '',
    hasDualPrice: false,
    intlPriceAdjustPct: '',
    sortOrder: '',
    active: true,
    released: true,
    kitConfigMode: 'LEGACY',
    installFormsEnabled: false,
    installForms: [],
    dependencies: [],
  });
  const [itemCodigoHint, setItemCodigoHint] = useState(null);
  const [regularizeBusy, setRegularizeBusy] = useState(false);
  /** REGULARIZAR LEGACY→BUILDER: { source: 'list'|'form', itemId?, codigo, descripcion, dependencies } */
  const [kitReg, setKitReg] = useState(null);
  const [kitRegBusy, setKitRegBusy] = useState(false);
  const [pwdConfirm, setPwdConfirm] = useState(null);
  const [pwdValue, setPwdValue] = useState('');
  const [pwdBusy, setPwdBusy] = useState(false);
  const [refreshBusy, setRefreshBusy] = useState(false);

  const [dragId, setDragId] = useState(null);

  const fileInputRef = useRef(null);
  const [importModal, setImportModal] = useState(false);
  const [importPreview, setImportPreview] = useState(null);
  const [importBusy, setImportBusy] = useState(false);
  const [importApplying, setImportApplying] = useState(false);
  const [requestAutoOpen, setRequestAutoOpen] = useState(null);
  const [historyTarget, setHistoryTarget] = useState(null);

  useEffect(() => {
    const open = location.state?.openRequests;
    if (open === 'create' || open === 'update') {
      setPageView('requests');
      setRequestAutoOpen(open);
      window.history.replaceState({}, document.title);
    }
  }, [location.state]);

  const load = useCallback(async (opts = {}) => {
    setLoading(true);
    setErr(null);
    try {
      const useFresh = opts.fresh === true || (opts.fresh !== false && showInactive);
      const { data, fromCache: fc } = await fetchCatalog(canViewInactiveCatalog() && showInactive, { fresh: useFresh });
      setCategories(data.categories || []);
      setItems(data.items || []);
      setFromCache(fc);
    } catch (e) {
      setErr(e.message);
    } finally {
      setLoading(false);
    }
  }, [isAdmin, showInactive]);

  async function refreshCatalogFromDb() {
    setRefreshBusy(true);
    setErr(null);
    clearLocalCatalog();
    try {
      await api.post('/api/catalog/refresh-cache');
      await load({ fresh: true });
    } catch (e) {
      setErr(e.message);
    } finally {
      setRefreshBusy(false);
    }
  }

  async function regularizeCatalogActive() {
    if (
      !window.confirm(
        'Normaliza el campo active en categorías e ítems (true/false). ¿Continuar?'
      )
    ) {
      return;
    }
    setRefreshBusy(true);
    setErr(null);
    try {
      const data = await api.post('/api/catalog/regularize-active');
      clearLocalCatalog();
      window.alert(data?.message || 'Regularización completada.');
      await load({ fresh: true });
    } catch (e) {
      setErr(e.message);
    } finally {
      setRefreshBusy(false);
    }
  }

  useEffect(() => {
    load();
  }, [load]);

  const loadPendingCount = useCallback(async () => {
    if (!canReview) return;
    try {
      const data = await api.get('/api/catalog/requests/pending-count');
      setPendingCount(data?.count ?? 0);
    } catch {
      /* ignore */
    }
  }, [canReview]);

  useEffect(() => {
    loadPendingCount();
  }, [loadPendingCount, pageView]);

  useEffect(() => {
    if ((modalItem !== 'new' && modalItem !== 'duplicate') || !itemForm.categoryId) {
      if (modalItem !== 'edit') setItemCodigoHint(null);
      return undefined;
    }
    let cancelled = false;
    fetchCategoryNextCodigo(itemForm.categoryId)
      .then((data) => {
        if (cancelled) return;
        if (data?.suggestedCodigo) {
          setItemForm((f) => ({ ...f, codigo: data.suggestedCodigo }));
          setItemCodigoHint({ minCodigo: data.suggestedCodigo, prefix: data.prefix });
        } else {
          setItemCodigoHint(null);
        }
      })
      .catch(() => {
        if (!cancelled) setItemCodigoHint(null);
      });
    return () => {
      cancelled = true;
    };
  }, [modalItem, itemForm.categoryId]);

  useEffect(() => {
    if (modalItem !== 'edit' || !itemForm.categoryId || !itemForm._id) return;
    let cancelled = false;
    fetchCategoryNextCodigo(itemForm.categoryId)
      .then((data) => {
        if (cancelled || !data?.prefix) return;
        setItemCodigoHint({ minCodigo: data.suggestedCodigo, prefix: data.prefix, edit: true });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [modalItem, itemForm.categoryId, itemForm._id]);

  const catalogTableColSpan = useMemo(() => {
    let n = 6;
    if (!hideCatalogPrices) n += 1;
    if (isAdmin) n += 1;
    return n;
  }, [hideCatalogPrices, isAdmin]);

  const sortedCats = useMemo(
    () => [...categories].sort((a, b) => (a.sortOrder ?? 0) - (b.sortOrder ?? 0)),
    [categories]
  );

  const filteredItems = useMemo(() => {
    let list = items;
    if (filterCat) list = list.filter((it) => it.categoryId === filterCat);
    if (filterTipo) list = list.filter((it) => it.tipo === filterTipo);
    const qq = q.trim().toLowerCase();
    if (qq) {
      list = list.filter(
        (it) =>
          (it.codigo && it.codigo.toLowerCase().includes(qq)) ||
          (it.descripcion && it.descripcion.toLowerCase().includes(qq))
      );
    }
    return list;
  }, [items, filterCat, q, filterTipo]);

  function openNewCategory() {
    setCatForm({
      nombre: '',
      sortOrder: '',
      codigoPrefix: '',
      active: true,
      defaultApplyAdjustment: true,
      isKitCategory: false,
      isTelemetryCategory: false,
    });
    setModalCat('new');
  }

  function openEditCategory(c) {
    setCatForm({
      nombre: c.nombre,
      sortOrder: String(c.sortOrder ?? 0),
      codigoPrefix: c.codigoPrefix || '',
      active: c.active,
      defaultApplyAdjustment: c.defaultApplyAdjustment !== false,
      isKitCategory: c.isKitCategory === true,
      isTelemetryCategory: c.isTelemetryCategory === true,
      _id: c.id,
    });
    setModalCat('edit');
  }

  function isOtrosCategory(c) {
    return String(c?.nombre || '')
      .trim()
      .toUpperCase() === 'OTROS';
  }

  async function persistCategory(body, confirmPassword) {
    const payload = confirmPassword ? { ...body, confirmPassword } : body;
    if (modalCat === 'new') {
      await api.post('/api/catalog/categories', payload);
    } else {
      const data = await api.put(`/api/catalog/categories/${catForm._id}`, payload);
      if (data?.deactivateMessage) {
        window.alert(data.deactivateMessage);
      }
    }
    setModalCat(null);
    setPwdConfirm(null);
    setPwdValue('');
    clearLocalCatalog();
    load({ fresh: true });
  }

  async function saveCategory(e) {
    e.preventDefault();
    setErr(null);
    const prefixUp = catForm.codigoPrefix.trim().toUpperCase();
    const nombrePlano = catForm.nombre
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .trim()
      .toUpperCase();
    const creatingTelemetry = modalCat === 'new' && (prefixUp === 'TEL' || nombrePlano === 'TELEMETRIA');
    const body = {
      nombre: catForm.nombre.trim(),
      sortOrder: catForm.sortOrder === '' ? undefined : parseInt(catForm.sortOrder, 10),
      codigoPrefix: creatingTelemetry ? 'TEL' : catForm.codigoPrefix.trim() || null,
      active: catForm.active,
      defaultApplyAdjustment: catForm.defaultApplyAdjustment !== false,
      isKitCategory: creatingTelemetry ? false : catForm.isKitCategory === true,
    };
    const orig = categories.find((c) => c.id === catForm._id);
    const willDeactivate =
      modalCat === 'edit' && orig?.active !== false && body.active === false && !isOtrosCategory(orig);

    if (willDeactivate) {
      setPwdConfirm({
        title: 'Desactivar categoría',
        message: `Al desactivar «${orig?.nombre}», sus ítems se reasignarán a la categoría OTROS. No se eliminarán. Confirme con su contraseña.`,
        onConfirm: (password) => persistCategory(body, password),
      });
      setPwdValue('');
      return;
    }

    try {
      await persistCategory(body);
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function onRegularizeCategory() {
    if (!catForm._id || regularizeBusy) return;
    setRegularizeBusy(true);
    setErr(null);
    try {
      const data = await regularizeCategoryCodigos(catForm._id);
      window.alert(`Correlativo actualizado. Próximo código sugerido: ${data.suggestedCodigo || '—'}`);
      load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setRegularizeBusy(false);
    }
  }

  async function openKitRegularizeFromList(row) {
    if (!row?.id || !row.isKit || row.kitConfigMode === 'BUILDER') return;
    setErr(null);
    try {
      const data = await api.get(`/api/catalog/items/${row.id}/dependencies`);
      const deps = (data.dependencies || []).map((d) => ({
        ...mapDepToForm(d),
        codigo: d.child?.codigo || d.codigo || '',
        descripcion: d.child?.descripcion || d.descripcion || '',
        unitPrice: d.child?.unitPrice != null ? Number(d.child.unitPrice) : d.unitPrice != null ? Number(d.unitPrice) : null,
      }));
      if (deps.length < 1) {
        setErr('Este producto final no tiene componentes para regularizar.');
        return;
      }
      setKitReg({
        source: 'list',
        itemId: row.id,
        codigo: row.codigo,
        descripcion: row.descripcion,
        categoryId: row.categoryId,
        tipo: row.tipo,
        unidad: row.unidad,
        dependencies: deps,
      });
    } catch (e2) {
      setErr(e2.message || 'No se pudieron cargar las dependencias');
    }
  }

  function openKitRegularizeFromForm() {
    const deps = (itemForm.dependencies || []).filter((d) => d.childItemId);
    if (deps.length < 1) {
      setErr('Agregue al menos un componente antes de regularizar.');
      return;
    }
    setErr(null);
    setKitReg({
      source: 'form',
      itemId: itemForm._id || null,
      codigo: itemForm.codigo,
      descripcion: itemForm.descripcion,
      dependencies: deps.map((d) => {
        const it = items.find((x) => x.id === d.childItemId);
        return {
          ...d,
          codigo: d.codigo || it?.codigo || '',
          descripcion: d.descripcion || it?.descripcion || '',
          unitPrice:
            d.unitPrice != null
              ? Number(d.unitPrice)
              : it?.unitPrice != null
                ? Number(it.unitPrice)
                : null,
        };
      }),
    });
  }

  async function applyKitRegularize(payload) {
    if (!kitReg) return;
    const classifiedDeps = payload?.dependencies || payload || [];
    const excluded = payload?.excluded || [];
    const formDeps = classifiedDeps.map((d) => ({
      childItemId: d.childItemId,
      qty: String(d.qty ?? 1),
      role: d.role === 'FIXED' ? 'FIXED' : 'OPTION',
      optionGroupKey: d.role === 'OPTION' ? d.optionGroupKey || '' : '',
      optionGroupLabel: d.role === 'OPTION' ? d.optionGroupLabel || '' : '',
      optionGroupSort: d.role === 'OPTION' ? String(d.optionGroupSort ?? 0) : '0',
      optionGroupSelection:
        d.role === 'OPTION' && String(d.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI'
          ? 'MULTI'
          : 'SINGLE',
      isDefault: d.role === 'OPTION' && d.isDefault === true,
      childInstallFormId: d.childInstallFormId || '',
    }));

    // Sin id persistido (alta nueva): solo actualiza el formulario local.
    if (!kitReg.itemId) {
      setItemForm((f) => ({
        ...f,
        kitConfigMode: 'BUILDER',
        dependencies: formDeps,
      }));
      setKitReg(null);
      return;
    }

    setKitRegBusy(true);
    setErr(null);
    try {
      const depsPayload = formDeps.map(mapDepToPayload);
      await api.post(`/api/catalog/items/${kitReg.itemId}/regularize`, {
        dependencies: depsPayload,
        excluded,
      });
      if (kitReg.source === 'form') {
        setItemForm((f) => ({
          ...f,
          kitConfigMode: 'BUILDER',
          dependencies: formDeps,
        }));
      }
      setKitReg(null);
      await load({ fresh: true });
    } catch (e2) {
      setErr(e2.message || 'No se pudo regularizar');
    } finally {
      setKitRegBusy(false);
    }
  }

  async function onItemCategoryChange(categoryId) {
    const cat = categories.find((c) => c.id === categoryId);
    const backToOriginal = modalItem === 'edit' && categoryId && categoryId === itemForm._origCategoryId;
    if (backToOriginal) {
      setItemForm((f) => ({
        ...f,
        categoryId,
        codigo: f._origCodigo || f.codigo,
        telemetryEligible: cat?.isTelemetryCategory === true ? false : f.telemetryEligible,
      }));
      setItemCodigoHint(null);
      return;
    }
    setItemForm((f) => ({
      ...f,
      categoryId,
      telemetryEligible: cat?.isTelemetryCategory === true ? false : f.telemetryEligible,
    }));
    try {
      const data = await fetchCategoryNextCodigo(categoryId);
      if (data?.suggestedCodigo) {
        setItemForm((f) => ({
          ...f,
          categoryId,
          codigo: data.suggestedCodigo,
          telemetryEligible: cat?.isTelemetryCategory === true ? false : f.telemetryEligible,
        }));
        setItemCodigoHint({
          minCodigo: data.suggestedCodigo,
          prefix: data.prefix,
          edit: modalItem === 'edit',
        });
      }
    } catch {
      /* ignore */
    }
  }

  async function deactivateCategory(c) {
    if (isOtrosCategory(c)) {
      setErr('La categoría OTROS no puede desactivarse.');
      return;
    }
    setPwdConfirm({
      title: `Desactivar «${c.nombre}»`,
      message:
        'Los ítems de esta categoría pasarán a OTROS (permanecen activos en el catálogo). Confirme con su contraseña.',
      onConfirm: async (password) => {
        const data = await api.post(`/api/catalog/categories/${c.id}/deactivate`, {
          confirmPassword: password,
        });
        if (data?.message) window.alert(data.message);
      },
    });
    setPwdValue('');
  }

  async function submitPwdConfirm(e) {
    e.preventDefault();
    if (!pwdConfirm?.onConfirm || !pwdValue.trim()) return;
    setPwdBusy(true);
    setErr(null);
    try {
      await pwdConfirm.onConfirm(pwdValue);
      setPwdConfirm(null);
      setPwdValue('');
      load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setPwdBusy(false);
    }
  }

  async function onDropCategory(targetId) {
    if (!dragId || dragId === targetId || !isAdmin) return;
    const order = [...sortedCats];
    const from = order.findIndex((c) => c.id === dragId);
    const to = order.findIndex((c) => c.id === targetId);
    if (from < 0 || to < 0) return;
    const next = [...order];
    const [removed] = next.splice(from, 1);
    next.splice(to, 0, removed);
    setErr(null);
    try {
      await api.patch('/api/catalog/categories/reorder', {
        orderedIds: next.map((c) => c.id),
      });
      load();
    } catch (e2) {
      setErr(e2.message);
    }
    setDragId(null);
  }

  function openNewItem() {
    const firstCat = sortedCats[0]?.id || '';
    setItemForm({
      categoryId: filterCat || firstCat,
      codigo: '',
      descripcion: '',
      unidad: 'UND',
      tipo: 'ACTIVO',
      unitPrice: '',
      unitPriceIntl: '',
      hasDualPrice: false,
      intlPriceAdjustPct: '',
      sortOrder: '',
      active: true,
      released: true,
      telemetryEligible: false,
      kitConfigMode: 'LEGACY',
      installFormsEnabled: false,
      installForms: [],
      dependencies: [],
    });
    setModalItem('new');
    setItemCodigoHint(null);
  }

  function mapInstallFormsFromApi(data) {
    const forms = data?.forms || [];
    return forms.map((f, i) => ({
      code: f.code || `FORMA${i + 1}`,
      label: f.label || f.code || '',
      sortOrder: String(f.sortOrder ?? i),
      isDefault: f.isDefault === true,
      active: f.active !== false,
      dependencies: (f.dependencies || []).map((d) => ({
        childItemId: d.childItemId,
        qty: String(d.qty ?? 1),
      })),
    }));
  }

  async function openDuplicateItem(row) {
    setItemForm({
      categoryId: row.categoryId,
      codigo: '',
      descripcion: `${String(row.descripcion || '').trim()} (copia)`,
      unidad: row.unidad || 'UND',
      tipo: row.tipo,
      unitPrice: String(row.unitPrice ?? 0),
      unitPriceIntl: row.unitPriceIntl != null ? String(row.unitPriceIntl) : String(row.unitPrice ?? 0),
      hasDualPrice: row.hasDualPrice === true,
      intlPriceAdjustPct: row.intlPriceAdjustPct != null ? String(row.intlPriceAdjustPct) : '',
      sortOrder: '',
      active: true,
      released: row.released !== false,
      telemetryEligible: row.telemetryEligible === true,
      kitConfigMode: row.kitConfigMode === 'BUILDER' ? 'BUILDER' : 'LEGACY',
      installFormsEnabled: false,
      installForms: [],
      dependencies: [],
    });
    setModalItem('duplicate');
    setItemCodigoHint(null);
    try {
      if (row.installFormsEnabled) {
        const data = await api.get(`/api/catalog/items/${row.id}/install-forms`);
        setItemForm((f) => ({
          ...f,
          installFormsEnabled: true,
          installForms: mapInstallFormsFromApi(data),
          dependencies: [],
        }));
      } else {
        const data = await api.get(`/api/catalog/items/${row.id}/dependencies`);
        setItemForm((f) => ({
          ...f,
          dependencies: (data.dependencies || []).map(mapDepToForm),
        }));
      }
    } catch {
      /* sin deps: se crea el ítem suelto */
    }
  }

  async function openEditItem(row) {
    setItemForm({
      categoryId: row.categoryId,
      codigo: row.codigo,
      descripcion: row.descripcion,
      unidad: row.unidad || 'UND',
      tipo: row.tipo,
      unitPrice: String(row.unitPrice ?? 0),
      unitPriceIntl: row.unitPriceIntl != null ? String(row.unitPriceIntl) : String(row.unitPrice ?? 0),
      hasDualPrice: row.hasDualPrice === true,
      intlPriceAdjustPct: row.intlPriceAdjustPct != null ? String(row.intlPriceAdjustPct) : '',
      sortOrder: String(row.sortOrder ?? 0),
      active: row.active,
      released: row.released !== false,
      telemetryEligible: row.telemetryEligible === true,
      kitConfigMode: row.kitConfigMode === 'BUILDER' ? 'BUILDER' : 'LEGACY',
      installFormsEnabled: false,
      installForms: [],
      _id: row.id,
      _origCategoryId: row.categoryId,
      _origCodigo: row.codigo,
      dependencies: [],
    });
    setModalItem('edit');
    setItemCodigoHint(null);
    try {
      if (row.installFormsEnabled) {
        const data = await api.get(`/api/catalog/items/${row.id}/install-forms`);
        setItemForm((f) => ({
          ...f,
          installFormsEnabled: true,
          installForms: mapInstallFormsFromApi(data),
          dependencies: [],
        }));
      } else {
        const data = await api.get(`/api/catalog/items/${row.id}/dependencies`);
        setItemForm((f) => ({
          ...f,
          dependencies: (data.dependencies || []).map(mapDepToForm),
        }));
      }
    } catch {
      /* sin deps */
    }
  }

  async function saveItem(e) {
    e.preventDefault();
    setErr(null);
    const cat = categories.find((c) => c.id === itemForm.categoryId);
    const isKit = cat?.isKitCategory === true;
    const kitConfigMode =
      isKit && itemForm.kitConfigMode === 'BUILDER' ? 'BUILDER' : 'LEGACY';
    const installFormsOn = !isKit && itemForm.installFormsEnabled === true;
    const deps = installFormsOn
      ? []
      : (itemForm.dependencies || []).filter((d) => d.childItemId).map(mapDepToPayload);
    if (isKit && deps.length < 1) {
      setErr('Un producto final (KIT) debe tener al menos un componente.');
      return;
    }
    if (isKit && kitConfigMode === 'BUILDER') {
      const opts = deps.filter((d) => d.role === 'OPTION');
      if (opts.some((d) => !d.optionGroupKey)) {
        setErr('En modo configuración, cada opción debe pertenecer a un grupo.');
        return;
      }
    }
    if (installFormsOn) {
      const forms = itemForm.installForms || [];
      if (!forms.length) {
        setErr('Active el modo formas con al menos una forma.');
        return;
      }
      for (const f of forms) {
        if (!String(f.code || '').trim()) {
          setErr('Cada forma requiere un código.');
          return;
        }
        const fdeps = (f.dependencies || []).filter((d) => d.childItemId);
        if (!fdeps.length) {
          setErr(`La forma ${f.code} debe tener al menos una dependencia.`);
          return;
        }
      }
    }
    let unitPrice = 0;
    if (!isKit) {
      unitPrice = parseFloat(String(itemForm.unitPrice).replace(',', '.'));
      if (!Number.isFinite(unitPrice) || unitPrice < 0) {
        setErr('Precio inválido');
        return;
      }
    } else {
      unitPrice = deps.reduce((s, d) => {
        const it = items.find((x) => x.id === d.childItemId);
        return s + (Number(d.qty) || 0) * (Number(it?.unitPrice) || 0);
      }, 0);
      unitPrice = Math.round(unitPrice * 100) / 100;
    }
    const hasBom =
      installFormsOn || (Array.isArray(deps) && deps.length > 0);
    const body = {
      categoryId: itemForm.categoryId,
      codigo: itemForm.codigo.trim(),
      descripcion: itemForm.descripcion.trim(),
      unidad: itemForm.unidad || 'UND',
      tipo: itemForm.tipo,
      unitPrice,
      hasDualPrice: !isKit && itemForm.hasDualPrice === true,
      unitPriceIntl:
        !isKit && itemForm.hasDualPrice
          ? parseFloat(String(itemForm.unitPriceIntl).replace(',', '.')) || unitPrice
          : undefined,
      intlPriceAdjustPct:
        !isKit && itemForm.hasDualPrice && String(itemForm.intlPriceAdjustPct || '').trim() !== ''
          ? parseFloat(String(itemForm.intlPriceAdjustPct).replace(',', '.'))
          : !isKit && itemForm.hasDualPrice
            ? null
            : undefined,
      sortOrder: itemForm.sortOrder === '' ? undefined : parseInt(itemForm.sortOrder, 10),
      active: itemForm.active,
      released: itemForm.released !== false,
      telemetryEligible: !isKit && !hasBom ? itemForm.telemetryEligible === true : false,
      kitConfigMode: isKit ? kitConfigMode : undefined,
      dependencies: installFormsOn ? [] : deps,
    };
    try {
      let itemId = itemForm._id;
      if (modalItem === 'new' || modalItem === 'duplicate') {
        const created = await api.post('/api/catalog/items', body);
        itemId = created?.id;
        if (!itemId) throw new Error('No se obtuvo el id del ítem creado');
      } else {
        await api.put(`/api/catalog/items/${itemForm._id}`, body);
      }
      if (itemId && !isKit) {
        if (installFormsOn) {
          await api.put(`/api/catalog/items/${itemId}/install-forms`, {
            enabled: true,
            forms: (itemForm.installForms || []).map((f, i) => ({
              code: String(f.code || '').trim().toUpperCase(),
              label: String(f.label || f.code || '').trim(),
              sortOrder: parseInt(f.sortOrder, 10) || i,
              isDefault: f.isDefault === true,
              active: f.active !== false,
              dependencies: (f.dependencies || [])
                .filter((d) => d.childItemId)
                .map((d) => ({
                  childItemId: d.childItemId,
                  qty: parseFloat(String(d.qty).replace(',', '.')) || 1,
                })),
            })),
          });
        } else if (modalItem === 'edit') {
          await api.put(`/api/catalog/items/${itemId}/install-forms`, {
            enabled: false,
            forms: [],
          });
        }
      }
      setModalItem(null);
      load();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  async function downloadExcel() {
    setErr(null);
    try {
      const qs = isAdmin && showInactive ? '?includeInactive=true' : '';
      const blob = await getBlob(`/api/catalog/export${qs}`);
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = 'zgroup-catalogo.xlsx';
      a.click();
      URL.revokeObjectURL(a.href);
    } catch (e) {
      setErr(e.message);
    }
  }

  async function onImportFile(e) {
    const f = e.target.files?.[0];
    e.target.value = '';
    if (!f) return;
    setErr(null);
    setImportBusy(true);
    try {
      const fd = new FormData();
      fd.append('file', f);
      const data = await postFormData('/api/catalog/import/preview', fd);
      setImportPreview(data);
      setImportModal(true);
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setImportBusy(false);
    }
  }

  async function applyExcelImport() {
    if (!importPreview?.canApply || !importPreview.rows?.length) return;
    setErr(null);
    setImportApplying(true);
    try {
      const result = await api.post('/api/catalog/import/apply', {
        rows: importPreview.rows,
        deps: importPreview.deps || [],
      });
      setImportModal(false);
      setImportPreview(null);
      if (result?.depsUpserted || result?.prefixesUpdated) {
        setErr(null);
      }
      load();
    } catch (e2) {
      setErr(e2.message);
    } finally {
      setImportApplying(false);
    }
  }

  async function deactivateItem(row) {
    if (!window.confirm(`¿Desactivar ítem "${row.codigo}"?`)) return;
    setErr(null);
    try {
      await api.del(`/api/catalog/items/${row.id}`);
      load();
    } catch (e2) {
      setErr(e2.message);
    }
  }

  return (
    <section className="view-active">
      <div className="page-header page-header--row">
        <div>
          <h1 className="page-title">Catálogo</h1>
          <p className="page-sub muted">
            {pageView === 'requests'
              ? isAdmin
                ? 'Aprobar solicitudes de ítems del equipo comercial'
                : 'Solicitar altas o cambios de nombre/precio en el catálogo'
              : pageView === 'prefixes'
                ? 'Análisis y regularización de prefijos por categoría (solo superusuario)'
                : pageView === 'intlAdjust'
                  ? 'Descuento o incremento masivo del precio internacional'
                : isAdmin
                  ? 'Administración de categorías e ítems'
                  : 'Consulta de precios y descripciones'}
          </p>
        </div>
        <div className="page-header-actions" style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
          {showRequests && (
            <>
              <button
                type="button"
                className={`btn btn-ghost${pageView === 'catalog' ? ' active' : ''}`}
                onClick={() => setPageView('catalog')}
              >
                Catálogo
              </button>
              <button
                type="button"
                className={`btn btn-ghost${pageView === 'requests' ? ' active' : ''}`}
                onClick={() => setPageView('requests')}
              >
                Solicitudes
                {canReview && pendingCount > 0 && (
                  <span className="tag" style={{ marginLeft: 6, borderColor: 'var(--amber)', color: 'var(--amber)' }}>
                    {pendingCount}
                  </span>
                )}
              </button>
              {isAdmin && (
                <button
                  type="button"
                  className={`btn btn-ghost${pageView === 'intlAdjust' ? ' active' : ''}`}
                  onClick={() => setPageView('intlAdjust')}
                >
                  Precio intl masivo
                </button>
              )}
              {superuser && (
                <button
                  type="button"
                  className={`btn btn-ghost${pageView === 'prefixes' ? ' active' : ''}`}
                  onClick={() => setPageView('prefixes')}
                >
                  Regularizar prefijos
                </button>
              )}
            </>
          )}
          {canViewInactiveCatalog() && pageView === 'catalog' && (
            <>
              <label className="chk mono" style={{ fontSize: 11 }}>
                <input type="checkbox" checked={showInactive} onChange={(e) => setShowInactive(e.target.checked)} />
                Ver inactivos
              </label>
              <button
                type="button"
                className="btn btn-ghost mono"
                disabled={refreshBusy || loading}
                onClick={refreshCatalogFromDb}
                title="Recarga desde PostgreSQL e invalida caché Redis"
              >
                {refreshBusy ? 'Actualizando…' : 'Actualizar BD'}
              </button>
              <button
                type="button"
                className="btn btn-ghost mono"
                disabled={refreshBusy || loading}
                onClick={regularizeCatalogActive}
                title="Corrige valores active inconsistentes"
              >
                Regularizar activos
              </button>
              <button type="button" className="btn btn-primary" onClick={openNewCategory}>
                Categoría
              </button>
              <button type="button" className="btn btn-primary" onClick={openNewItem}>
                Ítem
              </button>
            </>
          )}
        </div>
      </div>

      {pageView === 'requests' && showRequests ? (
        <CatalogRequestsPanel
          categories={categories}
          catalogItems={items}
          canReview={canReview}
          isCommercial={isCommercial}
          autoOpen={requestAutoOpen}
          onAutoOpenHandled={() => setRequestAutoOpen(null)}
          onChanged={() => {
            loadPendingCount();
            load();
          }}
        />
      ) : pageView === 'intlAdjust' && isAdmin ? (
        <CatalogIntlPriceAdjustPanel
          categories={categories}
          catalogItems={items}
          onApplied={() => {
            load();
          }}
        />
      ) : pageView === 'prefixes' && superuser ? (
        <CatalogPrefixRegularizePanel
          onApplied={() => {
            load();
          }}
        />
      ) : (
        <>
      {fromCache && (
        <div className="banner banner--warning mono" style={{ marginBottom: 12 }}>
          Mostrando datos en caché local (sin conexión o error de red). Los datos pueden estar desactualizados.
        </div>
      )}
      {err && (
        <div className="banner banner--err mono" style={{ marginBottom: 12 }}>
          {err}
        </div>
      )}

      <div className="catalog-excel-actions" style={{ marginBottom: 14 }}>
        <button type="button" className="btn btn-ghost mono" onClick={downloadExcel} disabled={loading}>
          Descargar Excel
        </button>
        {isAdmin && (
          <>
            <button
              type="button"
              className="btn btn-primary"
              disabled={loading || importBusy}
              onClick={() => fileInputRef.current?.click()}
            >
              {importBusy ? 'Leyendo…' : 'Subir Excel…'}
            </button>
            <input
              ref={fileInputRef}
              type="file"
              accept=".xlsx,.xls,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
              style={{ display: 'none' }}
              onChange={onImportFile}
            />
            <span className="muted mono" style={{ fontSize: 11 }}>
              Plantilla: misma estructura que la exportación. Se validan duplicados de código (por categoría) y de
              descripción.
            </span>
          </>
        )}
      </div>

      {isAdmin && (
      <div className="panel" style={{ marginBottom: 16 }}>
        <div className="panel-hdr">
          <span className="panel-title">Categorías</span>
        </div>
        {loading ? (
          <p className="muted mono">Cargando…</p>
        ) : (
          <ul className="cat-reorder-list">
            {sortedCats.map((c) => (
              <li
                key={c.id}
                className={'cat-reorder-row' + (!c.active ? ' row-dim' : '')}
                draggable={isAdmin}
                onDragStart={(e) => {
                  if (!isAdmin) return;
                  setDragId(c.id);
                  e.dataTransfer.effectAllowed = 'move';
                }}
                onDragOver={(e) => {
                  e.preventDefault();
                  e.dataTransfer.dropEffect = 'move';
                }}
                onDrop={(e) => {
                  e.preventDefault();
                  onDropCategory(c.id);
                }}
                onDragEnd={() => setDragId(null)}
              >
                <span className="cat-drag-hint mono" aria-hidden>
                  ::
                </span>
                <span className="cat-name">{c.nombre}</span>
                {c.codigoPrefix && (
                  <span className="mono" style={{ fontSize: 10, color: 'var(--cyan)' }}>
                    {c.codigoPrefix}-
                  </span>
                )}
                <span className="mono muted" style={{ fontSize: 11 }}>
                  orden {c.sortOrder}
                </span>
                {!c.active && <span className="tag tag--off">inactiva</span>}
                {c.defaultApplyAdjustment === false && (
                  <span className="tag tag--warn mono" title="Las líneas nuevas del presupuesto no aplican margen/descuento M1">
                    sin ajuste M1
                  </span>
                )}
                {isAdmin && (
                  <span className="cat-actions">
                    <button type="button" className="btn-link mono" onClick={() => openEditCategory(c)}>
                      Editar
                    </button>
                    {c.active && !isOtrosCategory(c) && (
                      <button type="button" className="btn-link mono" onClick={() => deactivateCategory(c)}>
                        Desactivar
                      </button>
                    )}
                    <button
                      type="button"
                      className="btn-link mono"
                      onClick={() =>
                        setHistoryTarget({
                          entityType: 'CATEGORY',
                          entityId: c.id,
                          title: `Historial — ${c.nombre}`,
                        })
                      }
                    >
                      Historial
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {isAdmin && <p className="muted mono" style={{ fontSize: 11, marginTop: 8 }}>Arrastra filas para reordenar (escritorio).</p>}
      </div>
      )}

      <div className="toolbar">
        <select className="form-input toolbar-filter" value={filterCat} onChange={(e) => setFilterCat(e.target.value)}>
          <option value="">Todas las categorías</option>
          {sortedCats.map((c) => (
            <option key={c.id} value={c.id}>
              {c.nombre}
            </option>
          ))}
        </select>
        <select className="form-input toolbar-filter" value={filterTipo} onChange={(e) => setFilterTipo(e.target.value)}>
          <option value="">Todos los tipos</option>
          <option value="ACTIVO">ACTIVO</option>
          <option value="CONSUMIBLE">CONSUMIBLE</option>
        </select>
        <input
          type="search"
          className="form-input toolbar-search"
          placeholder="Buscar código o descripción…"
          value={q}
          onChange={(e) => setQ(e.target.value)}
        />
      </div>

      <div className="panel panel--flush">
        <div className="table-wrap">
          <table className="data-table">
            <thead>
              <tr>
                <th>Código</th>
                <th>Descripción</th>
                <th>Categoría</th>
                <th>Unidad</th>
                <th>Tipo</th>
                {!hideCatalogPrices && <th className="num">P. unit.</th>}
                <th>Dependencias</th>
                {isAdmin && <th />}
              </tr>
            </thead>
            <tbody>
              {filteredItems.length === 0 ? (
                <tr>
                  <td colSpan={catalogTableColSpan} className="muted">
                    Sin ítems
                  </td>
                </tr>
              ) : (
                filteredItems.map((row) => {
                  const cat = categories.find((c) => c.id === row.categoryId);
                  return (
                    <tr key={row.id} className={!row.active ? 'row-dim' : ''}>
                      <td className="mono">{row.codigo}</td>
                      <td>{row.descripcion}</td>
                      <td>{cat?.nombre || '—'}</td>
                      <td className="mono">{row.unidad}</td>
                      <td>
                        <span
                          className={
                            'tipo-pill ' +
                            (row.tipo === 'CONSUMIBLE' ? 'tipo-pill--consumible' : 'tipo-pill--activo')
                          }
                        >
                          {row.tipo}
                        </span>
                      </td>
                      {!hideCatalogPrices && (
                        <td className="num mono">
                          {row.isKit && row.priceDisplay === 'RANGE' && row.priceLabel
                            ? row.priceLabel
                            : Number(row.unitPrice).toLocaleString('en-US', { minimumFractionDigits: 2 })}
                          {row.isKit && row.kitConfigMode === 'BUILDER' ? (
                            <div className="muted" style={{ fontSize: 10 }}>Config.</div>
                          ) : null}
                          {isAdmin && row.released === false ? (
                            <div className="muted" style={{ fontSize: 10 }}>Solo admin</div>
                          ) : null}
                        </td>
                      )}
                      <td className="mono" style={{ fontSize: 11 }}>
                        {(row.dependencyCount ?? 0) > 0 ? (
                          <span
                            className="tag"
                            style={{ borderColor: 'var(--violet)', color: 'var(--violet)' }}
                            title={`${row.dependencyCount} componente(s) configurado(s)`}
                          >
                            Sí · {row.dependencyCount}
                          </span>
                        ) : (
                          <span className="muted">—</span>
                        )}
                      </td>
                      {isAdmin && (
                        <td>
                          <button type="button" className="btn-link mono" onClick={() => openEditItem(row)}>
                            Editar
                          </button>
                          {row.isKit && row.kitConfigMode !== 'BUILDER' && (row.dependencyCount ?? 0) > 0 && (
                            <button
                              type="button"
                              className="btn-link mono"
                              style={{ color: 'var(--violet)' }}
                              title="Clasificar componentes en fijos y grupos (modo configuración)"
                              onClick={() => openKitRegularizeFromList(row)}
                            >
                              Regularizar
                            </button>
                          )}
                          <button type="button" className="btn-link mono" onClick={() => openDuplicateItem(row)}>
                            Duplicar
                          </button>
                          <button
                            type="button"
                            className="btn-link mono"
                            onClick={() =>
                              setHistoryTarget({
                                entityType: 'ITEM',
                                entityId: row.id,
                                title: `Historial — ${row.codigo}`,
                              })
                            }
                          >
                            Historial
                          </button>
                          {row.active && (
                            <button type="button" className="btn-link btn-link--danger mono" onClick={() => deactivateItem(row)}>
                              Desactivar
                            </button>
                          )}
                        </td>
                      )}
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>
      </div>

      {modalCat && isAdmin && (
        <Modal
          title={modalCat === 'new' ? 'Nueva categoría' : 'Editar categoría'}
          onClose={() => setModalCat(null)}
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setModalCat(null)}>
                Cancelar
              </button>
              <button type="submit" form="cat-form" className="btn btn-primary">
                Guardar
              </button>
            </>
          }
        >
          <form id="cat-form" className="stack-form" onSubmit={saveCategory}>
            <label>
              <span className="fg-lbl">Nombre *</span>
              <input
                className="form-input"
                required
                value={catForm.nombre}
                onChange={(e) => setCatForm((f) => ({ ...f, nombre: e.target.value }))}
              />
            </label>
            <label>
              <span className="fg-lbl">Prefijo código (ej. SF)</span>
              <input
                className="form-input mono"
                placeholder="SF"
                maxLength={12}
                value={catForm.codigoPrefix}
                disabled={catForm.isTelemetryCategory === true}
                onChange={(e) =>
                  setCatForm((f) => {
                    const codigoPrefix = e.target.value.toUpperCase().replace(/\s/g, '');
                    return {
                      ...f,
                      codigoPrefix,
                      isKitCategory: codigoPrefix === 'TEL' ? false : f.isKitCategory,
                    };
                  })
                }
              />
              <span className="muted mono" style={{ fontSize: 11 }}>
                Los ítems usarán formato PREFIJO-0001. Puede subir el correlativo, no bajarlo.
              </span>
            </label>
            {modalCat === 'edit' && catForm.codigoPrefix && (
              <div>
                <button
                  type="button"
                  className="btn btn-ghost mono"
                  disabled={regularizeBusy}
                  onClick={onRegularizeCategory}
                >
                  {regularizeBusy ? 'Regularizando…' : 'Regularizar correlativo'}
                </button>
              </div>
            )}
            <label>
              <span className="fg-lbl">Orden (opcional)</span>
              <input
                type="number"
                className="form-input mono"
                value={catForm.sortOrder}
                onChange={(e) => setCatForm((f) => ({ ...f, sortOrder: e.target.value }))}
              />
            </label>
            <label className="chk-row">
              <input
                type="checkbox"
                checked={catForm.active}
                disabled={
                  modalCat === 'edit' &&
                  isOtrosCategory(categories.find((c) => c.id === catForm._id))
                }
                onChange={(e) => setCatForm((f) => ({ ...f, active: e.target.checked }))}
              />
              <span>Activa</span>
            </label>
            {modalCat === 'edit' &&
              isOtrosCategory(categories.find((c) => c.id === catForm._id)) && (
                <p className="muted mono" style={{ fontSize: 11, margin: '-4px 0 0' }}>
                  La categoría OTROS es del sistema y no puede desactivarse.
                </p>
              )}
            <label className="chk-row">
              <input
                type="checkbox"
                checked={catForm.isKitCategory === true}
                disabled={
                  catForm.isTelemetryCategory === true ||
                  (modalCat === 'new' && String(catForm.codigoPrefix || '').toUpperCase() === 'TEL')
                }
                onChange={(e) => setCatForm((f) => ({ ...f, isKitCategory: e.target.checked }))}
              />
              <span>Productos finales (KIT)</span>
            </label>
            {(catForm.isTelemetryCategory === true ||
              (modalCat === 'new' && String(catForm.codigoPrefix || '').toUpperCase() === 'TEL')) && (
              <p className="muted mono" style={{ fontSize: 11, margin: '-4px 0 0', lineHeight: 1.45 }}>
                Este alta deja la categoría Telemetría con prefijo TEL. Si ya estaba registrada, se muestra en la lista. No es producto final.
              </p>
            )}
            <p className="muted mono" style={{ fontSize: 11, margin: '-4px 0 0', lineHeight: 1.45 }}>
              Ítems de esta categoría tienen precio calculado por componentes y se agregan al presupuesto como
              conjuntos configurables (instancias).
            </p>
            <label className="chk-row">
              <input
                type="checkbox"
                checked={catForm.defaultApplyAdjustment !== false}
                onChange={(e) =>
                  setCatForm((f) => ({ ...f, defaultApplyAdjustment: e.target.checked }))
                }
              />
              <span>Ajuste M1 activo por defecto</span>
            </label>
            <p className="muted mono" style={{ fontSize: 11, margin: '-4px 0 0', lineHeight: 1.45 }}>
              Si está marcado, al agregar ítems de esta categoría al presupuesto el checkbox «Ajuste» queda ✓
              (entran en margen de seguridad o descuento). Desmarcado = exentos por defecto (el usuario puede
              cambiarlo línea a línea).
            </p>
          </form>
        </Modal>
      )}

      {importModal && importPreview && isAdmin && (
        <Modal
          wide
          title="Previsualización de importación"
          onClose={() => {
            setImportModal(false);
            setImportPreview(null);
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                onClick={() => {
                  setImportModal(false);
                  setImportPreview(null);
                }}
              >
                Cancelar
              </button>
              <button
                type="button"
                className="btn btn-primary"
                disabled={!importPreview.canApply || importApplying}
                onClick={applyExcelImport}
              >
                {importApplying ? 'Importando…' : 'Confirmar importación'}
              </button>
            </>
          }
        >
          <p className="muted mono" style={{ fontSize: 12, marginBottom: 10 }}>
            Filas: {importPreview.total}
            {importPreview.depsCount != null ? ` · Dependencias: ${importPreview.depsCount}` : ''}.{' '}
            {importPreview.canApply ? (
              <span style={{ color: 'var(--green)' }}>Listo para importar.</span>
            ) : (
              <span style={{ color: 'var(--red)' }}>Corrija el archivo o la categoría y vuelva a subir.</span>
            )}
          </p>
          <div className="table-wrap catalog-import-table-wrap">
            <table className="data-table data-table--compact">
              <thead>
                <tr>
                  <th>#</th>
                  <th>Categoría</th>
                  <th>Código</th>
                  <th>Descripción</th>
                  <th>Unidad</th>
                  <th>Tipo</th>
                  <th className="num">Precio</th>
                  <th>Estado</th>
                </tr>
              </thead>
              <tbody>
                {importPreview.rows.map((r) => (
                  <tr key={r.rowIndex} className={r.issues?.length ? 'catalog-import-row--err' : ''}>
                    <td className="mono">{r.rowIndex}</td>
                    <td>{r.categoria}</td>
                    <td className="mono">{r.codigo}</td>
                    <td>{r.descripcion}</td>
                    <td className="mono">{r.unidad}</td>
                    <td className="mono">{r.tipo}</td>
                    <td className="num mono">{r.precio}</td>
                    <td className="mono" style={{ fontSize: 10, lineHeight: 1.35 }}>
                      {r.issues?.length ? (
                        r.issues.map((code) => (
                          <div key={code} className="catalog-issue-tag" title={code}>
                            {ISSUE_LABELS[code] || code}
                          </div>
                        ))
                      ) : (
                        <span style={{ color: 'var(--green)' }}>OK</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Modal>
      )}

      {modalItem && isAdmin && (
        <Modal
          title={modalItem === 'new' ? 'Nuevo ítem' : modalItem === 'duplicate' ? 'Duplicar ítem' : 'Editar ítem'}
          onClose={() => setModalItem(null)}
          lg
          panelClassName="modal-panel--catalog-item"
          footer={
            <>
              <button type="button" className="btn btn-ghost" onClick={() => setModalItem(null)}>
                Cancelar
              </button>
              <button type="submit" form="item-form" className="btn btn-primary">
                {modalItem === 'duplicate' ? 'Crear copia' : 'Guardar'}
              </button>
            </>
          }
        >
          <form id="item-form" className="stack-form catalog-item-form" onSubmit={saveItem}>
            {(() => {
              const itemCat = categories.find((c) => c.id === itemForm.categoryId);
              const isKitItem = itemCat?.isKitCategory === true;
              const builderMode = isKitItem && itemForm.kitConfigMode === 'BUILDER';
              const depAmounts = (itemForm.dependencies || [])
                .filter((d) => d.childItemId)
                .map((d) => {
                  const it = items.find((x) => x.id === d.childItemId);
                  const q = parseFloat(String(d.qty).replace(',', '.')) || 0;
                  const isKitChild = it?.isKit === true;
                  return {
                    qty: q,
                    unitPrice: Number(it?.unitPrice) || 0,
                    unitPriceMin: isKitChild && it?.unitPriceMin != null ? Number(it.unitPriceMin) : null,
                    unitPriceMax: isKitChild && it?.unitPrice != null ? Number(it.unitPrice) : null,
                    role: d.role || 'OPTION',
                    optionGroupKey: d.optionGroupKey || null,
                    optionGroupSelection:
                      String(d.optionGroupSelection || 'SINGLE').toUpperCase() === 'MULTI'
                        ? 'MULTI'
                        : 'SINGLE',
                    isDefault: d.isDefault === true,
                    isKit: isKitChild,
                  };
                });
              let kitMin = 0;
              let kitMax = 0;
              if (isKitItem && depAmounts.length) {
                const range = computeKitPriceRangeRecursive(
                  depAmounts,
                  builderMode ? 'BUILDER' : 'LEGACY',
                  { maxDepth: 1 }
                );
                kitMin = range.min;
                kitMax = range.max;
              }
              const kitRangeLabel =
                kitMin === kitMax
                  ? kitMax.toFixed(2)
                  : `${kitMin.toFixed(2)} – ${kitMax.toFixed(2)}`;
              return (
                <>
                  <div className="form-grid">
                    <label>
                      <span className="fg-lbl">Categoría *</span>
                      <select
                        className="form-input"
                        required
                        value={itemForm.categoryId}
                        onChange={(e) => onItemCategoryChange(e.target.value)}
                      >
                        <option value="">—</option>
                        {sortedCats.map((c) => (
                          <option key={c.id} value={c.id}>
                            {c.nombre}
                            {c.isTelemetryCategory ? ' (TEL)' : ''}
                          </option>
                        ))}
                      </select>
                      {itemCat?.isTelemetryCategory === true &&
                        modalItem === 'edit' &&
                        itemForm.categoryId !== itemForm._origCategoryId && (
                          <span className="muted mono" style={{ fontSize: 11 }}>
                            El ítem pasa a Telemetría. El código cambia al siguiente TEL-#### y deja de usar el check
                            «Puede usar telemetría».
                          </span>
                        )}
                    </label>
                    <label>
                      <span className="fg-lbl">Código *</span>
                      <input
                        className="form-input mono"
                        required
                        value={itemForm.codigo}
                        onChange={(e) => setItemForm((f) => ({ ...f, codigo: e.target.value.toUpperCase() }))}
                      />
                      {itemCodigoHint?.prefix && (
                        <span className="muted mono" style={{ fontSize: 11 }}>
                          Formato obligatorio {itemCodigoHint.prefix}-####.
                          {itemCodigoHint.minCodigo && (
                            <>
                              {' '}
                              Mínimo: {itemCodigoHint.minCodigo}
                              {itemCodigoHint.edit ? ' (puede usar uno mayor)' : ''}.
                            </>
                          )}
                        </span>
                      )}
                    </label>
                  </div>

                  <label>
                    <span className="fg-lbl">Descripción *</span>
                    <input
                      className="form-input"
                      required
                      value={itemForm.descripcion}
                      onChange={(e) => setItemForm((f) => ({ ...f, descripcion: e.target.value }))}
                    />
                    {modalItem === 'duplicate' && (
                      <span className="muted mono" style={{ fontSize: 11 }}>
                        Ajuste el nombre (la descripción debe ser única). Se copian los mismos componentes internos; no
                        se clonan los hijos.
                      </span>
                    )}
                  </label>

                  <div className="form-grid">
                    <label>
                      <span className="fg-lbl">Unidad</span>
                      <MeasureUnitSelect
                        value={itemForm.unidad}
                        onChange={(v) => setItemForm((f) => ({ ...f, unidad: v }))}
                      />
                    </label>
                    <label>
                      <span className="fg-lbl">Tipo *</span>
                      <select
                        className="form-input"
                        value={itemForm.tipo}
                        onChange={(e) => setItemForm((f) => ({ ...f, tipo: e.target.value }))}
                      >
                        <option value="ACTIVO">ACTIVO</option>
                        <option value="CONSUMIBLE">CONSUMIBLE</option>
                      </select>
                    </label>
                  </div>

                  {isKitItem && (
                    <div className="stack-form" style={{ gap: 8, marginBottom: 4 }}>
                      <label className="chk-row">
                        <input
                          type="checkbox"
                          checked={itemForm.kitConfigMode === 'BUILDER'}
                          onChange={(e) =>
                            setItemForm((f) => ({
                              ...f,
                              kitConfigMode: e.target.checked ? 'BUILDER' : 'LEGACY',
                              /* Atajo: todo a FIJO. Use REGULARIZAR para mezclar fijos y grupos.
                                 Al volver a LEGACY: componentes opcionales sin grupos. */
                              dependencies: (f.dependencies || []).map((d) =>
                                e.target.checked
                                  ? {
                                      ...d,
                                      role: 'FIXED',
                                      optionGroupKey: '',
                                      optionGroupLabel: '',
                                      optionGroupSort: '0',
                                      optionGroupSelection: 'SINGLE',
                                      isDefault: false,
                                    }
                                  : {
                                      ...d,
                                      role: 'OPTION',
                                      optionGroupKey: '',
                                      optionGroupLabel: '',
                                      optionGroupSort: '0',
                                      optionGroupSelection: 'SINGLE',
                                      isDefault: false,
                                    }
                              ),
                            }))
                          }
                        />
                        <span>
                          Modo configuración (fijos + grupos). El checkbox es un <strong>atajo</strong>: todo pasa a{' '}
                          <strong>fijo</strong>. Si hay piezas de grupo y fijos mezclados, use{' '}
                          <strong>Regularizar</strong>. Desactivado = componentes opcionales (LEGACY); al desactivar se
                          pierden los grupos.
                        </span>
                      </label>
                      {itemForm.kitConfigMode !== 'BUILDER' && (
                        <button
                          type="button"
                          className="btn btn-ghost mono"
                          style={{ alignSelf: 'flex-start', fontSize: 11 }}
                          onClick={openKitRegularizeFromForm}
                        >
                          Regularizar…
                        </button>
                      )}
                    </div>
                  )}

                  <div className="form-grid">
                    <label>
                      <span className="fg-lbl">
                        Precio unitario nacional (USD) {isKitItem ? '— calculado' : '*'}
                      </span>
                      {isKitItem ? (
                        <div className="form-input mono" style={{ opacity: 0.9 }}>
                          {kitRangeLabel}
                          {kitMin !== kitMax ? ' (rango)' : ' (componentes)'}
                        </div>
                      ) : (
                        <input
                          type="number"
                          step="0.01"
                          min="0"
                          className="form-input mono"
                          required
                          value={itemForm.unitPrice}
                          onChange={(e) => setItemForm((f) => ({ ...f, unitPrice: e.target.value }))}
                        />
                      )}
                    </label>
                    <label>
                      <span className="fg-lbl">Orden (opcional)</span>
                      <input
                        type="number"
                        className="form-input mono"
                        value={itemForm.sortOrder}
                        onChange={(e) => setItemForm((f) => ({ ...f, sortOrder: e.target.value }))}
                      />
                    </label>
                  </div>

                  {!isKitItem && (
                    <>
                      <label className="chk-row">
                        <input
                          type="checkbox"
                          checked={!!itemForm.hasDualPrice}
                          onChange={(e) =>
                            setItemForm((f) => ({
                              ...f,
                              hasDualPrice: e.target.checked,
                              intlPriceAdjustPct: e.target.checked ? f.intlPriceAdjustPct : '',
                            }))
                          }
                        />
                        <span>Precio internacional distinto al nacional</span>
                      </label>
                      {itemForm.hasDualPrice && (
                        <div className="form-grid">
                          <label>
                            <span className="fg-lbl">Ajuste % (− descuento / + incremento)</span>
                            <input
                              type="number"
                              step="0.01"
                              className="form-input mono"
                              placeholder="ej. -15"
                              value={itemForm.intlPriceAdjustPct}
                              onChange={(e) => {
                                const raw = e.target.value;
                                const nat = parseFloat(String(itemForm.unitPrice).replace(',', '.')) || 0;
                                const pct = parseFloat(String(raw).replace(',', '.'));
                                const patch = { intlPriceAdjustPct: raw };
                                if (Number.isFinite(pct)) {
                                  patch.unitPriceIntl = String(
                                    Math.round(nat * (1 + pct / 100) * 100) / 100
                                  );
                                }
                                setItemForm((f) => ({ ...f, ...patch }));
                              }}
                            />
                            <span className="muted mono" style={{ fontSize: 10 }}>
                              Nacional × (1 + %/100). Ej. 500 y −15% → 425
                            </span>
                          </label>
                          <label>
                            <span className="fg-lbl">Precio internacional (USD)</span>
                            <input
                              type="number"
                              step="0.01"
                              min="0"
                              className="form-input mono"
                              value={itemForm.unitPriceIntl}
                              onChange={(e) =>
                                setItemForm((f) => ({
                                  ...f,
                                  unitPriceIntl: e.target.value,
                                  intlPriceAdjustPct: '',
                                }))
                              }
                            />
                            <span className="muted mono" style={{ fontSize: 10 }}>
                              Si edita el precio a mano se limpia el % (queda absoluto)
                            </span>
                          </label>
                        </div>
                      )}
                    </>
                  )}

                  <div className="catalog-item-form__flags">
                    <label className="chk-row">
                      <input
                        type="checkbox"
                        checked={itemForm.active}
                        onChange={(e) => setItemForm((f) => ({ ...f, active: e.target.checked }))}
                      />
                      <span>Activo</span>
                    </label>
                    <label className="chk-row">
                      <input
                        type="checkbox"
                        checked={itemForm.released !== false}
                        onChange={(e) => setItemForm((f) => ({ ...f, released: e.target.checked }))}
                      />
                      <span>
                        Liberar al catálogo (semiadmin y comercial). Si se desmarca, solo lo ven admin y
                        superusuario.
                      </span>
                    </label>
                    {itemCat?.isTelemetryCategory !== true &&
                      !isKitItem &&
                      !(itemForm.dependencies || []).length &&
                      !itemForm.installFormsEnabled && (
                      <label className="chk-row">
                        <input
                          type="checkbox"
                          checked={itemForm.telemetryEligible === true}
                          onChange={(e) =>
                            setItemForm((f) => ({ ...f, telemetryEligible: e.target.checked }))
                          }
                        />
                        <span>
                          Puede usar telemetría. Cuenta en la cantidad equivalente del presupuesto (solo ítems
                          sin dependencias ni producto final).
                        </span>
                      </label>
                    )}
                  </div>

                  {!isKitItem && (
                    <label className="chk-row" style={{ marginBottom: 12 }}>
                      <input
                        type="checkbox"
                        checked={itemForm.installFormsEnabled === true}
                        onChange={(e) =>
                          setItemForm((f) => ({
                            ...f,
                            installFormsEnabled: e.target.checked,
                            installForms: e.target.checked
                              ? f.installForms?.length
                                ? f.installForms
                                : [emptyInstallForm(1)]
                              : [],
                            dependencies: e.target.checked ? [] : f.dependencies,
                            telemetryEligible: e.target.checked ? false : f.telemetryEligible,
                          }))
                        }
                      />
                      <span>
                        Dependencias por <strong>formas de instalación</strong> (ISO / MARCO / …). Si está
                        desactivado se usa el BOM clásico (marcar/editar qty al agregar).
                      </span>
                    </label>
                  )}

                  {!isKitItem && itemForm.installFormsEnabled ? (
                    <CatalogInstallFormsEditor
                      excludeItemId={modalItem === 'edit' ? itemForm._id : null}
                      catalogItems={items}
                      forms={itemForm.installForms}
                      onChange={(installForms) =>
                        setItemForm((f) => ({ ...f, installForms, telemetryEligible: false }))
                      }
                    />
                  ) : (
                    <CatalogItemDependenciesEditor
                      excludeItemId={modalItem === 'edit' ? itemForm._id : null}
                      catalogItems={items}
                      value={itemForm.dependencies}
                      onChange={(dependencies) =>
                        setItemForm((f) => ({
                          ...f,
                          dependencies,
                          telemetryEligible:
                            Array.isArray(dependencies) && dependencies.length > 0
                              ? false
                              : f.telemetryEligible,
                        }))
                      }
                      kitMode={isKitItem}
                      kitConfigMode={itemForm.kitConfigMode || 'LEGACY'}
                      onNestedKitConfigured={() => load({ fresh: true })}
                      fetchInstallForms={async (itemId) => {
                        const data = await api.get(`/api/catalog/items/${itemId}/install-forms`);
                        return data;
                      }}
                    />
                  )}
                </>
              );
            })()}
          </form>
        </Modal>
      )}
        </>
      )}

      <CatalogKitRegularizeModal
        open={!!kitReg}
        title={
          kitReg
            ? `Regularizar — ${kitReg.codigo || ''} ${kitReg.descripcion ? `· ${kitReg.descripcion}` : ''}`
            : 'Regularizar'
        }
        dependencies={kitReg?.dependencies || []}
        catalogItems={items}
        busy={kitRegBusy}
        onClose={() => !kitRegBusy && setKitReg(null)}
        onApply={applyKitRegularize}
      />

      <CatalogHistoryModal
        open={!!historyTarget}
        entityType={historyTarget?.entityType}
        entityId={historyTarget?.entityId}
        title={historyTarget?.title}
        onClose={() => setHistoryTarget(null)}
      />

      {pwdConfirm && (
        <Modal
          title={pwdConfirm.title}
          onClose={() => {
            if (pwdBusy) return;
            setPwdConfirm(null);
            setPwdValue('');
          }}
          footer={
            <>
              <button
                type="button"
                className="btn btn-ghost"
                disabled={pwdBusy}
                onClick={() => {
                  setPwdConfirm(null);
                  setPwdValue('');
                }}
              >
                Cancelar
              </button>
              <button type="submit" form="cat-pwd-form" className="btn btn-primary" disabled={pwdBusy}>
                {pwdBusy ? 'Confirmando…' : 'Confirmar'}
              </button>
            </>
          }
        >
          <form id="cat-pwd-form" className="stack-form" onSubmit={submitPwdConfirm}>
            <p className="mono" style={{ fontSize: 12, lineHeight: 1.5 }}>
              {pwdConfirm.message}
            </p>
            <label>
              <span className="fg-lbl">Su contraseña *</span>
              <input
                type="password"
                className="form-input mono"
                required
                autoComplete="current-password"
                value={pwdValue}
                onChange={(e) => setPwdValue(e.target.value)}
              />
            </label>
          </form>
        </Modal>
      )}
    </section>
  );
}
