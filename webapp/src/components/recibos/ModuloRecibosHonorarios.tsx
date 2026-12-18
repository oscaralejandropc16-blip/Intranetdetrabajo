import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import {
  Receipt,
  FileText,
  DollarSign,
  Search,
  Download,
  Share2,
  Trash2,
  Lightbulb,
  RefreshCw,
  ShieldCheck,
  Copy,
  Coins,
  User,
  X,
  Scale,
  Banknote,
  RotateCcw,
  ChevronDown,
  ChevronUp,
  ChevronLeft,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  Calendar,
  Building2,
  Mail,
  Phone,
  Briefcase
} from 'lucide-react';
import type { ReciboCliente, RequisicionPago, TipoReciboCliente, MetodoPagoCliente, AjusteTasaCambiaria } from '../../types/recibos';
import type { ClienteFijo } from '../../types/clientesFijos';
import {
  supabaseLoadHonorariosData,
  supabaseLoadRequisicionesData,
  supabaseEmitirReciboCliente,
  supabaseAnularReciboCliente,
  supabaseGetExpedientes,
  supabaseGetClientesFijos,
  checkIsHectorUser,
  checkIsJefatura,
  checkIsSistemas,
  sortRecibosClientesDesc
} from '../../lib/supabaseAdapter';
import { exportarReciboClientePDF } from '../../lib/pdfExportReciboCliente';
import { detectSocioFirmante } from '../../lib/pdfCorporateHeader';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';
import AjusteTasaCambiariaCard from './AjusteTasaCambiariaCard';
import CedulaRifInput from './CedulaRifInput';
import ClienteAutocompleteInput from './ClienteAutocompleteInput';
import ExpedienteComboboxInput from './ExpedienteComboboxInput';
import { validateCedulaRif } from '../../lib/cedulaRif';
import { buildKnownClientsDirectory, type KnownClientRecord } from '../../lib/knownClients';
import { fetchOfficialBcvByDate } from '../../lib/exchangeRates';

interface ModuloRecibosHonorariosProps {
  currentUser?: string;
  isJefatura?: boolean;
  globalExpedientes?: any[];
}

const getInitialBcvRate = (): string => {
  try {
    const saved = localStorage.getItem('rd_bcv_usd') || localStorage.getItem('rd_live_bcv_rate');
    if (saved && !isNaN(parseFloat(saved)) && parseFloat(saved) > 0) {
      return parseFloat(saved).toFixed(2);
    }
  } catch { }
  return '887.30';
};

// Formateador inteligente de Teléfono
const formatTelefonoInput = (raw: string, prev: string = ''): string => {
  if (!raw) return '';
  if (raw.length < prev.length) return raw;

  let digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return '';

  // Si escribió 414, 424, 412... sin el 0 inicial, autocompletar el 0
  if (/^[42][1246]/.test(digits) && digits.length >= 3) {
    digits = '0' + digits;
  }

  if (digits.length > 4) {
    return `${digits.slice(0, 4)}-${digits.slice(4, 11)}`;
  }

  return digits;
};

function getCurrentMonthReceiptConcept(): string {
  const meses = [
    'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
    'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
  ];
  const now = new Date();
  return `Honorarios profesionales correspondientes al mes de ${meses[now.getMonth()]} ${now.getFullYear()}.`;
}

const EMPTY_EXPEDIENTES: any[] = [];

