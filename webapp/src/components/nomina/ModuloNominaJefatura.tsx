import { useState, useEffect, useMemo, useRef } from 'react';
import {
  Wallet, DollarSign, CheckCircle2, Clock,
  Download, Edit3, Trash2, Plus, Minus, Search,
  RefreshCw, FileText,
  TrendingUp, Users, ArrowUpRight, ArrowDownRight, CheckCheck,
  X, UserPlus, UserMinus,
  Eye, Image as ImageIcon, Upload, Copy, Check, ChevronDown, ChevronUp, Calendar,
  Building2, Smartphone, MessageCircle, Mail, Info, FileDown,
  FolderGit2, ChevronLeft, ChevronRight, Loader2
} from 'lucide-react';
import { enviarReciboPorCorreo, resolveEmployeeEmailAddress } from '../../lib/emailClient';
import { computeDataUrlSha256, prepareFileForUpload } from '../../lib/fileUploadUtils';
import TabPagosEspecialesNomina from './TabPagosEspecialesNomina';
import ReciboCaptureAction, { type CapturePreviewPayload } from './ReciboCaptureAction';
import {
  type ReciboNomina,
  type PlantillaEmpleadoNomina,
  type ConceptoNomina,
  EMPLEADOS_NOMINA_DEFAULT,
  ID_CONCEPTO_INASISTENCIA,
  ID_CONCEPTO_DIAS_EXTRA,
  isPagoEspecialRecibo,
  isSameNominaPerson,
  isTechnicalDeletedAccount,
  getReciboNominaTitulo,
  getReciboPeriodoTexto,
  getResumenDiasNomina,
  findDuplicateCaptureRecibo,
  formatDuplicateCaptureWarning,
  NOTA_POLITICA_NOMINA_EXTRAS,
  NOTA_CANAL_DUDAS_NOMINA
} from '../../types/nomina';
import {
  supabaseGetRecibosNomina,
  supabaseSaveReciboNomina,
  supabaseEliminarReciboNomina,
  supabaseGetPlantillaNomina,
  supabaseSavePlantillaNomina,
  supabaseGetExcolaboradoresNomina,
  supabaseSaveExcolaboradoresNomina,
  supabaseGetDeletedUsers
} from '../../lib/supabaseAdapter';
import { exportarReciboNominaPDF, generarReciboNominaBlob } from '../../lib/pdfExportNomina';
import { fetchOfficialBcvByDate } from '../../lib/exchangeRates';
import ModalExpedienteEmpleado from './ModalExpedienteEmpleado';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';

function getVenezuelaTodayIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
  } catch {
    const d = new Date();
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }
}

function isoToFechaEs(iso?: string): string {
  const m = String(iso || '').match(/^(\d{4})-(\d{2})-(\d{2})/);
  return m ? `${m[3]}/${m[2]}/${m[1]}` : String(iso || '');
}

function parseFechaPagoToIso(raw?: string): string {
  const s = String(raw || '').trim();
  const slash = s.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
  if (slash) return `${slash[3]}-${slash[2].padStart(2, '0')}-${slash[1].padStart(2, '0')}`;
  const dash = s.match(/(\d{4})-(\d{2})-(\d{2})/);
  if (dash) return `${dash[1]}-${dash[2]}-${dash[3]}`;
  return '';
}

function formatTasaBcvDisplay(tasa?: number): string {
  const n = Number(tasa) || 0;
  if (n <= 0) return '0.00';
  return Math.abs(n * 100 - Math.round(n * 100)) >= 1e-6 ? n.toFixed(4) : n.toFixed(2);
}

