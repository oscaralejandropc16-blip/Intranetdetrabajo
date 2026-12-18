import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Award,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Eye,
  FileCheck2,
  History,
  Loader2,
  Mail,
  RefreshCw,
  RotateCcw,
  Search,
  Send,
  ShieldCheck,
  Stamp,
  Trash2,
  User,
  X,
} from 'lucide-react';
import {
  buildCierreConstancia,
  buildCuerpoConstanciaDefecto,
  computeNextCorrelativoConstancia,
  formatFechaConstanciaLarga,
  formatSueldoMensualDefecto,
  getTipoConstanciaEtiquetaCorta,
  getTipoConstanciaTitulo,
  type ConstanciaLaboral,
  type TipoConstancia,
} from '../../types/constancias';
import { isSameNominaPerson, type PlantillaEmpleadoNomina } from '../../types/nomina';
import {
  detectSocioFirmante,
  EMPRESA_CORPORATE_INFO,
  getSocioStaticAssets,
  type SocioFirmanteId,
} from '../../lib/pdfCorporateHeader';
import {
  supabaseAnularConstanciaLaboral,
  supabaseGetConstanciasLaborales,
  supabaseGetExcolaboradoresNomina,
  supabaseGetPlantillaNomina,
  supabaseSaveConstanciaLaboral,
} from '../../lib/supabaseAdapter';
import { exportarConstanciaLaboralPDF } from '../../lib/pdfExportConstancia';
import { enviarConstanciaPorCorreo, resolveEmployeeEmailAddress } from '../../lib/emailClient';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';

interface ModuloConstanciasLaboralesProps {
  currentUser?: string;
}

function getTodayIso(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}

