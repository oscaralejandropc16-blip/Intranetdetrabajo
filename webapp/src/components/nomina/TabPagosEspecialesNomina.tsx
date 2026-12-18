import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  Loader2,
  Mail,
  MessageSquare,
  RefreshCw,
  Search,
  Trash2,
  Upload,
  X
} from 'lucide-react';
import ReciboCaptureAction, { type CapturePreviewPayload } from './ReciboCaptureAction';
import PaginationBar, { usePagination } from '../common/PaginationBar';
import {
  CATEGORIAS_PAGO_ESPECIAL,
  EMPLEADOS_NOMINA_DEFAULT,
  findDuplicateCaptureRecibo,
  formatDuplicateCaptureWarning,
  getReciboNominaTitulo,
  getReciboPeriodoTexto,
  isPagoEspecialRecibo,
  type PlantillaEmpleadoNomina,
  type ReciboNomina
} from '../../types/nomina';

type CategoriaPagoEspecial = (typeof CATEGORIAS_PAGO_ESPECIAL)[number];
type TipoPagoNomina = ReciboNomina['tipoPago'];
import { supabaseGetDeletedUsers, type DeletedSystemUser } from '../../lib/supabaseAdapter';
import { computeDataUrlSha256, prepareFileForUpload } from '../../lib/fileUploadUtils';
import { fetchOfficialBcvByDate } from '../../lib/exchangeRates';

interface TabPagosEspecialesNominaProps {
  plantillaPersonal: PlantillaEmpleadoNomina[];
  recibos: ReciboNomina[];
  tasaCambio: number;
  currentLoggedUser: string;
  isSaving: boolean;
  sendingEmailId?: string | null;
  uploadingCaptureId?: string | null;
  onEmitirPagoEspecial: (recibo: ReciboNomina, autoOpenWhatsApp: boolean, autoSendEmail: boolean) => Promise<boolean>;
  onDescargarPdf: (recibo: ReciboNomina) => void | Promise<void>;
  onEnviarWhatsApp: (recibo: ReciboNomina) => void | Promise<void>;
  onEnviarEmail: (recibo: ReciboNomina) => void | Promise<void>;
  onPreviewCapture: (payload: CapturePreviewPayload) => void;
  onAttachCapture?: (recibo: ReciboNomina, file: File) => void | Promise<void>;
  onEliminarRecibo: (recibo: ReciboNomina) => void;
}

interface RecipientOption {
  key: string;
  group: 'active' | 'ex';
  nombre: string;
  cedula: string;
  cargo: string;
  departamento: string;
  email: string;
  telefono: string;
  banco: string;
  tipoPago: TipoPagoNomina;
  numeroCuenta: string;
  sueldoBaseMensual: number;
  esHonorarios: boolean;
  excolaborador: boolean;
  motivoEgreso?: string;
}

const DEFAULT_CONCEPT_MAP: Record<CategoriaPagoEspecial, { concepto: string; dh: string }> = {
  'Bonificación de Fin de Año': {
    concepto: 'Bonificación Especial de Fin de Año',
    dh: 'Bono Fin de Año'
  },
  'Utilidades Fraccionadas': {
    concepto: 'Utilidades Fraccionadas (Período Laborado)',
    dh: 'Fracc. Anual'
  },
  'Utilidades Anuales': {
    concepto: 'Utilidades Anuales / Participación en Beneficios',
    dh: 'Ejercicio Anual'
  },
  'Vacaciones': {
    concepto: 'Pago de Vacaciones y Bono Vacacional',
    dh: 'Período Vacac.'
  },
  'Liquidación': {
    concepto: 'Liquidación de Prestaciones y Haberes Laborales',
    dh: 'Liquidación Final'
  },
  'Otro Pago Especial': {
    concepto: 'Pago Especial Extraordinario',
    dh: 'Pago Único'
  }
};

const BANCOS_SUGERIDOS = [
  'Banesco',
  'Banco de Venezuela',
  'Venezuela',
  'Mercantil',
  'Provincial',
  'Banco del Tesoro',
  'Tesoro',
  'BNC',
  'Bancamiga',
  'Efectivo / Divisas',
  'Zelle / Binance',
  'Otro'
];

const IGNORE_NAME_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);

function normalizePersonKey(val?: string): string {
  return (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function extractSignificantTokens(val?: string): string[] {
  return (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !IGNORE_NAME_CONNECTORS.has(w));
}

function isSamePerson(aName?: string, bName?: string, aEmail?: string, bEmail?: string): boolean {
  const emailA = (aEmail || '').toLowerCase().trim();
  const emailB = (bEmail || '').toLowerCase().trim();
  if (emailA && emailB && emailA === emailB) return true;

  const keyA = normalizePersonKey(aName);
  const keyB = normalizePersonKey(bName);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  const tokensA = extractSignificantTokens(aName);
  const tokensB = extractSignificantTokens(bName);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const [shorter, longer] = tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];
  if (shorter.length < 2) return false;

  const longerSet = new Set(longer);
  return shorter.every((tok) => longerSet.has(tok));
}

function isReplacedOrTechnicalAccount(delUser: DeletedSystemUser): boolean {
  if (delUser.id === 'del_contador_legacy' || delUser.username === 'contador') return true;
  const motivo = (delUser.motivo || '').toLowerCase();
  return /reemplaz|duplicad|migraci|prueba|test|anterior|obsolet/.test(motivo);
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

/**
 * Acepta tanto formato venezolano ("1.250.400,50") como estándar ("1250400.50")
 * sin perder céntimos al transcribir montos desde captures bancarios.
 */
function parseFlexibleNumber(raw: string): number {
  const cleaned = String(raw || '').trim().replace(/\s+/g, '');
  if (!cleaned) return 0;

  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    normalized = cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')
      ? cleaned.replace(/\./g, '').replace(',', '.')
      : cleaned.replace(/,/g, '');
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  } else if (hasDot) {
    const parts = cleaned.split('.');
    if (parts.length > 2) {
      const last = parts.pop() || '';
      normalized = last.length <= 2 ? `${parts.join('')}.${last}` : `${parts.join('')}${last}`;
    } else if (parts.length === 2 && parts[1].length === 3 && Number(parts[0]) >= 1) {
      // Ej: "120.000" interpretado como ciento veinte mil si tiene 3 decimales exactos
      normalized = cleaned.replace('.', '');
    }
  }

  const parsed = Number(normalized.replace(/[^0-9.-]/g, ''));
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}

function getNextEspecialCorrelative(recibos: ReciboNomina[], anio: number): string {
  const prefix = `RD-ESP-${anio}-`;
  let maxSeq = 0;
  for (const r of recibos) {
    const num = String(r.numeroRecibo || '');
    if (num.startsWith(prefix)) {
      const seq = parseInt(num.slice(prefix.length), 10);
      if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
    }
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}

function fileToDataUrl(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('No se pudo leer el archivo seleccionado.'));
    reader.readAsDataURL(file);
  });
}

