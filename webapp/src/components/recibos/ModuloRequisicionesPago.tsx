import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowDownLeft,
  ArrowUpRight,
  Briefcase,
  Building2,
  Calendar,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Copy,
  Download,
  FileCheck2,
  FileText,
  History,
  Landmark,
  Lightbulb,
  Phone,
  RefreshCw,
  RotateCcw,
  Search,
  Share2,
  ShieldCheck,
  Stamp,
  Trash2,
  User,
  X,
} from 'lucide-react';
import type { AjusteTasaCambiaria, MetodoPagoCliente, RequisicionPago, TipoLogoDocumento } from '../../types/recibos';
import {
  checkIsHectorUser,
  checkIsJefatura,
  sortRequisicionesDesc,
  supabaseAnularRequisicionPago,
  supabaseEmitirRequisicionPago,
  supabaseGetExpedientes,
  supabaseLoadRequisicionesData,
  supabaseUpdateRequisicionEstado,
} from '../../lib/supabaseAdapter';
import { exportarRequisicionPagoPDF } from '../../lib/pdfExportRequisicionPago';
import { detectSocioFirmante, EMPRESA_CORPORATE_INFO } from '../../lib/pdfCorporateHeader';
import { fetchMarketParallelRate, fetchOfficialBcvByDate, formatMoneyEs, parseNumericInput } from '../../lib/exchangeRates';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';
import AjusteTasaCambiariaCard from './AjusteTasaCambiariaCard';
import CedulaRifInput from './CedulaRifInput';
import ExpedienteComboboxInput from './ExpedienteComboboxInput';
import { validateCedulaRif } from '../../lib/cedulaRif';

interface ModuloRequisicionesPagoProps {
  currentUser: string;
  globalExpedientes?: any[];
}

const CATEGORIAS_COBRO_CLIENTE = [
  'Honorarios / Servicios Externos',
  'Diferencial Cambiario',
  'Gastos de Tribunal / Aranceles',
  'Otro',
];

const CATEGORIAS_EGRESO = [
  'Viáticos',
  'Gastos de Tribunal / Aranceles',
  'Proveedores / Suministros',
  'Otro',
];

function getCurrentMonthConcept(): string {
  const meses = [
    'ENERO', 'FEBRERO', 'MARZO', 'ABRIL', 'MAYO', 'JUNIO',
    'JULIO', 'AGOSTO', 'SEPTIEMBRE', 'OCTUBRE', 'NOVIEMBRE', 'DICIEMBRE',
  ];
  const now = new Date();
  return `HONORARIOS PROFESIONALES MES DE ${meses[now.getMonth()]} ${now.getFullYear()}`;
}

const METODOS_PAGO: MetodoPagoCliente[] = [
  'Transferencia Bancaria',
  'Pago Móvil',
  'Efectivo Divisas ($)',
  'Efectivo Bolívares (Bs.)',
  'Zelle',
  'USDT (Binance)',
  'Otro',
];

const STORAGE_MEMBRETE_KEY = 'rd_requisicion_membrete_v1';