export default function ModuloRecibosHonorarios({
  currentUser,
  isJefatura = false,
  globalExpedientes = EMPTY_EXPEDIENTES
}: ModuloRecibosHonorariosProps) {
  const loggedUser = currentUser || localStorage.getItem('rd_user_name') || 'Román & Delgado';
  const loggedEmail = (() => {
    try {
      return localStorage.getItem('rd_user_email') || '';
    } catch {
      return '';
    }
  })();
  const isHectorUser = checkIsHectorUser(loggedUser) || checkIsHectorUser(loggedEmail);
  const activeFirmanteSocio = isHectorUser
    ? 'victor'
    : (detectSocioFirmante(loggedUser) || detectSocioFirmante(loggedEmail) || 'victor');

  // Detección de perfil Administrador / Jefatura (Solo administradores pueden anular recibos)
  const isAdminUser = useMemo(() => {
    if (isJefatura) return true;
    const storedUser = currentUser || localStorage.getItem('rd_user_name') || '';
    const storedAdmin = localStorage.getItem('rd_is_admin') === 'true';
    return checkIsJefatura(storedUser, storedAdmin) || checkIsSistemas(storedUser);
  }, [isJefatura, currentUser]);

  // Sub-pestaña activa
  const [subTab, setSubTab] = useState<'emitir' | 'historial'>('emitir');

  // Estado de recibos
  const [recibos, setRecibos] = useState<ReciboCliente[]>([]);
  const [loading, setLoading] = useState(true);
  const [isSaving, setIsSaving] = useState(false);
  const [nextCorrelativo, setNextCorrelativo] = useState<string>(`RD-REC-${new Date().getFullYear()}-001`);
  const [correlativoLoaded, setCorrelativoLoaded] = useState(false);
  const [syncError, setSyncError] = useState<string | null>(null);

  // Expedientes de la firma
  const [expedientesList, setExpedientesList] = useState<any[]>(() => {
    if (Array.isArray(globalExpedientes) && globalExpedientes.length > 0) {
      return globalExpedientes;
    }
    return [];
  });
  const [siblingRequisiciones, setSiblingRequisiciones] = useState<RequisicionPago[]>([]);
  const [clientesFijosList, setClientesFijosList] = useState<ClienteFijo[]>([]);
  const [loadingBcv, setLoadingBcv] = useState(false);

  // Filtros de búsqueda y orden por correlativo
  const [searchQuery, setSearchQuery] = useState('');
  const [filterMoneda, setFilterMoneda] = useState<'todas' | 'USD' | 'VES'>('todas');
  const [filterTipo, setFilterTipo] = useState<'todos' | 'Honorarios Profesionales' | 'Provisión de Gastos'>('todos');
  const [sortOrder, setSortOrder] = useState<'desc' | 'asc'>('desc');

  // Paginación del Historial
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(5);

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filterMoneda, filterTipo, sortOrder]);

  // Formulario de emisión (nada preseleccionado por defecto)
  const [formData, setFormData] = useState({
    tipoRecibo: '' as TipoReciboCliente | '',
    clienteNombre: '',
    clienteCedula: '',
    clienteTelefono: '',
    clienteEmail: '',
    expedienteRelacionado: '',
    concepto: '',
    monto: '',
    moneda: '' as 'USD' | 'VES' | '',
    tasaBcv: getInitialBcvRate(),
    metodoPago: '' as MetodoPagoCliente | '',
    bancoDestino: '',
    referenciaPago: '',
    fecha: new Date().toISOString().split('T')[0],
    notasInternas: ''
  });
  const [ajusteCambiario, setAjusteCambiario] = useState<AjusteTasaCambiaria | undefined>(undefined);
  const [ajusteValidationError, setAjusteValidationError] = useState<string | null>(null);
  const [ajusteResetKey, setAjusteResetKey] = useState(0);
  const [showExtraCliente, setShowExtraCliente] = useState(false);
  const [showTasaBcv, setShowTasaBcv] = useState(false);
  const [showCalculadoraDif, setShowCalculadoraDif] = useState(false);
  const [showNotaVisible, setShowNotaVisible] = useState(false);

  const handleDuplicateFromHistory = (rec: ReciboCliente) => {
    setFormData(prev => ({
      ...prev,
      tipoRecibo: rec.tipoRecibo || 'Honorarios Profesionales',
      clienteNombre: rec.clienteNombre || '',
      clienteCedula: rec.clienteCedula || '',
      clienteTelefono: rec.clienteTelefono || '',
      clienteEmail: rec.clienteEmail || '',
      expedienteRelacionado: rec.expedienteRelacionado || '',
      moneda: rec.moneda || 'USD',
      monto: String(rec.monto || ''),
      metodoPago: rec.metodoPago || 'Efectivo Divisas ($)',
      bancoDestino: rec.bancoDestino || '',
      referenciaPago: '',
      concepto: rec.concepto || '',
      notasInternas: rec.notasInternas || '',
      fecha: new Date().toISOString().split('T')[0],
      tasaBcv: rec.tasaBcv ? String(rec.tasaBcv) : prev.tasaBcv,
    }));
    setAjusteCambiario(undefined);
    setAjusteValidationError(null);
    setAjusteResetKey(prev => prev + 1);
    setShowExtraCliente(Boolean(rec.clienteTelefono || rec.clienteEmail));
    setShowNotaVisible(Boolean(rec.notasInternas));
    setShowTasaBcv(false);
    setShowCalculadoraDif(false);
    setSubTab('emitir');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  // Alerta modal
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
    message: ''
  });

  const expedientesFetchedRef = useRef(false);
  const loadInFlightRef = useRef<Promise<void> | null>(null);

  // Cargar datos al montar
  const loadRecibos = useCallback(async (showErrorModal = false) => {
    if (loadInFlightRef.current && !showErrorModal) {
      return loadInFlightRef.current;
    }

    const run = async () => {
      setLoading(true);
      try {
        const res = await supabaseLoadHonorariosData();
        setRecibos(res.recibos);
        setNextCorrelativo(res.nextCorrelativo);
        if (res.cloudSynced) {
          setCorrelativoLoaded(true);
          setSyncError(null);
        } else {
          const msg = res.error || 'No se pudo sincronizar el correlativo con la base de datos.';
          setCorrelativoLoaded(false);
          setSyncError(msg);
          if (showErrorModal) {
            setAlert({
              isOpen: true,
              type: 'error',
              title: 'Error de Conexión con Base de Datos',
              message: msg,
            });
          }
        }
      } catch (e: any) {
        const msg = e?.message || 'Error al cargar recibos desde la base de datos.';
        console.error('Error al cargar recibos:', e);
        setCorrelativoLoaded(false);
        setSyncError(msg);
        if (showErrorModal) {
          setAlert({
            isOpen: true,
            type: 'error',
            title: 'Error al Cargar Recibos',
            message: msg,
          });
        }
      } finally {
        if (loadInFlightRef.current === promise) {
          loadInFlightRef.current = null;
        }
        setLoading(false);
      }
    };

    const promise = run();
    loadInFlightRef.current = promise;
    return promise;
  }, []);

  // Refrescar Tasa Oficial BCV para la fecha del recibo (sin bloquear si no hay red)
  const syncBcvForDate = useCallback(async (targetDate: string, forceRefresh = false) => {
    setLoadingBcv(true);
    try {
      const res = await fetchOfficialBcvByDate(targetDate, forceRefresh);
      if (res && res.rate > 0) {
        const rateStr = res.rate.toFixed(2);
        setFormData(prev => (prev.fecha === targetDate ? { ...prev, tasaBcv: rateStr } : prev));
        const todayStr = new Date().toISOString().split('T')[0];
        if (!targetDate || targetDate >= todayStr) {
          try {
            localStorage.setItem('rd_bcv_usd', res.rate.toString());
            localStorage.setItem('rd_live_bcv_rate', res.rate.toString());
          } catch { }
        }
      }
    } finally {
      setLoadingBcv(false);
    }
  }, []);

  const refreshLiveBcv = useCallback(() => {
    return syncBcvForDate(formData.fecha, true);
  }, [formData.fecha, syncBcvForDate]);

  const knownClients = useMemo(
    () => buildKnownClientsDirectory(recibos, siblingRequisiciones, expedientesList, clientesFijosList),
    [recibos, siblingRequisiciones, expedientesList, clientesFijosList]
  );

  const handleSelectClient = (client: KnownClientRecord) => {
    setFormData(prev => ({
      ...prev,
      clienteNombre: client.nombre,
      clienteCedula: client.cedulaRif || prev.clienteCedula,
      clienteTelefono: client.telefono ? formatTelefonoInput(client.telefono) : prev.clienteTelefono,
      clienteEmail: client.email || prev.clienteEmail,
      expedienteRelacionado: prev.expedienteRelacionado || client.expedienteRelacionado || '',
    }));
    if (client.telefono || client.email) {
      setShowExtraCliente(true);
    }
  };

  useEffect(() => {
    loadRecibos();
    supabaseLoadRequisicionesData()
      .then(res => {
        if (Array.isArray(res?.requisiciones)) setSiblingRequisiciones(res.requisiciones);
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

    const handleBcvUpdate = (e: any) => {
      const rate = e.detail;
      if (rate && !isNaN(rate) && rate > 0) {
        setFormData(prev => ({ ...prev, tasaBcv: Number(rate).toFixed(2) }));
      }
    };
    window.addEventListener('rd_bcv_updated', handleBcvUpdate);
    return () => {
      window.removeEventListener('rd_bcv_updated', handleBcvUpdate);
      window.removeEventListener('rd_clientes_fijos_updated', handleFixedUpdated);
    };
  }, [loadRecibos]);

  // Actualizar BCV automáticamente al abrir o cambiar la fecha del recibo
  useEffect(() => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(formData.fecha)) return;
    const year = Number(formData.fecha.slice(0, 4));
    if (year < 2020 || year > 2035) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      if (!cancelled) {
        await syncBcvForDate(formData.fecha, false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [formData.fecha, syncBcvForDate]);

  useEffect(() => {
    if (Array.isArray(globalExpedientes) && globalExpedientes.length > 0) {
      setExpedientesList(globalExpedientes);
      return;
    }
    if (expedientesFetchedRef.current) return;
    expedientesFetchedRef.current = true;
    supabaseGetExpedientes().then(res => {
      if (res && res.expedientes && Array.isArray(res.expedientes)) {
        setExpedientesList(res.expedientes);
      }
    }).catch(err => {
      console.warn('Error cargando expedientes para recibos:', err);
    });
  }, [globalExpedientes]);

  // Selección inteligente de expediente desde el combobox buscable
  const handleSelectExpediente = (val: string, matchedExp?: any) => {
    setFormData(prev => {
      const next = { ...prev, expedienteRelacionado: val };
      const found = matchedExp || (val ? expedientesList.find(x => {
        const num = x.numeroExpediente || x.numero || '';
        const tit = x.partes || x.titulo || x.cliente || '';
        const label = num ? `${num} • ${tit}` : tit;
        return label === val || (num && val.startsWith(num));
      }) : null);
      if (found && !prev.clienteNombre && found.cliente && found.cliente !== 'Román & Delgado') {
        next.clienteNombre = found.cliente;
      }
      return next;
    });
  };

  // Presets de conceptos rápidos
  const handleSelectPreset = (conceptoText: string) => {
    setFormData(prev => ({ ...prev, concepto: conceptoText }));
  };

  // Cambiar moneda conservando métodos bancarios (Pago Móvil / Transferencia) y sincronizando ajuste
  const handleChangeMoneda = (targetMoneda: 'USD' | 'VES') => {
    setFormData(prev => {
      const cashForTarget: MetodoPagoCliente =
        targetMoneda === 'USD' ? 'Efectivo Divisas ($)' : 'Efectivo Bolívares (Bs.)';
      const cashToSwap: MetodoPagoCliente =
        targetMoneda === 'USD' ? 'Efectivo Bolívares (Bs.)' : 'Efectivo Divisas ($)';
      const newMetodo: MetodoPagoCliente | '' =
        prev.metodoPago === cashToSwap ? cashForTarget : prev.metodoPago;
      const isCash = newMetodo === cashForTarget;

      let nextMonto = prev.monto;
      if (ajusteCambiario?.activo) {
        const parsed = parseFloat(String(prev.monto || '').replace(',', '.'));
        if (targetMoneda === 'USD' && ajusteCambiario.montoRealUsd > 0) {
          if (!prev.monto.trim() || Math.abs(parsed - ajusteCambiario.montoBolivaresPagado) < 0.02) {
            nextMonto = ajusteCambiario.montoRealUsd.toFixed(2);
          }
        } else if (targetMoneda === 'VES' && ajusteCambiario.montoBolivaresPagado > 0) {
          if (!prev.monto.trim() || Math.abs(parsed - ajusteCambiario.montoRealUsd) < 0.02) {
            nextMonto = ajusteCambiario.montoBolivaresPagado.toFixed(2);
          }
        }
      }

      return {
        ...prev,
        moneda: targetMoneda,
        monto: nextMonto,
        metodoPago: newMetodo,
        ...(isCash ? { bancoDestino: '', referenciaPago: '' } : {}),
      };
    });
  };

  // Forma de pago seleccionada y detección de efectivo físico
  const hasMetodo = Boolean(formData.metodoPago);
  const isEfectivo = formData.metodoPago === 'Efectivo Divisas ($)' || formData.metodoPago === 'Efectivo Bolívares (Bs.)';

  // Guardar y emitir recibo
  const handleEmitirRecibo = async (e: React.FormEvent) => {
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
    if (!formData.tipoRecibo) faltantes.push('Tipo de Comprobante (Honorarios o Gastos)');
    if (!formData.clienteNombre.trim()) faltantes.push('Nombre Completo del Cliente');
    if (!formData.clienteCedula.trim()) faltantes.push('Cédula o RIF');
    if (!formData.moneda) faltantes.push('Moneda ($ USD o Bs.)');
    if (!formData.monto) faltantes.push('Monto Recibido');
    if (!formData.metodoPago) faltantes.push('Forma de Pago');
    if (!formData.fecha) faltantes.push('Fecha del Recibo');

    if (faltantes.length > 0) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Faltan Campos Obligatorios',
        message: `Completa antes de emitir: ${faltantes.join(', ')}.`
      });
      return;
    }

    const cedulaCheck = validateCedulaRif(formData.clienteCedula, true);
    if (!cedulaCheck.valid) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Cédula / R.I.F. Inválido',
        message: cedulaCheck.error || 'Verifica la cantidad exacta de dígitos de la Cédula o RIF.'
      });
      return;
    }

    const montoNum = parseFloat(formData.monto.replace(',', '.'));
    if (isNaN(montoNum) || montoNum <= 0) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Monto Inválido',
        message: 'Por favor ingresa un monto numérico mayor a cero.'
      });
      return;
    }

    setIsSaving(true);
    try {
      let correlativoParaEmitir = nextCorrelativo;
      if (!correlativoLoaded) {
        const syncCheck = await supabaseLoadHonorariosData();
        setRecibos(syncCheck.recibos);
        setNextCorrelativo(syncCheck.nextCorrelativo);
        if (!syncCheck.cloudSynced) {
          const errMsg = syncCheck.error || 'No se pudo verificar el correlativo oficial en la base de datos.';
          setSyncError(errMsg);
          setAlert({
            isOpen: true,
            type: 'error',
            title: 'Sin Conexión con Base de Datos',
            message: `No es posible emitir la factura sin confirmar el correlativo en la base de datos.\n\nDetalle: ${errMsg}`,
          });
          return;
        }
        setCorrelativoLoaded(true);
        setSyncError(null);
        correlativoParaEmitir = syncCheck.nextCorrelativo;
      }

      const now = new Date();
      const horaStr = now.toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true });
      const tasaNum = formData.tasaBcv ? parseFloat(formData.tasaBcv.replace(',', '.')) : undefined;
      const tipoReciboFinal = formData.tipoRecibo as TipoReciboCliente;
      const monedaFinal = formData.moneda as 'USD' | 'VES';

      const nuevoRecibo: ReciboCliente = {
        id: `rec_${Date.now()}_${Math.random().toString(36).substring(2, 7)}`,
        numeroRecibo: correlativoParaEmitir,
        tipoRecibo: tipoReciboFinal,
        clienteNombre: formData.clienteNombre.trim(),
        clienteCedula: formData.clienteCedula.trim().toUpperCase(),
        clienteTelefono: formData.clienteTelefono.trim() || undefined,
        clienteEmail: formData.clienteEmail.trim() || undefined,
        expedienteRelacionado: formData.expedienteRelacionado.trim() || undefined,
        concepto: formData.concepto.trim() || (tipoReciboFinal === 'Honorarios Profesionales' ? 'Honorarios profesionales por asesoría y servicios jurídicos.' : 'Provisión para gastos de tramitación y aranceles judiciales.'),
        monto: montoNum,
        moneda: monedaFinal,
        tasaBcv: tasaNum,
        montoEquivalente: (monedaFinal === 'USD' && tasaNum) ? montoNum * tasaNum : undefined,
        metodoPago: formData.metodoPago as MetodoPagoCliente,
        bancoDestino: isEfectivo ? undefined : (formData.bancoDestino.trim() || undefined),
        referenciaPago: isEfectivo ? undefined : (formData.referenciaPago.trim() || undefined),
        fecha: formData.fecha || now.toISOString().split('T')[0],
        hora: horaStr,
        abogadoReceptor: loggedUser,
        firmanteSocio: activeFirmanteSocio,
        estado: 'Emitido',
        notasInternas: formData.notasInternas.trim() || undefined,
        ajusteCambiario: ajusteCambiario
          ? {
            ...ajusteCambiario,
            notaDiferencia: formData.notasInternas.trim() || ajusteCambiario.notaDiferencia,
          }
          : undefined,
        created_at: now.toISOString()
      };

      // 1. Guardar factura y actualizar correlativo atómicamente en PostgreSQL
      const savedResult = await supabaseEmitirReciboCliente(nuevoRecibo);
      const savedRecibo = savedResult.recibo;

      setRecibos(prev =>
        sortRecibosClientesDesc([
          savedRecibo,
          ...prev.filter(r => r.id !== savedRecibo.id && r.numeroRecibo !== savedRecibo.numeroRecibo)
        ])
      );
      setNextCorrelativo(savedResult.nextCorrelativo);
      setCorrelativoLoaded(true);
      setSyncError(null);

      // 2. Reiniciar formulario solo tras confirmar guardado en BD
      setFormData({
        tipoRecibo: '' as TipoReciboCliente | '',
        clienteNombre: '',
        clienteCedula: '',
        clienteTelefono: '',
        clienteEmail: '',
        expedienteRelacionado: '',
        concepto: '',
        monto: '',
        moneda: '' as 'USD' | 'VES' | '',
        tasaBcv: formData.tasaBcv || getInitialBcvRate(),
        metodoPago: '' as MetodoPagoCliente | '',
        bancoDestino: '',
        referenciaPago: '',
        fecha: new Date().toISOString().split('T')[0],
        notasInternas: ''
      });
      setAjusteCambiario(undefined);
      setAjusteValidationError(null);
      setAjusteResetKey(prev => prev + 1);
      setShowExtraCliente(false);
      setShowTasaBcv(false);
      setShowCalculadoraDif(false);
      setShowNotaVisible(false);

      // 3. Mostrar alerta de éxito confirmada
      const reasignadoMsg = savedRecibo.numeroRecibo !== correlativoParaEmitir
        ? `\n\nNota: El correlativo fue ajustado automáticamente a ${savedRecibo.numeroRecibo} para evitar duplicados.`
        : '';
      setAlert({
        isOpen: true,
        type: 'success',
        title: '¡Recibo Emitido con Éxito!',
        message: `Se guardó en la base de datos el recibo ${savedRecibo.numeroRecibo} por ${savedRecibo.moneda === 'USD' ? `$${savedRecibo.monto}` : `Bs. ${savedRecibo.monto}`}. El PDF oficial se descargó automáticamente.${reasignadoMsg}`
      });

      // 4. Generar y descargar el PDF con el número correlativo definitivo confirmado por Postgres
      exportarReciboClientePDF(savedRecibo).catch(pdfErr => {
        console.warn('Descarga de PDF diferida:', pdfErr);
      });

    } catch (err: any) {
      const errMsg = err?.message || 'Error desconocido al guardar en la base de datos.';
      console.error('Error emitiendo recibo de honorarios:', err);
      setSyncError(errMsg);
      setAlert({
        isOpen: true,
        type: 'error',
        title: 'Error al Emitir Recibo',
        message: `No se pudo guardar la factura ni el correlativo en la base de datos.\n\nDetalle: ${errMsg}`
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Anular recibo (Estrictamente restringido a Administradores y Jefatura)
  const handleAnular = (recibo: ReciboCliente) => {
    if (!isAdminUser) {
      setAlert({
        isOpen: true,
        type: 'error',
        title: 'Acceso Restringido',
        message: 'Solo el personal de Jefatura y Administradores (Víctor Román, Luis Delgado u Óscar) tienen autorización para anular o eliminar recibos oficiales del bufete.'
      });
      return;
    }

    setAlert({
      isOpen: true,
      type: 'warning',
      title: '¿Anular Recibo?',
      message: `¿Estás seguro de que deseas anular el recibo ${recibo.numeroRecibo} de ${recibo.clienteNombre}? Esta acción eliminará el registro contable de forma definitiva.`,
      showCancel: true,
      onConfirm: async () => {
        setAlert(prev => ({ ...prev, isOpen: false, onConfirm: undefined, showCancel: false }));
        try {
          const res = await supabaseAnularReciboCliente(recibo.id, recibo.numeroRecibo, recibo.cloudId, loggedUser);
          setRecibos(prev => prev.filter(r => r.id !== recibo.id && r.numeroRecibo !== recibo.numeroRecibo));
          if (res.nextCorrelativo) {
            setNextCorrelativo(res.nextCorrelativo);
            setCorrelativoLoaded(true);
            setSyncError(null);
          }
          setAlert({
            isOpen: true,
            type: 'info',
            title: 'Recibo Anulado',
            message: `El recibo ${recibo.numeroRecibo} ha sido eliminado del sistema contable.${res.nextCorrelativo ? `\n\nSiguiente correlativo disponible: ${res.nextCorrelativo}` : ''}`
          });
        } catch (err: any) {
          setAlert({
            isOpen: true,
            type: 'error',
            title: 'Error al Anular Recibo',
            message: `No se pudo eliminar el recibo en la base de datos.\n\nDetalle: ${err?.message || 'Error desconocido'}`
          });
        }
      }
    });
  };

  // Compartir resumen por WhatsApp
  const handleShareWhatsApp = (recibo: ReciboCliente) => {
    const montoTxt = recibo.moneda === 'USD' ? `$${recibo.monto}` : `Bs. ${recibo.monto}`;
    const text = `*COMPROBANTE DE PAGO — ROMÁN & DELGADO*\n` +
      `*Recibo Nº:* ${recibo.numeroRecibo}\n` +
      `*Cliente:* ${recibo.clienteNombre} (${recibo.clienteCedula})\n` +
      `*Tipo:* ${recibo.tipoRecibo}\n` +
      `*Monto Recibido:* ${montoTxt}\n` +
      `*Forma de Pago:* ${recibo.metodoPago}${recibo.referenciaPago ? ` (Ref: ${recibo.referenciaPago})` : ''}\n` +
      `*Concepto:* ${recibo.concepto}\n` +
      `*Fecha:* ${recibo.fecha}\n` +
      `*Atendido por:* ${recibo.abogadoReceptor}\n\n` +
      `_Román & Delgado — Escritorio Jurídico Oficial_`;

    const url = `https://wa.me/?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  };

  // Filtrado y ordenamiento estricto por correlativo (RD-REC-YYYY-NNN)
  const filteredRecibos = useMemo(() => {
    const filtered = recibos.filter(r => {
      if (filterMoneda !== 'todas' && r.moneda !== filterMoneda) return false;
      if (filterTipo !== 'todos' && r.tipoRecibo !== filterTipo) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = (r.clienteNombre || '').toLowerCase().includes(q);
        const matchCed = (r.clienteCedula || '').toLowerCase().includes(q);
        const matchNum = (r.numeroRecibo || '').toLowerCase().includes(q);
        const matchConcepto = (r.concepto || '').toLowerCase().includes(q);
        return matchName || matchCed || matchNum || matchConcepto;
      }
      return true;
    });
    const sorted = sortRecibosClientesDesc(filtered);
    return sortOrder === 'asc' ? [...sorted].reverse() : sorted;
  }, [filterMoneda, filterTipo, recibos, searchQuery, sortOrder]);

  // Paginación calculada del historial
  const totalPages = Math.max(1, Math.ceil(filteredRecibos.length / itemsPerPage));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const endIndex = Math.min(startIndex + itemsPerPage, filteredRecibos.length);
  const paginatedRecibos = itemsPerPage >= 9999 ? filteredRecibos : filteredRecibos.slice(startIndex, endIndex);

  const handlePageChange = (page: number) => {
    const valid = Math.max(1, Math.min(totalPages, page));
    setCurrentPage(valid);
    const el = document.getElementById('historial-recibos-card');
    if (el) el.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  // Resumen de totales
  const totals = useMemo(() => {
    let usd = 0;
    let ves = 0;
    let honorariosCount = 0;
    let gastosCount = 0;

    recibos.forEach(r => {
      if (r.moneda === 'USD') usd += r.monto;
      else ves += r.monto;

      if (r.tipoRecibo === 'Honorarios Profesionales') honorariosCount++;
      else gastosCount++;
    });

    return {
      totalUsd: usd,
      totalVes: ves,
      count: recibos.length,
      honorariosCount,
      gastosCount
    };
  }, [recibos]);

  return (
    <div className="space-y-4 sm:space-y-6 animate-in fade-in duration-300">

      {/* HEADER DE RECIBOS & HONORARIOS */}
      <div className="bg-white rounded-3xl p-5 sm:p-6 lg:p-7 shadow-md shadow-blue-950/8 border border-blue-200 relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-blue-100">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full text-xs font-bold uppercase tracking-wider bg-blue-100/80 text-[#1e3a8a] border border-blue-200 mb-2">
              <Receipt className="w-3.5 h-3.5 text-blue-700" />
              <span>Román &amp; Delgado &bull; Honorarios y Gastos</span>
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 tracking-tight flex items-center gap-3">
              <span className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-900/20">
                <Receipt className="w-5 h-5" />
              </span>
              <span>Recibos a Clientes</span>
            </h2>
            <p className="text-xs sm:text-sm text-slate-500 font-medium mt-1 max-w-2xl">
              Emite recibos de pago en 3 pasos con correlativo oficial automático y descarga inmediata en PDF.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2.5 self-start md:self-center shrink-0">
            <div className="inline-flex items-center gap-2 px-3.5 py-2 rounded-xl bg-indigo-50/80 border border-indigo-200 whitespace-nowrap">
              <span className="w-2 h-2 rounded-full bg-emerald-500 animate-pulse shrink-0" />
              <span className="text-[11px] font-bold text-indigo-700 uppercase tracking-wider">Siguiente:</span>
              <span className="text-xs sm:text-sm font-black text-indigo-950 font-mono">{nextCorrelativo}</span>
            </div>

            <button
              type="button"
              onClick={() => loadRecibos(true)}
              disabled={loading}
              className="px-4 py-2.5 rounded-xl bg-slate-50 hover:bg-slate-100 active:scale-95 text-slate-700 border border-slate-200 font-bold text-xs flex items-center gap-2 shadow-2xs transition-all cursor-pointer"
              title="Sincronizar recibos con la nube"
            >
              <RefreshCw className={`w-4 h-4 text-blue-600 ${loading ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>
          </div>
        </div>

        {/* NAVEGACIÓN PRINCIPAL DE PESTAÑAS */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 pt-4">
          <div className="flex items-center gap-1.5 p-1.5 bg-blue-100/85 rounded-2xl border border-blue-200 overflow-x-auto scrollbar-none flex-nowrap shadow-2xs">
            <button
              type="button"
              onClick={() => setSubTab('emitir')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap active:scale-95 ${subTab === 'emitir'
                ? 'bg-white text-blue-700 shadow-sm font-black'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/70'
                }`}
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>Emitir Recibo</span>
            </button>

            <button
              type="button"
              onClick={() => setSubTab('historial')}
              className={`px-4 py-2.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-2 whitespace-nowrap active:scale-95 ${subTab === 'historial'
                ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm font-black'
                : 'text-slate-600 hover:text-blue-700 hover:bg-white/80'
                }`}
            >
              <Receipt className="w-4 h-4 shrink-0" />
              <span>Historial ({recibos.length})</span>
            </button>
          </div>

          <div className="hidden lg:flex items-center gap-2 text-xs text-slate-500 font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>Firma y Sello: <strong className="text-slate-800">{activeFirmanteSocio === 'luis' ? 'Dr. Luis Delgado' : 'Dr. Víctor Román'}</strong></span>
          </div>
        </div>
      </div>

      {/* ALERTA DE ERROR DE SINCRONIZACIÓN CON BASE DE DATOS */}
      {syncError && (
        <div className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-900 shadow-2xs">
          <div className="space-y-0.5">
            <p className="font-black text-rose-800 uppercase tracking-wider text-[11px]">
              Error de Base de Datos (Honorarios)
            </p>
            <p className="font-medium text-rose-700 break-words">{syncError}</p>
          </div>
          <button
            type="button"
            onClick={() => loadRecibos(true)}
            disabled={loading}
            className="px-3.5 py-2 rounded-xl bg-rose-600 hover:bg-rose-700 text-white font-bold text-xs shrink-0 cursor-pointer transition-all"
          >
            Reintentar Conexión
          </button>
        </div>
      )}

      {/* MÉTRICAS RÁPIDAS SIN RECORTES */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 sm:gap-4">
        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-emerald-50 border border-emerald-200/80 text-emerald-700 flex items-center justify-center shrink-0">
            <DollarSign className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Total Recaudado ($)</span>
            <p className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums mt-0.5 break-words">
              $ {totals.totalUsd.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
            </p>
            <span className="text-[11px] text-emerald-700 font-semibold block">Divisas USD / USDT / Zelle</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-blue-50 border border-blue-200/80 text-blue-700 flex items-center justify-center shrink-0">
            <Coins className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Total en Bolívares</span>
            <p className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums mt-0.5 break-words">
              Bs. {totals.totalVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
            </p>
            <span className="text-[11px] text-blue-700 font-semibold block">Pago Móvil &amp; Transferencias</span>
          </div>
        </div>

        <div className="bg-white rounded-2xl p-4 sm:p-5 border border-slate-200/90 shadow-2xs flex items-center gap-3.5">
          <div className="w-11 h-11 rounded-2xl bg-indigo-50 border border-indigo-200/80 text-indigo-700 flex items-center justify-center shrink-0">
            <Receipt className="w-5 h-5" />
          </div>
          <div className="min-w-0">
            <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block">Recibos Emitidos</span>
            <p className="text-xl sm:text-2xl font-black text-slate-900 tabular-nums mt-0.5">
              {totals.count}
            </p>
            <span className="text-[11px] text-slate-600 font-medium block">
              {totals.honorariosCount} honorarios &bull; {totals.gastosCount} gastos
            </span>
          </div>
        </div>
      </div>

      {/* PESTAÑA 1: FORMULARIO SIMPLIFICADO DE EMISIÓN + VISTA PREVIA */}
      {subTab === 'emitir' && (() => {
        const parsedMonto = parseFloat((formData.monto || '').replace(',', '.'));
        const parsedTasa = parseFloat((formData.tasaBcv || '').replace(',', '.'));
        const validMonto = !isNaN(parsedMonto) && parsedMonto > 0 ? parsedMonto : 0;
        const validTasa = !isNaN(parsedTasa) && parsedTasa > 0 ? parsedTasa : 0;
        const equivBs = formData.moneda === 'USD' && validMonto > 0 && validTasa > 0 ? validMonto * validTasa : 0;

        return (
          <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
            {/* COLUMNA IZQUIERDA: FORMULARIO GUIADO */}
            <div className="xl:col-span-8 bg-white rounded-3xl p-5 sm:p-7 border border-slate-200/90 shadow-2xs space-y-5">
              <form id="form-emitir-recibo" noValidate onSubmit={handleEmitirRecibo} className="space-y-5">

                {/* ¿QUÉ COMPROBANTE VAS A EMITIR? */}
                <div className="space-y-2.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="text-xs font-black text-slate-800 uppercase tracking-wider">
                      ¿Qué comprobante vas a emitir?
                    </span>
                    <span className="inline-flex items-center gap-1.5 px-3 py-1 rounded-xl bg-indigo-50 border border-indigo-200 text-[11px] font-black font-mono text-indigo-900">
                      {nextCorrelativo}
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, tipoRecibo: 'Honorarios Profesionales' }))}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-3 active:scale-95 ${formData.tipoRecibo === 'Honorarios Profesionales'
                        ? 'bg-blue-50/80 border-blue-500 ring-2 ring-blue-500/20 shadow-2xs'
                        : 'bg-slate-50/70 border-slate-200 hover:border-slate-300 hover:bg-white'
                        }`}
                    >
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${formData.tipoRecibo === 'Honorarios Profesionales' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200'
                        }`}>
                        <Scale className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">Honorarios Profesionales</h4>
                        <p className="text-[11px] text-slate-500 font-medium mt-0.5 leading-snug">Pago de servicios, mensualidades, consultas o abonos.</p>
                      </div>
                    </button>

                    <button
                      type="button"
                      onClick={() => setFormData(prev => ({ ...prev, tipoRecibo: 'Provisión de Gastos' }))}
                      className={`p-3.5 rounded-2xl border text-left transition-all cursor-pointer flex items-center gap-3 active:scale-95 ${formData.tipoRecibo === 'Provisión de Gastos'
                        ? 'bg-emerald-50/80 border-emerald-500 ring-2 ring-emerald-500/20 shadow-2xs'
                        : 'bg-slate-50/70 border-slate-200 hover:border-slate-300 hover:bg-white'
                        }`}
                    >
                      <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 transition-colors ${formData.tipoRecibo === 'Provisión de Gastos' ? 'bg-emerald-600 text-white shadow-sm' : 'bg-white text-slate-600 border border-slate-200'
                        }`}>
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="min-w-0">
                        <h4 className="text-xs font-black text-slate-900 uppercase tracking-wider">Provisión de Gastos</h4>
                        <p className="text-[11px] text-slate-500 font-medium mt-0.5 leading-snug">Aranceles de tribunal, notaría, registro y copias.</p>
                      </div>
                    </button>
                  </div>
                </div>

                {!formData.tipoRecibo ? (
                  <div className="p-6 sm:p-8 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 text-center space-y-1.5">
                    <p className="text-xs sm:text-sm font-bold text-slate-700">
                      Elige arriba si es Honorarios Profesionales o Provisión de Gastos
                    </p>
                    <p className="text-[11px] text-slate-500">
                      Al marcar la opción se desplegará el formulario completo de emisión.
                    </p>
                  </div>
                ) : (
                  <>
                {/* PASO 1: CLIENTE Y EXPEDIENTE */}
                <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-5 border border-slate-200/80 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
                        <User className="w-3.5 h-3.5" />
                      </span>
                      <span>1. ¿A quién le recibes el pago?</span>
                    </h4>

                    <button
                      type="button"
                      onClick={() => setShowExtraCliente(prev => !prev)}
                      className="text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer flex items-center gap-1"
                    >
                      <span>{showExtraCliente ? 'Ocultar teléfono / correo' : '+ Teléfono / Correo'}</span>
                      {showExtraCliente ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                    </button>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3.5">
                    <div className="sm:col-span-2">
                      <ClienteAutocompleteInput
                        label="Nombre / Razón Social del Cliente *"
                        value={formData.clienteNombre}
                        clients={knownClients}
                        placeholder="Escribe para buscar o registrar (ej: Vinagro, Lilibeth...)"
                        onChangeName={(nextName) => setFormData(prev => ({ ...prev, clienteNombre: nextName }))}
                        onSelectClient={handleSelectClient}
                      />
                    </div>

                    <CedulaRifInput
                      label="Cédula o R.I.F."
                      required
                      value={formData.clienteCedula}
                      onChange={(next) => setFormData(prev => ({ ...prev, clienteCedula: next }))}
                    />

                    <div className="sm:col-span-2 lg:col-span-3">
                      <ExpedienteComboboxInput
                        label="Expediente o Caso Relacionado (opcional)"
                        value={formData.expedienteRelacionado}
                        expedientesList={expedientesList}
                        onChange={handleSelectExpediente}
                      />
                    </div>

                    {showExtraCliente && (
                      <>
                        <div>
                          <label className="text-[11px] font-bold text-slate-700 block mb-1">Teléfono / WhatsApp</label>
                          <div className="relative">
                            <Phone className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="text"
                              placeholder="0414-1234567"
                              value={formData.clienteTelefono}
                              onChange={(e) => {
                                const formatted = formatTelefonoInput(e.target.value, formData.clienteTelefono);
                                setFormData(prev => ({ ...prev, clienteTelefono: formatted }));
                              }}
                              className="w-full pl-9 pr-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                            />
                          </div>
                        </div>

                        <div className="sm:col-span-1 lg:col-span-2">
                          <label className="text-[11px] font-bold text-slate-700 block mb-1">Correo Electrónico (opcional)</label>
                          <div className="relative">
                            <Mail className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                            <input
                              type="email"
                              placeholder="cliente@correo.com"
                              value={formData.clienteEmail}
                              onChange={(e) => setFormData(prev => ({ ...prev, clienteEmail: e.target.value }))}
                              className="w-full pl-9 pr-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                            />
                          </div>
                        </div>
                      </>
                    )}
                  </div>
                </div>

                {/* PASO 2: MONTO, MONEDA Y FORMA DE PAGO */}
                <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-5 border border-slate-200/80 space-y-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <h4 className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
                        <DollarSign className="w-3.5 h-3.5" />
                      </span>
                      <span>2. ¿Cuánto pagó y cómo?</span>
                    </h4>

                    <div className="flex flex-wrap items-center gap-1.5">
                      {formData.moneda === 'USD' && (
                        <button
                          type="button"
                          onClick={() => setShowTasaBcv(prev => !prev)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border cursor-pointer transition-colors ${showTasaBcv
                            ? 'bg-blue-600 text-white border-blue-600'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-blue-50'
                            }`}
                        >
                          BCV: {formData.tasaBcv || '—'} Bs./$
                        </button>
                      )}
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
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5 items-end">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Moneda *</label>
                      <div className="grid grid-cols-2 gap-1 p-1 bg-slate-200/70 rounded-xl border border-slate-200">
                        <button
                          type="button"
                          onClick={() => handleChangeMoneda('USD')}
                          className={`py-2 px-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 ${formData.moneda === 'USD'
                            ? 'bg-emerald-600 text-white shadow-xs font-black'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                            }`}
                        >
                          <DollarSign className="w-3.5 h-3.5 shrink-0" />
                          <span>USD</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleChangeMoneda('VES')}
                          className={`py-2 px-2 rounded-lg text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer active:scale-95 ${formData.moneda === 'VES'
                            ? 'bg-blue-600 text-white shadow-xs font-black'
                            : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                            }`}
                        >
                          <Coins className="w-3.5 h-3.5 shrink-0" />
                          <span>Bs.</span>
                        </button>
                      </div>
                    </div>

                    {!formData.moneda ? (
                      <div className="sm:col-span-1 lg:col-span-3 px-4 py-2.5 rounded-xl border border-dashed border-slate-300 bg-white/80 text-xs text-slate-500 font-medium">
                        Elige primero <strong className="text-slate-700">$ USD</strong> o <strong className="text-slate-700">Bs.</strong> para habilitar monto, forma de pago y fecha.
                      </div>
                    ) : (
                      <>
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Monto Recibido *</label>
                      <div className="relative">
                        <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-black text-slate-500">
                          {formData.moneda === 'USD' ? '$' : formData.moneda === 'VES' ? 'Bs.' : '—'}
                        </span>
                        <input
                          type="text"
                          required
                          placeholder={formData.moneda === 'USD' ? '500.00' : formData.moneda === 'VES' ? '464270.00' : '0.00'}
                          value={formData.monto}
                          onChange={(e) => setFormData(prev => ({ ...prev, monto: e.target.value }))}
                          className="w-full pl-9 pr-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-black text-slate-900 tabular-nums outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Forma de Pago *</label>
                      <select
                        required
                        value={formData.metodoPago}
                        onChange={(e) => {
                          const newMetodo = e.target.value as MetodoPagoCliente | '';
                          const isCash = newMetodo === 'Efectivo Divisas ($)' || newMetodo === 'Efectivo Bolívares (Bs.)';
                          setFormData(prev => ({
                            ...prev,
                            metodoPago: newMetodo,
                            ...(isCash || !newMetodo ? { bancoDestino: '', referenciaPago: '' } : {})
                          }));
                        }}
                        className={`w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-bold outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all cursor-pointer ${formData.metodoPago ? 'text-slate-800' : 'text-slate-400'}`}
                      >
                        <option value="">Seleccionar...</option>
                        {formData.moneda === 'USD' ? (
                          <>
                            <option value="Efectivo Divisas ($)" className="text-slate-900">Efectivo Divisas ($)</option>
                            <option value="USDT (Binance)" className="text-slate-900">USDT (Binance)</option>
                            <option value="Zelle" className="text-slate-900">Zelle</option>
                            <option value="Pago Móvil" className="text-slate-900">Pago Móvil (Bs.)</option>
                            <option value="Transferencia Bancaria" className="text-slate-900">Transferencia Bancaria</option>
                            <option value="Efectivo Bolívares (Bs.)" className="text-slate-900">Efectivo Bolívares (Bs.)</option>
                            <option value="Otro" className="text-slate-900">Otro medio de pago</option>
                          </>
                        ) : (
                          <>
                            <option value="Pago Móvil" className="text-slate-900">Pago Móvil</option>
                            <option value="Transferencia Bancaria" className="text-slate-900">Transferencia Bancaria (Bs.)</option>
                            <option value="Efectivo Bolívares (Bs.)" className="text-slate-900">Efectivo Bolívares (Bs.)</option>
                            <option value="Efectivo Divisas ($)" className="text-slate-900">Efectivo Divisas ($)</option>
                            <option value="USDT (Binance)" className="text-slate-900">USDT (Binance)</option>
                            <option value="Zelle" className="text-slate-900">Zelle</option>
                            <option value="Otro" className="text-slate-900">Otro medio en Bs.</option>
                          </>
                        )}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Fecha del Pago *</label>
                      <input
                        type="date"
                        required
                        value={formData.fecha}
                        onChange={(e) => setFormData(prev => ({ ...prev, fecha: e.target.value }))}
                        className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                      />
                    </div>
                      </>
                    )}
                  </div>

                  {/* Banco y Referencia solo cuando seleccionó moneda y método distinto a efectivo físico */}
                  {formData.moneda && hasMetodo && (isEfectivo ? (
                    <div className="px-3.5 py-2.5 bg-emerald-50/70 border border-emerald-200/80 rounded-xl flex items-center gap-2.5 text-xs text-emerald-950">
                      <Banknote className="w-4 h-4 text-emerald-700 shrink-0" />
                      <span className="font-semibold">
                        Pago en efectivo físico ({formData.moneda === 'USD' ? 'Divisas $' : formData.moneda === 'VES' ? 'Bolívares Bs.' : 'Efectivo'}): no requiere banco ni referencia.
                      </span>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">Banco / Plataforma Receptora</label>
                        <div className="relative">
                          <Building2 className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                          <input
                            type="text"
                            placeholder="Ej: Banco del Tesoro / Banesco / Binance / Zelle"
                            value={formData.bancoDestino}
                            onChange={(e) => setFormData(prev => ({ ...prev, bancoDestino: e.target.value }))}
                            className="w-full pl-9 pr-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
                          />
                        </div>
                      </div>

                      <div>
                        <label className="text-[11px] font-bold text-slate-700 block mb-1">Nº de Referencia / Comprobante</label>
                        <input
                          type="text"
                          placeholder="Ej: 20471946240 / ID Binance"
                          value={formData.referenciaPago}
                          onChange={(e) => setFormData(prev => ({ ...prev, referenciaPago: e.target.value }))}
                          className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all font-mono"
                        />
                      </div>
                    </div>
                  ))}

                  {/* Ajuste manual de Tasa BCV (solo cuando el usuario pulsa el chip BCV) */}
                  {formData.moneda === 'USD' && showTasaBcv && (
                    <div className="p-3.5 bg-white rounded-xl border border-slate-200 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                      <div className="flex-1 max-w-xs">
                        <div className="flex items-center justify-between mb-1">
                          <label className="text-[11px] font-bold text-slate-700">Tasa Oficial BCV (Bs./$)</label>
                          <button
                            type="button"
                            onClick={refreshLiveBcv}
                            disabled={loadingBcv}
                            className="inline-flex items-center gap-1 text-[11px] font-bold text-blue-600 hover:text-blue-800 cursor-pointer"
                          >
                            <RefreshCw className={`w-3 h-3 ${loadingBcv ? 'animate-spin' : ''}`} />
                            <span>{loadingBcv ? 'Buscando...' : 'Actualizar fecha'}</span>
                          </button>
                        </div>
                        <input
                          type="text"
                          value={formData.tasaBcv}
                          onChange={(e) => setFormData(prev => ({ ...prev, tasaBcv: e.target.value }))}
                          className="w-full px-3 py-2 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold font-mono text-slate-900 outline-none focus:border-blue-500"
                        />
                      </div>
                      {equivBs > 0 && (
                        <span className="text-xs font-bold text-emerald-700">
                          Equivalente BCV: Bs. {equivBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                      )}
                    </div>
                  )}

                  {/* Calculadora simple de diferencia por tasa */}
                  {formData.moneda && showCalculadoraDif && (
                    <AjusteTasaCambiariaCard
                      key={ajusteResetKey}
                      mode="recibo"
                      isOpen
                      onClose={() => setShowCalculadoraDif(false)}
                      defaultDate={formData.fecha}
                      defaultMoneda={formData.moneda || undefined}
                      defaultMonto={formData.monto}
                      onChange={setAjusteCambiario}
                      onValidationErrorChange={setAjusteValidationError}
                      onApplyToDocument={({ montoUsd, moneda, tasaBcvReferencia, notaTexto }) => {
                        setFormData(prev => ({
                          ...prev,
                          moneda: moneda || prev.moneda,
                          monto: montoUsd.toFixed(2),
                          tasaBcv: tasaBcvReferencia ? tasaBcvReferencia.toFixed(2) : prev.tasaBcv,
                          notasInternas: notaTexto,
                        }));
                        if (notaTexto) setShowNotaVisible(true);
                      }}
                    />
                  )}
                </div>

                {/* PASO 3: CONCEPTO DEL RECIBO */}
                <div className="bg-slate-50/70 rounded-2xl p-4 sm:p-5 border border-slate-200/80 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <label className="text-xs font-black text-slate-800 uppercase tracking-wider flex items-center gap-2">
                      <span className="w-6 h-6 rounded-lg bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
                        <FileText className="w-3.5 h-3.5" />
                      </span>
                      <span>3. ¿Por qué concepto paga?</span>
                    </label>

                    <button
                      type="button"
                      onClick={() => setShowNotaVisible(prev => !prev)}
                      className={`text-[11px] font-bold cursor-pointer ${showNotaVisible || formData.notasInternas || ajusteCambiario?.activo
                        ? 'text-amber-800'
                        : 'text-blue-700 hover:text-blue-900'
                        }`}
                    >
                      {showNotaVisible ? 'Ocultar nota adicional' : '+ Nota / Saldo pendiente en PDF'}
                    </button>
                  </div>

                  {/* Plantillas rápidas contextuales */}
                  <div className="flex items-center gap-2 flex-wrap">
                    <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider flex items-center gap-1 shrink-0">
                      <Lightbulb className="w-3.5 h-3.5 text-blue-600" /> Plantillas:
                    </span>
                    {formData.tipoRecibo === 'Honorarios Profesionales' ? (
                      <>
                        <button
                          type="button"
                          onClick={() => handleSelectPreset(getCurrentMonthReceiptConcept())}
                          className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-95"
                        >
                          Honorarios del Mes
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectPreset('Abono a honorarios profesionales por asesoría y representación jurídica.')}
                          className="px-3 py-1.5 bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 rounded-xl text-xs font-semibold transition-all cursor-pointer active:scale-95"
                        >
                          Abono a Honorarios
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectPreset('Pago de honorarios profesionales por consulta legal y estudio de expediente.')}
                          className="px-3 py-1.5 bg-white hover:bg-blue-50 text-slate-700 hover:text-blue-700 border border-slate-200 rounded-xl text-xs font-semibold transition-all cursor-pointer active:scale-95"
                        >
                          Consulta Legal
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => handleSelectPreset('Provisión de fondos para aranceles judiciales, timbres fiscales y copias certificadas.')}
                          className="px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 rounded-xl text-xs font-bold transition-all cursor-pointer active:scale-95"
                        >
                          Gastos Tribunal / Copias
                        </button>
                        <button
                          type="button"
                          onClick={() => handleSelectPreset('Provisión de gastos para derechos de registro, notaría pública y traslados.')}
                          className="px-3 py-1.5 bg-white hover:bg-emerald-50 text-slate-700 hover:text-emerald-700 border border-slate-200 rounded-xl text-xs font-semibold transition-all cursor-pointer active:scale-95"
                        >
                          Notaría / Registro
                        </button>
                      </>
                    )}
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Concepto *</label>
                    <textarea
                      rows={2}
                      placeholder="Ej: Abono a honorarios profesionales por servicios jurídicos..."
                      value={formData.concepto}
                      onChange={(e) => setFormData(prev => ({ ...prev, concepto: e.target.value }))}
                      className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs sm:text-sm font-medium text-slate-800 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all leading-relaxed"
                    />
                  </div>

                  {(showNotaVisible || Boolean(formData.notasInternas) || Boolean(ajusteCambiario?.activo)) && (
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">
                        Observación / Saldo Pendiente en PDF <span className="text-slate-400 font-normal">(opcional)</span>
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Ej: Pago parcial sobre $850,00 USD acordados. Saldo pendiente: $188,26 USD."
                        value={formData.notasInternas}
                        onChange={(e) => setFormData(prev => ({ ...prev, notasInternas: e.target.value }))}
                        className="w-full px-3.5 py-2 bg-white rounded-xl border border-slate-200 text-xs font-medium text-slate-800 placeholder:text-slate-400 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20 transition-all"
                      />
                    </div>
                  )}
                </div>

                {/* BOTÓN FINAL DE EMISIÓN */}
                <div className="pt-1 flex flex-col sm:flex-row items-center justify-between gap-4">
                  <div className="flex items-center gap-2 text-xs text-slate-500 font-medium flex-wrap">
                    <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
                    <span>Atendido por: <strong className="text-slate-800">{loggedUser}</strong></span>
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
                        <RefreshCw className="w-4 h-4 animate-spin shrink-0" />
                        <span>Emitiendo y Descargando PDF...</span>
                      </>
                    ) : (
                      <>
                        <Download className="w-4 h-4 shrink-0" />
                        <span>Emitir Recibo y Descargar PDF</span>
                      </>
                    )}
                  </button>
                </div>
                  </>
                )}

              </form>
            </div>

            {/* COLUMNA DERECHA: VISTA PREVIA EN VIVO DEL COMPROBANTE */}
            <div className="xl:col-span-4 xl:sticky xl:top-6">
              <div className="bg-white rounded-3xl border border-slate-200/90 shadow-sm overflow-hidden">
                {/* Encabezado del talón preliminar */}
                <div className="bg-gradient-to-r from-blue-600 to-indigo-700 px-5 py-4 text-white flex items-center justify-between gap-3">
                  <div className="min-w-0">
                    <span className="text-[10px] font-bold uppercase tracking-widest text-blue-300 block">
                      Vista Previa en Vivo
                    </span>
                    <h4 className="text-sm font-black tracking-tight truncate">Román &amp; Delgado</h4>
                  </div>
                  <span className="px-2.5 py-1 rounded-lg bg-blue-500/20 border border-blue-400/30 text-blue-200 font-mono text-xs font-bold whitespace-nowrap shrink-0">
                    {nextCorrelativo}
                  </span>
                </div>

                {/* Cuerpo visual del recibo */}
                <div className="p-5 space-y-4">
                  {/* Tipo y Fecha */}
                  <div className="flex items-center justify-between gap-2 flex-wrap">
                    <span className={`px-2.5 py-1 rounded-lg text-[11px] font-bold border ${formData.tipoRecibo === 'Honorarios Profesionales'
                      ? 'bg-blue-50 text-blue-700 border-blue-200'
                      : formData.tipoRecibo === 'Provisión de Gastos'
                        ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                        : 'bg-slate-100 text-slate-500 border-slate-200'
                      }`}>
                      {formData.tipoRecibo || 'Tipo por definir'}
                    </span>
                    <span className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5 text-slate-400" />
                      {formData.fecha}
                    </span>
                  </div>

                  {/* Caja de Monto Principal */}
                  <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-4 text-center space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                      Total Recibido
                    </span>
                    {formData.moneda ? (
                      <p className="text-3xl font-black text-slate-900 tabular-nums tracking-tight">
                        {formData.moneda === 'USD'
                          ? `$ ${validMonto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          : `Bs. ${validMonto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                        }
                      </p>
                    ) : (
                      <p className="text-lg font-bold text-slate-400 tracking-tight">
                        Elige moneda ($ o Bs.)
                      </p>
                    )}
                    {ajusteCambiario?.activo && ajusteCambiario.montoBolivaresPagado > 0 ? (
                      <div className="flex flex-wrap items-center justify-center gap-1.5 pt-0.5">
                        <span className="inline-block text-[11px] font-bold text-slate-700 bg-white border border-slate-200 px-2.5 py-0.5 rounded-full">
                          {formData.moneda === 'VES'
                            ? `Acredita: $ ${ajusteCambiario.montoRealUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`
                            : `Pagado: Bs. ${ajusteCambiario.montoBolivaresPagado.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
                          }
                        </span>
                        {ajusteCambiario.diferenciaPendienteUsd > 0 && (
                          <span className="inline-block text-[11px] font-bold text-amber-800 bg-amber-50 border border-amber-200 px-2.5 py-0.5 rounded-full">
                            Saldo: {(ajusteCambiario.diferenciaPendienteBs ?? 0) > 0 ? `Bs. ${(ajusteCambiario.diferenciaPendienteBs ?? 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} • ` : ''}$ {ajusteCambiario.diferenciaPendienteUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD
                          </span>
                        )}
                      </div>
                    ) : equivBs > 0 && (
                      <span className="inline-block text-[11px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200/70 px-2.5 py-0.5 rounded-full">
                        Equiv: Bs. {equivBs.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    )}
                  </div>

                  {/* Resumen de Datos */}
                  <div className="space-y-2.5 text-xs divide-y divide-slate-100">
                    <div className="flex items-center justify-between gap-2 pt-1">
                      <span className="text-slate-500 font-medium">Cliente:</span>
                      <span className="font-bold text-slate-900 text-right truncate max-w-[180px]">
                        {formData.clienteNombre.trim() || 'Por definir'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5">
                      <span className="text-slate-500 font-medium">Cédula / RIF:</span>
                      <span className="font-mono font-bold text-slate-800">
                        {formData.clienteCedula.trim() || 'V-00000000'}
                      </span>
                    </div>

                    <div className="flex items-center justify-between gap-2 pt-2.5">
                      <span className="text-slate-500 font-medium">Método de Pago:</span>
                      <span className={`font-bold text-right ${formData.metodoPago ? 'text-slate-800' : 'text-slate-400 font-semibold'}`}>
                        {formData.metodoPago || 'Por definir'}
                      </span>
                    </div>

                    {!isEfectivo && formData.referenciaPago && (
                      <div className="flex items-center justify-between gap-2 pt-2.5">
                        <span className="text-slate-500 font-medium">Referencia:</span>
                        <span className="font-mono font-bold text-blue-700 truncate max-w-[160px]">
                          {formData.referenciaPago}
                        </span>
                      </div>
                    )}

                    {formData.expedienteRelacionado && (
                      <div className="flex items-start justify-between gap-2 pt-2.5">
                        <span className="text-slate-500 font-medium shrink-0">Expediente:</span>
                        <span className="font-bold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded text-[11px] text-right break-words min-w-0">
                          {formData.expedienteRelacionado}
                        </span>
                      </div>
                    )}
                  </div>

                  {/* Concepto preliminar */}
                  <div className="bg-slate-50 rounded-xl p-3 border border-slate-100 space-y-1">
                    <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">
                      Concepto en Comprobante:
                    </span>
                    <p className="text-xs text-slate-700 font-medium leading-relaxed line-clamp-3 italic">
                      "{formData.concepto.trim() || (formData.tipoRecibo === 'Honorarios Profesionales' ? 'Honorarios profesionales por asesoría y servicios jurídicos.' : formData.tipoRecibo === 'Provisión de Gastos' ? 'Provisión para gastos de tramitación y aranceles judiciales.' : 'Selecciona el tipo de comprobante arriba...')}"
                    </p>
                  </div>

                  {formData.notasInternas.trim() && (
                    <div className="bg-amber-50/90 rounded-xl p-3 border border-amber-200 text-[11px] text-amber-950">
                      <span className="font-bold block mb-0.5">Observación en Recibo:</span>
                      <span className="line-clamp-3">{formData.notasInternas}</span>
                    </div>
                  )}

                  {/* Sello inferior */}
                  <div className="pt-2 border-t border-slate-100 flex items-center justify-between text-[11px] text-slate-500 font-medium">
                    <span className="flex items-center gap-1.5 text-emerald-700 font-semibold">
                      <ShieldCheck className="w-3.5 h-3.5 shrink-0" />
                      <span>Media Carta • {activeFirmanteSocio === 'luis' ? 'Dr. Luis Delgado' : 'Dr. Víctor Román'}</span>
                    </span>
                    <span className="font-semibold text-slate-400">Listo</span>
                  </div>
                </div>
              </div>
            </div>
          </div>
        );
      })()}

      {/* PESTAÑA 2: HISTORIAL DE RECIBOS EMITIDOS */}
      {subTab === 'historial' && (
        <div id="historial-recibos-card" className="bg-white rounded-3xl p-5 sm:p-7 border border-slate-200/90 shadow-2xs space-y-5 scroll-mt-6">
          <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4 pb-5 border-b border-slate-100">
            <div>
              <h3 className="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2.5">
                <Receipt className="w-5 h-5 text-blue-600 shrink-0" />
                <span>Historial de Recibos Emitidos</span>
              </h3>
              <p className="text-xs text-slate-500 font-medium mt-1">
                Registro oficial con búsqueda por cliente, cédula, expediente o número correlativo.
              </p>
            </div>

            {/* Buscador y Filtros Responsive */}
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 w-full lg:w-auto">
              <div className="relative flex-1 sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="text"
                  placeholder="Buscar cliente, cédula o Nº..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full pl-10 pr-8 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-medium text-slate-800 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:bg-white focus:ring-2 focus:ring-blue-500/20 transition-all"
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

              <div className="grid grid-cols-2 sm:flex items-center gap-2">
                <select
                  value={filterMoneda}
                  onChange={(e) => setFilterMoneda(e.target.value as any)}
                  className="w-full sm:w-auto px-3 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="todas">Moneda: Todas</option>
                  <option value="USD">Solo Dólares ($)</option>
                  <option value="VES">Solo Bolívares (Bs.)</option>
                </select>

                <select
                  value={filterTipo}
                  onChange={(e) => setFilterTipo(e.target.value as any)}
                  className="w-full sm:w-auto px-3 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
                >
                  <option value="todos">Tipo: Todos</option>
                  <option value="Honorarios Profesionales">Honorarios</option>
                  <option value="Provisión de Gastos">Gastos</option>
                </select>

                <select
                  value={sortOrder}
                  onChange={(e) => setSortOrder(e.target.value as 'desc' | 'asc')}
                  className="w-full sm:w-auto px-3 py-2.5 bg-slate-50 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer col-span-2 sm:col-span-1"
                  title="Ordenar historial según número correlativo"
                >
                  <option value="desc">Correlativo: Más nuevo</option>
                  <option value="asc">Correlativo: 001 primero</option>
                </select>
              </div>

              {(searchQuery || filterMoneda !== 'todas' || filterTipo !== 'todos') && (
                <button
                  type="button"
                  onClick={() => { setSearchQuery(''); setFilterMoneda('todas'); setFilterTipo('todos'); }}
                  className="px-3 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center justify-center gap-1.5 cursor-pointer shrink-0"
                  title="Restablecer filtros"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Limpiar</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => loadRecibos(true)}
                title="Actualizar lista"
                className="p-2.5 text-slate-600 hover:text-blue-600 bg-slate-50 hover:bg-blue-50 rounded-xl border border-slate-200 transition-colors cursor-pointer self-end sm:self-auto"
              >
                <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin text-blue-600' : ''}`} />
              </button>
            </div>
          </div>

          {filteredRecibos.length === 0 ? (
            <div className="py-14 text-center text-slate-500 space-y-3 bg-slate-50/70 rounded-2xl border border-slate-200/70">
              <div className="w-12 h-12 rounded-2xl bg-white flex items-center justify-center mx-auto text-blue-600 shadow-2xs border border-slate-200">
                <Receipt className="w-6 h-6" />
              </div>
              <p className="text-sm font-bold text-slate-800">No se encontraron recibos emitidos</p>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {searchQuery || filterMoneda !== 'todas' || filterTipo !== 'todos'
                  ? 'Prueba modificando tus criterios de búsqueda o restableciendo los filtros.'
                  : 'Aún no se han emitido recibos registrados en la plataforma.'}
              </p>
            </div>
          ) : (
            <>
              <div className="space-y-3">
                {paginatedRecibos.map((recibo) => {
                  const isUSD = recibo.moneda === 'USD';
                  return (
                    <div
                      key={recibo.id}
                      className="p-4 sm:p-5 rounded-2xl border border-slate-200/90 hover:border-blue-300 bg-white hover:shadow-sm transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4 shadow-2xs"
                    >
                      <div className="flex items-start gap-3.5 min-w-0 w-full md:w-auto">
                        <div className={`w-11 h-11 rounded-2xl flex items-center justify-center font-black text-sm shrink-0 border ${isUSD
                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                          : 'bg-blue-50 text-blue-700 border-blue-200'
                          }`}>
                          {isUSD ? '$' : 'Bs'}
                        </div>

                        <div className="min-w-0 flex-1 space-y-1.5">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-mono text-xs font-black text-indigo-800 bg-indigo-50 border border-indigo-200 px-2.5 py-0.5 rounded-lg whitespace-nowrap">
                              {recibo.numeroRecibo}
                            </span>
                            <span className="text-sm font-black text-slate-900 truncate">
                              {recibo.clienteNombre}
                            </span>
                            <span className="text-xs text-slate-500 font-mono font-semibold">
                              ({recibo.clienteCedula})
                            </span>
                            <span className={`px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase tracking-wider border ${recibo.tipoRecibo === 'Honorarios Profesionales'
                              ? 'bg-blue-50 text-blue-700 border-blue-200'
                              : 'bg-emerald-50 text-emerald-700 border-emerald-200'
                              }`}>
                              {recibo.tipoRecibo}
                            </span>
                            {recibo.expedienteRelacionado && (
                              <span
                                title={recibo.expedienteRelacionado}
                                className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-semibold bg-slate-100 text-slate-700 border border-slate-200 max-w-full"
                              >
                                <Briefcase className="w-3 h-3 text-slate-500 shrink-0" />
                                <span className="truncate max-w-[260px] sm:max-w-[360px]">{recibo.expedienteRelacionado}</span>
                              </span>
                            )}
                          </div>

                          <p className="text-xs text-slate-700 line-clamp-2 sm:line-clamp-1 font-medium">
                            {recibo.concepto}
                          </p>

                          {(recibo.ajusteCambiario?.notaDiferencia || recibo.notasInternas) && (
                            <p className="text-[11px] text-amber-800 font-semibold line-clamp-1">
                              {recibo.ajusteCambiario?.notaDiferencia || recibo.notasInternas}
                            </p>
                          )}

                          <div className="flex items-center gap-2.5 text-[11px] text-slate-500 font-medium flex-wrap">
                            <span>Fecha: <strong className="text-slate-700">{recibo.fecha}</strong></span>
                            <span>&bull;</span>
                            <span>Método: <strong className="text-slate-700">{recibo.metodoPago}</strong></span>
                            {recibo.referenciaPago && (
                              <>
                                <span>&bull;</span>
                                <span className="truncate max-w-[150px]">Ref: <strong className="text-slate-700 font-mono">{recibo.referenciaPago}</strong></span>
                              </>
                            )}
                            <span>&bull;</span>
                            <span>Atendido por: <strong className="text-slate-700">{recibo.abogadoReceptor}</strong></span>
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between md:justify-end gap-4 w-full md:w-auto shrink-0 pt-3 md:pt-0 border-t md:border-t-0 border-slate-100">
                        <div className="text-left md:text-right">
                          <span className="text-lg font-black text-slate-900 tabular-nums block">
                            {isUSD
                              ? `$ ${recibo.monto.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`
                              : `Bs. ${recibo.monto.toLocaleString('es-VE', { minimumFractionDigits: 2 })}`}
                          </span>
                          {recibo.montoEquivalente && isUSD && (
                            <span className="text-[11px] text-emerald-700 font-semibold block">
                              Equiv: Bs. {recibo.montoEquivalente.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                            </span>
                          )}
                        </div>

                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => handleDuplicateFromHistory(recibo)}
                            title="Usar estos datos para emitir un nuevo recibo"
                            className="p-2.5 rounded-xl bg-slate-50 hover:bg-indigo-50 text-slate-600 hover:text-indigo-700 border border-slate-200/70 transition-all cursor-pointer active:scale-95"
                          >
                            <Copy className="w-4 h-4" />
                          </button>

                          <button
                            type="button"
                            onClick={() => exportarReciboClientePDF(recibo)}
                            title="Descargar PDF Oficial"
                            className="px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white transition-all cursor-pointer font-bold text-xs flex items-center gap-1.5 shadow-sm shadow-blue-600/20 active:scale-95"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>

                          <button
                            type="button"
                            onClick={() => handleShareWhatsApp(recibo)}
                            title="Compartir por WhatsApp"
                            className="p-2.5 rounded-xl bg-emerald-50 hover:bg-emerald-600 hover:text-white text-emerald-700 border border-emerald-200/70 transition-all cursor-pointer active:scale-95"
                          >
                            <Share2 className="w-4 h-4" />
                          </button>

                          {isAdminUser && (
                            <button
                              type="button"
                              onClick={() => handleAnular(recibo)}
                              title="Anular / Eliminar recibo (Solo Administradores)"
                              className="p-2.5 rounded-xl bg-slate-50 hover:bg-rose-50 text-slate-400 hover:text-rose-600 border border-slate-200/70 transition-all cursor-pointer active:scale-95"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* BARRA DE PAGINACIÓN DEL HISTORIAL */}
              <div className="pt-4 border-t border-slate-100 flex flex-col sm:flex-row items-center justify-between gap-4">
                <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap justify-center sm:justify-start">
                  <div className="flex items-center gap-1.5">
                    <span className="font-semibold text-slate-600">Mostrar:</span>
                    <select
                      value={itemsPerPage}
                      onChange={(e) => {
                        setItemsPerPage(Number(e.target.value));
                        setCurrentPage(1);
                      }}
                      className="bg-slate-50 border border-slate-200 text-slate-800 font-bold px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer hover:border-blue-500 transition-colors"
                    >
                      <option value={5}>5 recibos</option>
                      <option value={10}>10 recibos</option>
                      <option value={20}>20 recibos</option>
                      <option value={9999}>Ver todos ({filteredRecibos.length})</option>
                    </select>
                  </div>
                  <span className="text-slate-300">|</span>
                  <span className="font-medium text-slate-600">
                    Mostrando <strong className="text-slate-900">{filteredRecibos.length === 0 ? 0 : startIndex + 1}</strong> a <strong className="text-slate-900">{endIndex}</strong> de <strong className="text-blue-600">{filteredRecibos.length}</strong> recibos
                  </span>
                </div>

                {totalPages > 1 && (
                  <div className="flex items-center gap-1.5 flex-wrap justify-center">
                    <button
                      type="button"
                      onClick={() => handlePageChange(1)}
                      disabled={safeCurrentPage === 1}
                      title="Primera página"
                      className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer"
                    >
                      <ChevronsLeft className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePageChange(safeCurrentPage - 1)}
                      disabled={safeCurrentPage === 1}
                      title="Página anterior"
                      className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1"
                    >
                      <ChevronLeft className="w-4 h-4" />
                      <span className="hidden sm:inline">Anterior</span>
                    </button>

                    {Array.from({ length: totalPages }, (_, i) => i + 1)
                      .filter(page => page === 1 || page === totalPages || Math.abs(page - safeCurrentPage) <= 1)
                      .map((page, idx, array) => {
                        const prevPage = array[idx - 1];
                        const showEllipsis = prevPage && page - prevPage > 1;

                        return (
                          <React.Fragment key={page}>
                            {showEllipsis && <span className="px-1 text-slate-400 text-xs font-bold">...</span>}
                            <button
                              type="button"
                              onClick={() => handlePageChange(page)}
                              className={`w-8 h-8 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center ${safeCurrentPage === page
                                ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/25'
                                : 'bg-slate-50 border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100'
                                }`}
                            >
                              {page}
                            </button>
                          </React.Fragment>
                        );
                      })}

                    <button
                      type="button"
                      onClick={() => handlePageChange(safeCurrentPage + 1)}
                      disabled={safeCurrentPage === totalPages}
                      title="Página siguiente"
                      className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1"
                    >
                      <span className="hidden sm:inline">Siguiente</span>
                      <ChevronRight className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePageChange(totalPages)}
                      disabled={safeCurrentPage === totalPages}
                      title="Última página"
                      className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer"
                    >
                      <ChevronsRight className="w-4 h-4" />
                    </button>
                  </div>
                )}
              </div>
            </>
          )}
        </div>
      )}

      {/* MODAL DE ALERTA DEL SISTEMA */}
      <SystemAlertModal
        isOpen={alert.isOpen}
        type={alert.type}
        title={alert.title}
        message={alert.message}
        showCancel={alert.showCancel}
        confirmText={alert.showCancel ? 'Sí, Anular' : 'Entendido'}
        cancelText="Volver"
        onConfirm={alert.onConfirm}
        onClose={() => setAlert(prev => ({ ...prev, isOpen: false }))}
      />

    </div>
  );
}
