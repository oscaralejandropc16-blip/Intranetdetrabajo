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
  Copy,
  Download,
  FileCheck2,
  FileText,
  History,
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
import type { AjusteTasaCambiaria, MetodoPagoCliente, ReciboCliente, RequisicionPago, TipoLogoDocumento } from '../../types/recibos';
import type { ClienteFijo } from '../../types/clientesFijos';
import {
  checkIsHectorUser,
  checkIsJefatura,
  sortRequisicionesDesc,
  supabaseAnularRequisicionPago,
  supabaseEmitirRequisicionPago,
  supabaseGetClientesFijos,
  supabaseGetExpedientes,
  supabaseLoadHonorariosData,
  supabaseLoadRequisicionesData,
  supabaseUpdateRequisicionEstado,
} from '../../lib/supabaseAdapter';
import { exportarRequisicionPagoPDF } from '../../lib/pdfExportRequisicionPago';
import { detectSocioFirmante, EMPRESA_CORPORATE_INFO } from '../../lib/pdfCorporateHeader';
import { fetchMarketParallelRate, fetchOfficialBcvByDate, formatMoneyEs, parseNumericInput } from '../../lib/exchangeRates';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';
import AjusteTasaCambiariaCard from './AjusteTasaCambiariaCard';
import CedulaRifInput from './CedulaRifInput';
import ClienteAutocompleteInput from './ClienteAutocompleteInput';
import ExpedienteComboboxInput from './ExpedienteComboboxInput';
import { validateCedulaRif } from '../../lib/cedulaRif';
import { buildKnownClientsDirectory, type KnownClientRecord } from '../../lib/knownClients';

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
  const [siblingRecibos, setSiblingRecibos] = useState<ReciboCliente[]>([]);
  const [clientesFijosList, setClientesFijosList] = useState<ClienteFijo[]>([]);
  const [loadingBcv, setLoadingBcv] = useState(false);

  const [searchQuery, setSearchQuery] = useState('');
  const [filterEstado, setFilterEstado] = useState<'todos' | 'Emitida' | 'Pagada'>('todos');
  const [filterMoneda, setFilterMoneda] = useState<'todas' | 'USD' | 'VES'>('todas');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(5);

  const [formData, setFormData] = useState({
    tipoOperacion: '' as '' | 'egreso' | 'cobro_cliente',
    conceptoCategoria: '',
    beneficiarioNombre: '',
    beneficiarioCedulaRif: '',
    beneficiarioTelefono: '',
    beneficiarioDireccion: '',
    expedienteRelacionado: '',
    concepto: '',
    monto: '',
    moneda: '' as '' | 'USD' | 'VES',
    tasaModo: '' as '' | 'ninguna' | 'mayor_valor' | 'bcv',
    tasaBcv: '',
    fecha: new Date().toISOString().split('T')[0],
    metodoPagoSugerido: '' as MetodoPagoCliente | '',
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
  const [showCalculadoraDif, setShowCalculadoraDif] = useState(false);
  const [showNotaVisible, setShowNotaVisible] = useState(false);

  const visibleCategorias = formData.tipoOperacion === 'cobro_cliente'
    ? CATEGORIAS_COBRO_CLIENTE
    : formData.tipoOperacion === 'egreso'
      ? CATEGORIAS_EGRESO
      : [];

  const knownClients = useMemo(
    () => buildKnownClientsDirectory(siblingRecibos, requisiciones, expedientesList, clientesFijosList),
    [siblingRecibos, requisiciones, expedientesList, clientesFijosList]
  );

  const handleSelectClient = (client: KnownClientRecord) => {
    setFormData(prev => ({
      ...prev,
      beneficiarioNombre: client.nombre,
      beneficiarioCedulaRif: client.cedulaRif || prev.beneficiarioCedulaRif,
      beneficiarioTelefono: client.telefono || prev.beneficiarioTelefono,
      beneficiarioDireccion: client.direccion || prev.beneficiarioDireccion,
      expedienteRelacionado: prev.expedienteRelacionado || client.expedienteRelacionado || '',
    }));
    if (client.telefono || client.direccion) {
      setShowExtraCliente(true);
    }
  };

  const handleSelectOperacion = (tipo: 'cobro_cliente' | 'egreso') => {
    setFormData(prev => {
      const allowed = tipo === 'cobro_cliente' ? CATEGORIAS_COBRO_CLIENTE : CATEGORIAS_EGRESO;
      const nextCat = allowed.includes(prev.conceptoCategoria) ? prev.conceptoCategoria : '';
      return {
        ...prev,
        tipoOperacion: tipo,
        conceptoCategoria: nextCat,
      };
    });
  };

  const handleDuplicateFromHistory = (req: RequisicionPago) => {
    setFormData(prev => ({
      ...prev,
      tipoOperacion: req.tipoOperacion || '',
      conceptoCategoria: req.conceptoCategoria || '',
      beneficiarioNombre: req.beneficiarioNombre || '',
      beneficiarioCedulaRif: req.beneficiarioCedulaRif || '',
      beneficiarioTelefono: req.beneficiarioTelefono || '',
      beneficiarioDireccion: req.beneficiarioDireccion || '',
      expedienteRelacionado: req.expedienteRelacionado || '',
      moneda: req.moneda || '',
      monto: String(req.monto || ''),
      metodoPagoSugerido: req.metodoPagoSugerido || '',
      tasaModo: req.tasaModo || '',
      tasaBcv: req.tasaBcv ? String(req.tasaBcv) : '',
      concepto: req.concepto || '',
      notaVisible: req.notaVisible || '',
      fecha: new Date().toISOString().split('T')[0],
    }));
    setShowExtraCliente(Boolean(req.beneficiarioTelefono || req.beneficiarioDireccion));
    setShowNotaVisible(Boolean(req.notaVisible));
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
    supabaseLoadHonorariosData()
      .then(r => {
        if (Array.isArray(r?.recibos)) setSiblingRecibos(r.recibos);
      })
      .catch(() => { });

    const loadFixedClients = (force = false) => {
      supabaseGetClientesFijos(force)
        .then(list => {
          if (Array.isArray(list)) setClientesFijosList(list);
        })
        .catch(() => { });
    };
    loadFixedClients();
    const handleFixedUpdated = () => loadFixedClients();
    window.addEventListener('rd_clientes_fijos_updated', handleFixedUpdated);
    return () => window.removeEventListener('rd_clientes_fijos_updated', handleFixedUpdated);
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
    }).catch(() => { });
  }, [globalExpedientes]);

  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_MEMBRETE_KEY, JSON.stringify({
        logoTipo: formData.logoTipo,
        empresaRazonSocial: formData.empresaRazonSocial,
        empresaRif: formData.empresaRif,
        empresaDireccion: formData.empresaDireccion,
      }));
    } catch { }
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

  const refreshSelectedRate = () => {
    if (formData.tasaModo) {
      syncRateForMode(formData.tasaModo, formData.fecha, true);
    }
  };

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

  const validMonto = parseNumericInput(formData.monto);
  const parsedTasa = !formData.tasaModo || formData.tasaModo === 'ninguna' ? 0 : parseNumericInput(formData.tasaBcv);
  const equivBs = formData.moneda === 'USD' && validMonto > 0 && parsedTasa > 0 ? validMonto * parsedTasa : 0;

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
    if (!formData.tipoOperacion) {
      faltantes.push('Tipo de Operación (Cobrar a Cliente o Pago Interno)');
    }
    if (formData.tipoOperacion && !formData.conceptoCategoria) {
      faltantes.push('Categoría');
    }
    if (!formData.beneficiarioNombre.trim()) {
      faltantes.push(formData.tipoOperacion === 'cobro_cliente' ? 'Cliente / Razón Social' : 'Beneficiario / Pagadero a');
    }
    if (!formData.moneda) faltantes.push('Moneda ($ USD o Bs.)');
    if (formData.moneda === 'USD' && !formData.tasaModo) faltantes.push('¿Imprimir equivalente en Bolívares?');
    if (!formData.fecha.trim()) faltantes.push('Fecha de Emisión');
    if (!formData.monto && validMonto <= 0) faltantes.push('Monto Requerido');
    if (!formData.metodoPagoSugerido) faltantes.push('¿Cómo se paga?');
    if (!formData.concepto.trim()) faltantes.push('Concepto');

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
      const tipoOperacionFinal = formData.tipoOperacion as 'egreso' | 'cobro_cliente';
      const monedaFinal = formData.moneda as 'USD' | 'VES';
      const tasaModoFinal: 'ninguna' | 'mayor_valor' | 'bcv' =
        monedaFinal === 'USD' ? (formData.tasaModo as 'ninguna' | 'mayor_valor' | 'bcv') : 'ninguna';

      const nuevaReq: RequisicionPago = {
        id: `req_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        numeroRequisicion: correlativoParaEmitir,
        tipoOperacion: tipoOperacionFinal,
        conceptoCategoria: formData.conceptoCategoria,
        beneficiarioNombre: formData.beneficiarioNombre.trim(),
        beneficiarioCedulaRif: formData.beneficiarioCedulaRif.trim().toUpperCase() || undefined,
        beneficiarioTelefono: formData.beneficiarioTelefono.trim() || undefined,
        beneficiarioDireccion: formData.beneficiarioDireccion.trim() || undefined,
        expedienteRelacionado: formData.expedienteRelacionado.trim() || undefined,
        concepto: formData.concepto.trim(),
        monto: validMonto,
        moneda: monedaFinal,
        tasaModo: tasaModoFinal,
        tasaBcv: parsedTasa > 0 ? parsedTasa : undefined,
        montoEquivalente: equivBs > 0 ? equivBs : undefined,
        fecha: formData.fecha || now.toISOString().split('T')[0],
        metodoPagoSugerido: formData.metodoPagoSugerido as MetodoPagoCliente,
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
        tipoOperacion: '' as '' | 'egreso' | 'cobro_cliente',
        conceptoCategoria: '',
        beneficiarioNombre: '',
        beneficiarioCedulaRif: '',
        beneficiarioTelefono: '',
        beneficiarioDireccion: '',
        expedienteRelacionado: '',
        concepto: '',
        monto: '',
        moneda: '' as '' | 'USD' | 'VES',
        tasaModo: '' as '' | 'ninguna' | 'mayor_valor' | 'bcv',
        tasaBcv: '',
        metodoPagoSugerido: '' as MetodoPagoCliente | '',
        notaVisible: '',
      }));
      setAjusteCambiario(undefined);
      setAjusteValidationError(null);
      setAjusteResetKey(prev => prev + 1);
      setShowExtraCliente(false);
      setShowCalculadoraDif(false);
      setShowNotaVisible(false);

      setAlert({
        isOpen: true,
        type: 'success',
        title: '¡Requisición Emitida!',
        message: `Se registró ${saved.requisicion.numeroRequisicion} y se descargó el PDF oficial con membrete de ${saved.requisicion.empresaRazonSocial}.`,
      });

      exportarRequisicionPagoPDF(saved.requisicion).catch(() => { });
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
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${subTab === 'emitir'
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
                className={`px-3.5 py-2 rounded-xl text-xs font-extrabold transition-all cursor-pointer flex items-center gap-1.5 ${subTab === 'historial'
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
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${formData.tipoOperacion === 'cobro_cliente'
                      ? 'bg-blue-50/90 border-blue-500 ring-2 ring-blue-500/20 shadow-xs'
                      : 'bg-slate-50/70 border-slate-200 hover:bg-white hover:border-slate-300'
                      }`}
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${formData.tipoOperacion === 'cobro_cliente' ? 'bg-blue-600 text-white' : 'bg-white text-slate-600 border border-slate-200'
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
                    className={`p-4 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-3 ${formData.tipoOperacion === 'egreso'
                      ? 'bg-slate-900 border-slate-900 text-white ring-2 ring-slate-900/15 shadow-xs'
                      : 'bg-slate-50/70 border-slate-200 hover:bg-white hover:border-slate-300'
                      }`}
                  >
                    <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${formData.tipoOperacion === 'egreso' ? 'bg-white/15 text-amber-300' : 'bg-white text-slate-600 border border-slate-200'
                      }`}>
                      <ArrowUpRight className="w-5 h-5" />
                    </div>
                    <div className="min-w-0">
                      <span className={`text-xs font-black uppercase tracking-wide block ${formData.tipoOperacion === 'egreso' ? 'text-white' : 'text-slate-900'
                        }`}>
                        Pago Interno / Viático
                      </span>
                      <span className={`text-[11px] font-medium block mt-0.5 leading-snug ${formData.tipoOperacion === 'egreso' ? 'text-slate-300' : 'text-slate-600'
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

              {!formData.tipoOperacion ? (
                <div className="p-6 sm:p-8 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 text-center space-y-1.5">
                  <p className="text-xs sm:text-sm font-bold text-slate-700">
                    Elige arriba si vas a Cobrar a un Cliente o hacer un Pago Interno / Viático
                  </p>
                  <p className="text-[11px] text-slate-500">
                    Al marcar la opción se desplegarán los campos de la requisición.
                  </p>
                </div>
              ) : (
                <>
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
                      className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${formData.conceptoCategoria === cat
                        ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
                        : 'bg-white text-slate-700 border-slate-200 hover:bg-blue-50'
                        }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                  <div className="sm:col-span-2">
                    <ClienteAutocompleteInput
                      label={formData.tipoOperacion === 'cobro_cliente' ? 'Cliente / Empresa a Cobrar *' : 'Beneficiario / Pagadero a *'}
                      value={formData.beneficiarioNombre}
                      clients={knownClients}
                      placeholder={formData.tipoOperacion === 'cobro_cliente' ? 'Escribe para buscar o registrar (ej: Vinagro, Lilibeth...)' : 'Escribe para buscar o registrar persona/empresa...'}
                      onChangeName={(nextName) => setFormData(prev => ({ ...prev, beneficiarioNombre: nextName }))}
                      onSelectClient={handleSelectClient}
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

                  {formData.moneda && (
                    <button
                      type="button"
                      onClick={() => setShowCalculadoraDif(prev => !prev)}
                      className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${showCalculadoraDif || ajusteCambiario?.activo
                        ? 'bg-amber-600 text-white border-amber-600'
                        : 'bg-white text-amber-800 border-amber-300 hover:bg-amber-50'
                        }`}
                    >
                      {showCalculadoraDif ? 'Ocultar diferencia' : '± ¿Faltó diferencia / Quedó saldo?'}
                    </button>
                  )}
                </div>

                {/* Fila principal limpia: Moneda primero; al elegirla habilita Monto | Forma de pago | Fecha */}
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Moneda *</label>
                    <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-xl border border-slate-200">
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, moneda: 'USD' }))}
                        className={`py-2 px-2 rounded-lg text-xs font-extrabold cursor-pointer transition-all ${formData.moneda === 'USD'
                          ? 'bg-emerald-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                          }`}
                      >
                        $ USD
                      </button>
                      <button
                        type="button"
                        onClick={() => setFormData(prev => ({ ...prev, moneda: 'VES' }))}
                        className={`py-2 px-2 rounded-lg text-xs font-extrabold cursor-pointer transition-all ${formData.moneda === 'VES'
                          ? 'bg-blue-600 text-white shadow-2xs'
                          : 'text-slate-600 hover:text-slate-900'
                          }`}
                      >
                        Bs.
                      </button>
                    </div>
                  </div>

                  {!formData.moneda ? (
                    <div className="sm:col-span-1 lg:col-span-3 px-4 py-2.5 rounded-xl border border-dashed border-slate-300 bg-white/80 text-xs text-slate-500 font-medium">
                      Elige primero <strong className="text-slate-700">$ USD</strong> o <strong className="text-slate-700">Bs.</strong> para habilitar monto, ¿cómo se paga? y fecha.
                    </div>
                  ) : (
                    <>
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      Monto ({formData.moneda === 'USD' ? '$ USD' : 'Bs.'}) *
                    </label>
                    <div className="relative">
                      <span className="absolute left-3 top-1/2 -translate-y-1/2 text-xs font-black text-slate-500">
                        {formData.moneda === 'USD' ? '$' : 'Bs.'}
                      </span>
                      <input
                        type="text"
                        required
                        placeholder="0.00"
                        value={formData.monto}
                        onChange={(e) => setFormData(prev => ({ ...prev, monto: e.target.value }))}
                        className="w-full pl-9 pr-3 py-2.5 bg-white rounded-xl border border-slate-200 text-sm font-black font-mono text-slate-900 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">¿Cómo se paga? *</label>
                    <select
                      required
                      value={formData.metodoPagoSugerido}
                      onChange={(e) => setFormData(prev => ({ ...prev, metodoPagoSugerido: e.target.value as MetodoPagoCliente | '' }))}
                      className={`w-full px-3 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-bold outline-none focus:border-blue-500 cursor-pointer ${formData.metodoPagoSugerido ? 'text-slate-800' : 'text-slate-400'}`}
                    >
                      <option value="">Seleccionar...</option>
                      {METODOS_PAGO.map(m => <option key={m} value={m} className="text-slate-900">{m}</option>)}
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
                    </>
                  )}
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
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${formData.tasaModo === 'ninguna'
                            ? 'bg-slate-900 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                          No (Solo $ / USDT)
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectTasaModo('mayor_valor')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${formData.tasaModo === 'mayor_valor'
                            ? 'bg-blue-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                          Sí, Tasa Mayor Valor
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectTasaModo('bcv')}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${formData.tasaModo === 'bcv'
                            ? 'bg-emerald-600 text-white shadow-2xs'
                            : 'text-slate-600 hover:text-slate-900'
                            }`}
                        >
                          Sí, Tasa BCV
                        </button>
                      </div>
                    </div>

                    {(formData.tasaModo === 'mayor_valor' || formData.tasaModo === 'bcv') && (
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

                {/* Calculadora simple de diferencia por tasa (solo tras elegir moneda) */}
                {formData.moneda && (formData.conceptoCategoria === 'Diferencial Cambiario' || showCalculadoraDif) && (
                  <AjusteTasaCambiariaCard
                    key={ajusteResetKey}
                    mode="requisicion"
                    isOpen
                    onClose={() => {
                      setShowCalculadoraDif(false);
                      if (formData.conceptoCategoria === 'Diferencial Cambiario') {
                        setFormData(prev => ({ ...prev, conceptoCategoria: '' }));
                      }
                    }}
                    defaultDate={formData.fecha}
                    defaultMoneda={formData.moneda || undefined}
                    defaultMonto={formData.monto}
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
                      if (notaTexto) setShowNotaVisible(true);
                    }}
                  />
                )}
              </div>

              {/* 3. CONCEPTO */}
              <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-5 border border-slate-200/80 space-y-3">
                <div className="flex items-center justify-between flex-wrap gap-2">
                  <span className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                    <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center">
                      <FileText className="w-3.5 h-3.5" />
                    </span>
                    <span>3. ¿Por qué concepto?</span>
                  </span>

                  <button
                    type="button"
                    onClick={() => setShowNotaVisible(prev => !prev)}
                    className={`text-[11px] font-bold cursor-pointer ${showNotaVisible || Boolean(formData.notaVisible)
                      ? 'text-amber-800'
                      : 'text-blue-700 hover:text-blue-900'
                      }`}
                  >
                    {showNotaVisible ? 'Ocultar nota adicional' : '+ Nota / Condición en PDF (opcional)'}
                  </button>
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
                        onClick={() => {
                          setFormData(prev => ({
                            ...prev,
                            metodoPagoSugerido: 'USDT (Binance)',
                            tasaModo: 'ninguna',
                            tasaBcv: '',
                            notaVisible: 'Condición de pago: Pagadero únicamente en USDT o dólares americanos ($ USD).',
                          }));
                          setShowNotaVisible(true);
                        }}
                        className="px-3 py-1.5 bg-white hover:bg-emerald-50 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Condición: Solo USDT
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setFormData(prev => ({
                            ...prev,
                            tasaModo: prev.tasaModo === 'bcv' ? 'ninguna' : prev.tasaModo,
                            ...(prev.tasaModo === 'bcv' ? { tasaBcv: '' } : {}),
                            notaVisible: 'Condición de pago: Pagadero en dólares americanos ($ USD) o su equivalente en Bolívares (Bs.) a la tasa más alta del mercado vigente para la fecha de pago.',
                          }));
                          setShowNotaVisible(true);
                        }}
                        className="px-3 py-1.5 bg-slate-900 hover:bg-slate-800 text-white rounded-xl text-xs font-bold cursor-pointer"
                      >
                        Condición: $ o Bs. (Mayor Tasa)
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
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Concepto *</label>
                  <textarea
                    rows={2}
                    required
                    placeholder={formData.tipoOperacion === 'cobro_cliente' ? 'Ej: HONORARIOS PROFESIONALES MES DE DICIEMBRE 2026' : 'Ej: Viáticos traslado a Caracas para diligencia...'}
                    value={formData.concepto}
                    onChange={(e) => setFormData(prev => ({ ...prev, concepto: e.target.value }))}
                    className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 outline-none focus:border-blue-500"
                  />
                </div>

                {(showNotaVisible || Boolean(formData.notaVisible)) && (
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      Nota / Condición adicional en PDF <span className="text-slate-400 font-normal">(opcional)</span>
                    </label>
                    <textarea
                      rows={2}
                      placeholder="Ej: Pagadero en USDT o dólares americanos..."
                      value={formData.notaVisible}
                      onChange={(e) => setFormData(prev => ({ ...prev, notaVisible: e.target.value }))}
                      className="w-full px-3.5 py-2 bg-white rounded-xl border border-slate-200 text-xs font-medium text-slate-800 outline-none focus:border-amber-500"
                    />
                  </div>
                )}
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
                </>
              )}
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
                      {formData.tipoOperacion === 'cobro_cliente'
                        ? 'Cobro a Cliente'
                        : formData.tipoOperacion === 'egreso'
                          ? 'Orden de Pago'
                          : 'Tipo por definir'}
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
                  <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${formData.conceptoCategoria
                    ? 'bg-indigo-50 text-indigo-800 border-indigo-200'
                    : 'bg-slate-100 text-slate-500 border-slate-200'
                    }`}>
                    {formData.conceptoCategoria || 'Categoría por definir'}
                  </span>
                </div>

                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 text-center space-y-1">
                  <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                    Monto Requerido
                  </span>
                  {equivBs > 0 ? (
                    <>
                      <p className="text-2xl sm:text-3xl font-black text-slate-900 tabular-nums">
                        Bs. {formatMoneyEs(equivBs)}
                      </p>
                      <span className="text-xs font-extrabold text-emerald-700 block">
                        Equiv: $ {formatMoneyEs(validMonto)} USD ({formData.tasaModo === 'mayor_valor' ? 'Mayor Tasa' : 'BCV'}: {parsedTasa.toFixed(2)})
                      </span>
                    </>
                  ) : formData.moneda ? (
                    <p className="text-3xl font-black text-slate-900 tabular-nums">
                      {formData.moneda === 'USD' ? `$ ${formatMoneyEs(validMonto)}` : `Bs. ${formatMoneyEs(validMonto)}`}
                    </p>
                  ) : (
                    <p className="text-lg font-bold text-slate-400">
                      Elige moneda ($ o Bs.)
                    </p>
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
                    <strong className={formData.metodoPagoSugerido ? 'text-slate-800' : 'text-slate-400 font-semibold'}>
                      {formData.metodoPagoSugerido || 'Por definir'}
                    </strong>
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
                      <span className={`px-2 py-0.5 rounded-full text-[10px] font-extrabold border ${req.estado === 'Pagada'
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
                          className={`px-2.5 py-2 rounded-xl text-xs font-bold border cursor-pointer transition-colors flex items-center gap-1 ${req.estado === 'Pagada'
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
