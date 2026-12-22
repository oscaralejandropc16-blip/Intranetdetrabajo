import { useEffect, useMemo, useState } from 'react';
import {
  AlertCircle,
  Bell,
  Briefcase,
  Calendar,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Edit3,
  ExternalLink,
  Mail,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import {
  TIPO_EVENTO_AGENDA_META,
  getCaracasTodayYmd,
  getTipoEventoMeta,
  sortEventosAgendaAsc,
  type EventoAgenda,
  type TipoEventoAgenda,
} from '../../types/agenda';
import {
  buildGoogleCalendarTemplateUrl,
  computeEndTimeHHmm,
  downloadEventoIcsFile,
} from '../../lib/googleCalendar';
import {
  DEFAULT_SYSTEM_USERS,
  supabaseDeleteEventoAgenda,
  supabaseGetDeletedUsers,
  supabaseGetEventosAgenda,
  supabaseGetExcolaboradoresNomina,
  supabaseGetExpedientes,
  supabaseGetSystemUsers,
  supabaseNotifyAgendaEvento,
  supabaseSaveEventoAgenda,
  type DeletedSystemUser,
  type SystemUser,
} from '../../lib/supabaseAdapter';
import type { PlantillaEmpleadoNomina } from '../../types/nomina';
import { enviarInvitacionAgendaPorCorreo } from '../../lib/emailClient';
import ExpedienteComboboxInput from '../recibos/ExpedienteComboboxInput';
import { getStoredExpedientes } from '../expedientes/mockExpedientesData';
import { syncGlobalModalScrollLock } from '../../lib/modalScrollLock';

const TITULO_PLACEHOLDERS: Record<TipoEventoAgenda, string> = {
  audiencia: 'Ej: Audiencia Preliminar — Tribunal 2do',
  actuacion: 'Ej: Consignar escrito o retirar oficios',
  vencimiento: 'Ej: Último día para promover pruebas',
  reunion: 'Ej: Reunión con cliente en el despacho',
};

interface ModuloAgendaAudienciasProps {
  currentUser: string;
  currentUserEmail?: string;
  isJefatura: boolean;
  expedientes?: any[];
}

interface TeamMemberOption {
  name: string;
  email: string;
  role: 'jefatura' | 'empleado' | 'sistemas';
  roleLabel: string;
}

const MESES_ES = [
  'Enero',
  'Febrero',
  'Marzo',
  'Abril',
  'Mayo',
  'Junio',
  'Julio',
  'Agosto',
  'Septiembre',
  'Octubre',
  'Noviembre',
  'Diciembre',
];

const MESES_CORTO_ES = [
  'ENE',
  'FEB',
  'MAR',
  'ABR',
  'MAY',
  'JUN',
  'JUL',
  'AGO',
  'SEP',
  'OCT',
  'NOV',
  'DIC',
];

const DIAS_SEMANA_CORTO = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb', 'Dom'];

function normalizeText(raw?: string): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function isValidEmail(raw?: string): boolean {
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(String(raw || '').trim());
}

function parseYmdParts(ymd: string): { year: number; month: number; day: number } | null {
  const m = String(ymd || '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  return { year: Number(m[1]), month: Number(m[2]), day: Number(m[3]) };
}

function addDaysYmd(ymd: string, deltaDays: number): string {
  const p = parseYmdParts(ymd);
  if (!p) return ymd;
  const dt = new Date(Date.UTC(p.year, p.month - 1, p.day + deltaDays));
  const y = dt.getUTCFullYear();
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const d = String(dt.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function formatFechaDisplay(ymd: string): string {
  const p = parseYmdParts(ymd);
  if (!p) return ymd;
  return `${String(p.day).padStart(2, '0')}/${String(p.month).padStart(2, '0')}/${p.year}`;
}

function isRetiredOrDeletedPerson(
  user: Partial<SystemUser>,
  deletedUsers: DeletedSystemUser[],
  retiredWorkers: PlantillaEmpleadoNomina[]
): boolean {
  const uname = normalizeText(user.username);
  const uemail = String(user.email || '').trim().toLowerCase();
  const ufull = normalizeText(user.fullName || user.username);

  if (!uname || uname === 'contador' || uemail === 'info@romanydelgado.com' || uemail === 'contador@romanydelgado.com') {
    return true;
  }
  if (uname === 'carmen' || ufull.includes('carmen luisa') || uemail.includes('abgcarmendelgado')) {
    return true;
  }

  for (const d of deletedUsers || []) {
    const dUser = normalizeText(d.username);
    const dMail = String(d.email || '').trim().toLowerCase();
    const dFull = normalizeText(d.fullName);
    if ((dUser && dUser === uname) || (dMail && uemail && dMail === uemail) || (dFull && ufull && dFull === ufull)) {
      return true;
    }
  }

  for (const r of retiredWorkers || []) {
    const rMail = String(r.email || '').trim().toLowerCase();
    const rFull = normalizeText(r.nombre);
    const sameFull =
      Boolean(rFull && ufull) &&
      (rFull === ufull || (rFull.length >= 8 && ufull.length >= 8 && (rFull.includes(ufull) || ufull.includes(rFull))));
    if ((rMail && uemail && rMail === uemail) || sameFull) {
      return true;
    }
  }

  return false;
}

function buildTeamDirectory(
  systemUsers: SystemUser[],
  deletedUsers: DeletedSystemUser[] = [],
  retiredWorkers: PlantillaEmpleadoNomina[] = []
): TeamMemberOption[] {
  const byEmail = new Map<string, TeamMemberOption>();
  const byName = new Map<string, TeamMemberOption>();
  const source = Array.isArray(systemUsers) && systemUsers.length > 0 ? systemUsers : DEFAULT_SYSTEM_USERS;

  for (const u of source) {
    if (u.active === false) continue;
    if (isRetiredOrDeletedPerson(u, deletedUsers, retiredWorkers)) continue;
    const cleanName = String(u.fullName || u.username || '').trim();
    const cleanEmail = String(u.email || '').trim().toLowerCase();
    if (!cleanName || !isValidEmail(cleanEmail)) continue;
    const normName = normalizeText(cleanName);
    if (byEmail.has(cleanEmail) || byName.has(normName)) continue;
    const item: TeamMemberOption = {
      name: cleanName,
      email: cleanEmail,
      role: u.role || 'empleado',
      roleLabel: u.role === 'jefatura' ? 'Jefatura' : u.department || 'Equipo',
    };
    byEmail.set(cleanEmail, item);
    byName.set(normName, item);
  }

  return Array.from(byEmail.values()).sort((a, b) => a.name.localeCompare(b.name, 'es'));
}

export default function ModuloAgendaAudiencias({
  currentUser,
  currentUserEmail = '',
  isJefatura,
  expedientes: expedientesProp,
}: ModuloAgendaAudienciasProps) {
  const todayYmd = getCaracasTodayYmd();
  const initialParts = parseYmdParts(todayYmd) || {
    year: new Date().getFullYear(),
    month: new Date().getMonth() + 1,
    day: new Date().getDate(),
  };

  const [eventos, setEventos] = useState<EventoAgenda[]>([]);
  const [loading, setLoading] = useState(true);
  const [expedientesList, setExpedientesList] = useState<any[]>(() =>
    Array.isArray(expedientesProp) && expedientesProp.length > 0
      ? expedientesProp
      : getStoredExpedientes()
  );
  const [teamDirectory, setTeamDirectory] = useState<TeamMemberOption[]>(() =>
    buildTeamDirectory([], [], [])
  );
  const jefaturaMembers = useMemo(
    () => teamDirectory.filter(m => m.role === 'jefatura'),
    [teamDirectory]
  );

  // Calendar month navigation & filters
  const [calYear, setCalYear] = useState(initialParts.year);
  const [calMonthIdx, setCalMonthIdx] = useState(initialParts.month - 1); // 0..11
  const [selectedDayYmd, setSelectedDayYmd] = useState<string | null>(null);
  const [tipoFilter, setTipoFilter] = useState<'all' | TipoEventoAgenda>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [showPastEvents, setShowPastEvents] = useState(false);

  // Modal & form state
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [editingEvento, setEditingEvento] = useState<EventoAgenda | null>(null);
  const [titulo, setTitulo] = useState('');
  const [tipo, setTipo] = useState<TipoEventoAgenda>('audiencia');
  const [fecha, setFecha] = useState(todayYmd);
  const [horaInicio, setHoraInicio] = useState('09:00');
  const [horaFin, setHoraFin] = useState('');
  const [lugar, setLugar] = useState('');
  const [expedienteRelacionado, setExpedienteRelacionado] = useState('');
  const [descripcion, setDescripcion] = useState('');
  const [destinatariosMode, setDestinatariosMode] = useState<'todos' | 'seleccion'>('todos');
  const [avisarAlEquipo, setAvisarAlEquipo] = useState(true);
  const [showExtraCampos, setShowExtraCampos] = useState(false);
  const [selectedEmails, setSelectedEmails] = useState<string[]>([]);
  const [notificarEnKant, setNotificarEnKant] = useState(true);
  const [enviarCorreoIcs, setEnviarCorreoIcs] = useState(true);
  const [saving, setSaving] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  // Action feedback & delete confirmation
  const [feedback, setFeedback] = useState<{
    type: 'success' | 'error';
    message: string;
    googleUrl?: string;
    evento?: EventoAgenda;
  } | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const loadAgendaData = async (forceRefresh = false) => {
    setLoading(true);
    try {
      const [eventsRes, usersRes, deletedRes, retiredRes, expRes] = await Promise.allSettled([
        supabaseGetEventosAgenda(forceRefresh),
        supabaseGetSystemUsers(false),
        supabaseGetDeletedUsers(),
        supabaseGetExcolaboradoresNomina(),
        Array.isArray(expedientesProp) && expedientesProp.length > 0
          ? Promise.resolve({ expedientes: expedientesProp })
          : supabaseGetExpedientes(),
      ]);

      if (eventsRes.status === 'fulfilled') {
        setEventos(sortEventosAgendaAsc(eventsRes.value || []));
      }
      const sysUsers = usersRes.status === 'fulfilled' ? usersRes.value || [] : [];
      const deletedUsers = deletedRes.status === 'fulfilled' ? deletedRes.value || [] : [];
      const retiredWorkers = retiredRes.status === 'fulfilled' ? retiredRes.value || [] : [];
      setTeamDirectory(buildTeamDirectory(sysUsers, deletedUsers, retiredWorkers));

      if (expRes.status === 'fulfilled') {
        const list = (expRes.value as any)?.expedientes || (expRes.value as any)?.data;
        if (Array.isArray(list) && list.length > 0) {
          setExpedientesList(list);
        }
      }
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAgendaData(false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    syncGlobalModalScrollLock();
    return () => { syncGlobalModalScrollLock(); };
  }, [isModalOpen]);

  useEffect(() => {
    if (Array.isArray(expedientesProp) && expedientesProp.length > 0) {
      setExpedientesList(expedientesProp);
    }
  }, [expedientesProp]);

  const canManageEvento = (ev: EventoAgenda): boolean => {
    if (isJefatura) return true;
    const meName = normalizeText(currentUser);
    const creatorName = normalizeText(ev.createdBy);
    if (meName && creatorName && meName === creatorName) return true;
    const meEmail = String(currentUserEmail || '').trim().toLowerCase();
    const creatorEmail = String(ev.createdByEmail || '').trim().toLowerCase();
    if (meEmail && creatorEmail && meEmail === creatorEmail) return true;
    return false;
  };

  // KPI metrics
  const next7EndYmd = useMemo(() => addDaysYmd(todayYmd, 7), [todayYmd]);
  const stats = useMemo(() => {
    let hoyCount = 0;
    let proximos7Count = 0;
    let futurosCount = 0;
    for (const ev of eventos) {
      if (ev.fecha === todayYmd) hoyCount++;
      if (ev.fecha >= todayYmd && ev.fecha <= next7EndYmd) proximos7Count++;
      if (ev.fecha >= todayYmd) futurosCount++;
    }
    return { hoyCount, proximos7Count, futurosCount };
  }, [eventos, todayYmd, next7EndYmd]);

  // Calendar grid for active month (Mon -> Sun)
  const calendarCells = useMemo(() => {
    const firstDayWeekday = new Date(calYear, calMonthIdx, 1).getDay();
    const leadingBlanks = (firstDayWeekday + 6) % 7; // Mon=0 ... Sun=6
    const daysInMonth = new Date(calYear, calMonthIdx + 1, 0).getDate();
    const cells: Array<{ day: number | null; ymd: string | null }> = [];
    for (let i = 0; i < leadingBlanks; i++) {
      cells.push({ day: null, ymd: null });
    }
    const mm = String(calMonthIdx + 1).padStart(2, '0');
    for (let d = 1; d <= daysInMonth; d++) {
      const dd = String(d).padStart(2, '0');
      cells.push({ day: d, ymd: `${calYear}-${mm}-${dd}` });
    }
    while (cells.length % 7 !== 0) {
      cells.push({ day: null, ymd: null });
    }
    return cells;
  }, [calYear, calMonthIdx]);

  const eventsByDay = useMemo(() => {
    const map = new Map<string, EventoAgenda[]>();
    for (const ev of eventos) {
      if (tipoFilter !== 'all' && ev.tipo !== tipoFilter) continue;
      const arr = map.get(ev.fecha) || [];
      arr.push(ev);
      map.set(ev.fecha, arr);
    }
    return map;
  }, [eventos, tipoFilter]);

  const filteredListEventos = useMemo(() => {
    const q = normalizeText(searchQuery);
    return sortEventosAgendaAsc(eventos).filter(ev => {
      if (tipoFilter !== 'all' && ev.tipo !== tipoFilter) return false;
      if (selectedDayYmd) {
        if (ev.fecha !== selectedDayYmd) return false;
      } else if (!showPastEvents && !q) {
        if (ev.fecha < todayYmd) return false;
      }
      if (q) {
        const blob = normalizeText(
          [
            ev.titulo,
            ev.lugar,
            ev.expedienteRelacionado,
            ev.descripcion,
            ev.createdBy,
            ...(ev.destinatariosNombres || []),
          ]
            .filter(Boolean)
            .join(' ')
        );
        if (!blob.includes(q)) return false;
      }
      return true;
    });
  }, [eventos, tipoFilter, selectedDayYmd, showPastEvents, searchQuery, todayYmd]);

  const goPrevMonth = () => {
    if (calMonthIdx === 0) {
      setCalYear(y => y - 1);
      setCalMonthIdx(11);
    } else {
      setCalMonthIdx(m => m - 1);
    }
  };

  const goNextMonth = () => {
    if (calMonthIdx === 11) {
      setCalYear(y => y + 1);
      setCalMonthIdx(0);
    } else {
      setCalMonthIdx(m => m + 1);
    }
  };

  const goToTodayMonth = () => {
    setCalYear(initialParts.year);
    setCalMonthIdx(initialParts.month - 1);
    setSelectedDayYmd(todayYmd);
  };

  const openCreateModal = (presetDate?: string) => {
    setEditingEvento(null);
    setTitulo('');
    setTipo('audiencia');
    setFecha(presetDate || selectedDayYmd || todayYmd);
    setHoraInicio('09:00');
    setHoraFin('');
    setLugar('');
    setExpedienteRelacionado('');
    setDescripcion('');
    setShowExtraCampos(false);
    if (isJefatura) {
      setAvisarAlEquipo(true);
      setDestinatariosMode('todos');
      setSelectedEmails([]);
      setNotificarEnKant(true);
      setEnviarCorreoIcs(true);
    } else {
      // Empleados: por defecto solo agendar sin avisar a terceros; solo pueden avisar a Jefatura
      setAvisarAlEquipo(false);
      setDestinatariosMode('seleccion');
      setSelectedEmails(jefaturaMembers.map(m => m.email));
      setNotificarEnKant(true);
      setEnviarCorreoIcs(false);
    }
    setFormError(null);
    setIsModalOpen(true);
  };

  const openEditModal = (ev: EventoAgenda) => {
    setEditingEvento(ev);
    setTitulo(ev.titulo || '');
    setTipo(ev.tipo || 'audiencia');
    setFecha(ev.fecha || todayYmd);
    setHoraInicio(ev.horaInicio || '09:00');
    setHoraFin(ev.horaFin || '');
    setLugar(ev.lugar || '');
    setExpedienteRelacionado(ev.expedienteRelacionado || '');
    setDescripcion(ev.descripcion || '');
    setShowExtraCampos(Boolean(ev.horaFin || ev.descripcion));
    const hasNotify = Boolean(ev.notificarEnKant || ev.enviarCorreoIcs);
    const activeEmailsSet = new Set(
      (isJefatura ? teamDirectory : jefaturaMembers).map(m => m.email.toLowerCase())
    );
    const filteredSavedEmails = (ev.destinatariosEmails || [])
      .map(e => e.toLowerCase())
      .filter(e => activeEmailsSet.has(e));

    if (isJefatura) {
      setAvisarAlEquipo(hasNotify);
      setDestinatariosMode(ev.destinatariosMode || 'todos');
      setSelectedEmails(filteredSavedEmails);
    } else {
      setAvisarAlEquipo(hasNotify && filteredSavedEmails.length > 0);
      setDestinatariosMode('seleccion');
      setSelectedEmails(
        filteredSavedEmails.length > 0 ? filteredSavedEmails : jefaturaMembers.map(m => m.email)
      );
    }
    setNotificarEnKant(hasNotify ? (ev.notificarEnKant ?? true) : false);
    setEnviarCorreoIcs(hasNotify ? (ev.enviarCorreoIcs ?? false) : false);
    setFormError(null);
    setIsModalOpen(true);
  };

  const toggleRecipientEmail = (email: string) => {
    const clean = email.toLowerCase();
    setSelectedEmails(prev =>
      prev.includes(clean) ? prev.filter(e => e !== clean) : [...prev, clean]
    );
  };

  const activarAvisos = (mode: 'todos' | 'seleccion') => {
    const nextMode = isJefatura ? mode : 'seleccion';
    setAvisarAlEquipo(true);
    setDestinatariosMode(nextMode);
    if (!isJefatura && selectedEmails.length === 0) {
      setSelectedEmails(jefaturaMembers.map(m => m.email));
    }
    if (!notificarEnKant && !enviarCorreoIcs) {
      setNotificarEnKant(true);
    }
  };

  const handleSaveEvento = async (e: React.FormEvent) => {
    e.preventDefault();
    setFormError(null);

    const cleanTitulo = titulo.trim();
    if (!cleanTitulo) {
      setFormError('Escribe el título de la audiencia, actuación o cita.');
      return;
    }
    if (!fecha) {
      setFormError('Selecciona la fecha del evento.');
      return;
    }
    if (!horaInicio) {
      setFormError('Indica la hora de inicio.');
      return;
    }

    const shouldNotifyKant = avisarAlEquipo && notificarEnKant;
    const shouldSendEmail = avisarAlEquipo && enviarCorreoIcs;
    const hasNotificationChannel = shouldNotifyKant || shouldSendEmail;
    const effectiveMode: 'todos' | 'seleccion' = isJefatura ? destinatariosMode : 'seleccion';
    const allowedDirectory = isJefatura ? teamDirectory : jefaturaMembers;

    const resolvedMembers = !hasNotificationChannel
      ? []
      : effectiveMode === 'todos'
        ? allowedDirectory
        : allowedDirectory.filter(m => selectedEmails.includes(m.email.toLowerCase()));

    if (hasNotificationChannel && effectiveMode === 'seleccion' && resolvedMembers.length === 0) {
      setFormError(
        isJefatura
          ? 'Marca al menos una persona o elige "Todo el equipo".'
          : 'Marca al menos un miembro de Jefatura o elige "No avisar".'
      );
      return;
    }

    const destinatariosNombres = resolvedMembers.map(m => m.name);
    const destinatariosEmails = !hasNotificationChannel
      ? []
      : Array.from(
          new Set(
            [
              ...resolvedMembers.map(m => m.email),
              ...(isJefatura && effectiveMode === 'todos' && isValidEmail(currentUserEmail)
                ? [String(currentUserEmail).trim().toLowerCase()]
                : []),
            ].filter(isValidEmail)
          )
        );

    const computedEnd = horaFin.trim()
      ? computeEndTimeHHmm(horaInicio, horaFin.trim())
      : undefined;

    const draftEvento: EventoAgenda = {
      id: editingEvento?.id || `ag_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      cloudId: editingEvento?.cloudId,
      titulo: cleanTitulo,
      tipo,
      fecha,
      horaInicio,
      horaFin: computedEnd,
      lugar: lugar.trim() || undefined,
      expedienteRelacionado: expedienteRelacionado.trim() || undefined,
      descripcion: descripcion.trim() || undefined,
      destinatariosMode: hasNotificationChannel ? effectiveMode : 'seleccion',
      destinatariosNombres,
      destinatariosEmails,
      notificarEnKant: shouldNotifyKant,
      enviarCorreoIcs: shouldSendEmail,
      createdBy: editingEvento?.createdBy || currentUser || 'Equipo KANT',
      createdByEmail: editingEvento?.createdByEmail || currentUserEmail || undefined,
      createdAt: editingEvento?.createdAt || new Date().toISOString(),
      updatedBy: editingEvento ? currentUser : undefined,
      updatedAt: editingEvento ? new Date().toISOString() : undefined,
    };

    setSaving(true);
    try {
      const saved = await supabaseSaveEventoAgenda(draftEvento);
      const googleUrl = buildGoogleCalendarTemplateUrl(saved);

      let kantNotifMsg = '';
      if (shouldNotifyKant) {
        const resNotif = await supabaseNotifyAgendaEvento({
          evento: saved,
          googleCalendarUrl: googleUrl,
          isUpdate: Boolean(editingEvento),
        });
        if (resNotif.inserted > 0) {
          kantNotifMsg = 'Notificación enviada en KANT';
        }
      }

      let emailMsg = '';
      let emailWarn = '';
      if (shouldSendEmail && destinatariosEmails.length > 0) {
        const resMail = await enviarInvitacionAgendaPorCorreo({
          evento: saved,
          recipients: destinatariosEmails,
        });
        if (resMail.ok) {
          saved.correoEnviadoCount = resMail.sent.length;
          emailMsg = `invitación enviada a ${resMail.sent.length} correo(s)`;
        } else {
          emailWarn = resMail.errorMessage || 'no se pudo enviar la invitación por correo';
        }
      }

      setEventos(prev =>
        sortEventosAgendaAsc([...prev.filter(item => item.id !== saved.id), saved])
      );

      // Jump calendar focus to saved event month & clear day block if another day was filtered
      const savedParts = parseYmdParts(saved.fecha);
      if (savedParts) {
        setCalYear(savedParts.year);
        setCalMonthIdx(savedParts.month - 1);
      }
      if (selectedDayYmd && selectedDayYmd !== saved.fecha) {
        setSelectedDayYmd(saved.fecha);
      }

      const summaryParts = [
        editingEvento ? 'Evento actualizado en la nube.' : 'Evento guardado en la nube.',
        kantNotifMsg,
        emailMsg,
      ].filter(Boolean);

      setFeedback({
        type: emailWarn ? 'error' : 'success',
        message: emailWarn
          ? `${summaryParts.join(' • ')} Aviso correo: ${emailWarn}`
          : summaryParts.join(' • '),
        googleUrl,
        evento: saved,
      });

      setIsModalOpen(false);
    } catch (err: any) {
      setFormError(err?.message || 'Ocurrió un error al guardar el evento en la nube.');
    } finally {
      setSaving(false);
    }
  };

  const handleConfirmDelete = async (ev: EventoAgenda) => {
    setDeletingId(ev.id);
    try {
      await supabaseDeleteEventoAgenda(ev);
      setEventos(prev => prev.filter(item => item.id !== ev.id));
      setConfirmDeleteId(null);
      setFeedback({
        type: 'success',
        message: `Evento "${ev.titulo}" eliminado de la agenda.`,
      });
    } catch (err: any) {
      setFeedback({
        type: 'error',
        message: err?.message || 'No se pudo eliminar el evento.',
      });
    } finally {
      setDeletingId(null);
    }
  };

  return (
    <div className="space-y-5">
      {/* Header Institucional */}
      <div className="bg-white border border-slate-200 rounded-xl p-4 sm:p-5 flex flex-col md:flex-row md:items-center justify-between gap-4 shadow-2xs">
        <div className="space-y-1">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-amber-300 flex items-center justify-center shrink-0">
              <Calendar className="w-5 h-5" />
            </div>
            <div>
              <h2 className="text-lg sm:text-xl font-extrabold text-slate-900 tracking-tight">
                Agenda & Audiencias
              </h2>
              <p className="text-xs sm:text-sm text-slate-600">
                Calendario compartido de audiencias, actuaciones, vencimientos y citas para todo el despacho.
              </p>
            </div>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={() => void loadAgendaData(true)}
            disabled={loading}
            className="px-3.5 py-2 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
          >
            <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            <span>Actualizar</span>
          </button>

          <button
            type="button"
            onClick={() => openCreateModal()}
            className="px-4 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs sm:text-sm font-bold inline-flex items-center gap-2 cursor-pointer shadow-xs"
          >
            <Plus className="w-4 h-4 text-amber-300" />
            <span>Nuevo Evento</span>
          </button>
        </div>
      </div>

      {/* Feedback Banner tras guardar o eliminar */}
      {feedback && (
        <div
          className={`border rounded-xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 ${
            feedback.type === 'success'
              ? 'bg-emerald-50 border-emerald-300 text-emerald-950'
              : 'bg-amber-50 border-amber-300 text-amber-950'
          }`}
        >
          <div className="flex items-start gap-2.5 text-sm font-medium">
            {feedback.type === 'success' ? (
              <CheckCircle2 className="w-5 h-5 text-emerald-700 shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
            )}
            <span>{feedback.message}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {feedback.googleUrl && (
              <a
                href={feedback.googleUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
              >
                <ExternalLink className="w-3.5 h-3.5 text-amber-300" />
                <span>Abrir en Google Calendar</span>
              </a>
            )}
            {feedback.evento && (
              <button
                type="button"
                onClick={() => downloadEventoIcsFile(feedback.evento!)}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Descargar cita</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setFeedback(null)}
              className="p-1.5 rounded-lg hover:bg-black/5 text-slate-600 cursor-pointer"
              aria-label="Cerrar aviso"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Para Hoy ({formatFechaDisplay(todayYmd)})
            </p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">{stats.hoyCount}</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-sky-50 border border-sky-200 text-sky-800 flex items-center justify-center font-bold text-sm">
            HOY
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Próximos 7 Días
            </p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">{stats.proximos7Count}</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-amber-50 border border-amber-200 text-amber-800 flex items-center justify-center">
            <Clock className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl p-4 flex items-center justify-between">
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-slate-500">
              Agenda Activa Total
            </p>
            <p className="text-2xl font-extrabold text-slate-900 mt-1">{stats.futurosCount}</p>
          </div>
          <div className="w-10 h-10 rounded-lg bg-slate-100 border border-slate-200 text-slate-800 flex items-center justify-center">
            <Calendar className="w-5 h-5" />
          </div>
        </div>
      </div>

      {/* Main Split View: Calendario Mensual + Lista Cronológica */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
        {/* Left: Calendario Mensual Visual */}
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl overflow-hidden shadow-2xs">
          <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={goPrevMonth}
                className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                title="Mes anterior"
              >
                <ChevronLeft className="w-4 h-4" />
              </button>
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900 min-w-[155px] text-center">
                {MESES_ES[calMonthIdx]} {calYear}
              </h3>
              <button
                type="button"
                onClick={goNextMonth}
                className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 cursor-pointer"
                title="Mes siguiente"
              >
                <ChevronRight className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={goToTodayMonth}
                className="px-3 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-100 text-slate-700 text-xs font-semibold cursor-pointer"
              >
                Hoy
              </button>
              {selectedDayYmd && (
                <button
                  type="button"
                  onClick={() => setSelectedDayYmd(null)}
                  className="px-3 py-1.5 rounded-lg border border-blue-300 bg-blue-50 hover:bg-blue-100 text-blue-900 text-xs font-semibold cursor-pointer"
                >
                  Ver todos
                </button>
              )}
            </div>
          </div>

          <div className="p-2.5 sm:p-4">
            {/* Weekday headers */}
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5 mb-1.5">
              {DIAS_SEMANA_CORTO.map(d => (
                <div
                  key={d}
                  className="text-center text-[11px] font-bold uppercase tracking-wider text-slate-500 py-1"
                >
                  {d}
                </div>
              ))}
            </div>

            {/* Day cells */}
            <div className="grid grid-cols-7 gap-1 sm:gap-1.5">
              {calendarCells.map((cell, idx) => {
                if (!cell.day || !cell.ymd) {
                  return (
                    <div
                      key={`empty_${idx}`}
                      className="min-h-[68px] sm:min-h-[90px] rounded-lg bg-slate-50/70 border border-slate-100"
                    />
                  );
                }

                const dayEvents = eventsByDay.get(cell.ymd) || [];
                const isToday = cell.ymd === todayYmd;
                const isSelected = cell.ymd === selectedDayYmd;

                return (
                  <button
                    key={cell.ymd}
                    type="button"
                    onClick={() =>
                      setSelectedDayYmd(prev => (prev === cell.ymd ? null : cell.ymd))
                    }
                    className={`min-h-[68px] sm:min-h-[90px] p-1 sm:p-1.5 rounded-lg border text-left flex flex-col justify-between transition-colors cursor-pointer ${
                      isSelected
                        ? 'border-slate-900 bg-slate-50 ring-1 ring-slate-900'
                        : isToday
                          ? 'border-blue-600 bg-blue-50/50 hover:bg-blue-50'
                          : 'border-slate-200 bg-white hover:bg-slate-50'
                    }`}
                  >
                    <div className="flex items-center justify-between w-full">
                      <span
                        className={`text-xs font-extrabold px-1.5 py-0.5 rounded ${
                          isToday
                            ? 'bg-blue-700 text-white'
                            : isSelected
                              ? 'bg-slate-900 text-white'
                              : 'text-slate-800'
                        }`}
                      >
                        {cell.day}
                      </span>
                      {dayEvents.length > 0 && (
                        <span className="text-[10px] font-bold text-slate-600 sm:hidden">
                          {dayEvents.length}
                        </span>
                      )}
                    </div>

                    <div className="space-y-0.5 w-full mt-1">
                      {dayEvents.slice(0, 2).map(ev => {
                        const meta = getTipoEventoMeta(ev.tipo);
                        return (
                          <div
                            key={ev.id}
                            className={`hidden sm:block text-[10px] font-semibold px-1.5 py-0.5 rounded-sm border truncate ${meta.badgeClass}`}
                            title={`${ev.horaInicio} ${ev.titulo}`}
                          >
                            {ev.horaInicio} {ev.titulo}
                          </div>
                        );
                      })}
                      {dayEvents.length > 2 && (
                        <div className="hidden sm:block text-[10px] font-bold text-slate-600 px-1">
                          +{dayEvents.length - 2} más
                        </div>
                      )}
                      {/* Mobile compact indicator bars */}
                      {dayEvents.length > 0 && (
                        <div className="flex sm:hidden flex-wrap gap-0.5 mt-1">
                          {dayEvents.slice(0, 3).map(ev => {
                            const meta = getTipoEventoMeta(ev.tipo);
                            return (
                              <span
                                key={ev.id}
                                className={`h-1.5 w-3 rounded-xs ${meta.dotClass}`}
                              />
                            );
                          })}
                        </div>
                      )}
                    </div>
                  </button>
                );
              })}
            </div>

            {selectedDayYmd && (
              <div className="mt-3 pt-3 border-t border-slate-200 flex items-center justify-between gap-2 text-xs">
                <span className="font-semibold text-slate-700">
                  Filtrando día: <strong>{formatFechaDisplay(selectedDayYmd)}</strong>
                </span>
                <button
                  type="button"
                  onClick={() => openCreateModal(selectedDayYmd)}
                  className="px-3 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white font-bold inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5 text-amber-300" />
                  <span>Agendar en esta fecha</span>
                </button>
              </div>
            )}
          </div>
        </div>

        {/* Right: Filtros y Próximos Eventos */}
        <div className="lg:col-span-5 space-y-3.5">
          <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 shadow-2xs">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-sm sm:text-base font-extrabold text-slate-900">
                {selectedDayYmd
                  ? `Eventos del ${formatFechaDisplay(selectedDayYmd)}`
                  : 'Próximos Eventos'}
              </h3>
              <label className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={showPastEvents}
                  onChange={e => setShowPastEvents(e.target.checked)}
                  className="rounded border-slate-300 text-slate-900"
                />
                <span>Ver pasados</span>
              </label>
            </div>

            {/* Search */}
            <div className="relative">
              <Search className="w-4 h-4 text-slate-600 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="text"
                value={searchQuery}
                onChange={e => setSearchQuery(e.target.value)}
                placeholder="Buscar título, tribunal o expediente..."
                className="w-full pl-9 pr-9 py-2.5 text-sm font-medium text-slate-900 placeholder:text-slate-500 placeholder:font-normal bg-slate-50 focus:bg-white border border-slate-300 hover:border-slate-400 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900 transition-colors"
              />
              {searchQuery && (
                <button
                  type="button"
                  onClick={() => setSearchQuery('')}
                  aria-label="Limpiar búsqueda"
                  className="p-1 rounded-md text-slate-500 hover:text-slate-800 hover:bg-slate-200/70 absolute right-2 top-1/2 -translate-y-1/2 cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            {/* Rectangular Type Segmented Filter (no rounded pills) */}
            <div className="grid grid-cols-5 gap-1 bg-slate-100 p-1 rounded-lg border border-slate-200">
              <button
                type="button"
                onClick={() => setTipoFilter('all')}
                className={`py-1.5 px-1 rounded-md text-[11px] font-bold cursor-pointer transition-colors ${
                  tipoFilter === 'all'
                    ? 'bg-slate-900 text-white shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todos
              </button>
              {(['audiencia', 'actuacion', 'vencimiento', 'reunion'] as TipoEventoAgenda[]).map(
                t => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTipoFilter(t)}
                    className={`py-1.5 px-1 rounded-md text-[11px] font-bold truncate cursor-pointer transition-colors ${
                      tipoFilter === t
                        ? 'bg-slate-900 text-white shadow-2xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {TIPO_EVENTO_AGENDA_META[t].shortLabel}
                  </button>
                )
              )}
            </div>
          </div>

          {/* Events List */}
          {loading && eventos.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
              Cargando eventos de la agenda...
            </div>
          ) : filteredListEventos.length === 0 ? (
            <div className="bg-white border border-slate-200 rounded-xl p-7 text-center space-y-2.5">
              <Calendar className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-bold text-slate-700">
                No hay eventos programados para esta vista.
              </p>
              <p className="text-xs text-slate-500">
                Crea una audiencia, actuación o cita para notificar al equipo y enviarlo a Google Calendar.
              </p>
              <button
                type="button"
                onClick={() => openCreateModal(selectedDayYmd || undefined)}
                className="px-3.5 py-2 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5 text-amber-300" />
                <span>Programar Evento</span>
              </button>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredListEventos.map(ev => {
                const meta = getTipoEventoMeta(ev.tipo);
                const p = parseYmdParts(ev.fecha);
                const isToday = ev.fecha === todayYmd;
                const isPast = ev.fecha < todayYmd;
                const editable = canManageEvento(ev);
                const gcalUrl = buildGoogleCalendarTemplateUrl(ev);

                return (
                  <div
                    key={ev.id}
                    className={`bg-white border rounded-xl p-4 space-y-3 shadow-2xs ${
                      isToday ? 'border-blue-400 bg-blue-50/20' : 'border-slate-200'
                    } ${isPast ? 'opacity-80' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex items-start gap-3 min-w-0">
                        {/* Rectangular Date Box */}
                        <div
                          className={`w-12 py-1.5 rounded-lg border text-center shrink-0 ${
                            isToday
                              ? 'bg-blue-700 border-blue-700 text-white'
                              : 'bg-slate-900 border-slate-900 text-white'
                          }`}
                        >
                          <div className="text-[10px] font-bold uppercase tracking-wider text-amber-300">
                            {p ? MESES_CORTO_ES[p.month - 1] : ''}
                          </div>
                          <div className="text-lg font-extrabold leading-tight">
                            {p ? String(p.day).padStart(2, '0') : '--'}
                          </div>
                        </div>

                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span
                              className={`px-2 py-0.5 rounded-md border text-[10px] font-extrabold uppercase tracking-wider ${meta.badgeClass}`}
                            >
                              {meta.shortLabel}
                            </span>
                            {isToday && (
                              <span className="px-2 py-0.5 rounded-md bg-blue-700 text-white text-[10px] font-extrabold uppercase tracking-wider">
                                HOY
                              </span>
                            )}
                            <span className="text-xs font-bold text-slate-700 inline-flex items-center gap-1">
                              <Clock className="w-3.5 h-3.5 text-slate-400" />
                              {ev.horaInicio}
                              {ev.horaFin ? ` – ${ev.horaFin}` : ''}
                            </span>
                          </div>

                          <h4 className="text-sm sm:text-base font-extrabold text-slate-900 break-words">
                            {ev.titulo}
                          </h4>
                        </div>
                      </div>
                    </div>

                    {/* Metadata */}
                    <div className="space-y-1.5 text-xs text-slate-600 pl-0 sm:pl-15">
                      {ev.lugar && (
                        <div className="flex items-start gap-1.5">
                          <MapPin className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span className="break-words">{ev.lugar}</span>
                        </div>
                      )}
                      {ev.expedienteRelacionado && (
                        <div className="flex items-start gap-1.5">
                          <Briefcase className="w-3.5 h-3.5 text-slate-400 shrink-0 mt-0.5" />
                          <span className="font-semibold text-slate-800 break-words">
                            {ev.expedienteRelacionado}
                          </span>
                        </div>
                      )}
                      {ev.descripcion && (
                        <p className="text-xs text-slate-700 bg-slate-50 border border-slate-200 rounded-lg p-2.5 whitespace-pre-line break-words">
                          {ev.descripcion}
                        </p>
                      )}
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-500 pt-0.5">
                        <span className="inline-flex items-center gap-1">
                          <Users className="w-3.5 h-3.5" />
                          {ev.destinatariosMode === 'todos'
                            ? 'Para: Todos en KANT'
                            : ev.destinatariosNombres.length > 0
                              ? `Para: ${ev.destinatariosNombres.join(', ')}`
                              : 'Solo en agenda (sin avisos)'}
                        </span>
                        <span>• Agendado por: {ev.createdBy}</span>
                      </div>
                    </div>

                    {/* Actions */}
                    <div className="pt-2.5 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <a
                          href={gcalUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-1.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-xs font-bold inline-flex items-center gap-1.5"
                        >
                          <ExternalLink className="w-3.5 h-3.5 text-amber-300" />
                          <span>Google Calendar</span>
                        </a>
                        <button
                          type="button"
                          onClick={() => downloadEventoIcsFile(ev)}
                          className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold inline-flex items-center gap-1.5 cursor-pointer"
                          title="Descargar cita para Apple Calendar, Outlook y Google Calendar"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>Descargar cita</span>
                        </button>
                      </div>

                      {editable && (
                        <div className="flex items-center gap-1.5">
                          {confirmDeleteId === ev.id ? (
                            <>
                              <button
                                type="button"
                                disabled={deletingId === ev.id}
                                onClick={() => void handleConfirmDelete(ev)}
                                className="px-2.5 py-1.5 rounded-lg bg-rose-700 hover:bg-rose-800 text-white text-xs font-bold cursor-pointer disabled:opacity-50"
                              >
                                {deletingId === ev.id ? 'Eliminando...' : 'Confirmar'}
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(null)}
                                className="px-2.5 py-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 text-xs font-semibold cursor-pointer"
                              >
                                Cancelar
                              </button>
                            </>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => openEditModal(ev)}
                                className="p-1.5 rounded-lg border border-slate-300 bg-white hover:bg-slate-50 text-slate-700 cursor-pointer"
                                title="Editar evento"
                              >
                                <Edit3 className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setConfirmDeleteId(ev.id)}
                                className="p-1.5 rounded-lg border border-rose-200 bg-rose-50 hover:bg-rose-100 text-rose-700 cursor-pointer"
                                title="Eliminar evento"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </>
                          )}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Create / Edit Modal */}
      {isModalOpen && (
        <div
          role="dialog"
          aria-modal="true"
          className="fixed inset-0 z-50 bg-slate-950/60 backdrop-blur-xs flex items-center justify-center p-2.5 sm:p-4"
        >
          <form
            onSubmit={handleSaveEvento}
            className="bg-white border border-slate-200 rounded-xl w-full max-w-xl shadow-2xl overflow-hidden flex flex-col max-h-[92vh]"
          >
            {/* Cabecera fija */}
            <div className="px-4 sm:px-5 py-3.5 bg-slate-900 text-white flex items-center justify-between shrink-0">
              <div className="flex items-center gap-2.5">
                <Calendar className="w-5 h-5 text-amber-300 shrink-0" />
                <h3 className="text-sm sm:text-base font-extrabold">
                  {editingEvento ? 'Editar Evento' : 'Agendar Evento'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
                aria-label="Cerrar ventana"
                className="p-1.5 rounded-lg hover:bg-white/10 text-slate-300 hover:text-white cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {/* Cuerpo limpio con scroll solo si hace falta */}
            <div className="p-4 sm:p-5 space-y-3.5 overflow-y-auto flex-1">
              {formError && (
                <div className="p-3 rounded-lg bg-rose-50 border border-rose-300 text-rose-900 text-xs font-semibold flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{formError}</span>
                </div>
              )}

              {/* 1. Tipo */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1.5">
                  ¿Qué tipo de evento es?
                </label>
                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(['audiencia', 'actuacion', 'vencimiento', 'reunion'] as TipoEventoAgenda[]).map(
                    t => {
                      const meta = TIPO_EVENTO_AGENDA_META[t];
                      const active = tipo === t;
                      return (
                        <button
                          key={t}
                          type="button"
                          onClick={() => setTipo(t)}
                          className={`px-3 py-2 rounded-lg border text-xs font-bold text-center transition-colors cursor-pointer ${
                            active
                              ? 'border-slate-900 bg-slate-900 text-white'
                              : 'border-slate-300 bg-white hover:bg-slate-50 text-slate-700'
                          }`}
                        >
                          {meta.shortLabel}
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              {/* 2. Título */}
              <div>
                <label className="block text-xs font-bold text-slate-700 mb-1">
                  ¿Qué actividad se realizará? *
                </label>
                <input
                  type="text"
                  required
                  value={titulo}
                  onChange={e => setTitulo(e.target.value)}
                  placeholder={TITULO_PLACEHOLDERS[tipo]}
                  className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900/15 focus:border-slate-900"
                />
              </div>

              {/* 3. Fecha, Hora y Lugar en una fila limpia */}
              <div className="grid grid-cols-2 sm:grid-cols-12 gap-3">
                <div className="col-span-1 sm:col-span-4">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Fecha *
                  </label>
                  <input
                    type="date"
                    required
                    value={fecha}
                    onChange={e => setFecha(e.target.value)}
                    className="w-full h-[38px] px-2.5 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div className="col-span-1 sm:col-span-3">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Hora *
                  </label>
                  <input
                    type="time"
                    required
                    value={horaInicio}
                    onChange={e => setHoraInicio(e.target.value)}
                    className="w-full h-[38px] px-2.5 py-2 text-sm text-slate-900 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>
                <div className="col-span-2 sm:col-span-5">
                  <label className="block text-xs font-bold text-slate-700 mb-1">
                    Lugar / Tribunal (opcional)
                  </label>
                  <input
                    type="text"
                    value={lugar}
                    onChange={e => setLugar(e.target.value)}
                    placeholder="Ej: Palacio de Justicia"
                    className="w-full h-[38px] px-3 py-2 text-sm text-slate-900 placeholder:text-slate-500 border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                  />
                </div>
              </div>

              {/* 4. Buscador de Expediente a todo lo ancho para mejor lectura */}
              <div>
                <ExpedienteComboboxInput
                  label="Expediente relacionado (opcional)"
                  hideHint
                  labelClassName="block text-xs font-bold text-slate-700 truncate"
                  inputClassName="w-full h-[40px] pl-9 pr-14 py-2 text-sm font-semibold bg-slate-50 focus:bg-white border border-slate-300 hover:border-slate-400 rounded-lg text-slate-900 placeholder:text-slate-500 placeholder:font-normal outline-none focus:border-slate-900 focus:ring-2 focus:ring-slate-900/10 transition-colors"
                  value={expedienteRelacionado}
                  expedientesList={expedientesList}
                  onChange={val => setExpedienteRelacionado(val)}
                  placeholder="Buscar por número, cliente o asunto (o escribir directo)..."
                />
              </div>

              {/* Extras opcionales ocultos por defecto para no recargar el formulario */}
              {!showExtraCampos ? (
                <button
                  type="button"
                  onClick={() => setShowExtraCampos(true)}
                  className="text-xs font-semibold text-blue-700 hover:text-blue-900 hover:underline inline-flex items-center gap-1 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Agregar nota o hora de finalización (opcional)</span>
                </button>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 p-3 rounded-lg bg-slate-50 border border-slate-200">
                  <div>
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Hora fin (opcional)
                    </label>
                    <input
                      type="time"
                      value={horaFin}
                      onChange={e => setHoraFin(e.target.value)}
                      className="w-full h-[38px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                    />
                  </div>
                  <div className="sm:col-span-2">
                    <label className="block text-xs font-bold text-slate-700 mb-1">
                      Nota breve (opcional)
                    </label>
                    <input
                      type="text"
                      value={descripcion}
                      onChange={e => setDescripcion(e.target.value)}
                      placeholder="Recaudos, enlace o comentario corto..."
                      className="w-full h-[38px] px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-slate-900"
                    />
                  </div>
                </div>
              )}

              {/* 5. Avisos simplificados: Jefatura puede avisar a equipo activo o personas; Empleados solo a Jefatura */}
              <div className="border border-slate-200 rounded-lg p-3 bg-slate-50 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="text-xs font-bold text-slate-800 inline-flex items-center gap-1.5">
                    <Users className="w-4 h-4 text-slate-600" />
                    ¿A quién avisar?
                  </span>
                  <div className="flex flex-wrap items-center gap-1.5">
                    {isJefatura ? (
                      <>
                        <button
                          type="button"
                          onClick={() => activarAvisos('todos')}
                          className={`px-2.5 py-1 rounded-md text-xs font-bold border cursor-pointer ${
                            avisarAlEquipo && destinatariosMode === 'todos'
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          Todo el equipo ({teamDirectory.length})
                        </button>
                        <button
                          type="button"
                          onClick={() => activarAvisos('seleccion')}
                          className={`px-2.5 py-1 rounded-md text-xs font-bold border cursor-pointer ${
                            avisarAlEquipo && destinatariosMode === 'seleccion'
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          Elegir personas
                        </button>
                        <button
                          type="button"
                          onClick={() => setAvisarAlEquipo(false)}
                          className={`px-2.5 py-1 rounded-md text-xs font-bold border cursor-pointer ${
                            !avisarAlEquipo
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          No avisar
                        </button>
                      </>
                    ) : (
                      <>
                        <button
                          type="button"
                          onClick={() => setAvisarAlEquipo(false)}
                          className={`px-2.5 py-1 rounded-md text-xs font-bold border cursor-pointer ${
                            !avisarAlEquipo
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          No avisar
                        </button>
                        <button
                          type="button"
                          onClick={() => activarAvisos('seleccion')}
                          className={`px-2.5 py-1 rounded-md text-xs font-bold border cursor-pointer ${
                            avisarAlEquipo
                              ? 'bg-slate-900 border-slate-900 text-white'
                              : 'bg-white border-slate-300 text-slate-700'
                          }`}
                        >
                          Avisar a Jefatura
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {!avisarAlEquipo ? (
                  <p className="text-xs text-slate-600">
                    Solo se guardará en el calendario sin enviar notificaciones ni correos.
                  </p>
                ) : (
                  <>
                    {(destinatariosMode === 'seleccion' || !isJefatura) && (
                      <div className="space-y-1.5 pt-1">
                        {isJefatura && (
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-600 font-medium">
                              {selectedEmails.length} seleccionado(s)
                            </span>
                            <div className="flex gap-2">
                              <button
                                type="button"
                                onClick={() => setSelectedEmails(teamDirectory.map(m => m.email))}
                                className="text-blue-700 font-bold hover:underline cursor-pointer"
                              >
                                Todos
                              </button>
                              <button
                                type="button"
                                onClick={() => setSelectedEmails([])}
                                className="text-slate-600 font-bold hover:underline cursor-pointer"
                              >
                                Ninguno
                              </button>
                            </div>
                          </div>
                        )}
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 max-h-32 overflow-y-auto pr-1">
                          {(isJefatura ? teamDirectory : jefaturaMembers).map(member => {
                            const checked = selectedEmails.includes(member.email.toLowerCase());
                            return (
                              <label
                                key={member.email}
                                className={`flex items-center gap-2 px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer ${
                                  checked
                                    ? 'bg-white border-slate-900 text-slate-900 font-semibold'
                                    : 'bg-white/70 border-slate-200 text-slate-600'
                                }`}
                              >
                                <input
                                  type="checkbox"
                                  checked={checked}
                                  onChange={() => toggleRecipientEmail(member.email)}
                                  className="rounded border-slate-300 text-slate-900"
                                />
                                <span className="truncate flex-1">{member.name}</span>
                              </label>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    <div className="flex flex-wrap items-center gap-x-5 gap-y-2 pt-2 border-t border-slate-200">
                      <label className="inline-flex items-center gap-2 text-xs text-slate-800 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={notificarEnKant}
                          onChange={e => setNotificarEnKant(e.target.checked)}
                          className="rounded border-slate-300 text-slate-900"
                        />
                        <Bell className="w-3.5 h-3.5 text-sky-700 shrink-0" />
                        <span>Aviso en KANT</span>
                      </label>

                      <label className="inline-flex items-center gap-2 text-xs text-slate-800 font-semibold cursor-pointer">
                        <input
                          type="checkbox"
                          checked={enviarCorreoIcs}
                          onChange={e => setEnviarCorreoIcs(e.target.checked)}
                          className="rounded border-slate-300 text-slate-900"
                        />
                        <Mail className="w-3.5 h-3.5 text-emerald-700 shrink-0" />
                        <span>Invitación por correo (Google Calendar)</span>
                      </label>
                    </div>
                  </>
                )}
              </div>
            </div>

            {/* Pie fijo: siempre visible en pantalla */}
            <div className="px-4 sm:px-5 py-3 bg-slate-50 border-t border-slate-200 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setIsModalOpen(false)}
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
                    <span>
                      {editingEvento
                        ? 'Guardar Cambios'
                        : avisarAlEquipo && (notificarEnKant || enviarCorreoIcs)
                          ? 'Guardar y Avisar'
                          : 'Guardar en Agenda'}
                    </span>
                  </>
                )}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