export default function ModuloNominaJefatura() {
  const currentLoggedUser = localStorage.getItem('rd_user_name') || 'Víctor Román';

  // Estados de filtro de período
  const [selectedQuincena, setSelectedQuincena] = useState<1 | 2>(() => {
    const day = new Date().getDate();
    return day <= 15 ? 1 : 2;
  });
  const [selectedMes, setSelectedMes] = useState<number>(() => new Date().getMonth() + 1);
  const [selectedAnio, setSelectedAnio] = useState<number>(() => new Date().getFullYear());
  const [tasaCambio, setTasaCambio] = useState<number>(() => {
    const live = localStorage.getItem('rd_bcv_usd') || localStorage.getItem('rd_live_bcv_rate');
    if (live && !isNaN(Number(live)) && Number(live) > 0) return Number(live);
    const saved = localStorage.getItem('rd_nomina_tasa_bcv');
    return saved && !isNaN(Number(saved)) && Number(saved) > 0 ? Number(saved) : 877.90; // Tasa oficial del día BCV
  });

  // Estados de datos
  const [recibos, setRecibos] = useState<ReciboNomina[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [viewFilter, setViewFilter] = useState<'todos' | 'pagados' | 'pendientes'>('todos');
  const [activeTab, setActiveTab] = useState<'quincena_actual' | 'pagos_especiales' | 'historial' | 'expedientes_personal'>('quincena_actual');
  const [expedienteWorker, setExpedienteWorker] = useState<PlantillaEmpleadoNomina | null>(null);
  const [expedienteMode, setExpedienteMode] = useState<'view' | 'edit'>('view');
  const [expedienteEstadoFilter, setExpedienteEstadoFilter] = useState<'todos' | 'activos' | 'retirados'>('todos');
  const [expedienteSearch, setExpedienteSearch] = useState<string>('');
  const [deptFilter, setDeptFilter] = useState<string>('todos');
  const [historialWorkerFilter, setHistorialWorkerFilter] = useState<string>('todos');
  const [historialSearch, setHistorialSearch] = useState<string>('');

  // Filtros de fecha para el Historial de Pagos
  const [historialFechaPreset, setHistorialFechaPreset] = useState<string>('todos');
  const [historialFechaDesde, setHistorialFechaDesde] = useState<string>('');
  const [historialFechaHasta, setHistorialFechaHasta] = useState<string>('');

  // Paginación del Historial de Pagos
  const [historialCurrentPage, setHistorialCurrentPage] = useState<number>(1);
  const [historialPageSize, setHistorialPageSize] = useState<number>(10);

  // Plantilla dinámica de trabajadores activos y archivo de excolaboradores / retirados
  const [plantillaPersonal, setPlantillaPersonal] = useState<PlantillaEmpleadoNomina[]>([]);
  const [excolaboradoresList, setExcolaboradoresList] = useState<PlantillaEmpleadoNomina[]>([]);

  // Modal de Agregar / Editar Trabajador en la Plantilla
  const [workerModalOpen, setWorkerModalOpen] = useState<boolean>(false);
  const [editingWorker, setEditingWorker] = useState<PlantillaEmpleadoNomina | null>(null);
  const [workerForm, setWorkerForm] = useState<{
    nombre: string;
    cedula: string;
    cargo: string;
    sueldoMensual: number;
    banco: string;
    tipoPago: 'Pago Móvil' | 'Transferencia' | 'Efectivo' | 'Zelle' | 'Otro';
    numeroCuenta: string;
    tipoCuenta: 'Corriente' | 'Ahorro';
    frecuenciaPago: 'quincenal' | 'mensual_ultimo';
    telefono: string;
    email: string;
    estadoLaboral: 'activo' | 'retirado';
    fechaEgreso: string;
    motivoEgreso: string;
  }>({
    nombre: '',
    cedula: 'V-',
    cargo: '',
    sueldoMensual: 200,
    banco: 'Banesco',
    tipoPago: 'Pago Móvil',
    numeroCuenta: '',
    tipoCuenta: 'Corriente',
    frecuenciaPago: 'quincenal',
    telefono: '',
    email: '',
    estadoLaboral: 'activo',
    fechaEgreso: '',
    motivoEgreso: ''
  });

  const todayIso = getVenezuelaTodayIso();
  const [fechaTasaBcv, setFechaTasaBcv] = useState<string>(todayIso);
  const fechaTasaBcvRef = useRef<string>(todayIso);
  fechaTasaBcvRef.current = fechaTasaBcv;
  const [bcvHeaderNote, setBcvHeaderNote] = useState<string>('');
  const [isFetchingHeaderBcv, setIsFetchingHeaderBcv] = useState<boolean>(false);
  const headerBcvReqSeqRef = useRef<number>(0);

  // Modal de Edición / Liquidación de Recibo
  const [editingRecibo, setEditingRecibo] = useState<ReciboNomina | null>(null);
  const [fechaPagoModal, setFechaPagoModal] = useState<string>(todayIso);
  const [fechaPagoModalInitial, setFechaPagoModalInitial] = useState<string>(todayIso);
  const [modalBcvNote, setModalBcvNote] = useState<string>('');
  const [isFetchingModalBcv, setIsFetchingModalBcv] = useState<boolean>(false);
  const modalBcvReqSeqRef = useRef<number>(0);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [showConceptosAccordion, setShowConceptosAccordion] = useState<boolean>(false);
  const [motivoInasistencia, setMotivoInasistencia] = useState<string>('');
  const [motivoDiasExtra, setMotivoDiasExtra] = useState<string>('');
  const [previewCaptureModal, setPreviewCaptureModal] = useState<CapturePreviewPayload | null>(null);
  const [uploadingCaptureId, setUploadingCaptureId] = useState<string | null>(null);
  const [copiedData, setCopiedData] = useState<boolean>(false);
  const [copiedAccount, setCopiedAccount] = useState<boolean>(false);
  const [copiedCedula, setCopiedCedula] = useState<boolean>(false);
  const [copiedMonto, setCopiedMonto] = useState<boolean>(false);
  const [editingInlineCuenta, setEditingInlineCuenta] = useState<boolean>(false);
  const [inlineCuentaVal, setInlineCuentaVal] = useState<string>('');
  const [notificacionModal, setNotificacionModal] = useState<ReciboNomina | null>(null);
  const [autoEmailNotice, setAutoEmailNotice] = useState<{
    status: 'sent' | 'failed' | 'missing_email' | 'disabled';
    email?: string;
    from?: string;
    hasCapture?: boolean;
    errorMessage?: string;
  } | null>(null);
  const [autoOpenWhatsApp, setAutoOpenWhatsApp] = useState<boolean>(true);
  const [autoSendEmail, setAutoSendEmail] = useState<boolean>(true);
  const [sendingEmailId, setSendingEmailId] = useState<string | null>(null);

  // Alerta del sistema
  const [systemAlert, setSystemAlert] = useState<{
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
    showCancel?: boolean;
    onConfirm?: () => void;
    confirmText?: string;
    cancelText?: string;
  }>({
    isOpen: false,
    type: 'info',
    title: '',
    message: ''
  });

  // Guardar tasa en localStorage
  useEffect(() => {
    localStorage.setItem('rd_nomina_tasa_bcv', String(tasaCambio));
  }, [tasaCambio]);

  // Sincronizar con la Tasa Oficial del BCV solo cuando la fecha activa corresponde al día de hoy
  useEffect(() => {
    const handleBcvUpdate = (e: any) => {
      if (fechaTasaBcvRef.current !== getVenezuelaTodayIso()) return;
      const liveRate = e.detail || Number(localStorage.getItem('rd_bcv_usd'));
      if (liveRate && !isNaN(liveRate) && liveRate > 0) {
        setTasaCambio(liveRate);
      }
    };
    window.addEventListener('rd_bcv_updated', handleBcvUpdate);
    return () => {
      window.removeEventListener('rd_bcv_updated', handleBcvUpdate);
    };
  }, []);

  // Calcular fechas de la quincena seleccionada
  const { periodoInicio, periodoFin } = useMemo(() => {
    const pad = (n: number) => n.toString().padStart(2, '0');
    const mesStr = pad(selectedMes);
    if (selectedQuincena === 1) {
      return {
        periodoInicio: `${selectedAnio}-${mesStr}-01`,
        periodoFin: `${selectedAnio}-${mesStr}-15`
      };
    } else {
      // Último día del mes
      const lastDay = new Date(selectedAnio, selectedMes, 0).getDate();
      return {
        periodoInicio: `${selectedAnio}-${mesStr}-16`,
        periodoFin: `${selectedAnio}-${mesStr}-${pad(lastDay)}`
      };
    }
  }, [selectedQuincena, selectedMes, selectedAnio]);

  const cargarTasaBcvHeader = async (targetDate: string, forceRefresh = false) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return;
    setFechaTasaBcv(targetDate);
    const reqId = ++headerBcvReqSeqRef.current;
    setIsFetchingHeaderBcv(true);
    try {
      const res = await fetchOfficialBcvByDate(targetDate, forceRefresh);
      if (reqId !== headerBcvReqSeqRef.current) return;
      if (res && res.rate > 0) {
        setTasaCambio(res.rate);
        if (targetDate === getVenezuelaTodayIso()) {
          localStorage.setItem('rd_bcv_usd', String(res.rate));
        }
        const effEs = isoToFechaEs(res.effectiveDate || targetDate);
        setBcvHeaderNote(
          res.exactMatch
            ? `BCV oficial (${effEs}): ${formatTasaBcvDisplay(res.rate)} Bs./$`
            : `Último BCV hábil (${effEs}): ${formatTasaBcvDisplay(res.rate)} Bs./$`
        );
      } else {
        setBcvHeaderNote('Sin respuesta BCV; puedes ajustar la tasa manualmente.');
      }
    } catch {
      if (reqId === headerBcvReqSeqRef.current) {
        setBcvHeaderNote('No se pudo consultar BCV en línea; usa tasa manual.');
      }
    } finally {
      if (reqId === headerBcvReqSeqRef.current) {
        setIsFetchingHeaderBcv(false);
      }
    }
  };

  // Al elegir una quincena ya cerrada (ej. ayer 15), usar la fecha de cierre y su tasa BCV histórica
  useEffect(() => {
    const hoy = getVenezuelaTodayIso();
    const fechaRef = periodoFin < hoy ? periodoFin : hoy;
    void cargarTasaBcvHeader(fechaRef, false);
  }, [periodoFin]);

  // Cargar recibos desde Supabase / Local
  const fetchRecibos = async () => {
    setLoading(true);
    try {
      try {
        const rawLocal = localStorage.getItem('rd_local_recibos_nomina');
        if (rawLocal && rawLocal.toLowerCase().includes('juan prueba')) {
          const list: ReciboNomina[] = JSON.parse(rawLocal);
          const filtered = list.filter(r => !r.empleadoNombre.toLowerCase().includes('juan prueba'));
          localStorage.setItem('rd_local_recibos_nomina', JSON.stringify(filtered));
        }
      } catch { }

      const data = await supabaseGetRecibosNomina();
      const cleanData = (data || []).filter(r => !(r.empleadoNombre || '').toLowerCase().includes('juan prueba'));
      setRecibos(cleanData);
    } catch (err) {
      console.error('Error cargando recibos de nómina:', err);
    } finally {
      setLoading(false);
    }
  };

  // Cargar plantilla de trabajadores (excluyendo a los socios directores / jefes Víctor Román y Luis Delgado)
  const isJefeSocio = (p: PlantillaEmpleadoNomina) => {
    const n = (p.nombre || '').toLowerCase().trim();
    const c = (p.cargo || '').toLowerCase().trim();
    return n.includes('victor rom') || n.includes('luis delg') || c.includes('socio director') || n.includes('juan prueba');
  };

  const fetchPlantilla = async () => {
    try {
      const [list, storedEx, deletedUsers] = await Promise.all([
        supabaseGetPlantillaNomina(),
        supabaseGetExcolaboradoresNomina(),
        supabaseGetDeletedUsers().catch(() => [])
      ]);

      const cleanList = (list || [])
        .filter(p => !isJefeSocio(p))
        .map(p => ({ ...p, estadoLaboral: 'activo' as const }));
      const finalList = cleanList.length > 0 ? cleanList : EMPLEADOS_NOMINA_DEFAULT.map(p => ({ ...p, estadoLaboral: 'activo' as const }));
      setPlantillaPersonal(finalList);
      if (list && cleanList.length !== list.length) {
        await supabaseSavePlantillaNomina(finalList);
      }

      const isActivePerson = (name?: string, email?: string) =>
        finalList.some(a => isSameNominaPerson(name, a.nombre, email, a.email));

      const mergedEx: PlantillaEmpleadoNomina[] = (storedEx || [])
        .filter(ex => !isJefeSocio(ex) && !isActivePerson(ex.nombre, ex.email))
        .map(ex => ({ ...ex, estadoLaboral: 'retirado' as const }));
      let exMutated = mergedEx.length !== (storedEx || []).length;

      // Sembrar automáticamente excolaboradores reales egresados (ej. Carmen Luisa Delgado) si aún no tienen ficha en Retirados
      for (const defEmp of EMPLEADOS_NOMINA_DEFAULT) {
        if (isJefeSocio(defEmp) || isActivePerson(defEmp.nombre, defEmp.email)) continue;
        if (mergedEx.some(e => isSameNominaPerson(defEmp.nombre, e.nombre, defEmp.email, e.email))) continue;
        mergedEx.push({
          ...defEmp,
          estadoLaboral: 'retirado',
          motivoEgreso: 'Renuncia'
        });
        exMutated = true;
      }

      for (const delUser of deletedUsers || []) {
        if (isTechnicalDeletedAccount(delUser)) continue;
        if (isActivePerson(delUser.fullName, delUser.email)) continue;
        if (mergedEx.some(e => isSameNominaPerson(delUser.fullName, e.nombre, delUser.email, e.email))) continue;
        mergedEx.push({
          id: `ex_${delUser.id}`,
          nombre: delUser.fullName,
          cedula: 'V-',
          cargo: 'Excolaborador',
          departamento: delUser.department || 'Legal',
          sueldoMensual: 0,
          banco: 'Banesco',
          tipoPago: 'Pago Móvil',
          email: delUser.email || '',
          estadoLaboral: 'retirado',
          fechaEgreso: delUser.deletedAt ? delUser.deletedAt.slice(0, 10) : undefined,
          motivoEgreso: delUser.motivo || 'Retiro del despacho'
        });
        exMutated = true;
      }

      setExcolaboradoresList(mergedEx);
      if (exMutated && mergedEx.length > 0) {
        void supabaseSaveExcolaboradoresNomina(mergedEx);
      }
    } catch (err) {
      setPlantillaPersonal(EMPLEADOS_NOMINA_DEFAULT.map(p => ({ ...p, estadoLaboral: 'activo' as const })));
    }
  };

  useEffect(() => {
    fetchRecibos();
    fetchPlantilla();
  }, []);

  // Función constructora para generar un recibo inicial desde plantilla
  const construirReciboBorrador = (emp: PlantillaEmpleadoNomina, quincenaNum: 1 | 2, mesNum: number, anioNum: number): ReciboNomina => {
    const isMensual = emp.frecuenciaPago === 'mensual_ultimo';

    // Si cobra mensual único (el último):
    // En la 1ra quincena no cobra (devengado 0)
    // En la 2da quincena cobra el 100% del sueldo mensual completo
    let sueldoDevengado = 0;
    let conceptoPrincipal = 'Sueldo Quincenal';
    let dhtPrincipal = '11 DIAS';
    let diasLab = 11;
    let diasDesc = 0;

    if (isMensual) {
      if (quincenaNum === 1) {
        sueldoDevengado = 0;
        conceptoPrincipal = 'Sueldo Mensual Único (Cobra a Fin de Mes / El Último)';
        dhtPrincipal = 'Cobra el último';
        diasLab = 0;
        diasDesc = 0;
      } else {
        sueldoDevengado = emp.sueldoMensual; // 100% Completo
        conceptoPrincipal = 'Sueldo Mensual Completo (El Último)';
        dhtPrincipal = '30 DIAS';
        diasLab = 30;
        diasDesc = 0;
      }
    } else {
      sueldoDevengado = Math.round((emp.sueldoMensual / 2) * 100) / 100;
    }

    // Conceptos base: solo se incluye por defecto la asignación salarial devengada.
    // Bonos o deducciones adicionales se agregan únicamente si aplican.
    const conceptos: ConceptoNomina[] = [
      { id: 'c_1', concepto: conceptoPrincipal, dht: dhtPrincipal, devengado: sueldoDevengado, deduccion: 0 }
    ];

    const totalDevengado = sueldoDevengado;
    const totalDeducciones = 0;
    const netoUsd = totalDevengado - totalDeducciones;
    const netoVes = Math.round(netoUsd * tasaCambio * 100) / 100;

    const pad = (n: number) => n.toString().padStart(2, '0');
    const mesStr = pad(mesNum);
    const lastDay = quincenaNum === 1 ? 15 : new Date(anioNum, mesNum, 0).getDate();
    const pIni = quincenaNum === 1 ? `${anioNum}-${mesStr}-01` : `${anioNum}-${mesStr}-16`;
    const pFin = `${anioNum}-${mesStr}-${pad(lastDay)}`;

    return {
      id: `rec_${emp.id}_${anioNum}_${quincenaNum}_${mesNum}`,
      numeroRecibo: `RD-${anioNum}-Q${quincenaNum}${mesStr}-${emp.id.replace('emp_', '').padStart(2, '0')}`,
      empleadoNombre: emp.nombre,
      cedula: emp.cedula,
      cargo: emp.cargo,
      codTrabajador: `RD-${emp.id.replace('emp_', '').padStart(3, '0')}`,
      banco: emp.banco,
      tipoPago: emp.tipoPago,
      numeroCuenta: emp.numeroCuenta,
      tipoCuenta: emp.tipoCuenta,
      quincena: quincenaNum,
      mes: mesNum,
      anio: anioNum,
      periodoInicio: pIni,
      periodoFin: pFin,
      monedaPrincipal: 'USD',
      tasaCambio,
      sueldoBaseMensual: emp.sueldoMensual,
      sueldoQuincenalBase: sueldoDevengado,
      modalidadLiquidacion: isMensual ? 'mensual_completo' : 'quincenal',
      diasLaborados: diasLab,
      diasDescanso: diasDesc,
      conceptos,
      totalDevengado,
      totalDeducciones,
      netoPagarUsd: netoUsd,
      netoPagarVes: netoVes,
      estado: 'borrador',
      createdAt: new Date().toISOString()
    };
  };

  // Unir la lista oficial de trabajadores con los recibos guardados para la quincena seleccionada
  const currentQuincenaList = useMemo(() => {
    return plantillaPersonal.map(emp => {
      const empNombreNorm = (emp.nombre || '').toLowerCase().trim();
      const empCedDigits = (emp.cedula || '').replace(/\D/g, '');

      // Buscar si ya existe un recibo emitido o guardado para este empleado en esta quincena
      const existing = recibos.find(r => {
        if (isPagoEspecialRecibo(r)) return false;
        if (Number(r.quincena) !== Number(selectedQuincena) || Number(r.mes) !== Number(selectedMes) || Number(r.anio) !== Number(selectedAnio)) {
          return false;
        }
        const rNombreNorm = (r.empleadoNombre || '').toLowerCase().trim();
        const rCedDigits = (r.cedula || '').replace(/\D/g, '');

        if (rNombreNorm && empNombreNorm && (rNombreNorm === empNombreNorm || rNombreNorm.includes(empNombreNorm) || empNombreNorm.includes(rNombreNorm))) {
          return true;
        }
        if (rCedDigits && empCedDigits && rCedDigits === empCedDigits) {
          return true;
        }
        if (r.codTrabajador && emp.id && r.codTrabajador.includes(emp.id.replace('emp_', ''))) {
          return true;
        }
        return false;
      });

      if (existing) {
        const merged: ReciboNomina = {
          ...existing,
          cedula: existing.cedula || emp.cedula,
          cargo: existing.cargo || emp.cargo,
          banco: existing.banco || emp.banco,
          tipoPago: existing.tipoPago || emp.tipoPago,
          numeroCuenta: existing.numeroCuenta || emp.numeroCuenta,
          sueldoBaseMensual: existing.sueldoBaseMensual || emp.sueldoMensual,
        };
        if (merged.estado !== 'pagado' && tasaCambio && merged.tasaCambio !== tasaCambio) {
          return {
            ...merged,
            tasaCambio,
            netoPagarVes: Math.round((merged.netoPagarUsd || 0) * tasaCambio * 100) / 100
          };
        }
        return merged;
      }
      return construirReciboBorrador(emp, selectedQuincena, selectedMes, selectedAnio);
    });
  }, [plantillaPersonal, recibos, selectedQuincena, selectedMes, selectedAnio, tasaCambio]);

  // Filtrado de la quincena actual
  const filteredCurrentList = useMemo(() => {
    return currentQuincenaList.filter(r => {
      const matchSearch = r.empleadoNombre.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.cedula.toLowerCase().includes(searchQuery.toLowerCase()) ||
        r.cargo.toLowerCase().includes(searchQuery.toLowerCase());
      if (!matchSearch) return false;
      if (viewFilter === 'pagados') return r.estado === 'pagado';
      if (viewFilter === 'pendientes') return r.estado !== 'pagado';
      return true;
    });
  }, [currentQuincenaList, searchQuery, viewFilter]);

  // Totales y KPIs de la quincena
  const kpis = useMemo(() => {
    let totalNominaUsd = 0;
    let pagadosCount = 0;
    let pendientesCount = 0;
    let totalDevengado = 0;
    let totalDeducciones = 0;

    currentQuincenaList.forEach(r => {
      totalNominaUsd += r.netoPagarUsd || 0;
      totalDevengado += r.totalDevengado || 0;
      totalDeducciones += r.totalDeducciones || 0;
      if (r.estado === 'pagado') {
        pagadosCount++;
      } else if (r.netoPagarUsd > 0) {
        pendientesCount++;
      }
    });

    const totalNominaVes = Math.round(totalNominaUsd * tasaCambio * 100) / 100;
    return {
      totalNominaUsd,
      totalNominaVes,
      pagadosCount,
      pendientesCount,
      totalDevengado,
      totalDeducciones,
      totalPersonal: currentQuincenaList.length
    };
  }, [currentQuincenaList, tasaCambio]);

  // Manejador para abrir el Centro de Pago & Liquidación (sirve para emitir y para corregir recibos)
  const handleAbrirPagar = (recibo: ReciboNomina) => {
    const esCorreccionPagado = recibo.estado === 'pagado';
    const currentTasa = esCorreccionPagado && recibo.tasaCambio > 0 ? recibo.tasaCambio : (tasaCambio || 877.90);
    const netoUsd = recibo.netoPagarUsd;
    const netoVes = Math.round(netoUsd * currentTasa * 100) / 100;
    const empInfo = plantillaPersonal.find(p =>
      p.nombre.toLowerCase().trim() === recibo.empleadoNombre.toLowerCase().trim() ||
      (p.cedula && recibo.cedula && p.cedula.trim() === recibo.cedula.trim())
    );
    const numCta = recibo.numeroCuenta || empInfo?.numeroCuenta || '';
    setInlineCuentaVal(numCta);
    setEditingInlineCuenta(false);

    // Limpiar cualquier concepto vacío heredado (con montos 0)
    const rawConceptos = recibo.conceptos || [];
    const conceptosLimpios = rawConceptos.filter((c, idx) =>
      idx === 0 ||
      (c.devengado !== undefined && c.devengado > 0) ||
      (c.deduccion !== undefined && c.deduccion > 0)
    );
    const conceptosFinales = (conceptosLimpios.length > 0 ? conceptosLimpios : rawConceptos).map(c => ({ ...c }));
    const resumenOpen = getResumenDiasNomina({
      modalidadLiquidacion: recibo.modalidadLiquidacion,
      diasLaborados: recibo.diasLaborados,
      conceptos: conceptosFinales
    });
    if (
      recibo.modalidadLiquidacion !== 'pago_especial' &&
      conceptosFinales.length > 0 &&
      (resumenOpen.diasFalta > 0 || resumenOpen.diasExtra > 0) &&
      (conceptosFinales[0].devengado || 0) > 0 &&
      /^\d+\s*DIAS?$/i.test((conceptosFinales[0].dht || '').trim())
    ) {
      conceptosFinales[0].dht = `${resumenOpen.baseDias} DIAS`;
    }

    const extractMotivo = (id: string) => {
      const item = conceptosFinales.find(c => c.id === id);
      const match = item?.concepto?.match(/\(([^)]+)\)\s*$/);
      if (!match) return '';
      const val = match[1].trim();
      return /^(\d+\s+d[ií]as?|un\s+d[ií]a|1\s+d[ií]a)/i.test(val) ? '' : val;
    };
    setMotivoInasistencia(extractMotivo(ID_CONCEPTO_INASISTENCIA));
    setMotivoDiasExtra(extractMotivo(ID_CONCEPTO_DIAS_EXTRA));

    setEditingRecibo({
      ...JSON.parse(JSON.stringify(recibo)),
      conceptos: conceptosFinales,
      numeroCuenta: numCta,
      tipoCuenta: recibo.tipoCuenta || empInfo?.tipoCuenta || 'Corriente',
      tasaCambio: currentTasa,
      netoPagarVes: netoVes
    });

    const hoy = getVenezuelaTodayIso();
    const defaultFechaModal = esCorreccionPagado
      ? (parseFechaPagoToIso(recibo.fechaPago) || (recibo.periodoFin && recibo.periodoFin <= hoy ? recibo.periodoFin : hoy))
      : (fechaTasaBcvRef.current || (recibo.periodoFin && recibo.periodoFin < hoy ? recibo.periodoFin : hoy));
    setFechaPagoModal(defaultFechaModal);
    setFechaPagoModalInitial(esCorreccionPagado ? parseFechaPagoToIso(recibo.fechaPago) : defaultFechaModal);
    setModalBcvNote(
      esCorreccionPagado
        ? ''
        : `Tasa BCV (${isoToFechaEs(defaultFechaModal)}): ${formatTasaBcvDisplay(currentTasa)} Bs./$`
    );

    const tieneAjustes = (recibo.totalDeducciones || 0) > 0 || conceptosFinales.length > 1;
    setShowConceptosAccordion(esCorreccionPagado || tieneAjustes);
    setAutoOpenWhatsApp(!esCorreccionPagado);
    setAutoSendEmail(!esCorreccionPagado);
  };

  const handleModalFechaPagoChange = async (nextDate: string, forceRefresh = false) => {
    if (!editingRecibo) return;
    setFechaPagoModal(nextDate);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) return;

    const reqId = ++modalBcvReqSeqRef.current;
    setIsFetchingModalBcv(true);
    try {
      const res = await fetchOfficialBcvByDate(nextDate, forceRefresh);
      if (reqId !== modalBcvReqSeqRef.current) return;
      if (res && res.rate > 0) {
        const effEs = isoToFechaEs(res.effectiveDate || nextDate);
        setModalBcvNote(
          res.exactMatch
            ? `BCV oficial (${effEs}): ${formatTasaBcvDisplay(res.rate)} Bs./$`
            : `Último BCV hábil (${effEs}): ${formatTasaBcvDisplay(res.rate)} Bs./$`
        );
        setEditingRecibo(prev => {
          if (!prev) return null;
          const nextVes = Math.round((prev.netoPagarUsd || 0) * res.rate * 100) / 100;
          return { ...prev, tasaCambio: res.rate, netoPagarVes: nextVes };
        });
      } else {
        setModalBcvNote(`Sin respuesta BCV para ${isoToFechaEs(nextDate)}; ajusta la tasa manualmente.`);
      }
    } catch {
      if (reqId === modalBcvReqSeqRef.current) {
        setModalBcvNote('Error consultando tasa BCV de esa fecha; usa ajuste manual.');
      }
    } finally {
      if (reqId === modalBcvReqSeqRef.current) {
        setIsFetchingModalBcv(false);
      }
    }
  };

  // Copiar solo el número de cuenta al portapapeles (solo 20 dígitos)
  const handleCopiarCuenta = (cuenta: string) => {
    if (!cuenta) return;
    const cleanDigits = cuenta.replace(/\D/g, '');
    navigator.clipboard.writeText(cleanDigits || cuenta);
    setCopiedAccount(true);
    setTimeout(() => setCopiedAccount(false), 2500);
  };

  // Copiar cédula limpia para transferencias (solo números)
  const handleCopiarCedula = (cedula: string) => {
    if (!cedula) return;
    const cleanDigits = cedula.replace(/[^\d]/g, '');
    navigator.clipboard.writeText(cleanDigits || cedula);
    setCopiedCedula(true);
    setTimeout(() => setCopiedCedula(false), 2500);
  };

  // Copiar monto neto en Bolívares para transferencias
  const handleCopiarMonto = (monto: number) => {
    navigator.clipboard.writeText(monto.toFixed(2));
    setCopiedMonto(true);
    setTimeout(() => setCopiedMonto(false), 2500);
  };

  // Guardar cuenta bancaria inline directamente desde el modal de pago
  const handleGuardarCuentaInline = async () => {
    if (!editingRecibo) return;
    const cleanVal = inlineCuentaVal.trim();
    if (!cleanVal) return;

    setEditingRecibo(prev => prev ? ({ ...prev, numeroCuenta: cleanVal }) : null);

    const updatedPlantilla = plantillaPersonal.map(p => {
      if (
        p.nombre.toLowerCase().trim() === editingRecibo.empleadoNombre.toLowerCase().trim() ||
        (p.cedula && editingRecibo.cedula && p.cedula.trim() === editingRecibo.cedula.trim())
      ) {
        return { ...p, numeroCuenta: cleanVal };
      }
      return p;
    });
    setPlantillaPersonal(updatedPlantilla);
    await supabaseSavePlantillaNomina(updatedPlantilla);
    setEditingInlineCuenta(false);
  };

  // Recalcular totales, días laborados efectivos y fila base sincronizada
  const applyConceptosWithTotals = (
    recibo: ReciboNomina,
    rawConceptos: ConceptoNomina[],
    extra?: Partial<ReciboNomina>,
    opts?: { syncDhtBase?: boolean }
  ): ReciboNomina => {
    const conceptos = rawConceptos.map(c => ({ ...c }));
    const modalidad = extra?.modalidadLiquidacion ?? recibo.modalidadLiquidacion;
    const resumenDias = getResumenDiasNomina({
      modalidadLiquidacion: modalidad,
      diasLaborados: extra?.diasLaborados ?? recibo.diasLaborados,
      conceptos
    });

    const isCobraFinMesSinCobro =
      modalidad === 'mensual_completo' &&
      recibo.quincena === 1 &&
      (conceptos[0]?.devengado || 0) === 0;

    if (
      opts?.syncDhtBase &&
      modalidad !== 'pago_especial' &&
      conceptos.length > 0 &&
      !isCobraFinMesSinCobro
    ) {
      conceptos[0].dht = `${resumenDias.baseDias} DIAS`;
    }

    let totalDev = 0;
    let totalDed = 0;
    conceptos.forEach(c => {
      totalDev += Number(c.devengado || 0);
      totalDed += Number(c.deduccion || 0);
    });
    const currentTasa = recibo.tasaCambio || tasaCambio || 1;
    const netoUsd = Math.max(0, Math.round((totalDev - totalDed) * 100) / 100);
    const netoVes = Math.round(netoUsd * currentTasa * 100) / 100;
    const diasLaboradosSync = isCobraFinMesSinCobro
      ? 0
      : Math.max(0, resumenDias.baseDias - resumenDias.diasFalta + resumenDias.diasExtra);

    return {
      ...recibo,
      diasLaborados: diasLaboradosSync,
      diasDescanso: 0,
      ...extra,
      conceptos,
      totalDevengado: Math.round(totalDev * 100) / 100,
      totalDeducciones: Math.round(totalDed * 100) / 100,
      netoPagarUsd: netoUsd,
      netoPagarVes: netoVes
    };
  };

  // Alternar entre Quincenal (50%) y Mensual Completo (100% • El Último)
  const handleToggleModalidadLiquidacion = (nuevaModalidad: 'quincenal' | 'mensual_completo') => {
    if (!editingRecibo) return;
    const conceptos = [...editingRecibo.conceptos];
    const sueldoBase = editingRecibo.sueldoBaseMensual;

    const esMensual = nuevaModalidad === 'mensual_completo';
    const nuevoSueldo = esMensual ? sueldoBase : Math.round((sueldoBase / 2) * 100) / 100;
    const nuevoConceptoTexto = esMensual ? 'Sueldo Mensual Completo (El Último)' : 'Sueldo Quincenal';

    if (conceptos.length > 0) {
      conceptos[0] = {
        ...conceptos[0],
        concepto: nuevoConceptoTexto,
        devengado: nuevoSueldo
      };
    }

    setEditingRecibo(
      applyConceptosWithTotals(
        editingRecibo,
        conceptos,
        {
          modalidadLiquidacion: nuevaModalidad,
          sueldoQuincenalBase: nuevoSueldo
        },
        { syncDhtBase: true }
      )
    );
  };

  const readFileAsDataUrl = (file: File): Promise<string> =>
    new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result || ''));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen del comprobante.'));
      reader.readAsDataURL(file);
    });

  // Manejo de carga de Capture Bancario (opcional) dentro del modal de pago
  const handleCaptureUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    const targetRecibo = editingRecibo;
    if (!file || !targetRecibo) return;
    try {
      const prepared = await prepareFileForUpload(file);
      const base64 = await readFileAsDataUrl(prepared);
      if (!base64) throw new Error('Archivo vacío o ilegible.');
      const hash = await computeDataUrlSha256(base64);
      const fileName = prepared.name || file.name;

      const applyDraftCapture = () => {
        setEditingRecibo(prev => prev && prev.id === targetRecibo.id ? ({
          ...prev,
          comprobanteBase64: base64,
          comprobanteNombre: fileName,
          comprobanteUrl: undefined,
          comprobanteHash: hash || undefined
        }) : prev);
      };

      const dup = findDuplicateCaptureRecibo(recibos, targetRecibo, hash, fileName);
      if (dup) {
        const expectedBs = (targetRecibo.netoPagarVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 });
        const expectedRef = targetRecibo.referenciaPago?.trim() ? `Ref. ${targetRecibo.referenciaPago}` : 'sin referencia ingresada';
        setSystemAlert({
          isOpen: true,
          type: 'warning',
          title: 'Capture Repetido de Otro Recibo',
          message: `La imagen "${fileName}" es idéntica al comprobante ya guardado en ${formatDuplicateCaptureWarning(dup)}.\n\nEste pago corresponde a ${targetRecibo.empleadoNombre} (${expectedRef} • Bs. ${expectedBs}). Verifica el archivo antes de adjuntarlo.`,
          showCancel: true,
          confirmText: 'Adjuntar de todos modos',
          cancelText: 'Elegir otro',
          onConfirm: applyDraftCapture
        });
        return;
      }

      applyDraftCapture();
    } catch (err: any) {
      setSystemAlert({
        isOpen: true,
        type: 'warning',
        title: 'No se pudo cargar el capture',
        message: err?.message || 'Verifica que la imagen del comprobante sea válida y no supere el límite permitido.'
      });
    }
  };

  // Adjuntar o reemplazar capture bancario directamente en un recibo ya emitido
  const handleAdjuntarCaptureRecibo = async (recibo: ReciboNomina, file: File, allowDuplicate = false) => {
    setUploadingCaptureId(recibo.id);
    try {
      const prepared = await prepareFileForUpload(file);
      const dataUrl = await readFileAsDataUrl(prepared);
      if (!dataUrl) throw new Error('Archivo vacío o ilegible.');
      const hash = await computeDataUrlSha256(dataUrl);
      const fileName = prepared.name || file.name;

      if (!allowDuplicate) {
        const dup = findDuplicateCaptureRecibo(recibos, recibo, hash, fileName);
        if (dup) {
          const expectedBs = (recibo.netoPagarVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 });
          setUploadingCaptureId(null);
          setSystemAlert({
            isOpen: true,
            type: 'warning',
            title: 'Capture Ya Usado en Otro Recibo',
            message: `Esta imagen ya pertenece a ${formatDuplicateCaptureWarning(dup)}.\n\nEstás intentando adjuntarla al recibo de ${recibo.empleadoNombre} (${recibo.numeroRecibo}${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''} • Bs. ${expectedBs}).`,
            showCancel: true,
            confirmText: 'Usar de todas formas',
            cancelText: 'Elegir otro',
            onConfirm: () => {
              void handleAdjuntarCaptureRecibo(recibo, file, true);
            }
          });
          return;
        }
      }

      const reciboConCapture: ReciboNomina = {
        ...recibo,
        comprobanteBase64: dataUrl,
        comprobanteNombre: fileName,
        comprobanteUrl: undefined,
        comprobanteHash: hash || undefined
      };

      const saved = await supabaseSaveReciboNomina(reciboConCapture);
      const savedUrl = saved?.data?.comprobanteUrl;
      const reciboActualizado: ReciboNomina = {
        ...reciboConCapture,
        ...(saved?.data || {}),
        comprobanteUrl: savedUrl || undefined,
        comprobanteBase64: savedUrl ? undefined : dataUrl,
        comprobanteNombre: fileName,
        comprobanteHash: hash || undefined
      };

      setRecibos(prev =>
        prev.map(item =>
          item.id === recibo.id || item.numeroRecibo === recibo.numeroRecibo
            ? reciboActualizado
            : item
        )
      );
      setEditingRecibo(prev =>
        prev && (prev.id === recibo.id || prev.numeroRecibo === recibo.numeroRecibo)
          ? reciboActualizado
          : prev
      );
      setNotificacionModal(prev =>
        prev && (prev.id === recibo.id || prev.numeroRecibo === recibo.numeroRecibo)
          ? reciboActualizado
          : prev
      );
      setPreviewCaptureModal({
        url: dataUrl,
        title: `Comprobante Bancario • ${reciboActualizado.empleadoNombre} (${reciboActualizado.numeroRecibo})`,
        recibo: reciboActualizado,
        justUploaded: true
      });
      await fetchRecibos();
    } catch (err: any) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error al adjuntar capture',
        message: err?.message || 'No se pudo procesar o guardar el capture bancario.'
      });
    } finally {
      setUploadingCaptureId(null);
    }
  };

  // Copiar datos del empleado para pagar rápido en el banco
  const handleCopiarDatos = (texto: string) => {
    if (navigator?.clipboard?.writeText) {
      navigator.clipboard.writeText(texto);
      setCopiedData(true);
      setTimeout(() => setCopiedData(false), 2000);
    }
  };

  // Recalcular montos en el modal de edición
  const handleConceptoChange = (idx: number, field: 'devengado' | 'deduccion' | 'concepto' | 'dht', value: any) => {
    if (!editingRecibo) return;
    const conceptos = [...editingRecibo.conceptos];
    conceptos[idx] = {
      ...conceptos[idx],
      [field]: field === 'devengado' || field === 'deduccion' ? (Number(value) || 0) : value
    };
    setEditingRecibo(applyConceptosWithTotals(editingRecibo, conceptos));
  };

  // Helper unificado para descontar días no laborados o pagar días extra (con monto y motivo editables)
  const aplicarAjusteDias = (
    tipo: 'inasistencia' | 'extra',
    diasRaw: number,
    montoOverrideUsd?: number,
    motivoOverride?: string
  ) => {
    if (!editingRecibo) return;
    const isFalta = tipo === 'inasistencia';
    const targetId = isFalta ? ID_CONCEPTO_INASISTENCIA : ID_CONCEPTO_DIAS_EXTRA;
    const diasClamped = Math.max(0, Math.min(30, Math.round(Number(diasRaw) || 0)));
    const existingRow = editingRecibo.conceptos.find(c => c.id === targetId);
    const prevDiasMatch = existingRow?.dht?.match(/(\d+)/);
    const prevDias = prevDiasMatch ? parseInt(prevDiasMatch[1], 10) : 0;
    const prevMonto = isFalta ? Number(existingRow?.deduccion || 0) : Number(existingRow?.devengado || 0);

    const motivoText = (motivoOverride !== undefined
      ? motivoOverride
      : isFalta
        ? motivoInasistencia
        : motivoDiasExtra
    ).trim();

    if (motivoOverride !== undefined) {
      if (isFalta) setMotivoInasistencia(motivoOverride);
      else setMotivoDiasExtra(motivoOverride);
    }

    const filtered = editingRecibo.conceptos.filter(c => c.id !== targetId);

    if (diasClamped === 0) {
      if (motivoOverride === undefined) {
        if (isFalta) setMotivoInasistencia('');
        else setMotivoDiasExtra('');
      }
      setEditingRecibo(applyConceptosWithTotals(editingRecibo, filtered, undefined, { syncDhtBase: true }));
      return;
    }

    const sueldoMensual = editingRecibo.sueldoBaseMensual || editingRecibo.sueldoQuincenalBase * 2 || 0;
    let montoFinal = 0;
    if (montoOverrideUsd !== undefined) {
      montoFinal = Math.max(0, Math.round((Number(montoOverrideUsd) || 0) * 100) / 100);
    } else if (prevDias > 0 && prevMonto > 0) {
      montoFinal = Math.max(0, Math.round((prevMonto / prevDias) * diasClamped * 100) / 100);
    } else if (sueldoMensual > 0) {
      montoFinal = Math.max(0, Math.round((sueldoMensual / 30) * diasClamped * 100) / 100);
    }

    const periodoLabel = editingRecibo.modalidadLiquidacion === 'mensual_completo' ? 'mes' : 'quincena';
    const baseDesc = isFalta
      ? (diasClamped === 1
        ? `Descuento de ${periodoLabel} por 1 día laboral no laborado`
        : `Descuento de ${periodoLabel} por ${diasClamped} días laborales no laborados`)
      : (diasClamped === 1
        ? 'Pago por 1 día laboral extra trabajado'
        : `Pago por ${diasClamped} días laborales extra trabajados`);

    filtered.push({
      id: targetId,
      concepto: motivoText ? `${baseDesc} (${motivoText})` : baseDesc,
      dht: `${isFalta ? '-' : '+'}${diasClamped} ${diasClamped === 1 ? 'DIA' : 'DIAS'}`,
      devengado: isFalta ? 0 : montoFinal,
      deduccion: isFalta ? montoFinal : 0
    });

    setEditingRecibo(applyConceptosWithTotals(editingRecibo, filtered, undefined, { syncDhtBase: true }));
  };

  // Convierte una deducción colocada por error en la fila del Sueldo Base en un concepto explícito de 1 falta
  const handleConvertirDeduccionBaseAInasistencia = () => {
    if (!editingRecibo || editingRecibo.conceptos.length === 0) return;
    const montoBase = Number(editingRecibo.conceptos[0]?.deduccion || 0);
    if (montoBase <= 0) return;
    const updatedConceptos = editingRecibo.conceptos
      .filter(c => c.id !== ID_CONCEPTO_INASISTENCIA)
      .map((c, idx) => (idx === 0 ? { ...c, deduccion: 0 } : c));
    const periodoLabel = editingRecibo.modalidadLiquidacion === 'mensual_completo' ? 'mes' : 'quincena';
    const motivoText = motivoInasistencia.trim();
    const baseDesc = `Descuento de ${periodoLabel} por 1 día laboral no laborado`;
    updatedConceptos.push({
      id: ID_CONCEPTO_INASISTENCIA,
      concepto: motivoText ? `${baseDesc} (${motivoText})` : baseDesc,
      dht: '-1 DIA',
      devengado: 0,
      deduccion: Math.round(montoBase * 100) / 100
    });
    setEditingRecibo(applyConceptosWithTotals(editingRecibo, updatedConceptos, undefined, { syncDhtBase: true }));
  };

  // Agregar un nuevo concepto personalizado (Bono o Descuento manual)
  const handleAddConcepto = (tipo: 'bono' | 'descuento' = 'bono') => {
    if (!editingRecibo) return;
    const newConcepto: ConceptoNomina = {
      id: `c_custom_${Date.now()}`,
      concepto: tipo === 'descuento' ? 'Descuento / Préstamo' : 'Bono / Asignación Extra',
      dht: '',
      devengado: 0,
      deduccion: 0
    };
    setEditingRecibo({
      ...editingRecibo,
      conceptos: [...editingRecibo.conceptos, newConcepto]
    });
  };

  // Eliminar concepto
  const handleRemoveConcepto = (idx: number) => {
    if (!editingRecibo) return;
    const removed = editingRecibo.conceptos[idx];
    const conceptos = editingRecibo.conceptos.filter((_, i) => i !== idx);
    if (removed?.id === ID_CONCEPTO_INASISTENCIA) setMotivoInasistencia('');
    if (removed?.id === ID_CONCEPTO_DIAS_EXTRA) setMotivoDiasExtra('');
    const needsSync = removed?.id === ID_CONCEPTO_INASISTENCIA || removed?.id === ID_CONCEPTO_DIAS_EXTRA;
    setEditingRecibo(applyConceptosWithTotals(editingRecibo, conceptos, undefined, { syncDhtBase: needsSync }));
  };

  // Guardar cambios como Borrador
  const handleSaveBorrador = async () => {
    if (!editingRecibo) return;
    setIsSaving(true);
    try {
      await supabaseSaveReciboNomina(editingRecibo);
      await fetchRecibos();
      setEditingRecibo(null);
      setSystemAlert({
        isOpen: true,
        type: 'success',
        title: 'Borrador Guardado',
        message: `Los cambios para ${editingRecibo.empleadoNombre} han sido guardados correctamente.`
      });
    } catch (err: any) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error al Guardar',
        message: err.message || 'No se pudo guardar el borrador.'
      });
    } finally {
      setIsSaving(false);
    }
  };

  // Acción principal: Emitir y Marcar como Pagado
  const handleEmitirYMarcarPagado = async (reciboTarget: ReciboNomina) => {
    // 1. Validar que la referencia bancaria no esté vacía (obligatoria para transferencias y pagos móviles)
    if (reciboTarget.tipoPago !== 'Efectivo' && (!reciboTarget.referenciaPago || !reciboTarget.referenciaPago.trim())) {
      setSystemAlert({
        isOpen: true,
        type: 'warning',
        title: 'Referencia Bancaria Requerida',
        message: `Debes ingresar el número de referencia bancaria emitida por el banco (${reciboTarget.banco || 'Banco'}) para confirmar el pago de ${reciboTarget.empleadoNombre}.`
      });
      return;
    }

    const nowStr = new Date().toLocaleString('es-VE', {
      day: '2-digit', month: '2-digit', year: 'numeric',
      hour: '2-digit', minute: '2-digit', hour12: true
    });

    // 2. Limpiar conceptos con montos vacíos antes de emitir
    const conceptosFinales = (reciboTarget.conceptos || []).filter((c, idx) =>
      idx === 0 ||
      (c.devengado !== undefined && c.devengado > 0) ||
      (c.deduccion !== undefined && c.deduccion > 0)
    );

    const tasaFinal = reciboTarget.tasaCambio || tasaCambio || 877.90;
    const netoVesFinal = (isPagoEspecialRecibo(reciboTarget) && reciboTarget.monedaPrincipal === 'VES' && reciboTarget.netoPagarVes > 0)
      ? Math.round(reciboTarget.netoPagarVes * 100) / 100
      : Math.round((reciboTarget.netoPagarUsd || 0) * tasaFinal * 100) / 100;

    const hoyIso = getVenezuelaTodayIso();
    const fechaSeleccionadaEs = fechaPagoModal ? isoToFechaEs(fechaPagoModal) : '';
    const conservoMismaFechaPagada =
      reciboTarget.estado === 'pagado' &&
      Boolean(reciboTarget.fechaPago) &&
      (!fechaPagoModal || fechaPagoModal === fechaPagoModalInitial);
    const fechaPagoFinal = conservoMismaFechaPagada
      ? (reciboTarget.fechaPago as string)
      : fechaPagoModal && fechaPagoModal !== hoyIso
        ? fechaSeleccionadaEs
        : nowStr;

    const reciboPagado: ReciboNomina = {
      ...reciboTarget,
      conceptos: conceptosFinales,
      tasaCambio: tasaFinal,
      netoPagarVes: netoVesFinal,
      estado: 'pagado',
      fechaPago: fechaPagoFinal,
      emitidoPor: currentLoggedUser,
      notificacionEnviada: true
    };

    await persistReciboPagado(reciboPagado, autoOpenWhatsApp, autoSendEmail);
  };

  async function persistReciboPagado(reciboPagado: ReciboNomina, shouldAutoWhatsApp = false, shouldAutoEmail = true): Promise<boolean> {
    // Actualización optimista inmediata en estado para que pase a PAGADO al instante sin colisionar pagos especiales con quincenas
    setRecibos(prev => {
      const filtered = prev.filter(r => {
        if (isPagoEspecialRecibo(reciboPagado) || isPagoEspecialRecibo(r)) {
          return r.id !== reciboPagado.id;
        }
        return !(
          r.quincena === reciboPagado.quincena &&
          r.mes === reciboPagado.mes &&
          r.anio === reciboPagado.anio &&
          (r.id === reciboPagado.id ||
            r.empleadoNombre.toLowerCase().trim() === reciboPagado.empleadoNombre.toLowerCase().trim() ||
            (r.cedula && reciboPagado.cedula && r.cedula.replace(/\D/g, '') !== '' && r.cedula.replace(/\D/g, '') === reciboPagado.cedula.replace(/\D/g, '')))
        );
      });
      return [reciboPagado, ...filtered];
    });

    setIsSaving(true);
    try {
      // 1. Guardar en Supabase / Base de datos y disparar notificación al empleado
      await supabaseSaveReciboNomina(reciboPagado);

      // 2. Generar y descargar el PDF oficial inmediatamente
      await exportarReciboNominaPDF(reciboPagado);

      // 3. Envío automático de PDF por correo desde asistente@romanydelgado.com
      let nextEmailNotice: {
        status: 'sent' | 'failed' | 'missing_email' | 'disabled';
        email?: string;
        from?: string;
        hasCapture?: boolean;
        errorMessage?: string;
      } = { status: 'disabled' };

      if (shouldAutoEmail) {
        const targetEmail = await resolveEmployeeEmailAddress({
          explicitEmail: reciboPagado.empleadoEmail,
          nombre: reciboPagado.empleadoNombre,
          cedula: reciboPagado.cedula,
          plantillaPersonal
        });
        if (!targetEmail) {
          nextEmailNotice = { status: 'missing_email' };
        } else {
          const emailRes = await enviarReciboPorCorreo(reciboPagado, targetEmail);
          if (emailRes.ok) {
            nextEmailNotice = {
              status: 'sent',
              email: emailRes.to || targetEmail,
              from: emailRes.from || 'asistente@romanydelgado.com',
              hasCapture: emailRes.captureIncluded
            };
          } else {
            nextEmailNotice = {
              status: 'failed',
              email: targetEmail,
              errorMessage: emailRes.errorMessage || 'No se pudo autenticar o enviar por correo.'
            };
          }
        }
      }

      // 4. Abrir WhatsApp automáticamente si la casilla está activada
      if (shouldAutoWhatsApp) {
        setTimeout(() => {
          handleEnviarWhatsApp(reciboPagado);
        }, 400);
      }

      // 5. Refrescar datos desde la nube
      await fetchRecibos();
      if (editingRecibo) {
        setEditingRecibo(null);
      }

      // 6. Abrir modal interactivo mostrando estado de correo automático y opciones rápidas
      setAutoEmailNotice(nextEmailNotice);
      setNotificacionModal(reciboPagado);
      return true;
    } catch (err: any) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error en Emisión',
        message: err.message || 'Ocurrió un error al procesar el pago.'
      });
      return false;
    } finally {
      setIsSaving(false);
    }
  }

  const handleEmitirPagoEspecial = async (
    reciboEspecial: ReciboNomina,
    shouldAutoWhatsApp = false,
    shouldAutoEmail = false
  ): Promise<boolean> => {
    const reciboFinal: ReciboNomina = {
      ...reciboEspecial,
      modalidadLiquidacion: 'pago_especial',
      estado: 'pagado',
      emitidoPor: currentLoggedUser,
      notificacionEnviada: true
    };
    return persistReciboPagado(reciboFinal, shouldAutoWhatsApp, shouldAutoEmail);
  };

  // Descargar PDF de recibo ya emitido
  const handleDescargarPdf = async (recibo: ReciboNomina) => {
    try {
      await exportarReciboNominaPDF(recibo);
    } catch (e) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error de Descarga',
        message: 'No se pudo compilar el PDF del recibo.'
      });
    }
  };

  // Generar texto formal y detallado para WhatsApp o Correo Electrónico
  const generarTextoNotificacion = (recibo: ReciboNomina) => {
    const netoBs = (recibo.netoPagarVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 });
    const netoUsd = (recibo.netoPagarUsd || 0).toFixed(2);
    const tasa = (recibo.tasaCambio || tasaCambio || 877.90).toFixed(2);
    const esEspecial = isPagoEspecialRecibo(recibo);
    const periodo = esEspecial ? getReciboPeriodoTexto(recibo) : `del ${recibo.periodoInicio} al ${recibo.periodoFin}`;
    const modalidad = esEspecial
      ? getReciboNominaTitulo(recibo)
      : (recibo.modalidadLiquidacion === 'mensual_completo' ? 'Sueldo Mensual Completo' : `Quincena (${recibo.quincena === 1 ? '1ra' : '2da'})`);
    const refTxt = recibo.referenciaPago ? `\n* Referencia Bancaria: ${recibo.referenciaPago}` : '';
    const numCta = recibo.numeroCuenta ? recibo.numeroCuenta.replace(/\D/g, '') : '';
    const cuentaTxt = numCta.length >= 4
      ? `\n* Cuenta Destino: ${recibo.banco} (terminada en ••${numCta.slice(-4)})`
      : (recibo.banco ? `\n* Banco Receptor: ${recibo.banco}` : '');
    const fechaTxt = recibo.fechaPago ? `\n* Fecha y Hora: ${recibo.fechaPago}` : '';

    return `ROMÁN & DELGADO — ASESORES JURÍDICOS
${esEspecial ? `Comprobante de ${modalidad}` : 'Comprobante de Liquidación de Nómina'}

Estimado(a) ${recibo.empleadoNombre}:
Le informamos que se ha procesado exitosamente el pago correspondiente a:

* ${esEspecial ? 'Período / Ref.' : 'Período'}: ${periodo}
* ${esEspecial ? 'Concepto' : 'Modalidad'}: ${modalidad}
* Monto Liquidado: Bs. ${netoBs} (Ref. $ ${netoUsd})
* Tasa Oficial BCV: Bs. ${tasa}
* Método de Pago: ${recibo.tipoPago}${cuentaTxt}${refTxt}${fechaTxt}

El recibo oficial en PDF ha sido generado formalmente con membrete del despacho. Agradecemos acusar recibo al constatar los fondos en su cuenta.

* ${NOTA_POLITICA_NOMINA_EXTRAS}
* ${NOTA_CANAL_DUDAS_NOMINA}

Atentamente,
Jefatura — Román & Delgado`;
  };

  // Enviar notificación formal por WhatsApp a 1 clic (con adjunto en móviles y descarga automática en PC)
  const handleEnviarWhatsApp = async (recibo: ReciboNomina) => {
    const empItem = plantillaPersonal.find(p =>
      p.nombre.toLowerCase().trim() === recibo.empleadoNombre.toLowerCase().trim() ||
      (p.cedula && recibo.cedula && p.cedula.trim() === recibo.cedula.trim())
    );
    let tel = recibo.empleadoTelefono || empItem?.telefono || '';
    if (!tel) {
      const inputTel = window.prompt(`Ingresa el número de WhatsApp para ${recibo.empleadoNombre} (ej: 04141234567):`);
      if (!inputTel) return;
      tel = inputTel;
    }

    const clean = tel.replace(/\D/g, '');
    let finalPhone = clean;
    if (finalPhone.startsWith('0')) {
      finalPhone = '58' + finalPhone.slice(1);
    } else if (!finalPhone.startsWith('58')) {
      finalPhone = '58' + finalPhone;
    }

    const textMsg = generarTextoNotificacion(recibo);

    // 1. En teléfonos móviles (iPhone / Android): Intentar compartir nativamente con el PDF adjunto
    try {
      if (navigator.share && navigator.canShare) {
        const { blob, fileName } = await generarReciboNominaBlob(recibo);
        const pdfFile = new File([blob], fileName, { type: 'application/pdf' });
        if (navigator.canShare({ files: [pdfFile] })) {
          await navigator.share({
            title: `${isPagoEspecialRecibo(recibo) ? getReciboNominaTitulo(recibo) : 'Recibo de Nómina'} - ${recibo.empleadoNombre}`,
            text: textMsg,
            files: [pdfFile]
          });
          return;
        }
      }
    } catch (shareErr: any) {
      if (shareErr?.name === 'AbortError') return; // Cancelado por el usuario
    }

    // 2. En PC / Navegadores de escritorio:
    // WhatsApp Web no permite inyectar archivos automáticamente vía enlace web por políticas de seguridad de Meta.
    // Por ende, aseguramos que el PDF esté descargado en el equipo del usuario para que lo adjunte al chat fácilmente.
    try {
      await exportarReciboNominaPDF(recibo);
    } catch (e) { }

    const text = encodeURIComponent(textMsg);
    window.open(`https://wa.me/${finalPhone}?text=${text}`, '_blank');
  };

  // Enviar comprobante oficial PDF directamente al correo del empleado desde asistente@romanydelgado.com
  const handleEnviarEmail = async (recibo: ReciboNomina) => {
    let email = await resolveEmployeeEmailAddress({
      explicitEmail: recibo.empleadoEmail,
      nombre: recibo.empleadoNombre,
      cedula: recibo.cedula,
      plantillaPersonal
    });
    if (!email) {
      const inputEmail = window.prompt(`Ingresa el correo electrónico de ${recibo.empleadoNombre} para enviarle el recibo PDF:`);
      if (!inputEmail || !inputEmail.trim()) return;
      email = inputEmail.trim();
    }

    setSendingEmailId(recibo.id);
    try {
      const result = await enviarReciboPorCorreo(recibo, email);
      if (result.ok) {
        if (notificacionModal?.id === recibo.id) {
          setAutoEmailNotice({
            status: 'sent',
            email: result.to || email,
            from: result.from || 'asistente@romanydelgado.com',
            hasCapture: result.captureIncluded
          });
        }
        setSystemAlert({
          isOpen: true,
          type: 'success',
          title: 'Recibo PDF Enviado por Correo',
          message: `Se envió el comprobante ${recibo.numeroRecibo} en PDF${result.captureIncluded ? ' junto con el capture bancario adjunto' : ''} a ${result.to}${result.from ? ` desde ${result.from}` : ''}.`
        });
      } else {
        if (notificacionModal?.id === recibo.id) {
          setAutoEmailNotice({
            status: 'failed',
            email,
            errorMessage: result.errorMessage || 'Ocurrió un error al intentar enviar el correo.'
          });
        }
        setSystemAlert({
          isOpen: true,
          type: result.errorCode === 'EMAIL_NOT_CONFIGURED' ? 'warning' : 'error',
          title: result.errorCode === 'EMAIL_NOT_CONFIGURED' ? 'Falta Configurar Credencial de Correo' : 'No se pudo enviar el correo',
          message: result.errorMessage || 'Ocurrió un error al intentar enviar el correo.'
        });
      }
    } finally {
      setSendingEmailId(null);
    }
  };

  // Eliminar recibo / factura (solo anula el recibo, el empleado permanece en nómina)
  const handleEliminarRecibo = (reciboTarget: ReciboNomina) => {
    const esEspecial = isPagoEspecialRecibo(reciboTarget);
    setSystemAlert({
      isOpen: true,
      type: 'warning',
      title: esEspecial ? '¿Anular Pago Especial / Bono?' : '¿Anular Recibo de Pago?',
      message: esEspecial
        ? `¿Estás seguro de anular el recibo ${reciboTarget.numeroRecibo} (${getReciboNominaTitulo(reciboTarget)}) de ${reciboTarget.empleadoNombre}? El recibo se eliminará del historial sin afectar las quincenas regulares.`
        : `¿Estás seguro de anular el recibo emitido de ${reciboTarget.empleadoNombre}? El recibo volverá a estado pendiente en la nómina, pero ${reciboTarget.empleadoNombre} permanecerá intacto(a) en la lista de trabajadores de la empresa.`,
      showCancel: true,
      confirmText: 'Sí, Anular Recibo',
      onConfirm: async () => {
        try {
          // Optimista: retirar el recibo para que vuelva a borrador/pendiente
          setRecibos(prev => prev.filter(r => r.id !== reciboTarget.id && r.numeroRecibo !== reciboTarget.numeroRecibo));
          await supabaseEliminarReciboNomina(reciboTarget);
          await fetchRecibos();
        } catch (e) { }
      }
    });
  };

  // Abrir modal para agregar trabajador
  const handleAbrirAgregarTrabajador = (defaultEstado: 'activo' | 'retirado' = 'activo') => {
    setEditingWorker(null);
    setWorkerForm({
      nombre: '',
      cedula: 'V-',
      cargo: '',
      sueldoMensual: defaultEstado === 'retirado' ? 0 : 200,
      banco: 'Banesco',
      tipoPago: 'Pago Móvil',
      numeroCuenta: '',
      tipoCuenta: 'Corriente',
      frecuenciaPago: 'quincenal',
      telefono: '',
      email: '',
      estadoLaboral: defaultEstado,
      fechaEgreso: defaultEstado === 'retirado' ? todayIso : '',
      motivoEgreso: defaultEstado === 'retirado' ? 'Renuncia voluntaria' : ''
    });
    setWorkerModalOpen(true);
  };

  // Abrir modal para editar trabajador existente
  const handleAbrirEditarTrabajador = (emp: PlantillaEmpleadoNomina) => {
    setEditingWorker(emp);
    setWorkerForm({
      nombre: emp.nombre,
      cedula: emp.cedula,
      cargo: emp.cargo,
      sueldoMensual: emp.sueldoMensual,
      banco: emp.banco || 'Banesco',
      tipoPago: emp.tipoPago || 'Pago Móvil',
      numeroCuenta: emp.numeroCuenta || '',
      tipoCuenta: emp.tipoCuenta || 'Corriente',
      frecuenciaPago: emp.frecuenciaPago || 'quincenal',
      telefono: emp.telefono || '',
      email: emp.email || '',
      estadoLaboral: emp.estadoLaboral || 'activo',
      fechaEgreso: emp.fechaEgreso || '',
      motivoEgreso: emp.motivoEgreso || ''
    });
    setWorkerModalOpen(true);
  };

  // Guardar nuevo o editar trabajador (soporta activos en nómina y excolaboradores retirados)
  const handleGuardarTrabajador = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanNombre = workerForm.nombre.trim();
    const cleanCedula = workerForm.cedula.trim();

    if (!cleanNombre || !cleanCedula) {
      setSystemAlert({
        isOpen: true,
        type: 'warning',
        title: 'Datos Incompletos',
        message: 'Por favor ingresa el nombre y la cédula del trabajador.'
      });
      return;
    }

    const dedupeByName = (arr: PlantillaEmpleadoNomina[]) => {
      const seen = new Set<string>();
      const res: PlantillaEmpleadoNomina[] = [];
      for (const w of arr) {
        const k = w.nombre.toLowerCase().trim();
        if (k && !seen.has(k)) {
          seen.add(k);
          res.push(w);
        }
      }
      return res;
    };

    const targetRetirado = workerForm.estadoLaboral === 'retirado';
    const baseData: PlantillaEmpleadoNomina = editingWorker
      ? {
          ...editingWorker,
          nombre: cleanNombre,
          cedula: cleanCedula,
          cargo: workerForm.cargo.trim() || 'Personal',
          sueldoMensual: Number(workerForm.sueldoMensual) || 0,
          banco: workerForm.banco,
          tipoPago: workerForm.tipoPago,
          numeroCuenta: workerForm.numeroCuenta.trim(),
          tipoCuenta: workerForm.tipoCuenta,
          frecuenciaPago: workerForm.frecuenciaPago || 'quincenal',
          telefono: workerForm.telefono.trim(),
          email: workerForm.email.trim(),
          estadoLaboral: targetRetirado ? 'retirado' : 'activo',
          fechaEgreso: targetRetirado ? (workerForm.fechaEgreso || todayIso) : undefined,
          motivoEgreso: targetRetirado ? (workerForm.motivoEgreso.trim() || 'Retiro / Renuncia') : undefined
        }
      : {
          id: `${targetRetirado ? 'ex' : 'emp'}_${Date.now()}`,
          nombre: cleanNombre,
          cedula: cleanCedula,
          cargo: workerForm.cargo.trim() || 'Personal',
          sueldoMensual: Number(workerForm.sueldoMensual) || 0,
          banco: workerForm.banco,
          tipoPago: workerForm.tipoPago,
          numeroCuenta: workerForm.numeroCuenta.trim(),
          tipoCuenta: workerForm.tipoCuenta,
          frecuenciaPago: workerForm.frecuenciaPago || 'quincenal',
          telefono: workerForm.telefono.trim(),
          email: workerForm.email.trim(),
          estadoLaboral: targetRetirado ? 'retirado' : 'activo',
          fechaEgreso: targetRetirado ? (workerForm.fechaEgreso || todayIso) : undefined,
          motivoEgreso: targetRetirado ? (workerForm.motivoEgreso.trim() || 'Retiro / Renuncia') : undefined
        };

    if (!editingWorker) {
      const existsInPool = [...plantillaPersonal, ...excolaboradoresList].find(
        w => isSameNominaPerson(w.nombre, cleanNombre)
      );
      if (existsInPool) {
        setSystemAlert({
          isOpen: true,
          type: 'warning',
          title: 'Expediente ya Existente',
          message: `Ya existe un registro para "${cleanNombre}". Abre su tarjeta en Expedientes o usa Editar para actualizar sus datos.`
        });
        return;
      }
    }

    const filterOutTarget = (arr: PlantillaEmpleadoNomina[]) =>
      arr.filter(w =>
        w.id !== (editingWorker?.id || baseData.id) &&
        !isSameNominaPerson(w.nombre, cleanNombre, w.email, baseData.email)
      );

    if (targetRetirado) {
      const nextActivos = dedupeByName(filterOutTarget(plantillaPersonal));
      const nextRetirados = dedupeByName([baseData, ...filterOutTarget(excolaboradoresList)]);
      setPlantillaPersonal(nextActivos);
      setExcolaboradoresList(nextRetirados);
      await Promise.all([
        supabaseSavePlantillaNomina(nextActivos),
        supabaseSaveExcolaboradoresNomina(nextRetirados)
      ]);
    } else {
      const nextActivos = dedupeByName(
        editingWorker && plantillaPersonal.some(w => w.id === editingWorker.id)
          ? plantillaPersonal.map(w => (w.id === editingWorker.id ? baseData : w))
          : [...filterOutTarget(plantillaPersonal), baseData]
      );
      const nextRetirados = dedupeByName(filterOutTarget(excolaboradoresList));
      setPlantillaPersonal(nextActivos);
      setExcolaboradoresList(nextRetirados);
      await Promise.all([
        supabaseSavePlantillaNomina(nextActivos),
        supabaseSaveExcolaboradoresNomina(nextRetirados)
      ]);
    }

    setWorkerModalOpen(false);
    setSystemAlert({
      isOpen: true,
      type: 'success',
      title: editingWorker ? 'Ficha Actualizada' : targetRetirado ? 'Excolaborador Archivado' : 'Trabajador Agregado',
      message: targetRetirado
        ? `${cleanNombre} quedó guardado en Expedientes -> Retirados con su historial intacto y fuera de la quincena activa.`
        : `${cleanNombre} ha sido ${editingWorker ? 'actualizado' : 'incorporado'} exitosamente en la nómina activa.`
    });
  };

  // Pasar trabajador de nómina activa a Expedientes -> Retirados (preservando carta de renuncia, docs y pagos)
  const handleQuitarTrabajador = (emp: PlantillaEmpleadoNomina) => {
    setSystemAlert({
      isOpen: true,
      type: 'warning',
      title: `¿Pasar a ${emp.nombre} a Retirados?`,
      message: `"${emp.nombre}" dejará de salir en la Quincena en Curso, pero todo su expediente quedará guardado en Expedientes -> Retirados:

• Carta de renuncia, contratos, documentos y pagos firmados permanecerán intactos.
• Todos sus recibos históricos seguirán disponibles en el Historial y dentro de su expediente.`,
      showCancel: true,
      confirmText: 'Sí, Pasar a Retirados',
      cancelText: 'No, Mantener Activo',
      onConfirm: async () => {
        const updated = plantillaPersonal.filter(
          w => w.id !== emp.id && !isSameNominaPerson(w.nombre, emp.nombre, w.email, emp.email)
        );
        const retiredEntry: PlantillaEmpleadoNomina = {
          ...emp,
          estadoLaboral: 'retirado',
          fechaEgreso: emp.fechaEgreso || todayIso,
          motivoEgreso: emp.motivoEgreso || 'Renuncia / Retiro del despacho',
          novedades: [
            {
              id: `nov_egreso_${Date.now()}`,
              fecha: new Date().toLocaleDateString('es-VE'),
              tipo: 'egreso',
              titulo: 'Egreso / Retiro de Nómina Activa',
              descripcion: `Desincorporado de la quincena activa por ${currentLoggedUser}. Expediente archivado en Retirados.`,
              registradoPor: currentLoggedUser
            },
            ...(emp.novedades || [])
          ]
        };
        const nextRetirados = [
          retiredEntry,
          ...excolaboradoresList.filter(
            e => e.id !== emp.id && !isSameNominaPerson(e.nombre, emp.nombre, e.email, emp.email)
          )
        ];

        setPlantillaPersonal(updated);
        setExcolaboradoresList(nextRetirados);
        await Promise.all([
          supabaseSavePlantillaNomina(updated),
          supabaseSaveExcolaboradoresNomina(nextRetirados)
        ]);
        setSystemAlert({
          isOpen: true,
          type: 'info',
          title: 'Expediente Movido a Retirados',
          message: `${emp.nombre} ya no aparecerá en la quincena activa. Puedes consultar y subir su carta de renuncia o pagos firmados en Expedientes -> Retirados.`
        });
      }
    });
  };

  // Extraer fecha normalizada YYYY-MM-DD para comparación estricta
  const getReciboComparableDate = (r: ReciboNomina): string => {
    if (r.fechaPago) {
      const slashMatch = r.fechaPago.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
      if (slashMatch) {
        const day = slashMatch[1].padStart(2, '0');
        const month = slashMatch[2].padStart(2, '0');
        const year = slashMatch[3];
        return `${year}-${month}-${day}`;
      }
      const dashMatch = r.fechaPago.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (dashMatch) {
        return `${dashMatch[1]}-${dashMatch[2]}-${dashMatch[3]}`;
      }
    }
    if (r.createdAt) {
      const dashMatch = r.createdAt.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (dashMatch) {
        return `${dashMatch[1]}-${dashMatch[2]}-${dashMatch[3]}`;
      }
    }
    if (r.periodoFin) {
      const dashMatch = r.periodoFin.match(/(\d{4})-(\d{2})-(\d{2})/);
      if (dashMatch) {
        return `${dashMatch[1]}-${dashMatch[2]}-${dashMatch[3]}`;
      }
    }
    if (r.anio && r.mes) {
      return `${r.anio}-${String(r.mes).padStart(2, '0')}-15`;
    }
    return '';
  };

  // Historial global de recibos emitidos (todas las quincenas + pagos especiales)
  const recibosHistorial = useMemo(() => {
    return recibos.filter(r => r.estado === 'pagado');
  }, [recibos]);

  const recibosEspecialesCount = useMemo(() => {
    return recibosHistorial.filter(r => isPagoEspecialRecibo(r)).length;
  }, [recibosHistorial]);

  // Historial filtrado por trabajador, búsqueda y fecha
  const filteredHistorial = useMemo(() => {
    return recibosHistorial.filter(r => {
      // 1. Filtro por colaborador
      if (historialWorkerFilter !== 'todos') {
        const cleanFilter = historialWorkerFilter.toLowerCase().trim();
        const matchName = r.empleadoNombre.toLowerCase().trim() === cleanFilter;
        const matchCedula = r.cedula && cleanFilter.includes(r.cedula.toLowerCase().trim());
        if (!matchName && !matchCedula) return false;
      }

      // 2. Buscador por texto
      if (historialSearch.trim()) {
        const q = historialSearch.toLowerCase().trim();
        const matchName = r.empleadoNombre.toLowerCase().includes(q);
        const matchRecibo = r.numeroRecibo.toLowerCase().includes(q);
        const matchRef = r.referenciaPago ? r.referenciaPago.toLowerCase().includes(q) : false;
        const matchCedula = r.cedula ? r.cedula.toLowerCase().includes(q) : false;
        const matchCategoria = r.categoriaEspecial ? r.categoriaEspecial.toLowerCase().includes(q) : false;
        const matchPeriodo = r.periodoReferenciaTexto ? r.periodoReferenciaTexto.toLowerCase().includes(q) : false;
        if (!matchName && !matchRecibo && !matchRef && !matchCedula && !matchCategoria && !matchPeriodo) return false;
      }

      // 3. Filtro por fecha (Desde - Hasta)
      if (historialFechaDesde || historialFechaHasta) {
        const itemDate = getReciboComparableDate(r);
        if (itemDate) {
          if (historialFechaDesde && itemDate < historialFechaDesde) return false;
          if (historialFechaHasta && itemDate > historialFechaHasta) return false;
        }
      }

      return true;
    });
  }, [recibosHistorial, historialWorkerFilter, historialSearch, historialFechaDesde, historialFechaHasta]);

  // Manejador de presets rápidos de fechas
  const handleFechaPresetChange = (preset: string) => {
    setHistorialFechaPreset(preset);
    setHistorialCurrentPage(1);

    const today = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    const toYmd = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;

    if (preset === 'todos') {
      setHistorialFechaDesde('');
      setHistorialFechaHasta('');
    } else if (preset === 'hoy') {
      const dStr = toYmd(today);
      setHistorialFechaDesde(dStr);
      setHistorialFechaHasta(dStr);
    } else if (preset === 'esta_quincena') {
      const year = today.getFullYear();
      const month = today.getMonth() + 1;
      const day = today.getDate();
      if (day <= 15) {
        setHistorialFechaDesde(`${year}-${pad(month)}-01`);
        setHistorialFechaHasta(`${year}-${pad(month)}-15`);
      } else {
        const lastDay = new Date(year, month, 0).getDate();
        setHistorialFechaDesde(`${year}-${pad(month)}-16`);
        setHistorialFechaHasta(`${year}-${pad(month)}-${pad(lastDay)}`);
      }
    } else if (preset === 'este_mes') {
      const year = today.getFullYear();
      const month = today.getMonth() + 1;
      const lastDay = new Date(year, month, 0).getDate();
      setHistorialFechaDesde(`${year}-${pad(month)}-01`);
      setHistorialFechaHasta(`${year}-${pad(month)}-${pad(lastDay)}`);
    } else if (preset === 'mes_anterior') {
      const prevMonth = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      const year = prevMonth.getFullYear();
      const month = prevMonth.getMonth() + 1;
      const lastDay = new Date(year, month, 0).getDate();
      setHistorialFechaDesde(`${year}-${pad(month)}-01`);
      setHistorialFechaHasta(`${year}-${pad(month)}-${pad(lastDay)}`);
    } else if (preset === 'ultimos_30') {
      const past30 = new Date(today);
      past30.setDate(today.getDate() - 30);
      setHistorialFechaDesde(toYmd(past30));
      setHistorialFechaHasta(toYmd(today));
    } else if (preset === 'este_anio') {
      const year = today.getFullYear();
      setHistorialFechaDesde(`${year}-01-01`);
      setHistorialFechaHasta(`${year}-12-31`);
    }
  };

  // Paginación del Historial
  const totalHistorialPages = Math.max(1, Math.ceil(filteredHistorial.length / historialPageSize));

  const paginatedHistorial = useMemo(() => {
    const startIndex = (historialCurrentPage - 1) * historialPageSize;
    return filteredHistorial.slice(startIndex, startIndex + historialPageSize);
  }, [filteredHistorial, historialCurrentPage, historialPageSize]);

  // Lista de páginas visibles para paginación
  const visiblePages = useMemo(() => {
    const pages: (number | string)[] = [];
    if (totalHistorialPages <= 7) {
      for (let i = 1; i <= totalHistorialPages; i++) pages.push(i);
    } else {
      pages.push(1);
      if (historialCurrentPage > 3) pages.push('...');
      const start = Math.max(2, historialCurrentPage - 1);
      const end = Math.min(totalHistorialPages - 1, historialCurrentPage + 1);
      for (let i = start; i <= end; i++) pages.push(i);
      if (historialCurrentPage < totalHistorialPages - 2) pages.push('...');
      pages.push(totalHistorialPages);
    }
    return pages;
  }, [totalHistorialPages, historialCurrentPage]);

  const statsHistorial = useMemo(() => {
    let usd = 0;
    let ves = 0;
    filteredHistorial.forEach(r => {
      usd += (r.netoPagarUsd || 0);
      ves += (r.netoPagarVes || 0);
    });
    return {
      count: filteredHistorial.length,
      totalUsd: usd,
      totalVes: ves
    };
  }, [filteredHistorial]);

  return (
    <div className="space-y-4 sm:space-y-5 animate-in fade-in duration-200">
      {/* 1. Header Compacto */}
      <div className="bg-white border border-blue-200 rounded-3xl p-4 sm:p-5 text-slate-900 shadow-sm relative overflow-hidden">
        <div className="relative z-10 flex flex-col lg:grid lg:grid-cols-[1fr_auto] lg:items-center gap-3 sm:gap-4">
          {/* Título principal */}
          <div className="min-w-0 order-1">
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 flex items-center gap-3">
              <span className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-900/20">
                <Wallet className="w-5 h-5" />
              </span>
              <span>Nómina de Personal</span>
            </h2>
            <p className="text-slate-500 text-xs sm:text-sm mt-1 max-w-2xl font-normal">
              Liquidación de quincenas, pagos especiales, historial y fichas del equipo.
            </p>
          </div>

          {/* Selector de Período a Liquidar: solo en Quincena en Curso */}
          {activeTab === 'quincena_actual' && (
            <div className="order-2 lg:order-3 lg:col-span-2 bg-blue-50/75 rounded-2xl border border-blue-200/90 p-3 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-2.5">
              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2 sm:gap-2.5 w-full lg:w-auto">
                <span className="text-[11px] font-black uppercase tracking-wider text-[#1e3a8a] sm:mr-1">
                  Período a liquidar:
                </span>
                {/* Quincena */}
                <div className="grid grid-cols-2 sm:inline-flex bg-white/90 p-1 rounded-2xl border border-blue-200/80 w-full sm:w-auto">
                  <button
                    type="button"
                    onClick={() => setSelectedQuincena(1)}
                    className={`px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer text-center ${selectedQuincena === 1 ? 'bg-[#1e3a8a] text-white shadow-2xs font-extrabold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    1ra Qna (1-15)
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedQuincena(2)}
                    className={`px-2.5 sm:px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer text-center ${selectedQuincena === 2 ? 'bg-[#1e3a8a] text-white shadow-2xs font-extrabold' : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    2da Qna (16-Fin)
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:flex items-center gap-2">
                  {/* Mes */}
                  <select
                    value={selectedMes}
                    onChange={(e) => setSelectedMes(Number(e.target.value))}
                    className="w-full sm:w-auto bg-white border border-blue-200 text-slate-800 rounded-xl px-3 py-1.5 text-xs font-bold outline-none focus:border-blue-500 cursor-pointer shadow-2xs"
                  >
                    {['Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio', 'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'].map((m, idx) => (
                      <option key={m} value={idx + 1}>{m}</option>
                    ))}
                  </select>

                  {/* Año */}
                  <select
                    value={selectedAnio}
                    onChange={(e) => setSelectedAnio(Number(e.target.value))}
                    className="w-full sm:w-auto bg-white border border-blue-200 text-slate-800 rounded-xl px-3 py-1.5 text-xs font-bold outline-none focus:border-blue-500 cursor-pointer shadow-2xs"
                  >
                    {[2025, 2026, 2027].map(y => (
                      <option key={y} value={y}>{y}</option>
                    ))}
                  </select>
                </div>
              </div>

              <span className="text-xs text-slate-600 font-medium lg:text-right">
                Del <strong className="text-slate-900 font-bold">{periodoInicio}</strong> al <strong className="text-slate-900 font-bold">{periodoFin}</strong>
              </span>
            </div>
          )}

          {/* Tasa BCV (solo cuando se liquida quincena en curso) */}
          {activeTab === 'quincena_actual' && (
            <div className="order-3 lg:order-2 bg-slate-50/90 border border-slate-200/90 rounded-2xl p-3 flex flex-col gap-1.5 w-full lg:w-auto shrink-0 shadow-2xs">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${fechaTasaBcv === todayIso ? 'bg-emerald-500 animate-pulse' : 'bg-blue-500'}`} />
                  <span className="text-[10px] font-black uppercase tracking-wider text-slate-600">
                    Tasa BCV
                  </span>
                  <span className={`text-[9px] px-2 py-0.5 rounded-full font-bold ${fechaTasaBcv === todayIso ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-100 text-blue-800'}`}>
                    {fechaTasaBcv === todayIso ? 'Hoy' : isoToFechaEs(fechaTasaBcv)}
                  </span>
                </div>
                <input
                  type="date"
                  value={fechaTasaBcv}
                  max={todayIso}
                  onChange={(e) => {
                    const next = e.target.value;
                    if (next) void cargarTasaBcvHeader(next, false);
                  }}
                  title="Fecha de pago para consultar tasa BCV"
                  className="bg-white border border-slate-300 rounded-lg px-2 py-0.5 text-[11px] font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-slate-800 font-extrabold text-sm">Bs.</span>
                <input
                  type="number"
                  step="0.0001"
                  value={tasaCambio}
                  onChange={(e) => setTasaCambio(Math.max(1, Number(e.target.value) || 1))}
                  className="w-28 bg-white border border-slate-300 rounded-xl px-2.5 py-1 text-sm font-black text-slate-900 outline-none focus:border-blue-500 shadow-2xs"
                  title="Tasa oficial del BCV"
                />
                <button
                  type="button"
                  onClick={() => void cargarTasaBcvHeader(fechaTasaBcv || todayIso, true)}
                  disabled={isFetchingHeaderBcv}
                  title="Actualizar tasa BCV"
                  className="p-1.5 text-slate-500 hover:text-blue-600 hover:bg-slate-200/70 rounded-xl transition-all cursor-pointer disabled:opacity-50"
                >
                  <RefreshCw className={`w-4 h-4 ${isFetchingHeaderBcv ? 'animate-spin text-blue-600' : ''}`} />
                </button>
              </div>
              {bcvHeaderNote && (
                <p className="text-[10px] font-semibold text-slate-500 leading-tight">
                  {bcvHeaderNote}
                </p>
              )}
            </div>
          )}

          {/* Navegación principal del módulo */}
          <div className="order-4 lg:col-span-2 pt-2.5 border-t border-slate-100">
            <div className="grid grid-cols-2 sm:inline-flex flex-wrap items-stretch sm:items-center gap-1.5 bg-slate-100/90 p-1.5 rounded-2xl border border-slate-200/80 w-full sm:w-auto">
              <button
                onClick={() => setActiveTab('quincena_actual')}
                className={`min-h-[38px] px-2.5 sm:px-4 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer text-center whitespace-nowrap ${activeTab === 'quincena_actual' ? 'bg-white text-blue-700 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                Quincena en Curso
              </button>
              <button
                onClick={() => setActiveTab('pagos_especiales')}
                className={`min-h-[38px] px-2.5 sm:px-4 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center cursor-pointer text-center whitespace-nowrap ${activeTab === 'pagos_especiales' ? 'bg-white text-amber-800 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <span>Pagos Especiales ({recibosEspecialesCount})</span>
              </button>
              <button
                onClick={() => setActiveTab('historial')}
                className={`min-h-[38px] px-2.5 sm:px-4 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all cursor-pointer text-center whitespace-nowrap ${activeTab === 'historial' ? 'bg-white text-blue-700 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                Historial ({recibosHistorial.length})
              </button>
              <button
                onClick={() => setActiveTab('expedientes_personal')}
                className={`min-h-[38px] px-2.5 sm:px-4 py-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition-all flex items-center justify-center cursor-pointer text-center whitespace-nowrap ${activeTab === 'expedientes_personal' ? 'bg-white text-indigo-700 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'
                  }`}
              >
                <span>Expedientes ({plantillaPersonal.length})</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {activeTab === 'quincena_actual' && (
        <>
          {/* 2. KPIs Compactos de la Quincena */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4">
            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs">
              <div className="flex justify-between items-start gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Total Quincena</span>
                <div className="p-2 bg-emerald-50 rounded-xl text-emerald-600 border border-emerald-100 shrink-0">
                  <DollarSign className="w-4 h-4" />
                </div>
              </div>
              <div className="text-lg sm:text-xl font-black text-slate-900 mt-1.5 truncate">
                Bs. {kpis.totalNominaVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
              </div>
              <div className="text-[11px] text-emerald-600 font-bold mt-0.5 flex items-center gap-1">
                <ArrowUpRight className="w-3 h-3" /> $ {kpis.totalNominaUsd.toLocaleString('es-VE', { minimumFractionDigits: 2 })} (BCV {tasaCambio.toFixed(2)})
              </div>
            </div>

            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs">
              <div className="flex justify-between items-start gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Pagos Realizados</span>
                <div className="p-2 bg-blue-50 rounded-xl text-blue-600 border border-blue-100 shrink-0">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="text-lg sm:text-xl font-black text-slate-900 mt-1.5">
                {kpis.pagadosCount} / {kpis.totalPersonal} <span className="text-xs font-bold text-slate-500">pagados</span>
              </div>
              <div className="w-full bg-slate-100 h-1.5 rounded-full mt-2 overflow-hidden">
                <div
                  className="bg-emerald-500 h-full rounded-full transition-all duration-500"
                  style={{ width: `${(kpis.pagadosCount / Math.max(1, kpis.totalPersonal)) * 100}%` }}
                />
              </div>
            </div>

            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs">
              <div className="flex justify-between items-start gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Sueldos y Extras</span>
                <div className="p-2 bg-indigo-50 rounded-xl text-indigo-600 border border-indigo-100 shrink-0">
                  <TrendingUp className="w-4 h-4" />
                </div>
              </div>
              <div className="text-lg sm:text-xl font-black text-slate-900 mt-1.5">
                $ {kpis.totalDevengado.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
              </div>
              <span className="text-[11px] text-slate-500 font-medium block mt-0.5">Base quincenal e incrementos</span>
            </div>

            <div className="bg-white rounded-2xl p-3.5 sm:p-4 border border-slate-200/90 shadow-2xs">
              <div className="flex justify-between items-start gap-2">
                <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">Faltas y Descuentos</span>
                <div className="p-2 bg-rose-50 rounded-xl text-rose-600 border border-rose-100 shrink-0">
                  <ArrowDownRight className="w-4 h-4" />
                </div>
              </div>
              <div className="text-lg sm:text-xl font-black text-rose-600 mt-1.5">
                $ {kpis.totalDeducciones.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
              </div>
              <span className="text-[11px] text-slate-500 font-medium block mt-0.5">Descuentos y préstamos</span>
            </div>
          </div>

          {/* 3. Acciones de Nómina, Búsqueda y Filtros */}
          <div className="bg-white rounded-3xl border border-slate-200/90 p-3.5 sm:p-4 shadow-2xs flex flex-col md:flex-row justify-between items-center gap-3">
            <div className="flex items-center gap-3 w-full md:w-auto">
              <button
                onClick={() => handleAbrirAgregarTrabajador('activo')}
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-xs flex items-center gap-2 shadow-sm shadow-blue-600/20 transition-all cursor-pointer whitespace-nowrap active:scale-95"
              >
                <UserPlus className="w-4 h-4" /> + Nuevo Trabajador
              </button>
              <span className="text-xs font-bold text-slate-400 hidden sm:inline">
                {plantillaPersonal.length} activos
              </span>
            </div>

            <div className="flex flex-col sm:flex-row items-center gap-2.5 w-full md:w-auto">
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  placeholder="Buscar por nombre o cédula..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-4 py-2 text-xs font-bold text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all"
                />
              </div>

              <div className="flex items-center gap-2 w-full sm:w-auto">
                <button
                  onClick={() => setViewFilter('todos')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${viewFilter === 'todos' ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm' : 'bg-blue-50/70 text-slate-600 hover:bg-blue-100 border border-blue-100'
                    }`}
                >
                  Todos ({currentQuincenaList.length})
                </button>
                <button
                  onClick={() => setViewFilter('pendientes')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${viewFilter === 'pendientes' ? 'bg-blue-600 text-white font-black shadow-xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                >
                  Pendientes ({kpis.pendientesCount})
                </button>
                <button
                  onClick={() => setViewFilter('pagados')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${viewFilter === 'pagados' ? 'bg-emerald-600 text-white font-black shadow-xs' : 'bg-slate-100 text-slate-600 hover:bg-slate-200'
                    }`}
                >
                  Pagados ({kpis.pagadosCount})
                </button>
              </div>
            </div>
          </div>

          {/* 4. Lista y Tabla de Trabajadores de la Quincena (Responsivo Móvil + Escritorio) */}
          <div className="bg-white rounded-3xl border border-slate-200/80 shadow-sm overflow-hidden">
            {/* VISTA MÓVIL / TABLET COMPACTA (SIN SCROLL LATERAL) */}
            <div className="block lg:hidden divide-y divide-slate-100">
              {filteredCurrentList.map((recibo) => {
                const isPagado = recibo.estado === 'pagado';
                const empItem = plantillaPersonal.find(p =>
                  p.nombre.toLowerCase().trim() === recibo.empleadoNombre.toLowerCase().trim() ||
                  (p.cedula && recibo.cedula && p.cedula.trim() === recibo.cedula.trim())
                );
                const isMensual = empItem?.frecuenciaPago === 'mensual_ultimo' || recibo.modalidadLiquidacion === 'mensual_completo';
                const isCobraFinMesQ1 = isMensual && recibo.quincena === 1 && !isPagado && recibo.netoPagarUsd === 0;
                const numCta = recibo.numeroCuenta || empItem?.numeroCuenta;
                const cleanCta = numCta ? numCta.replace(/\D/g, '') : '';
                const ctaLabel = cleanCta.length >= 4 ? ` • Cta: ••${cleanCta.slice(-4)}` : (numCta ? ` • Cta: ${numCta}` : '');

                return (
                  <div key={`m_${recibo.id}`} className="p-4 bg-white space-y-3">
                    {/* Encabezado: Nombre, Cédula y Estado */}
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <h4 className="font-extrabold text-slate-900 text-sm truncate">{recibo.empleadoNombre}</h4>
                        <div className="text-[11px] text-slate-500 font-medium flex flex-wrap items-center gap-1 mt-0.5">
                          <span className="font-bold text-slate-700">{recibo.cedula}</span>
                          <span>•</span>
                          <span className="text-slate-600">{recibo.cargo}</span>
                        </div>
                        <div className="text-[10px] text-slate-400 font-medium mt-0.5">
                          {recibo.tipoPago} ({recibo.banco}{ctaLabel})
                        </div>
                      </div>

                      <div className="shrink-0">
                        {isPagado ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-black uppercase tracking-wider">
                            <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Pagado
                          </span>
                        ) : isCobraFinMesQ1 ? (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-600 rounded-full text-[10px] font-bold">
                            Cobra Fin de Mes
                          </span>
                        ) : (
                          <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-full text-[10px] font-black uppercase tracking-wider">
                            <Clock className="w-3 h-3 text-blue-600" /> Pendiente
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Modalidad si cobra fin de mes */}
                    {isMensual && (
                      <div className="text-[10px] font-bold px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200/80 rounded-md inline-block">
                        {isCobraFinMesQ1 ? 'Cobra el último (Mes Único)' : 'Mes Completo (100%)'}
                      </div>
                    )}

                    {/* Bloque de Montos y Equivalencia */}
                    <div className="bg-slate-50 rounded-2xl p-3 border border-slate-200/80 flex items-center justify-between">
                      <div>
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Neto a Liquidar (Bs.)</span>
                        <div className="text-lg font-black text-emerald-600">
                          Bs. {recibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                        </div>
                      </div>
                      <div className="text-right">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Equiv. USD</span>
                        <div className="text-xs font-bold text-slate-700">
                          $ {recibo.netoPagarUsd.toFixed(2)} USD
                        </div>
                        <span className="text-[9px] text-slate-400 block">Base: ${recibo.sueldoBaseMensual}/mes</span>
                      </div>
                    </div>

                    {/* Botones de Acción para iPhone / Móvil */}
                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      {isPagado ? (
                        <>
                          <button
                            onClick={() => handleDescargarPdf(recibo)}
                            className="flex-1 min-h-[42px] px-3 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 shadow-sm transition-all cursor-pointer"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>PDF</span>
                          </button>
                          <button
                            onClick={() => handleAbrirPagar(recibo)}
                            className="min-h-[42px] px-3 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                            title="Corregir días, deducciones o detalles del recibo emitido"
                          >
                            <Edit3 className="w-3.5 h-3.5 text-blue-600" />
                            <span>Corregir</span>
                          </button>
                          <button
                            onClick={() => handleEnviarWhatsApp(recibo)}
                            className="min-h-[42px] px-3.5 py-2 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer shadow-xs"
                            title="Enviar por WhatsApp"
                          >
                            <MessageCircle className="w-4 h-4" />
                            <span>WhatsApp</span>
                          </button>
                          <button
                            onClick={() => handleEnviarEmail(recibo)}
                            disabled={sendingEmailId === recibo.id}
                            className="min-h-[42px] px-3 py-2 bg-sky-50 text-sky-700 border border-sky-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer disabled:opacity-60"
                            title="Enviar recibo PDF directamente al correo"
                          >
                            {sendingEmailId === recibo.id ? <Loader2 className="w-4 h-4 animate-spin text-sky-600" /> : <Mail className="w-4 h-4 text-sky-600" />}
                          </button>
                          <ReciboCaptureAction
                            recibo={recibo}
                            uploadingId={uploadingCaptureId}
                            onPreview={(payload) => setPreviewCaptureModal(payload)}
                            onAttachCapture={handleAdjuntarCaptureRecibo}
                            variant="labeled"
                          />
                          <button
                            onClick={() => handleEliminarRecibo(recibo)}
                            className="min-h-[42px] p-2.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all cursor-pointer"
                            title="Eliminar recibo"
                          >
                            <Trash2 className="w-4 h-4 text-rose-500" />
                          </button>
                          {empItem && (
                            <button
                              onClick={() => setExpedienteWorker(empItem)}
                              className="min-h-[42px] px-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                              title="Ver Expediente Digital / RRHH"
                            >
                              <FolderGit2 className="w-3.5 h-3.5 text-indigo-600" />
                            </button>
                          )}
                        </>
                      ) : (
                        <>
                          <button
                            onClick={() => handleAbrirPagar(recibo)}
                            className={`flex-1 min-h-[42px] py-2 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-md transition-all cursor-pointer active:scale-95 ${isCobraFinMesQ1
                              ? 'bg-slate-700 hover:bg-slate-800'
                              : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/30'
                              }`}
                          >
                            <CheckCheck className="w-3.5 h-3.5 text-emerald-300" />
                            <span>{isCobraFinMesQ1 ? 'Adelantar / Pagar' : 'Pagar & Emitir'}</span>
                          </button>
                          {empItem && (
                            <button
                              onClick={() => setExpedienteWorker(empItem)}
                              className="min-h-[42px] px-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1 active:scale-95 transition-all cursor-pointer"
                              title="Ver Expediente Digital / RRHH"
                            >
                              <FolderGit2 className="w-3.5 h-3.5 text-indigo-600" />
                            </button>
                          )}
                          {empItem && (
                            <button
                              onClick={() => handleAbrirEditarTrabajador(empItem)}
                              className="min-h-[42px] p-2.5 text-slate-400 hover:text-blue-600 hover:bg-blue-50 rounded-xl transition-all cursor-pointer"
                              title="Editar ficha del trabajador"
                            >
                              <Edit3 className="w-4 h-4" />
                            </button>
                          )}
                        </>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>

            {/* VISTA ESCRITORIO / LAPTOP (5 COLUMNAS ADAPTATIVAS SIN SCROLL LATERAL) */}
            <div className="hidden lg:block overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead className="bg-[#dbeafe] text-[#1e3a8a] border-b border-blue-200 text-[11px] font-extrabold uppercase tracking-wider">
                  <tr>
                    <th className="py-3.5 px-4">Trabajador</th>
                    <th className="py-3.5 px-3 text-right whitespace-nowrap">Sueldo y Ajustes</th>
                    <th className="py-3.5 px-3 text-right whitespace-nowrap">Neto a Pagar</th>
                    <th className="py-3.5 px-3 text-center whitespace-nowrap">Estado</th>
                    <th className="py-3.5 px-4 text-right whitespace-nowrap">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {filteredCurrentList.map((recibo) => {
                    const isPagado = recibo.estado === 'pagado';
                    const empItem = plantillaPersonal.find(p =>
                      p.nombre.toLowerCase().trim() === recibo.empleadoNombre.toLowerCase().trim() ||
                      (p.cedula && recibo.cedula && p.cedula.trim() === recibo.cedula.trim())
                    );
                    const isMensual = empItem?.frecuenciaPago === 'mensual_ultimo' || recibo.modalidadLiquidacion === 'mensual_completo';
                    const isCobraFinMesQ1 = isMensual && recibo.quincena === 1 && !isPagado && recibo.netoPagarUsd === 0;

                    return (
                      <tr key={recibo.id} className="hover:bg-slate-50/80 transition-colors">
                        {/* Nombre, Cédula, Cargo y Datos Bancarios */}
                        <td className="py-3.5 px-4 align-middle">
                          <div className="font-extrabold text-slate-900 text-sm flex flex-wrap items-center gap-1.5">
                            <span>{recibo.empleadoNombre}</span>
                            {isMensual && (
                              isCobraFinMesQ1 ? (
                                <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200/80 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0">
                                  Cobra el último
                                </span>
                              ) : (
                                <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200/80 rounded-md text-[10px] font-bold whitespace-nowrap shrink-0">
                                  Mes Completo
                                </span>
                              )
                            )}
                          </div>
                          <div className="text-[11px] font-medium text-slate-500 flex flex-wrap items-center gap-1.5 mt-1 leading-snug">
                            <span className="px-1.5 py-0.5 bg-blue-50 text-[#1e3a8a] border border-blue-200/70 rounded font-mono font-bold">{recibo.cedula}</span>
                            <span className="px-1.5 py-0.5 bg-slate-100 rounded text-slate-600 font-bold">{recibo.cargo}</span>
                            {(() => {
                              const numCta = recibo.numeroCuenta || empItem?.numeroCuenta;
                              const cleanCta = numCta ? numCta.replace(/\D/g, '') : '';
                              const ctaLabel = cleanCta.length >= 4 ? ` • Cta: ••${cleanCta.slice(-4)}` : (numCta ? ` • Cta: ${numCta}` : '');
                              return (
                                <span className="text-slate-500">• {recibo.tipoPago} ({recibo.banco}{ctaLabel})</span>
                              );
                            })()}
                          </div>
                        </td>

                        {/* Sueldo Base, Devengado y Deducciones */}
                        <td className="py-3.5 px-3 text-right font-medium text-slate-600 whitespace-nowrap align-middle">
                          <div className="font-bold text-slate-800">
                            Base: ${recibo.sueldoBaseMensual.toFixed(2)}
                            <span className="text-[10px] text-slate-400 font-normal ml-1">
                              {isMensual ? '(Único)' : `($${(recibo.sueldoBaseMensual / 2).toFixed(2)} qna)`}
                            </span>
                          </div>
                          <div className="flex items-center justify-end gap-2 mt-0.5 text-[11px]">
                            <span className="font-bold text-emerald-600">Dev: ${recibo.totalDevengado.toFixed(2)}</span>
                            {recibo.totalDeducciones > 0 && (
                              <span className="font-bold text-rose-500">Ded: -${recibo.totalDeducciones.toFixed(2)}</span>
                            )}
                          </div>
                        </td>

                        {/* Neto a Pagar (Bs. Protagonista) */}
                        <td className="py-3.5 px-3 text-right whitespace-nowrap align-middle">
                          <div className="font-black text-slate-900 text-sm">
                            Bs. {recibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                          </div>
                          <div className="text-[11px] font-bold text-slate-500">
                            Ref. ${recibo.netoPagarUsd.toFixed(2)}
                          </div>
                        </td>

                        {/* Estado */}
                        <td className="py-3.5 px-3 text-center whitespace-nowrap align-middle">
                          {isPagado ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-emerald-50 text-emerald-700 border border-emerald-200 rounded-full text-[10px] font-black uppercase tracking-wider shadow-2xs">
                              <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Pagado
                            </span>
                          ) : isCobraFinMesQ1 ? (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-slate-100 text-slate-600 border border-slate-200 rounded-full text-[10px] font-bold tracking-wider">
                              <Calendar className="w-3.5 h-3.5 text-slate-400" /> Fin de Mes
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 px-2.5 py-1 bg-blue-50 text-blue-700 border border-blue-200 rounded-full text-[10px] font-black uppercase tracking-wider shadow-2xs">
                              <Clock className="w-3.5 h-3.5 text-blue-600" /> Pendiente
                            </span>
                          )}
                        </td>

                        {/* Acciones: Flujo Unificado en Pagar & Emitir */}
                        <td className="py-3.5 px-4 text-right align-middle">
                          <div className="flex flex-wrap items-center justify-end gap-1.5">
                            {isPagado ? (
                              <>
                                {/* Botón Descargar Recibo PDF */}
                                <button
                                  onClick={() => handleDescargarPdf(recibo)}
                                  className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold flex items-center gap-1 transition-all text-xs shadow-sm cursor-pointer whitespace-nowrap active:scale-95"
                                  title="Descargar Recibo Oficial en PDF (Doble Talón)"
                                >
                                  <Download className="w-3.5 h-3.5" /> PDF
                                </button>

                                {/* Botón Corregir / Editar Recibo Emitido */}
                                <button
                                  onClick={() => handleAbrirPagar(recibo)}
                                  className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl font-bold flex items-center gap-1 transition-all text-xs cursor-pointer whitespace-nowrap active:scale-95"
                                  title="Corregir días trabajados, descuentos o detalles de este recibo"
                                >
                                  <Edit3 className="w-3.5 h-3.5 text-blue-600" /> Corregir
                                </button>

                                {/* Botón WhatsApp */}
                                <button
                                  onClick={() => handleEnviarWhatsApp(recibo)}
                                  className="px-2.5 py-1.5 bg-emerald-500 hover:bg-emerald-600 text-white rounded-xl font-bold flex items-center gap-1 transition-all text-xs shadow-xs cursor-pointer whitespace-nowrap active:scale-95"
                                  title="Enviar comprobante formal por WhatsApp a este trabajador"
                                >
                                  <MessageCircle className="w-3.5 h-3.5" /> WhatsApp
                                </button>

                                {/* Botón Correo */}
                                <button
                                  onClick={() => handleEnviarEmail(recibo)}
                                  disabled={sendingEmailId === recibo.id}
                                  className="p-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-xl font-bold transition-all text-xs cursor-pointer shrink-0 active:scale-95 disabled:opacity-60"
                                  title="Enviar recibo PDF directamente al correo electrónico"
                                >
                                  {sendingEmailId === recibo.id ? <Loader2 className="w-3.5 h-3.5 animate-spin text-sky-600" /> : <Mail className="w-3.5 h-3.5 text-sky-600" />}
                                </button>

                                {/* Botón Ver o Adjuntar Capture */}
                                <ReciboCaptureAction
                                  recibo={recibo}
                                  uploadingId={uploadingCaptureId}
                                  onPreview={(payload) => setPreviewCaptureModal(payload)}
                                  onAttachCapture={handleAdjuntarCaptureRecibo}
                                  variant="compact"
                                />
                              </>
                            ) : (
                              /* Botón Principal: Pagar & Emitir */
                              <button
                                onClick={() => handleAbrirPagar(recibo)}
                                className={`px-3 py-1.5 text-white rounded-xl font-black flex items-center gap-1.5 transition-all text-xs shadow-md cursor-pointer whitespace-nowrap active:scale-95 ${isCobraFinMesQ1
                                  ? 'bg-slate-700 hover:bg-slate-800 shadow-slate-700/20'
                                  : 'bg-blue-600 hover:bg-blue-700 shadow-blue-600/20'
                                  }`}
                                title={isCobraFinMesQ1 ? 'Adelantar o liquidar nómina' : 'Pagar, ingresar referencia, capture y emitir recibo oficial'}
                              >
                                <CheckCheck className="w-3.5 h-3.5 text-emerald-300" />
                                <span>{isCobraFinMesQ1 ? 'Adelantar / Pagar' : 'Pagar & Emitir'}</span>
                              </button>
                            )}

                            {/* Expediente Digital / RRHH */}
                            {empItem && (
                              <button
                                onClick={() => setExpedienteWorker(empItem)}
                                className="p-1.5 hover:bg-indigo-50 text-slate-400 hover:text-indigo-600 rounded-xl transition-colors cursor-pointer shrink-0 border border-transparent hover:border-indigo-200"
                                title="Abrir Expediente Digital / RRHH del trabajador"
                              >
                                <FolderGit2 className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* Editar datos base del trabajador */}
                            {empItem && (
                              <button
                                onClick={() => handleAbrirEditarTrabajador(empItem)}
                                className="p-1.5 hover:bg-slate-100 text-slate-400 hover:text-blue-600 rounded-xl transition-colors cursor-pointer shrink-0 border border-transparent hover:border-slate-200"
                                title="Editar datos base del trabajador (sueldo mensual, modalidad de cobro, banco, cargo)"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {isPagado && (
                              <button
                                onClick={() => handleEliminarRecibo(recibo)}
                                className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-xl transition-colors cursor-pointer shrink-0 border border-transparent hover:border-rose-200"
                                title="Anular recibo emitido"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>

              {filteredCurrentList.length === 0 && (
                <div className="p-12 text-center">
                  <div className="w-16 h-16 bg-slate-100 rounded-3xl flex items-center justify-center mx-auto text-slate-400 mb-4">
                    <Users className="w-8 h-8" />
                  </div>
                  <h3 className="text-base font-extrabold text-slate-800">No hay trabajadores en esta lista</h3>
                  <p className="text-xs text-slate-500 mt-1 max-w-md mx-auto">
                    {searchQuery ? 'No se encontraron resultados para tu búsqueda.' : 'No hay personal registrado en este estado. Puedes registrar un nuevo trabajador con el botón superior.'}
                  </p>
                  <div className="mt-5 flex items-center justify-center gap-3">
                    <button
                      onClick={() => handleAbrirAgregarTrabajador('activo')}
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black shadow-md shadow-blue-600/20 transition-all cursor-pointer flex items-center gap-2"
                    >
                      <UserPlus className="w-4 h-4" /> + Nuevo Trabajador
                    </button>
                  </div>
                </div>
              )}
            </div>
          </div>
        </>
      )}

      {/* 5. Historial General y Consulta de Pagos */}
      {activeTab === 'historial' && (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2">
                <FileText className="w-5 h-5 text-blue-600" /> Historial de Pagos ({recibosHistorial.length})
              </h3>
              <p className="text-slate-500 text-xs mt-0.5">
                Filtra recibos pagados, revisa referencias bancarias y descarga PDFs.
              </p>
            </div>

            <button
              onClick={fetchRecibos}
              disabled={loading}
              className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50 shrink-0"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualizar
            </button>
          </div>

          {/* Filtros de Historial: Selector por Colaborador, Filtro por Fecha y Buscador Rápido */}
          <div className="space-y-3">
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
              {/* 1. Selector por Empleado Específico */}
              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                  Filtrar por Colaborador:
                </label>
                <select
                  value={historialWorkerFilter}
                  onChange={(e) => {
                    setHistorialWorkerFilter(e.target.value);
                    setHistorialCurrentPage(1);
                  }}
                  className="w-full bg-slate-50 border border-slate-200 hover:border-blue-400 text-slate-800 rounded-xl px-3 py-2 text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                >
                  <option value="todos">Todos los Colaboradores ({recibosHistorial.length} pagos globales)</option>
                  {plantillaPersonal.map(p => {
                    const count = recibosHistorial.filter(r =>
                      r.empleadoNombre.toLowerCase().trim() === p.nombre.toLowerCase().trim() ||
                      (r.cedula && p.cedula && r.cedula.trim() === p.cedula.trim())
                    ).length;
                    return (
                      <option key={p.id} value={p.nombre}>
                        {p.nombre} ({count} recibos pagados)
                      </option>
                    );
                  })}
                </select>
              </div>

              {/* 2. Filtro Rápido por Período / Fecha */}
              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                  Filtrar por Fecha / Período:
                </label>
                <div className="relative">
                  <select
                    value={historialFechaPreset}
                    onChange={(e) => handleFechaPresetChange(e.target.value)}
                    className="w-full bg-slate-50 border border-slate-200 hover:border-blue-400 text-slate-800 rounded-xl pl-9 pr-3 py-2 text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 cursor-pointer"
                  >
                    <option value="todos">Todas las Fechas (Historial Completo)</option>
                    <option value="hoy">Hoy</option>
                    <option value="esta_quincena">Esta Quincena Actual</option>
                    <option value="este_mes">Este Mes en Curso</option>
                    <option value="mes_anterior">Mes Anterior</option>
                    <option value="ultimos_30">Últimos 30 Días</option>
                    <option value="este_anio">Año en Curso</option>
                    <option value="personalizado">Rango Personalizado (Desde / Hasta)</option>
                  </select>
                  <Calendar className="w-4 h-4 text-slate-400 absolute left-3 top-2.5 pointer-events-none" />
                </div>
              </div>

              {/* 3. Buscador de Recibo o Referencia */}
              <div>
                <label className="block text-[11px] font-black uppercase tracking-wider text-slate-500 mb-1">
                  Buscar por Recibo, Ref. o Nombre:
                </label>
                <div className="relative">
                  <input
                    type="text"
                    value={historialSearch}
                    onChange={(e) => {
                      setHistorialSearch(e.target.value);
                      setHistorialCurrentPage(1);
                    }}
                    placeholder="Ej: Carmen, R-2026-..., ref: 9482..."
                    className="w-full bg-slate-50 border border-slate-200 hover:border-blue-400 text-slate-800 rounded-xl pl-9 pr-8 py-2 text-xs font-medium outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500"
                  />
                  <Search className="w-4 h-4 text-slate-400 absolute left-3 top-2.5" />
                  {historialSearch && (
                    <button
                      type="button"
                      onClick={() => {
                        setHistorialSearch('');
                        setHistorialCurrentPage(1);
                      }}
                      className="absolute right-2.5 top-2.5 text-slate-400 hover:text-slate-600 cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* Fila secundaria: Fechas personalizadas Desde / Hasta */}
            <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center justify-between gap-3 bg-slate-50/70 p-3 rounded-2xl border border-slate-200/70">
              <div className="flex flex-col sm:flex-row sm:flex-wrap items-stretch sm:items-center gap-2.5 sm:gap-3">
                <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-blue-600" />
                  Rango Específico:
                </span>

                <div className="grid grid-cols-1 sm:flex items-center gap-2">
                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-500 w-12 sm:w-auto">Desde:</span>
                    <input
                      type="date"
                      value={historialFechaDesde}
                      onChange={(e) => {
                        setHistorialFechaDesde(e.target.value);
                        setHistorialFechaPreset('personalizado');
                        setHistorialCurrentPage(1);
                      }}
                      className="flex-1 sm:flex-none bg-white border border-slate-200 hover:border-blue-400 text-slate-800 rounded-lg px-2.5 py-1.5 sm:py-1 text-xs font-semibold outline-none focus:border-blue-500 cursor-pointer"
                    />
                  </div>

                  <div className="flex items-center gap-1.5">
                    <span className="text-[11px] font-bold text-slate-500 w-12 sm:w-auto">Hasta:</span>
                    <input
                      type="date"
                      value={historialFechaHasta}
                      onChange={(e) => {
                        setHistorialFechaHasta(e.target.value);
                        setHistorialFechaPreset('personalizado');
                        setHistorialCurrentPage(1);
                      }}
                      className="flex-1 sm:flex-none bg-white border border-slate-200 hover:border-blue-400 text-slate-800 rounded-lg px-2.5 py-1.5 sm:py-1 text-xs font-semibold outline-none focus:border-blue-500 cursor-pointer"
                    />
                  </div>
                </div>

                {(historialFechaDesde || historialFechaHasta) && (
                  <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-blue-100 text-blue-800 border border-blue-200 self-start sm:self-auto">
                    Filtrando: {historialFechaDesde || 'Inicio'} → {historialFechaHasta || 'Hoy'}
                  </span>
                )}
              </div>

              {/* Botón Limpiar Todos los Filtros si hay alguno activo */}
              {(historialWorkerFilter !== 'todos' || historialSearch || historialFechaDesde || historialFechaHasta || historialFechaPreset !== 'todos') && (
                <button
                  type="button"
                  onClick={() => {
                    setHistorialWorkerFilter('todos');
                    setHistorialSearch('');
                    setHistorialFechaPreset('todos');
                    setHistorialFechaDesde('');
                    setHistorialFechaHasta('');
                    setHistorialCurrentPage(1);
                  }}
                  className="px-3 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl border border-rose-200 transition-colors cursor-pointer flex items-center gap-1"
                >
                  <X className="w-3.5 h-3.5" /> Limpiar Filtros
                </button>
              )}
            </div>
          </div>

          {/* Tarjetas de Resumen (KPIs del filtro seleccionado) */}
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="bg-slate-50 rounded-2xl p-4 border border-slate-200/80">
              <span className="text-[11px] font-black uppercase tracking-wider text-slate-500 block">
                Comprobantes Emitidos
              </span>
              <div className="mt-1 flex items-baseline gap-2">
                <span className="text-2xl font-black text-slate-900">{statsHistorial.count}</span>
                <span className="text-xs text-slate-500 font-bold">
                  {historialWorkerFilter !== 'todos' ? `para ${historialWorkerFilter}` : 'en total'}
                </span>
              </div>
            </div>

            <div className="bg-emerald-50/60 rounded-2xl p-4 border border-emerald-200/80">
              <span className="text-[11px] font-black uppercase tracking-wider text-emerald-800 block">
                Total Desembolsado (Bs.)
              </span>
              <div className="mt-1">
                <span className="text-xl sm:text-2xl font-black text-emerald-700">
                  Bs. {statsHistorial.totalVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                </span>
              </div>
            </div>

            <div className="bg-blue-50/60 rounded-2xl p-4 border border-blue-200/80">
              <span className="text-[11px] font-black uppercase tracking-wider text-blue-800 block">
                Total Equivalente ($)
              </span>
              <div className="mt-1">
                <span className="text-xl sm:text-2xl font-black text-blue-700">
                  $ {statsHistorial.totalUsd.toFixed(2)}
                </span>
              </div>
            </div>
          </div>

          {/* Tabla de Resultados */}
          {filteredHistorial.length === 0 ? (
            <div className="text-center py-12 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
              <Wallet className="w-12 h-12 text-slate-400 mx-auto mb-3 opacity-60" />
              <p className="text-slate-700 font-bold text-sm">No se encontraron recibos pagados con los filtros seleccionados</p>
              <p className="text-slate-400 text-xs mt-1">Prueba seleccionando otro colaborador o limpiando los términos de búsqueda.</p>
            </div>
          ) : (
            <>
              {/* Vista Móvil de Historial General */}
              <div className="md:hidden space-y-3">
                {paginatedHistorial.map(r => {
                  const empItem = plantillaPersonal.find(p =>
                    p.nombre.toLowerCase().trim() === r.empleadoNombre.toLowerCase().trim() ||
                    (p.cedula && r.cedula && p.cedula.trim() === r.cedula.trim())
                  );
                  const esEspecial = isPagoEspecialRecibo(r);
                  return (
                    <div key={r.id} className="rounded-2xl border border-blue-200/80 bg-slate-50/70 p-4 space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-1.5 mb-1">
                            <span className="font-mono font-bold text-slate-700 bg-white border border-slate-200 px-1.5 py-0.5 rounded text-[10px]">
                              {r.numeroRecibo}
                            </span>
                            {esEspecial ? (
                              <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-black text-[10px]">
                                {getReciboNominaTitulo(r)}
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full bg-blue-50 text-blue-800 border border-blue-200 font-bold text-[10px]">
                                Q{r.quincena} • {r.mes}/{r.anio}
                              </span>
                            )}
                          </div>
                          <h5 className="font-extrabold text-slate-900 text-sm truncate">{r.empleadoNombre}</h5>
                          <p className="text-[11px] text-slate-500">{r.cargo}</p>
                        </div>

                        <div className="text-right shrink-0">
                          <div className="font-black text-emerald-600 text-sm">
                            Bs. {r.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                          </div>
                          <div className="text-[11px] font-bold text-slate-600">
                            $ {r.netoPagarUsd.toFixed(2)}
                          </div>
                        </div>
                      </div>

                      <div className="bg-white rounded-xl p-2.5 border border-slate-200/70 text-[11px] text-slate-600 space-y-1">
                        <div className="flex flex-wrap items-center justify-between gap-1">
                          <span>{esEspecial ? getReciboPeriodoTexto(r) : `${r.periodoInicio} al ${r.periodoFin}`}</span>
                          <span className="font-semibold text-slate-700">{r.banco || r.tipoPago || 'Banesco'}</span>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-1 text-[10px]">
                          {r.fechaPago && <span className="text-emerald-700 font-semibold">Pagado: {r.fechaPago}</span>}
                          {r.referenciaPago ? (
                            <span className="font-mono font-bold text-slate-800 bg-slate-100 px-1.5 py-0.5 rounded">Ref: {r.referenciaPago}</span>
                          ) : (
                            <span className="text-slate-400 italic">Sin referencia</span>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleDescargarPdf(r)}
                          className="flex-1 min-h-[40px] px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer text-xs shadow-xs"
                        >
                          <Download className="w-3.5 h-3.5" /> PDF
                        </button>
                        {!esEspecial && (
                          <button
                            type="button"
                            onClick={() => handleAbrirPagar(r)}
                            className="min-h-[40px] px-3 py-2 bg-blue-50 border border-blue-200 hover:bg-blue-100 text-blue-700 rounded-xl transition-all cursor-pointer text-xs font-bold inline-flex items-center gap-1"
                            title="Corregir días, deducciones o detalles del recibo"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Corregir
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleEnviarEmail(r)}
                          disabled={sendingEmailId === r.id}
                          className="min-h-[40px] px-3 py-2 bg-sky-50 border border-sky-200 hover:bg-sky-100 text-sky-700 rounded-xl transition-all cursor-pointer text-xs font-bold inline-flex items-center gap-1 disabled:opacity-60"
                          title="Enviar PDF directamente al correo"
                        >
                          {sendingEmailId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />} Correo
                        </button>
                        <ReciboCaptureAction
                          recibo={r}
                          uploadingId={uploadingCaptureId}
                          onPreview={(payload) => setPreviewCaptureModal(payload)}
                          onAttachCapture={handleAdjuntarCaptureRecibo}
                          variant="labeled"
                        />
                        {empItem && (
                          <button
                            type="button"
                            onClick={() => setExpedienteWorker(empItem)}
                            className="min-h-[40px] p-2.5 bg-indigo-50 hover:bg-indigo-100 text-indigo-600 rounded-xl transition-colors cursor-pointer"
                            title="Abrir Expediente Digital / RRHH"
                          >
                            <FolderGit2 className="w-4 h-4" />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleEliminarRecibo(r)}
                          className="min-h-[40px] p-2.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-xl transition-colors cursor-pointer"
                          title="Anular / Eliminar este recibo"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>

              {/* Vista Escritorio / Tablet en Tabla */}
              <div className="hidden md:block overflow-x-auto rounded-2xl border border-blue-200">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-[#dbeafe] text-[#1e3a8a] border-b border-blue-200 font-extrabold uppercase tracking-wider text-[10px]">
                      <th className="py-3.5 px-4">Recibo &amp; Trabajador</th>
                      <th className="py-3.5 px-3 whitespace-nowrap">Período &amp; Pago</th>
                      <th className="py-3.5 px-3">Referencia / Banco</th>
                      <th className="py-3.5 px-3 text-right whitespace-nowrap">Neto Liquidado</th>
                      <th className="py-3.5 px-4 text-right whitespace-nowrap">Acciones</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {paginatedHistorial.map(r => {
                      const empItem = plantillaPersonal.find(p =>
                        p.nombre.toLowerCase().trim() === r.empleadoNombre.toLowerCase().trim() ||
                        (p.cedula && r.cedula && p.cedula.trim() === r.cedula.trim())
                      );
                      return (
                        <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                          <td className="py-3.5 px-4 align-middle">
                            <div className="font-extrabold text-slate-900 text-sm">{r.empleadoNombre}</div>
                            <div className="flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span className="font-mono font-bold text-slate-700 bg-slate-100 px-1.5 py-0.5 rounded text-[10px]">{r.numeroRecibo}</span>
                              <span className="text-[11px] text-slate-500 font-medium">{r.cargo}</span>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-slate-700 whitespace-nowrap align-middle">
                            {isPagoEspecialRecibo(r) ? (
                              <>
                                <span className="inline-block px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-black text-[10px] mb-0.5">
                                  {getReciboNominaTitulo(r)}
                                </span>
                                <span className="text-[10px] text-slate-500 block">{getReciboPeriodoTexto(r)}</span>
                                {r.fechaPago && <span className="text-[10px] text-emerald-700 font-semibold block">Pagado: {r.fechaPago}</span>}
                              </>
                            ) : (
                              <>
                                <span className="font-bold block">Q{r.quincena} • Mes {r.mes}/{r.anio}</span>
                                <span className="text-[10px] text-slate-400 block">{r.periodoInicio} al {r.periodoFin}</span>
                                {r.fechaPago && <span className="text-[10px] text-emerald-700 font-semibold block">Pagado: {r.fechaPago}</span>}
                              </>
                            )}
                          </td>
                          <td className="py-3.5 px-3 align-middle">
                            {r.referenciaPago ? (
                              <span className="font-mono font-bold text-slate-800 bg-slate-100 px-2 py-0.5 rounded text-[11px] inline-block">
                                Ref: {r.referenciaPago}
                              </span>
                            ) : (
                              <span className="text-slate-400 italic text-[11px] block">Sin referencia</span>
                            )}
                            <span className="text-[10px] text-slate-500 block mt-0.5">{r.banco || r.tipoPago || 'Banesco'}</span>
                          </td>
                          <td className="py-3.5 px-3 text-right whitespace-nowrap align-middle">
                            <div className="font-black text-emerald-600 text-sm">
                              Bs. {r.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                            </div>
                            <div className="text-[11px] font-bold text-slate-600">
                              $ {r.netoPagarUsd.toFixed(2)}
                            </div>
                          </td>
                          <td className="py-3.5 px-4 text-right whitespace-nowrap align-middle">
                            <div className="flex items-center justify-end gap-1.5 whitespace-nowrap">
                              {/* Descargar PDF oficial */}
                              <button
                                type="button"
                                onClick={() => handleDescargarPdf(r)}
                                className="px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl font-bold inline-flex items-center gap-1 transition-all cursor-pointer text-xs shadow-xs"
                                title="Descargar Recibo Oficial en PDF (Doble Talón)"
                              >
                                <Download className="w-3.5 h-3.5" /> PDF
                              </button>

                              {/* Corregir / Editar Recibo Regular */}
                              {!isPagoEspecialRecibo(r) && (
                                <button
                                  type="button"
                                  onClick={() => handleAbrirPagar(r)}
                                  className="px-2.5 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl font-bold inline-flex items-center gap-1 transition-all cursor-pointer text-xs"
                                  title="Corregir días trabajados, descuentos o detalles de este recibo"
                                >
                                  <Edit3 className="w-3.5 h-3.5" /> Corregir
                                </button>
                              )}

                              {/* Ver o adjuntar capture */}
                              <ReciboCaptureAction
                                recibo={r}
                                uploadingId={uploadingCaptureId}
                                onPreview={(payload) => setPreviewCaptureModal(payload)}
                                onAttachCapture={handleAdjuntarCaptureRecibo}
                                variant="compact"
                              />

                              {/* Abrir Expediente Digital del trabajador */}
                              {empItem && (
                                <button
                                  type="button"
                                  onClick={() => setExpedienteWorker(empItem)}
                                  className="p-1.5 hover:bg-indigo-50 text-slate-400 hover:text-indigo-600 rounded-xl transition-colors cursor-pointer"
                                  title="Abrir Expediente Digital / RRHH de este colaborador"
                                >
                                  <FolderGit2 className="w-3.5 h-3.5" />
                                </button>
                              )}

                              {/* Enviar PDF al Correo */}
                              <button
                                type="button"
                                onClick={() => handleEnviarEmail(r)}
                                disabled={sendingEmailId === r.id}
                                className="p-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-xl transition-colors cursor-pointer disabled:opacity-60"
                                title="Enviar recibo PDF directamente al correo electrónico"
                              >
                                {sendingEmailId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                              </button>

                              {/* Anular / Eliminar recibo */}
                              <button
                                type="button"
                                onClick={() => handleEliminarRecibo(r)}
                                className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-xl transition-colors cursor-pointer"
                                title="Anular / Eliminar este recibo"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </>
          )}

          {/* Controles de Paginación Inteligente */}
          {filteredHistorial.length > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-4 pt-4 border-t border-slate-100 text-xs">
              {/* Información de Registros Mostrados */}
              <div className="text-slate-500 font-medium flex flex-wrap items-center gap-2">
                <span>
                  Mostrando <strong className="text-slate-800 font-bold">{Math.min(filteredHistorial.length, (historialCurrentPage - 1) * historialPageSize + 1)}</strong> a <strong className="text-slate-800 font-bold">{Math.min(filteredHistorial.length, historialCurrentPage * historialPageSize)}</strong> de <strong className="text-slate-800 font-bold">{filteredHistorial.length}</strong> recibos pagados
                </span>

                {/* Selector de cantidad por página */}
                <div className="flex items-center gap-1.5 ml-2 pl-3 border-l border-slate-200">
                  <span className="text-slate-400">Por pág:</span>
                  <select
                    value={historialPageSize}
                    onChange={(e) => {
                      setHistorialPageSize(Number(e.target.value));
                      setHistorialCurrentPage(1);
                    }}
                    className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value={5}>5</option>
                    <option value={10}>10</option>
                    <option value={20}>20</option>
                    <option value={50}>50</option>
                  </select>
                </div>
              </div>

              {/* Botones de Navegación de Páginas */}
              {totalHistorialPages > 1 && (
                <div className="flex items-center gap-1.5">
                  {/* Botón Anterior */}
                  <button
                    type="button"
                    disabled={historialCurrentPage === 1}
                    onClick={() => setHistorialCurrentPage(prev => Math.max(1, prev - 1))}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed font-bold flex items-center gap-1 transition-all cursor-pointer"
                  >
                    <ChevronLeft className="w-3.5 h-3.5" /> Anterior
                  </button>

                  {/* Números de Página */}
                  <div className="flex items-center gap-1">
                    {visiblePages.map((page, idx) => {
                      if (page === '...') {
                        return (
                          <span key={`dots-${idx}`} className="px-2 py-1 text-slate-400 font-bold">
                            …
                          </span>
                        );
                      }
                      const isCurrent = page === historialCurrentPage;
                      return (
                        <button
                          key={page}
                          type="button"
                          onClick={() => setHistorialCurrentPage(Number(page))}
                          className={`min-w-[32px] h-8 rounded-xl font-bold transition-all cursor-pointer text-xs flex items-center justify-center ${isCurrent
                            ? 'bg-blue-600 text-white shadow-xs'
                            : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                            }`}
                        >
                          {page}
                        </button>
                      );
                    })}
                  </div>

                  {/* Botón Siguiente */}
                  <button
                    type="button"
                    disabled={historialCurrentPage === totalHistorialPages}
                    onClick={() => setHistorialCurrentPage(prev => Math.min(totalHistorialPages, prev + 1))}
                    className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-40 disabled:cursor-not-allowed font-bold flex items-center gap-1 transition-all cursor-pointer"
                  >
                    Siguiente <ChevronRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* 5.1 Directorio y Expedientes Completos de Personal (Activos y Retirados) */}
      {activeTab === 'expedientes_personal' && (() => {
        const allExpedientes: PlantillaEmpleadoNomina[] = [
          ...plantillaPersonal.map(p => ({ ...p, estadoLaboral: 'activo' as const })),
          ...excolaboradoresList.map(p => ({ ...p, estadoLaboral: 'retirado' as const }))
        ];
        const statusPool =
          expedienteEstadoFilter === 'activos'
            ? plantillaPersonal.map(p => ({ ...p, estadoLaboral: 'activo' as const }))
            : expedienteEstadoFilter === 'retirados'
              ? excolaboradoresList.map(p => ({ ...p, estadoLaboral: 'retirado' as const }))
              : allExpedientes;

        const filteredPersonal = statusPool.filter(emp => {
          if (deptFilter !== 'todos' && (emp.departamento || 'Legal') !== deptFilter) return false;
          if (expedienteSearch.trim()) {
            const q = expedienteSearch.toLowerCase().trim();
            const matchName = emp.nombre.toLowerCase().includes(q);
            const matchCedula = (emp.cedula || '').toLowerCase().includes(q);
            const matchCargo = (emp.cargo || '').toLowerCase().includes(q);
            const matchRif = emp.rif ? emp.rif.toLowerCase().includes(q) : false;
            if (!matchName && !matchCedula && !matchCargo && !matchRif) return false;
          }
          return true;
        });

        return (
        <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-sm space-y-5">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 border-b border-slate-100 pb-4">
            <div>
              <h3 className="text-lg sm:text-xl font-black text-slate-900 flex items-center gap-2">
                <FolderGit2 className="w-5 h-5 text-indigo-600" /> Expedientes del Personal
              </h3>
              <p className="text-slate-500 text-xs mt-0.5">
                Contratos, carta de renuncia, pagos firmados e historial completo de activos y retirados.
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleAbrirAgregarTrabajador(expedienteEstadoFilter === 'retirados' ? 'retirado' : 'activo')}
              className="w-full sm:w-auto justify-center px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-black shadow-sm shadow-blue-600/20 transition-all cursor-pointer flex items-center gap-2 active:scale-95 shrink-0"
            >
              <UserPlus className="w-4 h-4" /> {expedienteEstadoFilter === 'retirados' ? '+ Archivar Retirado' : '+ Nuevo Trabajador'}
            </button>
          </div>

          {/* Barra superior: Activos vs Retirados + Buscador */}
          <div className="flex flex-col md:flex-row justify-between items-stretch md:items-center gap-3">
            <div className="grid grid-cols-3 sm:inline-flex bg-slate-100 p-1 rounded-2xl border border-slate-200/80">
              <button
                type="button"
                onClick={() => setExpedienteEstadoFilter('todos')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${expedienteEstadoFilter === 'todos' ? 'bg-white text-slate-900 shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Todos ({allExpedientes.length})
              </button>
              <button
                type="button"
                onClick={() => setExpedienteEstadoFilter('activos')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${expedienteEstadoFilter === 'activos' ? 'bg-emerald-600 text-white shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Activos ({plantillaPersonal.length})
              </button>
              <button
                type="button"
                onClick={() => setExpedienteEstadoFilter('retirados')}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${expedienteEstadoFilter === 'retirados' ? 'bg-amber-600 text-white shadow-2xs font-black' : 'text-slate-600 hover:text-slate-900'}`}
              >
                Retirados ({excolaboradoresList.length})
              </button>
            </div>

            <div className="relative w-full md:w-72">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                placeholder="Buscar expediente (ej: Carmen, cédula...)"
                value={expedienteSearch}
                onChange={(e) => setExpedienteSearch(e.target.value)}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-10 pr-8 py-2 text-xs font-bold text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all"
              />
              {expedienteSearch && (
                <button
                  type="button"
                  onClick={() => setExpedienteSearch('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {/* Filtros por Departamento */}
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: 'todos', label: 'Todos' },
              { id: 'Legal', label: 'Legal (Abogados)' },
              { id: 'Marketing', label: 'Marketing' },
              { id: 'Contabilidad', label: 'Contabilidad & Finanzas' },
              { id: 'Servicios Generales', label: 'Servicios Generales' },
              { id: 'Sistemas', label: 'Sistemas & Tecnología' }
            ].map(dept => {
              const count = dept.id === 'todos'
                ? statusPool.length
                : statusPool.filter(p => (p.departamento || 'Legal') === dept.id).length;
              return (
                <button
                  key={dept.id}
                  type="button"
                  onClick={() => setDeptFilter(dept.id)}
                  className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${deptFilter === dept.id
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                    : 'bg-blue-50/70 hover:bg-blue-100 text-slate-600 border border-blue-100'
                    }`}
                >
                  <span>{dept.label}</span>
                  <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-black ${deptFilter === dept.id ? 'bg-white/20 text-white' : 'bg-white text-blue-700 border border-blue-100'
                    }`}>
                    {count}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Grid de Expedientes del Personal */}
          {filteredPersonal.length === 0 ? (
            <div className="text-center py-12 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
              <FolderGit2 className="w-12 h-12 text-slate-400 mx-auto mb-3 opacity-60" />
              <p className="text-slate-700 font-bold text-sm">No se encontraron expedientes con estos filtros</p>
              <p className="text-slate-400 text-xs mt-1">Prueba cambiando el filtro (Activos / Retirados) o registra uno nuevo.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
              {filteredPersonal.map(emp => {
                const dept = emp.departamento || 'Legal';
                const isRetirado = emp.estadoLaboral === 'retirado';
                const docsCount = emp.documentos?.length || 0;
                const novedadesCount = emp.novedades?.length || 0;
                const empRecibosCount = recibosHistorial.filter(r =>
                  isSameNominaPerson(r.empleadoNombre, emp.nombre) ||
                  (r.cedula && emp.cedula && emp.cedula !== 'V-' && r.cedula.trim() === emp.cedula.trim())
                ).length;

                const deptColor =
                  dept === 'Legal' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' :
                    dept === 'Marketing' ? 'bg-pink-50 text-pink-700 border-pink-200' :
                      dept === 'Contabilidad' ? 'bg-teal-50 text-teal-800 border-teal-200' :
                        dept === 'Servicios Generales' ? 'bg-emerald-50 text-emerald-800 border-emerald-200' :
                          dept === 'Sistemas' ? 'bg-cyan-50 text-cyan-800 border-cyan-200' :
                            'bg-slate-100 text-slate-700 border-slate-200';

                const badgeContrato = emp.tipoContratacion === 'Honorarios Profesionales'
                  ? 'bg-sky-50 text-sky-700 border-sky-200'
                  : 'bg-emerald-50 text-emerald-700 border-emerald-200';

                return (
                  <div
                    key={emp.id}
                    className={`bg-white rounded-2xl border p-5 shadow-xs hover:shadow-md transition-all flex flex-col justify-between ${isRetirado ? 'border-amber-200/90 hover:border-amber-400' : 'border-slate-200 hover:border-indigo-300'}`}
                  >
                    <div>
                      {/* Header de la Tarjeta */}
                      <div className="flex items-start justify-between gap-3 mb-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <div className={`w-11 h-11 rounded-2xl text-white font-black text-sm flex items-center justify-center shrink-0 shadow-sm ${isRetirado ? 'bg-gradient-to-br from-amber-500 to-orange-600 shadow-amber-500/20' : 'bg-gradient-to-br from-blue-500 to-indigo-600 shadow-blue-500/20'}`}>
                            {emp.nombre.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase()}
                          </div>
                          <div className="min-w-0">
                            <h4 className="font-extrabold text-slate-900 text-sm leading-tight truncate">{emp.nombre}</h4>
                            <p className="text-xs text-slate-500 font-medium truncate">{emp.cargo}</p>
                          </div>
                        </div>

                        <span className={`px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border shrink-0 ${deptColor}`}>
                          {dept}
                        </span>
                      </div>

                      {/* Badges de Estado, Cédula, RIF y Contrato */}
                      <div className="flex flex-wrap items-center gap-1.5 mb-3 text-[11px]">
                        {isRetirado ? (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-amber-50 text-amber-800 border border-amber-300">
                            Retirado{emp.fechaEgreso ? ` • ${emp.fechaEgreso}` : ''}
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded text-[10px] font-black uppercase bg-emerald-50 text-emerald-700 border border-emerald-200">
                            Activo
                          </span>
                        )}
                        <span className="font-mono font-bold text-slate-700 bg-slate-100 px-2 py-0.5 rounded">
                          {emp.cedula}
                        </span>
                        {emp.rif && (
                          <span className="font-mono font-bold text-slate-600 bg-slate-100 px-2 py-0.5 rounded">
                            RIF: {emp.rif}
                          </span>
                        )}
                        {!isRetirado && (
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold border ${badgeContrato}`}>
                            {emp.tipoContratacion || 'Nomina Interna'}
                          </span>
                        )}
                      </div>

                      {isRetirado && emp.motivoEgreso && (
                        <div className="mb-3 px-3 py-1.5 bg-amber-50/70 border border-amber-200/80 rounded-xl text-[11px] text-amber-900 font-semibold truncate" title={emp.motivoEgreso}>
                          Motivo: {emp.motivoEgreso}
                        </div>
                      )}

                      {/* Datos de Pago y Contacto */}
                      <div className="bg-slate-50/80 rounded-xl p-3 text-xs space-y-1.5 border border-slate-100 mb-4">
                        {!isRetirado && (
                          <div className="flex justify-between items-center">
                            <span className="text-slate-500">Sueldo Base:</span>
                            <span className="font-extrabold text-slate-900">$ {emp.sueldoMensual.toFixed(2)} / mes</span>
                          </div>
                        )}
                        <div className="flex justify-between items-center">
                          <span className="text-slate-500">Forma de Pago:</span>
                          <span className="font-medium text-slate-700">
                            {emp.tipoPago} • {emp.banco}
                          </span>
                        </div>
                        {emp.telefono && (
                          <div className="flex justify-between items-center pt-1 border-t border-slate-200/60">
                            <span className="text-slate-500">Teléfono:</span>
                            <span className="font-mono font-bold text-slate-800">{emp.telefono}</span>
                          </div>
                        )}
                      </div>

                      {/* Indicadores de Archivos y Novedades */}
                      <div className="grid grid-cols-3 gap-2 text-center text-xs mb-4">
                        <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                          <span className="block font-black text-slate-900 text-sm">{docsCount}</span>
                          <span className="text-[10px] text-slate-500 font-medium">Archivos</span>
                        </div>
                        <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                          <span className="block font-black text-slate-900 text-sm">{novedadesCount}</span>
                          <span className="text-[10px] text-slate-500 font-medium">Novedades</span>
                        </div>
                        <div className="bg-slate-50 p-2 rounded-xl border border-slate-100">
                          <span className="block font-black text-emerald-700 text-sm">{empRecibosCount}</span>
                          <span className="text-[10px] text-slate-500 font-medium">Recibos</span>
                        </div>
                      </div>
                    </div>

                    {/* Botones de Acción: Consultar (solo lectura) vs Editar / Subir */}
                    <div className="pt-2 border-t border-slate-100 flex items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setExpedienteMode('view');
                          setExpedienteWorker(emp);
                        }}
                        className="flex-1 py-2.5 px-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black shadow-sm shadow-indigo-600/20 transition-all cursor-pointer flex items-center justify-center gap-1.5 active:scale-95"
                      >
                        <Eye className="w-4 h-4" />
                        <span>Consultar</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          setExpedienteMode('edit');
                          setExpedienteWorker(emp);
                        }}
                        className="px-3 py-2.5 bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center justify-center gap-1.5 active:scale-95"
                        title="Editar datos y subir archivos o pagos firmados"
                      >
                        <Edit3 className="w-3.5 h-3.5 text-amber-700" />
                        <span>Editar / Subir</span>
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
        );
      })()}

      {/* 5.2 Módulo Independiente: Pagos Especiales, Utilidades y Bonificaciones de Fin de Año */}
      {activeTab === 'pagos_especiales' && (
        <TabPagosEspecialesNomina
          plantillaPersonal={plantillaPersonal}
          excolaboradores={excolaboradoresList}
          recibos={recibos}
          tasaCambio={tasaCambio}
          currentLoggedUser={currentLoggedUser}
          isSaving={isSaving}
          sendingEmailId={sendingEmailId}
          uploadingCaptureId={uploadingCaptureId}
          onEmitirPagoEspecial={handleEmitirPagoEspecial}
          onDescargarPdf={handleDescargarPdf}
          onEnviarWhatsApp={handleEnviarWhatsApp}
          onEnviarEmail={handleEnviarEmail}
          onPreviewCapture={(payload) => setPreviewCaptureModal(payload)}
          onAttachCapture={handleAdjuntarCaptureRecibo}
          onEliminarRecibo={handleEliminarRecibo}
        />
      )}

      {/* 6. MODAL UNIFICADO: PAGAR & EMITIR NÓMINA (CON BS. DESTACADO, CAPTURE Y REFERENCIA) */}
      {editingRecibo && (
        <div className="fixed inset-0 bg-slate-900/50 backdrop-blur-md flex items-center justify-center z-[60] p-2.5 sm:p-6 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl shadow-blue-950/25 w-full max-w-3xl overflow-hidden flex flex-col max-h-[92dvh] sm:max-h-[90vh] animate-in zoom-in-95 duration-200 border border-blue-200">
            {/* Modal Header */}
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] p-4 sm:p-6 text-white border-b border-blue-800/60 flex justify-between items-start gap-3 shrink-0">
              <div className="min-w-0">
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 bg-white/15 text-sky-100 border border-white/25 rounded-full text-[10px] font-bold uppercase tracking-wider mb-1.5">
                  <CheckCheck className="w-3.5 h-3.5 text-sky-200 shrink-0" />
                  {editingRecibo.estado === 'pagado'
                    ? 'Corrección de Recibo Emitido'
                    : 'Liquidación, Pago y Emisión de Nómina'}
                </div>
                <h3 className="text-lg sm:text-2xl font-extrabold text-white flex items-center gap-2 truncate">
                  <Wallet className="w-5 h-5 sm:w-6 sm:h-6 text-sky-200 shrink-0" />
                  <span className="truncate">{editingRecibo.empleadoNombre}</span>
                </h3>
                <p className="text-[11px] sm:text-xs text-blue-100/85 font-medium mt-0.5 truncate">
                  C.I. {editingRecibo.cedula} • {editingRecibo.cargo} • Recibo Nº {editingRecibo.numeroRecibo}
                </p>
              </div>
              <button
                onClick={() => setEditingRecibo(null)}
                className="p-2 bg-white/15 hover:bg-white/25 border border-white/25 rounded-full text-white transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="p-4 sm:p-6 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-5 sm:space-y-6">

              {/* FRECUENCIA COMPACTA: QUINCENAL (50%) VS MES COMPLETO (100%) */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                <div className="text-xs">
                  <span className="font-black uppercase tracking-wider text-slate-700 block sm:inline">Frecuencia de pago</span>
                  <span className="text-slate-500 sm:ml-2">
                    Base mensual: <strong className="text-slate-900">$ {editingRecibo.sueldoBaseMensual.toFixed(2)}</strong>
                  </span>
                </div>

                <div className="grid grid-cols-2 sm:inline-flex bg-white p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => handleToggleModalidadLiquidacion('quincenal')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${editingRecibo.modalidadLiquidacion !== 'mensual_completo'
                      ? 'bg-blue-600 text-white shadow-2xs font-black'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    Quincenal 50% ($ {(editingRecibo.sueldoBaseMensual / 2).toFixed(2)})
                  </button>
                  <button
                    type="button"
                    onClick={() => handleToggleModalidadLiquidacion('mensual_completo')}
                    className={`px-3 py-1.5 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${editingRecibo.modalidadLiquidacion === 'mensual_completo'
                      ? 'bg-indigo-600 text-white shadow-2xs font-black'
                      : 'text-slate-600 hover:text-slate-900'
                      }`}
                  >
                    Mes Completo 100% ($ {editingRecibo.sueldoBaseMensual.toFixed(2)})
                  </button>
                </div>
              </div>

              {/* BLOQUE PRINCIPAL: MONTO A TRANSFERIR EN BOLÍVARES (PROTAGONISTA) */}
              <div className="bg-gradient-to-br from-emerald-50/90 via-teal-50/40 to-white border border-emerald-200/90 rounded-3xl p-4 sm:p-6 text-slate-900 shadow-2xs relative overflow-hidden space-y-3">
                <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
                  <div>
                    <span className="text-[11px] font-extrabold uppercase tracking-wider text-emerald-800 block mb-1">
                      Monto Total a Transferir (Bolívares - Tasa Oficial BCV)
                    </span>
                    <div className="text-3xl sm:text-4xl font-black text-emerald-700 tracking-tight">
                      Bs. {editingRecibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                    </div>
                    <div className="text-xs text-slate-600 font-bold mt-2 flex flex-wrap items-center gap-2">
                      <span>
                        Total Divisas: <strong className="text-slate-900">$ {editingRecibo.netoPagarUsd.toFixed(2)} USD</strong>
                        {editingRecibo.totalDeducciones > 0 && (
                          <span className="text-slate-500 font-semibold ml-1">
                            (${editingRecibo.totalDevengado.toFixed(2)} - ${editingRecibo.totalDeducciones.toFixed(2)})
                          </span>
                        )}
                      </span>
                      <span className="text-slate-400">•</span>
                      <span>Tasa BCV: <strong className="text-slate-900">{formatTasaBcvDisplay(editingRecibo.tasaCambio || tasaCambio)} Bs./$</strong></span>
                    </div>
                  </div>

                  {/* Selector de Fecha Real del Pago + Tasa BCV Histórica o Manual */}
                  <div className="bg-white/95 border border-emerald-200 rounded-2xl p-3 shadow-2xs w-full sm:w-auto space-y-2">
                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <span className="text-[10px] font-black text-slate-600 uppercase">Fecha real del pago</span>
                        {editingRecibo.periodoFin && editingRecibo.periodoFin <= todayIso && fechaPagoModal !== editingRecibo.periodoFin && (
                          <button
                            type="button"
                            onClick={() => void handleModalFechaPagoChange(editingRecibo.periodoFin, false)}
                            className="text-[10px] font-bold text-blue-700 hover:underline cursor-pointer"
                          >
                            Usar cierre ({isoToFechaEs(editingRecibo.periodoFin)})
                          </button>
                        )}
                      </div>
                      <input
                        type="date"
                        value={fechaPagoModal}
                        max={todayIso}
                        onChange={(e) => {
                          if (e.target.value) void handleModalFechaPagoChange(e.target.value, false);
                        }}
                        className="w-full bg-slate-50 border border-slate-300 rounded-xl px-2.5 py-1 text-xs font-bold text-slate-900 outline-none focus:border-emerald-500 cursor-pointer"
                      />
                    </div>

                    <div>
                      <span className="text-[10px] font-bold text-slate-500 uppercase block">Tasa BCV de esa fecha (Bs./$)</span>
                      <div className="flex items-center justify-end gap-1.5 mt-1">
                        <span className="text-emerald-700 text-xs font-bold">Bs.</span>
                        <input
                          type="number"
                          step="0.0001"
                          value={editingRecibo.tasaCambio || tasaCambio}
                          onChange={(e) => {
                            const newTasa = Math.max(1, Number(e.target.value) || 1);
                            const newNetoVes = Math.round(editingRecibo.netoPagarUsd * newTasa * 100) / 100;
                            setEditingRecibo({
                              ...editingRecibo,
                              tasaCambio: newTasa,
                              netoPagarVes: newNetoVes
                            });
                          }}
                          className="w-28 bg-slate-50 border border-slate-300 rounded-xl px-2 py-1 text-xs font-bold text-slate-900 text-right outline-none focus:border-emerald-500"
                        />
                        <button
                          type="button"
                          onClick={() => void handleModalFechaPagoChange(fechaPagoModal || todayIso, true)}
                          disabled={isFetchingModalBcv}
                          title="Consultar tasa oficial BCV para la fecha elegida"
                          className="p-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl cursor-pointer disabled:opacity-50"
                        >
                          <RefreshCw className={`w-3.5 h-3.5 ${isFetchingModalBcv ? 'animate-spin' : ''}`} />
                        </button>
                      </div>
                    </div>

                    {modalBcvNote && (
                      <span className="text-[10px] font-semibold text-emerald-800 block text-right">
                        {modalBcvNote}
                      </span>
                    )}
                  </div>
                </div>
              </div>

              {/* BLOQUE DE DATOS BANCARIOS DEL TRABAJADOR (PARA TRANSFERIR AL INSTANTE) */}
              {(() => {
                const empInfo = plantillaPersonal.find(p =>
                  p.nombre.toLowerCase().trim() === editingRecibo.empleadoNombre.toLowerCase().trim() ||
                  (p.cedula && editingRecibo.cedula && p.cedula.trim() === editingRecibo.cedula.trim())
                );
                const isTransfer = editingRecibo.tipoPago === 'Transferencia';
                const currentCuenta = editingRecibo.numeroCuenta || empInfo?.numeroCuenta || '';
                const copiaTexto = isTransfer
                  ? `Beneficiario: ${editingRecibo.empleadoNombre}\nCédula: ${editingRecibo.cedula}\nBanco: ${editingRecibo.banco}\nTipo de Cuenta: ${editingRecibo.tipoCuenta || empInfo?.tipoCuenta || 'Corriente'}\nCuenta (20 Dígitos): ${currentCuenta || 'No registrada'}\nMonto a Transferir: Bs. ${editingRecibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} (Ref: $ ${editingRecibo.netoPagarUsd.toFixed(2)})`
                  : `Beneficiario: ${editingRecibo.empleadoNombre}\nCédula: ${editingRecibo.cedula}\nBanco: ${editingRecibo.banco}\nMétodo: ${editingRecibo.tipoPago}\nTeléfono Pago Móvil: ${empInfo?.telefono || 'No registrado'}\nMonto a Pagar: Bs. ${editingRecibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} (Ref: $ ${editingRecibo.netoPagarUsd.toFixed(2)})`;

                return (
                  <div className="bg-slate-50 rounded-2xl border border-slate-200 p-4 space-y-3">
                    <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2">
                      <span className="text-xs font-black uppercase tracking-wider text-slate-700 flex items-center gap-1.5">
                        {isTransfer ? <Building2 className="w-4 h-4 text-blue-600" /> : <Users className="w-4 h-4 text-blue-600" />}
                        {isTransfer ? 'Datos para Transferencia Bancaria' : 'Datos Bancarios para el Pago'}
                      </span>
                      <div className="flex flex-wrap items-center gap-1.5">
                        {isTransfer && currentCuenta && (
                          <button
                            type="button"
                            onClick={() => handleCopiarCuenta(currentCuenta)}
                            className="px-2.5 py-1 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                          >
                            {copiedAccount ? <Check className="w-3.5 h-3.5 text-blue-600" /> : <Copy className="w-3.5 h-3.5 text-blue-500" />}
                            <span>{copiedAccount ? '¡Cuenta Copiada!' : 'Copiar Cuenta'}</span>
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => handleCopiarCedula(editingRecibo.cedula)}
                          className="px-2.5 py-1 bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                        >
                          {copiedCedula ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                          <span>{copiedCedula ? '¡Cédula Copiada!' : 'Copiar Cédula'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopiarMonto(editingRecibo.netoPagarVes)}
                          className="px-2.5 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-300 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                        >
                          {copiedMonto ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-emerald-600" />}
                          <span>{copiedMonto ? '¡Monto Copiado!' : 'Copiar Monto Bs.'}</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => handleCopiarDatos(copiaTexto)}
                          className="px-2.5 py-1 bg-white hover:bg-slate-100 text-slate-700 border border-slate-300 rounded-lg text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer shadow-xs"
                        >
                          {copiedData ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5 text-slate-500" />}
                          <span>{copiedData ? '¡Copiado!' : 'Copiar Todo'}</span>
                        </button>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-xs pt-1">
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200/80">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Método</span>
                        <span className="font-extrabold text-slate-800">{editingRecibo.tipoPago}</span>
                      </div>
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200/80">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Banco Receptor</span>
                        <span className="font-extrabold text-slate-800">{editingRecibo.banco}</span>
                      </div>
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200/80">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">Cédula del Titular</span>
                        <span className="font-extrabold text-slate-800">{editingRecibo.cedula}</span>
                      </div>
                      <div className="bg-white p-2.5 rounded-xl border border-slate-200/80">
                        <span className="text-[10px] font-bold uppercase text-slate-400 block">
                          {isTransfer ? 'Tipo de Cuenta' : 'Teléfono / Pago Móvil'}
                        </span>
                        <span className="font-extrabold text-slate-800">
                          {isTransfer ? (editingRecibo.tipoCuenta || empInfo?.tipoCuenta || 'Corriente') : (empInfo?.telefono || 'Consultar con empleado')}
                        </span>
                      </div>
                    </div>

                    {/* Si es Transferencia: Mostrar y permitir registrar o modificar la cuenta bancaria de 20 dígitos */}
                    {isTransfer && (
                      <div className="mt-2 bg-slate-100 rounded-xl p-3.5 border border-slate-200 text-slate-900">
                        <div className="flex flex-col sm:flex-row justify-between sm:items-center gap-2">
                          <div>
                            <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block">
                              Número de Cuenta Bancaria (20 Dígitos)
                            </span>
                            {currentCuenta && !editingInlineCuenta ? (
                              <div className="font-mono text-sm sm:text-base font-black text-slate-900 tracking-wider mt-0.5 select-all">
                                {currentCuenta}
                              </div>
                            ) : !editingInlineCuenta ? (
                              <div className="text-xs text-rose-600 font-bold mt-0.5">
                                No se ha registrado el número de cuenta de 20 dígitos
                              </div>
                            ) : null}
                          </div>

                          <div className="flex items-center gap-2">
                            {editingInlineCuenta ? (
                              <div className="flex items-center gap-1.5 w-full sm:w-auto">
                                <input
                                  type="text"
                                  maxLength={24}
                                  value={inlineCuentaVal}
                                  onChange={(e) => setInlineCuentaVal(e.target.value)}
                                  placeholder="0134-0000-00-0000000000"
                                  className="bg-white border border-slate-300 rounded-lg px-2.5 py-1 text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500 w-56 shadow-2xs"
                                  autoFocus
                                />
                                <button
                                  type="button"
                                  onClick={handleGuardarCuentaInline}
                                  className="px-2.5 py-1 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-xs font-bold transition-all cursor-pointer shadow-xs"
                                >
                                  Guardar
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingInlineCuenta(false)}
                                  className="px-2 py-1 text-slate-500 hover:text-slate-800 text-xs font-bold cursor-pointer"
                                >
                                  Cancelar
                                </button>
                              </div>
                            ) : (
                              <button
                                type="button"
                                onClick={() => {
                                  setInlineCuentaVal(currentCuenta);
                                  setEditingInlineCuenta(true);
                                }}
                                className="px-2.5 py-1 bg-white hover:bg-slate-200 text-slate-700 rounded-lg text-xs font-bold border border-slate-300 inline-flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                              >
                                <Edit3 className="w-3 h-3 text-slate-500" /> {currentCuenta ? 'Modificar Cuenta' : 'Registrar Cuenta'}
                              </button>
                            )}
                          </div>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}

              {/* BLOQUE DE COMPROBANTE: NÚMERO DE REFERENCIA Y ADJUNTAR CAPTURE (OPCIONAL) */}
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {/* 1. Referencia Bancaria (Obligatoria para transferencias / pago móvil) */}
                {(() => {
                  const isRefValida = editingRecibo.tipoPago === 'Efectivo' || (editingRecibo.referenciaPago && editingRecibo.referenciaPago.trim().length > 0);
                  const isRefRequerida = editingRecibo.tipoPago !== 'Efectivo';

                  return (
                    <div className="p-4 rounded-2xl border border-slate-200 bg-slate-50 space-y-2 transition-all">
                      <div className="flex justify-between items-center gap-2">
                        <label className="text-xs font-black uppercase text-slate-800 flex items-center gap-1">
                          <span>Número de Referencia</span>
                          {isRefRequerida && <span className="text-rose-600 font-black">*</span>}
                        </label>
                        {isRefRequerida && (
                          <span className={`text-[10px] font-bold px-2 py-0.5 rounded-full ${isRefValida
                            ? 'bg-emerald-100 text-emerald-800'
                            : 'bg-amber-100 text-amber-800'
                            }`}>
                            {isRefValida ? 'Lista' : 'Obligatoria'}
                          </span>
                        )}
                      </div>
                      <input
                        type="text"
                        required={isRefRequerida}
                        value={editingRecibo.referenciaPago || ''}
                        onChange={(e) => setEditingRecibo({ ...editingRecibo, referenciaPago: e.target.value })}
                        className="w-full bg-white border border-slate-300 focus:border-emerald-500 rounded-xl px-3.5 py-2.5 text-sm font-bold text-slate-900 outline-none shadow-xs transition-colors"
                        placeholder="Ej: 849201 (Transferencia o Pago Móvil)"
                      />
                      <p className="text-[11px] text-slate-500">
                        {isRefValida
                          ? 'Aparecerá en el recibo PDF oficial y en la notificación del trabajador.'
                          : 'Ingresa la referencia bancaria para habilitar el botón de pago.'}
                      </p>
                    </div>
                  );
                })()}

                {/* 2. Adjuntar Capture / Comprobante de Pago (Opcional) */}
                <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200 space-y-2">
                  <label className="text-xs font-black uppercase text-slate-700 block">
                    Capture / Comprobante de Pago <span className="text-slate-400 font-medium lowercase">(opcional)</span>
                  </label>

                  {editingRecibo.comprobanteBase64 || editingRecibo.comprobanteUrl ? (
                    <div className="flex items-center justify-between gap-3 bg-white p-2.5 rounded-xl border border-emerald-300 shadow-xs">
                      <div className="flex items-center gap-2.5 min-w-0">
                        <button
                          type="button"
                          onClick={() => setPreviewCaptureModal({
                            url: editingRecibo.comprobanteBase64 || editingRecibo.comprobanteUrl || '',
                            title: `Comprobante Bancario • ${editingRecibo.empleadoNombre} (${editingRecibo.numeroRecibo})`,
                            recibo: editingRecibo
                          })}
                          className="shrink-0 rounded-lg overflow-hidden border border-slate-200 hover:border-blue-400 transition-colors cursor-pointer bg-slate-50"
                          title="Ampliar capture para verificar referencia y monto"
                        >
                          <img
                            src={editingRecibo.comprobanteBase64 || editingRecibo.comprobanteUrl}
                            alt="Vista previa capture"
                            className="w-12 h-16 object-cover"
                          />
                        </button>
                        <div className="min-w-0 space-y-0.5">
                          <span className="text-xs font-bold text-slate-800 block truncate">
                            {editingRecibo.comprobanteNombre || 'Capture_Pago_Bancario.jpg'}
                          </span>
                          <span className="text-[10px] text-emerald-700 font-bold block">
                            Verifica: {editingRecibo.referenciaPago ? `Ref. ${editingRecibo.referenciaPago} • ` : ''}Bs. {(editingRecibo.netoPagarVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                          </span>
                        </div>
                      </div>

                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setPreviewCaptureModal({
                            url: editingRecibo.comprobanteBase64 || editingRecibo.comprobanteUrl || '',
                            title: `Comprobante Bancario • ${editingRecibo.empleadoNombre} (${editingRecibo.numeroRecibo})`,
                            recibo: editingRecibo
                          })}
                          className="p-1.5 hover:bg-slate-100 text-slate-600 hover:text-emerald-600 rounded-lg transition-colors cursor-pointer"
                          title="Ver capture a tamaño completo"
                        >
                          <Eye className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() => setEditingRecibo({
                            ...editingRecibo,
                            comprobanteBase64: undefined,
                            comprobanteUrl: undefined,
                            comprobanteNombre: undefined,
                            comprobanteHash: undefined
                          })}
                          className="p-1.5 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg transition-colors cursor-pointer"
                          title="Quitar comprobante"
                        >
                          <X className="w-4 h-4" />
                        </button>
                      </div>
                    </div>
                  ) : (
                    <label className="flex items-center justify-center gap-2 w-full p-2.5 bg-white border border-dashed border-slate-300 rounded-xl hover:border-emerald-500 hover:bg-emerald-50/30 transition-all cursor-pointer text-slate-600 text-xs font-bold shadow-xs">
                      <Upload className="w-4 h-4 text-emerald-600" />
                      <span>Subir Capture o Foto del Pago</span>
                      <input
                        type="file"
                        accept="image/*"
                        onChange={handleCaptureUpload}
                        className="hidden"
                      />
                    </label>
                  )}
                  <p className="text-[11px] text-slate-500">
                    El trabajador podrá previsualizarlo y descargarlo directamente desde su portal.
                  </p>
                </div>
              </div>

              {/* BLOQUE 4: ACORDEÓN DE DÍAS FALTANTES, DÍAS EXTRAS, BONOS Y DESCUENTOS */}
              {(() => {
                const sueldoMensualRef = editingRecibo.sueldoBaseMensual || editingRecibo.sueldoQuincenalBase * 2 || 0;
                const valorDiaSugerido = Math.round((sueldoMensualRef / 30) * 100) / 100;
                const resumenModal = getResumenDiasNomina(editingRecibo);
                const rowInasistencia = editingRecibo.conceptos.find(c => c.id === ID_CONCEPTO_INASISTENCIA);
                const rowDiasExtra = editingRecibo.conceptos.find(c => c.id === ID_CONCEPTO_DIAS_EXTRA);
                const baseDedAnonima = Number(editingRecibo.conceptos[0]?.deduccion || 0);

                const ajustesCards = [
                  {
                    tipo: 'inasistencia' as const,
                    titulo: 'Descontar días no laborados (Faltas)',
                    diasCount: resumenModal.diasFalta,
                    montoUsd: Number(rowInasistencia?.deduccion || 0),
                    motivoVal: motivoInasistencia,
                    zeroLabel: 'Sin faltas',
                    daySign: '',
                    montoLabel: 'Monto a descontar ($)',
                    motivoPlaceholder: 'Ej: Faltó el lunes (opcional)',
                    cardBoxCls: 'bg-rose-50/75 border-rose-200',
                    titleCls: 'text-rose-950',
                    subCls: 'text-rose-800/85',
                    minusBtnCls: 'bg-white border-rose-200 text-rose-700 hover:bg-rose-100',
                    plusBtnCls: 'bg-rose-600 hover:bg-rose-700 text-white',
                    badgeCls: 'border-rose-200 text-slate-900',
                    pillActiveCls: 'bg-rose-600 text-white border-rose-600 shadow-2xs',
                    pillIdleCls: 'bg-white text-rose-900 border-rose-200 hover:bg-rose-100/70',
                    inputBorderCls: 'border-rose-200 focus:border-rose-500 text-rose-900'
                  },
                  {
                    tipo: 'extra' as const,
                    titulo: 'Pagar días extra laborados',
                    diasCount: resumenModal.diasExtra,
                    montoUsd: Number(rowDiasExtra?.devengado || 0),
                    motivoVal: motivoDiasExtra,
                    zeroLabel: 'Sin extras',
                    daySign: '+',
                    montoLabel: 'Monto a sumar ($)',
                    motivoPlaceholder: 'Ej: Sábado / guardia (opcional)',
                    cardBoxCls: 'bg-emerald-50/70 border-emerald-200',
                    titleCls: 'text-emerald-950',
                    subCls: 'text-emerald-800/85',
                    minusBtnCls: 'bg-white border-emerald-200 text-emerald-700 hover:bg-emerald-100',
                    plusBtnCls: 'bg-emerald-600 hover:bg-emerald-700 text-white',
                    badgeCls: 'border-emerald-200 text-slate-900',
                    pillActiveCls: 'bg-emerald-600 text-white border-emerald-600 shadow-2xs',
                    pillIdleCls: 'bg-white text-emerald-900 border-emerald-200 hover:bg-emerald-100/70',
                    inputBorderCls: 'border-emerald-200 focus:border-emerald-500 text-emerald-900'
                  }
                ];

                return (
                  <div className="border border-slate-200 rounded-2xl overflow-hidden bg-white shadow-xs">
                    <button
                      type="button"
                      onClick={() => setShowConceptosAccordion(!showConceptosAccordion)}
                      className="w-full p-3.5 bg-slate-50 hover:bg-slate-100 flex items-center justify-between gap-2 text-left transition-colors cursor-pointer"
                    >
                      <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                        <Edit3 className="w-4 h-4 text-blue-600 shrink-0" />
                        <span className="text-xs font-black uppercase tracking-wider text-slate-700 text-left">
                          Días faltantes, extras, bonos o descuentos
                        </span>
                        {resumenModal.diasFalta > 0 && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-rose-100 text-rose-700">
                            {resumenModal.diasFalta} {resumenModal.diasFalta === 1 ? 'falta' : 'faltas'} (-${Number(rowInasistencia?.deduccion || 0).toFixed(2)})
                          </span>
                        )}
                        {resumenModal.diasExtra > 0 && (
                          <span className="px-2 py-0.5 rounded-md text-[10px] font-bold bg-emerald-100 text-emerald-700">
                            +{resumenModal.diasExtra} {resumenModal.diasExtra === 1 ? 'extra' : 'extras'} (+${Number(rowDiasExtra?.devengado || 0).toFixed(2)})
                          </span>
                        )}
                        {resumenModal.diasFalta === 0 && resumenModal.diasExtra === 0 && (
                          <span className={`px-2 py-0.5 rounded-md text-[10px] font-bold shrink-0 ${editingRecibo.totalDeducciones > 0 ? 'bg-rose-100 text-rose-700' : 'bg-slate-200 text-slate-600'}`}>
                            {editingRecibo.totalDeducciones > 0
                              ? `-$${editingRecibo.totalDeducciones.toFixed(2)}`
                              : `${resumenModal.diasEfectivos} días • Opcional`}
                          </span>
                        )}
                      </div>
                      {showConceptosAccordion ? (
                        <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />
                      )}
                    </button>

                    {showConceptosAccordion && (
                      <div className="p-3.5 sm:p-4 space-y-4 border-t border-slate-200 animate-in fade-in duration-150">
                        {/* Aviso de migración si un recibo anterior tenía deducción directa sin nombre en Sueldo Base */}
                        {baseDedAnonima > 0 && (
                          <div className="bg-amber-50 border border-amber-300 rounded-2xl p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
                            <p className="text-[11px] text-amber-950 font-semibold leading-snug">
                              Este recibo tiene una deducción de <strong>$ {baseDedAnonima.toFixed(2)}</strong> anotada directo sobre el sueldo sin especificar el día no laborado.
                            </p>
                            <button
                              type="button"
                              onClick={handleConvertirDeduccionBaseAInasistencia}
                              className="px-3 py-1.5 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-[11px] font-black shrink-0 cursor-pointer transition-colors shadow-xs"
                            >
                              Especificar como 1 falta (-${baseDedAnonima.toFixed(2)})
                            </button>
                          </div>
                        )}

                        {/* Tarjetas de Ajuste por Días No Laborados (Faltas) y Días Extras */}
                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          {ajustesCards.map((card) => (
                            <div key={card.tipo} className={`border rounded-2xl p-3 space-y-2.5 ${card.cardBoxCls}`}>
                              <div className="flex items-start justify-between gap-2">
                                <div className="min-w-0">
                                  <span className={`text-xs font-black block leading-tight ${card.titleCls}`}>
                                    {card.titulo}
                                  </span>
                                  <span className={`text-[10px] font-medium block mt-0.5 ${card.subCls}`}>
                                    {sueldoMensualRef > 0
                                      ? `Sugerido (÷30): $${valorDiaSugerido.toFixed(2)}/día • monto editable`
                                      : 'Indica días y monto en USD'}
                                  </span>
                                </div>

                                <div className="flex items-center gap-1 shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => aplicarAjusteDias(card.tipo, card.diasCount - 1)}
                                    disabled={card.diasCount <= 0}
                                    className={`w-7 h-7 rounded-lg border font-black flex items-center justify-center disabled:opacity-40 cursor-pointer ${card.minusBtnCls}`}
                                  >
                                    <Minus className="w-3.5 h-3.5" />
                                  </button>
                                  <span className={`min-w-[60px] text-center px-2 py-1 rounded-lg bg-white border text-[11px] font-black ${card.badgeCls}`}>
                                    {card.diasCount} {card.diasCount === 1 ? 'día' : 'días'}
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => aplicarAjusteDias(card.tipo, card.diasCount + 1)}
                                    className={`w-7 h-7 rounded-lg font-black flex items-center justify-center shadow-xs cursor-pointer ${card.plusBtnCls}`}
                                  >
                                    <Plus className="w-3.5 h-3.5" />
                                  </button>
                                </div>
                              </div>

                              <div className="flex flex-wrap gap-1.5">
                                {[0, 1, 2, 3].map((d) => {
                                  const isSel = card.diasCount === d;
                                  return (
                                    <button
                                      key={d}
                                      type="button"
                                      onClick={() => aplicarAjusteDias(card.tipo, d)}
                                      className={`px-2 py-1 rounded-lg text-[11px] font-bold border transition-all cursor-pointer ${isSel ? card.pillActiveCls : card.pillIdleCls}`}
                                    >
                                      {d === 0 ? card.zeroLabel : `${card.daySign}${d} ${d === 1 ? 'día' : 'días'}`}
                                    </button>
                                  );
                                })}
                              </div>

                              <div className="grid grid-cols-2 gap-2 pt-0.5">
                                <div>
                                  <label className={`text-[10px] font-bold block mb-0.5 ${card.subCls}`}>
                                    {card.montoLabel}
                                  </label>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min="0"
                                    value={card.montoUsd ? card.montoUsd : ''}
                                    onChange={(e) => {
                                      const val = Math.max(0, Number(e.target.value) || 0);
                                      const targetDias = card.diasCount > 0 ? card.diasCount : (val > 0 ? 1 : 0);
                                      aplicarAjusteDias(card.tipo, targetDias, val);
                                    }}
                                    placeholder={valorDiaSugerido > 0 ? valorDiaSugerido.toFixed(2) : '0.00'}
                                    className={`w-full bg-white border rounded-lg px-2.5 py-1.5 text-xs font-black text-right outline-none ${card.inputBorderCls}`}
                                  />
                                </div>
                                <div>
                                  <label className={`text-[10px] font-bold block mb-0.5 ${card.subCls}`}>
                                    Motivo (opcional)
                                  </label>
                                  <input
                                    type="text"
                                    maxLength={45}
                                    value={card.motivoVal}
                                    onChange={(e) => {
                                      const newMotivo = e.target.value;
                                      if (card.diasCount > 0) {
                                        aplicarAjusteDias(card.tipo, card.diasCount, card.montoUsd, newMotivo);
                                      } else if (card.tipo === 'inasistencia') {
                                        setMotivoInasistencia(newMotivo);
                                      } else {
                                        setMotivoDiasExtra(newMotivo);
                                      }
                                    }}
                                    placeholder={card.motivoPlaceholder}
                                    className={`w-full bg-white border rounded-lg px-2 py-1.5 text-[11px] font-semibold outline-none ${card.inputBorderCls}`}
                                  />
                                </div>
                              </div>
                            </div>
                          ))}
                        </div>

                        {/* Bonos o descuentos personalizados adicionales */}
                        {(() => {
                          const customRows = editingRecibo.conceptos
                            .map((concepto, idx) => ({ concepto, idx }))
                            .filter(({ concepto, idx }) =>
                              idx > 0 &&
                              concepto.id !== ID_CONCEPTO_INASISTENCIA &&
                              concepto.id !== ID_CONCEPTO_DIAS_EXTRA
                            );

                          return (
                            <div className="space-y-2.5 pt-1 border-t border-slate-100">
                              <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2">
                                <span className="text-[11px] font-bold text-slate-500">
                                  Bonos o descuentos adicionales (opcional)
                                </span>
                                <div className="grid grid-cols-2 sm:flex gap-1.5 w-full sm:w-auto shrink-0">
                                  <button
                                    type="button"
                                    onClick={() => handleAddConcepto('bono')}
                                    className="justify-center px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer"
                                  >
                                    <Plus className="w-3.5 h-3.5" /> Bono (+$)
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => handleAddConcepto('descuento')}
                                    className="justify-center px-2.5 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold flex items-center gap-1 transition-all cursor-pointer"
                                  >
                                    <Minus className="w-3.5 h-3.5" /> Otro Descuento (-$)
                                  </button>
                                </div>
                              </div>

                              {customRows.length > 0 && (
                                <div className="space-y-2">
                                  {customRows.map(({ concepto, idx }) => {
                                    const isDescuento =
                                      (concepto.deduccion || 0) > 0 ||
                                      ((concepto.devengado || 0) === 0 && /descuento|pr[eé]stamo|adelanto|deduc/i.test(concepto.concepto || ''));
                                    return (
                                      <div
                                        key={concepto.id || idx}
                                        className={`flex flex-col sm:flex-row sm:items-center gap-2 p-2.5 rounded-xl border text-xs ${isDescuento ? 'bg-rose-50/50 border-rose-200' : 'bg-emerald-50/50 border-emerald-200'}`}
                                      >
                                        <input
                                          type="text"
                                          value={concepto.concepto}
                                          onChange={(e) => handleConceptoChange(idx, 'concepto', e.target.value)}
                                          placeholder={isDescuento ? 'Descripción del descuento' : 'Descripción del bono'}
                                          className="flex-1 min-w-0 bg-white border border-slate-200 rounded-lg px-2.5 py-1.5 text-xs font-bold text-slate-800 outline-none focus:border-blue-500"
                                        />
                                        <div className="flex items-center gap-2 shrink-0 justify-end">
                                          <div className="flex items-center gap-1">
                                            <span className={`text-[11px] font-black ${isDescuento ? 'text-rose-700' : 'text-emerald-700'}`}>
                                              {isDescuento ? '-$' : '+$'}
                                            </span>
                                            <input
                                              type="number"
                                              step="0.01"
                                              min="0"
                                              value={isDescuento ? (concepto.deduccion ?? '') : (concepto.devengado ?? '')}
                                              onChange={(e) => handleConceptoChange(idx, isDescuento ? 'deduccion' : 'devengado', e.target.value)}
                                              placeholder="0.00"
                                              className={`w-24 bg-white border rounded-lg px-2 py-1 text-xs font-bold text-right outline-none ${isDescuento ? 'border-rose-200 text-rose-700 focus:border-rose-500' : 'border-emerald-200 text-emerald-700 focus:border-emerald-500'}`}
                                            />
                                          </div>
                                          <button
                                            type="button"
                                            onClick={() => handleRemoveConcepto(idx)}
                                            className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer"
                                            title="Quitar"
                                          >
                                            <X className="w-4 h-4" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  })}
                                </div>
                              )}
                            </div>
                          );
                        })()}
                      </div>
                    )}
                  </div>
                );
              })()}
            </div>

            {/* Modal Footer (Optimizado para Pantallas de iPhone y Escritorio) */}
            <div className="bg-slate-50 p-3 sm:p-4 sm:px-6 border-t border-slate-200 flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-2 sm:gap-3 shrink-0">
              <div className="grid grid-cols-2 sm:flex flex-wrap items-center gap-2">
                <label className="flex items-center justify-center sm:justify-start gap-1.5 cursor-pointer select-none px-2.5 py-1.5 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 transition-colors">
                  <input
                    type="checkbox"
                    checked={autoOpenWhatsApp}
                    onChange={(e) => setAutoOpenWhatsApp(e.target.checked)}
                    className="w-4 h-4 rounded text-emerald-600 focus:ring-emerald-500 border-slate-300 cursor-pointer shrink-0"
                  />
                  <span className="text-[11px] font-bold text-emerald-800 flex items-center gap-1 truncate">
                    <MessageCircle className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                    <span className="truncate">Abrir WhatsApp</span>
                  </span>
                </label>

                <label className="flex items-center justify-center sm:justify-start gap-1.5 cursor-pointer select-none px-2.5 py-1.5 rounded-xl bg-sky-50 border border-sky-200 hover:bg-sky-100 transition-colors">
                  <input
                    type="checkbox"
                    checked={autoSendEmail}
                    onChange={(e) => setAutoSendEmail(e.target.checked)}
                    className="w-4 h-4 rounded text-sky-600 focus:ring-sky-500 border-slate-300 cursor-pointer shrink-0"
                  />
                  <span className="text-[11px] font-bold text-sky-800 flex items-center gap-1 truncate">
                    <Mail className="w-3.5 h-3.5 text-sky-600 shrink-0" />
                    <span className="truncate">Enviar PDF correo</span>
                  </span>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
                <div className="grid grid-cols-2 sm:flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditingRecibo(null)}
                    className="px-3.5 py-2.5 rounded-xl bg-white border border-slate-200 text-slate-600 hover:bg-slate-100 font-bold text-xs transition-colors cursor-pointer text-center"
                  >
                    Cancelar
                  </button>
                  <button
                    type="button"
                    onClick={handleSaveBorrador}
                    disabled={isSaving}
                    className="px-3.5 py-2.5 bg-slate-200 hover:bg-slate-300 text-slate-800 rounded-xl font-bold text-xs transition-colors cursor-pointer disabled:opacity-50 text-center"
                  >
                    Guardar Borrador
                  </button>
                </div>

                {(() => {
                  const isRefValida = editingRecibo.tipoPago === 'Efectivo' || (editingRecibo.referenciaPago && editingRecibo.referenciaPago.trim().length > 0);

                  return (
                    <button
                      type="button"
                      onClick={() => handleEmitirYMarcarPagado(editingRecibo)}
                      disabled={isSaving || !isRefValida}
                      className={`w-full sm:w-auto px-5 py-3 rounded-xl font-black text-xs flex items-center justify-center gap-2 transition-all shadow-md active:scale-95 ${isRefValida && !isSaving
                        ? 'bg-emerald-600 hover:bg-emerald-700 text-white shadow-emerald-600/30 cursor-pointer'
                        : 'bg-slate-300 text-slate-500 cursor-not-allowed opacity-80 shadow-none'
                        }`}
                    >
                      <CheckCheck className="w-4 h-4 shrink-0" />
                      <span>
                        {!isRefValida
                          ? 'Falta Nº de Referencia para Emitir'
                          : editingRecibo.estado === 'pagado'
                            ? 'Guardar Corrección & Descargar PDF'
                            : 'Confirmar Pago & Descargar Recibo PDF'}
                      </span>
                    </button>
                  );
                })()}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Previsualización de Capture de Jefatura */}
      {previewCaptureModal && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white border border-blue-200 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl shadow-blue-950/25 flex flex-col max-h-[92dvh] sm:max-h-[90vh]">
            <div className="p-4 px-5 sm:px-6 border-b border-blue-800/60 flex items-center justify-between gap-3 text-white bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] shrink-0">
              <div className="flex items-center gap-2 min-w-0">
                <ImageIcon className="w-5 h-5 text-sky-200 shrink-0" />
                <h3 className="font-extrabold text-sm sm:text-base truncate text-white">{previewCaptureModal.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCaptureModal(null)}
                className="p-1.5 bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl text-white transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            {previewCaptureModal.recibo && (
              <div className="px-4 sm:px-6 py-2.5 bg-blue-50/90 border-b border-blue-100 flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-700 shrink-0">
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                  <span>
                    Banco: <strong className="text-slate-900">{previewCaptureModal.recibo.banco || previewCaptureModal.recibo.tipoPago}</strong>
                  </span>
                  <span>
                    Ref. esperada: <strong className="font-mono text-blue-900">{previewCaptureModal.recibo.referenciaPago || 'Sin ref.'}</strong>
                  </span>
                </div>
                <span className="font-extrabold text-emerald-700">
                  Bs. {(previewCaptureModal.recibo.netoPagarVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2 })} (Ref. $ {(previewCaptureModal.recibo.netoPagarUsd || 0).toFixed(2)})
                </span>
              </div>
            )}
            <div className="p-4 flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col items-center bg-slate-50 gap-3">
              {previewCaptureModal.justUploaded && (
                <div className="w-full p-3 rounded-2xl bg-emerald-50 border border-emerald-200 text-xs text-emerald-900 font-semibold flex items-center gap-2 shrink-0">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Capture cargado y guardado en el recibo. Si deseas enviárselo al trabajador junto con su PDF, usa el botón de correo abajo.</span>
                </div>
              )}
              <img
                src={previewCaptureModal.url}
                alt="Capture de pago bancario"
                className="my-auto max-w-full max-h-[60vh] object-contain rounded-2xl border border-slate-200 shadow-md"
              />
            </div>
            <div className="p-3 px-4 sm:px-5 border-t border-slate-200 flex flex-wrap items-center justify-end gap-2 bg-slate-50 shrink-0">
              {previewCaptureModal.recibo && (
                <>
                  <label className="px-3 py-2 bg-white border border-slate-300 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer whitespace-nowrap">
                    <Upload className="w-3.5 h-3.5 text-amber-600" />
                    <span>Cambiar Capture</span>
                    <input
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const nextFile = e.target.files?.[0];
                        e.target.value = '';
                        if (nextFile && previewCaptureModal.recibo) {
                          void handleAdjuntarCaptureRecibo(previewCaptureModal.recibo, nextFile);
                        }
                      }}
                      className="hidden"
                    />
                  </label>
                  <button
                    type="button"
                    onClick={() => previewCaptureModal.recibo && handleEnviarEmail(previewCaptureModal.recibo)}
                    disabled={sendingEmailId === previewCaptureModal.recibo.id}
                    className="px-3.5 py-2 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-sm cursor-pointer disabled:opacity-60 whitespace-nowrap"
                  >
                    {sendingEmailId === previewCaptureModal.recibo.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
                    <span>Enviar PDF + Capture</span>
                  </button>
                </>
              )}
              <a
                href={previewCaptureModal.url}
                download={
                  previewCaptureModal.recibo?.numeroRecibo
                    ? `Comprobante_${previewCaptureModal.recibo.numeroRecibo}.jpg`
                    : 'Comprobante_Pago.jpg'
                }
                className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-sm cursor-pointer whitespace-nowrap"
              >
                <Download className="w-4 h-4" /> Descargar
              </a>
              <button
                type="button"
                onClick={() => setPreviewCaptureModal(null)}
                className="px-3.5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer whitespace-nowrap"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Agregar / Editar Trabajador en Plantilla */}
      {workerModalOpen && (
        <div className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div
            className="bg-white rounded-3xl shadow-2xl shadow-blue-950/25 border border-blue-200 w-full max-w-lg max-h-[92dvh] overflow-hidden flex flex-col animate-in zoom-in-95 duration-200"
            role="dialog"
            aria-modal="true"
          >
            {/* Header */}
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-4 sm:p-5 flex items-center justify-between border-b border-blue-800/60 shrink-0">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-white">
                  <UserPlus className="w-5 h-5 text-sky-200" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">
                    {editingWorker ? 'Editar Ficha del Trabajador' : 'Agregar Trabajador a Nómina'}
                  </h3>
                  <p className="text-xs text-blue-100/85">
                    {editingWorker ? 'Modifica los datos contractuales y bancarios' : 'Registra un miembro del despacho para liquidar su nómina'}
                  </p>
                </div>
              </div>
              <button
                onClick={() => setWorkerModalOpen(false)}
                className="p-2 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Formulario */}
            <form onSubmit={handleGuardarTrabajador} className="flex flex-col flex-1 min-h-0">
              <div className="p-5 sm:p-6 space-y-4 flex-1 min-h-0 overflow-y-auto overscroll-contain">
                {/* Nombre Completo */}
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Nombre Completo *
                  </label>
                  <input
                    type="text"
                    required
                    value={workerForm.nombre}
                    onChange={(e) => setWorkerForm({ ...workerForm, nombre: e.target.value })}
                    placeholder="Ej: María Pérez"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 focus:bg-white transition-all"
                  />
                </div>

                {/* Cédula y Cargo */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  <div>
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                      Cédula de Identidad *
                    </label>
                    <input
                      type="text"
                      required
                      value={workerForm.cedula}
                      onChange={(e) => setWorkerForm({ ...workerForm, cedula: e.target.value })}
                      placeholder="Ej: V-12.338.408"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 focus:bg-white transition-all"
                    />
                  </div>
                  <div>
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                      Cargo / Puesto
                    </label>
                    <input
                      type="text"
                      value={workerForm.cargo}
                      onChange={(e) => setWorkerForm({ ...workerForm, cargo: e.target.value })}
                      placeholder="Ej: Abogada Asociada, Asistente"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 focus:bg-white transition-all"
                    />
                  </div>
                </div>

                {/* Estado Laboral: Activo en Nómina vs Retirado */}
                <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3 space-y-2.5">
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block">
                    Estado en el Despacho
                  </label>
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setWorkerForm({ ...workerForm, estadoLaboral: 'activo' })}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${workerForm.estadoLaboral !== 'retirado'
                        ? 'bg-emerald-600 text-white border-emerald-600 shadow-xs font-black'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                    >
                      Activo en Nómina
                    </button>
                    <button
                      type="button"
                      onClick={() => setWorkerForm({
                        ...workerForm,
                        estadoLaboral: 'retirado',
                        fechaEgreso: workerForm.fechaEgreso || todayIso,
                        motivoEgreso: workerForm.motivoEgreso || 'Renuncia voluntaria'
                      })}
                      className={`py-2 px-3 rounded-xl text-xs font-bold border transition-all cursor-pointer ${workerForm.estadoLaboral === 'retirado'
                        ? 'bg-amber-600 text-white border-amber-600 shadow-xs font-black'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-100'
                        }`}
                    >
                      Retirado / Renunció
                    </button>
                  </div>
                  {workerForm.estadoLaboral === 'retirado' && (
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 block mb-1">Fecha de Salida</label>
                        <input
                          type="date"
                          value={workerForm.fechaEgreso}
                          onChange={(e) => setWorkerForm({ ...workerForm, fechaEgreso: e.target.value })}
                          className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-amber-500"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-600 block mb-1">Motivo</label>
                        <input
                          type="text"
                          value={workerForm.motivoEgreso}
                          onChange={(e) => setWorkerForm({ ...workerForm, motivoEgreso: e.target.value })}
                          placeholder="Ej: Renuncia voluntaria"
                          className="w-full bg-white border border-slate-200 rounded-xl px-3 py-1.5 text-xs font-semibold text-slate-900 outline-none focus:border-amber-500"
                        />
                      </div>
                    </div>
                  )}
                </div>

                {/* Modalidad y Frecuencia de Cobro */}
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1.5">
                    Frecuencia de Pago y Liquidación
                  </label>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                    <button
                      type="button"
                      onClick={() => setWorkerForm({ ...workerForm, frecuenciaPago: 'quincenal' })}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${workerForm.frecuenciaPago !== 'mensual_ultimo'
                        ? 'border-blue-500 bg-blue-50/80 text-blue-950 ring-2 ring-blue-500/20'
                        : 'border-slate-200 bg-slate-50/60 text-slate-600 hover:bg-slate-100/70'
                        }`}
                    >
                      <span className="text-xs font-bold flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${workerForm.frecuenciaPago !== 'mensual_ultimo' ? 'bg-blue-600' : 'bg-slate-300'}`}></span>
                        Quincenal (15 y Último)
                      </span>
                      <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                        Cobra 50% cada quincena ($ {((Number(workerForm.sueldoMensual) || 0) / 2).toFixed(2)})
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setWorkerForm({ ...workerForm, frecuenciaPago: 'mensual_ultimo' })}
                      className={`p-3 rounded-xl border text-left transition-all cursor-pointer ${workerForm.frecuenciaPago === 'mensual_ultimo'
                        ? 'border-indigo-500 bg-indigo-50/80 text-indigo-950 ring-2 ring-indigo-500/20'
                        : 'border-slate-200 bg-slate-50/60 text-slate-600 hover:bg-slate-100/70'
                        }`}
                    >
                      <span className="text-xs font-bold flex items-center gap-1.5">
                        <span className={`w-2 h-2 rounded-full ${workerForm.frecuenciaPago === 'mensual_ultimo' ? 'bg-indigo-600' : 'bg-slate-300'}`}></span>
                        Un Solo Pago (El Último)
                      </span>
                      <span className="text-[10px] text-slate-500 font-medium block mt-0.5">
                        Cobra 100% a fin de mes ($ {(Number(workerForm.sueldoMensual) || 0).toFixed(2)})
                      </span>
                    </button>
                  </div>
                </div>

                {/* Sueldo Mensual Base */}
                <div className="bg-emerald-50/60 border border-emerald-200/80 rounded-2xl p-4">
                  <div className="flex justify-between items-center mb-1.5">
                    <label className="text-xs font-extrabold uppercase tracking-wider text-emerald-900">
                      Sueldo Base Mensual ($ USD) *
                    </label>
                    <span className="text-[11px] font-bold text-emerald-700">
                      {workerForm.frecuenciaPago === 'mensual_ultimo'
                        ? `Pago único a fin de mes: $ ${(Number(workerForm.sueldoMensual) || 0).toFixed(2)}`
                        : `Quincenal: $ ${((Number(workerForm.sueldoMensual) || 0) / 2).toFixed(2)}`
                      }
                    </span>
                  </div>
                  <div className="relative">
                    <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-emerald-600 font-extrabold text-sm">$</span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      required
                      value={workerForm.sueldoMensual || ''}
                      onChange={(e) => setWorkerForm({ ...workerForm, sueldoMensual: Number(e.target.value) || 0 })}
                      placeholder="200.00"
                      className="w-full bg-white border border-emerald-300 rounded-xl pl-8 pr-4 py-2.5 text-sm font-black text-emerald-800 outline-none focus:ring-2 focus:ring-emerald-500/20"
                    />
                  </div>
                  <span className="text-[11px] text-emerald-700/80 mt-1 block">
                    {workerForm.frecuenciaPago === 'mensual_ultimo'
                      ? 'Este trabajador cobra la totalidad mensual en un solo pago a fin de mes (16 al último día). En la primera quincena no acumula cobro.'
                      : `En cada quincena se calculará automáticamente el 50% de este sueldo base ($ ${((Number(workerForm.sueldoMensual) || 0) / 2).toFixed(2)}).`
                    }
                  </span>
                </div>

                {/* Método de Pago */}
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Método de Pago Principal *
                  </label>
                  <select
                    value={workerForm.tipoPago}
                    onChange={(e) => setWorkerForm({ ...workerForm, tipoPago: e.target.value as any })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="Transferencia">Transferencia Bancaria (Cuenta 20 Dígitos)</option>
                    <option value="Pago Móvil">Pago Móvil (Teléfono + Cédula)</option>
                    <option value="Efectivo">Efectivo en Dólares ($ USD)</option>
                    <option value="Zelle">Zelle</option>
                    <option value="Otro">Otro Método</option>
                  </select>
                </div>

                {/* DETALLE SEGÚN MÉTODO: TRANSFERENCIA BANCARIA */}
                {workerForm.tipoPago === 'Transferencia' && (
                  <div className="bg-blue-50/80 border border-blue-200 rounded-2xl p-4 space-y-3 animate-in fade-in duration-200">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black uppercase tracking-wider text-blue-900 flex items-center gap-1.5">
                        <Building2 className="w-4 h-4 text-blue-600" /> Datos de Transferencia Bancaria
                      </span>
                      <span className={`text-[10px] font-mono font-bold px-2 py-0.5 rounded-md ${workerForm.numeroCuenta.replace(/\D/g, '').length === 20
                        ? 'bg-emerald-100 text-emerald-800'
                        : 'bg-slate-100 text-slate-700'
                        }`}>
                        {workerForm.numeroCuenta.replace(/\D/g, '').length}/20 dígitos {workerForm.numeroCuenta.replace(/\D/g, '').length === 20 ? '' : ''}
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">
                          Banco Receptor *
                        </label>
                        <input
                          type="text"
                          required
                          value={workerForm.banco}
                          onChange={(e) => setWorkerForm({ ...workerForm, banco: e.target.value })}
                          placeholder="Ej: Banesco, Mercantil, Venezuela"
                          className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900 outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">
                          Tipo de Cuenta *
                        </label>
                        <select
                          value={workerForm.tipoCuenta}
                          onChange={(e) => setWorkerForm({ ...workerForm, tipoCuenta: e.target.value as any })}
                          className="w-full bg-white border border-blue-200 rounded-xl px-3 py-2 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 cursor-pointer"
                        >
                          <option value="Corriente">Corriente</option>
                          <option value="Ahorro">Ahorro</option>
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">
                          Cédula del Titular *
                        </label>
                        <input
                          type="text"
                          required
                          value={workerForm.cedula}
                          onChange={(e) => setWorkerForm({ ...workerForm, cedula: e.target.value })}
                          placeholder="Ej: V-12.338.408"
                          className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900 outline-none focus:border-blue-500"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">
                        Número de Cuenta Bancaria (20 Dígitos) *
                      </label>
                      <input
                        type="text"
                        maxLength={24}
                        value={workerForm.numeroCuenta}
                        onChange={(e) => setWorkerForm({ ...workerForm, numeroCuenta: e.target.value })}
                        placeholder="Ej: 0134-0000-00-0000000000 (20 dígitos)"
                        className="w-full bg-white border border-blue-200 rounded-xl px-3.5 py-2.5 text-xs font-mono font-black text-slate-900 tracking-wider outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                      />
                      <span className="text-[10px] text-slate-500 mt-1 block">
                        Este número se mostrará en el Centro de Pagos con un botón de 1 clic para copiarlo y pegarlo directamente en el portal del banco.
                      </span>
                    </div>
                  </div>
                )}

                {/* DETALLE SEGÚN MÉTODO: PAGO MÓVIL */}
                {workerForm.tipoPago === 'Pago Móvil' && (
                  <div className="bg-emerald-50/80 border border-emerald-200 rounded-2xl p-4 space-y-3 animate-in fade-in duration-200">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-black uppercase tracking-wider text-emerald-900 flex items-center gap-1.5">
                        <Smartphone className="w-4 h-4 text-emerald-600" /> Datos de Pago Móvil
                      </span>
                      <span className="text-[10px] font-bold text-emerald-700 bg-emerald-100 px-2 py-0.5 rounded-full">
                        Cédula + Teléfono
                      </span>
                    </div>

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">
                          Banco Receptor *
                        </label>
                        <input
                          type="text"
                          required
                          value={workerForm.banco}
                          onChange={(e) => setWorkerForm({ ...workerForm, banco: e.target.value })}
                          placeholder="Ej: Banesco, Venezuela, Mercantil"
                          className="w-full bg-white border border-emerald-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-500"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">
                          Teléfono Pago Móvil *
                        </label>
                        <input
                          type="text"
                          value={workerForm.telefono}
                          onChange={(e) => setWorkerForm({ ...workerForm, telefono: e.target.value })}
                          placeholder="0414-1234567"
                          className="w-full bg-white border border-emerald-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900 outline-none focus:border-emerald-500"
                        />
                      </div>
                    </div>
                  </div>
                )}

                {/* OTROS MÉTODOS (EFECTIVO / ZELLE / OTRO) */}
                {workerForm.tipoPago !== 'Transferencia' && workerForm.tipoPago !== 'Pago Móvil' && (
                  <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3 animate-in fade-in duration-200">
                    <div>
                      <label className="text-[11px] font-bold uppercase text-slate-700 block mb-1">
                        Banco / Plataforma / Detalles
                      </label>
                      <input
                        type="text"
                        value={workerForm.banco}
                        onChange={(e) => setWorkerForm({ ...workerForm, banco: e.target.value })}
                        placeholder={workerForm.tipoPago === 'Zelle' ? 'Correo o teléfono Zelle' : 'Detalles de entrega'}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3.5 py-2 text-xs font-bold text-slate-900 outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>
                )}

                {/* Teléfono y Correo de Contacto General */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                  {workerForm.tipoPago !== 'Pago Móvil' && (
                    <div>
                      <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                        Teléfono de Contacto (Opcional)
                      </label>
                      <input
                        type="text"
                        value={workerForm.telefono}
                        onChange={(e) => setWorkerForm({ ...workerForm, telefono: e.target.value })}
                        placeholder="0414-1234567"
                        className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-900 outline-none focus:border-blue-500"
                      />
                    </div>
                  )}
                  <div className={workerForm.tipoPago === 'Pago Móvil' ? 'sm:col-span-2' : ''}>
                    <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                      Correo Electrónico (Para envío de recibos / avisos)
                    </label>
                    <input
                      type="email"
                      value={workerForm.email}
                      onChange={(e) => setWorkerForm({ ...workerForm, email: e.target.value })}
                      placeholder="empleado@gmail.com"
                      className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-900 outline-none focus:border-blue-500"
                    />
                  </div>
                </div>
              </div>

              {/* Modal Footer */}
              <div className="bg-slate-50 p-3.5 sm:p-4 border-t border-slate-200 flex flex-wrap justify-between items-center gap-2.5 shrink-0">
                {editingWorker && editingWorker.estadoLaboral !== 'retirado' ? (
                  <button
                    type="button"
                    onClick={() => {
                      const emp = editingWorker;
                      setWorkerModalOpen(false);
                      handleQuitarTrabajador(emp);
                    }}
                    className="px-3.5 py-2.5 rounded-xl text-amber-700 hover:bg-amber-100 hover:text-amber-800 font-bold text-xs flex items-center gap-1.5 transition-colors cursor-pointer border border-amber-200 bg-amber-50/70"
                    title="Pasar a Expedientes -> Retirados conservando documentos y pagos"
                  >
                    <UserMinus className="w-3.5 h-3.5" />
                    <span>Pasar a Retirados</span>
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setWorkerModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl text-slate-600 hover:bg-slate-200 font-bold text-xs transition-colors cursor-pointer"
                  >
                    Cancelar
                  </button>
                )}
                <div className="flex items-center gap-2">
                  {editingWorker && editingWorker.estadoLaboral !== 'retirado' && (
                    <button
                      type="button"
                      onClick={() => setWorkerModalOpen(false)}
                      className="px-4 py-2.5 rounded-xl text-slate-600 hover:bg-slate-200 font-bold text-xs transition-colors cursor-pointer"
                    >
                      Cancelar
                    </button>
                  )}
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-xs shadow-lg shadow-blue-600/30 flex items-center gap-2 transition-all cursor-pointer"
                  >
                    <UserPlus className="w-4 h-4" /> {editingWorker ? 'Actualizar Ficha' : 'Guardar e Incorporar'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Envío de Notificación Inmediata por WhatsApp / Correo */}
      {notificacionModal && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setNotificacionModal(null);
          }}
          className="fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200"
        >
          <div className="bg-white border border-blue-200 rounded-3xl max-w-md w-full max-h-[92dvh] sm:max-h-[90vh] flex flex-col shadow-2xl shadow-blue-950/25 overflow-hidden animate-in zoom-in-95 duration-200">
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-4 sm:p-5 flex justify-between items-center border-b border-blue-800/60 shrink-0">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-emerald-500/20 text-emerald-200 border border-emerald-300/40 flex items-center justify-center shrink-0">
                  <CheckCheck className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-sm sm:text-base text-white">Pago Emitido Exitosamente</h3>
                  <p className="text-[11px] text-blue-100/85">Recibo oficial generado en PDF</p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setNotificacionModal(null)}
                className="p-1.5 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-lg transition-colors cursor-pointer shrink-0"
                title="Cerrar ventana"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-3.5 sm:p-4">
                <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Trabajador Acreditado</span>
                <div className="font-extrabold text-slate-900 text-base mt-0.5">{notificacionModal.empleadoNombre}</div>
                <div className="flex justify-between items-center mt-2.5 pt-2.5 border-t border-slate-200/80">
                  <div>
                    <span className="text-[10px] text-slate-500 block uppercase font-bold">Monto Liquidado</span>
                    <span className="text-lg font-black text-emerald-600">
                      Bs. {notificacionModal.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                    </span>
                  </div>
                  <div className="text-right">
                    <span className="text-[10px] text-slate-500 block uppercase font-bold">Ref. USD</span>
                    <span className="text-sm font-bold text-slate-800">$ {notificacionModal.netoPagarUsd.toFixed(2)}</span>
                  </div>
                </div>
                {notificacionModal.referenciaPago && (
                  <div className="mt-2 text-[11px] font-mono text-slate-600 font-bold">
                    Ref. Bancaria: <span className="text-emerald-700">{notificacionModal.referenciaPago}</span>
                  </div>
                )}
              </div>

              {autoEmailNotice?.status === 'sent' && (
                <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3 text-[11px] text-emerald-900 flex items-start gap-2 leading-relaxed">
                  <Mail className="w-4 h-4 text-emerald-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block font-extrabold text-emerald-950">Correo enviado automáticamente</strong>
                    {autoEmailNotice.hasCapture
                      ? 'El recibo en PDF y su capture bancario se enviaron a '
                      : 'El recibo en PDF se envió a '}
                    <strong>{autoEmailNotice.email}</strong> desde <strong>{autoEmailNotice.from || 'asistente@romanydelgado.com'}</strong>.
                  </div>
                </div>
              )}

              {autoEmailNotice?.status === 'missing_email' && (
                <div className="bg-amber-50 border border-amber-200 rounded-2xl p-3 text-[11px] text-amber-900 flex items-start gap-2 leading-relaxed">
                  <Mail className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block font-extrabold text-amber-950">Falta correo del trabajador</strong>
                    No hay correo registrado en su ficha. Pulsa el botón de abajo para escribirlo y enviárselo ahora.
                  </div>
                </div>
              )}

              {autoEmailNotice?.status === 'failed' && (
                <div className="bg-rose-50 border border-rose-200 rounded-2xl p-3 text-[11px] text-rose-900 flex items-start gap-2 leading-relaxed">
                  <Mail className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
                  <div>
                    <strong className="block font-extrabold text-rose-950">Correo automático pendiente ({autoEmailNotice.email})</strong>
                    {autoEmailNotice.errorMessage || 'Revisa la configuración de asistente@romanydelgado.com en Vercel.'}
                  </div>
                </div>
              )}

              <div className="bg-blue-50 border border-blue-200/80 rounded-2xl p-3 text-[11px] text-blue-900 flex items-start gap-2.5 leading-relaxed">
                <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div>
                  <strong className="block font-bold text-blue-950 mb-0.5">Nota importante sobre el envío por WhatsApp:</strong>
                  WhatsApp Web en computadoras solo permite abrir el chat con el texto prellenado. El archivo PDF <strong>ya está descargado en tu carpeta de Descargas</strong>; al abrir WhatsApp solo adjúntalo si deseas enviarlo por allí.
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5 pt-1">
                <button
                  type="button"
                  onClick={() => handleEnviarWhatsApp(notificacionModal)}
                  className="w-full py-2.5 px-4 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-md shadow-emerald-600/25 transition-all cursor-pointer active:scale-95"
                >
                  <MessageCircle className="w-4 h-4" />
                  <span>Enviar por WhatsApp</span>
                </button>

                <button
                  type="button"
                  onClick={() => exportarReciboNominaPDF(notificacionModal)}
                  className="w-full py-2.5 px-4 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 shadow-md shadow-blue-500/20 transition-all cursor-pointer active:scale-95"
                >
                  <FileDown className="w-4 h-4 text-blue-100" />
                  <span>Descargar PDF</span>
                </button>
              </div>

              <div className="space-y-2">
                {!(notificacionModal.comprobanteBase64 || notificacionModal.comprobanteUrl) && (
                  <label className={`w-full py-2.5 px-4 bg-amber-50 hover:bg-amber-100 border border-amber-300 text-amber-900 rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer ${uploadingCaptureId === notificacionModal.id ? 'opacity-60 pointer-events-none' : ''}`}>
                    {uploadingCaptureId === notificacionModal.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4 text-amber-700" />}
                    <span>{uploadingCaptureId === notificacionModal.id ? 'Guardando capture...' : '+ Adjuntar Capture Bancario (Olvidado)'}</span>
                    <input
                      type="file"
                      accept="image/*"
                      disabled={uploadingCaptureId === notificacionModal.id}
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        if (file) void handleAdjuntarCaptureRecibo(notificacionModal, file);
                      }}
                      className="hidden"
                    />
                  </label>
                )}

                <button
                  type="button"
                  onClick={() => handleEnviarEmail(notificacionModal)}
                  disabled={sendingEmailId === notificacionModal.id}
                  className="w-full py-2.5 px-4 bg-sky-600 hover:bg-sky-700 text-white rounded-xl text-xs font-black flex items-center justify-center gap-2 transition-all cursor-pointer shadow-sm disabled:opacity-60"
                >
                  {sendingEmailId === notificacionModal.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Mail className="w-4 h-4" />}
                  <span>
                    {sendingEmailId === notificacionModal.id
                      ? 'Enviando recibo PDF al correo...'
                      : autoEmailNotice?.status === 'sent'
                        ? (notificacionModal.comprobanteBase64 || notificacionModal.comprobanteUrl)
                          ? 'Reenviar Recibo PDF + Capture por Correo'
                          : 'Reenviar Recibo PDF por Correo'
                        : (notificacionModal.comprobanteBase64 || notificacionModal.comprobanteUrl)
                          ? 'Enviar Recibo PDF + Capture al Correo'
                          : 'Enviar Recibo PDF al Correo del Trabajador'}
                  </span>
                </button>
              </div>
            </div>

            <div className="bg-slate-50 px-5 py-3 border-t border-slate-200 flex justify-end shrink-0">
              <button
                type="button"
                onClick={() => setNotificacionModal(null)}
                className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-xs font-extrabold text-slate-800 rounded-xl transition-colors cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Expediente Digital del Empleado (Activos y Retirados) */}
      {expedienteWorker && (
        <ModalExpedienteEmpleado
          key={`${expedienteWorker.id}_${expedienteMode}`}
          empleado={expedienteWorker}
          initialMode={expedienteMode}
          recibosHistoricos={recibos.filter(r =>
            r.estado === 'pagado' && (
              isSameNominaPerson(r.empleadoNombre, expedienteWorker.nombre) ||
              (r.cedula && expedienteWorker.cedula && expedienteWorker.cedula !== 'V-' && r.cedula.trim() === expedienteWorker.cedula.trim())
            )
          )}
          onPreviewCapture={(payload) => setPreviewCaptureModal(payload)}
          onClose={() => {
            setExpedienteWorker(null);
            setExpedienteMode('view');
          }}
          onSaveEmpleado={async (updated) => {
            const targetRetirado = updated.estadoLaboral === 'retirado';
            const cleanFilter = (arr: PlantillaEmpleadoNomina[]) =>
              arr.filter(w =>
                w.id !== updated.id &&
                !isSameNominaPerson(w.nombre, updated.nombre, w.email, updated.email)
              );

            if (targetRetirado) {
              const wasActive = plantillaPersonal.some(w => w.id === updated.id);
              const nextActivos = wasActive ? cleanFilter(plantillaPersonal) : plantillaPersonal;
              const nextRetirados = excolaboradoresList.some(w => w.id === updated.id)
                ? excolaboradoresList.map(w => (w.id === updated.id ? { ...updated, estadoLaboral: 'retirado' as const } : w))
                : [{ ...updated, estadoLaboral: 'retirado' as const }, ...cleanFilter(excolaboradoresList)];

              setPlantillaPersonal(nextActivos);
              setExcolaboradoresList(nextRetirados);
              setExpedienteWorker({ ...updated, estadoLaboral: 'retirado' });
              await Promise.all([
                ...(wasActive ? [supabaseSavePlantillaNomina(nextActivos)] : []),
                supabaseSaveExcolaboradoresNomina(nextRetirados)
              ]);
            } else {
              const wasRetired = excolaboradoresList.some(w => w.id === updated.id);
              const cleanActive = { ...updated, estadoLaboral: 'activo' as const };
              const nextRetirados = wasRetired ? cleanFilter(excolaboradoresList) : excolaboradoresList;
              const nextActivos = plantillaPersonal.some(w => w.id === updated.id)
                ? plantillaPersonal.map(w => (w.id === updated.id ? cleanActive : w))
                : [...cleanFilter(plantillaPersonal), cleanActive];

              setPlantillaPersonal(nextActivos);
              setExcolaboradoresList(nextRetirados);
              setExpedienteWorker(cleanActive);
              await Promise.all([
                supabaseSavePlantillaNomina(nextActivos),
                ...(wasRetired ? [supabaseSaveExcolaboradoresNomina(nextRetirados)] : [])
              ]);
            }
          }}
        />
      )}

      {/* Modal de Alerta del Sistema */}
      <SystemAlertModal
        isOpen={systemAlert.isOpen}
        type={systemAlert.type}
        title={systemAlert.title}
        message={systemAlert.message}
        showCancel={systemAlert.showCancel}
        confirmText={systemAlert.confirmText}
        cancelText={systemAlert.cancelText}
        onClose={() => setSystemAlert(prev => ({ ...prev, isOpen: false }))}
        onConfirm={() => {
          if (systemAlert.onConfirm) systemAlert.onConfirm();
          setSystemAlert(prev => ({ ...prev, isOpen: false }));
        }}
      />
    </div>
  );
}
