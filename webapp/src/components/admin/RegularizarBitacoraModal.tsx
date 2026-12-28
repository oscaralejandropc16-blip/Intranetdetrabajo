import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Calendar as CalendarIcon,
  CheckCircle2,
  Clock,
  FileCheck2,
  Plus,
  RefreshCw,
  Trash2,
  UserCheck,
  X,
} from 'lucide-react';
import {
  DEFAULT_SYSTEM_USERS,
  getCanonicalBitacoraUserKey,
  getLocalTodayString,
  supabaseAdminRegularizarBitacora,
  supabaseGetDeletedUsers,
  supabaseGetExcolaboradoresNomina,
  supabaseGetSystemUsers,
  type DeletedSystemUser,
  type SystemUser,
} from '../../lib/supabaseAdapter';
import type { PlantillaEmpleadoNomina } from '../../types/nomina';
import { syncGlobalModalScrollLock } from '../../lib/modalScrollLock';

interface RegularizarBitacoraModalProps {
  isOpen: boolean;
  initialDraft?: any | null;
  allDrafts: any[];
  existingReports: any[];
  currentBossName: string;
  onClose: () => void;
  onSaved: (savedInfo: { user: string; fecha: string; draftId?: string }) => Promise<void> | void;
}

interface SimpleActRow {
  id: string;
  hora: string;
  numeroAsunto: string;
  partes: string;
  actuacion: string;
}

function normalizeStr(raw?: string | null): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function toInputHHmm(rawTime?: string | null, fallback = '08:30'): string {
  if (!rawTime) return fallback;
  const s = String(rawTime).trim();
  if (!s || s === 'N/A' || s === 'Pendiente') return fallback;

  if (s.includes('T')) {
    const dt = new Date(s);
    if (!isNaN(dt.getTime())) {
      try {
        const hhmm = new Intl.DateTimeFormat('en-GB', {
          timeZone: 'America/Caracas',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }).format(dt);
        if (/^\d{2}:\d{2}$/.test(hhmm)) return hhmm;
      } catch { /* ignore */ }
    }
  }

  const m = s.match(/(\d{1,2}):(\d{2})(?::\d{2})?\s*([ap]m)?/i);
  if (!m) return fallback;
  let h = parseInt(m[1], 10);
  const min = m[2].padStart(2, '0');
  const ampm = (m[3] || '').toUpperCase();
  if (ampm === 'PM' && h < 12) h += 12;
  if (ampm === 'AM' && h === 12) h = 0;
  if (h < 0 || h > 23) return fallback;
  return `${String(h).padStart(2, '0')}:${min}`;
}

function filterActiveEmployees(
  users: SystemUser[],
  deleted: DeletedSystemUser[],
  retired: PlantillaEmpleadoNomina[]
): SystemUser[] {
  const source = Array.isArray(users) && users.length > 0 ? users : DEFAULT_SYSTEM_USERS;
  const seen = new Set<string>();
  const out: SystemUser[] = [];

  for (const u of source) {
    if (u.active === false) continue;
    if (u.role === 'sistemas') continue;
    const uname = normalizeStr(u.username);
    const uemail = normalizeStr(u.email);
    const ufull = normalizeStr(u.fullName || u.username);

    if (!uname || uname === 'contador' || uname === 'carmen' || ufull.includes('carmen luisa') || uemail.includes('abgcarmendelgado')) {
      continue;
    }
    const isDel = deleted.some(d =>
      normalizeStr(d.username) === uname ||
      (uemail && normalizeStr(d.email) === uemail) ||
      normalizeStr(d.fullName) === ufull
    );
    const isRet = retired.some(r =>
      (uemail && normalizeStr(r.email) === uemail) ||
      normalizeStr(r.nombre) === ufull
    );
    if (isDel || isRet) continue;

    const key = getCanonicalBitacoraUserKey(u.fullName || u.username) || uname;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(u);
  }

  return out.sort((a, b) => (a.fullName || a.username).localeCompare(b.fullName || b.username, 'es'));
}