export default function TabPagosEspecialesNomina({
  plantillaPersonal,
  recibos,
  tasaCambio,
  currentLoggedUser,
  isSaving,
  sendingEmailId,
  uploadingCaptureId,
  onEmitirPagoEspecial,
  onDescargarPdf,
  onEnviarWhatsApp,
  onEnviarEmail,
  onPreviewCapture,
  onAttachCapture,
  onEliminarRecibo
}: TabPagosEspecialesNominaProps) {
  const todayIso = useMemo(() => new Date().toISOString().split('T')[0], []);
  const currentYear = useMemo(() => new Date().getFullYear(), []);

  const [deletedUsers, setDeletedUsers] = useState<DeletedSystemUser[]>([]);

  // Beneficiario seleccionado
  const [selectedRecipientKey, setSelectedRecipientKey] = useState<string>('');
  const [empleadoNombre, setEmpleadoNombre] = useState<string>('');
  const [cedula, setCedula] = useState<string>('V-');
  const [empleadoEmail, setEmpleadoEmail] = useState<string>('');
  const [empleadoTelefono, setEmpleadoTelefono] = useState<string>('');
  const [cargo, setCargo] = useState<string>('');
  const [banco, setBanco] = useState<string>('');
  const [tipoPago, setTipoPago] = useState<TipoPagoNomina | ''>('');
  const [numeroCuenta, setNumeroCuenta] = useState<string>('');
  const [sueldoBaseMensual, setSueldoBaseMensual] = useState<number>(0);
  const [esHonorarios, setEsHonorarios] = useState<boolean>(false);
  const [excolaborador, setExcolaborador] = useState<boolean>(false);
  const [motivoEgreso, setMotivoEgreso] = useState<string>('');

  // Concepto y categoría explícita en PDF (sin selección por defecto)
  const [categoriaEspecial, setCategoriaEspecial] = useState<CategoriaPagoEspecial | ''>('');
  const [conceptoDescripcion, setConceptoDescripcion] = useState<string>('');
  const [dhTexto, setDhTexto] = useState<string>('');
  const [periodoReferenciaTexto, setPeriodoReferenciaTexto] = useState<string>(`Año Fiscal ${currentYear}`);
  const [observaciones, setObservaciones] = useState<string>('');

  // Montos, moneda base (sin preselección) y tasa BCV
  const [monedaEntrada, setMonedaEntrada] = useState<'VES' | 'USD' | ''>('');
  const [montoInput, setMontoInput] = useState<string>('');
  const [tasaInput, setTasaInput] = useState<string>(() => (tasaCambio > 0 ? String(tasaCambio) : '1'));
  const [isFetchingBcv, setIsFetchingBcv] = useState<boolean>(false);
  const [bcvStatusNote, setBcvStatusNote] = useState<string>('');
  const bcvRequestSeqRef = useRef<number>(0);
  const [showFraccionHelper, setShowFraccionHelper] = useState<boolean>(false);
  const [mesesFraccion, setMesesFraccion] = useState<string>('6');
  const [showEditBeneficiario, setShowEditBeneficiario] = useState<boolean>(false);
  const [showExtraBenefContacto, setShowExtraBenefContacto] = useState<boolean>(false);
  const [showExtraConcepto, setShowExtraConcepto] = useState<boolean>(false);

  // Datos de transferencia / capture
  const [referenciaPago, setReferenciaPago] = useState<string>('');
  const [fechaPago, setFechaPago] = useState<string>(todayIso);
  const [captureBase64, setCaptureBase64] = useState<string>('');
  const [captureNombre, setCaptureNombre] = useState<string>('');
  const [captureHash, setCaptureHash] = useState<string>('');
  const [captureDupWarning, setCaptureDupWarning] = useState<string>('');
  const [isCompressingCapture, setIsCompressingCapture] = useState<boolean>(false);
  const [autoOpenWhatsApp, setAutoOpenWhatsApp] = useState<boolean>(false);
  const [autoSendEmail, setAutoSendEmail] = useState<boolean>(true);
  const [formError, setFormError] = useState<string>('');

  // Filtros del historial inferior de pagos especiales
  const [searchEspecial, setSearchEspecial] = useState<string>('');
  const [filterCategoria, setFilterCategoria] = useState<string>('todas');

  useEffect(() => {
    let active = true;
    supabaseGetDeletedUsers()
      .then((list) => {
        if (active && Array.isArray(list)) {
          setDeletedUsers(list);
        }
      })
      .catch(() => { });
    return () => {
      active = false;
    };
  }, []);

  // Actualizar tasa por defecto si el padre la refresca y el usuario no la editó manualmente
  useEffect(() => {
    if (tasaCambio > 0 && (!tasaInput || tasaInput === '1')) {
      setTasaInput(String(tasaCambio));
    }
  }, [tasaCambio]);

  const recipientOptions = useMemo(() => {
    const activeList: RecipientOption[] = plantillaPersonal.map((emp) => ({
      key: `active:${emp.id}`,
      group: 'active',
      nombre: emp.nombre,
      cedula: emp.cedula,
      cargo: emp.cargo,
      departamento: emp.departamento || 'General',
      email: emp.email || '',
      telefono: emp.telefono || '',
      banco: emp.banco || 'Banesco',
      tipoPago: emp.tipoPago || 'Pago Móvil',
      numeroCuenta: emp.numeroCuenta || '',
      sueldoBaseMensual: emp.sueldoMensual || 0,
      esHonorarios: emp.tipoContratacion === 'Honorarios Profesionales',
      excolaborador: false
    }));

    const matchesActiveStaff = (nombre?: string, email?: string) =>
      activeList.some((a) => isSamePerson(nombre, a.nombre, email, a.email));

    const exMap = new Map<string, RecipientOption>();

    const findExistingExKey = (nombre?: string, email?: string): string | undefined => {
      for (const [k, existing] of exMap.entries()) {
        if (isSamePerson(nombre, existing.nombre, email, existing.email)) {
          return k;
        }
      }
      return undefined;
    };

    // 1. Excolaboradores registrados en plantilla base pero ya egresados (ej. Carmen Luisa Delgado)
    for (const defEmp of EMPLEADOS_NOMINA_DEFAULT) {
      if (matchesActiveStaff(defEmp.nombre, defEmp.email)) continue;
      const pKey = normalizePersonKey(defEmp.nombre);
      exMap.set(pKey, {
        key: `ex:${defEmp.id}`,
        group: 'ex',
        nombre: defEmp.nombre,
        cedula: defEmp.cedula,
        cargo: defEmp.cargo,
        departamento: defEmp.departamento || 'Legal',
        email: defEmp.email || '',
        telefono: defEmp.telefono || '',
        banco: defEmp.banco || 'Venezuela',
        tipoPago: defEmp.tipoPago || 'Pago Móvil',
        numeroCuenta: defEmp.numeroCuenta || '',
        sueldoBaseMensual: defEmp.sueldoMensual || 0,
        esHonorarios: defEmp.tipoContratacion === 'Honorarios Profesionales',
        excolaborador: true
      });
    }

    // 2. Excolaboradores de auditoría del sistema (system_deleted_users_history), omitiendo cuentas reemplazadas o personas aún activas (ej. viejo "Luis Castillo")
    for (const delUser of deletedUsers) {
      if (isReplacedOrTechnicalAccount(delUser)) continue;
      if (matchesActiveStaff(delUser.fullName, delUser.email)) continue;

      const existingKey = findExistingExKey(delUser.fullName, delUser.email);
      const pKey = existingKey || normalizePersonKey(delUser.fullName);
      if (!pKey) continue;

      const prev = exMap.get(pKey);
      exMap.set(pKey, {
        key: prev?.key || `ex:${delUser.id}`,
        group: 'ex',
        nombre: prev?.nombre || delUser.fullName,
        cedula: prev?.cedula || 'V-',
        cargo: prev?.cargo || `Excolaborador (${delUser.department})`,
        departamento: prev?.departamento || delUser.department || 'General',
        email: prev?.email || delUser.email || '',
        telefono: prev?.telefono || '',
        banco: prev?.banco || 'Banesco',
        tipoPago: prev?.tipoPago || 'Pago Móvil',
        numeroCuenta: prev?.numeroCuenta || '',
        sueldoBaseMensual: prev?.sueldoBaseMensual || 0,
        esHonorarios: prev?.esHonorarios || false,
        excolaborador: true,
        motivoEgreso: delUser.motivo
      });
    }

    return {
      active: activeList.sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
      ex: Array.from(exMap.values()).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
    };
  }, [plantillaPersonal, deletedUsers]);

  const clearCategorySelection = () => {
    setCategoriaEspecial('');
    setConceptoDescripcion('');
    setDhTexto('');
  };

  const applyCategoryDefaults = (cat: CategoriaPagoEspecial, honorariosFlag: boolean) => {
    setCategoriaEspecial(cat);
    const preset = DEFAULT_CONCEPT_MAP[cat] || DEFAULT_CONCEPT_MAP['Otro Pago Especial'];
    const suffixHonorarios =
      cat === 'Bonificación de Fin de Año' && honorariosFlag
        ? ' (Honorarios Profesionales)'
        : '';
    setConceptoDescripcion(`${preset.concepto}${suffixHonorarios}`);
    setDhTexto(preset.dh);
  };

  const applyRecipientSelection = (key: string) => {
    setSelectedRecipientKey(key);
    setFormError('');
    setShowEditBeneficiario(false);
    setShowExtraBenefContacto(false);

    if (!key || key === 'manual') {
      setEmpleadoNombre('');
      setCedula('V-');
      setEmpleadoEmail('');
      setEmpleadoTelefono('');
      setCargo(key === 'manual' ? 'Beneficiario Externo / Especial' : '');
      setBanco('');
      setTipoPago('');
      setNumeroCuenta('');
      setSueldoBaseMensual(0);
      setEsHonorarios(false);
      setExcolaborador(false);
      setMotivoEgreso('');
      if (!key) {
        clearCategorySelection();
        setShowExtraConcepto(false);
      } else {
        setShowEditBeneficiario(true);
      }
      return;
    }

    const found =
      recipientOptions.active.find((r) => r.key === key) ||
      recipientOptions.ex.find((r) => r.key === key);
    if (!found) return;

    setEmpleadoNombre(found.nombre);
    setCedula(found.cedula);
    setEmpleadoEmail(found.email);
    setEmpleadoTelefono(found.telefono);
    setCargo(found.cargo);
    setBanco(found.banco);
    setTipoPago(found.tipoPago);
    setNumeroCuenta(found.numeroCuenta);
    setSueldoBaseMensual(found.sueldoBaseMensual);
    setEsHonorarios(found.esHonorarios);
    setExcolaborador(found.excolaborador);
    setMotivoEgreso(found.motivoEgreso || '');
  };

  const paymentAnio = useMemo(() => {
    const parsedYear = parseInt((fechaPago || '').slice(0, 4), 10);
    return Number.isFinite(parsedYear) && parsedYear >= 2020 ? parsedYear : currentYear;
  }, [fechaPago, currentYear]);

  const paymentMes = useMemo(() => {
    const parsedMonth = parseInt((fechaPago || '').slice(5, 7), 10);
    return Number.isFinite(parsedMonth) && parsedMonth >= 1 && parsedMonth <= 12
      ? parsedMonth
      : new Date().getMonth() + 1;
  }, [fechaPago]);

  const paymentDay = useMemo(() => {
    const parsedDay = parseInt((fechaPago || '').slice(8, 10), 10);
    return Number.isFinite(parsedDay) && parsedDay >= 1 && parsedDay <= 31 ? parsedDay : 15;
  }, [fechaPago]);

  const nextNumeroRecibo = useMemo(
    () => getNextEspecialCorrelative(recibos, paymentAnio),
    [recibos, paymentAnio]
  );

  const parsedTasa = useMemo(() => {
    const n = parseFlexibleNumber(tasaInput);
    return n > 0 ? n : tasaCambio > 0 ? tasaCambio : 1;
  }, [tasaInput, tasaCambio]);

  const parsedMonto = useMemo(() => parseFlexibleNumber(montoInput), [montoInput]);

  const { netoVes, netoUsd } = useMemo(() => {
    if (parsedMonto <= 0 || !monedaEntrada) return { netoVes: 0, netoUsd: 0 };
    if (monedaEntrada === 'VES') {
      const exactVes = round2(parsedMonto);
      return {
        netoVes: exactVes,
        netoUsd: round2(exactVes / parsedTasa)
      };
    }
    const exactUsd = round2(parsedMonto);
    return {
      netoUsd: exactUsd,
      netoVes: round2(exactUsd * parsedTasa)
    };
  }, [parsedMonto, monedaEntrada, parsedTasa]);

  const fraccionSugeridaUsd = useMemo(() => {
    if (sueldoBaseMensual <= 0) return 0;
    const m = Math.max(0, Math.min(24, parseFlexibleNumber(mesesFraccion)));
    return round2((sueldoBaseMensual * m) / 12);
  }, [sueldoBaseMensual, mesesFraccion]);

  const lookupBcvForDate = async (targetDate: string, forceRefresh: boolean) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(targetDate)) return;
    const reqId = ++bcvRequestSeqRef.current;
    setIsFetchingBcv(true);
    setBcvStatusNote('');
    try {
      const res = await fetchOfficialBcvByDate(targetDate, forceRefresh);
      if (reqId !== bcvRequestSeqRef.current) return;
      if (res && res.rate > 0) {
        const hasMoreDecimals = Math.abs(res.rate * 100 - Math.round(res.rate * 100)) >= 1e-6;
        const rateFormatted = hasMoreDecimals ? res.rate.toFixed(4) : res.rate.toFixed(2);
        setTasaInput(rateFormatted);
        setBcvStatusNote(
          res.exactMatch
            ? `BCV oficial (${res.effectiveDate}): ${rateFormatted} Bs/$`
            : `Último BCV hábil (${res.effectiveDate}): ${rateFormatted} Bs/$`
        );
      } else {
        setBcvStatusNote('No se pudo obtener BCV en línea; usa la tasa manual.');
      }
    } catch {
      if (reqId === bcvRequestSeqRef.current) {
        setBcvStatusNote('Error consultando tasa BCV.');
      }
    } finally {
      if (reqId === bcvRequestSeqRef.current) {
        setIsFetchingBcv(false);
      }
    }
  };

  const handleFechaPagoChange = (nextDate: string) => {
    setFechaPago(nextDate);
    if (/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) {
      void lookupBcvForDate(nextDate, false);
    }
  };

  const handleConsultarBcvFecha = async () => {
    await lookupBcvForDate(fechaPago || todayIso, true);
  };

  const handleAplicarFraccion = () => {
    if (fraccionSugeridaUsd <= 0) return;
    if (monedaEntrada === 'USD') {
      setMontoInput(fraccionSugeridaUsd.toFixed(2));
    } else {
      if (!monedaEntrada) setMonedaEntrada('VES');
      setMontoInput(round2(fraccionSugeridaUsd * parsedTasa).toFixed(2));
    }
  };

  const handleCaptureChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    setIsCompressingCapture(true);
    setFormError('');
    setCaptureDupWarning('');
    try {
      const prepared = await prepareFileForUpload(file);
      const dataUrl = await fileToDataUrl(prepared);
      const hash = await computeDataUrlSha256(dataUrl);
      const fileName = prepared.name || file.name;
      const dup = findDuplicateCaptureRecibo(recibos, { numeroRecibo: nextNumeroRecibo }, hash, fileName);
      if (dup) {
        setCaptureDupWarning(
          `Atención: esta imagen es idéntica al comprobante ya guardado en ${formatDuplicateCaptureWarning(dup)}.`
        );
      }
      setCaptureBase64(dataUrl);
      setCaptureNombre(fileName);
      setCaptureHash(hash);
    } catch (err: any) {
      setFormError(err?.message || 'No se pudo procesar la imagen del comprobante.');
    } finally {
      setIsCompressingCapture(false);
    }
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError('');

    if (!empleadoNombre.trim()) {
      setFormError('Debes seleccionar un beneficiario o escribir su nombre completo.');
      return;
    }
    if (!tipoPago) {
      setFormError('Debes seleccionar la Modalidad de Pago en el Paso 1.');
      return;
    }
    if (tipoPago !== 'Efectivo' && !banco.trim()) {
      setFormError('Debes seleccionar el Banco o Canal de Pago en el Paso 1.');
      return;
    }
    if (!categoriaEspecial) {
      setFormError('Debes seleccionar el Tipo de Pago (Paso 2) antes de emitir el recibo.');
      return;
    }
    if (!monedaEntrada) {
      setFormError('Debes seleccionar la moneda del pago (Exacto Bs. o Monto en $ USD) en el Paso 3.');
      return;
    }
    if (netoVes <= 0 && netoUsd <= 0) {
      setFormError('Ingresa el monto pagado en Bs. o en $ USD antes de emitir el recibo.');
      return;
    }

    const nowTime = new Date().toTimeString().slice(0, 5);
    const fechaPagoFinal = fechaPago ? `${fechaPago} ${nowTime}` : `${todayIso} ${nowTime}`;
    const conceptId = `esp_c_${Date.now()}`;

    const nuevoRecibo: ReciboNomina = {
      id: `esp_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      numeroRecibo: nextNumeroRecibo,
      empleadoNombre: empleadoNombre.trim(),
      cedula: cedula.trim() || 'V-',
      empleadoEmail: empleadoEmail.trim() || undefined,
      empleadoTelefono: empleadoTelefono.trim() || undefined,
      cargo: cargo.trim() || (excolaborador ? 'Excolaborador' : 'Personal'),
      periodoInicio: fechaPago || todayIso,
      periodoFin: fechaPago || todayIso,
      quincena: paymentDay <= 15 ? 1 : 2,
      mes: paymentMes,
      anio: paymentAnio,
      diasLaborados: 0,
      diasDescanso: 0,
      sueldoBaseMensual: sueldoBaseMensual || netoUsd,
      sueldoQuincenalBase: netoUsd,
      modalidadLiquidacion: 'pago_especial',
      categoriaEspecial,
      periodoReferenciaTexto: periodoReferenciaTexto.trim() || `Año Fiscal ${paymentAnio}`,
      excolaborador,
      conceptos: [
        {
          id: conceptId,
          concepto: conceptoDescripcion.trim() || categoriaEspecial,
          dht: dhTexto.trim() || categoriaEspecial,
          devengado: netoUsd,
          deduccion: 0
        }
      ],
      totalDevengado: netoUsd,
      totalDeducciones: 0,
      netoPagarUsd: netoUsd,
      tasaCambio: parsedTasa,
      netoPagarVes: netoVes,
      monedaPrincipal: monedaEntrada as 'VES' | 'USD',
      banco: banco.trim() || (tipoPago === 'Efectivo' ? 'Efectivo' : 'Por definir'),
      tipoPago: tipoPago as TipoPagoNomina,
      numeroCuenta: numeroCuenta.trim(),
      referenciaPago: referenciaPago.trim() || undefined,
      comprobanteBase64: captureBase64 || undefined,
      comprobanteNombre: captureNombre || undefined,
      comprobanteHash: captureHash || undefined,
      observaciones: observaciones.trim() || undefined,
      estado: 'pagado',
      fechaPago: fechaPagoFinal,
      emitidoPor: currentLoggedUser,
      notificacionEnviada: true,
      createdAt: new Date().toISOString()
    };

    const ok = await onEmitirPagoEspecial(nuevoRecibo, autoOpenWhatsApp, autoSendEmail);
    if (ok) {
      applyRecipientSelection('');
      setPeriodoReferenciaTexto(`Año Fiscal ${currentYear}`);
      setObservaciones('');
      setMonedaEntrada('');
      setMontoInput('');
      setTasaInput(tasaCambio > 0 ? String(tasaCambio) : '1');
      setBcvStatusNote('');
      setShowFraccionHelper(false);
      setReferenciaPago('');
      setFechaPago(todayIso);
      setCaptureBase64('');
      setCaptureNombre('');
      setCaptureHash('');
      setCaptureDupWarning('');
      setShowEditBeneficiario(false);
      setShowExtraBenefContacto(false);
      setShowExtraConcepto(false);
    }
  };

  const pagosEspecialesList = useMemo(() => {
    return recibos
      .filter((r) => isPagoEspecialRecibo(r) && r.estado === 'pagado')
      .filter((r) => {
        if (filterCategoria !== 'todas' && (r.categoriaEspecial || 'Bonificación de Fin de Año') !== filterCategoria) {
          return false;
        }
        if (searchEspecial.trim()) {
          const q = searchEspecial.toLowerCase().trim();
          const matchNombre = r.empleadoNombre.toLowerCase().includes(q);
          const matchNum = r.numeroRecibo.toLowerCase().includes(q);
          const matchCat = (r.categoriaEspecial || '').toLowerCase().includes(q);
          const matchRef = (r.referenciaPago || '').toLowerCase().includes(q);
          const matchCedula = (r.cedula || '').toLowerCase().includes(q);
          if (!matchNombre && !matchNum && !matchCat && !matchRef && !matchCedula) return false;
        }
        return true;
      })
      .sort((a, b) => String(b.fechaPago || b.periodoFin).localeCompare(String(a.fechaPago || a.periodoFin)));
  }, [recibos, filterCategoria, searchEspecial]);

  const totalVesEspeciales = useMemo(
    () => pagosEspecialesList.reduce((acc, r) => acc + (r.netoPagarVes || 0), 0),
    [pagosEspecialesList]
  );

  const totalUsdEspeciales = useMemo(
    () => pagosEspecialesList.reduce((acc, r) => acc + (r.netoPagarUsd || 0), 0),
    [pagosEspecialesList]
  );

  const especialPagination = usePagination(pagosEspecialesList, 5);

  const hasBeneficiarioPicked = Boolean(selectedRecipientKey || empleadoNombre.trim());
  const needsBeneficiarioInputs =
    showEditBeneficiario ||
    selectedRecipientKey === 'manual' ||
    (hasBeneficiarioPicked && (!banco.trim() || !tipoPago || !empleadoNombre.trim()));

  return (
    <div className="space-y-5 animate-in fade-in duration-200">
      {/* Barra compacta superior (sin duplicar encabezado gigante ni jerga) */}
      <div className="bg-white rounded-2xl border border-slate-200/80 px-4 py-3.5 sm:px-5 shadow-2xs flex flex-col sm:flex-row justify-between items-start sm:items-center gap-3 min-w-0">
        <div className="min-w-0">
          <h3 className="text-base sm:text-lg font-black text-slate-900 leading-snug">
            Pagos Especiales, Utilidades y Bonos
          </h3>
          <p className="text-xs text-slate-500">
            Pagos únicos en <strong>Bs.</strong> o <strong>$ USD</strong> para personal o excolaboradores, sin alterar la quincena regular.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <span className="px-3 py-1.5 bg-slate-50 border border-slate-200 rounded-xl text-xs font-mono font-black text-blue-700">
            {nextNumeroRecibo}
          </span>
          <span className="px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-xl text-xs font-black text-emerald-800">
            {pagosEspecialesList.length} emitidos • Bs. {totalVesEspeciales.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </span>
        </div>
      </div>

      {/* Formulario Guiado + Vista Previa */}
      <form onSubmit={handleSubmit} className="grid grid-cols-1 lg:grid-cols-12 gap-5 lg:gap-6 items-start">
        <div className="lg:col-span-7 min-w-0 bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 shadow-sm space-y-5">
          {formError && (
            <div className="p-3.5 bg-rose-50 border border-rose-200 rounded-2xl text-xs font-bold text-rose-700 flex items-center justify-between gap-2">
              <span>{formError}</span>
              <button type="button" onClick={() => setFormError('')} className="p-1 hover:bg-rose-100 rounded-lg cursor-pointer shrink-0">
                <X className="w-4 h-4" />
              </button>
            </div>
          )}

          {/* PASO 1: BENEFICIARIO */}
          <div className="space-y-3 min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-black uppercase tracking-wider text-slate-700">
                1. ¿A quién le vas a pagar?
              </label>
              {excolaborador ? (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-purple-50 text-purple-700 border border-purple-200 shrink-0">
                  Excolaborador{motivoEgreso ? ` • ${motivoEgreso}` : ''}
                </span>
              ) : esHonorarios ? (
                <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-sky-50 text-sky-700 border border-sky-200 shrink-0">
                  Honorarios
                </span>
              ) : null}
            </div>

            <select
              value={selectedRecipientKey}
              onChange={(e) => applyRecipientSelection(e.target.value)}
              className="w-full max-w-full min-w-0 pl-3.5 sm:pl-4 pr-10 py-3 rounded-2xl border border-slate-200 bg-slate-50/70 text-xs sm:text-sm font-bold text-slate-900 truncate focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-500 cursor-pointer"
            >
              <option value="">— Selecciona trabajador, excolaborador o externo —</option>
              <optgroup label="Personal Activo">
                {recipientOptions.active.map((opt) => (
                  <option key={opt.key} value={opt.key}>
                    {opt.nombre} — {opt.esHonorarios ? 'Honorarios' : 'Nómina'}
                  </option>
                ))}
              </optgroup>
              {recipientOptions.ex.length > 0 && (
                <optgroup label="Excolaboradores / Egresados">
                  {recipientOptions.ex.map((opt) => (
                    <option key={opt.key} value={opt.key}>
                      {opt.nombre} — Excolaborador ({opt.cedula})
                    </option>
                  ))}
                </optgroup>
              )}
              <optgroup label="Otra Persona">
                <option value="manual">+ Ingresar otro beneficiario manualmente</option>
              </optgroup>
            </select>

            {!hasBeneficiarioPicked ? (
              <div className="p-6 rounded-2xl border-2 border-dashed border-slate-200 bg-slate-50/70 text-center space-y-1">
                <p className="text-xs sm:text-sm font-bold text-slate-700">
                  Elige una persona de la lista arriba para desplegar el pago
                </p>
                <p className="text-[11px] text-slate-500">
                  Sus datos bancarios y correo se cargarán automáticamente.
                </p>
              </div>
            ) : (
              <>
                {!needsBeneficiarioInputs ? (
                  <div className="p-3.5 rounded-2xl bg-slate-50 border border-slate-200/80 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="min-w-0 space-y-0.5">
                      <div className="font-extrabold text-slate-900 flex flex-wrap items-center gap-1.5">
                        <span className="truncate">{empleadoNombre}</span>
                        <span className="font-mono text-[11px] text-slate-500 font-bold">({cedula})</span>
                      </div>
                      <p className="text-[11px] text-slate-600 truncate">
                        {tipoPago} • {banco}
                        {numeroCuenta ? ` • Cta: ${numeroCuenta}` : ''}
                        {empleadoEmail ? ` • ${empleadoEmail}` : ''}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowEditBeneficiario(true)}
                      className="px-2.5 py-1.5 bg-white hover:bg-slate-100 border border-slate-200 rounded-xl text-[11px] font-bold text-blue-700 cursor-pointer shrink-0"
                    >
                      Editar datos / cuenta
                    </button>
                  </div>
                ) : (
                  <div className="p-4 rounded-2xl bg-slate-50/80 border border-slate-200 space-y-3">
                    {selectedRecipientKey && selectedRecipientKey !== 'manual' && (
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold text-slate-600">Editar datos del beneficiario</span>
                        {banco.trim() && tipoPago && empleadoNombre.trim() && (
                          <button
                            type="button"
                            onClick={() => setShowEditBeneficiario(false)}
                            className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer"
                          >
                            Ocultar edición
                          </button>
                        )}
                      </div>
                    )}

                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-[11px] font-bold text-slate-500 block mb-1">Nombre / Razón Social *</label>
                        <input
                          type="text"
                          value={empleadoNombre}
                          onChange={(e) => setEmpleadoNombre(e.target.value)}
                          placeholder="Nombre completo"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-500 block mb-1">C.I. / R.I.F.</label>
                        <input
                          type="text"
                          value={cedula}
                          onChange={(e) => setCedula(e.target.value)}
                          placeholder="V-00.000.000"
                          className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-bold font-mono text-slate-900 focus:outline-none focus:border-blue-500"
                        />
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-500 block mb-1">Banco / Canal *</label>
                        <select
                          value={banco}
                          onChange={(e) => setBanco(e.target.value)}
                          className={`w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold bg-white focus:outline-none focus:border-blue-500 ${banco ? 'text-slate-900' : 'text-slate-400'}`}
                        >
                          <option value="">— Seleccionar banco / canal —</option>
                          {banco && !BANCOS_SUGERIDOS.includes(banco) && (
                            <option value={banco} className="text-slate-900">{banco}</option>
                          )}
                          {BANCOS_SUGERIDOS.map((b) => (
                            <option key={b} value={b} className="text-slate-900">{b}</option>
                          ))}
                        </select>
                      </div>
                      <div>
                        <label className="text-[11px] font-bold text-slate-500 block mb-1">Modalidad de Pago *</label>
                        <select
                          value={tipoPago}
                          onChange={(e) => setTipoPago(e.target.value as TipoPagoNomina | '')}
                          className={`w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold bg-white focus:outline-none focus:border-blue-500 ${tipoPago ? 'text-slate-900' : 'text-slate-400'}`}
                        >
                          <option value="">— Seleccionar modalidad —</option>
                          <option value="Pago Móvil" className="text-slate-900">Pago Móvil</option>
                          <option value="Transferencia" className="text-slate-900">Transferencia</option>
                          <option value="Efectivo" className="text-slate-900">Efectivo / Divisas</option>
                          <option value="Zelle" className="text-slate-900">Zelle</option>
                          <option value="Otro" className="text-slate-900">Otro</option>
                        </select>
                      </div>
                      <div className="sm:col-span-2 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex-1 min-w-[200px]">
                          <label className="text-[11px] font-bold text-slate-500 block mb-1">Cuenta / Datos Pago Móvil</label>
                          <input
                            type="text"
                            value={numeroCuenta}
                            onChange={(e) => setNumeroCuenta(e.target.value)}
                            placeholder="Nro. de cuenta o Pago Móvil"
                            className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-mono text-slate-900 focus:outline-none focus:border-blue-500"
                          />
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowExtraBenefContacto(prev => !prev)}
                          className="text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer self-end pb-2"
                        >
                          {showExtraBenefContacto ? 'Ocultar tel. / correo' : '+ Teléfono / Correo'}
                        </button>
                      </div>

                      {(showExtraBenefContacto || Boolean(empleadoTelefono) || Boolean(empleadoEmail)) && (
                        <>
                          <div>
                            <label className="text-[11px] font-bold text-slate-500 block mb-1">WhatsApp / Tel.</label>
                            <input
                              type="text"
                              value={empleadoTelefono}
                              onChange={(e) => setEmpleadoTelefono(e.target.value)}
                              placeholder="0414-0000000"
                              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                          <div>
                            <label className="text-[11px] font-bold text-slate-500 block mb-1">Correo Electrónico (recibe PDF)</label>
                            <input
                              type="email"
                              value={empleadoEmail}
                              onChange={(e) => setEmpleadoEmail(e.target.value)}
                              placeholder="correo@ejemplo.com"
                              className="w-full px-3.5 py-2 rounded-xl border border-slate-200 bg-white text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                            />
                          </div>
                        </>
                      )}
                    </div>
                  </div>
                )}
              </>
            )}
          </div>

          {hasBeneficiarioPicked && (
            <>
          <hr className="border-slate-100" />

          {/* PASO 2: QUÉ ESTÁS PAGANDO */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-xs font-black uppercase tracking-wider text-slate-700 block">
                2. ¿Qué estás pagando?
              </label>
              {categoriaEspecial && (
                <button
                  type="button"
                  onClick={() => setShowExtraConcepto(prev => !prev)}
                  className="text-[11px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer"
                >
                  {showExtraConcepto ? 'Ocultar período / obs.' : '+ Período u observación (opcional)'}
                </button>
              )}
            </div>

            <div className="grid grid-cols-2 sm:flex sm:flex-wrap gap-2">
              {CATEGORIAS_PAGO_ESPECIAL.map((cat) => {
                const selected = categoriaEspecial === cat;
                return (
                  <button
                    key={cat}
                    type="button"
                    onClick={() => applyCategoryDefaults(cat, esHonorarios)}
                    className={`min-h-[38px] px-3 py-2 rounded-xl text-[11px] sm:text-xs font-bold border transition-all cursor-pointer text-center leading-tight ${selected
                      ? 'bg-blue-700 text-white border-blue-700 shadow-sm'
                      : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                      }`}
                  >
                    {cat}
                  </button>
                );
              })}
            </div>

            {categoriaEspecial && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                <div className="sm:col-span-2">
                  <label className="text-[11px] font-bold text-slate-500 block mb-1">
                    Concepto en el Recibo
                  </label>
                  <input
                    type="text"
                    value={conceptoDescripcion}
                    onChange={(e) => setConceptoDescripcion(e.target.value)}
                    placeholder="Ej: Bonificación Especial de Fin de Año / Utilidades Fraccionadas"
                    className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                  />
                </div>
                {showExtraConcepto && (
                  <>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">Período / Año</label>
                      <input
                        type="text"
                        value={periodoReferenciaTexto}
                        onChange={(e) => setPeriodoReferenciaTexto(e.target.value)}
                        placeholder={`Ej: Año Fiscal ${currentYear} o Ene - Nov ${currentYear}`}
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                    <div>
                      <label className="text-[11px] font-bold text-slate-500 block mb-1">Observación en PDF (opcional)</label>
                      <input
                        type="text"
                        value={observaciones}
                        onChange={(e) => setObservaciones(e.target.value)}
                        placeholder="Ej: Pago único especial"
                        className="w-full px-3.5 py-2 rounded-xl border border-slate-200 text-xs text-slate-800 focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </>
                )}
              </div>
            )}
          </div>

          <hr className="border-slate-100" />

          {/* PASO 3: MONEDA, MONTO, FECHA Y COMPROBANTE */}
          <div className="space-y-3">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5">
              <label className="text-xs font-black uppercase tracking-wider text-slate-700">
                3. Moneda, Monto y Comprobante
              </label>

              <div className="grid grid-cols-2 sm:inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200 w-full sm:w-auto">
                <button
                  type="button"
                  onClick={() => setMonedaEntrada('VES')}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer text-center ${monedaEntrada === 'VES' ? 'bg-emerald-600 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  Exacto Bs. (Capture)
                </button>
                <button
                  type="button"
                  onClick={() => setMonedaEntrada('USD')}
                  className={`px-2.5 sm:px-3 py-1.5 sm:py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer text-center ${monedaEntrada === 'USD' ? 'bg-blue-700 text-white shadow-xs' : 'text-slate-600 hover:text-slate-900'
                    }`}
                >
                  Monto en $ USD
                </button>
              </div>
            </div>

            {!monedaEntrada ? (
              <div className="p-4 rounded-2xl border border-dashed border-slate-300 bg-slate-50/70 text-xs text-slate-500 font-medium text-center">
                Elige primero <strong className="text-slate-700">Exacto Bs. (Capture)</strong> o <strong className="text-slate-700">Monto en $ USD</strong> arriba para habilitar monto, fecha y comprobante.
              </div>
            ) : (
              <>
                {sueldoBaseMensual > 0 && !showFraccionHelper && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      onClick={() => setShowFraccionHelper(true)}
                      className="inline-flex items-center px-3 py-1 rounded-xl text-[11px] font-bold text-indigo-700 bg-indigo-50/70 hover:bg-indigo-100/80 border border-indigo-200/80 transition-colors cursor-pointer"
                    >
                      <span>Calcular fracción por meses (opcional)</span>
                    </button>
                  </div>
                )}

                {sueldoBaseMensual > 0 && showFraccionHelper && (
                  <div className="p-3 bg-indigo-50/70 border border-indigo-200/80 rounded-2xl flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 text-xs text-indigo-950">
                      <span>
                        Base: <strong>$ {sueldoBaseMensual.toFixed(2)}/mes</strong> •
                      </span>
                      <input
                        type="number"
                        min="0.5"
                        max="24"
                        step="0.5"
                        value={mesesFraccion}
                        onChange={(e) => setMesesFraccion(e.target.value)}
                        className="w-14 px-2 py-1 rounded-lg border border-indigo-300 bg-white text-xs font-black text-center text-indigo-900"
                      />
                      <span className="font-bold">/ 12 meses = <strong>$ {fraccionSugeridaUsd.toFixed(2)}</strong></span>
                    </div>
                    <div className="flex items-center gap-1.5">
                      {[3, 6, 9, 12].map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setMesesFraccion(String(m))}
                          className={`px-2 py-1 rounded-lg text-[11px] font-bold border cursor-pointer ${Number(mesesFraccion) === m
                            ? 'bg-indigo-600 text-white border-indigo-600'
                            : 'bg-white text-indigo-700 border-indigo-200 hover:bg-indigo-100'
                            }`}
                        >
                          {m}m
                        </button>
                      ))}
                      <button
                        type="button"
                        onClick={handleAplicarFraccion}
                        className="px-2.5 py-1 bg-indigo-700 hover:bg-indigo-800 text-white rounded-lg text-[11px] font-black cursor-pointer"
                      >
                        Aplicar
                      </button>
                      <button
                        type="button"
                        onClick={() => setShowFraccionHelper(false)}
                        className="p-1 text-indigo-500 hover:bg-indigo-100 rounded-lg cursor-pointer"
                        title="Ocultar calculadora"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                )}

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-500 block mb-1">
                      {monedaEntrada === 'VES' ? 'Monto Exacto Pagado (Bs.) *' : 'Monto Pactado ($ USD) *'}
                    </label>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={montoInput}
                      onChange={(e) => setMontoInput(e.target.value)}
                      placeholder={monedaEntrada === 'USD' ? 'Ej: 200.00' : 'Ej: 85.450,00'}
                      className="w-full px-4 py-3 rounded-2xl border-2 border-emerald-200 bg-emerald-50/40 text-lg font-black font-mono text-slate-900 focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] font-bold text-slate-500">Tasa BCV (Bs./$)</label>
                      <button
                        type="button"
                        onClick={handleConsultarBcvFecha}
                        disabled={isFetchingBcv}
                        className="text-[11px] font-bold text-blue-700 hover:text-blue-900 flex items-center gap-1 cursor-pointer disabled:opacity-50"
                      >
                        {isFetchingBcv ? <Loader2 className="w-3 h-3 animate-spin" /> : <RefreshCw className="w-3 h-3" />}
                        <span>BCV fecha</span>
                      </button>
                    </div>
                    <input
                      type="text"
                      inputMode="decimal"
                      value={tasaInput}
                      onChange={(e) => setTasaInput(e.target.value)}
                      placeholder="Ej: 450.00"
                      className="w-full px-4 py-3 rounded-2xl border border-slate-200 bg-white text-lg font-black font-mono text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                    {bcvStatusNote && <p className="text-[10px] font-semibold text-blue-700 mt-1">{bcvStatusNote}</p>}
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-500 block mb-1">
                      Fecha del Pago
                    </label>
                    <input
                      type="date"
                      value={fechaPago}
                      onChange={(e) => handleFechaPagoChange(e.target.value)}
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-500 block mb-1">Nº de Referencia (opcional)</label>
                    <input
                      type="text"
                      value={referenciaPago}
                      onChange={(e) => setReferenciaPago(e.target.value)}
                      placeholder="Últimos dígitos o ref."
                      className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-mono font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                    />
                  </div>
                </div>

                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 pt-1 min-w-0">
                  <label className="flex-1 min-w-0 flex items-center justify-center gap-2 px-4 py-2.5 rounded-2xl border border-dashed border-slate-300 hover:border-blue-400 bg-slate-50/70 hover:bg-blue-50/40 text-xs font-bold text-slate-700 transition-all cursor-pointer overflow-hidden">
                    {isCompressingCapture ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin text-blue-600 shrink-0" />
                        <span className="truncate">Optimizando imagen...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="w-4 h-4 text-blue-600 shrink-0" />
                        <span className="truncate">
                          {captureNombre ? `Capture: ${captureNombre}` : '+ Adjuntar Capture Bancario (opcional)'}
                        </span>
                      </>
                    )}
                    <input type="file" accept="image/*" onChange={handleCaptureChange} className="hidden" />
                  </label>

                  {captureBase64 && (
                    <div className="flex items-center justify-between sm:justify-start gap-2 px-3 py-1.5 bg-emerald-50 border border-emerald-200 rounded-2xl shrink-0">
                      <img
                        src={captureBase64}
                        alt="Vista previa capture"
                        className="w-9 h-9 object-cover rounded-lg border border-emerald-300"
                      />
                      <button
                        type="button"
                        onClick={() => {
                          setCaptureBase64('');
                          setCaptureNombre('');
                          setCaptureHash('');
                          setCaptureDupWarning('');
                        }}
                        className="p-1.5 text-rose-600 hover:bg-rose-100 rounded-lg cursor-pointer"
                        title="Quitar imagen"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>

                {captureDupWarning && (
                  <div className="p-2.5 rounded-xl bg-amber-50 border border-amber-300 text-[11px] font-bold text-amber-900">
                    {captureDupWarning}
                  </div>
                )}

                <div className="flex flex-wrap gap-3 pt-1">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoOpenWhatsApp}
                      onChange={(e) => setAutoOpenWhatsApp(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-blue-600"
                    />
                    <span>Abrir WhatsApp al emitir</span>
                  </label>

                  <label className="flex items-center gap-2 text-xs font-bold text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={autoSendEmail}
                      onChange={(e) => setAutoSendEmail(e.target.checked)}
                      className="w-4 h-4 rounded border-slate-300 text-sky-600"
                    />
                    <span>Enviar PDF por correo</span>
                  </label>
                </div>
              </>
            )}
          </div>

          <button
            type="submit"
            disabled={isSaving || isCompressingCapture}
            className="w-full py-3.5 px-6 bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] hover:brightness-110 disabled:opacity-50 text-white rounded-2xl font-black text-sm shadow-lg shadow-blue-900/20 flex items-center justify-center gap-2.5 transition-all cursor-pointer active:scale-[0.99]"
          >
            {isSaving && <Loader2 className="w-5 h-5 animate-spin" />}
            <span>{isSaving ? 'Registrando Pago...' : `Emitir Recibo (${nextNumeroRecibo}) y Descargar PDF`}</span>
          </button>
            </>
          )}
        </div>

        {/* COLUMNA DERECHA: VISTA PREVIA EN VIVO DEL RECIBO PDF */}
        <div className="lg:col-span-5 min-w-0 space-y-4 lg:sticky lg:top-6">
          <div className="bg-white rounded-3xl border border-blue-200/80 shadow-md overflow-hidden">
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] p-4 sm:p-5 text-white">
              <div className="flex items-center justify-between gap-2 mb-1">
                <span className="text-[10px] font-black uppercase tracking-widest text-sky-200">
                  Vista Previa del Recibo
                </span>
                <span className="px-2 py-0.5 rounded-full bg-white/15 text-[10px] font-bold shrink-0">
                  {monedaEntrada === 'VES' ? 'Base Bs.' : monedaEntrada === 'USD' ? 'Base USD' : 'Elige moneda'}
                </span>
              </div>
              <h4 className="text-sm sm:text-base font-black leading-snug break-words">
                {categoriaEspecial ? categoriaEspecial.toUpperCase() : 'TIPO DE PAGO POR DEFINIR'}
              </h4>
              <p className="text-xs text-blue-100/90 font-mono mt-0.5 break-words">
                Nº {nextNumeroRecibo} • {periodoReferenciaTexto || `Año Fiscal ${paymentAnio}`}
              </p>
            </div>

            <div className="p-4 sm:p-5 space-y-3.5 text-xs">
              <div className="flex items-center justify-between gap-2 bg-slate-50 p-3.5 rounded-2xl border border-slate-100">
                <div className="min-w-0">
                  <span className="text-[10px] uppercase font-bold text-slate-400 block">Beneficiario</span>
                  <span className="font-black text-slate-900 block truncate">{empleadoNombre || 'Por definir'}</span>
                  <span className="text-[11px] font-mono text-slate-500">{hasBeneficiarioPicked ? (cedula || 'V-') : 'Selecciona arriba'}</span>
                </div>
                {hasBeneficiarioPicked && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-white border border-slate-200 text-slate-600 shrink-0">
                    {excolaborador ? 'Excolaborador' : esHonorarios ? 'Honorarios' : selectedRecipientKey === 'manual' ? 'Externo' : 'Personal'}
                  </span>
                )}
              </div>

              <div className="p-3.5 rounded-2xl border border-slate-200 bg-white space-y-1">
                <span className="text-[10px] uppercase font-bold text-slate-400 block">Concepto</span>
                <p className="font-bold text-slate-800 break-words">
                  {conceptoDescripcion || categoriaEspecial || 'Elige el tipo de pago...'}
                </p>
                {observaciones.trim() && (
                  <p className="text-[11px] text-slate-500 italic break-words">Obs: {observaciones.trim()}</p>
                )}
              </div>

              <div className="p-4 rounded-2xl bg-emerald-50/80 border border-emerald-200 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3">
                <div className="min-w-0">
                  <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">
                    Total a Pagar
                  </span>
                  {monedaEntrada ? (
                    <>
                      <span className="text-lg sm:text-xl font-black text-emerald-950 font-mono block truncate">
                        Bs. {netoVes.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                      <span className="text-[11px] font-bold text-emerald-700 block mt-0.5">
                        Ref. $ {netoUsd.toFixed(2)} • Tasa BCV: {parsedTasa.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                      </span>
                    </>
                  ) : (
                    <span className="text-sm font-bold text-slate-500 block mt-0.5">
                      Elige Bs. o $ USD en el paso 3
                    </span>
                  )}
                </div>
                <div className="text-left sm:text-right text-[11px] text-emerald-900 pt-2 sm:pt-0 border-t sm:border-t-0 border-emerald-200/70 shrink-0">
                  <span className="font-bold block">{banco || 'Banco por definir'}</span>
                  <span className="text-emerald-700">{tipoPago || 'Modalidad por definir'}</span>
                  {referenciaPago && <span className="block font-mono font-bold">Ref: {referenciaPago}</span>}
                </div>
              </div>
            </div>
          </div>
        </div>
      </form>

      {/* TABLA INFERIOR: HISTORIAL DE PAGOS ESPECIALES Y BONOS EMITIDOS */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 lg:p-7 shadow-sm space-y-4">
        <div className="flex flex-col lg:flex-row justify-between items-start lg:items-center gap-3">
          <div>
            <h4 className="text-base sm:text-lg font-black text-slate-900">
              Historial de Bonificaciones, Utilidades y Pagos Especiales ({pagosEspecialesList.length})
            </h4>
            <p className="text-xs text-slate-500">
              Total acumulado filtrado: <strong>Bs. {totalVesEspeciales.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</strong>{' '}
              (Ref. <strong>$ {totalUsdEspeciales.toFixed(2)}</strong>)
            </p>
          </div>

          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 w-full lg:w-auto">
            <div className="relative w-full sm:w-64">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchEspecial}
                onChange={(e) => {
                  setSearchEspecial(e.target.value);
                  especialPagination.resetPage();
                }}
                placeholder="Buscar por nombre, Nº o ref..."
                className="w-full pl-9 pr-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-xs font-medium focus:outline-none focus:border-blue-500"
              />
            </div>

            <select
              value={filterCategoria}
              onChange={(e) => {
                setFilterCategoria(e.target.value);
                especialPagination.resetPage();
              }}
              className="w-full sm:w-auto px-3 py-2.5 sm:py-2 rounded-xl border border-slate-200 text-xs font-bold text-slate-700 bg-white focus:outline-none focus:border-blue-500"
            >
              <option value="todas">Todas las categorías</option>
              {CATEGORIAS_PAGO_ESPECIAL.map((c) => (
                <option key={c} value={c}>{c}</option>
              ))}
            </select>
          </div>
        </div>

        {pagosEspecialesList.length === 0 ? (
          <div className="py-10 text-center border-2 border-dashed border-slate-200 rounded-2xl bg-slate-50/50">
            <p className="text-sm font-bold text-slate-600">No hay pagos especiales o bonificaciones registradas con este filtro.</p>
            <p className="text-xs text-slate-400 mt-1">Usa el formulario superior para emitir el primer recibo RD-ESP.</p>
          </div>
        ) : (
          <>
            {/* Vista Móvil en Tarjetas */}
            <div className="md:hidden space-y-3">
              {especialPagination.paginatedItems.map((r) => {
                const titulo = getReciboNominaTitulo(r);
                const periodo = getReciboPeriodoTexto(r);
                return (
                  <div key={r.id} className="rounded-2xl border border-slate-200 bg-slate-50/60 p-4 space-y-3">
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5 mb-1">
                          <span className="px-2 py-0.5 rounded bg-blue-50 border border-blue-200 font-mono font-bold text-blue-700 text-[10px]">
                            {r.numeroRecibo}
                          </span>
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-black text-[10px]">
                            {titulo}
                          </span>
                          {r.excolaborador && (
                            <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[9px] font-black uppercase">
                              Excolaborador
                            </span>
                          )}
                        </div>
                        <h5 className="font-black text-slate-900 text-sm truncate">{r.empleadoNombre}</h5>
                        <p className="text-[11px] font-mono text-slate-500">{r.cedula}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <span className="font-black text-emerald-700 text-sm font-mono block">
                          Bs. {(r.netoPagarVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                        </span>
                        <span className="text-[11px] font-bold text-slate-500 font-mono">
                          Ref. $ {(r.netoPagarUsd || 0).toFixed(2)}
                        </span>
                      </div>
                    </div>

                    <div className="bg-white rounded-xl p-2.5 border border-slate-200/80 text-[11px] space-y-1">
                      <p className="font-semibold text-slate-700">{r.conceptos?.[0]?.concepto || titulo}</p>
                      <div className="flex flex-wrap items-center justify-between gap-1 text-slate-500">
                        <span>{periodo}{r.fechaPago ? ` • ${r.fechaPago}` : ''}</span>
                        <span>{r.banco} • {r.tipoPago}{r.referenciaPago ? ` (Ref: ${r.referenciaPago})` : ''}</span>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-2 pt-1">
                      <ReciboCaptureAction
                        recibo={r}
                        uploadingId={uploadingCaptureId}
                        onPreview={onPreviewCapture}
                        onAttachCapture={onAttachCapture}
                        variant="labeled"
                      />
                      <button
                        type="button"
                        onClick={() => onDescargarPdf(r)}
                        className="flex-1 min-h-[38px] px-3 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-bold inline-flex items-center justify-center gap-1.5 cursor-pointer"
                      >
                        <Download className="w-3.5 h-3.5" /> Descargar PDF
                      </button>
                      <button
                        type="button"
                        onClick={() => onEnviarWhatsApp(r)}
                        className="min-h-[38px] px-3 py-2 rounded-xl bg-emerald-50 border border-emerald-200 hover:bg-emerald-100 text-emerald-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                        title="Enviar por WhatsApp"
                      >
                        <MessageSquare className="w-3.5 h-3.5" /> WhatsApp
                      </button>
                      <button
                        type="button"
                        onClick={() => onEnviarEmail(r)}
                        disabled={sendingEmailId === r.id}
                        className="min-h-[38px] px-3 py-2 rounded-xl bg-sky-50 border border-sky-200 hover:bg-sky-100 text-sky-700 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                        title="Enviar PDF al Correo Electrónico"
                      >
                        {sendingEmailId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />} Correo
                      </button>
                      <button
                        type="button"
                        onClick={() => onEliminarRecibo(r)}
                        className="min-h-[38px] p-2 rounded-xl bg-rose-50 border border-rose-200 hover:bg-rose-100 text-rose-600 cursor-pointer"
                        title="Anular Recibo Especial"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Vista Escritorio / Tablet en Tabla */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 text-[10px] font-black uppercase tracking-wider text-slate-400">
                    <th className="py-3 px-2">Nº Recibo</th>
                    <th className="py-3 px-2">Beneficiario</th>
                    <th className="py-3 px-2">Tipo / Concepto</th>
                    <th className="py-3 px-2">Período / Fecha</th>
                    <th className="py-3 px-2">Banco / Ref.</th>
                    <th className="py-3 px-2 text-right">Monto Neto</th>
                    <th className="py-3 px-2 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {especialPagination.paginatedItems.map((r) => {
                    const titulo = getReciboNominaTitulo(r);
                    const periodo = getReciboPeriodoTexto(r);
                    return (
                      <tr key={r.id} className="hover:bg-slate-50/80 transition-colors">
                        <td className="py-3.5 px-2 font-mono font-bold text-blue-700 whitespace-nowrap text-[11px]">
                          {r.numeroRecibo}
                        </td>
                        <td className="py-3.5 px-2 max-w-[170px]">
                          <div className="font-extrabold text-slate-900 flex flex-wrap items-center gap-1">
                            <span className="leading-snug">{r.empleadoNombre}</span>
                            {r.excolaborador && (
                              <span className="px-1.5 py-0.5 rounded bg-purple-50 text-purple-700 border border-purple-200 text-[9px] font-black uppercase">
                                Excolaborador
                              </span>
                            )}
                          </div>
                          <span className="text-[11px] text-slate-500 font-mono block">{r.cedula}</span>
                        </td>
                        <td className="py-3.5 px-2 max-w-[190px]">
                          <span className="inline-block px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200 font-black text-[10px] leading-tight">
                            {titulo}
                          </span>
                          <span className="text-[11px] text-slate-500 block mt-0.5 truncate max-w-[180px]">
                            {r.conceptos?.[0]?.concepto}
                          </span>
                        </td>
                        <td className="py-3.5 px-2">
                          <span className="font-bold text-slate-800 block leading-snug">{periodo}</span>
                          {r.fechaPago && (
                            <span className="text-[10px] text-emerald-700 font-semibold block">Pagado: {r.fechaPago}</span>
                          )}
                        </td>
                        <td className="py-3.5 px-2">
                          <span className="font-bold text-slate-800 block leading-snug">{r.banco} • {r.tipoPago}</span>
                          {r.referenciaPago && (
                            <span className="text-[10px] font-mono text-slate-500 block">Ref: {r.referenciaPago}</span>
                          )}
                        </td>
                        <td className="py-3.5 px-2 text-right whitespace-nowrap">
                          <span className="font-black text-slate-900 font-mono block">
                            Bs. {(r.netoPagarVes || 0).toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
                          </span>
                          <span className="text-[11px] font-bold text-emerald-700 font-mono">
                            Ref. $ {(r.netoPagarUsd || 0).toFixed(2)}
                          </span>
                        </td>
                        <td className="py-3.5 px-2 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            <ReciboCaptureAction
                              recibo={r}
                              uploadingId={uploadingCaptureId}
                              onPreview={onPreviewCapture}
                              onAttachCapture={onAttachCapture}
                              variant="compact"
                            />
                            <button
                              type="button"
                              onClick={() => onDescargarPdf(r)}
                              className="p-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 cursor-pointer"
                              title="Descargar Recibo PDF"
                            >
                              <Download className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onEnviarWhatsApp(r)}
                              className="p-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-700 cursor-pointer"
                              title="Enviar por WhatsApp"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => onEnviarEmail(r)}
                              disabled={sendingEmailId === r.id}
                              className="p-1.5 rounded-xl bg-sky-50 hover:bg-sky-100 text-sky-700 cursor-pointer disabled:opacity-60"
                              title="Enviar PDF al Correo Electrónico"
                            >
                              {sendingEmailId === r.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                            </button>
                            <button
                              type="button"
                              onClick={() => onEliminarRecibo(r)}
                              className="p-1.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-600 cursor-pointer"
                              title="Anular Recibo Especial"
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

            <PaginationBar
              totalItems={especialPagination.totalItems}
              currentPage={especialPagination.page}
              pageSize={especialPagination.pageSize}
              onPageChange={especialPagination.setPage}
              onPageSizeChange={especialPagination.setPageSize}
              itemLabel="pagos"
            />
          </>
        )}
      </div>
    </div>
  );
}