export default function ModuloRequisicionesPago({ currentUser, globalExpedientes }: ModuloRequisicionesPagoProps) {
  const loggedUser = currentUser || localStorage.getItem('rd_user_name') || 'Jefatura';
  const loggedEmail = (() => {
    try {
      return localStorage.getItem('rd_user_email') || '';
    } catch {
      return '';
    }
  })();
  const isAdminUser = checkIsJefatura(loggedUser);
  const isHectorUser = checkIsHectorUser(loggedUser) || checkIsHectorUser(loggedEmail);
  const activeFirmanteSocio = isHectorUser
    ? 'victor'
    : (detectSocioFirmante(loggedUser) || detectSocioFirmante(loggedEmail) || 'victor');

  const savedMembrete = (() => {
    try {
      const raw = localStorage.getItem(STORAGE_MEMBRETE_KEY);
      return raw ? JSON.parse(raw) : {};
    } catch {
      return {};
    }
  })();

  const [subTab, setSubTab] = useState<'emitir' | 'historial'>('emitir');
  const [requisiciones, setRequisiciones] = useState<RequisicionPago[]>([]);
  const [nextCorrelativo, setNextCorrelativo] = useState(() => `RD-REQ-${new Date().getFullYear()}-001`);
  const [correlativoLoaded, setCorrelativoLoaded] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [expedientesList, setExpedientesList] = useState<any[]>(globalExpedientes || []);
  const [loadingBcv, setLoadingBcv] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterEstado, setFilterEstado] = useState<'todos' | 'Emitida' | 'Pagada'>('todos');
  const [filterMoneda, setFilterMoneda] = useState<'todas' | 'USD' | 'VES'>('todas');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(5);

  const addDaysFromToday = (days: number) => {
    const d = new Date();
    d.setDate(d.getDate() + days);
    return d.toISOString().split('T')[0];
  };

  const [formData, setFormData] = useState({
    tipoOperacion: 'egreso' as 'egreso' | 'cobro_cliente',
    conceptoCategoria: 'Viáticos',
    beneficiarioNombre: '',
    beneficiarioCedulaRif: '',
    beneficiarioTelefono: '',
    beneficiarioDireccion: '',
    expedienteRelacionado: '',
    concepto: '',
    monto: '',
    moneda: 'USD' as 'USD' | 'VES',
    incluirIva: false,
    baseImponible: '',
    ivaPorcentaje: '16',
    tasaModo: 'ninguna' as 'ninguna' | 'mayor_valor' | 'bcv',
    tasaBcv: '',
    fecha: new Date().toISOString().split('T')[0],
    fechaLimitePago: '',
    metodoPagoSugerido: 'Transferencia Bancaria' as MetodoPagoCliente,
    bancoDestino: '',
    referenciaPago: '',
    notaVisible: '',
    logoTipo: (savedMembrete.logoTipo === 'kant' ? 'kant' : 'empresa') as TipoLogoDocumento,
    empresaRazonSocial: savedMembrete.empresaRazonSocial || EMPRESA_CORPORATE_INFO.razonSocial,
    empresaRif: savedMembrete.empresaRif || EMPRESA_CORPORATE_INFO.rif,
    empresaDireccion: savedMembrete.empresaDireccion || EMPRESA_CORPORATE_INFO.direccion,
  });

  const [ajusteCambiario, setAjusteCambiario] = useState<AjusteTasaCambiaria | undefined>(undefined);
  const [ajusteValidationError, setAjusteValidationError] = useState<string | null>(null);
  const [ajusteResetKey, setAjusteResetKey] = useState(0);
  const [showMembreteConfig, setShowMembreteConfig] = useState(false);
  const [showExtraCliente, setShowExtraCliente] = useState(false);
  const [showDatosCuenta, setShowDatosCuenta] = useState(false);
  const [showFechaLimite, setShowFechaLimite] = useState(false);
  const [showCalculadoraDif, setShowCalculadoraDif] = useState(false);

  const visibleCategorias = formData.tipoOperacion === 'cobro_cliente'
    ? CATEGORIAS_COBRO_CLIENTE
    : CATEGORIAS_EGRESO;

  const recentContacts = useMemo(() => {
    const map = new Map<string, RequisicionPago>();
    for (const r of requisiciones) {
      const key = (r.beneficiarioNombre || '').trim().toUpperCase();
      if (!key || map.has(key)) continue;
      map.set(key, r);
      if (map.size >= 6) break;
    }
    return Array.from(map.values());
  }, [requisiciones]);

  const handleSelectOperacion = (tipo: 'cobro_cliente' | 'egreso') => {
    setFormData(prev => {
      const allowed = tipo === 'cobro_cliente' ? CATEGORIAS_COBRO_CLIENTE : CATEGORIAS_EGRESO;
      const nextCat = allowed.includes(prev.conceptoCategoria)
        ? prev.conceptoCategoria
        : (tipo === 'cobro_cliente' ? 'Honorarios / Servicios Externos' : 'Viáticos');
      return {
        ...prev,
        tipoOperacion: tipo,
        conceptoCategoria: nextCat,
        metodoPagoSugerido: tipo === 'cobro_cliente' && prev.metodoPagoSugerido === 'Transferencia Bancaria' && !prev.bancoDestino
          ? 'USDT (Binance)'
          : prev.metodoPagoSugerido,
      };
    });
  };

  const handleApplyRecentContact = (sample: RequisicionPago) => {
    setFormData(prev => ({
      ...prev,
      beneficiarioNombre: sample.beneficiarioNombre || prev.beneficiarioNombre,
      beneficiarioCedulaRif: sample.beneficiarioCedulaRif || '',
      beneficiarioTelefono: sample.beneficiarioTelefono || '',
      beneficiarioDireccion: sample.beneficiarioDireccion || '',
      expedienteRelacionado: sample.expedienteRelacionado || '',
      ...(sample.metodoPagoSugerido ? { metodoPagoSugerido: sample.metodoPagoSugerido } : {}),
    }));
    if (sample.beneficiarioTelefono || sample.beneficiarioDireccion) {
      setShowExtraCliente(true);
    }
  };

  const handleDuplicateFromHistory = (req: RequisicionPago) => {
    setFormData(prev => ({
      ...prev,
      tipoOperacion: req.tipoOperacion || 'cobro_cliente',
      conceptoCategoria: req.conceptoCategoria || 'Honorarios / Servicios Externos',
      beneficiarioNombre: req.beneficiarioNombre || '',
      beneficiarioCedulaRif: req.beneficiarioCedulaRif || '',
      beneficiarioTelefono: req.beneficiarioTelefono || '',
      beneficiarioDireccion: req.beneficiarioDireccion || '',
      expedienteRelacionado: req.expedienteRelacionado || '',
      moneda: req.moneda || 'USD',
      monto: String(req.monto || ''),
      metodoPagoSugerido: req.metodoPagoSugerido || 'USDT (Binance)',
      bancoDestino: req.bancoDestino || '',
      referenciaPago: '',
      tasaModo: req.tasaModo || 'ninguna',
      tasaBcv: req.tasaBcv ? String(req.tasaBcv) : '',
      concepto: req.concepto || '',
      notaVisible: req.notaVisible || '',
      fecha: new Date().toISOString().split('T')[0],
      fechaLimitePago: '',
    }));
    if (req.beneficiarioTelefono || req.beneficiarioDireccion) setShowExtraCliente(true);
    if (req.bancoDestino || req.referenciaPago) setShowDatosCuenta(true);
    setSubTab('emitir');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const [alert, setAlert] = useState<{
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
    showCancel?: boolean;
    onConfirm?: () => void;
  }>({
    isOpen: false,
    type: 'info',
    title: '',
    message: '',
  });

  const loadInFlightRef = useRef<Promise<void> | null>(null);
  const expedientesFetchedRef = useRef(false);

  const loadRequisiciones = useCallback(async (forceRefresh = false, showErrorModal = false) => {
    if (loadInFlightRef.current && !forceRefresh) return loadInFlightRef.current;

    const run = async () => {
      setLoading(true);
      try {
        const res = await supabaseLoadRequisicionesData(undefined, forceRefresh);
        setRequisiciones(res.requisiciones);
        setNextCorrelativo(res.nextCorrelativo);
        if (res.cloudSynced) {
          setCorrelativoLoaded(true);
          setSyncError(null);
        } else {
          const msg = res.error || 'No se pudo sincronizar el correlativo RD-REQ con la base de datos.';
          setCorrelativoLoaded(false);
          setSyncError(msg);
          if (showErrorModal) {
            setAlert({ isOpen: true, type: 'error', title: 'Error de Sincronización', message: msg });
          }
        }
      } catch (e: any) {
        setCorrelativoLoaded(false);
        setSyncError(e?.message || 'Error cargando requisiciones');
      } finally {
        if (loadInFlightRef.current === promise) loadInFlightRef.current = null;
        setLoading(false);
      }
    };

    const promise = run();
    loadInFlightRef.current = promise;
    return promise;
  }, []);

  useEffect(() => {
    loadRequisiciones(false, false);
  }, [loadRequisiciones]);

  useEffect(() => {
    if (Array.isArray(globalExpedientes) && globalExpedientes.length > 0) {
      setExpedientesList(globalExpedientes);
      return;
    }
    if (expedientesFetchedRef.current) return;
    expedientesFetchedRef.current = true;
    supabaseGetExpedientes().then(r => {
      if (r?.expedientes && Array.isArray(r.expedientes)) setExpedientesList(r.expedientes);
    }).catch(() => {});
  }, [globalExpedientes]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MEMBRETE_KEY, JSON.stringify({
        logoTipo: formData.logoTipo,
        empresaRazonSocial: formData.empresaRazonSocial,
        empresaRif: formData.empresaRif,
        empresaDireccion: formData.empresaDireccion,
      }));
    } catch {}
  }, [formData.logoTipo, formData.empresaRazonSocial, formData.empresaRif, formData.empresaDireccion]);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterEstado, filterMoneda]);

  const syncRateForMode = useCallback(async (
    mode: 'ninguna' | 'mayor_valor' | 'bcv',
    targetDate: string,
    forceRefresh = false
  ) => {
    if (mode === 'ninguna') {
      setFormData(prev => ({ ...prev, tasaModo: 'ninguna', tasaBcv: '' }));
      return;
    }
    setLoadingBcv(true);
    try {
      const res = mode === 'mayor_valor'
        ? await fetchMarketParallelRate(undefined, forceRefresh)
        : await fetchOfficialBcvByDate(targetDate, forceRefresh);
      if (res?.rate) {
        setFormData(prev => (
          prev.tasaModo === mode && (mode === 'mayor_valor' || prev.fecha === targetDate)
            ? { ...prev, tasaBcv: res.rate.toFixed(2) }
            : prev
        ));
      }
    } finally {
      setLoadingBcv(false);
    }
  }, []);

  const handleSelectTasaModo = (mode: 'ninguna' | 'mayor_valor' | 'bcv') => {
    setFormData(prev => ({
      ...prev,
      tasaModo: mode,
      ...(mode === 'ninguna' ? { tasaBcv: '' } : {}),
    }));
    syncRateForMode(mode, formData.fecha, false);
  };

  const refreshSelectedRate = () => syncRateForMode(formData.tasaModo, formData.fecha, true);

  useEffect(() => {
    if (formData.tasaModo !== 'bcv') return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formData.fecha)) return;
    const year = Number(formData.fecha.slice(0, 4));
    if (year < 2020 || year > 2035) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      if (!cancelled) {
        await syncRateForMode('bcv', formData.fecha, false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [formData.fecha, formData.tasaModo, syncRateForMode]);

  const round2Num = (n: number) => Math.round(n * 100) / 100;
  const baseIvaVal = formData.incluirIva ? parseNumericInput(formData.baseImponible) : 0;
  const ivaPctVal = formData.incluirIva ? Math.max(0, parseNumericInput(formData.ivaPorcentaje)) : 0;
  const ivaMontoCalc = formData.incluirIva && baseIvaVal > 0 ? round2Num((baseIvaVal * ivaPctVal) / 100) : 0;
  const totalConIvaCalc = formData.incluirIva && baseIvaVal > 0 ? round2Num(baseIvaVal + ivaMontoCalc) : 0;

  const validMonto = formData.incluirIva && totalConIvaCalc > 0
    ? totalConIvaCalc
    : parseNumericInput(formData.monto);
  const parsedTasa = formData.tasaModo === 'ninguna' ? 0 : parseNumericInput(formData.tasaBcv);
  const equivBs = formData.moneda === 'USD' && validMonto > 0 && parsedTasa > 0 ? validMonto * parsedTasa : 0;

  const handleToggleIva = (enabled: boolean) => {
    setFormData(prev => {
      if (!enabled) {
        return { ...prev, incluirIva: false };
      }
      const existingMonto = parseNumericInput(prev.monto);
      const pct = Math.max(0, parseNumericInput(prev.ivaPorcentaje) || 16);
      const baseSeed = parseNumericInput(prev.baseImponible) > 0
        ? prev.baseImponible
        : (existingMonto > 0 ? existingMonto.toFixed(2) : '');
      const baseNum = parseNumericInput(baseSeed);
      const nextTotal = baseNum > 0 ? round2Num(baseNum + (baseNum * pct) / 100).toFixed(2) : prev.monto;
      return {
        ...prev,
        incluirIva: true,
        baseImponible: baseSeed,
        ivaPorcentaje: prev.ivaPorcentaje || '16',
        monto: nextTotal,
      };
    });
  };

  const handleBaseOrPctChange = (nextBaseStr: string, nextPctStr: string) => {
    const baseNum = parseNumericInput(nextBaseStr);
    const pctNum = Math.max(0, parseNumericInput(nextPctStr));
    const nextTotal = baseNum > 0 ? round2Num(baseNum + (baseNum * pctNum) / 100).toFixed(2) : '';
    setFormData(prev => ({
      ...prev,
      baseImponible: nextBaseStr,
      ivaPorcentaje: nextPctStr,
      monto: nextTotal || prev.monto,
    }));
  };

  const isEfectivo =
    formData.metodoPagoSugerido === 'Efectivo Divisas ($)' ||
    formData.metodoPagoSugerido === 'Efectivo Bolívares (Bs.)';

  const handleEmitir = async (e: React.FormEvent) => {
    e.preventDefault();
    if (ajusteValidationError) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Ajuste Cambiario Incompleto',
        message: ajusteValidationError,
      });
      return;
    }

    const faltantes: string[] = [];
    if (!formData.beneficiarioNombre.trim()) {
      faltantes.push(formData.tipoOperacion === 'cobro_cliente' ? 'Cliente / Razón Social' : 'Beneficiario / Pagadero a');
    }
    if (!formData.fecha.trim()) faltantes.push('Fecha de Emisión');
    if (!formData.monto && validMonto <= 0) faltantes.push('Monto Requerido');
    if (!formData.concepto.trim()) faltantes.push('Concepto / Detalle');

    if (faltantes.length > 0) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Faltan Campos Obligatorios',
        message: `Completa antes de emitir: ${faltantes.join(', ')}.`,
      });
      return;
    }

    const cedulaCheck = validateCedulaRif(formData.beneficiarioCedulaRif, false);
    if (!cedulaCheck.valid) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Cédula / R.I.F. Incompleto',
        message: cedulaCheck.error || 'Verifica la cantidad de dígitos de la Cédula o RIF.',
      });
      return;
    }

    if (!Number.isFinite(validMonto) || validMonto <= 0) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Monto Inválido',
        message: 'El monto de la requisición debe ser mayor a cero.',
      });
      return;
    }

    setIsSaving(true);
    try {
      let correlativoParaEmitir = nextCorrelativo;
      if (!correlativoLoaded) {
        const syncCheck = await supabaseLoadRequisicionesData(undefined, true);
        setRequisiciones(syncCheck.requisiciones);
        setNextCorrelativo(syncCheck.nextCorrelativo);
        if (!syncCheck.cloudSynced) {
          setAlert({
            isOpen: true,
            type: 'error',
            title: 'Sin Conexión con Base de Datos',
            message: syncCheck.error || 'No se pudo confirmar el correlativo en Postgres.',
          });
          return;
        }
        setCorrelativoLoaded(true);
        correlativoParaEmitir = syncCheck.nextCorrelativo;
      }

      const now = new Date();
      const nuevaReq: RequisicionPago = {
        id: `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        numeroRequisicion: correlativoParaEmitir,
        tipoOperacion: formData.tipoOperacion,
        conceptoCategoria: formData.conceptoCategoria,
        beneficiarioNombre: formData.beneficiarioNombre.trim(),
        beneficiarioCedulaRif: formData.beneficiarioCedulaRif.trim().toUpperCase() || undefined,
        beneficiarioTelefono: formData.beneficiarioTelefono.trim() || undefined,
        beneficiarioDireccion: formData.beneficiarioDireccion.trim() || undefined,
        expedienteRelacionado: formData.expedienteRelacionado.trim() || undefined,
        concepto: formData.concepto.trim(),
        monto: validMonto,
        moneda: formData.moneda,
        incluirIva: formData.incluirIva || undefined,
        baseImponible: formData.incluirIva && baseIvaVal > 0 ? baseIvaVal : undefined,
        ivaPorcentaje: formData.incluirIva ? ivaPctVal : undefined,
        ivaMonto: formData.incluirIva && ivaMontoCalc > 0 ? ivaMontoCalc : undefined,
        tasaModo: formData.moneda === 'USD' ? formData.tasaModo : 'ninguna',
        tasaBcv: parsedTasa > 0 ? parsedTasa : undefined,
        montoEquivalente: equivBs > 0 ? equivBs : undefined,
        fecha: formData.fecha || now.toISOString().split('T')[0],
        fechaLimitePago: formData.fechaLimitePago.trim() || undefined,
        metodoPagoSugerido: formData.metodoPagoSugerido,
        bancoDestino: isEfectivo ? undefined : (formData.bancoDestino.trim() || undefined),
        referenciaPago: isEfectivo ? undefined : (formData.referenciaPago.trim() || undefined),
        notaVisible: formData.notaVisible.trim() || undefined,
        ajusteCambiario: ajusteCambiario
          ? {
              ...ajusteCambiario,
              notaDiferencia: formData.notaVisible.trim() || ajusteCambiario.notaDiferencia,
            }
          : undefined,
        logoTipo: formData.logoTipo,
        emisorNombre: loggedUser,
        firmanteSocio: activeFirmanteSocio,
        empresaRazonSocial: formData.empresaRazonSocial.trim() || EMPRESA_CORPORATE_INFO.razonSocial,
        empresaRif: formData.empresaRif.trim() || EMPRESA_CORPORATE_INFO.rif,
        empresaDireccion: formData.empresaDireccion.trim() || EMPRESA_CORPORATE_INFO.direccion,
        estado: 'Emitida',
        created_at: now.toISOString(),
      };

      const saved = await supabaseEmitirRequisicionPago(nuevaReq);
      setRequisiciones(prev =>
        sortRequisicionesDesc([
          saved.requisicion,
          ...prev.filter(r => r.id !== saved.requisicion.id && r.numeroRequisicion !== saved.requisicion.numeroRequisicion),
        ])
      );
      setNextCorrelativo(saved.nextCorrelativo);
      setCorrelativoLoaded(true);
      setSyncError(null);

      setFormData(prev => ({
        ...prev,
        beneficiarioNombre: '',
        beneficiarioCedulaRif: '',
        beneficiarioTelefono: '',
        beneficiarioDireccion: '',
        expedienteRelacionado: '',
        concepto: '',
        monto: '',
        incluirIva: false,
        baseImponible: '',
        ivaPorcentaje: '16',
        fechaLimitePago: '',
        tasaModo: 'ninguna' as 'ninguna' | 'mayor_valor' | 'bcv',
        tasaBcv: '',
        bancoDestino: '',
        referenciaPago: '',
        notaVisible: '',
      }));
      setAjusteCambiario(undefined);
      setAjusteValidationError(null);
      setAjusteResetKey(prev => prev + 1);
      setShowExtraCliente(false);
      setShowDatosCuenta(false);
      setShowFechaLimite(false);
      setShowCalculadoraDif(false);

      setAlert({
        isOpen: true,
        type: 'success',
        title: '¡Requisición Emitida!',
        message: `Se registró ${saved.requisicion.numeroRequisicion} y se descargó el PDF oficial con membrete de ${saved.requisicion.empresaRazonSocial}.`,
      });

      exportarRequisicionPagoPDF(saved.requisicion).catch(() => {});
    } catch (err: any) {
      setAlert({
        isOpen: true,
        type: 'error',
        title: 'Error al Emitir Requisición',
        message: err?.message || 'Error guardando en PostgreSQL.',
      });
    } finally {
      setIsSaving(false);
    }
  };

  const handleToggleEstado = async (req: RequisicionPago) => {
    if (!req.cloudId) return;
    const nextEstado = req.estado === 'Pagada' ? 'Emitida' : 'Pagada';
    try {
      const updated = await supabaseUpdateRequisicionEstado(req.cloudId, nextEstado);
      setRequisiciones(prev => prev.map(r => (r.cloudId === req.cloudId ? updated : r)));
    } catch (err: any) {
      setAlert({ isOpen: true, type: 'error', title: 'Error', message: err?.message || 'No se pudo actualizar.' });
    }
  };

  const handleAnular = (req: RequisicionPago) => {
    if (!isAdminUser) return;
    setAlert({
      isOpen: true,
      type: 'warning',
      title: '¿Anular Requisición?',
      message: `¿Deseas eliminar definitivamente la requisición ${req.numeroRequisicion} (${req.beneficiarioNombre})?`,
      showCancel: true,
      onConfirm: async () => {
        setAlert(prev => ({ ...prev, isOpen: false, onConfirm: undefined, showCancel: false }));
        try {
          const res = await supabaseAnularRequisicionPago(req.id, req.numeroRequisicion, req.cloudId, loggedUser);
          setRequisiciones(prev => prev.filter(r => r.id !== req.id && r.numeroRequisicion !== req.numeroRequisicion));
          if (res.nextCorrelativo) setNextCorrelativo(res.nextCorrelativo);
          setAlert({
            isOpen: true,
            type: 'info',
            title: 'Requisición Anulada',
            message: `La requisición ${req.numeroRequisicion} fue eliminada del sistema.${res.nextCorrelativo ? `\n\nSiguiente correlativo disponible: ${res.nextCorrelativo}` : ''}`,
          });
        } catch (err: any) {
          setAlert({ isOpen: true, type: 'error', title: 'Error', message: err?.message || 'No se pudo anular.' });
        }
      },
    });
  };

  const handleShareWhatsApp = (req: RequisicionPago) => {
    const montoTxt = req.moneda === 'USD' ? `$${formatMoneyEs(req.monto)}` : `Bs. ${formatMoneyEs(req.monto)}`;
    const destLabel = req.tipoOperacion === 'cobro_cliente' ? 'Cliente' : 'Beneficiario';
    const text =
      `*REQUISICIÓN DE PAGO — ${req.empresaRazonSocial || EMPRESA_CORPORATE_INFO.razonSocial}*\n` +
      `*Nº:* ${req.numeroRequisicion}\n` +
      `*Concepto:* ${req.conceptoCategoria} — ${req.concepto}\n` +
      `*${destLabel}:* ${req.beneficiarioNombre}\n` +
      (req.beneficiarioCedulaRif ? `*R.I.F. / C.I.:* ${req.beneficiarioCedulaRif}\n` : '') +
      `*Monto:* ${montoTxt}\n` +
      `*Fecha:* ${req.fecha}\n` +
      (req.fechaLimitePago ? `*Pagar antes de:* ${req.fechaLimitePago}\n` : '') +
      (req.notaVisible ? `*Nota:* ${req.notaVisible}\n` : '') +
      `*RIF Emisor:* ${req.empresaRif || EMPRESA_CORPORATE_INFO.rif}`;
    window.open(`https://wa.me/?text=${encodeURIComponent(text)}`, '_blank');
  };

  const kpis = useMemo(() => {
    let totalUsd = 0;
    let totalVes = 0;
    let pendientes = 0;
    let pagadas = 0;
    requisiciones.forEach(r => {
      if (r.estado === 'Pagada') pagadas++;
      else if (r.estado !== 'Anulada') pendientes++;
      if (r.moneda === 'USD') totalUsd += r.monto;
      else totalVes += r.monto;
    });
    return { total: requisiciones.length, pendientes, pagadas, totalUsd, totalVes };
  }, [requisiciones]);

  const filteredList = useMemo(() => {
    const filtered = requisiciones.filter(r => {
      if (filterEstado !== 'todos' && r.estado !== filterEstado) return false;
      if (filterMoneda !== 'todas' && r.moneda !== filterMoneda) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        return (
          r.numeroRequisicion.toLowerCase().includes(q) ||
          r.beneficiarioNombre.toLowerCase().includes(q) ||
          r.conceptoCategoria.toLowerCase().includes(q) ||
          r.concepto.toLowerCase().includes(q)
        );
      }
      return true;
    });
    const sorted = sortRequisicionesDesc(filtered);
    return sortOrder === 'asc' ? [...sorted].reverse() : sorted;
  }, [requisiciones, filterEstado, filterMoneda, searchQuery, sortOrder]);

  const totalPages = Math.max(1, Math.ceil(filteredList.length / itemsPerPage));
  const safePage = Math.min(currentPage, totalPages);
  const startIdx = (safePage - 1) * itemsPerPage;
  const paginatedList = itemsPerPage >= 9999 ? filteredList : filteredList.slice(startIdx, startIdx + itemsPerPage);

  return (
    <div className="space-y-6 animate-in fade-in duration-300">
      {/* Encabezado Ejecutivo */}
      <div className="bg-white rounded-3xl border border-blue-200 shadow-md shadow-blue-950/8 p-6 lg:p-7">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 pb-5 border-b border-blue-100">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-indigo-100/80 text-[#1e3a8a] border border-indigo-200 text-xs font-bold uppercase tracking-wider mb-2">
              <FileCheck2 className="w-3.5 h-3.5 text-indigo-700" />
              <span>Órdenes &amp; Requisiciones Administrativas</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900">
              Requisiciones de Pago
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1">
              Emisión formal con RIF, dirección corporativa, fecha límite de pago, diferencial cambiario y espacios de sello/firma.
            </p>
          </div>

          <div className="flex items-center gap-2.5 flex-wrap">
            <div className="px-3.5 py-2 rounded-2xl bg-slate-900 text-white font-mono text-xs font-extrabold flex items-center gap-2">
              <span className="text-sky-300">Siguiente:</span>
              <span>{nextCorrelativo}</span>
            </div>

            <div className="inline-flex items-center gap-1 p-1 rounded-2xl bg-slate-100 border border-slate-200/80">
              <button
                type="button"
                onClick={() => setSubTab('emitir')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                  subTab === 'emitir'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <FileText className="w-3.5 h-3.5" />
                <span>Formulario</span>
              </button>

              <button
                type="button"
                onClick={() => setSubTab('historial')}
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${
                  subTab === 'historial'
                    ? 'bg-white text-blue-700 shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <History className="w-3.5 h-3.5" />
                <span>Historial ({requisiciones.length})</span>
              </button>
            </div>
          </div>
        </div>

        {/* KPIs */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 pt-5">
          <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">Total Emitidas</span>
            <p className="text-xl font-black text-slate-900 mt-0.5 tabular-nums">{kpis.total}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-amber-50/70 border border-amber-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-amber-800 block">Pendientes de Pago</span>
            <p className="text-xl font-black text-amber-950 mt-0.5 tabular-nums">{kpis.pendientes}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-emerald-50/70 border border-emerald-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-emerald-800 block">Pagadas</span>
            <p className="text-xl font-black text-emerald-950 mt-0.5 tabular-nums">{kpis.pagadas}</p>
          </div>
          <div className="p-3.5 rounded-2xl bg-blue-50/70 border border-blue-200/80">
            <span className="text-[10px] font-bold uppercase tracking-wider text-blue-800 block">Acumulado USD / Bs.</span>
            <p className="text-base font-black text-blue-950 mt-0.5 tabular-nums">
              $ {formatMoneyEs(kpis.totalUsd)}
            </p>
            {kpis.totalVes > 0 && (
              <span className="text-[11px] font-bold text-slate-600 block">Bs. {formatMoneyEs(kpis.totalVes)}</span>
            )}
          </div>
        </div>

        {syncError && (
          <div className="mt-4 p-3 rounded-xl bg-rose-50 border border-rose-200 text-xs text-rose-700 font-semibold">
            {syncError}
          </div>
        )}
      </div>

      {/* PESTAÑA 1: FORMULARIO GUIADO + VISTA PREVIA */}
      {subTab === 'emitir' && (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
          <div className="xl:col-span-8 bg-white rounded-3xl p-5 sm:p-7 border border-slate-200/90 shadow-2xs">
            <form noValidate onSubmit={handleEmitir} className="space-y-5">
              {/* SELECTOR PRINCIPAL: ¿QUÉ VAS A HACER HOY? */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
                    ¿Qué vas a emitir hoy?
                  </span>
                  <button
                    type="button"
                    onClick={() => setShowMembreteConfig(prev => !prev)}
                    className="text-[11px] font-bold text-slate-500 hover:text-blue-700 cursor-pointer flex items-center gap-1"
                  >
                    <Building2 className="w-3.5 h-3.5" />
                    <span>Membrete: {formData.empresaRazonSocial}</span>
                    {showMembreteConfig ? <ChevronUp className="w-3 h-3" /> : <ChevronDown className="w-3 h-3" />}
                  </button>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <button
                    type="button"
                    onClick={() => handleSelectOperacion('cobro_cliente')}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${
                      formData.tipoOperacion === 'cobro_cliente'
                        ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-500/20 shadow-xs'
                        : 'bg-slate-50/70 border-slate-200 hover:bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      formData.tipoOperacion === 'cobro_cliente' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
                    }`}>
                      <ArrowDownLeft className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <span className="text-xs font-black uppercase tracking-wide text-slate-900 block">
                        Cobrar a un Cliente
                      </span>
                      <span className="text-[11px] text-slate-600 font-medium block mt-0.5 leading-snug">
                        Honorarios del mes, diferencial cambiario o cobro de aranceles al cliente.
                      </span>
                    </div>
                  </button>

                  <button
                    type="button"
                    onClick={() => handleSelectOperacion('egreso')}
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${
                      formData.tipoOperacion === 'egreso'
                        ? 'bg-slate-900 border-slate-900 text-white ring-2 ring-slate-900/15 shadow-xs'
                        : 'bg-slate-50/70 border-slate-200 hover:bg-white hover:border-slate-300'
                    }`}
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${
                      formData.tipoOperacion === 'egreso' ? 'bg-white/15 text-amber-300' : 'bg-white text-slate-600 border border-slate-200'
                    }`}>
                      <ArrowUpRight className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <span className={`text-xs font-black uppercase tracking-wide block ${
                        formData.tipoOperacion === 'egreso' ? 'text-white' : 'text-slate-900'
                      }`}>
                        Pago Interno / Viático
                      </span>
                      <span className={`text-[11px] font-medium block mt-0.5 leading-snug ${
                        formData.tipoOperacion === 'egreso' ? 'text-slate-300' : 'text-slate-600'
                      }`}>
                        Viáticos para abogado/asistente, traslados a tribunal o pago a proveedor.
                      </span>
                    </div>
                  </button>
                </div>

                {showMembreteConfig && (
                  <div className="rounded-2xl border border-slate-200 bg-slate-50/90 p-3.5 grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Logo en el PDF</label>
                      <select
                        value={formData.logoTipo}
                        onChange={(e) => setFormData(prev => ({ ...prev, logoTipo: e.target.value as TipoLogoDocumento }))}
                        className="w-full px-3 py-2 bg-white rounded-xl border border-slate-200 text-xs font-bold text-slate-800 outline-none focus:border-blue-500"
                      >
                        <option value="empresa">Logo Oficial Román &amp; Delgado (Balanza)</option>
                        <option value="kant">Logo Plataforma KANT</option>
                      </select>
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">R.I.F. Emisor</label>
                      <input
                        type="text"
                        value={formData.empresaRif}
                        onChange={(e) => setFormData(prev => ({ ...prev, empresaRif: e.target.value }))}
                        className="w-full px-3 py-2 bg-white rounded-xl border border-slate-200 text-xs font-bold font-mono text-slate-800 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Razón Social</label>
                      <input
                        type="text"
                        value={formData.empresaRazonSocial}
                        onChange={(e) => setFormData(prev => ({ ...prev, empresaRazonSocial: e.target.value }))}
                        className="w-full px-3 py-2 bg-white rounded-xl border border-slate-200 text-xs font-bold text-slate-800 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Dirección Fiscal</label>
                      <input
                        type="text"
                        value={formData.empresaDireccion}
                        onChange={(e) => setFormData(prev => ({ ...prev, empresaDireccion: e.target.value }))}
                        className="w-full px-3 py-2 bg-white rounded-xl border border-slate-200 text-xs font-medium text-slate-800 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}
              </div>

              {/* 1. DESTINATARIO / CLIENTE Y CASO */}
              <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-5 border border-slate-200/80 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center">
                      <User className="w-3.5 h-3.5" />
                    </span>
                    <span>{formData.tipoOperacion === 'cobro_cliente' ? '1. ¿A qué cliente le cobras?' : '1. ¿A quién se le paga / asigna?'}</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => setShowExtraCliente(prev => !prev)}
                    className="text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
                  >
                    {showExtraCliente ? 'Ocultar teléfono y dirección' : '+ Teléfono / Dirección Fiscal'}
                  </button>
                </div>

                {/* Categorías filtradas según lo elegido arriba */}
                <div className="flex flex-wrap gap-2">
                  {visibleCategorias.map(cat => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => {
                        setFormData(prev => ({ ...prev, conceptoCategoria: cat }));
                        if (cat === 'Diferencial Cambiario') setShowCalculadoraDif(true);
                      }}
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${
                        formData.conceptoCategoria === cat
                          ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                {/* Autocompletar desde clientes/destinatarios previos */}
                {recentContacts.length > 0 && (
                  <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 mr-1">
                      Recientes:
                    </span>
                    {recentContacts.map(rc => (
                      <button
                        key={rc.id}
                        type="button"
                        onClick={() => handleApplyRecentContact(rc)}
                        className="px-2.5 py-1 rounded-lg bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-800 border border-slate-200 text-[11px] font-bold cursor-pointer transition-colors"
                      >
                        {rc.beneficiarioNombre}
                      </button>
                    ))}
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <div className="sm:col-span-2">
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      {formData.tipoOperacion === 'cobro_cliente' ? 'Cliente / Empresa a Cobrar *' : 'Beneficiario / Pagadero a *'}
                    </label>
                    <input
                      type="text"
                      required
                      placeholder={formData.tipoOperacion === 'cobro_cliente' ? 'Ej: SOLUCIONES VIN-AGRO, C.A.' : 'Nombre completo del abogado, proveedor o entidad'}
                      value={formData.beneficiarioNombre}
                      onChange={(e) => setFormData(prev => ({ ...prev, beneficiarioNombre: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                  <CedulaRifInput
                    label="Cédula / R.I.F. (opcional)"
                    value={formData.beneficiarioCedulaRif}
                    onChange={(next) => setFormData(prev => ({ ...prev, beneficiarioCedulaRif: next }))}
                  />

                  <div className="sm:col-span-2 lg:col-span-3">
                    <ExpedienteComboboxInput
                      label="Expediente / Asunto Relacionado (opcional)"
                      value={formData.expedienteRelacionado}
                      expedientesList={expedientesList}
                      onChange={(nextVal) => setFormData(prev => ({ ...prev, expedienteRelacionado: nextVal }))}
                    />
                  </div>

                  {showExtraCliente && (
                    <>
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1 flex items-center gap-1">
                          <Phone className="w-3 h-3 text-slate-400" />
                          <span>Teléfono</span>
                        </label>
                        <input
                          type="text"
                          placeholder="0414-..."
                          value={formData.beneficiarioTelefono}
                          onChange={(e) => setFormData(prev => ({ ...prev, beneficiarioTelefono: e.target.value }))}
                          className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-medium text-slate-900 outline-none focus:border-blue-500"
                        />
                      </div>
                      <div className="sm:col-span-1 lg:col-span-2">
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">
                          Dirección Fiscal <span className="text-slate-400 font-normal">(se imprime en el encabezado)</span>
                        </label>
                        <input
                          type="text"
                          placeholder="Ej: Av. Madariaga, Sector La Sabana, Monagas"
                          value={formData.beneficiarioDireccion}
                          onChange={(e) => setFormData(prev => ({ ...prev, beneficiarioDireccion: e.target.value }))}
                          className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-medium text-slate-900 outline-none focus:border-blue-500"
                        />
                      </div>
                    </>
                  )}
                </div>
              </div>

              {/* 2. MONTO, FECHA Y FORMA DE PAGO */}
              <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-5 border border-slate-200/80 space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center">
                      <Calendar className="w-3.5 h-3.5" />
                    </span>
                    <span>2. Monto, Moneda y Forma de Pago</span>
                  </span>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {!isEfectivo && (
                      <button
                        type="button"
                        onClick={() => setShowDatosCuenta(prev => !prev)}
                        className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                          showDatosCuenta || formData.bancoDestino || formData.referenciaPago
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                      >
                        + Banco / Ref.
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setShowFechaLimite(prev => !prev)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                        showFechaLimite || formData.fechaLimitePago
                          ? 'bg-amber-600 text-white border-amber-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                      }`}
                    >
                      + Fecha límite
                    </button>
                    <button
                      type="button"
                      onClick={() => handleToggleIva(!formData.incluirIva)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${
                        formData.incluirIva
                          ? 'bg-emerald-600 text-white border-emerald-600'
                          : 'bg-white text-slate-600 border-slate-200 hover:bg-emerald-50'
                      }`}
                    >
                      {formData.incluirIva ? '✓ IVA 16%' : '+ IVA 16%'}
                    </button>
                  </div>
                </div>

                {/* Fila principal limpia: Moneda | Monto | Forma de pago | Fecha */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Moneda *</label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-xl border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, moneda: 'USD' }))}
                        className={`py-2 px-2 rounded-lg text-xs font-extrabold cursor-pointer transition-all ${
                          formData.moneda === 'USD'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        $ USD
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, moneda: 'VES' }))}
                        className={`py-2 px-2 rounded-lg text-xs font-extrabold cursor-pointer transition-all ${
                          formData.moneda === 'VES'
                            ? 'bg-blue-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                        }`}
                      >
                        Bs.
                      </button>
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      {formData.incluirIva ? 'Total con IVA *' : `Monto (${formData.moneda === 'USD' ? '$ USD' : 'Bs.'}) *`}
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-500">
                        {formData.moneda === 'USD' ? '$' : 'Bs.'}
                      </span>
                      <input
                        type="text"
                        required
                        readOnly={formData.incluirIva && baseIvaVal > 0}
                        placeholder="0.00"
                        value={formData.incluirIva && totalConIvaCalc > 0 ? totalConIvaCalc.toFixed(2) : formData.monto}
                        onChange={(e) => setFormData(prev => ({ ...prev, monto: e.target.value }))}
                        className={`w-full pl-9 pr-3 py-2.5 rounded-xl border text-sm font-black font-mono text-slate-900 outline-none focus:border-blue-500 ${
                          formData.incluirIva && baseIvaVal > 0 ? 'bg-emerald-50 border-emerald-300' : 'bg-white border-slate-200'
                        }`}
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">¿Cómo se paga?</label>
                    <select
                      value={formData.metodoPagoSugerido}
                      onChange={(e) => setFormData(prev => ({ ...prev, metodoPagoSugerido: e.target.value as MetodoPagoCliente }))}
                      className="w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-bold text-slate-800 outline-none focus:border-blue-500"
                    >
                      {METODOS_PAGO.map(m => <option key={m} value={m}>{m}</option>)}
                    </select>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Fecha *</label>
                    <input
                      type="date"
                      required
                      value={formData.fecha}
                      onChange={(e) => setFormData(prev => ({ ...prev, fecha: e.target.value }))}
                      className="w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                {/* ¿Se paga solo en $ / USDT o con equivalente en Bolívares? */}
                {formData.moneda === 'USD' && (
                  <div className="bg-white rounded-2xl border border-slate-200/90 p-3.5 space-y-2.5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="text-[11px] font-bold text-slate-700">
                        ¿Imprimir equivalente en Bolívares en el PDF?
                      </span>
                      <div className="flex flex-wrap items-center gap-1 bg-slate-100 p-1 rounded-xl border border-slate-200">
                        <button
                          type="button"
                          onClick={() => handleSelectTasaModo('ninguna')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                            formData.tasaModo === 'ninguna'
                              ? 'bg-slate-900 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          No (Solo $ / USDT)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectTasaModo('mayor_valor')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                            formData.tasaModo === 'mayor_valor'
                              ? 'bg-blue-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Sí, Tasa Mayor Valor
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectTasaModo('bcv')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                            formData.tasaModo === 'bcv'
                              ? 'bg-emerald-600 text-white shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          Sí, Tasa BCV
                        </button>
                      </div>
                    </div>

                    {formData.tasaModo !== 'ninguna' && (
                      <div className="flex flex-col sm:flex-row sm:items-center gap-2 pt-1 border-t border-slate-100">
                        <div className="flex items-center gap-2">
                          <input
                            type="text"
                            placeholder={formData.tasaModo === 'mayor_valor' ? 'ej: 1076.47' : '934.30'}
                            value={formData.tasaBcv}
                            onChange={(e) => setFormData(prev => ({ ...prev, tasaBcv: e.target.value }))}
                            className="w-40 px-3 py-2 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold font-mono text-slate-900 outline-none focus:border-blue-500"
                          />
                          <button
                            type="button"
                            onClick={refreshSelectedRate}
                            disabled={loadingBcv}
                            className="inline-flex items-center gap-1 px-2.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-[11px] font-bold text-slate-700 cursor-pointer shrink-0"
                          >
                            <RefreshCw className={`w-3 h-3 ${loadingBcv ? 'animate-spin' : ''}`} />
                            <span>{loadingBcv ? 'Buscando...' : 'Actualizar'}</span>
                          </button>
                        </div>
                        {equivBs > 0 && (
                          <span className="text-[11px] text-emerald-700 font-bold">
                            Equiv. ({formData.tasaModo === 'mayor_valor' ? 'Mayor Tasa' : 'BCV'}): Bs. {formatMoneyEs(equivBs)}
                          </span>
                        )}
                      </div>
                    )}
                  </div>
                )}

                {/* Banco / Referencia (opcional, desplegable) */}
                {(showDatosCuenta || Boolean(formData.bancoDestino) || Boolean(formData.referenciaPago)) && !isEfectivo && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 bg-white p-3.5 rounded-2xl border border-slate-200">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1 flex items-center gap-1">
                        <Landmark className="w-3 h-3 text-slate-400" />
                        <span>Banco / Cuenta</span>
                      </label>
                      <input
                        type="text"
                        placeholder="Banesco / Banco del Tesoro / Binance"
                        value={formData.bancoDestino}
                        onChange={(e) => setFormData(prev => ({ ...prev, bancoDestino: e.target.value }))}
                        className="w-full px-3 py-2 bg-slate-50 rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Dato de Pago / Wallet / Referencia</label>
                      <input
                        type="text"
                        placeholder="Teléfono / Cuenta / Correo Binance"
                        value={formData.referenciaPago}
                        onChange={(e) => setFormData(prev => ({ ...prev, referenciaPago: e.target.value }))}
                        className="w-full px-3 py-2 bg-slate-50 rounded-xl border border-slate-200 text-xs font-mono font-semibold text-slate-800 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}

                {/* Fecha límite (opcional, desplegable) */}
                {(showFechaLimite || Boolean(formData.fechaLimitePago)) && (
                  <div className="bg-amber-50/60 border border-amber-200 rounded-2xl p-3.5 flex flex-wrap items-center justify-between gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-amber-950 block">Debe pagarse antes de:</label>
                      <span className="text-[10px] text-amber-800">Se imprime en el PDF como fecha límite.</span>
                    </div>
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, fechaLimitePago: addDaysFromToday(3) }))}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 cursor-pointer"
                      >
                        +3 días
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, fechaLimitePago: addDaysFromToday(7) }))}
                        className="px-2.5 py-1.5 rounded-lg bg-white border border-amber-300 text-[11px] font-bold text-amber-900 cursor-pointer"
                      >
                        +7 días
                      </button>
                      <input
                        type="date"
                        value={formData.fechaLimitePago}
                        onChange={(e) => setFormData(prev => ({ ...prev, fechaLimitePago: e.target.value }))}
                        className="px-3 py-1.5 rounded-xl border border-amber-300 bg-white text-xs font-bold text-slate-900 outline-none"
                      />
                      {formData.fechaLimitePago && (
                        <button
                          type="button"
                          onClick={() => setFormData(prev => ({ ...prev, fechaLimitePago: '' }))}
                          className="text-xs font-bold text-rose-600 cursor-pointer"
                        >
                          Quitar
                        </button>
                      )}
                    </div>
                  </div>
                )}

                {/* Desglose IVA opcional */}
                {formData.incluirIva && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 bg-emerald-50/70 border border-emerald-200 rounded-2xl p-3.5">
                    <div>
                      <label className="text-[11px] font-bold text-emerald-950 block mb-1">
                        Base Imponible ({formData.moneda === 'USD' ? '$ USD' : 'Bs.'}) *
                      </label>
                      <input
                        type="text"
                        placeholder="1530518.52"
                        value={formData.baseImponible}
                        onChange={(e) => handleBaseOrPctChange(e.target.value, formData.ivaPorcentaje)}
                        className="w-full px-3 py-2 bg-white rounded-xl border border-emerald-300 text-xs font-bold font-mono text-slate-900 outline-none focus:border-emerald-600"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-emerald-950 block mb-1">IVA (%)</label>
                      <input
                        type="text"
                        value={formData.ivaPorcentaje}
                        onChange={(e) => handleBaseOrPctChange(formData.baseImponible, e.target.value)}
                        className="w-full px-3 py-2 bg-white rounded-xl border border-emerald-300 text-xs font-bold font-mono text-slate-900 outline-none focus:border-emerald-600"
                      />
                    </div>
                    <div className="flex flex-col justify-center">
                      <span className="text-[10px] font-bold uppercase text-emerald-800">Monto IVA ({ivaPctVal}%):</span>
                      <span className="text-sm font-black font-mono text-emerald-900">
                        {formData.moneda === 'USD' ? `$ ${formatMoneyEs(ivaMontoCalc)}` : `Bs. ${formatMoneyEs(ivaMontoCalc)}`}
                      </span>
                    </div>
                  </div>
                )}

                {/* Calculadora de Diferencial Cambiario: visible cuando aplica o bajo pedido */}
                {formData.conceptoCategoria === 'Diferencial Cambiario' || showCalculadoraDif || Boolean(ajusteCambiario) ? (
                  <AjusteTasaCambiariaCard
                    key={ajusteResetKey}
                    mode="requisicion"
                    defaultDate={formData.fecha}
                    onChange={setAjusteCambiario}
                    onValidationErrorChange={setAjusteValidationError}
                    onApplyToDocument={({ montoUsd, moneda, tasaBcvReferencia, notaTexto }) => {
                      setFormData(prev => ({
                        ...prev,
                        moneda: moneda || 'USD',
                        monto: montoUsd.toFixed(2),
                        tasaModo: tasaBcvReferencia ? 'bcv' : 'ninguna',
                        tasaBcv: tasaBcvReferencia ? tasaBcvReferencia.toFixed(2) : prev.tasaBcv,
                        notaVisible: notaTexto,
                      }));
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    onClick={() => setShowCalculadoraDif(true)}
                    className="text-[11px] font-bold text-amber-800 hover:underline cursor-pointer"
                  >
                    + ¿Necesitas calcular diferencial de un pago anterior en Bs.? (Abrir calculadora)
                  </button>
                )}
              </div>

              {/* 3. CONCEPTO Y NOTA EN PDF */}
              <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-5 border border-slate-200/80 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                      <FileText className="w-3.5 h-3.5" />
                    </span>
                    <span>3. ¿Por qué concepto?</span>
                  </span>
                </div>

                {/* Plantillas contextuales según Cobro a Cliente vs Egreso */}
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider flex items-center gap-1">
                    <Lightbulb className="w-3.5 h-3.5 text-blue-600" /> Llenar en 1 clic:
                  </span>
                  {formData.tipoOperacion === 'cobro_cliente' ? (
                    <>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({
                          ...prev,
                          conceptoCategoria: 'Honorarios / Servicios Externos',
                          concepto: getCurrentMonthConcept(),
                        }))}
                        className="px-3 py-1.5 bg-white hover:bg-blue-50 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Honorarios del Mes
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({
                          ...prev,
                          metodoPagoSugerido: 'USDT (Binance)',
                          tasaModo: 'ninguna',
                          tasaBcv: '',
                          notaVisible: 'Condición de pago: Pagadero únicamente en USDT o dólares americanos ($ USD).',
                        }))}
                        className="px-3 py-1.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Nota: Solo USDT
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({
                          ...prev,
                          tasaModo: prev.tasaModo === 'bcv' ? 'ninguna' : prev.tasaModo,
                          ...(prev.tasaModo === 'bcv' ? { tasaBcv: '' } : {}),
                          notaVisible: 'Condición de pago: Pagadero en dólares americanos ($ USD) o su equivalente en Bolívares (Bs.) a la tasa más alta del mercado vigente para la fecha de pago.',
                        }))}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Nota: $ o Bs. (Mayor Tasa)
                      </button>
                    </>
                  ) : (
                    <>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, conceptoCategoria: 'Viáticos', concepto: 'Asignación de viáticos y traslados para diligencias en tribunales / registros.' }))}
                        className="px-3 py-1.5 bg-white hover:bg-blue-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold cursor-pointer"
                      >
                        Viáticos / Traslados
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, conceptoCategoria: 'Gastos de Tribunal / Aranceles', concepto: 'Requisición de fondos para aranceles judiciales, timbres fiscales y copias certificadas.' }))}
                        className="px-3 py-1.5 bg-white hover:bg-emerald-50 text-slate-700 border border-slate-200 rounded-xl text-xs font-semibold cursor-pointer"
                      >
                        Aranceles / Copias
                      </button>
                    </>
                  )}
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Concepto / Detalle * (se imprime en el PDF)</label>
                  <textarea
                    rows={2}
                    required
                    placeholder={formData.tipoOperacion === 'cobro_cliente' ? 'Ej: HONORARIOS PROFESIONALES MES DE DICIEMBRE 2026' : 'Ej: Viáticos traslado a Caracas para diligencia...'}
                    value={formData.concepto}
                    onChange={(e) => setFormData(prev => ({ ...prev, concepto: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 outline-none focus:border-blue-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    Condición / Nota visible en PDF <span className="text-slate-400 font-normal">(opcional)</span>
                  </label>
                  <textarea
                    rows={2}
                    placeholder="Ej: Pagadero en USDT o dólares americanos..."
                    value={formData.notaVisible}
                    onChange={(e) => setFormData(prev => ({ ...prev, notaVisible: e.target.value }))}
                    className="w-full px-3.5 py-2 bg-white rounded-xl border border-slate-200 text-xs font-medium text-slate-800 outline-none focus:border-amber-500"
                  />
                </div>
              </div>

              <div className="pt-2 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-2 text-xs text-slate-500 font-medium flex-wrap">
                  <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Emitido por: <strong className="text-slate-800">{loggedUser}</strong></span>
                  <span className="text-slate-300">&bull;</span>
                  <span>Firma y Sello: <strong className="text-blue-800">{activeFirmanteSocio === 'luis' ? 'Dr. Luis Delgado' : 'Dr. Víctor Román'}</strong></span>
                </div>

                <button
                  type="submit"
                  disabled={isSaving}
                  className="w-full sm:w-auto px-7 py-3.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white font-bold text-xs sm:text-sm rounded-2xl shadow-md shadow-blue-600/20 active:scale-95 transition-all cursor-pointer flex items-center justify-center gap-2.5"
                >
                  {isSaving ? (
                    <>
                      <RefreshCw className="w-4 h-4 animate-spin" />
                      <span>Emitiendo Requisición...</span>
                    </>
                  ) : (
                    <>
                      <Download className="w-4 h-4" />
                      <span>Emitir Requisición y Descargar PDF</span>
                    </>
                  )}
                </button>
              </div>
            </form>
          </div>

          {/* Vista Previa en Vivo */}
          <div className="xl:col-span-4 xl:sticky xl:top-20">
            <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
              <div className="bg-slate-900 px-5 py-4 text-white flex items-center justify-between gap-3">
                <div className="flex items-center gap-3 min-w-0">
                  <img
                    src={formData.logoTipo === 'kant' ? '/dog_logo.png' : '/logo.png'}
                    alt="Logo corporativo"
                    className={`w-10 h-10 object-contain rounded-lg shrink-0 ${formData.logoTipo === 'kant' ? 'bg-blue-50 p-1' : 'bg-slate-800 p-1'}`}
                  />
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-sky-300 block">
                      {formData.tipoOperacion === 'cobro_cliente' ? 'Cobro a Cliente' : 'Orden de Pago'}
                    </span>
                    <h4 className="text-xs font-black tracking-tight truncate">{formData.empresaRazonSocial}</h4>
                    <span className="text-[10px] text-slate-300 font-mono block">RIF: {formData.empresaRif}</span>
                  </div>
                </div>
                <span className="px-2.5 py-1 rounded-lg bg-white/10 border border-white/20 text-amber-300 font-mono text-[11px] font-bold whitespace-nowrap">
                  {nextCorrelativo}
                </span>
              </div>

              <div className="p-5 space-y-3.5 text-xs">
                <p className="text-[10px] text-slate-500 leading-snug border-b border-slate-100 pb-2.5">
                  {formData.empresaDireccion}
                </p>

                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <span className="px-2.5 py-1 rounded-lg text-[11px] font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                    {formData.conceptoCategoria}
                  </span>
                  {formData.fechaLimitePago && (
                    <span className="font-semibold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-1 rounded-lg flex items-center gap-1">
                      <Clock className="w-3 h-3" />
                      <span>Antes de: {formData.fechaLimitePago}</span>
                    </span>
                  )}
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                    {formData.incluirIva ? 'Total Requerido (con IVA)' : 'Monto Requerido'}
                  </span>
                  <p className="text-3xl font-black text-slate-900 tabular-nums">
                    {formData.moneda === 'USD' ? `$ ${formatMoneyEs(validMonto)}` : `Bs. ${formatMoneyEs(validMonto)}`}
                  </p>
                  {formData.incluirIva && baseIvaVal > 0 && (
                    <span className="text-[11px] font-semibold text-slate-600 block">
                      Base: {formData.moneda === 'USD' ? `$ ${formatMoneyEs(baseIvaVal)}` : `Bs. ${formatMoneyEs(baseIvaVal)}`} + IVA {ivaPctVal}%: {formData.moneda === 'USD' ? `$ ${formatMoneyEs(ivaMontoCalc)}` : `Bs. ${formatMoneyEs(ivaMontoCalc)}`}
                    </span>
                  )}
                  {equivBs > 0 && (
                    <span className="text-[11px] font-bold text-emerald-700 block">
                      Equiv ({formData.tasaModo === 'mayor_valor' ? 'Mayor Tasa' : 'BCV'}): Bs. {formatMoneyEs(equivBs)}
                    </span>
                  )}
                </div>

                <div className="space-y-2 divide-y divide-slate-100">
                  <div className="flex justify-between gap-2 pt-1">
                    <span className="text-slate-500 shrink-0">{formData.tipoOperacion === 'cobro_cliente' ? 'Cliente:' : 'Beneficiario:'}</span>
                    <strong className="text-slate-900 text-right break-words min-w-0">{formData.beneficiarioNombre || 'Por definir'}</strong>
                  </div>
                  {formData.expedienteRelacionado && (
                    <div className="flex justify-between items-start gap-2 pt-2">
                      <span className="text-slate-500 shrink-0">Exp. / Ref.:</span>
                      <span className="font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded text-[11px] text-right break-words min-w-0">
                        {formData.expedienteRelacionado}
                      </span>
                    </div>
                  )}
                  {formData.beneficiarioDireccion && (
                    <div className="pt-2 text-[11px] text-slate-600">
                      <span className="text-slate-400 font-bold block">Dir. Fiscal:</span>
                      <span className="line-clamp-2">{formData.beneficiarioDireccion}</span>
                    </div>
                  )}
                  <div className="flex justify-between gap-2 pt-2">
                    <span className="text-slate-500">Emisión:</span>
                    <strong className="text-slate-800">{formData.fecha}</strong>
                  </div>
                  <div className="flex justify-between gap-2 pt-2">
                    <span className="text-slate-500">Vía de Pago:</span>
                    <strong className="text-slate-800">{formData.metodoPagoSugerido}</strong>
                  </div>
                </div>

                <div className="bg-slate-50 rounded-xl p-3 border border-slate-100">
                  <span className="text-[10px] font-bold uppercase text-slate-400 block mb-1">Concepto:</span>
                  <p className="text-slate-700 italic line-clamp-3">
                    &ldquo;{formData.concepto || 'Descripción pendiente...'}&rdquo;
                  </p>
                </div>

                {formData.notaVisible && (
                  <div className="bg-amber-50/90 rounded-xl p-3 border border-amber-200 text-[11px] text-amber-950">
                    <strong className="block mb-0.5">Nota visible en PDF:</strong>
                    {formData.notaVisible}
                  </div>
                )}

                <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500">
                  <span className="inline-flex items-center gap-1 text-blue-700 font-bold">
                    <Stamp className="w-3.5 h-3.5" />
                    <span>Sello &amp; Firma: {activeFirmanteSocio === 'luis' ? 'Dr. Luis Delgado' : 'Dr. Víctor Román'}</span>
                  </span>
                  <span>Media Carta</span>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* PESTAÑA 2: HISTORIAL DE REQUISICIONES */}
      {subTab === 'historial' && (
        <div className="bg-white rounded-3xl p-5 sm:p-7 border border-slate-200/90 shadow-2xs space-y-5">
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 pb-5 border-b border-slate-100">
            <div>
              <h3 className="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2.5">
                <FileCheck2 className="w-5 h-5 text-blue-600" />
                <span>Historial de Requisiciones de Pago</span>
              </h3>
              <p className="text-xs text-slate-500 font-medium mt-1">
                Control de órdenes pendientes y pagadas con correlativo {nextCorrelativo.slice(0, 11)}.
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Buscar Nº, beneficiario o concepto..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-8 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 outline-none focus:border-blue-500 focus:bg-white"
                />
                {searchQuery && (
                  <button
                    type="button"
                    onClick={() => setSearchQuery('')}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>

              <select
                value={filterEstado}
                onChange={(e) => setFilterEstado(e.target.value as any)}
                className="px-3 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              >
                <option value="todos">Estado: Todos</option>
                <option value="Emitida">Pendiente (Emitida)</option>
                <option value="Pagada">Pagada</option>
              </select>

              <select
                value={filterMoneda}
                onChange={(e) => setFilterMoneda(e.target.value as any)}
                className="px-3 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
              >
                <option value="todas">Moneda: Todas</option>
                <option value="USD">USD ($)</option>
                <option value="VES">VES (Bs.)</option>
              </select>

              <select
                value={sortOrder}
                onChange={(e) => { setSortOrder(e.target.value as 'desc' | 'asc'); setCurrentPage(1); }}
                className="px-3 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 cursor-pointer"
                title="Ordenar historial por número correlativo"
              >
                <option value="desc">Correlativo: Más nuevo</option>
                <option value="asc">Correlativo: 001 primero</option>
              </select>

              {(searchQuery || filterEstado !== 'todos' || filterMoneda !== 'todas') && (
                <button
                  type="button"
                  onClick={() => { setSearchQuery(''); setFilterEstado('todos'); setFilterMoneda('todas'); }}
                  className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-1 cursor-pointer"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Limpiar</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => loadRequisiciones(true, true)}
                className="p-2.5 bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-600 rounded-xl border border-slate-200 cursor-pointer"
                title="Recargar historial"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-blue-600' : ''}`} />
              </button>
            </div>
          </div>

          {paginatedList.length === 0 ? (
            <div className="py-12 text-center text-slate-500 bg-slate-50/70 rounded-2xl border border-slate-200/70">
              <p className="text-sm font-bold text-slate-700">No hay requisiciones registradas con esos filtros.</p>
            </div>
          ) : (
            <div className="space-y-3">
              {paginatedList.map(req => (
                <div
                  key={req.id}
                  className="p-4 rounded-2xl border border-slate-200/80 hover:border-blue-200 bg-white hover:bg-slate-50/50 transition-all flex flex-col md:flex-row md:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="font-mono text-xs font-black text-blue-800 bg-blue-50 border border-blue-200 px-2.5 py-0.5 rounded-lg">
                        {req.numeroRequisicion}
                      </span>
                      <span className="text-sm font-extrabold text-slate-900">{req.beneficiarioNombre}</span>
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                        {req.conceptoCategoria}
                      </span>
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${
                        req.estado === 'Pagada'
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-amber-50 text-amber-800 border-amber-200'
                      }`}>
                        {req.estado === 'Pagada' ? 'Pagada' : 'Pendiente'}
                      </span>
                      {req.expedienteRelacionado && (
                        <span
                          title={req.expedienteRelacionado}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 max-w-full"
                        >
                          <Briefcase className="w-3 h-3 shrink-0" />
                          <span className="truncate max-w-[260px] sm:max-w-[360px]">{req.expedienteRelacionado}</span>
                        </span>
                      )}
                    </div>

                    <p className="text-xs text-slate-700 font-medium line-clamp-2">{req.concepto}</p>
                    {req.notaVisible && (
                      <p className="text-[11px] text-amber-800 font-semibold line-clamp-1">{req.notaVisible}</p>
                    )}

                    <div className="flex items-center gap-2.5 text-[11px] text-slate-500 font-medium flex-wrap">
                      <span>Emisión: <strong className="text-slate-700">{req.fecha}</strong></span>
                      {req.fechaLimitePago && (
                        <>
                          <span>&bull;</span>
                          <span>Pagar antes de: <strong className="text-amber-800">{req.fechaLimitePago}</strong></span>
                        </>
                      )}
                      <span>&bull;</span>
                      <span>Por: <strong className="text-slate-700">{req.emisorNombre}</strong></span>
                    </div>
                  </div>

                  <div className="flex items-center justify-between md:justify-end gap-3 shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100">
                    <div className="text-left md:text-right">
                      <span className="text-lg font-black text-slate-900 tabular-nums block">
                        {req.moneda === 'USD' ? `$ ${formatMoneyEs(req.monto)}` : `Bs. ${formatMoneyEs(req.monto)}`}
                      </span>
                      {req.ajusteCambiario?.activo && req.ajusteCambiario.diferenciaPendienteUsd > 0 && (
                        <span className="text-[11px] font-bold text-amber-800 block">
                          Dif: $ {formatMoneyEs(req.ajusteCambiario.diferenciaPendienteUsd)}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-1.5">
                      {req.cloudId && (
                        <button
                          type="button"
                          onClick={() => handleToggleEstado(req)}
                          className={`px-2.5 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors flex items-center gap-1 ${
                            req.estado === 'Pagada'
                              ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                              : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border-emerald-200'
                          }`}
                          title={req.estado === 'Pagada' ? 'Marcar como pendiente' : 'Marcar como pagada'}
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          <span className="hidden sm:inline">{req.estado === 'Pagada' ? 'Pagada' : 'Pagar'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => handleDuplicateFromHistory(req)}
                        className="p-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200/70 cursor-pointer"
                        title="Usar estos datos como plantilla para una nueva requisición"
                      >
                        <Copy className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => exportarRequisicionPagoPDF(req)}
                        className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" />
                        <span>PDF</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => handleShareWhatsApp(req)}
                        className="p-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-700 border border-emerald-200/70 cursor-pointer"
                        title="Compartir por WhatsApp"
                      >
                        <Share2 className="w-4 h-4" />
                      </button>

                      {isAdminUser && (
                        <button
                          type="button"
                          onClick={() => handleAnular(req)}
                          className="p-2.5 rounded-xl bg-slate-50 hover:bg-rose-50 text-slate-400 hover:text-rose-600 border border-slate-200/70 cursor-pointer"
                          title="Anular requisición"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          )}

          <div className="pt-4 border-t border-slate-100 flex items-center justify-between gap-3 flex-wrap text-xs text-slate-500">
            <select
              value={itemsPerPage}
              onChange={(e) => { setItemsPerPage(Number(e.target.value)); setCurrentPage(1); }}
              className="bg-slate-50 border border-slate-200 text-slate-800 font-bold px-2.5 py-1.5 rounded-xl outline-none cursor-pointer"
            >
              <option value={5}>5 por página</option>
              <option value={10}>10 por página</option>
              <option value={20}>20 por página</option>
              <option value={9999}>Ver todas ({filteredList.length})</option>
            </select>

            {totalPages > 1 && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-50 font-bold cursor-pointer"
                >
                  Anterior
                </button>
                <span className="font-bold text-slate-700">Página {safePage} / {totalPages}</span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                  className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white disabled:opacity-50 font-bold cursor-pointer"
                >
                  Siguiente
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <SystemAlertModal
        isOpen={alert.isOpen}
        type={alert.type}
        title={alert.title}
        message={alert.message}
        showCancel={alert.showCancel}
        confirmText={alert.showCancel ? 'Sí, Anular' : 'Entendido'}
        cancelText="Volver"
        isDestructive={Boolean(alert.showCancel)}
        onConfirm={alert.onConfirm}
        onClose={() => setAlert(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