export default function RegularizarBitacoraModal({
  isOpen,
  initialDraft,
  allDrafts,
  existingReports,
  currentBossName,
  onClose,
  onSaved,
}: RegularizarBitacoraModalProps) {
  const todayStr = getLocalTodayString();
  const [employees, setEmployees] = useState<SystemUser[]>([]);
  const [selectedUser, setSelectedUser] = useState('');
  const [fecha, setFecha] = useState('');
  const [horaEntrada, setHoraEntrada] = useState('08:30');
  const [horaSalida, setHoraSalida] = useState('17:00');
  const [actRows, setActRows] = useState<SimpleActRow[]>([]);
  const [recoveredIngresos, setRecoveredIngresos] = useState<any[]>([]);
  const [recoveredProgramaciones, setRecoveredProgramaciones] = useState<any[]>([]);
  const [recoveredEvidences, setRecoveredEvidences] = useState<any[]>([]);
  const [ubicacionEntrada, setUbicacionEntrada] = useState('');
  const [matchedDraftId, setMatchedDraftId] = useState<string | undefined>(undefined);
  const [comentarioAdmin, setComentarioAdmin] = useState('Cierre regularizado por Jefatura (olvido de cierre del día).');
  const [aprobarDeInmediato, setAprobarDeInmediato] = useState(true);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    syncGlobalModalScrollLock();
    return () => { syncGlobalModalScrollLock(); };
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    let active = true;

    if (initialDraft?.user) {
      setSelectedUser(String(initialDraft.user));
      setFecha(String(initialDraft.date || initialDraft.fecha || '').slice(0, 10));
    } else {
      // Abrir siempre en blanco para evitar regularizar por error al empleado equivocado
      setSelectedUser('');
      setFecha('');
    }
    setComentarioAdmin('Cierre regularizado por Jefatura (olvido de cierre del día).');
    setAprobarDeInmediato(true);
    setErrorMsg(null);

    Promise.allSettled([
      supabaseGetSystemUsers(false),
      supabaseGetDeletedUsers(),
      supabaseGetExcolaboradoresNomina(),
    ]).then(([uRes, dRes, rRes]) => {
      if (!active) return;
      const list = filterActiveEmployees(
        uRes.status === 'fulfilled' ? uRes.value : [],
        dRes.status === 'fulfilled' ? dRes.value : [],
        rRes.status === 'fulfilled' ? rRes.value : []
      );
      setEmployees(list);
      if (initialDraft?.user) {
        const initKey = getCanonicalBitacoraUserKey(initialDraft.user);
        const found = list.find(u => getCanonicalBitacoraUserKey(u.fullName || u.username) === initKey);
        if (found) {
          setSelectedUser(found.fullName || found.username);
        }
      }
    });

    return () => { active = false; };
  }, [isOpen, initialDraft]);

  const matchingDraft = useMemo(() => {
    if (!selectedUser || !fecha) return null;
    const targetKey = getCanonicalBitacoraUserKey(selectedUser);
    if (
      initialDraft &&
      getCanonicalBitacoraUserKey(initialDraft.user) === targetKey &&
      String(initialDraft.date || initialDraft.fecha || '').slice(0, 10) === fecha
    ) {
      return initialDraft;
    }
    return (allDrafts || []).find(d => {
      const dKey = getCanonicalBitacoraUserKey(d.user || d.user_name);
      const dDate = String(d.date || d.fecha || '').slice(0, 10);
      return dKey === targetKey && dDate === fecha;
    }) || null;
  }, [allDrafts, fecha, initialDraft, selectedUser]);

  const existingReport = useMemo(() => {
    if (!selectedUser || !fecha) return null;
    const targetKey = getCanonicalBitacoraUserKey(selectedUser);
    return (existingReports || []).find(r => {
      const rKey = getCanonicalBitacoraUserKey(r.user || r.user_name || r.author_name);
      const rDate = String(r.date || r.fecha || '').slice(0, 10);
      return rKey === targetKey && rDate === fecha;
    }) || null;
  }, [existingReports, fecha, selectedUser]);

  useEffect(() => {
    if (!isOpen) return;
    if (matchingDraft) {
      setMatchedDraftId(matchingDraft.draftId || matchingDraft.id);
      setHoraEntrada(toInputHHmm(matchingDraft.clockIn, '08:30'));
      setHoraSalida('17:00');
      setUbicacionEntrada(matchingDraft.ubicacionEntrada || '');
      const acts = Array.isArray(matchingDraft.actuaciones) ? matchingDraft.actuaciones : [];
      setActRows(
        acts.map((a: any, idx: number) => ({
          id: a.id || `act_${idx}_${Date.now()}`,
          hora: a.hora || '10:00 AM',
          numeroAsunto: a.numeroAsunto || '',
          partes: a.partes || '',
          actuacion: a.actuacion || '',
        }))
      );
      setRecoveredIngresos(Array.isArray(matchingDraft.ingresos) ? matchingDraft.ingresos : []);
      setRecoveredProgramaciones(Array.isArray(matchingDraft.programaciones) ? matchingDraft.programaciones : []);
      setRecoveredEvidences(Array.isArray(matchingDraft.attachedFiles) ? matchingDraft.attachedFiles : []);
    } else if (existingReport) {
      setMatchedDraftId(undefined);
      setHoraEntrada(toInputHHmm(existingReport.clockIn, '08:30'));
      setHoraSalida(toInputHHmm(existingReport.clockOut, '17:00'));
      setUbicacionEntrada(existingReport.ubicacionEntrada || '');
      const acts = Array.isArray(existingReport.actuaciones) ? existingReport.actuaciones : [];
      setActRows(
        acts.map((a: any, idx: number) => ({
          id: a.id || `act_${idx}_${Date.now()}`,
          hora: a.hora || '10:00 AM',
          numeroAsunto: a.numeroAsunto || '',
          partes: a.partes || '',
          actuacion: a.actuacion || '',
        }))
      );
      setRecoveredIngresos(Array.isArray(existingReport.ingresos) ? existingReport.ingresos : []);
      setRecoveredProgramaciones(Array.isArray(existingReport.programaciones) ? existingReport.programaciones : []);
      setRecoveredEvidences(Array.isArray(existingReport.evidences) ? existingReport.evidences : []);
    } else {
      setMatchedDraftId(undefined);
      setHoraEntrada('08:30');
      setHoraSalida('17:00');
      setUbicacionEntrada('');
      setActRows([
        {
          id: `act_init_${Date.now()}`,
          hora: '09:00 AM',
          numeroAsunto: '',
          partes: '',
          actuacion: '',
        },
      ]);
      setRecoveredIngresos([]);
      setRecoveredProgramaciones([]);
      setRecoveredEvidences([]);
    }
  }, [isOpen, matchingDraft, existingReport]);

  if (!isOpen) return null;

  const handleAddActRow = () => {
    setActRows(prev => [
      ...prev,
      {
        id: `act_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
        hora: '10:00 AM',
        numeroAsunto: '',
        partes: '',
        actuacion: '',
      },
    ]);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!selectedUser.trim()) {
      setErrorMsg('Selecciona el colaborador.');
      return;
    }
    if (!fecha) {
      setErrorMsg('Selecciona la fecha olvidada.');
      return;
    }

    const cleanedActs = actRows
      .filter(r => r.actuacion.trim() || r.numeroAsunto.trim())
      .map(r => ({
        id: r.id,
        hora: r.hora || '09:00 AM',
        numeroAsunto: r.numeroAsunto.trim() || 'Gestión del Día',
        partes: r.partes.trim() || 'Despacho R&D',
        actuacion: r.actuacion.trim() || 'Jornada laborada y regularizada por Jefatura.',
        observaciones: '',
        estado: 'Completada',
      }));

    const finalActs =
      cleanedActs.length > 0 || recoveredIngresos.length > 0 || recoveredProgramaciones.length > 0
        ? cleanedActs
        : [
            {
              id: `act_reg_${Date.now()}`,
              hora: horaEntrada,
              numeroAsunto: 'Cierre Regularizado',
              partes: 'Román & Delgado',
              actuacion: 'Jornada laboral cumplida y regularizada por Jefatura (cierre olvidado en el sistema).',
              observaciones: '',
              estado: 'Completada',
            },
          ];

    setSaving(true);
    try {
      await supabaseAdminRegularizarBitacora({
        targetUser: selectedUser,
        fecha,
        horaEntrada,
        horaSalida,
        actuaciones: finalActs,
        ingresos: recoveredIngresos,
        programaciones: recoveredProgramaciones,
        evidences: recoveredEvidences,
        ubicacionEntrada: ubicacionEntrada || 'Regularizada por Jefatura',
        ubicacionSalida: 'Regularizada por Jefatura',
        comentarioAdmin: comentarioAdmin.trim() || 'Cierre regularizado por Jefatura.',
        supervisadoPor: currentBossName,
        aprobar: aprobarDeInmediato,
        draftId: matchedDraftId,
      });
      await onSaved({ user: selectedUser, fecha, draftId: matchedDraftId });
      onClose();
    } catch (err: any) {
      setErrorMsg(err?.message || 'No se pudo guardar la bitácora regularizada.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4"
    >
      <form
        onSubmit={handleSubmit}
        className="bg-white border border-slate-200 rounded-2xl w-full max-w-2xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
      >
        <div className="px-5 py-4 bg-slate-900 text-white flex items-center justify-between shrink-0">
          <div className="flex items-center gap-2.5">
            <FileCheck2 className="w-5 h-5 text-amber-300 shrink-0" />
            <div>
              <h3 className="text-sm sm:text-base font-extrabold">
                Regularizar y Cerrar Bitácora Olvidada
              </h3>
              <p className="text-[11px] text-slate-300">
                Recupera el borrador si existe o registra el cierre oficial de una fecha pasada.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar ventana"
            className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1">
          {errorMsg && (
            <div className="p-3 rounded-xl bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}

          {/* Colaborador y Fecha */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Colaborador *
              </label>
              <div className="relative">
                <UserCheck className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <select
                  required
                  value={selectedUser}
                  onChange={e => setSelectedUser(e.target.value)}
                  className="w-full h-[38px] pl-9 pr-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                >
                  <option value="">-- Selecciona colaborador --</option>
                  {employees.map(u => {
                    const label = u.fullName || u.username;
                    return (
                      <option key={u.id} value={label}>
                        {label}
                      </option>
                    );
                  })}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Fecha de la jornada *
              </label>
              <div className="relative">
                <CalendarIcon className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="date"
                  max={todayStr}
                  required
                  value={fecha}
                  onChange={e => setFecha(e.target.value)}
                  className="w-full h-[38px] pl-9 pr-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Estado detectado para esa fecha */}
          {!selectedUser || !fecha ? (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 text-xs">
              Elige arriba el <strong>colaborador</strong> y la <strong>fecha</strong> para revisar si dejó un borrador guardado o registrar su cierre manualmente.
            </div>
          ) : matchingDraft ? (
            <div className="p-3 rounded-xl bg-emerald-50 border border-emerald-300 text-emerald-950 text-xs font-medium flex items-start gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0 mt-0.5" />
              <span>
                <strong>¡Borrador recuperado en la nube!</strong> Se cargaron{' '}
                {Array.isArray(matchingDraft.actuaciones) ? matchingDraft.actuaciones.length : 0} actuación(es),{' '}
                {Array.isArray(matchingDraft.ingresos) ? matchingDraft.ingresos.length : 0} ingreso(s) y{' '}
                {Array.isArray(matchingDraft.programaciones) ? matchingDraft.programaciones.length : 0} programación(es) de ese día.
              </span>
            </div>
          ) : existingReport ? (
            <div className="p-3 rounded-xl bg-blue-50 border border-blue-300 text-blue-950 text-xs font-medium flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <span>
                <strong>Ya existe una bitácora cerrada ese día</strong> ({existingReport.clockIn} – {existingReport.clockOut}). Si guardas cambios aquí, se actualizará ese registro.
              </span>
            </div>
          ) : (
            <div className="p-3 rounded-xl bg-slate-50 border border-slate-200 text-slate-700 text-xs">
              No quedó borrador abierto de ese día en la nube. Puedes anotar el horario y lo realizado abajo para dejarla cerrada oficialmente.
            </div>
          )}

          {/* Horas */}
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Hora de Entrada *
              </label>
              <div className="relative">
                <Clock className="w-4 h-4 text-emerald-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="time"
                  required
                  value={horaEntrada}
                  onChange={e => setHoraEntrada(e.target.value)}
                  className="w-full h-[38px] pl-9 pr-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Hora de Salida *
              </label>
              <div className="relative">
                <Clock className="w-4 h-4 text-rose-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="time"
                  required
                  value={horaSalida}
                  onChange={e => setHoraSalida(e.target.value)}
                  className="w-full h-[38px] pl-9 pr-3 text-sm font-semibold text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                />
              </div>
            </div>
          </div>

          {/* Actuaciones de la jornada */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-bold text-slate-800">
                Actuaciones / Actividades del día ({actRows.length})
              </label>
              <button
                type="button"
                onClick={handleAddActRow}
                className="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-slate-200 text-slate-800 text-xs font-bold inline-flex items-center gap-1 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Agregar actuación</span>
              </button>
            </div>

            {actRows.length === 0 ? (
              <p className="text-xs text-slate-500 italic">
                Si no agregas filas, se registrará automáticamente como jornada regularizada por Jefatura.
              </p>
            ) : (
              <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                {actRows.map((row, idx) => (
                  <div key={row.id} className="p-2.5 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                    <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center">
                      <input
                        type="text"
                        value={row.numeroAsunto}
                        onChange={e =>
                          setActRows(prev => prev.map((r, i) => (i === idx ? { ...r, numeroAsunto: e.target.value } : r)))
                        }
                        placeholder="Asunto / Expediente (ej: OX 1109)"
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500"
                      />
                      <input
                        type="text"
                        value={row.partes}
                        onChange={e =>
                          setActRows(prev => prev.map((r, i) => (i === idx ? { ...r, partes: e.target.value } : r)))
                        }
                        placeholder="Cliente / Partes (opcional)"
                        className="sm:col-span-5 px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500"
                      />
                      <button
                        type="button"
                        onClick={() => setActRows(prev => prev.filter((_, i) => i !== idx))}
                        title="Quitar fila"
                        className="sm:col-span-2 p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 flex items-center justify-center cursor-pointer"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <input
                      type="text"
                      value={row.actuacion}
                      onChange={e =>
                        setActRows(prev => prev.map((r, i) => (i === idx ? { ...r, actuacion: e.target.value } : r)))
                      }
                      placeholder="Descripción breve de lo realizado ese día..."
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 rounded-lg text-slate-900 placeholder:text-slate-500"
                    />
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Nota de regularización */}
          <div className="space-y-2.5 pt-1 border-t border-slate-200">
            <div>
              <label className="block text-xs font-bold text-slate-700 mb-1">
                Nota de Jefatura / Observación
              </label>
              <input
                type="text"
                value={comentarioAdmin}
                onChange={e => setComentarioAdmin(e.target.value)}
                className="w-full px-3 py-2 text-xs sm:text-sm bg-white border border-slate-300 rounded-lg text-slate-900 focus:outline-none focus:border-slate-900"
              />
            </div>

            <label className="inline-flex items-center gap-2 text-xs font-semibold text-slate-800 cursor-pointer">
              <input
                type="checkbox"
                checked={aprobarDeInmediato}
                onChange={e => setAprobarDeInmediato(e.target.checked)}
                className="rounded border-slate-300 text-slate-900"
              />
              <span>Dejar marcada como Revisada / Aprobada ({currentBossName})</span>
            </label>
          </div>
        </div>

        <div className="px-5 py-3.5 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onClose}
            disabled={saving}
            className="px-4 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-sm font-semibold cursor-pointer"
          >
            Cancelar
          </button>
          <button
            type="submit"
            disabled={saving}
            className="px-5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-sm font-bold inline-flex items-center gap-2 cursor-pointer disabled:opacity-60"
          >
            {saving ? (
              <>
                <RefreshCw className="w-4 h-4 animate-spin text-amber-300" />
                <span>Guardando...</span>
              </>
            ) : (
              <>
                <CheckCircle2 className="w-4 h-4 text-amber-300" />
                <span>Guardar y Cerrar Bitácora</span>
              </>
            )}
          </button>
        </div>
      </form>
    </div>
  );
}