export default function ModuloConstanciasLaborales({ currentUser }: ModuloConstanciasLaboralesProps) {
  const loggedUser = currentUser || localStorage.getItem('rd_user_name') || 'Jefatura';
  const loggedEmail = (() => {
    try {
      return localStorage.getItem('rd_user_email') || '';
    } catch {
      return '';
    }
  })();

  const defaultSocio: SocioFirmanteId =
    detectSocioFirmante(loggedUser) || detectSocioFirmante(loggedEmail) || 'victor';

  const [subTab, setSubTab] = useState<'emitir' | 'historial'>('emitir');
  const [constancias, setConstancias] = useState<ConstanciaLaboral[]>([]);
  const [workers, setWorkers] = useState<PlantillaEmpleadoNomina[]>([]);
  const [loading, setLoading] = useState(true);
  const [isEmitting, setIsEmitting] = useState(false);
  const [sendingRowId, setSendingRowId] = useState<string | null>(null);
  const [searchQuery, setSearchQuery] = useState('');

  // Estado del formulario en tiempo real
  const [selectedWorkerKey, setSelectedWorkerKey] = useState<string>('');
  const [tipo, setTipo] = useState<TipoConstancia>('trabajo');
  const [firmanteSocio, setFirmanteSocio] = useState<SocioFirmanteId>(defaultSocio);
  const [trabajadorNombre, setTrabajadorNombre] = useState('');
  const [trabajadorCedula, setTrabajadorCedula] = useState('');
  const [trabajadorCargo, setTrabajadorCargo] = useState('');
  const [trabajadorEmail, setTrabajadorEmail] = useState('');
  const [estadoLaboral, setEstadoLaboral] = useState<'activo' | 'retirado'>('activo');
  const [fechaIngreso, setFechaIngreso] = useState('');
  const [fechaEgreso, setFechaEgreso] = useState('');
  const [incluirSueldo, setIncluirSueldo] = useState(false);
  const [sueldoTexto, setSueldoTexto] = useState('');
  const [dirigidoA, setDirigidoA] = useState('A QUIEN PUEDA INTERESAR');
  const [ciudadEmision, setCiudadEmision] = useState('Valencia, Estado Carabobo');
  const [fechaEmision, setFechaEmision] = useState(getTodayIso);
  const [cuerpoTexto, setCuerpoTexto] = useState('');
  const [bodyManuallyEdited, setBodyManuallyEdited] = useState(false);

  const [alert, setAlert] = useState<{
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
    showCancel?: boolean;
    confirmText?: string;
    onConfirm?: () => void;
  }>({
    isOpen: false,
    type: 'info',
    title: '',
    message: '',
  });

  const loadData = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const [constList, activos, retirados] = await Promise.all([
        supabaseGetConstanciasLaborales(forceRefresh),
        supabaseGetPlantillaNomina().catch(() => []),
        supabaseGetExcolaboradoresNomina().catch(() => []),
      ]);
      setConstancias(constList);

      const mergedWorkers: PlantillaEmpleadoNomina[] = [];
      const addUnique = (w: PlantillaEmpleadoNomina, estado: 'activo' | 'retirado') => {
        const exists = mergedWorkers.some(m => isSameNominaPerson(m.nombre, w.nombre, m.email, w.email));
        if (!exists) mergedWorkers.push({ ...w, estadoLaboral: estado });
      };
      (activos || []).forEach(w => addUnique(w, 'activo'));
      (retirados || []).forEach(w => addUnique(w, 'retirado'));
      setWorkers(mergedWorkers);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  // Regenerar texto automático cuando no fue editado manualmente
  useEffect(() => {
    if (bodyManuallyEdited) return;
    setCuerpoTexto(
      buildCuerpoConstanciaDefecto({
        tipo,
        trabajadorNombre,
        trabajadorCedula,
        trabajadorCargo,
        estadoLaboral,
        fechaIngreso,
        fechaEgreso,
        incluirSueldo,
        sueldoTexto,
      })
    );
  }, [
    bodyManuallyEdited,
    tipo,
    trabajadorNombre,
    trabajadorCedula,
    trabajadorCargo,
    estadoLaboral,
    fechaIngreso,
    fechaEgreso,
    incluirSueldo,
    sueldoTexto,
  ]);

  const handleSelectWorker = async (workerId: string) => {
    setSelectedWorkerKey(workerId);
    setBodyManuallyEdited(false);

    if (!workerId || workerId === 'manual') {
      if (workerId === 'manual') {
        setTrabajadorNombre('');
        setTrabajadorCedula('');
        setTrabajadorCargo('');
        setTrabajadorEmail('');
        setEstadoLaboral('activo');
        setFechaIngreso('');
        setFechaEgreso('');
        setSueldoTexto('');
        setIncluirSueldo(false);
      }
      return;
    }

    const found = workers.find(w => w.id === workerId);
    if (!found) return;

    const workerEstado: 'activo' | 'retirado' = found.estadoLaboral === 'retirado' ? 'retirado' : 'activo';
    setTrabajadorNombre(found.nombre || '');
    setTrabajadorCedula(found.cedula || '');
    setTrabajadorCargo(found.cargo || '');
    setEstadoLaboral(workerEstado);
    setFechaIngreso(found.fechaIngreso || '');
    setFechaEgreso(workerEstado === 'retirado' ? (found.fechaEgreso || '') : '');
    setSueldoTexto(formatSueldoMensualDefecto(found.sueldoMensual));

    if (workerEstado === 'retirado') {
      setTipo('desempeno');
      setIncluirSueldo(false);
    }

    const resolvedEmail = await resolveEmployeeEmailAddress({
      explicitEmail: found.email,
      nombre: found.nombre,
      cedula: found.cedula,
      plantillaPersonal: workers,
    });
    setTrabajadorEmail(resolvedEmail || found.email || '');
  };

  const nextCorrelativo = useMemo(() => {
    const year = Number((fechaEmision || '').slice(0, 4)) || new Date().getFullYear();
    return computeNextCorrelativoConstancia(constancias, year);
  }, [constancias, fechaEmision]);

  const previewRecord: ConstanciaLaboral = useMemo(
    () => ({
      id: 'preview',
      numeroCorrelativo: nextCorrelativo,
      tipo,
      trabajadorNombre: trabajadorNombre.trim() || '[Nombre del Trabajador]',
      trabajadorCedula: trabajadorCedula.trim() || '[V-00.000.000]',
      trabajadorCargo: trabajadorCargo.trim() || '[Cargo desempeñado]',
      trabajadorEmail: trabajadorEmail.trim() || undefined,
      estadoLaboral,
      fechaIngreso: fechaIngreso || getTodayIso(),
      fechaEgreso: fechaEgreso || undefined,
      incluirSueldo,
      sueldoTexto: sueldoTexto.trim() || undefined,
      dirigidoA: dirigidoA.trim() || 'A QUIEN PUEDA INTERESAR',
      cuerpoTexto: cuerpoTexto.trim(),
      firmanteSocio,
      ciudadEmision: ciudadEmision.trim() || 'Valencia, Estado Carabobo',
      fechaEmision: fechaEmision || getTodayIso(),
      emitidoPor: loggedUser,
      createdAt: new Date().toISOString(),
    }),
    [
      nextCorrelativo,
      tipo,
      trabajadorNombre,
      trabajadorCedula,
      trabajadorCargo,
      trabajadorEmail,
      estadoLaboral,
      fechaIngreso,
      fechaEgreso,
      incluirSueldo,
      sueldoTexto,
      dirigidoA,
      cuerpoTexto,
      firmanteSocio,
      ciudadEmision,
      fechaEmision,
      loggedUser,
    ]
  );

  const firmanteStatic = useMemo(() => getSocioStaticAssets(firmanteSocio), [firmanteSocio]);
  const previewParagraphs = useMemo(
    () => (previewRecord.cuerpoTexto || '').split(/\n\s*\n/).map(p => p.trim()).filter(Boolean),
    [previewRecord.cuerpoTexto]
  );
  const previewCierre = useMemo(
    () => buildCierreConstancia(previewRecord.ciudadEmision, previewRecord.fechaEmision),
    [previewRecord.ciudadEmision, previewRecord.fechaEmision]
  );

  const validateBeforeEmit = (requireEmail: boolean): string | null => {
    if (!trabajadorNombre.trim()) return 'Indica el nombre completo del trabajador.';
    if (!trabajadorCedula.trim()) return 'Indica la cédula de identidad del trabajador.';
    if (!trabajadorCargo.trim()) return 'Indica el cargo ejercido por el trabajador.';
    if (!fechaIngreso.trim()) return 'Indica la fecha de ingreso / inicio de labores.';
    if (!cuerpoTexto.trim()) return 'El cuerpo de la carta no puede estar vacío.';
    if (requireEmail) {
      const cleanEmail = trabajadorEmail.trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(cleanEmail)) {
        return 'Para enviar por correo, ingresa un correo electrónico válido del trabajador.';
      }
    }
    return null;
  };

  const handleEmit = async (mode: 'download' | 'email') => {
    const validationError = validateBeforeEmit(mode === 'email');
    if (validationError) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Revisa los datos antes de emitir',
        message: validationError,
      });
      return;
    }

    setIsEmitting(true);
    try {
      const nowIso = new Date().toISOString();
      const draft: ConstanciaLaboral = {
        ...previewRecord,
        id: `const_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
        createdAt: nowIso,
      };

      const saved = await supabaseSaveConstanciaLaboral(draft);
      setConstancias(prev => [saved, ...prev.filter(c => c.id !== saved.id)]);

      if (mode === 'download') {
        await exportarConstanciaLaboralPDF(saved);
        setAlert({
          isOpen: true,
          type: 'success',
          title: 'Constancia Emitida y Descargada',
          message: `Se generó el PDF oficial ${saved.numeroCorrelativo} para ${saved.trabajadorNombre} con firma y sello del ${firmanteStatic.nombreCorto}.`,
        });
      } else {
        const emailRes = await enviarConstanciaPorCorreo({
          constancia: saved,
          destinoEmail: trabajadorEmail.trim(),
        });
        if (!emailRes.ok) {
          setAlert({
            isOpen: true,
            type: 'warning',
            title: 'Constancia guardada, pero el correo falló',
            message: `La constancia ${saved.numeroCorrelativo} quedó guardada en el Historial, pero no se pudo enviar a ${trabajadorEmail.trim()}: ${emailRes.errorMessage || 'Error del servidor de correo.'}`,
          });
          return;
        }

        const updatedWithEmail = await supabaseSaveConstanciaLaboral({
          ...saved,
          enviadoCorreoAt: new Date().toISOString(),
          enviadoCorreoPara: emailRes.to || trabajadorEmail.trim(),
        });
        setConstancias(prev => prev.map(c => (c.id === updatedWithEmail.id ? updatedWithEmail : c)));

        setAlert({
          isOpen: true,
          type: 'success',
          title: 'Constancia Enviada por Correo',
          message: `Se emitió ${updatedWithEmail.numeroCorrelativo} y se envió el PDF firmado y sellado a ${updatedWithEmail.enviadoCorreoPara}.`,
        });
      }
    } catch (err: any) {
      setAlert({
        isOpen: true,
        type: 'error',
        title: 'No se pudo emitir la constancia',
        message: err?.message || 'Error guardando la constancia en la nube.',
      });
    } finally {
      setIsEmitting(false);
    }
  };

  const handleResendHistoryEmail = async (c: ConstanciaLaboral) => {
    const resolved = await resolveEmployeeEmailAddress({
      explicitEmail: c.trabajadorEmail || c.enviadoCorreoPara,
      nombre: c.trabajadorNombre,
      cedula: c.trabajadorCedula,
      plantillaPersonal: workers,
    });
    if (!resolved) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Falta correo del trabajador',
        message: `No hay correo registrado para ${c.trabajadorNombre}. Cárgalo con "Usar base", escribe su correo y envíalo.`,
      });
      return;
    }

    setSendingRowId(c.id);
    try {
      const res = await enviarConstanciaPorCorreo({ constancia: c, destinoEmail: resolved });
      if (!res.ok) {
        setAlert({
          isOpen: true,
          type: 'error',
          title: 'Error enviando correo',
          message: res.errorMessage || 'No se pudo enviar el PDF por correo.',
        });
        return;
      }

      const updated = await supabaseSaveConstanciaLaboral({
        ...c,
        trabajadorEmail: resolved,
        enviadoCorreoAt: new Date().toISOString(),
        enviadoCorreoPara: res.to || resolved,
      });
      setConstancias(prev => prev.map(item => (item.id === updated.id ? updated : item)));
      setAlert({
        isOpen: true,
        type: 'success',
        title: 'Correo Enviado',
        message: `Se reenvió ${c.numeroCorrelativo} a ${res.to || resolved}.`,
      });
    } finally {
      setSendingRowId(null);
    }
  };

  const handleUseAsBase = (c: ConstanciaLaboral) => {
    setSelectedWorkerKey('manual');
    setTipo(c.tipo);
    setFirmanteSocio(c.firmanteSocio);
    setTrabajadorNombre(c.trabajadorNombre);
    setTrabajadorCedula(c.trabajadorCedula);
    setTrabajadorCargo(c.trabajadorCargo);
    setTrabajadorEmail(c.trabajadorEmail || c.enviadoCorreoPara || '');
    setEstadoLaboral(c.estadoLaboral);
    setFechaIngreso(c.fechaIngreso);
    setFechaEgreso(c.fechaEgreso || '');
    setIncluirSueldo(c.incluirSueldo);
    setSueldoTexto(c.sueldoTexto || '');
    setDirigidoA(c.dirigidoA || 'A QUIEN PUEDA INTERESAR');
    setCiudadEmision(c.ciudadEmision || 'Valencia, Estado Carabobo');
    setFechaEmision(getTodayIso());
    setCuerpoTexto(c.cuerpoTexto);
    setBodyManuallyEdited(true);
    setSubTab('emitir');
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const handleDeleteConstancia = (c: ConstanciaLaboral) => {
    setAlert({
      isOpen: true,
      type: 'error',
      title: '¿Anular constancia emitida?',
      message: `Se eliminará del historial la constancia ${c.numeroCorrelativo} de ${c.trabajadorNombre}.`,
      showCancel: true,
      confirmText: 'Sí, Anular',
      onConfirm: async () => {
        try {
          await supabaseAnularConstanciaLaboral(c);
          setConstancias(prev => prev.filter(item => item.id !== c.id));
        } catch (err: any) {
          setAlert({
            isOpen: true,
            type: 'error',
            title: 'Error anulando constancia',
            message: err?.message || 'No se pudo eliminar de la base de datos.',
          });
        }
      },
    });
  };

  const filteredHistorial = useMemo(() => {
    const q = searchQuery.toLowerCase().trim();
    if (!q) return constancias;
    return constancias.filter(c =>
      [c.numeroCorrelativo, c.trabajadorNombre, c.trabajadorCedula, c.trabajadorCargo, c.dirigidoA]
        .filter(Boolean)
        .some(val => String(val).toLowerCase().includes(q))
    );
  }, [constancias, searchQuery]);

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Header Principal */}
      <div className="bg-white border border-blue-200 rounded-3xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 flex items-center gap-3">
              <span className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-900/20">
                <Stamp className="w-5 h-5" />
              </span>
              <span>Constancias &amp; Cartas</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Emite constancias de trabajo o desempeño con vista preliminar, firma, sello y envío por correo.
            </p>
          </div>

          <button
            type="button"
            onClick={() => loadData(true)}
            disabled={loading}
            className="self-start sm:self-auto px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs flex items-center gap-2 transition-all cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>
        </div>

        {/* Pestañas y Firma Activa */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 border-t border-slate-100">
          <div className="inline-flex bg-blue-100/80 p-1 rounded-2xl border border-blue-200 self-start">
            <button
              type="button"
              onClick={() => setSubTab('emitir')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                subTab === 'emitir'
                  ? 'bg-white text-blue-700 shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileCheck2 className="w-4 h-4" />
              <span>Emitir Constancia</span>
            </button>
            <button
              type="button"
              onClick={() => setSubTab('historial')}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                subTab === 'historial'
                  ? 'bg-blue-700 text-white shadow-2xs font-black'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-4 h-4" />
              <span>Historial ({constancias.length})</span>
            </button>
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 font-medium">
            <ShieldCheck className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>
              Firma y Sello: <strong className="text-slate-800">{firmanteStatic.nombreCorto}</strong>
            </span>
          </div>
        </div>
      </div>

      {subTab === 'emitir' ? (
        <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
          {/* COLUMNA IZQUIERDA: FORMULARIO DE 3 PASOS */}
          <div className="xl:col-span-6 space-y-4">
            {/* Paso 1: Tipo y Firmante */}
            <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-3.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900 uppercase tracking-wider">
                  1. ¿Qué carta vas a emitir?
                </span>
                <span className="font-mono text-[11px] font-bold bg-blue-50 text-blue-700 border border-blue-200 px-2 py-0.5 rounded-lg">
                  {nextCorrelativo}
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  onClick={() => {
                    setTipo('trabajo');
                    setBodyManuallyEdited(false);
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                    tipo === 'trabajo'
                      ? 'bg-blue-50 border-blue-500 ring-2 ring-blue-500/15'
                      : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <FileCheck2 className={`w-5 h-5 shrink-0 mt-0.5 ${tipo === 'trabajo' ? 'text-blue-600' : 'text-slate-400'}`} />
                  <div>
                    <div className="text-xs font-black text-slate-900">Constancia de Trabajo</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Cargo, ingreso y sueldo opcional</div>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => {
                    setTipo('desempeno');
                    setIncluirSueldo(false);
                    setBodyManuallyEdited(false);
                  }}
                  className={`p-3 rounded-2xl border text-left transition-all cursor-pointer flex items-start gap-2.5 ${
                    tipo === 'desempeno'
                      ? 'bg-emerald-50 border-emerald-500 ring-2 ring-emerald-500/15'
                      : 'bg-slate-50/70 border-slate-200 hover:bg-slate-100'
                  }`}
                >
                  <Award className={`w-5 h-5 shrink-0 mt-0.5 ${tipo === 'desempeno' ? 'text-emerald-600' : 'text-slate-400'}`} />
                  <div>
                    <div className="text-xs font-black text-slate-900">Constancia de Desempeño</div>
                    <div className="text-[11px] text-slate-500 mt-0.5">Período desde/hasta y recomendación</div>
                  </div>
                </button>
              </div>

              <div className="pt-1 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-slate-600">Firma y Sello a nombre de:</span>
                <div className="inline-flex bg-slate-100 p-1 rounded-xl border border-slate-200">
                  <button
                    type="button"
                    onClick={() => setFirmanteSocio('victor')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      firmanteSocio === 'victor'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dr. Víctor Román
                  </button>
                  <button
                    type="button"
                    onClick={() => setFirmanteSocio('luis')}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold transition-all cursor-pointer ${
                      firmanteSocio === 'luis'
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    Dr. Luis Delgado
                  </button>
                </div>
              </div>
            </div>

            {/* Paso 2: Selección de Trabajador y Fechas */}
            <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-3.5">
              <span className="text-xs font-black text-slate-900 uppercase tracking-wider block">
                2. Datos del Trabajador y Período
              </span>

              <div>
                <label className="text-[11px] font-bold text-slate-700 block mb-1">
                  Elegir de la Plantilla de Kant (Activos y Retirados)
                </label>
                <div className="relative">
                  <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                  <select
                    value={selectedWorkerKey}
                    onChange={(e) => void handleSelectWorker(e.target.value)}
                    className="w-full bg-blue-50/60 border border-blue-200 hover:border-blue-400 text-slate-900 rounded-xl pl-9 pr-3 py-2.5 text-xs font-bold outline-none focus:ring-2 focus:ring-blue-500/20 cursor-pointer"
                  >
                    <option value="">Seleccionar trabajador para autocompletar...</option>
                    {workers.map(w => (
                      <option key={w.id} value={w.id}>
                        {w.nombre} — {w.cargo}{w.estadoLaboral === 'retirado' ? ' (Retirado)' : ''}
                      </option>
                    ))}
                    <option value="manual">Otro / Escribir datos manualmente</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Nombre Completo *</label>
                  <input
                    type="text"
                    value={trabajadorNombre}
                    onChange={(e) => setTrabajadorNombre(e.target.value)}
                    placeholder="Ej: Mariela Isabel Cordero"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Cédula de Identidad *</label>
                  <input
                    type="text"
                    value={trabajadorCedula}
                    onChange={(e) => setTrabajadorCedula(e.target.value)}
                    placeholder="Ej: V-20.444.081"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Cargo *</label>
                  <input
                    type="text"
                    value={trabajadorCargo}
                    onChange={(e) => setTrabajadorCargo(e.target.value)}
                    placeholder="Ej: Asistente Legal / Abogada"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Correo del Trabajador</label>
                  <input
                    type="email"
                    value={trabajadorEmail}
                    onChange={(e) => setTrabajadorEmail(e.target.value)}
                    placeholder="Necesario para enviar por correo"
                    className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Fecha Desde *</label>
                  <input
                    type="date"
                    value={fechaIngreso}
                    onChange={(e) => setFechaIngreso(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    {tipo === 'desempeno' || estadoLaboral === 'retirado' ? 'Fecha Hasta (si egresó)' : 'Fecha Hasta (opcional)'}
                  </label>
                  <input
                    type="date"
                    value={fechaEgreso}
                    onChange={(e) => setFechaEgreso(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Fecha de Emisión</label>
                  <input
                    type="date"
                    value={fechaEmision}
                    onChange={(e) => setFechaEmision(e.target.value)}
                    className="w-full px-2.5 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
              </div>

              {tipo === 'trabajo' && (
                <div className="bg-slate-50 border border-slate-200/80 rounded-2xl p-3 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-bold text-slate-800 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={incluirSueldo}
                      onChange={(e) => setIncluirSueldo(e.target.checked)}
                      className="rounded border-slate-300 text-blue-600 cursor-pointer"
                    />
                    <span>Incluir sueldo mensual en la constancia</span>
                  </label>
                  {incluirSueldo && (
                    <input
                      type="text"
                      value={sueldoTexto}
                      onChange={(e) => setSueldoTexto(e.target.value)}
                      placeholder="Ej: $ 240,00 USD mensuales (o equivalente en Bs.)"
                      className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                    />
                  )}
                </div>
              )}

              <div>
                <div className="flex items-center justify-between gap-2 mb-1">
                  <label className="text-[11px] font-bold text-slate-700">Dirigida a:</label>
                  <button
                    type="button"
                    onClick={() => setDirigidoA('A QUIEN PUEDA INTERESAR')}
                    className="text-[10px] font-bold text-blue-600 hover:underline cursor-pointer"
                  >
                    A quien pueda interesar
                  </button>
                </div>
                <input
                  type="text"
                  value={dirigidoA}
                  onChange={(e) => setDirigidoA(e.target.value)}
                  placeholder="Ej: A QUIEN PUEDA INTERESAR / BANESCO BANCO UNIVERSAL"
                  className="w-full px-3 py-2 bg-white border border-slate-200 rounded-xl text-xs font-bold text-slate-900 outline-none focus:border-blue-500"
                />
              </div>
            </div>

            {/* Paso 3: Redacción Editable */}
            <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900 uppercase tracking-wider">
                  3. Texto del Documento (Editable si deseas)
                </span>
                {bodyManuallyEdited && (
                  <button
                    type="button"
                    onClick={() => setBodyManuallyEdited(false)}
                    className="text-[11px] font-bold text-blue-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                  >
                    <RotateCcw className="w-3 h-3" /> Restaurar automático
                  </button>
                )}
              </div>

              <textarea
                rows={6}
                value={cuerpoTexto}
                onChange={(e) => {
                  setCuerpoTexto(e.target.value);
                  setBodyManuallyEdited(true);
                }}
                className="w-full px-3.5 py-2.5 bg-slate-50 focus:bg-white border border-slate-200 rounded-2xl text-xs leading-relaxed font-medium text-slate-800 outline-none focus:border-blue-500 resize-y"
              />
            </div>
          </div>

          {/* COLUMNA DERECHA: VISTA PRELIMINAR EN VIVO + BOTONES DE ACCIÓN */}
          <div className="xl:col-span-6 xl:sticky xl:top-4 space-y-3.5">
            {/* Barra de Acción Principal */}
            <div className="bg-white rounded-3xl border border-blue-200 p-4 shadow-xs space-y-3">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-black text-slate-900 flex items-center gap-1.5">
                  <Eye className="w-4 h-4 text-blue-600" />
                  <span>Vista Preliminar antes de Emitir</span>
                </span>
                <span className="text-[10px] font-bold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2 py-0.5 rounded-full">
                  Firma y Sello listos
                </span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
                <button
                  type="button"
                  disabled={isEmitting}
                  onClick={() => void handleEmit('download')}
                  className="px-4 py-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-2xl font-black text-xs inline-flex items-center justify-center gap-2 shadow-sm shadow-emerald-600/20 transition-all cursor-pointer disabled:opacity-60 active:scale-95"
                >
                  {isEmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
                  <span>Emitir y Descargar PDF</span>
                </button>

                <button
                  type="button"
                  disabled={isEmitting}
                  onClick={() => void handleEmit('email')}
                  className="px-4 py-3 bg-blue-600 hover:bg-blue-700 text-white rounded-2xl font-black text-xs inline-flex items-center justify-center gap-2 shadow-sm shadow-blue-600/20 transition-all cursor-pointer disabled:opacity-60 active:scale-95"
                >
                  {isEmitting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>Emitir y Enviar al Correo</span>
                </button>
              </div>
            </div>

            {/* Hoja Carta en Vivo */}
            <div className="bg-slate-100/80 border border-slate-200 rounded-3xl p-3 sm:p-4 shadow-inner">
              <div className="bg-white rounded-2xl border border-slate-200 shadow-md overflow-hidden text-slate-900">
                <div className="h-1.5 bg-[#0f172a]" />
                <div className="h-0.5 bg-[#c59b27]" />

                <div className="p-5 sm:p-7 space-y-5 text-[12px] leading-relaxed">
                  {/* Membrete */}
                  <div className="flex items-center gap-3 pb-3 border-b border-slate-200">
                    <img src="/logo.png" alt="Román & Delgado" className="w-11 h-11 object-contain shrink-0" />
                    <div className="min-w-0">
                      <div className="font-black text-sm text-slate-900 tracking-wide">
                        {EMPRESA_CORPORATE_INFO.razonSocial}
                      </div>
                      <div className="text-[9.5px] font-bold text-[#947218] uppercase tracking-wider">
                        Escritorio Jurídico &amp; Asesoría Corporativa
                      </div>
                      <div className="text-[9.5px] text-slate-500">
                        R.I.F.: {EMPRESA_CORPORATE_INFO.rif} &bull; {EMPRESA_CORPORATE_INFO.contacto}
                      </div>
                    </div>
                  </div>

                  {/* Referencia y Fecha */}
                  <div className="text-right space-y-0.5">
                    <div className="text-[10px] font-mono font-bold text-slate-500">
                      Ref.: {previewRecord.numeroCorrelativo}
                    </div>
                    <div className="text-[11px] font-semibold text-slate-700">
                      {(ciudadEmision || 'Valencia').split(',')[0].trim()}, {formatFechaConstanciaLarga(previewRecord.fechaEmision)}
                    </div>
                  </div>

                  {/* Destinatario */}
                  <div>
                    <div className="font-black text-[11px] text-slate-900 uppercase">
                      {previewRecord.dirigidoA}
                    </div>
                    <div className="text-[11px] text-slate-700">Presente.-</div>
                  </div>

                  {/* Título */}
                  <div className="text-center py-1">
                    <h4 className="inline-block font-black text-xs sm:text-sm tracking-wide text-slate-900 border-b-2 border-[#c59b27] pb-1 uppercase">
                      {getTipoConstanciaTitulo(previewRecord.tipo)}
                    </h4>
                  </div>

                  {/* Cuerpo */}
                  <div className="space-y-3 text-justify text-slate-800 text-[11.5px] sm:text-[12px] leading-relaxed">
                    {previewParagraphs.map((para, idx) => (
                      <p key={idx}>{para}</p>
                    ))}
                    <p>{previewCierre}</p>
                  </div>

                  {/* Firma y Sello en Vivo */}
                  <div className="pt-4 text-center space-y-2">
                    <div className="text-[11px] text-slate-700">Atentamente,</div>
                    <div className="relative h-24 flex items-end justify-center">
                      <img
                        src={firmanteStatic.firmaUrl}
                        alt={`Firma ${firmanteStatic.nombreCorto}`}
                        className="h-16 object-contain -translate-x-3 pointer-events-none select-none"
                      />
                      <img
                        src={firmanteStatic.selloUrl}
                        alt="Sello Román & Delgado"
                        className="h-20 object-contain translate-x-2 opacity-90 pointer-events-none select-none"
                      />
                    </div>
                    <div className="w-60 mx-auto border-t border-slate-400 pt-1.5 space-y-0.5">
                      <div className="font-black text-[11px] text-slate-900">{firmanteStatic.nombreCompleto}</div>
                      <div className="text-[10px] text-slate-600">
                        Abogado &bull; INPREABOGADO N° {firmanteStatic.ipsa}
                      </div>
                      <div className="text-[9.5px] font-bold text-slate-800">{EMPRESA_CORPORATE_INFO.razonSocial}</div>
                    </div>
                  </div>

                  {/* Pie */}
                  <div className="pt-2 border-t border-slate-200 text-center text-[9px] text-slate-400">
                    {EMPRESA_CORPORATE_INFO.direccion}
                  </div>
                </div>
              </div>
            </div>
          </div>
        </div>
      ) : (
        /* PESTAÑA HISTORIAL */
        <div className="bg-white rounded-3xl border border-slate-200/90 p-4 sm:p-5 shadow-2xs space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <h3 className="text-base font-black text-slate-900">
              Constancias Emitidas ({constancias.length})
            </h3>

            <div className="relative w-full sm:w-80">
              <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar trabajador, cédula o Nº..."
                className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-8 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>
          </div>

          {filteredHistorial.length === 0 ? (
            <div className="text-center py-12 bg-slate-50 rounded-2xl border border-dashed border-slate-300 text-slate-500 text-xs font-semibold">
              No hay constancias registradas todavía.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredHistorial.map(c => (
                <div
                  key={c.id}
                  className="rounded-2xl border border-slate-200 bg-slate-50/60 p-3.5 sm:p-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-mono text-[10px] font-bold bg-white border border-slate-200 px-2 py-0.5 rounded text-slate-700">
                        {c.numeroCorrelativo}
                      </span>
                      <span
                        className={`px-2 py-0.5 rounded-full text-[10px] font-black border ${
                          c.tipo === 'desempeno'
                            ? 'bg-emerald-50 text-emerald-800 border-emerald-200'
                            : 'bg-blue-50 text-blue-800 border-blue-200'
                        }`}
                      >
                        {getTipoConstanciaEtiquetaCorta(c.tipo)}
                      </span>
                      {c.enviadoCorreoPara && (
                        <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-sky-50 text-sky-800 border border-sky-200 text-[10px] font-bold">
                          <CheckCircle2 className="w-3 h-3" /> Enviada a {c.enviadoCorreoPara}
                        </span>
                      )}
                    </div>

                    <div className="font-extrabold text-slate-900 text-sm">
                      {c.trabajadorNombre}{' '}
                      <span className="font-mono text-xs font-semibold text-slate-500">({c.trabajadorCedula})</span>
                    </div>
                    <div className="text-[11px] text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-0.5">
                      <span>{c.trabajadorCargo}</span>
                      <span>•</span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3 h-3 text-slate-400" />
                        {formatFechaConstanciaLarga(c.fechaEmision)}
                      </span>
                      <span>•</span>
                      <span>Firmó: {c.firmanteSocio === 'luis' ? 'Dr. Luis Delgado' : 'Dr. Víctor Román'}</span>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => void exportarConstanciaLaboralPDF(c)}
                      className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5" /> PDF
                    </button>

                    <button
                      type="button"
                      disabled={sendingRowId === c.id}
                      onClick={() => void handleResendHistoryEmail(c)}
                      className="px-3 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                    >
                      {sendingRowId === c.id ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Mail className="w-3.5 h-3.5" />}
                      <span>Correo</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => handleUseAsBase(c)}
                      title="Cargar esta constancia en el editor como base"
                      className="px-3 py-1.5 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 rounded-xl text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
                    >
                      <Copy className="w-3.5 h-3.5" /> Usar base
                    </button>

                    <button
                      type="button"
                      onClick={() => handleDeleteConstancia(c)}
                      title="Anular constancia"
                      className="p-2 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-xl transition-colors cursor-pointer"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      <SystemAlertModal
        isOpen={alert.isOpen}
        type={alert.type}
        title={alert.title}
        message={alert.message}
        showCancel={alert.showCancel}
        confirmText={alert.confirmText || 'Entendido'}
        cancelText="Volver"
        onConfirm={alert.onConfirm}
        onClose={() => setAlert(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
