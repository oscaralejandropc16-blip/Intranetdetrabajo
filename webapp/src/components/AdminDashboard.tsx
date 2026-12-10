import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, Filter, AlertCircle, FileText, CheckCircle2, MessageSquare, X, Clock, Calendar as CalendarIcon, CheckCircle, Activity, MapPin, BookOpen, History, Send, Download, ChevronDown, ChevronUp, Zap, Loader2, Trash2, ShieldCheck, Lock, Paperclip, Scale, RotateCcw, ChevronLeft, ChevronRight, Receipt, FolderSearch, Wallet, Cpu, Eye, Briefcase, CheckSquare, FileCheck2, Mail } from 'lucide-react';
import { format, subDays } from 'date-fns';
import { es } from 'date-fns/locale';
import api, { uploadPdfInChunks, submitToServer, dataUrlToFile } from '../lib/api';
import { supabase } from '../lib/supabase';
import SystemAlertModal, { type AlertType } from './common/SystemAlertModal';
import TabRegistroDiario from './employee/TabRegistroDiario';
import TabLibroIngresos from './employee/TabLibroIngresos';
import TabAgenda from './employee/TabAgenda';
import TabHistorial from './employee/TabHistorial';
import ModuloExpedientes from './expedientes/ModuloExpedientes';
import ModuloGastos from './gastos/ModuloGastos';
import ModuloBibliotecaArchivos from './expedientes/ModuloBibliotecaArchivos';
import ModuloNominaJefatura from './nomina/ModuloNominaJefatura';
import ModuloNominaEmpleado from './nomina/ModuloNominaEmpleado';
import ModuloControlUsuarios from './sistemas/ModuloControlUsuarios';
import ModuloBolsaEmpleo from './talento/ModuloBolsaEmpleo';
import ModuloAsignacionTareas from './tareas/ModuloAsignacionTareas';
import ModuloComunicadosCorreo from './comunicaciones/ModuloComunicadosCorreo';
import ModuloRecibosHonorarios from './recibos/ModuloRecibosHonorarios';
import ModuloRequisicionesPago from './recibos/ModuloRequisicionesPago';
import LiveStatusBar from './common/LiveStatusBar';
import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { WhatsAppStyleChat, checkIsFromBoss } from './chat/WhatsAppStyleChat';
import LiveChatModule, { playNotificationSound } from './chat/LiveChatModule';
import AttendanceReportModal from './common/AttendanceReportModal';
import { normalizeSupervisorName, formatTime12h, checkIsSistemas, sortHistoryDesc, supabaseBootstrapAdmin, supabaseUploadFile, splitAndNormalizeBitacoraBooks } from '../lib/supabaseAdapter';
import { ensureAttachedFilesUploaded } from '../lib/fileUploadUtils';
import { cleanLocationForPdf } from '../lib/locationUtils';
import { AppShell, type NavGroup } from './ui/AppShell';

const ensureArray = (val: any): any[] => {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      if (Array.isArray(parsed)) return parsed;
    } catch (e) {
      return [];
    }
  }
  return [];
};

const isJefaturaUser = (userName: string) => {
  if (!userName) return false;
  const lower = userName.toLowerCase().trim();
  const jefaturaExact = [
    'victor', 'victor roman', 'víctor román', 
    'luis', 'luis delgado', 
    'romanydelgado', 'romanydelgado@gmail.com',
    'admin', 'jefatura'
  ];
  return jefaturaExact.some(j => lower === j || lower.startsWith('luis delgado') || lower.startsWith('victor roman') || lower.startsWith('romanydelgado'));
};

export default function AdminDashboard() {
  const [reports, setReports] = useState<any[]>(() => {
    try {
      const cached = localStorage.getItem('rd_cached_admin_reports');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          return parsed.sort(sortHistoryDesc);
        }
      }
      return [];
    } catch (e) {
      return [];
    }
  });
  const [allDrafts, setAllDrafts] = useState<any[]>([]);
  const [allInvestigaciones, setAllInvestigaciones] = useState<any[]>([]);
  const [selectedReport, setSelectedReport] = useState<any>(null);
  const isReportApproved = Boolean(
    selectedReport && (
      selectedReport.status === 'Revisado' ||
      selectedReport.status === 'Aprobado' ||
      (selectedReport.estado || '').toLowerCase().includes('aprob') ||
      (selectedReport.estado || '').toLowerCase().includes('revis') ||
      (typeof selectedReport.supervisado_por === 'string' && selectedReport.supervisado_por.trim().length > 0)
    )
  );
  const [adminComment, setAdminComment] = useState('');
  const [adminProgramaciones, setAdminProgramaciones] = useState<any[]>([]);
  const [adminActuaciones, setAdminActuaciones] = useState<any[]>([]);
  const [adminIngresos, setAdminIngresos] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');

  // Estados para interactividad de la UI
  const getLocalEmployeeMessages = () => {
    const list: any[] = [];
    const attendedIds: string[] = [];
    try {
      const att = localStorage.getItem('rd_jefe_attended_replies');
      if (att) attendedIds.push(...JSON.parse(att));
    } catch (e) {}

    try {
      const q = localStorage.getItem('rd_all_employee_replies_queue');
      if (q) {
        const parsedQ = JSON.parse(q);
        if (Array.isArray(parsedQ)) {
          parsedQ.forEach((item: any) => {
            const isAtt = item.atendido === true || attendedIds.includes(String(item.id));
            list.push({
              ...item,
              atendido: isAtt,
              leido_por_jefe: isAtt || item.leido_por_jefe === true
            });
          });
        }
      }
      const mapRaw = localStorage.getItem('rd_local_employee_replies');
      if (mapRaw) {
        const parsedMap = JSON.parse(mapRaw);
        Object.entries(parsedMap).forEach(([notifKey, items]: [string, any]) => {
          if (Array.isArray(items)) {
            items.forEach((item: any) => {
              const isAtt = item.atendido === true || attendedIds.includes(String(item.id));
              if (!list.some(m => String(m.id) === String(item.id) || (m.mensaje === item.mensaje && m.fecha === item.fecha))) {
                list.push({
                  id: item.id || `rep_${Date.now()}`,
                  notif_id: notifKey,
                  titulo: item.titulo || 'Instrucción de Jefatura',
                  mensaje: item.mensaje,
                  fecha: item.fecha,
                  fecha_bitacora: item.fecha_bitacora || format(new Date(), 'yyyy-MM-dd'),
                  author: item.author || 'Carmen Luisa',
                  leido_por_jefe: isAtt || item.leido_por_jefe === true || false,
                  atendido: isAtt
                });
              }
            });
          }
        });
      }
    } catch (e) {}
    return list;
  };

  const [repliesFilter, setRepliesFilter] = useState<'pendientes' | 'atendidos' | 'todos'>('pendientes');
  const [chatConfig, setChatConfig] = useState<{
    isOpen: boolean;
    targetUser: string;
    reportContext?: any;
    initialMessages: any[];
  }>({
    isOpen: false,
    targetUser: 'Empleado',
    initialMessages: []
  });
  const [employeeMessages, setEmployeeMessages] = useState<any[]>(() => getLocalEmployeeMessages());

  const markEmployeeReplyRead = async (replyId: string) => {
    // 1. Guardar persistentemente en rd_jefe_attended_replies
    try {
      const existing = JSON.parse(localStorage.getItem('rd_jefe_attended_replies') || '[]');
      const updated = Array.from(new Set([...existing, String(replyId)]));
      localStorage.setItem('rd_jefe_attended_replies', JSON.stringify(updated));
    } catch (e) {}

    // 2. Actualizar estado reactivo en pantalla
    setEmployeeMessages(prev => prev.map(m => {
      if (String(m.id) === String(replyId)) {
        return { ...m, leido_por_jefe: true, atendido: true, leido: true };
      }
      return m;
    }));

    // 3. Actualizar en cola local
    try {
      const q = JSON.parse(localStorage.getItem('rd_all_employee_replies_queue') || '[]');
      const updatedQ = q.map((item: any) => String(item.id) === String(replyId) ? { ...item, leido_por_jefe: true, atendido: true, leido: true } : item);
      localStorage.setItem('rd_all_employee_replies_queue', JSON.stringify(updatedQ));
    } catch (e) {}

    // 4. Actualizar en mapa local
    try {
      const mapRaw = localStorage.getItem('rd_local_employee_replies');
      if (mapRaw) {
        const parsedMap = JSON.parse(mapRaw);
        Object.keys(parsedMap).forEach(k => {
          if (Array.isArray(parsedMap[k])) {
            parsedMap[k] = parsedMap[k].map((item: any) => String(item.id) === String(replyId) ? { ...item, leido_por_jefe: true, atendido: true, leido: true } : item);
          }
        });
        localStorage.setItem('rd_local_employee_replies', JSON.stringify(parsedMap));
      }
    } catch (e) {}

    try {
      await submitToServer('/rd-intranet/v1/marcar-mensaje-leido-jefe', { reply_id: replyId, atendido: true });
    } catch (e) {}
  };

  const markEmployeeRepliesGroupRead = async (messages: any[], author?: string) => {
    const ids = (messages || []).map(m => String(m.id)).filter(Boolean);
    if (ids.length === 0) return;

    // 1. Guardar persistentemente en rd_jefe_attended_replies
    try {
      const existing = JSON.parse(localStorage.getItem('rd_jefe_attended_replies') || '[]');
      const updated = Array.from(new Set([...existing, ...ids]));
      localStorage.setItem('rd_jefe_attended_replies', JSON.stringify(updated));
    } catch (e) {}

    // 2. Actualizar estado reactivo en pantalla
    setEmployeeMessages(prev => prev.map(m => {
      if (ids.includes(String(m.id))) {
        return { ...m, leido_por_jefe: true, atendido: true, leido: true };
      }
      return m;
    }));

    // 3. Actualizar en cola local
    try {
      const q = JSON.parse(localStorage.getItem('rd_all_employee_replies_queue') || '[]');
      const updatedQ = q.map((item: any) => ids.includes(String(item.id)) ? { ...item, leido_por_jefe: true, atendido: true, leido: true } : item);
      localStorage.setItem('rd_all_employee_replies_queue', JSON.stringify(updatedQ));
    } catch (e) {}

    // 4. Actualizar en mapa local
    try {
      const mapRaw = localStorage.getItem('rd_local_employee_replies');
      if (mapRaw) {
        const parsedMap = JSON.parse(mapRaw);
        Object.keys(parsedMap).forEach(k => {
          if (Array.isArray(parsedMap[k])) {
            parsedMap[k] = parsedMap[k].map((item: any) => ids.includes(String(item.id)) ? { ...item, leido_por_jefe: true, atendido: true, leido: true } : item);
          }
        });
        localStorage.setItem('rd_local_employee_replies', JSON.stringify(parsedMap));
      }
    } catch (e) {}

    // 5. Persistir en Supabase
    try {
      await submitToServer('/rd-intranet/v1/marcar-mensaje-leido-jefe', { 
        reply_ids: ids, 
        contact: author,
        atendido: true 
      });
    } catch (e) {}
  };

  const handleOpenChatForReply = (msg: any, extraMessages?: any[]) => {
    const targetUser = (msg.author_role === 'empleado' || (msg.author && msg.author.toLowerCase().includes('carmen'))) ? 'Carmen Luisa' : (msg.author || 'Carmen Luisa');
    const dateKey = msg.fecha_bitacora || msg.date || '';

    const userMsgs = employeeMessages.filter(m => {
      const a = (m.author || '').toLowerCase().trim();
      const t = targetUser.toLowerCase().trim();
      const sameUser = a === t || a.includes(t) || t.includes(a);
      const sameDate = !dateKey || !m.fecha_bitacora || m.fecha_bitacora === dateKey;
      return sameUser && sameDate;
    });

    const reportMatch = reports.find(r => (dateKey && r.date === dateKey) || (r.id == msg.post_id) || ((r.user || '').toLowerCase().includes(targetUser.toLowerCase()) && r.date === dateKey));

    const finalMsgs = extraMessages && extraMessages.length > 0 ? extraMessages : (userMsgs.length > 0 ? userMsgs : [msg]);

    setChatConfig({
      isOpen: true,
      targetUser,
      reportContext: reportMatch || { date: dateKey || format(new Date(), 'yyyy-MM-dd'), id: msg.post_id },
      initialMessages: finalMsgs
    });
  };

  const handleOpenReportForReply = (msg: any) => {
    if (!msg) return;
    const authorClean = (msg.author || '').toLowerCase().trim();
    const dateClean = msg.fecha_bitacora || '';
    const postId = Number(msg.post_id) || 0;

    let targetRep: any = null;

    // 1. Coincidencia por Post ID
    if (postId > 0) {
      targetRep = reports.find(r => Number(r.id) === postId);
    }

    // 2. Coincidencia por Usuario y Fecha exacta
    if (!targetRep && authorClean && dateClean) {
      targetRep = reports.find(r => {
        const rUser = (r.user || '').toLowerCase().trim();
        return (rUser === authorClean || rUser.includes(authorClean) || authorClean.includes(rUser)) && r.date === dateClean;
      });
    }

    // 3. Coincidencia por Usuario (la bitácora más reciente de ese empleado)
    if (!targetRep && authorClean) {
      const userReports = reports.filter(r => {
        const rUser = (r.user || '').toLowerCase().trim();
        return rUser === authorClean || rUser.includes(authorClean) || authorClean.includes(rUser);
      });
      if (userReports.length > 0) {
        userReports.sort((a, b) => b.date.localeCompare(a.date));
        targetRep = userReports[0];
      }
    }

    // 4. Si no tiene bitácora guardada aún, abrir un contenedor virtual
    if (!targetRep) {
      targetRep = {
        id: postId || `virtual_${Date.now()}`,
        user: msg.author || 'Carmen Luisa',
        date: dateClean || format(new Date(), 'yyyy-MM-dd'),
        status: 'Enviado',
        progress: 100,
        clockIn: '08:00',
        clockOut: '17:00',
        actuaciones: [],
        ingresos: [],
        programaciones: [],
        evidences: [],
        comentario_admin: '',
        respuestas_hilo: [msg]
      };
    }

    openReportModal(targetRep);
  };

  const openReportModal = (report: any) => {
    const rawActs = report.actuaciones ?? report.tareas ?? [];
    const resumenText = report.content || report.resumen || report.reporte_hoy || '';
    const books = splitAndNormalizeBitacoraBooks(rawActs, report.ingresos, report.programaciones, resumenText);

    setSelectedReport(report);
    setAdminComment(report.comentario_admin || '');
    setAdminProgramaciones(books.programaciones);
    setAdminActuaciones(books.actuaciones);
    setAdminIngresos(books.ingresos);
    if (typeof window !== 'undefined') {
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  };
  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [statusFilter, setStatusFilter] = useState('Todos');
  const [datePreset, setDatePreset] = useState('Todos');
  const [showDateFilter, setShowDateFilter] = useState(false);

  // Rol de Superadministrador de Sistemas TI (Óscar) vs Jefatura (Víctor / Luis)
  const currentLoggedUserName = localStorage.getItem('rd_user_name') || '';
  const isSistemas = checkIsSistemas(currentLoggedUserName);

  const [activeView, setActiveView] = useState<'bitacoras' | 'chat' | 'buzon' | 'comunicados' | 'agenda' | 'expedientes' | 'gastos' | 'recibos_honorarios' | 'requisiciones_pago' | 'mis_libros' | 'historial' | 'biblioteca' | 'nomina' | 'usuarios' | 'bolsa_empleo' | 'tareas_asignadas'>(() => {
    const isSistemasUser = checkIsSistemas(localStorage.getItem('rd_user_name'));
    const saved = sessionStorage.getItem('rd_admin_active_view');
    // Jefatura (Víctor / Luis) JAMÁS debe entrar a la vista de usuarios & roles
    if (!isSistemasUser && saved === 'usuarios') return 'bitacoras';
    if (!isSistemasUser && saved === 'historial') return 'mis_libros';
    if (isSistemasUser && (!saved || saved === 'mis_libros' || saved === 'historial')) return 'usuarios';
    if (saved === 'agenda') return 'bitacoras';
    return (saved as any) || (isSistemasUser ? 'usuarios' : 'bitacoras');
  });

  // Redirección inmediata: Si el usuario NO es Sistemas, sacarlo de la vista 'usuarios'
  // Si entra a 'historial', redirigir automáticamente a 'mis_libros' con el sub-tab 'historial'
  useEffect(() => {
    if (!isSistemas && activeView === 'usuarios') {
      setActiveView('bitacoras');
      sessionStorage.setItem('rd_admin_active_view', 'bitacoras');
    }
    if (activeView === 'historial') {
      setActiveView('mis_libros');
      setBossSubTab('historial');
      sessionStorage.setItem('rd_admin_active_view', 'mis_libros');
      sessionStorage.setItem('rd_admin_boss_sub_tab', 'historial');
    }
  }, [isSistemas, activeView]);

  // Subvista para el área de Nómina (para que Óscar alterne entre Mis Recibos y Liquidación General)
  const [nominaSubView, setNominaSubView] = useState<'recibos' | 'liquidacion'>(() => {
    return isSistemas ? 'recibos' : 'liquidacion';
  });

  // Notificación de Pago de Nómina para Óscar (recibir y ver cuando le paguen)
  const [paymentNotif, setPaymentNotif] = useState<any | null>(null);

  const applyCloudPaymentNotifs = useCallback((cloudNotifs: any[] | null | undefined) => {
    const curUser = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
    if (!checkIsSistemas(curUser)) return;
    try {
      const notifsRaw = localStorage.getItem('rd_local_employee_notifications');
      if (notifsRaw) {
        const list = JSON.parse(notifsRaw);
        if (Array.isArray(list)) {
          const myPayment = list.find((item: any) => {
            if (!item || item.type !== 'pago') return false;
            const target = (item.target_user || '').toLowerCase().trim();
            const isMine = !target || target.includes('oscar') || curUser.includes(target) || target.includes(curUser);
            const isRead = item.read || localStorage.getItem(`rd_notif_read_${item.id}`) === 'true';
            return isMine && !isRead;
          });
          if (myPayment) {
            setPaymentNotif(myPayment);
            return;
          }
        }
      }
    } catch (e) {}

    if (Array.isArray(cloudNotifs)) {
      for (const inv of cloudNotifs) {
        if (inv.contenido) {
          try {
            const parsed = typeof inv.contenido === 'string' ? JSON.parse(inv.contenido) : inv.contenido;
            if (parsed && parsed.id && parsed.type === 'pago') {
              const target = (parsed.target_user || '').toLowerCase().trim();
              const isMine = !target || target.includes('oscar') || curUser.includes(target) || target.includes(curUser);
              const isRead = parsed.read || localStorage.getItem(`rd_notif_read_${parsed.id}`) === 'true';
              if (isMine && !isRead) {
                setPaymentNotif(parsed);
                return;
              }
            }
          } catch (e) {}
        }
      }
    }
    setPaymentNotif(null);
  }, []);

  const markPaymentRead = (notifId: string) => {
    try {
      localStorage.setItem(`rd_notif_read_${notifId}`, 'true');
    } catch (e) {}
    setPaymentNotif(null);
  };
  const [unreadChatLive, setUnreadChatLive] = useState(0);
  const [chatToast, setChatToast] = useState<{
    isOpen: boolean;
    sender: string;
    message: string;
  } | null>(null);

  const applyUnreadChatRows = useCallback((data: any[] | null | undefined) => {
    if (!Array.isArray(data)) return;
    const curUser = (localStorage.getItem('rd_user_name') || 'Luis Delgado').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    let deletedList: string[] = [];
    try {
      deletedList = JSON.parse(localStorage.getItem('rd_deleted_chat_messages') || '[]');
    } catch (e) {}

    const unreadForMe = data.filter((m: any) => {
      if (deletedList.includes(m.id)) return false;
      const sender = (m.sender_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const recipient = (m.recipient_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const isSelf = sender === curUser || sender.includes(curUser) || curUser.includes(sender);
      if (isSelf) return false;

      return recipient.includes(curUser) || curUser.includes(recipient) || recipient.includes('jefatura') || recipient.includes('socio') || recipient.includes('admin');
    });

    setUnreadChatLive(unreadForMe.length);
  }, []);

  const fetchUnreadChatCount = useCallback(async () => {
    if (typeof document !== 'undefined' && document.hidden) return;
    try {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('id, sender_name, recipient_name, mensaje, created_at, leido')
        .eq('leido', false)
        .order('created_at', { ascending: false });

      if (error || !data) return;
      applyUnreadChatRows(data);
    } catch (e) {
      console.warn('Error fetching unread chat count:', e);
    }
  }, [applyUnreadChatRows]);

  // Sondeo optimizado sin disparos redundantes al montar (la carga inicial usa batch)
  useEffect(() => {
    const channel = supabase
      .channel('admin_chat_notifications')
      .on(
        'postgres_changes',
        { event: 'INSERT', schema: 'public', table: 'chat_messages' },
        (payload: any) => {
          const newMsg = payload.new;
          if (!newMsg) return;

          const curUser = (localStorage.getItem('rd_user_name') || 'Luis Delgado').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
          const sender = (newMsg.sender_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
          const recipient = (newMsg.recipient_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

          const isSelf = sender === curUser || sender.includes(curUser) || curUser.includes(sender);
          if (isSelf) return;

          const isForMe = recipient.includes(curUser) || curUser.includes(recipient) || recipient.includes('jefatura') || recipient.includes('socio') || recipient.includes('admin');
          if (isForMe) {
            setUnreadChatLive(prev => prev + 1);
            playNotificationSound();
            setChatToast({
              isOpen: true,
              sender: newMsg.sender_name || 'Empleado',
              message: newMsg.mensaje || 'Nuevo mensaje recibido'
            });

            setTimeout(() => {
              setChatToast(prev => (prev?.sender === newMsg.sender_name ? null : prev));
            }, 10000);
          }
        }
      )
      .on(
        'postgres_changes',
        { event: 'UPDATE', schema: 'public', table: 'chat_messages' },
        () => {
          fetchUnreadChatCount();
        }
      )
      .subscribe();

    // Sincronización de respaldo agrupada dentro del ciclo batch unificado (sin intervalo duplicado cada 5m)
    return () => {
      supabase.removeChannel(channel);
    };
  }, [fetchUnreadChatCount]);
  const [pendingGastosCount, setPendingGastosCount] = useState<number>(0);
  const [nuevosCandidatosCount, setNuevosCandidatosCount] = useState<number>(0);

  // Contadores de gastos y candidatos se refrescan junto al batch unificado cada 12 minutos

  const [globalExpedientes, setGlobalExpedientes] = useState<any[]>([]);
  const [bossSubTab, setBossSubTab] = useState<'actuaciones' | 'ingresos' | 'programacion' | 'historial' | 'cierre'>(() => {
    const savedView = sessionStorage.getItem('rd_admin_active_view');
    if (savedView === 'historial') return 'historial';
    const saved = sessionStorage.getItem('rd_admin_boss_sub_tab');
    if (saved === 'investigaciones' || !saved) return 'actuaciones';
    return (saved as any) || 'actuaciones';
  });

  useEffect(() => {
    const fetchGlobalExpedientes = async () => {
      try {
        const res = await api.get('/rd-intranet/v1/expedientes');
        if (res.data && Array.isArray(res.data)) {
          setGlobalExpedientes(res.data);
        }
      } catch (e) {
        console.warn('Error fetching expedientes in AdminDashboard:', e);
      }
    };
    window.addEventListener('rd_expedientes_updated', fetchGlobalExpedientes);
    return () => window.removeEventListener('rd_expedientes_updated', fetchGlobalExpedientes);
  }, []);

  // Sincronizar en tiempo real cuando se leen o atienden mensajes en el chat
  useEffect(() => {
    const handleSync = (e?: any) => {
      const ids: string[] = e?.detail?.ids || [];
      if (ids.length > 0) {
        setEmployeeMessages(prev => prev.map(m => {
          if (ids.includes(String(m.id))) {
            return { ...m, leido_por_jefe: true, atendido: true };
          }
          return m;
        }));
      } else {
        setEmployeeMessages(getLocalEmployeeMessages());
      }
    };
    window.addEventListener('rd_chat_read', handleSync);
    window.addEventListener('rd_employee_messages_updated', handleSync);
    return () => {
      window.removeEventListener('rd_chat_read', handleSync);
      window.removeEventListener('rd_employee_messages_updated', handleSync);
    };
  }, []);

  const adminViewMountedRef = useRef(false);

  useEffect(() => {
    sessionStorage.setItem('rd_admin_active_view', activeView);
  }, [activeView]);

  useEffect(() => {
    sessionStorage.setItem('rd_admin_boss_sub_tab', bossSubTab);
  }, [bossSubTab]);

  useEffect(() => {
    if (!adminViewMountedRef.current) {
      adminViewMountedRef.current = true;
      return;
    }
    window.dispatchEvent(new CustomEvent('rd_view_changed'));
  }, [activeView, bossSubTab]);

  // Claves scoped por jefe para aislar borradores de Luis y Victor
  const currentBossName = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
  const bossKey = currentBossName.replace(/[^a-z0-9]/g, '_');
  const bossActuacionesKey = `rd_jefe_actuaciones_${bossKey}`;
  const bossIngresosKey = `rd_jefe_ingresos_${bossKey}`;
  const bossProgramacionKey = `rd_jefe_programacion_${bossKey}`;
  const bossAttachedFilesKey = `rd_jefe_attachedFiles_${bossKey}`;
  const bossDraftDateKey = `rd_jefe_draft_date_${bossKey}`;

  const clearBossDraftStorage = useCallback(() => {
    try {
      if (bossKey) {
        localStorage.removeItem(bossActuacionesKey);
        localStorage.removeItem(bossIngresosKey);
        localStorage.removeItem(bossProgramacionKey);
        localStorage.removeItem(bossAttachedFilesKey);
        localStorage.removeItem(bossDraftDateKey);
      }
      localStorage.removeItem('rd_jefe_actuaciones');
      localStorage.removeItem('rd_jefe_ingresos');
      localStorage.removeItem('rd_jefe_programacion');
      localStorage.removeItem('rd_jefe_attachedFiles');
      localStorage.removeItem('rd_admin_draft_actuaciones');
      localStorage.removeItem('rd_admin_draft_ingresos');
      localStorage.removeItem('rd_admin_draft_programaciones');
    } catch {}
  }, [bossKey, bossActuacionesKey, bossIngresosKey, bossProgramacionKey, bossAttachedFilesKey, bossDraftDateKey]);

  const isBossLocalDraftStale = () => {
    try {
      const todayStr = format(new Date(), 'yyyy-MM-dd');
      if (localStorage.getItem('rd_jefe_submitted_' + todayStr) === 'true') return true;
      const savedDate = bossKey ? localStorage.getItem(bossDraftDateKey) : null;
      if (savedDate && savedDate < todayStr) {
        if (localStorage.getItem('rd_jefe_submitted_' + savedDate) === 'true') return true;
        const diffDays = (new Date(`${todayStr}T00:00:00`).getTime() - new Date(`${savedDate}T00:00:00`).getTime()) / 86400000;
        if (diffDays > 4) return true;
      }
    } catch {}
    return false;
  };

  // Estado local para Libros de Jefatura (sin horario/GPS)
  const [actuacionesJefe, setActuacionesJefe] = useState<any[]>(() => {
    if (isBossLocalDraftStale()) return [];
    // 1. Intentar cargar de la clave scoped del jefe
    if (bossKey) {
      const savedScoped = localStorage.getItem(bossActuacionesKey);
      if (savedScoped) {
        try { return JSON.parse(savedScoped); } catch (e) { return []; }
      }
    }
    // 2. Si no hay clave scoped, revisar legacy y descartar si contiene actuaciones de Carmen
    const savedLegacy = localStorage.getItem('rd_jefe_actuaciones');
    if (savedLegacy) {
      try {
        const parsed = JSON.parse(savedLegacy);
        const str = JSON.stringify(parsed).toUpperCase();
        const hasCarmenData = str.includes('WILLIAM BELLO') || str.includes('ALAYETO') || str.includes('DILCIA');
        if (hasCarmenData && currentBossName.includes('luis') && !currentBossName.includes('castillo')) {
          localStorage.removeItem('rd_jefe_actuaciones');
          localStorage.removeItem('rd_admin_draft_actuaciones');
          return [];
        }
        return Array.isArray(parsed) ? parsed : [];
      } catch (e) {
        return [];
      }
    }
    return [];
  });
  const [ingresosJefe, setIngresosJefe] = useState<any[]>(() => {
    if (isBossLocalDraftStale()) return [];
    if (bossKey) {
      const savedScoped = localStorage.getItem(bossIngresosKey);
      if (savedScoped) {
        try { return JSON.parse(savedScoped); } catch (e) { return []; }
      }
    }
    const saved = localStorage.getItem('rd_jefe_ingresos');
    return saved ? JSON.parse(saved) : [];
  });
  const [programacionesJefe, setProgramacionesJefe] = useState<any[]>(() => {
    if (isBossLocalDraftStale()) return [];
    if (bossKey) {
      const savedScoped = localStorage.getItem(bossProgramacionKey);
      if (savedScoped) {
        try { return JSON.parse(savedScoped); } catch (e) { return []; }
      }
    }
    const saved = localStorage.getItem('rd_jefe_programacion');
    return saved ? JSON.parse(saved) : [];
  });
  const [attachedFilesJefe, setAttachedFilesJefe] = useState<any[]>(() => {
    if (isBossLocalDraftStale()) return [];
    const saved = (bossKey ? localStorage.getItem(bossAttachedFilesKey) : null) || localStorage.getItem('rd_jefe_attachedFiles');
    if (saved) {
      try {
        const parsed = JSON.parse(saved);
        if (Array.isArray(parsed)) {
          return parsed
            .filter((item: any) => item && !String(item.url || '').includes('supabase.co/storage'))
            .map((item: any) => ({
              ...item,
              file: item.file || (item.dataUrl ? dataUrlToFile(item.dataUrl, item.name || 'documento.pdf', item.type) : null)
            }));
        }
      } catch (e) {}
    }
    return [];
  });
  const [pendingTasksJefe, setPendingTasksJefe] = useState<any[]>([]);
  const [jefeReportSubmitted, setJefeReportSubmitted] = useState<boolean>(() => {
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    return localStorage.getItem('rd_jefe_submitted_' + todayStr) === 'true';
  });
  const [submittingJefe, setSubmittingJefe] = useState(false);

  const flushBossDraftsToStorage = useCallback(() => {
    if (jefeReportSubmitted) return;
    try {
      const todayStr = format(new Date(), 'yyyy-MM-dd');
      const serialized = attachedFilesJefe
        .filter(f => f && !String(f.url || '').includes('supabase.co/storage'))
        .map(f => ({
          name: f.name || f.file?.name,
          type: f.type || f.file?.type,
          size: f.size || f.file?.size,
          url: f.url || '',
          dataUrl: f.url ? '' : (f.dataUrl || ''),
          note: f.note || '',
          uploaded_at: f.uploaded_at || new Date().toISOString()
        }));

      if (bossKey) {
        localStorage.setItem(bossActuacionesKey, JSON.stringify(actuacionesJefe));
        localStorage.setItem(bossIngresosKey, JSON.stringify(ingresosJefe));
        localStorage.setItem(bossProgramacionKey, JSON.stringify(programacionesJefe));
        localStorage.setItem(bossAttachedFilesKey, JSON.stringify(serialized));
        if (actuacionesJefe.length > 0 || ingresosJefe.length > 0 || programacionesJefe.length > 0 || serialized.length > 0) {
          localStorage.setItem(bossDraftDateKey, todayStr);
        }
      }
      localStorage.setItem('rd_jefe_actuaciones', JSON.stringify(actuacionesJefe));
      localStorage.setItem('rd_jefe_ingresos', JSON.stringify(ingresosJefe));
      localStorage.setItem('rd_jefe_programacion', JSON.stringify(programacionesJefe));
      localStorage.setItem('rd_jefe_attachedFiles', JSON.stringify(serialized));
    } catch (e) {}
  }, [actuacionesJefe, ingresosJefe, programacionesJefe, attachedFilesJefe, bossActuacionesKey, bossIngresosKey, bossProgramacionKey, bossAttachedFilesKey, bossDraftDateKey, bossKey, jefeReportSubmitted]);

  const flushBossDraftsRef = useRef(flushBossDraftsToStorage);
  flushBossDraftsRef.current = flushBossDraftsToStorage;

  useEffect(() => {
    const onFlush = () => flushBossDraftsRef.current();
    window.addEventListener('rd_flush_pending_draft', onFlush);
    return () => window.removeEventListener('rd_flush_pending_draft', onFlush);
  }, []);

  useEffect(() => {
    flushBossDraftsToStorage();
  }, [flushBossDraftsToStorage]);

  // Sincronizar y cargar borrador del servidor para el Jefe (sin pisar datos locales guardados)
  useEffect(() => {
    const fetchDraft = async () => {
      try {
        const response = await api.get('/rd-intranet/v1/draft', {
          params: { user: currentBossName }
        });
        if (response.data && typeof response.data === 'object') {
          if (response.data.dayClosed) {
            const todayStr = format(new Date(), 'yyyy-MM-dd');
            localStorage.setItem('rd_jefe_submitted_' + todayStr, 'true');
            setJefeReportSubmitted(true);
            clearBossDraftStorage();
            setActuacionesJefe([]);
            setIngresosJefe([]);
            setProgramacionesJefe([]);
            setAttachedFilesJefe([]);
            return;
          }

          const serverSubmittedDates: string[] = Array.isArray(response.data.submittedDates) ? response.data.submittedDates : [];
          const cachedDate = bossKey ? localStorage.getItem(bossDraftDateKey) : null;
          if (cachedDate && serverSubmittedDates.includes(cachedDate)) {
            clearBossDraftStorage();
            setActuacionesJefe([]);
            setIngresosJefe([]);
            setProgramacionesJefe([]);
            setAttachedFilesJefe([]);
          }

          const parseJson = (val: any) => {
            if (Array.isArray(val)) return val;
            if (typeof val === 'string') {
              try { return JSON.parse(val); } catch (e) { return []; }
            }
            return [];
          };
          const parsedActuaciones = parseJson(response.data.actuaciones);
          const parsedIngresos = parseJson(response.data.ingresos);
          const parsedProgramaciones = parseJson(response.data.programaciones);
          const parsedAttachedFiles = parseJson(response.data.attachedFiles || response.data.evidences)
            .filter((item: any) => item && !String(item.url || '').includes('supabase.co/storage'));

          const mergeLists = <T extends { id?: string | number }>(localList: T[], serverList: T[]): T[] => {
            if (!localList || localList.length === 0) return serverList || [];
            if (!serverList || serverList.length === 0) return localList || [];
            const map = new Map<string | number, T>();
            serverList.forEach(item => { if (item && item.id != null) map.set(item.id, item); });
            localList.forEach(item => { if (item && item.id != null) map.set(item.id, item); });
            return Array.from(map.values());
          };

          setActuacionesJefe(prev => mergeLists(prev, parsedActuaciones));
          setIngresosJefe(prev => mergeLists(prev, parsedIngresos));
          setProgramacionesJefe(prev => mergeLists(prev, parsedProgramaciones));
          if (parsedAttachedFiles.length > 0) {
            setAttachedFilesJefe(prev => {
              if (prev.length > 0) return prev;
              return parsedAttachedFiles;
            });
          }
        }
      } catch (error) {
        console.error('Error fetching admin draft:', error);
      }
    };
    fetchDraft();
  }, [bossDraftDateKey, bossKey, clearBossDraftStorage, currentBossName]);

  // Guardar automáticamente en el local storage y nube (Auto-Draft) para el Jefe
  useEffect(() => {
    if (jefeReportSubmitted) return;
    localStorage.setItem('rd_admin_draft_actuaciones', JSON.stringify(actuacionesJefe));
    localStorage.setItem('rd_admin_draft_ingresos', JSON.stringify(ingresosJefe));
    localStorage.setItem('rd_admin_draft_programaciones', JSON.stringify(programacionesJefe));

    const handler = setTimeout(async () => {
      try {
        if (actuacionesJefe.length === 0 && ingresosJefe.length === 0 && programacionesJefe.length === 0 && attachedFilesJefe.length === 0) return;
        const bossDraft = {
          user: currentBossName,
          user_name: currentBossName,
          actuaciones: actuacionesJefe,
          ingresos: ingresosJefe,
          programaciones: programacionesJefe,
          attachedFiles: attachedFilesJefe
            .filter(f => f && !String(f.url || '').includes('supabase.co/storage'))
            .map(f => ({
              name: f.name || f.file?.name,
              type: f.type || f.file?.type,
              size: f.size || f.file?.size,
              url: f.url || '',
              note: f.note || '',
              uploaded_at: f.uploaded_at || new Date().toISOString()
            }))
        };
        await submitToServer('/rd-intranet/v1/draft', bossDraft);
      } catch (e) {
        console.warn('Error saving boss draft to cloud:', e);
      }
    }, 800);
    return () => clearTimeout(handler);
  }, [actuacionesJefe, ingresosJefe, programacionesJefe, attachedFilesJefe, currentBossName, jefeReportSubmitted]);

  const [showResetModal, setShowResetModal] = useState(false);
  const [isResetting, setIsResetting] = useState(false);
  const [expandedUsers, setExpandedUsers] = useState<Record<string, boolean>>({});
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

  useEffect(() => {
    let retryTimer: any;

    const applyBitacorasPayload = (rawList: any[]) => {
      const parsedData = rawList.map((r: any) => {
        const parseJson = (val: any) => {
          if (Array.isArray(val)) return val;
          if (typeof val === 'string') {
            try { return JSON.parse(val); } catch (e) { return []; }
          }
          return [];
        };
        const acts = parseJson(r.actuaciones);
        const progs = parseJson(r.programaciones);

        const totalActs = acts.length;
        const completedActs = acts.filter((a: any) => !a.estado || a.estado === 'Completada' || a.completado || a.completed).length;

        const totalProgs = progs.length;
        const completedProgs = progs.filter((p: any) => p.completado || p.completed || p.status === 'completado').length;

        const totalItems = totalActs + totalProgs;
        const totalCompleted = completedActs + completedProgs;

        let computedProgress = 0;
        if (totalItems > 0) {
          computedProgress = Math.round((totalCompleted / totalItems) * 100);
        } else if (r.status === 'Enviado' || r.status === 'Revisado') {
          computedProgress = 100;
        }

        const isJefatura = isJefaturaUser(r.user || r.author_name || r.usuario || r.post_title || '');
        const isLate = !isJefatura && (r.cierreRetrasado === true || r.cierre_retrasado === '1');

        let clockInVal = r.clockIn || r.hora_entrada || 'N/A';
        let clockOutVal = r.clockOut || r.hora_salida || 'Pendiente';

        if (isJefatura) {
          clockInVal = 'N/A (Jefatura)';
          if (!clockOutVal || clockOutVal === '00:00' || clockOutVal === 'Pendiente' || clockOutVal === 'N/A (Jefatura)') {
            clockOutVal = r.hora_salida && r.hora_salida !== '00:00' && r.hora_salida !== 'N/A (Jefatura)' ? r.hora_salida : 'Registrada';
          }
        }

        return {
          ...r,
          actuaciones: acts,
          ingresos: parseJson(r.ingresos),
          programaciones: progs,
          evidences: parseJson(r.evidences),
          respuestas_hilo: parseJson(r.respuestas_hilo),
          progress: computedProgress,
          cierreRetrasado: isLate,
          clockIn: clockInVal,
          clockOut: clockOutVal,
          isJefatura
        };
      });

      const dedupedData = parsedData.filter((item, index, self) => {
        const key = ((item.user || item.author_name || item.usuario || '').toLowerCase().trim()) + '_' + item.date;
        return index === self.findIndex(t => (((t.user || t.author_name || t.usuario || '').toLowerCase().trim()) + '_' + t.date) === key);
      });

      dedupedData.sort(sortHistoryDesc);

      if (dedupedData.length > 0) {
        setReports(dedupedData);
        try {
          const slimCache = dedupedData.map(item => ({
            ...item,
            pdfBase64: item.pdfBase64 && String(item.pdfBase64).startsWith('data:') ? '' : item.pdfBase64
          }));
          localStorage.setItem('rd_cached_admin_reports', JSON.stringify(slimCache));
        } catch (e) {}
      } else if (reports.length === 0) {
        setReports(dedupedData);
      }

      const todayStr = format(new Date(), 'yyyy-MM-dd');
      const currentLoggedUser = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
      const isReopenedToday = localStorage.getItem('rd_jefe_reopened_' + todayStr) === 'true';

      const todayReport = parsedData.find(r => {
        if (r.date !== todayStr) return false;
        const reportUser = (r.user || r.usuario || r.author_name || '').toLowerCase().trim();
        if (reportUser.includes('carmen') || reportUser.includes('castillo') || reportUser.includes('mariela') || reportUser.includes('hector') || reportUser.includes('oscar')) {
          return false;
        }
        if (currentLoggedUser.includes('luis') && !currentLoggedUser.includes('castillo')) {
          return reportUser.includes('luis') && !reportUser.includes('carmen') && !reportUser.includes('castillo');
        }
        if (currentLoggedUser.includes('victor')) {
          return reportUser.includes('victor');
        }
        return reportUser === currentLoggedUser;
      });

      if (todayReport && !isReopenedToday) {
        setJefeReportSubmitted(true);
        localStorage.setItem('rd_jefe_submitted_' + todayStr, 'true');
      } else if (!todayReport) {
        setJefeReportSubmitted(false);
        localStorage.removeItem('rd_jefe_submitted_' + todayStr);
      }

      if (todayReport) {
        if (todayReport.actuaciones && Array.isArray(todayReport.actuaciones) && todayReport.actuaciones.length > 0) {
          setActuacionesJefe(prev => (prev.length === 0 ? todayReport.actuaciones : prev));
        }
        if (todayReport.ingresos && Array.isArray(todayReport.ingresos) && todayReport.ingresos.length > 0) {
          setIngresosJefe(prev => (prev.length === 0 ? todayReport.ingresos : prev));
        }
        if (todayReport.programaciones && Array.isArray(todayReport.programaciones) && todayReport.programaciones.length > 0) {
          setProgramacionesJefe(prev => (prev.length === 0 ? todayReport.programaciones : prev));
        }
      }
    };

    const applyDraftsPayload = (rawDrafts: any[]) => {
      const parsedDrafts = rawDrafts.map((d: any) => ({
        ...d,
        actuaciones: ensureArray(d.actuaciones),
        ingresos: ensureArray(d.ingresos),
        programaciones: ensureArray(d.programaciones)
      }));
      setAllDrafts(parsedDrafts);
    };

    const syncMensajesJefatura = () => {
      api.get('/rd-intranet/v1/mensajes-jefatura').then(res => {
        const attendedIds: string[] = [];
        try {
          const att = localStorage.getItem('rd_jefe_attended_replies');
          if (att) attendedIds.push(...JSON.parse(att).map((id: any) => String(id)));
        } catch (e) {}

        const localList = getLocalEmployeeMessages();
        const rawServerList = Array.isArray(res.data) ? res.data : [];
        const serverList = rawServerList.map((m: any) => {
          const isAtt = m.leido === true || m.atendido === true || attendedIds.includes(String(m.id));
          return {
            ...m,
            atendido: isAtt,
            leido_por_jefe: isAtt || m.leido === true,
            leido: isAtt || m.leido === true
          };
        });

        const merged = [...serverList];
        localList.forEach(localItem => {
          const isAtt = localItem.atendido === true || attendedIds.includes(String(localItem.id));
          const existingIdx = merged.findIndex(m => String(m.id) === String(localItem.id) || (m.mensaje === localItem.mensaje && m.fecha === localItem.fecha));
          if (existingIdx >= 0) {
            if (isAtt) {
              merged[existingIdx].atendido = true;
              merged[existingIdx].leido_por_jefe = true;
              merged[existingIdx].leido = true;
            }
          } else {
            merged.unshift({
              ...localItem,
              atendido: isAtt,
              leido_por_jefe: isAtt || localItem.leido === true,
              leido: isAtt || localItem.leido === true
            });
          }
        });
        setEmployeeMessages(merged);
      }).catch(() => {
        setEmployeeMessages(getLocalEmployeeMessages());
      });
    };

    const runAdminBatch = async (includeStatic: boolean) => {
      try {
        const boot = await supabaseBootstrapAdmin(isSistemas, includeStatic);
        applyBitacorasPayload(boot.bitacoras);
        applyDraftsPayload(boot.allDrafts);
        if (includeStatic) {
          if (boot.expedientes.length > 0) setGlobalExpedientes(boot.expedientes);
          if (boot.investigaciones.length > 0) setAllInvestigaciones(boot.investigaciones);
        }
        applyUnreadChatRows(boot.unreadChatRows);
        setPendingGastosCount(boot.pendingGastosCount);
        setNuevosCandidatosCount(boot.nuevosCandidatosCount);
        if (isSistemas) applyCloudPaymentNotifs(boot.notifRows);
      } catch (error) {
        console.error('Error en sincronización AdminDashboard:', error);
      } finally {
        syncMensajesJefatura();
        setLoading(false);
      }
    };

    runAdminBatch(true);
    const intervalId = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      runAdminBatch(false);
    }, 720000);
    return () => {
      clearInterval(intervalId);
      if (retryTimer) clearTimeout(retryTimer);
    };
  }, [applyUnreadChatRows, applyCloudPaymentNotifs, isSistemas]);

  const handleSaveComment = async () => {
    try {
      const updatedReport = {
        ...selectedReport,
        actuaciones: adminActuaciones,
        ingresos: adminIngresos,
        programaciones: adminProgramaciones,
        comentario_admin: adminComment
      };
      let newPdfBase64 = '';
      try {
        const resPdf = await generateFallbackReportPdf(updatedReport, true);
        if (resPdf && typeof resPdf === 'string') {
          newPdfBase64 = resPdf;
        }
      } catch (e) {
        console.warn('No se pudo regenerar base64 PDF al aprobar:', e);
      }

      // Detectar cambios detallados realizados por el jefe para notificarlos puntualmente al empleado
      const cambios: string[] = [];
      
      // 1. Instrucciones y cambios en programación
      if (Array.isArray(adminProgramaciones)) {
        adminProgramaciones.forEach((prog: any, idx: number) => {
          const originalProg = Array.isArray(selectedReport?.programaciones) ? selectedReport.programaciones[idx] : null;
          if (prog.observaciones && String(prog.observaciones).trim() !== '') {
            cambios.push(`Instrucción en tarea (${prog.hora || 'Programada'} - ${prog.tipoActuacion || 'Actividad'}): "${prog.observaciones}"`);
          }
          if (originalProg && (originalProg.tipoActuacion !== prog.tipoActuacion || originalProg.hora !== prog.hora || originalProg.organismoTribunal !== prog.organismoTribunal)) {
            cambios.push(`Modificación en programación (${prog.hora || ''}): ${prog.tipoActuacion || ''} en ${prog.organismoTribunal || ''}`);
          }
        });
        if (Array.isArray(selectedReport?.programaciones) && adminProgramaciones.length > selectedReport.programaciones.length) {
          cambios.push(`Se asignaron ${adminProgramaciones.length - selectedReport.programaciones.length} nuevas tareas programadas.`);
        }
      }

      // 2. Cambios en actuaciones
      if (Array.isArray(adminActuaciones)) {
        adminActuaciones.forEach((act: any, idx: number) => {
          const origAct = Array.isArray(selectedReport?.actuaciones) ? selectedReport.actuaciones[idx] : null;
          if (origAct && (origAct.actuacion !== act.actuacion || origAct.observaciones !== act.observaciones || origAct.numeroExpediente !== act.numeroExpediente)) {
            cambios.push(`Corrección en actuación (${act.hora || ''} - Exp. ${act.numeroExpediente || 'N/A'}): ${act.actuacion || ''}`);
          }
        });
      }

      // 3. Comentario general de jefatura
      if (adminComment && adminComment.trim() !== '') {
        cambios.push(`Observación General de Jefatura: "${adminComment}"`);
      }

      const rawBoss = (localStorage.getItem('rd_user_name') || '').toLowerCase();
      const reviewerName = rawBoss.includes('victor') ? 'Víctor Román' : 'Luis Delgado';
      const formData = new FormData();
      if (selectedReport.isDraft) {
        formData.append('target_user_id', selectedReport.user_id);
      } else {
        formData.append('post_id', selectedReport.id);
      }
      formData.append('comentario_admin', adminComment);
      formData.append('supervisado_por', reviewerName);
      formData.append('programaciones', JSON.stringify(adminProgramaciones));
      formData.append('actuaciones', JSON.stringify(adminActuaciones));
      formData.append('ingresos', JSON.stringify(adminIngresos));
      formData.append('cambios_realizados', JSON.stringify(cambios));

      const urlPath = selectedReport.isDraft ? '/rd-intranet/v1/admin-update-draft' : '/rd-intranet/v1/admin-update';
      await submitToServer(urlPath, {
        id: selectedReport.id,
        post_id: selectedReport.id,
        target_user: selectedReport.user,
        target_user_id: selectedReport.user_id,
        user: selectedReport.user,
        user_name: selectedReport.user,
        estado: 'aprobado',
        status: 'aprobado',
        comentario_admin: adminComment,
        supervisado_por: reviewerName,
        programaciones: adminProgramaciones,
        actuaciones: adminActuaciones,
        ingresos: adminIngresos,
        cambios_realizados: cambios
      });

      if (!selectedReport.isDraft) {

        if (newPdfBase64) {
          try {
            const pdfFileName = `Bitacora_${(selectedReport.user || 'Empleado').trim().replace(/\s+/g, '_')}_${(selectedReport.date || format(new Date(), 'yyyy-MM-dd')).replace(/[^a-zA-Z0-9_-]/g, '_')}`;
            await uploadPdfInChunks(selectedReport.id, newPdfBase64, pdfFileName);
          } catch (e) {
            throw new Error('Error al subir el PDF (uploadPdfInChunks failed)');
          }
        }
      }
      setSystemAlert({
        isOpen: true,
        type: 'success',
        title: '¡Comentario y Cambios Guardados!',
        message: 'Las observaciones de Jefatura y modificaciones en la programación han sido registradas en el PDF oficial y se ha notificado al empleado.'
      });

      if (selectedReport.isDraft) {
        setAllDrafts(allDrafts.map(d => d.user_id === selectedReport.user_id ? { ...d, programaciones: adminProgramaciones, comentario_admin: adminComment, supervisado_por: reviewerName } : d));
      } else {
        setReports(reports.map(r => r.id === selectedReport.id ? { ...r, status: 'Revisado', unread: false, programaciones: adminProgramaciones, comentario_admin: adminComment, supervisado_por: reviewerName, pdfBase64: newPdfBase64 || r.pdfBase64 } : r));
      }
      setSelectedReport(null);
    } catch (error) {
      console.error('Error al guardar comentario', error);
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error de Red o Conexión',
        message: 'Fallo: ' + (error instanceof Error ? error.message : 'Error desconocido')
      });
    }
  };

  const updateProgramacionField = (index: number, field: string, value: string) => {
    const updated = [...adminProgramaciones];
    updated[index] = { ...updated[index], [field]: value };
    setAdminProgramaciones(updated);
  };

  const updateActuacionField = (index: number, field: string, value: string) => {
    const updated = [...adminActuaciones];
    updated[index] = { ...updated[index], [field]: value };
    setAdminActuaciones(updated);
  };

  const handleAddActuacion = () => {
    setAdminActuaciones([...adminActuaciones, {
      id: Math.random().toString(36).substring(7),
      hora: format(new Date(), 'HH:mm'),
      numeroAsunto: '',
      partes: '',
      actuacion: '',
      observaciones: ''
    }]);
  };

  const handleRemoveActuacion = (index: number) => {
    setAdminActuaciones(adminActuaciones.filter((_, i) => i !== index));
  };

  const updateIngresoField = (index: number, field: string, value: string) => {
    const updated = [...adminIngresos];
    updated[index] = { ...updated[index], [field]: value };
    setAdminIngresos(updated);
  };

  const handleAddIngreso = () => {
    setAdminIngresos([...adminIngresos, {
      id: Math.random().toString(36).substring(7),
      fechaIngreso: format(new Date(), 'yyyy-MM-dd'),
      horaIngreso: format(new Date(), 'HH:mm'),
      tipo: 'Judicial',
      numeroExpediente: '',
      organismoTribunal: '',
      partes: '',
      resumen: '',
      observaciones: ''
    }]);
  };

  const handleRemoveIngreso = (index: number) => {
    setAdminIngresos(adminIngresos.filter((_, i) => i !== index));
  };

  const handleAddProgramacion = () => {
    setAdminProgramaciones([...adminProgramaciones, {
      id: Math.random().toString(36).substring(7),
      fecha: format(new Date(), 'yyyy-MM-dd'),
      hora: '08:00',
      organismoTribunal: '',
      tipoActuacion: '',
      resumen: '',
      observaciones: ''
    }]);
  };

  const handleRemoveProgramacion = (index: number) => {
    setAdminProgramaciones(adminProgramaciones.filter((_, i) => i !== index));
  };

  const generateFallbackReportPdf = async (report: any, returnBase64 = false): Promise<string | void> => {
    try {
      const doc = new jsPDF({ orientation: 'landscape', compress: true });

      let logoBase64: string | null = null;
      try {
        logoBase64 = await new Promise<string | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'Anonymous';
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const maxDim = 120;
            let w = img.width || 120;
            let h = img.height || 120;
            if (w > maxDim || h > maxDim) {
              if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
              else { w = Math.round((w * maxDim) / h); h = maxDim; }
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL('image/png', 0.8));
            } else { resolve(null); }
          };
          img.onerror = () => resolve(null);
          img.src = '/logo.png';
        });
      } catch (e) {
        console.warn('No se pudo cargar o redimensionar el logo para PDF', e);
      }

      if (logoBase64 && (doc as any).GState) {
        try {
          doc.setGState(new (doc as any).GState({ opacity: 0.07 }));
          doc.addImage(logoBase64, 'PNG', 98, 55, 100, 100, 'logo', 'FAST');
          doc.setGState(new (doc as any).GState({ opacity: 1.0 }));
        } catch (e) { }
      }

      let finalY = 32;

      doc.setFontSize(14);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('Román & Delgado Abogados — Bitácora e Informe de Gestión Diario', 14, finalY);

      finalY += 10;
      autoTable(doc, {
        startY: finalY,
        head: [['EMPLEADO / ABOGADO', 'FECHA DE JORNADA', 'HORARIO REGISTRADO', 'ESTADO REVISIÓN']],
        body: [[
          report.user || 'Empleado',
          report.date || 'N/A',
          `${formatTime12h(report.clockIn)} — ${formatTime12h(report.clockOut)}`,
          report.status || 'Enviado'
        ]],
        theme: 'grid',
        headStyles: { fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 9, cellPadding: 3.5 },
        bodyStyles: { fontSize: 9.5, textColor: [15, 23, 42], fontStyle: 'bold', cellPadding: 4 },
        margin: { left: 14, right: 14 }
      });
      finalY = (doc as any).lastAutoTable.finalY + 8;

      doc.setFontSize(8.5);
      doc.setTextColor(71, 85, 105);
      doc.setFont('helvetica', 'normal');
      const cleanLocIn = cleanLocationForPdf(report.ubicacionEntrada);
      doc.text(`Ubicación Entrada: ${cleanLocIn}`, 14, finalY, { maxWidth: 125 });
      const cleanLocOut = cleanLocationForPdf(report.ubicacionSalida);
      doc.text(`Ubicación Salida: ${cleanLocOut}`, 145, finalY, { maxWidth: 125 });
      finalY += 8;

      const books = splitAndNormalizeBitacoraBooks(
        report.actuaciones,
        report.ingresos,
        report.programaciones,
        report.content || report.resumen || ''
      );
      const parsedActuaciones = books.actuaciones;
      const parsedIngresos = books.ingresos;
      const parsedProgramaciones = books.programaciones;

      // 1. Libro de Actuaciones (Siempre mostrar)
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('1. LIBRO DE ACTUACIONES DIARIAS (REGISTRO DE TRÁMITES Y DILIGENCIAS)', 14, finalY + 5);

      let actData: any[][] = [];
      if (parsedActuaciones.length > 0) {
        actData = parsedActuaciones.map((a: any) => [a.hora || 'N/A', a.numeroAsunto || 'N/A', a.partes || 'N/A', a.actuacion || 'N/A', a.observaciones || '']);
      } else if (report.content && typeof report.content === 'string' && report.content.trim() !== '') {
        let cleanContent = report.content.replace(/<[^>]*>?/gm, '').trim();
        if (cleanContent.includes('PROGRAMACIÓN FUTURA:')) {
          cleanContent = cleanContent.split('PROGRAMACIÓN FUTURA:')[0].replace('REPORTE HOY:', '').trim();
        }
        if (cleanContent === '' || cleanContent.toLowerCase().includes('sin actuaciones hoy')) {
          actData = [['—', '—', '—', 'Sin actuaciones o trámites registrados en esta jornada', '—']];
        } else {
          actData = [['—', '—', '—', cleanContent || 'Sin detalle adicional', '—']];
        }
      } else {
        actData = [['—', '—', '—', 'Sin actuaciones o trámites registrados en esta jornada', '—']];
      }

      autoTable(doc, {
        startY: finalY + 8,
        head: [['HORA', 'N° ASUNTO', 'PARTES INVOLUCRADAS', 'ACTUACIÓN / DILIGENCIA', 'OBSERVACIONES']],
        body: actData,
        theme: 'grid',
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        alternateRowStyles: { fillColor: [252, 253, 254] },
        styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
        margin: { left: 14, right: 14 }
      });
      finalY = (doc as any).lastAutoTable.finalY + 12;

      // 2. Libro de Ingresos (Siempre mostrar)
      if (finalY > 155) { doc.addPage('landscape'); finalY = 32; }
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('2. LIBRO DE INGRESOS (CAUSAS Y ASUNTOS ASIGNADOS)', 14, finalY + 5);

      let ingData: any[][] = [];
      if (parsedIngresos.length > 0) {
        ingData = parsedIngresos.map((i: any) => [i.tipo || 'N/A', i.numeroExpediente || 'N/A', i.organismoTribunal || 'N/A', i.partes || 'N/A', i.resumen || 'N/A', i.observaciones || '']);
      } else {
        ingData = [['—', '—', '—', '—', 'Sin nuevos ingresos o causas registradas en esta jornada', '—']];
      }

      autoTable(doc, {
        startY: finalY + 8,
        head: [['TIPO ASUNTO', 'N° EXPEDIENTE', 'TRIBUNAL / ORGANISMO', 'PARTES', 'SÍNTESIS DEL ASUNTO', 'OBSERVACIONES']],
        body: ingData,
        theme: 'grid',
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        alternateRowStyles: { fillColor: [252, 253, 254] },
        styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
        margin: { left: 14, right: 14 }
      });
      finalY = (doc as any).lastAutoTable.finalY + 12;

      // 3. Libro de Programación (Siempre mostrar)
      if (finalY > 155) { doc.addPage('landscape'); finalY = 32; }
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('3. LIBRO DE PROGRAMACIÓN (AGENDA DE ACTUACIONES FUTURAS)', 14, finalY + 5);

      let progData: any[][] = [];
      if (parsedProgramaciones.length > 0) {
        progData = parsedProgramaciones.map((p: any) => [`${p.fecha || ''} ${p.hora || ''}`.trim() || 'N/A', p.organismoTribunal || 'N/A', p.tipoActuacion || 'N/A', p.resumen || '—', p.observaciones || '—']);
      } else {
        progData = [['—', '—', '—', 'Sin programación o agenda futura registrada en la jornada', '—']];
      }

      autoTable(doc, {
        startY: finalY + 8,
        head: [['FECHA Y HORA', 'TRIBUNAL / LUGAR', 'ACTUACIÓN A REALIZAR', 'SÍNTESIS', 'OBSERVACIONES / INSTRUCCIONES']],
        body: progData,
        theme: 'grid',
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        alternateRowStyles: { fillColor: [252, 253, 254] },
        styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
        margin: { left: 14, right: 14 }
      });

      const totalPages = (doc as any).internal.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text('SISTEMA INTEGRAL DE BITÁCORAS Y CONTROL DE GESTIÓN OFICIAL (KANT)', logoBase64 ? 42 : 14, 17.5);
        doc.setFontSize(11);
        doc.setTextColor(15, 23, 42);
        doc.text('REPORTE OFICIAL DE JORNADA', 283, 11, { align: 'right' });
        doc.setDrawColor(226, 232, 240);
        doc.line(14, 196, 283, 196);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text('Román & Delgado Abogados — Documento Oficial Confidencial de Uso Interno (Plataforma KANT)', 14, 201);
        doc.text(`Página ${i} de ${totalPages}`, 283, 201, { align: 'right' });
      }

      if (returnBase64) {
        return doc.output('datauristring');
      }

      const pdfBlob = doc.output('blob');
      const blobUrl = URL.createObjectURL(pdfBlob);
      const newWin = window.open(blobUrl, '_blank');
      if (!newWin) {
        doc.save(`Bitacora_${report.user || 'Empleado'}_${report.date || ''}_OFICIAL.pdf`);
      }
    } catch (err) {
      console.error('Error al regenerar PDF desde datos oficiales:', err);
      if (!returnBase64) {
        setSystemAlert({
          isOpen: true,
          type: 'error',
          title: 'Error de PDF',
          message: 'Hubo un error al reconstruir el PDF oficial. Intenta nuevamente o verifica la conexión.'
        });
      }
    }
  };

  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(5);

  let filteredReports = reports.filter(r => ((r.user || r.author_name || r.usuario || '').toLowerCase().includes((searchTerm || '').toLowerCase())));

  if (statusFilter !== 'Todos') {
    filteredReports = filteredReports.filter(r => r.status === statusFilter);
  }

  if (datePreset !== 'Todos') {
    const today = new Date();
    if (datePreset === 'Hoy') {
      filteredReports = filteredReports.filter(r => r.date === format(today, 'yyyy-MM-dd'));
    } else if (datePreset === 'Ayer') {
      filteredReports = filteredReports.filter(r => r.date === format(subDays(today, 1), 'yyyy-MM-dd'));
    } else if (datePreset === 'Últimos 7 días') {
      const sevenDaysAgo = format(subDays(today, 7), 'yyyy-MM-dd');
      filteredReports = filteredReports.filter(r => r.date >= sevenDaysAgo);
    }
  }

  // Ordenar siempre del más reciente al más viejo (DESC)
  filteredReports.sort(sortHistoryDesc);

  const totalPages = Math.max(1, Math.ceil(filteredReports.length / itemsPerPage));
  const validCurrentPage = Math.min(Math.max(currentPage, 1), totalPages);
  const paginatedReports = filteredReports.slice((validCurrentPage - 1) * itemsPerPage, validCurrentPage * itemsPerPage);

  const pendingReview = reports.filter(r => !r.isJefatura && r.status === 'Enviado').length;

  const handleConfirmReset = async () => {
    setIsResetting(true);
    try {
      await submitToServer('/rd-intranet/v1/reset-test-data', {});
      localStorage.clear();
      setShowResetModal(false);
      window.location.reload();
    } catch (error) {
      console.error('Error al intentar borrar datos', error);
      setIsResetting(false);
      setShowResetModal(false);
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error al Limpiar Datos',
        message: 'No se pudieron eliminar las bitácoras de prueba. Verifica los permisos de administrador en la consola o el servidor.'
      });
    }
  };

  // Combinar programaciones de bitácoras enviadas + adelantos (borradores)
  const draftTasks = allDrafts.flatMap(d => {
    const progs = ensureArray(d.programaciones);
    return progs.map((p: any) => ({
      ...p,
      user: d.user,
      isDraft: true,
      user_id: d.user_id,
      sourceReport: { isDraft: true, user_id: d.user_id, user: d.user, programaciones: progs, comentario_admin: d.comentario_admin }
    }));
  });

  const allScheduledTasks = reports
    .flatMap(r => {
      const progs = ensureArray(r.programaciones);
      return progs.map((p: any) => ({ ...p, user: r.user, sourceReport: r, isDraft: false }));
    })
    .concat(draftTasks)
    .filter(t => t.fecha >= format(new Date(), 'yyyy-MM-dd'))
    .sort((a, b) => {
      const dateA = new Date(`${a.fecha}T${a.hora || '00:00'}`);
      const dateB = new Date(`${b.fecha}T${b.hora || '00:00'}`);
      return dateA.getTime() - dateB.getTime();
    });

  const groupedTasks = allScheduledTasks.reduce((acc, task) => {
    if (!acc[task.fecha]) acc[task.fecha] = {};
    if (!acc[task.fecha][task.user]) acc[task.fecha][task.user] = {
      user: task.user,
      isDraft: task.isDraft,
      sourceReport: task.sourceReport,
      tasks: []
    };
    acc[task.fecha][task.user].tasks.push(task);
    return acc;
  }, {} as Record<string, Record<string, any>>);





  // Agrupar mensajes del buzón por Bitácora y Empleado (100% consistente y sin mensajes de prueba)
  const deletedMsgList: string[] = (() => {
    try { return JSON.parse(localStorage.getItem('rd_deleted_chat_messages') || '[]'); } catch(e) { return []; }
  })();

  const cleanEmployeeMessages = employeeMessages.filter(msg => {
    const txt = (msg.mensaje || '').trim();
    if (txt.includes('Tengo una duda con respecto a este punto') || txt === 'probando') return false;
    if (deletedMsgList.includes(msg.id) || deletedMsgList.includes(msg.mensaje)) return false;
    return true;
  });

  const groupedConversationsMap: Record<string, {
    key: string;
    fecha_bitacora: string;
    author: string;
    lastMessage: any;
    messages: any[];
    hasPending: boolean;
    allAtendido: boolean;
    totalCount: number;
    post_id?: any;
  }> = {};

  cleanEmployeeMessages.forEach(msg => {
    let dateKey = msg.fecha_bitacora || '';
    if (!dateKey && msg.fecha && msg.fecha.includes('2026-')) {
      const match = msg.fecha.match(/\d{4}-\d{2}-\d{2}/);
      if (match) dateKey = match[0];
    }
    if (!dateKey && msg.post_id) {
      const matchedRep = reports.find(r => String(r.id) === String(msg.post_id));
      if (matchedRep) dateKey = matchedRep.date;
    }
    if (!dateKey) {
      dateKey = format(new Date(), 'yyyy-MM-dd');
    }

    let employeeOwner = 'Carmen Luisa';
    const isBoss = checkIsFromBoss(msg.author, msg.author_role);

    if (!isBoss && (msg.author || '').trim() !== '') {
      employeeOwner = msg.author;
    } else if (msg.post_id) {
      const matchedRep = reports.find(r => String(r.id) === String(msg.post_id));
      if (matchedRep && matchedRep.user) employeeOwner = matchedRep.user;
    } else if (dateKey) {
      const matchedRep = reports.find(r => r.date === dateKey);
      if (matchedRep && matchedRep.user) employeeOwner = matchedRep.user;
    }

    const groupKey = `${employeeOwner.toLowerCase().trim()}_${dateKey}`;

    if (!groupedConversationsMap[groupKey]) {
      groupedConversationsMap[groupKey] = {
        key: groupKey,
        fecha_bitacora: dateKey,
        author: employeeOwner,
        lastMessage: msg,
        messages: [],
        hasPending: false,
        allAtendido: true,
        totalCount: 0,
        post_id: msg.post_id
      };
    }

    groupedConversationsMap[groupKey].messages.push(msg);
    groupedConversationsMap[groupKey].totalCount += 1;

    // Solo es pendiente si es un mensaje de un empleado que NO ha sido marcado como atendido ni leído
    if (!msg.atendido && !msg.leido_por_jefe && !isBoss) {
      groupedConversationsMap[groupKey].hasPending = true;
      groupedConversationsMap[groupKey].allAtendido = false;
    }

    groupedConversationsMap[groupKey].lastMessage = msg;
  });

  const allChatGroups = Object.values(groupedConversationsMap);
  const pendingChatGroups = allChatGroups.filter(g => g.hasPending);
  const attendedChatGroups = allChatGroups.filter(g => !g.hasPending);

  // Contador de gastos pendientes sincronizado por consulta HEAD (0 bytes de payload)

  const navGroups: NavGroup[] = [
    {
      label: 'Supervisión',
      items: [
        {
          id: 'mis_libros',
          label: 'Mi Bitácora Personal',
          shortLabel: 'Mi Bitácora',
          icon: <BookOpen className="w-5 h-5 text-sky-400" />,
          hidden: isSistemas,
        },
        {
          id: 'bitacoras',
          label: 'Revisión de Equipo',
          shortLabel: 'Bitácoras',
          icon: <FileText className="w-5 h-5 text-blue-300" />,
          badge: pendingReview > 0 ? pendingReview : undefined,
          badgeColor: 'blue',
        },
        {
          id: 'tareas_asignadas',
          label: 'Asignar Tareas',
          shortLabel: 'Tareas',
          icon: <CheckSquare className="w-5 h-5 text-indigo-300" />,
        },
      ],
    },
    {
      label: 'Comunicaciones',
      items: [
        {
          id: 'chat',
          label: 'Chat en Vivo WhatsApp',
          shortLabel: 'Chat',
          icon: <MessageSquare className="w-5 h-5 text-emerald-400" />,
          badge: unreadChatLive > 0 ? unreadChatLive : undefined,
          badgeColor: 'emerald',
        },
        {
          id: 'buzon',
          label: 'Buzón & Dudas',
          shortLabel: 'Buzón',
          icon: <MessageSquare className="w-5 h-5 text-teal-400" />,
          badge: pendingChatGroups.length > 0 ? pendingChatGroups.length : undefined,
          badgeColor: 'blue',
        },
        {
          id: 'comunicados',
          label: 'Comunicados por Correo',
          shortLabel: 'Correos',
          icon: <Mail className="w-5 h-5 text-sky-400" />,
        },
      ],
    },
    {
      label: 'Gestión Jurídica',
      items: [
        {
          id: 'expedientes',
          label: 'Expedientes & Casos',
          shortLabel: 'Expedientes',
          icon: <Scale className="w-5 h-5 text-sky-400" />,
        },
        {
          id: 'biblioteca',
          label: 'Archivo & Documentos',
          shortLabel: 'Archivo',
          icon: <FolderSearch className="w-5 h-5 text-indigo-300" />,
        },
      ],
    },
    {
      label: 'Finanzas & Nómina',
      items: [
        {
          id: 'gastos',
          label: 'Gastos & Reembolsos',
          shortLabel: 'Gastos',
          icon: <Receipt className="w-5 h-5 text-sky-400" />,
          badge: pendingGastosCount > 0 ? pendingGastosCount : undefined,
          badgeColor: 'rose',
        },
        {
          id: 'nomina',
          label: isSistemas ? 'Mis Recibos & Nómina' : 'Nómina & Recibos',
          shortLabel: 'Nómina',
          icon: <Wallet className="w-5 h-5 text-emerald-400" />,
          badge: isSistemas && paymentNotif ? 'Nuevo' : undefined,
          badgeColor: 'emerald',
        },
        {
          id: 'recibos_honorarios',
          label: 'Recibos & Honorarios',
          shortLabel: 'Honorarios',
          icon: <Receipt className="w-5 h-5 text-indigo-300" />,
        },
        {
          id: 'requisiciones_pago',
          label: 'Requisiciones de Pago',
          shortLabel: 'Requisiciones',
          icon: <FileCheck2 className="w-5 h-5 text-amber-300" />,
        },
      ],
    },
    {
      label: 'Administración & TI',
      items: [
        {
          id: 'bolsa_empleo',
          label: 'Bolsa de Empleo',
          shortLabel: 'Talento',
          icon: <Briefcase className="w-5 h-5 text-indigo-300" />,
          badge: nuevosCandidatosCount > 0 ? nuevosCandidatosCount : undefined,
          badgeColor: 'blue',
        },
        {
          id: 'usuarios',
          label: 'Usuarios & Roles TI',
          shortLabel: 'Usuarios',
          icon: <Cpu className="w-5 h-5 text-cyan-400" />,
          hidden: !isSistemas,
        },
      ],
    },
  ];

  return (
    <AppShell
      navigation={navGroups}
      activeView={activeView}
      onNavigate={(view) => {
        setSelectedReport(null);
        setActiveView(view as any);
        if (view === 'chat') setChatToast(null);
        if (view === 'nomina' && isSistemas) setNominaSubView('recibos');
      }}
      bottomNavIds={['bitacoras', 'chat', 'expedientes', 'nomina']}
      sidebarHeader={
        <div className="flex items-center gap-2 bg-white/12 px-3 py-2 rounded-xl border border-white/20 shadow-sm backdrop-blur-sm">
          <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
          <span className="text-[11px] font-bold text-white uppercase tracking-wider">
            {isSistemas ? 'Sistemas & TI' : 'Panel de Control'}
          </span>
        </div>
      }
    >
      <div className="space-y-4 animate-page-enter">
        <SystemAlertModal
          isOpen={systemAlert.isOpen}
          type={systemAlert.type}
          title={systemAlert.title}
          message={systemAlert.message}
          showCancel={systemAlert.showCancel}
          onConfirm={systemAlert.onConfirm}
          confirmText={systemAlert.confirmText}
          cancelText={systemAlert.cancelText}
          onClose={() => setSystemAlert({ ...systemAlert, isOpen: false, showCancel: false })}
        />

      {/* BARRA DE DIVISAS ($ / € BCV), CLIMA MULTICIUDAD Y RELOJ EN VIVO */}
      <LiveStatusBar />

      {/* BANNER DE NOTIFICACIÓN DE PAGO DE NÓMINA PARA ÓSCAR (SISTEMAS TI) */}
      {isSistemas && paymentNotif && (
        <div className="bg-white border border-emerald-200 border-l-4 border-l-emerald-600 bg-gradient-to-r from-emerald-50/55 via-white to-white p-4 rounded-2xl shadow-md shadow-blue-950/8 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3.5 text-slate-900 animate-in slide-in-from-top duration-300">
          <div className="flex items-start sm:items-center gap-3.5 min-w-0 flex-1">
            <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-emerald-600 to-teal-600 text-white flex items-center justify-center shrink-0 shadow-sm shadow-emerald-600/20">
              <Wallet className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1 space-y-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="px-2.5 py-0.5 bg-emerald-600 text-white text-[10px] font-extrabold uppercase tracking-wider rounded-full shrink-0">
                  Nómina Acreditada
                </span>
                <span className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">
                  {paymentNotif.title || '¡Pago de Nómina Realizado!'}
                </span>
              </div>
              <p className="text-xs text-slate-600 font-medium leading-relaxed line-clamp-2">
                {paymentNotif.message}
              </p>
            </div>
          </div>
          <div className="flex items-center gap-2 shrink-0 self-end lg:self-center">
            <button
              onClick={() => {
                setActiveView('nomina');
                setNominaSubView('recibos');
                markPaymentRead(paymentNotif.id);
              }}
              className="px-3.5 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white font-bold text-xs rounded-xl shadow-sm shadow-emerald-600/20 transition-all cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
            >
              <Eye className="w-3.5 h-3.5" /> Ver Mi Recibo
            </button>
            <button
              onClick={() => markPaymentRead(paymentNotif.id)}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-600 hover:text-slate-900 border border-slate-200 font-bold text-xs rounded-xl transition-colors cursor-pointer flex items-center gap-1 whitespace-nowrap"
              title="Cerrar aviso"
            >
              <X className="w-3.5 h-3.5" /> Cerrar
            </button>
          </div>
        </div>
      )}

      {/* Main Content Area */}
      {!selectedReport ? (
      <>
      {activeView === 'bitacoras' && (
        <div className="bg-white rounded-3xl shadow-md shadow-blue-950/8 border border-blue-200">

          {/* Controles y Búsqueda Compactos */}
          <div className="p-3.5 sm:p-4 border-b border-blue-200 flex flex-col md:flex-row gap-3 items-center justify-between bg-[#eef4ff] rounded-t-3xl">
            <div className="relative w-full md:w-80">
              <Search className="absolute left-3.5 top-2.5 text-slate-400 w-4 h-4" />
              <input
                type="text"
                placeholder="Buscar bitácora por empleado..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-3.5 py-2 text-xs rounded-xl border border-blue-200 focus:ring-2 focus:ring-blue-600/20 focus:border-blue-600 outline-none transition-all font-medium text-slate-800 bg-white shadow-2xs"
              />
            </div>
            <div className="flex flex-wrap sm:flex-nowrap gap-2 w-full md:w-auto">
              <div className="relative flex-1 md:flex-none">
                <button
                  onClick={() => setShowDateFilter(!showDateFilter)}
                  className="w-full bg-white border border-slate-200 text-slate-700 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 hover:border-slate-300 hover:bg-slate-50 transition-all shadow-xs cursor-pointer"
                >
                  <CalendarIcon className="w-4 h-4 text-blue-500" /> {datePreset === 'Todos' ? 'Filtrar por Fecha' : datePreset}
                </button>

                {showDateFilter && (
                  <div className="absolute right-0 mt-1.5 w-44 bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden z-40 animate-in fade-in slide-in-from-top-1">
                    <div className="p-2 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">Fechas Rápidas</div>
                    {['Todos', 'Hoy', 'Ayer', 'Últimos 7 días'].map(preset => (
                      <button
                        key={preset}
                        onClick={() => { setDatePreset(preset); setShowDateFilter(false); }}
                        className={`w-full text-left px-3 py-2 text-xs font-bold transition-colors border-b border-slate-100 last:border-0 ${datePreset === preset ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50'}`}
                      >
                        {preset}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <div className="relative flex-1 md:flex-none">
                <button
                  onClick={() => setShowFilters(!showFilters)}
                  className="w-full bg-white border border-slate-200 text-slate-700 px-3.5 py-2 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 hover:border-slate-300 hover:bg-slate-50 transition-all shadow-xs cursor-pointer"
                >
                  <Filter className="w-4 h-4 text-blue-500" /> {statusFilter === 'Todos' ? 'Filtrar por Estado' : statusFilter}
                </button>

                {showFilters && (
                  <div className="absolute right-0 mt-1.5 w-44 bg-white rounded-xl shadow-xl border border-slate-200 overflow-hidden z-40 animate-in fade-in slide-in-from-top-1">
                    <div className="p-2 bg-slate-50 border-b border-slate-100 text-[10px] font-bold text-slate-400 uppercase tracking-wider">Estado</div>
                    {['Todos', 'En Curso', 'Enviado', 'Revisado'].map(status => (
                      <button
                        key={status}
                        onClick={() => { setStatusFilter(status); setShowFilters(false); }}
                        className={`w-full text-left px-3 py-2 text-xs font-bold transition-colors border-b border-slate-100 last:border-0 ${statusFilter === status ? 'bg-blue-50 text-blue-700' : 'text-slate-600 hover:bg-slate-50'}`}
                      >
                        {status}
                      </button>
                    ))}
                  </div>
                )}
              </div>
              <button
                type="button"
                onClick={() => setShowAttendanceModal(true)}
                className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-black px-3.5 py-2 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shadow-xs cursor-pointer whitespace-nowrap"
                title="Generar reporte consolidado de horas de entrada y salida (PDF)"
              >
                <FileText className="w-4 h-4" /> Reporte Horas Asistencia (PDF)
              </button>
            </div>
          </div>

          {/* Vista Móvil (Tarjetas Responsivas para Teléfonos) */}
          <div className="md:hidden p-3.5 space-y-3">
            {loading ? (
              <div className="text-center p-12 bg-slate-50/50 rounded-2xl border border-slate-100">
                <Loader2 className="w-8 h-8 text-blue-600 animate-spin mx-auto mb-2" />
                <p className="text-slate-500 text-xs font-medium animate-pulse">Cargando bitácoras...</p>
              </div>
            ) : paginatedReports.length === 0 ? (
              <div className="text-center p-8 bg-slate-50/50 rounded-2xl border border-slate-100 text-slate-500 text-xs font-medium">
                No hay bitácoras para los filtros seleccionados.
              </div>
            ) : (
              paginatedReports.map((report) => (
                <div 
                  key={report.id}
                  className={`bg-white rounded-3xl p-4 sm:p-5 border transition-all duration-200 shadow-xs hover:shadow-md ${
                    report.unread ? 'border-blue-400/80 bg-blue-50/20 ring-1 ring-blue-300/40' : 'border-slate-200/90'
                  }`}
                >
                  {/* Fila Superior: Empleado, Fecha y Estado */}
                  <div className="flex items-start justify-between gap-2 mb-3">
                    <div className="flex items-center gap-3 min-w-0">
                      <div className="relative shrink-0">
                        <div className="w-10 h-10 rounded-2xl bg-gradient-to-br from-slate-800 to-slate-900 text-blue-400 flex items-center justify-center font-black text-xs uppercase shadow-sm">
                          {String(report?.user || 'US').substring(0, 2)}
                        </div>
                        {report.unread && <span className="absolute -top-1 -right-1 w-3 h-3 bg-blue-600 rounded-full border-2 border-white animate-pulse"></span>}
                      </div>
                      <div className="min-w-0">
                        <h4 className="font-extrabold text-slate-900 capitalize text-sm truncate">{report.user}</h4>
                        <p className="text-[11px] text-slate-500 font-medium flex items-center gap-1 mt-0.5">
                          <CalendarIcon className="w-3 h-3 text-slate-400" /> {report.date}
                        </p>
                      </div>
                    </div>
                    <span className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-[10px] font-black uppercase tracking-wider shrink-0 ${
                      report.status === 'En Curso' ? 'bg-blue-100 text-blue-700 border border-blue-200' :
                      report.status === 'Enviado' ? 'bg-indigo-100 text-indigo-700 border border-indigo-200' :
                      'bg-emerald-100 text-emerald-700 border border-emerald-200'
                    }`}>
                      {report.status === 'En Curso' && <Activity className="w-3 h-3" />}
                      {report.status === 'Enviado' && <AlertCircle className="w-3 h-3" />}
                      {report.status === 'Revisado' && <CheckCircle2 className="w-3 h-3" />}
                      {report.status}
                    </span>
                  </div>

                  {/* Horas de Jornada */}
                  <div className="grid grid-cols-2 gap-2 bg-slate-50/90 p-3 rounded-2xl border border-slate-100 mb-3 text-xs">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Entrada</span>
                      <span className="font-bold text-slate-700 flex items-center gap-1 mt-0.5 text-[11px]">
                        <Clock className="w-3 h-3 text-emerald-500" />
                        {isJefaturaUser(report.user) ? 'N/A (Jefatura)' : formatTime12h(report.clockIn)}
                      </span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase tracking-wider block">Salida</span>
                      <span className="font-bold text-slate-700 flex items-center gap-1 mt-0.5 text-[11px]">
                        <Clock className="w-3 h-3 text-rose-500" />
                        {report.clockOut && report.clockOut !== '00:00' ? formatTime12h(report.clockOut) : 'Registrada'}
                      </span>
                    </div>
                  </div>

                  {/* Progreso */}
                  {report.progress !== undefined && (
                    <div className="mb-3">
                      <div className="flex justify-between items-center text-[10px] font-bold mb-1">
                        <span className="text-slate-400 uppercase tracking-wider">Progreso Tareas</span>
                        <span className="text-slate-700">{report.progress}%</span>
                      </div>
                      <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200/50">
                        <div 
                          className={`h-2 rounded-full transition-all ${report.progress === 100 ? 'bg-emerald-500' : 'bg-blue-500'}`} 
                          style={{ width: `${report.progress}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {/* Botones de Acción Móviles con Microinteracción Táctil */}
                  <div className="flex items-center gap-2 pt-1 border-t border-slate-100">
                    <button
                      type="button"
                      onClick={() => openReportModal(report)}
                      className="flex-1 py-2.5 px-3 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-extrabold text-xs rounded-xl transition-all shadow-sm shadow-blue-500/20 flex items-center justify-center gap-1.5 cursor-pointer active:scale-95"
                    >
                      <FileText className="w-3.5 h-3.5 text-blue-100" /> Inspeccionar
                    </button>
                    <button
                      type="button"
                      onClick={() => generateFallbackReportPdf(report)}
                      className="py-2.5 px-4 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 text-xs font-black transition-colors border border-emerald-300 shadow-2xs flex items-center justify-center gap-1 cursor-pointer active:scale-95"
                      title="Ver o descargar PDF oficial con formato limpio"
                    >
                      <Download className="w-3.5 h-3.5 text-emerald-600" /> PDF
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>

          {/* Tabla de Registros (Vista Escritorio / Tablets) */}
          <div className="hidden md:block overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-[#dbeafe] border-b border-blue-200 text-[#1e3a8a] text-xs font-extrabold uppercase tracking-wider">
                  <th className="p-6">Empleado / Fecha</th>
                  <th className="p-6">Jornada</th>
                  <th className="p-6 w-48">Progreso</th>
                  <th className="p-6">Estado</th>
                  <th className="p-6">PDF Oficial</th>
                  <th className="p-6 text-right">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="text-center p-16">
                      <div className="flex flex-col items-center justify-center space-y-4">
                        <Loader2 className="w-10 h-10 text-blue-600 animate-spin" />
                        <p className="text-slate-500 font-medium animate-pulse">Conectando con la base de datos central...</p>
                      </div>
                    </td>
                  </tr>
                ) : paginatedReports.map((report) => (
                  <tr key={report.id} className={`hover:bg-slate-50/80 transition-colors group ${report.unread ? 'bg-blue-50/20' : ''}`}>
                    <td className="p-6">
                      <div className="flex items-center gap-4">
                        <div className="relative">
                          <div className="w-10 h-10 rounded-full bg-slate-200 flex items-center justify-center text-slate-600 font-bold uppercase tracking-wider text-sm border-2 border-white shadow-sm">
                            {String(report?.user || 'Usuario').substring(0, 2)}
                          </div>
                          {report.unread && <span className="absolute -top-1 -right-1 w-3 h-3 bg-blue-600 rounded-full border-2 border-white"></span>}
                        </div>
                        <div>
                          <p className="font-bold text-slate-800 capitalize text-lg">{report.user}</p>
                          <p className="text-sm text-slate-500 font-medium flex items-center gap-1">
                            <CalendarIcon className="w-3.5 h-3.5" /> {report.date}
                          </p>
                        </div>
                      </div>
                    </td>
                    <td className="p-6">
                      {isJefaturaUser(report.user) ? (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-1.5 text-xs font-medium text-slate-400">
                            <ShieldCheck className="w-3.5 h-3.5 text-blue-500" />
                            Entrada: N/A (Jefatura)
                          </div>
                          <div className="flex items-center gap-1.5 text-sm font-bold text-slate-800">
                            <Clock className="w-4 h-4 text-rose-500" />
                            Salida: {report.clockOut && report.clockOut !== '00:00' && report.clockOut !== 'N/A (Jefatura)' ? formatTime12h(report.clockOut) : 'Registrada'}
                          </div>
                        </div>
                      ) : (
                        <div className="flex flex-col gap-1">
                          <div className="flex items-center gap-2 text-sm font-bold text-slate-700">
                            <Clock className="w-4 h-4 text-emerald-500" /> Entrada: {formatTime12h(report.clockIn)}
                          </div>
                          <div className="flex items-center gap-2 text-sm font-bold text-slate-500">
                            <Clock className="w-4 h-4 text-rose-400" />
                            Salida: {report.clockOut ? formatTime12h(report.clockOut) : 'Pendiente'}
                            {report.cierreRetrasado && (
                              <span className="ml-1 text-[10px] bg-rose-100 text-rose-600 px-2 py-0.5 rounded-full uppercase tracking-widest font-black">
                                Cerrada con Retraso
                              </span>
                            )}
                          </div>
                        </div>
                      )}
                    </td>
                    <td className="p-6">
                      {report.progress !== undefined ? (
                        <div className="w-full">
                          <div className="flex justify-between items-center mb-1.5">
                            <span className="text-[10px] font-bold text-slate-500 uppercase tracking-wider">
                              {(report.date === format(new Date(), 'yyyy-MM-dd') || report.fecha === format(new Date(), 'yyyy-MM-dd')) 
                                ? 'Tareas Hoy' 
                                : 'Tareas del Día'}
                            </span>
                            <span className="text-[11px] font-bold text-slate-700">{report.progress}%</span>
                          </div>
                          <div className="w-full bg-slate-100 rounded-full h-2 overflow-hidden border border-slate-200/50">
                            <div
                              className={`h-2 rounded-full transition-all duration-1000 ${report.progress === 100 ? 'bg-emerald-500' : 'bg-blue-500 relative overflow-hidden'
                                }`}
                              style={{ width: `${report.progress}%` }}
                            >
                              {report.progress < 100 && (
                                <div className="absolute inset-0 bg-white/20 w-full h-full animate-[shimmer_2s_infinite] -translate-x-full" style={{ backgroundImage: 'linear-gradient(90deg, transparent, rgba(255,255,255,0.4), transparent)' }}></div>
                              )}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <span className="text-sm text-slate-400 font-medium">No medido</span>
                      )}
                    </td>
                    <td className="p-6">
                      <span className={`inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-xs font-bold uppercase tracking-wide
                      ${report.status === 'En Curso' ? 'bg-blue-100 text-blue-700' : ''}
                      ${report.status === 'Enviado' ? 'bg-indigo-100 text-indigo-700 border border-indigo-200' : ''}
                      ${report.status === 'Revisado' ? 'bg-emerald-100 text-emerald-700' : ''}
                    `}>
                        {report.status === 'En Curso' && <Activity className="w-3.5 h-3.5" />}
                        {report.status === 'Enviado' && <AlertCircle className="w-3.5 h-3.5" />}
                        {report.status === 'Revisado' && <CheckCircle2 className="w-3.5 h-3.5" />}
                        {report.status}
                      </span>
                    </td>
                    <td className="p-6">
                      <button
                        type="button"
                        onClick={() => generateFallbackReportPdf(report)}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-100 hover:bg-emerald-200 text-emerald-800 text-xs font-bold transition-colors border border-emerald-300 shadow-xs cursor-pointer active:scale-95"
                        title="Ver o descargar PDF oficial con formato limpio"
                      >
                        <Download className="w-4 h-4 text-emerald-700" /> PDF
                      </button>
                    </td>
                    <td className="p-6 text-right">
                      <button
                        onClick={() => openReportModal(report)}
                        className="inline-flex items-center gap-2 bg-white border-2 border-slate-200 hover:border-slate-800 hover:bg-slate-800 hover:text-white text-slate-700 font-bold px-5 py-2.5 rounded-xl transition-all shadow-sm group-hover:shadow-md"
                      >
                        <FileText className="w-4 h-4" /> Inspeccionar
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {/* Footer de Paginación Inteligente */}
          <div className="p-4 bg-slate-50/80 border-t border-slate-200/80 flex flex-col sm:flex-row justify-between items-center gap-3 rounded-b-3xl text-xs text-slate-500 font-medium px-6">
            <div className="flex items-center gap-3 flex-wrap">
              <span>
                Mostrando <strong className="text-slate-800">{filteredReports.length === 0 ? 0 : (validCurrentPage - 1) * itemsPerPage + 1}</strong> - <strong className="text-slate-800">{Math.min(validCurrentPage * itemsPerPage, filteredReports.length)}</strong> de <strong className="text-slate-800">{filteredReports.length}</strong> bitácoras
              </span>

              <div className="flex items-center gap-1.5 pl-3 border-l border-slate-200">
                <span className="text-[11px] text-slate-400 font-bold">Por página:</span>
                <select
                  value={itemsPerPage}
                  onChange={(e) => {
                    setItemsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="bg-white border border-slate-200 text-slate-700 rounded-lg px-2 py-1 text-xs font-bold outline-none cursor-pointer hover:border-slate-300 transition-colors shadow-2xs"
                >
                  <option value={5}>5</option>
                  <option value={10}>10</option>
                  <option value={20}>20</option>
                  <option value={50}>50</option>
                </select>
              </div>
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                  disabled={validCurrentPage === 1}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-bold text-xs flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                >
                  <ChevronLeft className="w-4 h-4" /> Anterior
                </button>

                {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                  <button
                    key={page}
                    type="button"
                    onClick={() => setCurrentPage(page)}
                    className={`w-7 h-7 rounded-lg font-bold text-xs transition-all cursor-pointer ${
                      validCurrentPage === page
                        ? 'bg-blue-600 text-white shadow-sm font-black'
                        : 'bg-white hover:bg-slate-100 text-slate-700 border border-slate-200'
                    }`}
                  >
                    {page}
                  </button>
                ))}

                <button
                  type="button"
                  onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                  disabled={validCurrentPage === totalPages}
                  className="px-3 py-1.5 rounded-xl bg-white hover:bg-slate-100 border border-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-bold text-xs flex items-center gap-1 transition-all cursor-pointer shadow-2xs"
                >
                  Siguiente <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* VISTA: BUZÓN & CONVERSACIONES DE JEFATURA */}
      {activeView === 'buzon' && (
        <div className="bg-white rounded-3xl shadow-md shadow-blue-950/8 border border-blue-200 p-4 sm:p-6 space-y-5">
          <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 pb-4 border-b border-blue-100">
            <div className="flex items-center gap-2.5">
              <div className="w-10 h-10 rounded-xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] flex items-center justify-center text-white shrink-0 shadow-sm shadow-blue-900/20">
                <MessageSquare className="w-5 h-5" />
              </div>
              <h3 className="text-lg sm:text-xl font-bold text-slate-900">
                Buzón & Dudas del Equipo
              </h3>
            </div>

            {/* Subfiltros de estado */}
            <div className="flex items-center gap-1.5 p-1 bg-blue-100/85 rounded-2xl border border-blue-200 self-stretch sm:self-auto shadow-2xs">
              <button
                type="button"
                onClick={() => setRepliesFilter('pendientes')}
                className={`flex-1 sm:flex-none px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  repliesFilter === 'pendientes' ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm font-black' : 'text-slate-600 hover:text-blue-700'
                }`}
              >
                Pendientes ({pendingChatGroups.length})
              </button>
              <button
                type="button"
                onClick={() => setRepliesFilter('atendidos')}
                className={`flex-1 sm:flex-none px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  repliesFilter === 'atendidos' ? 'bg-teal-700 text-white shadow-sm font-black' : 'text-slate-600 hover:text-blue-700'
                }`}
              >
                Atendidos ({attendedChatGroups.length})
              </button>
              <button
                type="button"
                onClick={() => setRepliesFilter('todos')}
                className={`flex-1 sm:flex-none px-3.5 py-2 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  repliesFilter === 'todos' ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm font-black' : 'text-slate-600 hover:text-blue-700'
                }`}
              >
                Todos ({allChatGroups.length})
              </button>
            </div>
          </div>

          {/* Lista de Conversaciones Agrupadas por Bitácora y Empleado */}
          {(() => {
            const filteredGroups = repliesFilter === 'pendientes'
              ? pendingChatGroups
              : repliesFilter === 'atendidos'
                ? attendedChatGroups
                : allChatGroups;

            if (filteredGroups.length === 0) {
              return (
                <div className="py-16 text-center text-slate-400 space-y-3 bg-slate-50/60 rounded-3xl border border-slate-200/60">
                  <div className="w-12 h-12 rounded-2xl bg-white flex items-center justify-center mx-auto text-slate-400 shadow-xs border border-slate-200">
                    <MessageSquare className="w-6 h-6 text-emerald-500" />
                  </div>
                  <p className="text-sm font-bold text-slate-700">
                    {repliesFilter === 'pendientes' 
                      ? '¡Todo al día! No tienes conversaciones ni dudas pendientes de tus empleados.'
                      : 'No hay conversaciones en este registro.'}
                  </p>
                  <p className="text-xs text-slate-400">
                    Cuando un empleado envíe mensajes o dudas sobre una bitácora, aparecerán agrupadas aquí.
                  </p>
                </div>
              );
            }

            return (
              <div className="grid grid-cols-1 gap-4">
                {filteredGroups.map((group) => {
                  const isUnread = group.hasPending;
                  return (
                    <div
                      key={group.key}
                      className={`p-4 sm:p-5 rounded-2xl border transition-all flex flex-col md:flex-row items-start md:items-center justify-between gap-4 group ${
                        isUnread
                          ? 'bg-emerald-50/70 border-emerald-300 shadow-xs'
                          : 'bg-white border-slate-200 hover:border-slate-300 shadow-2xs'
                      }`}
                    >
                      <div className="flex items-start gap-3.5 min-w-0 flex-1">
                        <div className="w-11 h-11 rounded-2xl bg-gradient-to-br from-blue-500 to-indigo-600 text-white flex items-center justify-center font-bold text-sm uppercase shrink-0 shadow-sm shadow-blue-500/20">
                          {String(group.author || 'EM').substring(0, 2)}
                        </div>
                        <div className="space-y-1.5 min-w-0 flex-1">
                          <div className="flex items-center gap-2 flex-wrap">
                            <span className="font-extrabold text-slate-900 text-sm capitalize">{group.author}</span>
                            <span className="text-[11px] text-slate-600 font-bold bg-slate-100 px-2.5 py-0.5 rounded-lg flex items-center gap-1 border border-slate-200">
                              <CalendarIcon className="w-3 h-3 text-blue-500" /> Bitácora {group.fecha_bitacora}
                            </span>
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase tracking-wider bg-blue-100 text-blue-800 border border-blue-200">
                              {group.totalCount} {group.totalCount === 1 ? 'mensaje' : 'mensajes'}
                            </span>
                            {group.hasPending ? (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-indigo-100 text-indigo-800 border border-indigo-200 animate-pulse">
                                Pendiente
                              </span>
                            ) : (
                              <span className="px-2 py-0.5 rounded-full text-[9px] font-black uppercase tracking-wider bg-teal-100 text-teal-800 border border-teal-200 flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-teal-600" /> Atendido
                              </span>
                            )}
                          </div>
                          
                          {/* Último mensaje del hilo */}
                          <div className="bg-white/90 p-2.5 rounded-xl border border-slate-200/80 text-xs sm:text-sm text-slate-800 font-medium leading-relaxed">
                            <span className="text-[10px] font-black uppercase tracking-wider text-slate-400 block mb-0.5">
                              Último mensaje recibido:
                            </span>
                            "{group.lastMessage?.mensaje || 'Sin texto'}"
                          </div>
                        </div>
                      </div>

                      {/* Botones de acción del hilo */}
                      <div className="flex items-center gap-2 self-end md:self-center shrink-0 flex-wrap sm:flex-nowrap">
                        <button
                          type="button"
                          onClick={() => handleOpenChatForReply(group.lastMessage, group.messages)}
                          className="px-4 py-2 bg-[#075E54] hover:bg-[#128C7E] text-white font-black text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                          title="Abrir conversación tipo WhatsApp con este empleado"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-300" />
                          <span>Abrir Chat ({group.totalCount})</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => handleOpenReportForReply(group.lastMessage)}
                          className="px-3.5 py-2 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                          title="Inspeccionar la bitácora oficial de este día"
                        >
                          <FileText className="w-3.5 h-3.5" />
                          <span>Ver Bitácora</span>
                        </button>

                        {group.hasPending ? (
                          <button
                            type="button"
                            onClick={() => {
                              markEmployeeRepliesGroupRead(group.messages, group.author);
                            }}
                            className="px-3.5 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-xs rounded-xl transition-all flex items-center gap-1 cursor-pointer shadow-2xs"
                            title="Marcar todos los mensajes de esta bitácora como atendidos"
                          >
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                            <span>Atendido</span>
                          </button>
                        ) : (
                          <button
                            type="button"
                            onClick={() => {
                              try {
                                const att = JSON.parse(localStorage.getItem('rd_jefe_attended_replies') || '[]');
                                const groupIds = group.messages.map(m => String(m.id));
                                const updated = att.filter((id: string) => !groupIds.includes(String(id)));
                                localStorage.setItem('rd_jefe_attended_replies', JSON.stringify(updated));
                              } catch (e) {}
                              setEmployeeMessages(prev => prev.map(m => group.messages.some(gm => String(gm.id) === String(m.id)) ? { ...m, atendido: false, leido_por_jefe: false } : m));
                            }}
                            className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 rounded-xl transition-colors cursor-pointer"
                            title="Reabrir conversación para marcarla como pendiente"
                          >
                            <RotateCcw className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  );
                })}
              </div>
            );
          })()}
        </div>
      )}

      {/* VISTA: CHAT EN VIVO WHATSAPP (MULTI-EMPLEADO CON DOBLE CHECK AZUL) */}
      {activeView === 'chat' && (
        <div className="animate-in fade-in duration-200">
          <LiveChatModule 
            isJefatura={true}
            currentUser={localStorage.getItem('rd_user_name') || 'Luis Delgado'}
            onUnreadCountChange={setUnreadChatLive}
          />
        </div>
      )}

      {/* VISTA: AGENDA GLOBAL */}
      {activeView === 'agenda' && (
        <div className="bg-white rounded-3xl shadow-md shadow-blue-950/8 border border-blue-200 p-5 lg:p-8">
          <div className="mb-6 flex justify-between items-center pb-4 border-b border-blue-100">
            <h3 className="text-xl font-bold text-slate-900 flex items-center gap-2.5">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shadow-sm shadow-blue-900/20">
                <CalendarIcon className="w-5 h-5" />
              </div>
              Planificación del Equipo
            </h3>
          </div>

          <div className="space-y-10">
            {loading ? (
              <div className="text-center p-12 text-slate-500 font-medium bg-slate-50 rounded-2xl border border-slate-100 animate-pulse flex flex-col items-center justify-center gap-3">
                <div className="w-8 h-8 rounded-full border-2 border-slate-200 border-t-blue-600 animate-spin"></div>
                Sincronizando agenda con la base de datos central...
              </div>
            ) : Object.keys(groupedTasks).length === 0 ? (
              <div className="text-center p-12 text-slate-500 italic font-medium bg-slate-50 rounded-2xl border border-slate-100">
                No hay actividades futuras programadas por los empleados.
              </div>
            ) : Object.keys(groupedTasks).sort().map(dateStr => {
              const dateObj = new Date(`${dateStr}T12:00:00`);
              let dateLabel = format(dateObj, 'EEEE, d \'de\' MMMM', { locale: es });
              if (dateStr === format(new Date(), 'yyyy-MM-dd')) dateLabel = 'HOY - ' + dateLabel;

              return (
                <div key={dateStr} className="relative">
                  <div className="flex items-center gap-4 mb-6">
                    <div className="px-4 py-2 bg-[#1e3a8a] text-white font-bold uppercase tracking-widest text-sm rounded-xl shadow-sm shadow-blue-900/20">
                      {dateLabel}
                    </div>
                    <div className="h-px bg-blue-200 flex-1"></div>
                  </div>

                  <div className="flex flex-col gap-4 pl-2 lg:pl-6 border-l-2 border-blue-300">
                    {Object.values(groupedTasks[dateStr]).map((userGroup: any, i: number) => (
                      <div key={i} className="bg-white rounded-2xl border border-blue-200 shadow-sm shadow-blue-950/5 hover:border-blue-400 transition-colors p-4 md:p-5 relative overflow-hidden group">

                        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center mb-4 gap-4 pb-4 border-b border-slate-100">
                          <div className="flex items-center gap-3">
                            <div className="w-10 h-10 rounded-full bg-slate-100 text-slate-600 font-bold flex items-center justify-center text-sm uppercase border border-slate-200 shrink-0">
                              {String(userGroup?.user || 'Usuario').substring(0, 2)}
                            </div>
                            <div>
                              <span className="font-bold text-slate-800 capitalize block">{userGroup.user}</span>
                              <span className={`text-[10px] font-bold tracking-wider px-2 py-0.5 rounded border inline-block mt-1 ${userGroup.isDraft ? 'bg-indigo-50 text-indigo-600 border-indigo-200' : 'text-emerald-600 bg-emerald-50 border-emerald-100'}`}>
                                {userGroup.isDraft ? 'AVANCE / BORRADOR' : 'BITÁCORA CONFIRMADA'}
                              </span>
                            </div>
                          </div>

                          <button
                            onClick={() => openReportModal(userGroup.sourceReport)}
                            className="w-full sm:w-auto px-5 py-2.5 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white font-bold text-xs uppercase tracking-wider rounded-xl transition-colors border border-blue-200 whitespace-nowrap cursor-pointer"
                          >
                            {userGroup.isDraft ? 'Editar Avance' : 'Editar Tareas'}
                          </button>
                        </div>

                        <div className="flex flex-col">
                          {(expandedUsers[`${dateStr}-${userGroup.user}`] ? userGroup.tasks : userGroup.tasks.slice(0, 3)).map((task: any, tIdx: number) => (
                            <div key={tIdx} className="flex gap-4 py-3.5 border-b border-slate-100 last:border-0 hover:bg-slate-50/50 transition-colors px-2 group/task">
                              <div className="w-12 shrink-0 pt-0.5">
                                <span className="text-slate-700 font-bold text-[13px] tracking-tight">{task.hora}</span>
                              </div>
                              <div className="flex-1 min-w-0">
                                <p className="font-bold text-slate-800 text-[13px] leading-tight">{task.tipoActuacion}</p>
                                <div className="flex items-center gap-1.5 text-[11px] text-slate-500 font-medium mt-1">
                                   <MapPin className="w-3 h-3 text-blue-500" />
                                  <span className="truncate">{task.organismoTribunal}</span>
                                </div>
                                {task.observaciones && task.observaciones.trim().toUpperCase() !== 'SIN OBSERVACIONES' && (
                                  <div className="mt-2 text-[11px] font-medium text-slate-600 bg-blue-50/50 px-2.5 py-1.5 rounded-lg border border-blue-100/50 inline-flex items-start gap-1.5 w-full md:w-auto">
                                    <span className="font-bold text-blue-700 uppercase tracking-wider shrink-0 text-[9px] pt-0.5">Nota:</span>
                                    <span className="line-clamp-2 md:line-clamp-none">{task.observaciones}</span>
                                  </div>
                                )}
                              </div>
                            </div>
                          ))}

                          {userGroup.tasks.length > 3 && (
                            <button
                              onClick={() => setExpandedUsers(prev => ({ ...prev, [`${dateStr}-${userGroup.user}`]: !prev[`${dateStr}-${userGroup.user}`] }))}
                              className="w-full mt-3 py-3 flex items-center justify-center gap-2 bg-gradient-to-b from-slate-50/30 to-slate-100 hover:to-blue-50 text-slate-500 hover:text-blue-600 font-bold text-[10px] uppercase tracking-widest rounded-xl transition-all border border-slate-100 hover:border-blue-200 group"
                            >
                              {expandedUsers[`${dateStr}-${userGroup.user}`] ? (
                                <>Ocultar Tareas <ChevronUp className="w-4 h-4 group-hover:-translate-y-0.5 transition-transform" /></>
                              ) : (
                                <>Ver {userGroup.tasks.length - 3} Tareas Más <ChevronDown className="w-4 h-4 group-hover:translate-y-0.5 transition-transform" /></>
                              )}
                            </button>
                          )}
                        </div>

                      </div>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* VISTA: MIS LIBROS (JEFATURA) */}
      {activeView === 'mis_libros' && !isSistemas && (
        <div className="space-y-4 animate-in fade-in duration-300">
          <div className="bg-white rounded-2xl border border-slate-200 p-4 sm:p-5 shadow-xs flex flex-col lg:flex-row justify-between items-start lg:items-center gap-4">
            <div className="flex items-center gap-3 min-w-0">
              <div className="w-10 h-10 rounded-xl bg-blue-50 border border-blue-200/60 flex items-center justify-center text-blue-600 shrink-0 shadow-xs">
                <BookOpen className="w-5 h-5" />
              </div>
              <div className="flex items-center gap-2">
                <h2 className="text-lg sm:text-xl font-bold text-slate-900 tracking-tight">Mi Bitácora de Gestión</h2>
                <span className="px-2 py-0.5 bg-blue-100 text-blue-700 text-[10px] font-black uppercase tracking-wider rounded-full border border-blue-200">
                  Jefatura
                </span>
              </div>
            </div>

            {/* Sub-Tabs de Navegación Segmentada */}
            <div className="flex items-center gap-2 w-full lg:w-auto flex-wrap sm:flex-nowrap justify-between lg:justify-end">
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200 overflow-x-auto scrollbar-none flex-1 sm:flex-none">
                <button
                  type="button"
                  onClick={() => setBossSubTab('actuaciones')}
                  className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    bossSubTab === 'actuaciones' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Activity className="w-3.5 h-3.5" /> Actuaciones
                </button>
                <button
                  type="button"
                  onClick={() => setBossSubTab('ingresos')}
                  className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    bossSubTab === 'ingresos' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <FileText className="w-3.5 h-3.5" /> Ingresos
                </button>
                <button
                  type="button"
                  onClick={() => setBossSubTab('programacion')}
                  className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    bossSubTab === 'programacion' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <CalendarIcon className="w-3.5 h-3.5" /> Programación
                </button>
                <button
                  type="button"
                  onClick={() => setBossSubTab('historial')}
                  className={`px-3 py-1.5 rounded-lg font-bold text-xs transition-all flex items-center gap-1.5 cursor-pointer whitespace-nowrap ${
                    bossSubTab === 'historial' ? 'bg-white text-blue-600 shadow-xs' : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <History className="w-3.5 h-3.5" /> Historial
                </button>
              </div>

              <button
                type="button"
                onClick={() => setBossSubTab('cierre')}
                className={`px-3.5 py-2 rounded-xl font-bold text-xs transition-all flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs whitespace-nowrap ${
                  bossSubTab === 'cierre'
                    ? 'bg-blue-700 text-white shadow-sm'
                    : 'bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white'
                }`}
                title="Compilar y generar PDF oficial de la jornada"
              >
                <Send className="w-3.5 h-3.5" /> Generar PDF
              </button>
            </div>
          </div>

          {jefeReportSubmitted && (
            <div className="bg-gradient-to-r from-emerald-50 to-teal-50 border-2 border-emerald-300 rounded-3xl p-6 shadow-md flex flex-col md:flex-row items-center justify-between gap-4 animate-in fade-in duration-500">
              <div className="flex items-center gap-4">
                <div className="w-12 h-12 bg-emerald-500 text-white rounded-2xl flex items-center justify-center shadow-lg shadow-emerald-500/20 shrink-0">
                  <CheckCircle2 className="w-7 h-7" />
                </div>
                <div>
                  <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 text-[11px] font-extrabold uppercase tracking-wider rounded-full">
                    Bitácora de Hoy Concluida
                  </span>
                  <h4 className="text-xl font-bold text-slate-800 mt-1">Tu jornada de hoy ya fue enviada oficialmente</h4>
                  <p className="text-slate-500 text-sm font-medium">
                    Los registros están bloqueados para evitar duplicados o sobrescrituras. Si necesitas agregar o modificar gestiones de hoy, pulsa Reabrir Jornada.
                  </p>
                </div>
              </div>
              
              <button
                onClick={() => {
                  const todayStr = format(new Date(), 'yyyy-MM-dd');
                  const currentLoggedUser = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
                  
                  const todayReport = reports.find(r => {
                    if (r.date !== todayStr) return false;
                    const rUser = (r.user || r.usuario || r.author_name || '').toLowerCase().trim();
                    if (rUser.includes('carmen') || rUser.includes('castillo') || rUser.includes('mariela') || rUser.includes('hector') || rUser.includes('oscar')) {
                      return false;
                    }
                    if (currentLoggedUser.includes('luis') && !currentLoggedUser.includes('castillo')) {
                      return rUser.includes('luis') && !rUser.includes('carmen') && !rUser.includes('castillo');
                    }
                    if (currentLoggedUser.includes('victor')) {
                      return rUser.includes('victor');
                    }
                    return rUser === currentLoggedUser;
                  });

                  if (todayReport) {
                    if (todayReport.actuaciones && Array.isArray(todayReport.actuaciones) && todayReport.actuaciones.length > 0) {
                      setActuacionesJefe(todayReport.actuaciones);
                    }
                    if (todayReport.ingresos && Array.isArray(todayReport.ingresos) && todayReport.ingresos.length > 0) {
                      setIngresosJefe(todayReport.ingresos);
                    }
                    if (todayReport.programaciones && Array.isArray(todayReport.programaciones) && todayReport.programaciones.length > 0) {
                      setProgramacionesJefe(todayReport.programaciones);
                    }
                  }

                  setJefeReportSubmitted(false);
                  localStorage.removeItem('rd_jefe_submitted_' + todayStr);
                  localStorage.setItem('rd_jefe_reopened_' + todayStr, 'true');
                  setSystemAlert({
                    isOpen: true,
                    type: 'success',
                    title: 'Jornada Reabierta',
                    message: 'Tu jornada de hoy ha sido reabierta. Se han restaurado tus registros anteriores para que puedas continuar modificándolos.'
                  });
                }}
                className="px-5 py-3 bg-white hover:bg-slate-50 text-slate-800 font-bold text-sm rounded-xl border border-slate-300 shadow-sm hover:shadow-md transition-all flex items-center gap-2 shrink-0 cursor-pointer"
              >
                <Lock className="w-4 h-4 text-indigo-600" />
                <span>Reabrir Jornada de Hoy</span>
              </button>
            </div>
          )}

          {bossSubTab === 'actuaciones' && (
            <TabRegistroDiario
              reportSubmitted={jefeReportSubmitted}
              actuaciones={actuacionesJefe}
              setActuaciones={setActuacionesJefe}
              attachedFiles={attachedFilesJefe}
              setAttachedFiles={setAttachedFilesJefe}
              pendingTasks={pendingTasksJefe}
              setPendingTasks={setPendingTasksJefe}
              globalExpedientes={globalExpedientes}
              ingresosActivos={ingresosJefe}
            />
          )}

          {bossSubTab === 'ingresos' && (
            <TabLibroIngresos
              ingresos={ingresosJefe}
              setIngresos={setIngresosJefe}
              reportSubmitted={jefeReportSubmitted}
            />
          )}

          {bossSubTab === 'programacion' && (
            <TabAgenda
              programaciones={programacionesJefe}
              setProgramaciones={setProgramacionesJefe}
              reportSubmitted={jefeReportSubmitted}
              isAdmin={true}
            />
          )}

          {bossSubTab === 'historial' && (
            <TabHistorial />
          )}

          {bossSubTab === 'cierre' && (
            <div className="bg-slate-50 p-8 rounded-3xl border border-slate-200 text-center space-y-6 max-w-2xl mx-auto">
              <div className="w-16 h-16 bg-blue-100 text-blue-600 rounded-full flex items-center justify-center mx-auto shadow-inner">
                <Send className="w-8 h-8" />
              </div>
              <div>
                <h4 className="text-2xl font-bold text-slate-800 mb-2">Cierre de Gestión y Generación Oficial</h4>
                <p className="text-slate-500 font-medium">
                  Al generar tu bitácora, se compilarán tus Actuaciones ({actuacionesJefe.length}), Ingresos ({ingresosJefe.length}) y Programación ({programacionesJefe.length}) en un PDF oficial membretado bajo modalidad ejecutiva sin horarios ni ubicación.
                </p>
              </div>

              <div className="flex flex-col sm:flex-row justify-center gap-4 pt-4">
                <button
                  onClick={async () => {
                    if (actuacionesJefe.length === 0 && ingresosJefe.length === 0 && programacionesJefe.length === 0) {
                      setSystemAlert({
                        isOpen: true,
                        type: 'warning',
                        title: 'Registros Vacíos',
                        message: 'Debes registrar al menos una actuación, un ingreso o una programación para generar la bitácora de jefatura.'
                      });
                      return;
                    }

                    // 1. Validar Filas en Libro de Actuaciones (Jefatura)
                    const invalidActuacionIndex = actuacionesJefe.findIndex(a => {
                      const noAsunto = !a.numeroAsunto || a.numeroAsunto.trim() === '' || a.numeroAsunto.endsWith('-');
                      const noDesc = !a.actuacion || a.actuacion.trim() === '';
                      return noAsunto || noDesc;
                    });

                    if (invalidActuacionIndex !== -1) {
                      setBossSubTab('actuaciones');
                      setSystemAlert({
                        isOpen: true,
                        type: 'error',
                        title: 'Fila de Actuación Incompleta',
                        message: `La fila #${invalidActuacionIndex + 1} en tu Libro de Actuaciones está abierta e incompleta. Debes rellenar obligatoriamente el N° de Asunto y la descripción de la Actuación, o eliminar la fila con el botón de papelera.`
                      });
                      return;
                    }

                    // 2. Validar Filas en Libro de Ingresos (Jefatura)
                    const invalidIngresoIndex = ingresosJefe.findIndex(i => {
                      const noExp = !i.numeroExpediente || i.numeroExpediente.trim() === '' || i.numeroExpediente.endsWith('-');
                      const noPartes = !i.partes || i.partes.trim() === '';
                      return noExp || noPartes;
                    });

                    if (invalidIngresoIndex !== -1) {
                      setBossSubTab('ingresos');
                      setSystemAlert({
                        isOpen: true,
                        type: 'error',
                        title: 'Fila de Ingreso Incompleta',
                        message: `La fila #${invalidIngresoIndex + 1} en tu Libro de Ingresos está abierta e incompleta. Debes colocar el N° de Expediente completo y las Partes involucradas, o eliminar la fila con el botón de papelera.`
                      });
                      return;
                    }

                    // 3. Validar Filas en Libro de Programación (Jefatura)
                    const invalidProgIndex = programacionesJefe.findIndex(p => {
                      const noOrg = !p.organismoTribunal || p.organismoTribunal.trim() === '';
                      const noTipo = !p.tipoActuacion || p.tipoActuacion.trim() === '';
                      return noOrg || noTipo;
                    });

                    if (invalidProgIndex !== -1) {
                      setBossSubTab('programacion');
                      setSystemAlert({
                        isOpen: true,
                        type: 'error',
                        title: 'Fila de Programación Incompleta',
                        message: `La fila #${invalidProgIndex + 1} en tu Libro de Programación está abierta e incompleta. Debes indicar obligatoriamente el Organismo / Tribunal y el Tipo de Actuación, o eliminar la fila con el botón de papelera.`
                      });
                      return;
                    }

                    try {
                      const [expRes, resRes] = await Promise.all([
                        api.get('/rd-intranet/v1/expedientes'),
                        api.get('/rd-intranet/v1/reserved-expedientes').catch(() => ({ data: [] }))
                      ]);
                      const globals = expRes.data || [];
                      const reserved = resRes.data || [];
                      const allGlobals = [...globals, ...reserved];

                      const jefeName = localStorage.getItem('rd_user_name') || 'victor';
                      const hasDuplicateIngreso = ingresosJefe.some(ingreso => {
                        if (ingreso.tipo !== 'Judicial') return false;
                        const isLocalDuplicate = ingresosJefe.filter(i => i.numeroExpediente === ingreso.numeroExpediente && i.id !== ingreso.id).length > 0;
                        const isGlobalDuplicate = allGlobals.some((g: any) => {
                          if (g.numeroExpediente !== ingreso.numeroExpediente) return false;
                          const owner = (g.usuario || g.user || '').toLowerCase().trim();
                          const me = jefeName.toLowerCase().trim();
                          if (owner && me && (owner === me || owner.includes(me) || me.includes(owner))) {
                            return false;
                          }
                          return true;
                        });
                        return isLocalDuplicate || isGlobalDuplicate;
                      });

                      if (hasDuplicateIngreso) {
                        setBossSubTab('ingresos');
                        setSystemAlert({ isOpen: true, type: 'error', title: 'Expediente Duplicado', message: 'Hay ingresos judiciales con números de expediente que ya han sido asignados por otro usuario o están repetidos. El sistema te impide usar este número para evitar conflictos. Por favor corrígelo.' });
                        return;
                      }
                    } catch (e) {
                      console.error('Error comprobando duplicados:', e);
                    }

                    setSubmittingJefe(true);

                    // Permitir que React renderice el estado de carga antes de bloquear el hilo principal con jsPDF
                    await new Promise(resolve => setTimeout(resolve, 150));

                    try {
                      // Verificar y subir cualquier adjunto pendiente ANTES de generar PDF o enviar la bitácora
                      let verifiedAttachedFilesJefe = attachedFilesJefe;
                      if (attachedFilesJefe.length > 0) {
                        const uploadCheck = await ensureAttachedFilesUploaded(
                          attachedFilesJefe,
                          (fileToUpload) => supabaseUploadFile('evidencias', fileToUpload, 'evidencias'),
                          dataUrlToFile
                        );
                        verifiedAttachedFilesJefe = uploadCheck.updatedFiles;
                        setAttachedFilesJefe(verifiedAttachedFilesJefe);
                        if (uploadCheck.failed.length > 0) {
                          setSubmittingJefe(false);
                          setBossSubTab('actuaciones');
                          setSystemAlert({
                            isOpen: true,
                            type: 'error',
                            title: 'Error al Subir Adjunto(s)',
                            message: `No se pudo cerrar la bitácora porque ${uploadCheck.failed.length === 1 ? 'un archivo adjunto no pudo subirse' : `${uploadCheck.failed.length} archivos adjuntos no pudieron subirse`} al servidor:\n\n` +
                              uploadCheck.failed.map(f => `• ${f.name}: ${f.reason}`).join('\n') +
                              `\n\nReintenta o elimina el archivo afectado antes de continuar.`
                          });
                          return;
                        }
                      }

                      const doc = new jsPDF({ format: 'a4', unit: 'mm' });
                      let finalY = 36;

                      doc.setDrawColor(203, 213, 225);
                      doc.setLineWidth(0.4);
                      doc.line(14, 24, 283, 24);

                      doc.setFont('helvetica', 'bold');
                      doc.setFontSize(15);
                      doc.setTextColor(15, 23, 42);
                      doc.text('BITÁCORA DE GESTIÓN Y LIBROS - JEFATURA', 14, 15);
                      doc.setFontSize(8.5);
                      doc.setFont('helvetica', 'normal');
                      doc.setTextColor(100, 116, 139);
                      doc.text('ROMÁN & DELGADO ABOGADOS / ADMINISTRACIÓN OFICIAL', 14, 21);

                      doc.setFillColor(252, 253, 254);
                      doc.setDrawColor(226, 232, 240);
                      doc.roundedRect(14, 33, 182, 22, 3, 3, 'FD');

                      doc.setFontSize(10);
                      doc.setTextColor(15, 23, 42);
                      doc.setFont('helvetica', 'bold');
                      const jefeName = localStorage.getItem('rd_user_name') || 'Jefe Administrador';
                      doc.text(`TITULAR / JEFATURA: ${jefeName.toUpperCase()}`, 19, 41);
                      doc.text(`FECHA DE GESTIÓN: ${format(new Date(), 'dd/MM/yyyy')}`, 115, 41);

                      doc.setFontSize(8.5);
                      doc.setTextColor(100, 116, 139);
                      doc.text('MODALIDAD: RÉGIMEN ADMINISTRATIVO EJECUTIVO (SIN MARCADO DE HORARIOS NI GPS)', 19, 49);

                      finalY = 63;

                      if (actuacionesJefe.length > 0) {
                        doc.setFontSize(10.5);
                        doc.setTextColor(15, 23, 42);
                        doc.setFont('helvetica', 'bold');
                        doc.text('1. LIBRO DE ACTUACIONES DIARIAS (GESTIÓN ADMINISTRATIVA)', 14, finalY + 5);

                        const actData = actuacionesJefe.map(a => [a.hora, a.numeroAsunto, a.partes, a.actuacion, a.observaciones]);
                        autoTable(doc, {
                          startY: finalY + 8,
                          head: [['HORA', 'N° ASUNTO / EXP.', 'PARTES INVOLUCRADAS', 'ACTUACIÓN / GESTIÓN REALIZADA', 'OBSERVACIONES']],
                          body: actData,
                          theme: 'grid',
                          headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
                          bodyStyles: { textColor: [30, 41, 59], fontSize: 8, cellPadding: 3 },
                          alternateRowStyles: { fillColor: [252, 253, 254] },
                          styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
                          margin: { left: 14, right: 14 }
                        });
                        finalY = (doc as any).lastAutoTable.finalY + 12;
                      }

                      if (ingresosJefe.length > 0) {
                        if (finalY > 230) { doc.addPage(); finalY = 36; }
                        doc.setFontSize(10.5);
                        doc.setTextColor(15, 23, 42);
                        doc.setFont('helvetica', 'bold');
                        doc.text('2. LIBRO DE INGRESOS (CASOS Y EXPEDIENTES RECIBIDOS)', 14, finalY + 5);

                        const ingData = ingresosJefe.map(i => [i.numeroExpediente, `${i.fechaIngreso} ${i.horaIngreso}`, i.tipo, i.organismoTribunal || 'N/A', i.partes, i.resumen, i.observaciones]);
                        autoTable(doc, {
                          startY: finalY + 8,
                          head: [['N° EXPEDIENTE', 'FECHA/HORA', 'TIPO', 'TRIBUNAL / ORGANISMO', 'PARTES INVOLUCRADAS', 'RESUMEN', 'OBSERVACIONES']],
                          body: ingData,
                          theme: 'grid',
                          headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
                          bodyStyles: { textColor: [30, 41, 59], fontSize: 8, cellPadding: 3 },
                          alternateRowStyles: { fillColor: [252, 253, 254] },
                          styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
                          margin: { left: 14, right: 14 }
                        });
                        finalY = (doc as any).lastAutoTable.finalY + 12;
                      }

                      if (programacionesJefe.length > 0) {
                        if (finalY > 230) { doc.addPage(); finalY = 36; }
                        doc.setFontSize(10.5);
                        doc.setTextColor(15, 23, 42);
                        doc.setFont('helvetica', 'bold');
                        doc.text('3. LIBRO DE PROGRAMACIÓN (AGENDA Y AUDIENCIAS FUTURAS)', 14, finalY + 5);

                        const progData = programacionesJefe.map(p => [p.fecha, p.hora, p.organismoTribunal, p.tipoActuacion, p.resumen, p.observaciones]);
                        autoTable(doc, {
                          startY: finalY + 8,
                          head: [['FECHA', 'HORA', 'ORGANISMO/TRIBUNAL', 'TIPO DE ACTUACIÓN', 'RESUMEN', 'OBSERVACIONES']],
                          body: progData,
                          theme: 'grid',
                          headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
                          bodyStyles: { textColor: [30, 41, 59], fontSize: 8, cellPadding: 3 },
                          alternateRowStyles: { fillColor: [252, 253, 254] },
                          styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
                          margin: { left: 14, right: 14 }
                        });
                        finalY = (doc as any).lastAutoTable.finalY + 12;
                      }

                      let invesData: any[][] = [];
                      try {
                        const invesResponse = await api.get('/rd-intranet/v1/investigaciones');
                        if (invesResponse.data && Array.isArray(invesResponse.data)) {
                          const today = format(new Date(), 'yyyy-MM-dd');
                          const myInves = invesResponse.data.filter(inv => inv.user === jefeName && inv.date && inv.date.startsWith(today));
                          if (myInves.length > 0) {
                            invesData = myInves.map(inv => [inv.tema || 'N/A', inv.resumen || 'N/A', inv.sentencia || 'N/A', inv.opinion_rd || 'N/A']);
                          }
                        }
                      } catch (e) {
                        console.warn('No se pudieron obtener las investigaciones', e);
                      }

                      if (invesData.length > 0) {
                        if (finalY > 230) { doc.addPage(); finalY = 36; }
                        doc.setFontSize(10.5);
                        doc.setTextColor(15, 23, 42);
                        doc.setFont('helvetica', 'bold');
                        doc.text('4. APORTES A LA BIBLIOTECA VIRTUAL (INVESTIGACIONES Y SENTENCIAS)', 14, finalY + 5);

                        autoTable(doc, {
                          startY: finalY + 8,
                          head: [['TEMA / TÍTULO', 'RESUMEN / HECHOS', 'SENTENCIA / JURISPRUDENCIA', 'OPINIÓN Y ANÁLISIS R&D']],
                          body: invesData,
                          theme: 'grid',
                          headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
                          bodyStyles: { textColor: [30, 41, 59], fontSize: 8, cellPadding: 3 },
                          alternateRowStyles: { fillColor: [252, 253, 254] },
                          styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
                          margin: { left: 14, right: 14 }
                        });
                      }

                      doc.save(`Bitacora_Jefatura_${jefeName.replace(/\s+/g, '_')}_${format(new Date(), 'yyyy-MM-dd')}.pdf`);
                      const pdfBase64 = doc.output('datauristring');
                      const serializedEvidencesJefe = verifiedAttachedFilesJefe.map(f => ({
                        name: f.name || f.file?.name || 'evidencia.pdf',
                        type: f.type || f.file?.type || 'application/pdf',
                        size: f.size || f.file?.size || 0,
                        note: f.note || '',
                        url: f.url || '',
                        uploaded_at: f.uploaded_at || new Date().toISOString()
                      }));

                      const payload = {
                        fecha_reporte: format(new Date(), 'yyyy-MM-dd'),
                        hora_entrada: 'N/A (Jefatura)',
                        hora_salida: format(new Date(), 'HH:mm'),
                        actuaciones: actuacionesJefe,
                        ingresos: ingresosJefe,
                        programaciones: programacionesJefe,
                        attachedFiles: serializedEvidencesJefe,
                        evidences: serializedEvidencesJefe,
                        reporte_hoy: 'Bitácora Oficial de Gestión - Régimen de Jefatura / Administración',
                        bitacora_pdf_base64: '',
                        pdf_base64: '',
                        ubicacion_entrada: 'Régimen de Jefatura (Sin GPS)',
                        ubicacion_salida: 'Régimen de Jefatura (Sin GPS)',
                        cierre_retrasado: false,
                        estado_revision: 'Jefatura'
                      };

                      const responseData = await submitToServer('/rd-intranet/v1/submit', payload);
                      const postId = responseData?.post_id;
                      if (postId && pdfBase64) {
                        console.log(`Cargando archivo PDF de Jefatura por bloques al servidor (post_id: ${postId})...`);
                        const pdfFileName = `Bitacora_Jefatura_${(jefeName || 'Admin').trim().replace(/\s+/g, '_')}_${format(new Date(), 'yyyy-MM-dd')}`;
                        await uploadPdfInChunks(postId, pdfBase64, pdfFileName);
                      }

                      // Limpiar todo el borrador de jefatura para iniciar un nuevo día limpio
                      setJefeReportSubmitted(true);
                      clearBossDraftStorage();
                      setActuacionesJefe([]);
                      setIngresosJefe([]);
                      setProgramacionesJefe([]);
                      setAttachedFilesJefe([]);
                      const todayStr = format(new Date(), 'yyyy-MM-dd');
                      localStorage.setItem('rd_jefe_submitted_' + todayStr, 'true');
                      localStorage.removeItem('rd_jefe_reopened_' + todayStr);
                      setSystemAlert({
                        isOpen: true,
                        type: 'success',
                        title: '¡Bitácora de Jefatura Guardada!',
                        message: 'Tu bitácora y registros oficiales de jefatura se han generado en PDF y archivado en el sistema con éxito.',
                        onConfirm: () => {
                          setSystemAlert(prev => ({ ...prev, isOpen: false }));
                          window.location.reload();
                        }
                      });
                    } catch (error) {
                      console.error('Error al generar bitácora de jefatura:', error);
                      setSystemAlert({
                        isOpen: true,
                        type: 'error',
                        title: 'Error de Envío',
                        message: 'No se pudo guardar la bitácora de jefatura en el servidor.'
                      });
                    } finally {
                      setSubmittingJefe(false);
                    }
                  }}
                  disabled={submittingJefe || jefeReportSubmitted}
                  className="px-8 py-4 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-2xl shadow-lg transition-all flex items-center justify-center gap-3 text-lg disabled:opacity-50 cursor-pointer"
                >
                  {submittingJefe ? (
                    <span>Generando y Guardando...</span>
                  ) : jefeReportSubmitted ? (
                    <>
                      <CheckCircle2 className="w-6 h-6 text-emerald-400" /> Bitácora del Día Generada
                    </>
                  ) : (
                    <>
                      <Download className="w-6 h-6" /> Descargar PDF y Guardar Registro
                    </>
                  )}
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* VISTA: EXPEDIENTES Y PLANIFICACIÓN SEMANAL */}
      {activeView === 'expedientes' && (
        <ModuloExpedientes isAdmin={true} />
      )}

      {/* VISTA: GASTOS Y REEMBOLSOS (DESEMBOLSOS DE TRÁMITES) */}
      {activeView === 'gastos' && (
        <ModuloGastos isJefatura={true} />
      )}

      {/* VISTA: NÓMINA & RECIBOS DE PAGO */}
      {activeView === 'nomina' && (
        <div className="space-y-6">
          {isSistemas && (
            <div className="bg-blue-100/85 border border-blue-200 p-1.5 rounded-2xl flex flex-wrap gap-2 max-w-md shadow-sm">
              <button
                type="button"
                onClick={() => setNominaSubView('recibos')}
                className={`flex-1 min-w-[150px] px-4 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  nominaSubView === 'recibos'
                    ? 'bg-gradient-to-r from-emerald-500 to-teal-600 text-white font-black shadow-md shadow-emerald-500/20'
                    : 'text-slate-600 hover:text-blue-700 hover:bg-white/80'
                }`}
              >
                <Wallet className={`w-4 h-4 ${nominaSubView === 'recibos' ? 'text-white' : 'text-emerald-600'}`} />
                <span>Mis Recibos de Pago</span>
              </button>
              <button
                type="button"
                onClick={() => setNominaSubView('liquidacion')}
                className={`flex-1 min-w-[150px] px-4 py-2.5 rounded-xl font-bold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer ${
                  nominaSubView === 'liquidacion'
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white font-black shadow-md shadow-blue-500/20'
                    : 'text-slate-600 hover:text-blue-700 hover:bg-white/80'
                }`}
              >
                <ShieldCheck className={`w-4 h-4 ${nominaSubView === 'liquidacion' ? 'text-white' : 'text-blue-600'}`} />
                <span>Liquidación General</span>
              </button>
            </div>
          )}

          {isSistemas ? (
            nominaSubView === 'recibos' ? (
              <ModuloNominaEmpleado />
            ) : (
              <ModuloNominaJefatura />
            )
          ) : (
            <ModuloNominaJefatura />
          )}
        </div>
      )}

      {/* VISTA: ARCHIVO & BIBLIOTECA GENERAL DE EXPEDIENTES Y EVIDENCIAS */}
      {activeView === 'biblioteca' && (
        <div className="animate-in fade-in duration-200">
          <ModuloBibliotecaArchivos />
        </div>
      )}

      {/* VISTA: RECIBOS DE HONORARIOS Y COBROS A CLIENTES */}
      {activeView === 'recibos_honorarios' && (
        <div className="animate-in fade-in duration-200">
          <ModuloRecibosHonorarios 
            currentUser={currentLoggedUserName || 'Luis Delgado'} 
            isJefatura={true}
            globalExpedientes={globalExpedientes}
          />
        </div>
      )}

      {/* VISTA: REQUISICIONES DE PAGO FORMALES (SOLO JEFATURA Y SISTEMAS) */}
      {activeView === 'requisiciones_pago' && (
        <div className="animate-in fade-in duration-200">
          <ModuloRequisicionesPago
            currentUser={currentLoggedUserName || 'Víctor Román'}
            globalExpedientes={globalExpedientes}
          />
        </div>
      )}

      {/* VISTA: BOLSA DE EMPLEO / TALENTO HUMANO (SOLO JEFATURA Y SISTEMAS) */}
      {activeView === 'bolsa_empleo' && (
        <div className="animate-in fade-in duration-200">
          <ModuloBolsaEmpleo />
        </div>
      )}

      {/* VISTA: ASIGNACIÓN Y DELEGACIÓN DE TAREAS A EMPLEADOS */}
      {activeView === 'tareas_asignadas' && (
        <div className="animate-in fade-in duration-200">
          <ModuloAsignacionTareas currentBossName={currentLoggedUserName} />
        </div>
      )}

      {/* VISTA: COMUNICADOS Y CIRCULARES POR CORREO */}
      {activeView === 'comunicados' && (
        <div className="animate-in fade-in duration-200">
          <ModuloComunicadosCorreo currentBossName={currentLoggedUserName} />
        </div>
      )}



      {/* VISTA: CONTROL DE ACCESO, USUARIOS Y ROLES (EXCLUSIVO SISTEMAS TI - ÓSCAR) */}
      {activeView === 'usuarios' && isSistemas && (
        <ModuloControlUsuarios />
      )}
      </>
      ) : (
        /* Vista Completa de Revisión e Inspección de Bitácora (Sin Pop-up) */
        <div className="space-y-4 animate-in fade-in duration-200">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => setSelectedReport(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2 bg-white hover:bg-blue-50 text-[#1e3a8a] border border-blue-200 rounded-xl text-xs font-extrabold shadow-xs transition-all cursor-pointer"
            >
              <ChevronLeft className="w-4 h-4" />
              <span>Volver al listado</span>
            </button>
            <span className="text-[11px] font-bold text-slate-500 hidden sm:inline">
              Inspección y edición en pantalla completa
            </span>
          </div>

          <div className="bg-white border border-blue-200 rounded-2xl sm:rounded-3xl shadow-md shadow-blue-950/8 w-full overflow-hidden flex flex-col">

            {/* Header de Inspección */}
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] p-5 sm:p-7 flex justify-between items-start gap-3 text-white relative overflow-hidden border-b border-blue-800/60">
              <div className="absolute top-0 right-0 w-64 h-64 bg-sky-400/15 rounded-full blur-3xl -translate-y-1/2 translate-x-1/2 pointer-events-none"></div>
              <div className="relative z-10">
                <div className="flex items-center gap-3 sm:gap-4 mb-2">
                  <div className="w-9 h-9 sm:w-12 sm:h-12 rounded-2xl bg-white text-[#1e3a8a] flex items-center justify-center text-sm sm:text-xl font-extrabold uppercase tracking-widest shrink-0 shadow-md shadow-blue-950/25">
                    {String(selectedReport?.user || 'Usuario').substring(0, 2)}
                  </div>
                  <div>
                    <h3 className="text-base sm:text-2xl font-extrabold flex items-center gap-2 flex-wrap text-white">
                      <span className="capitalize">Bitácora de {selectedReport.user || 'Empleado'}</span>
                      {isReportApproved ? (
                        <span className="bg-emerald-500/20 text-emerald-100 text-[10px] sm:text-xs px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-lg border border-emerald-300/40 uppercase tracking-widest font-bold flex items-center gap-1 shadow-2xs">
                          <CheckCircle2 className="w-3 h-3 sm:w-3.5 sm:h-3.5 text-emerald-300" /> Aprobada
                        </span>
                      ) : (
                        <span className="bg-white/15 text-blue-50 text-[10px] sm:text-xs px-2 sm:px-2.5 py-0.5 sm:py-1 rounded-lg border border-white/25 uppercase tracking-widest font-bold shadow-2xs">
                          Revisión
                        </span>
                      )}
                    </h3>
                    <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                      <span className="px-2.5 py-0.5 bg-white/15 text-white border border-white/25 rounded-xl text-xs font-bold flex items-center gap-1 shadow-2xs">
                        <CalendarIcon className="w-3.5 h-3.5 text-sky-300" />
                        {selectedReport.date || selectedReport.fecha_bitacora || selectedReport.fecha || format(new Date(), 'yyyy-MM-dd')}
                      </span>
                      <button
                        type="button"
                        onClick={() => {
                          const msg = {
                            author: selectedReport.user,
                            post_id: selectedReport.id,
                            fecha_bitacora: selectedReport.date || selectedReport.fecha_bitacora || selectedReport.fecha,
                            mensaje: selectedReport.comentario_admin || 'Conversación oficial sobre esta bitácora'
                          };
                          handleOpenChatForReply(msg);
                        }}
                        className="px-2.5 py-0.5 bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold rounded-xl border border-emerald-400/50 transition-all flex items-center gap-1 shadow-xs cursor-pointer"
                        title="Abrir chat tipo WhatsApp vinculado a esta bitácora"
                      >
                        <MessageSquare className="w-3.5 h-3.5 text-emerald-100" />
                        <span>Chat Bitácora</span>
                      </button>
                      {selectedReport.pdf_url && !String(selectedReport.pdf_url).includes('supabase.co/storage') && (
                        <a
                          href={selectedReport.pdf_url}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="px-2.5 py-0.5 bg-white/15 hover:bg-white/25 text-white text-xs font-bold rounded-xl border border-white/25 transition-all flex items-center gap-1 shadow-xs cursor-pointer"
                          title="Abrir PDF original de esta jornada"
                        >
                          <Download className="w-3.5 h-3.5" />
                          <span>PDF Original</span>
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedReport(null)}
                className="relative z-10 px-3 py-1.5 bg-white/15 hover:bg-white/25 rounded-xl text-white border border-white/25 transition-colors cursor-pointer inline-flex items-center gap-1 text-xs font-bold shrink-0"
                title="Volver al listado"
              >
                <X className="w-4 h-4" />
                <span className="hidden sm:inline">Cerrar</span>
              </button>
            </div>

            {/* Cuerpo completo de Bitácora */}
            <div className="p-4 sm:p-6 lg:p-8 space-y-5 sm:space-y-6 bg-slate-50/50">

              {/* Info General (Cards) */}
              <div className="grid grid-cols-2 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-4">
                <div className="bg-white p-3 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col justify-center">
                  <p className="text-[10px] sm:text-xs font-bold text-slate-500 uppercase tracking-wider mb-1 flex items-center gap-1"><Clock className="w-3.5 h-3.5 text-emerald-500" /> Entrada</p>
                  <p className="text-base sm:text-xl font-bold text-slate-800">{formatTime12h(selectedReport.clockIn)}</p>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-center">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5"><MapPin className="w-4 h-4 text-emerald-500" /> GPS Entrada</p>
                    {selectedReport.ubicacionEntrada?.includes('GPS Verificado') ? (
                      <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-800 text-[9px] font-black rounded-full uppercase tracking-wider">
                        GPS Verificado
                      </span>
                    ) : selectedReport.ubicacionEntrada?.includes('Red IP') ? (
                      <span className="px-1.5 py-0.2 bg-indigo-100 text-indigo-800 text-[9px] font-black rounded-full uppercase tracking-wider">
                        Red IP
                      </span>
                    ) : null}
                  </div>
                  {selectedReport.ubicacionEntrada && selectedReport.ubicacionEntrada !== 'N/A' ? (
                    <div className="flex flex-col items-start gap-1">
                      {selectedReport.ubicacionEntrada.includes('|||') && (
                        <span className="text-xs font-bold text-slate-700 leading-tight">{selectedReport.ubicacionEntrada.split('|||')[1]}</span>
                      )}
                      <a href={`https://www.google.com/maps/search/?api=1&query=${selectedReport.ubicacionEntrada.split('|||')[0]}`} target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 py-1 px-2.5 rounded-lg w-max transition-colors flex items-center gap-1 mt-0.5">
                        Ver en Google Maps
                      </a>
                    </div>
                  ) : <p className="text-sm font-bold text-slate-400">No registrada</p>}
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-center">
                  <p className="text-xs font-bold text-slate-500 uppercase tracking-wider mb-1 flex items-center gap-1.5"><Clock className="w-4 h-4 text-rose-500" /> Salida</p>
                  <p className="text-xl font-bold text-slate-800">{selectedReport.clockOut ? formatTime12h(selectedReport.clockOut) : 'Activa'}</p>
                </div>

                <div className="bg-white p-4 rounded-2xl border border-slate-200 shadow-sm flex flex-col justify-center">
                  <div className="flex items-center justify-between mb-1">
                    <p className="text-xs font-bold text-slate-500 uppercase tracking-wider flex items-center gap-1.5"><MapPin className="w-4 h-4 text-rose-500" /> GPS Salida</p>
                    {selectedReport.ubicacionSalida?.includes('GPS Verificado') ? (
                      <span className="px-1.5 py-0.2 bg-emerald-100 text-emerald-800 text-[9px] font-black rounded-full uppercase tracking-wider">
                        GPS Verificado
                      </span>
                    ) : selectedReport.ubicacionSalida?.includes('Red IP') ? (
                      <span className="px-1.5 py-0.2 bg-indigo-100 text-indigo-800 text-[9px] font-black rounded-full uppercase tracking-wider">
                        Red IP
                      </span>
                    ) : null}
                  </div>
                  {selectedReport.ubicacionSalida && selectedReport.ubicacionSalida !== 'N/A' ? (
                    <div className="flex flex-col items-start gap-1">
                      {selectedReport.ubicacionSalida.includes('|||') && (
                        <span className="text-xs font-bold text-slate-700 leading-tight">{selectedReport.ubicacionSalida.split('|||')[1]}</span>
                      )}
                      <a href={`https://www.google.com/maps/search/?api=1&query=${selectedReport.ubicacionSalida.split('|||')[0]}`} target="_blank" rel="noreferrer" className="text-xs font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 py-1 px-2.5 rounded-lg w-max transition-colors flex items-center gap-1 mt-0.5">
                        Ver en Google Maps
                      </a>
                    </div>
                  ) : <p className="text-sm font-bold text-slate-400">No registrada</p>}
                </div>
              </div>

              {/* RESUMEN TEXTUAL ORIGINAL (si existe texto de jornada o registro histórico WordPress) */}
              {(() => {
                const rawResumen = String(selectedReport.content || selectedReport.resumen || '').trim();
                if (!rawResumen || rawResumen.startsWith('Bitácora Oficial de Gestión')) return null;
                return (
                  <div className="bg-white p-5 sm:p-6 rounded-2xl border border-blue-200/80 shadow-xs">
                    <h4 className="font-bold text-slate-800 flex items-center gap-2 text-sm sm:text-base mb-2">
                      <FileText className="w-4 h-4 text-blue-600" />
                      <span>Resumen Completo de la Jornada</span>
                    </h4>
                    <pre className="whitespace-pre-wrap font-sans text-xs sm:text-sm text-slate-700 bg-slate-50 border border-slate-200/80 rounded-xl p-3.5 leading-relaxed max-h-60 overflow-y-auto">
                      {rawResumen}
                    </pre>
                  </div>
                );
              })()}

              {/* LIBRO DE ACTUACIONES (REALIZADO) */}
              <div className="bg-white p-4 sm:p-6 rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                  <h4 className="font-bold text-slate-800 flex items-center gap-2 text-base sm:text-lg">
                    <CheckCircle className="w-5 h-5 text-emerald-500" /> Libro de Actuaciones (Hoy)
                  </h4>
                  <button onClick={handleAddActuacion} className="text-xs bg-emerald-500 hover:bg-emerald-600 text-white px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1 cursor-pointer">+ Añadir Actuación</button>
                </div>

                {/* Vista Móvil en Tarjetas Editables */}
                <div className="md:hidden space-y-3">
                  {adminActuaciones.length === 0 ? (
                    <div className="p-5 text-center text-slate-500 italic text-xs font-medium bg-slate-50 rounded-xl border border-slate-200">
                      El empleado no dejó actuaciones. Añade tú las tareas si es necesario.
                    </div>
                  ) : adminActuaciones.map((act: any, i: number) => (
                    <div key={i} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black uppercase text-emerald-700">Actuación #{i + 1}</span>
                        <button type="button" onClick={() => handleRemoveActuacion(i)} className="p-1.5 text-rose-500 bg-white border border-rose-200 rounded-lg cursor-pointer" title="Quitar">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input type="time" value={act.hora || ''} onChange={(e) => updateActuacionField(i, 'hora', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white" />
                        <input type="text" value={act.numeroAsunto || ''} onChange={(e) => updateActuacionField(i, 'numeroAsunto', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white" placeholder="Nº Asunto / Exp." />
                      </div>
                      <textarea value={act.partes || ''} onChange={(e) => updateActuacionField(i, 'partes', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={2} placeholder="Partes involucradas" />
                      <textarea value={act.actuacion || ''} onChange={(e) => updateActuacionField(i, 'actuacion', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={3} placeholder="Actuación / Gestión" />
                      <textarea value={act.observaciones || ''} onChange={(e) => updateActuacionField(i, 'observaciones', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={2} placeholder="Observaciones" />
                    </div>
                  ))}
                </div>

                {/* Vista Escritorio Sin Scroll Horizontal */}
                <div className="hidden md:block">
                  <table className="w-full table-fixed text-sm text-left">
                    <thead className="bg-[#dbeafe] text-[#1e3a8a] font-extrabold uppercase text-[11px] border-b border-blue-200">
                      <tr>
                        <th className="p-2 w-[14%]">Hora</th>
                        <th className="p-2 w-[16%]">Nº Asunto / Exp.</th>
                        <th className="p-2 w-[18%]">Partes</th>
                        <th className="p-2 w-[25%]">Actuación / Gestión</th>
                        <th className="p-2 w-[21%]">Observaciones</th>
                        <th className="p-2 w-[6%] text-center">Acc.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {adminActuaciones.length === 0 ? (
                        <tr><td colSpan={6} className="p-6 text-center text-slate-500 italic font-medium">El empleado no dejó actuaciones. Añade tú las tareas si es necesario.</td></tr>
                      ) : adminActuaciones.map((act: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-50/50 transition-colors">
                          <td className="p-1.5 align-top">
                            <input type="time" value={act.hora || ''} onChange={(e) => updateActuacionField(i, 'hora', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 bg-white" />
                          </td>
                          <td className="p-1.5 align-top">
                            <input type="text" value={act.numeroAsunto || ''} onChange={(e) => updateActuacionField(i, 'numeroAsunto', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 bg-white" placeholder="Nº Asunto" />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={act.partes || ''} onChange={(e) => updateActuacionField(i, 'partes', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 bg-white resize-none" rows={3} placeholder="Partes" />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={act.actuacion || ''} onChange={(e) => updateActuacionField(i, 'actuacion', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 bg-white resize-none" rows={3} placeholder="Actuación" />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={act.observaciones || ''} onChange={(e) => updateActuacionField(i, 'observaciones', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-emerald-400 focus:ring-2 focus:ring-emerald-500/20 bg-white resize-none" rows={3} placeholder="Observaciones" />
                          </td>
                          <td className="p-1.5 align-top text-center">
                            <button onClick={() => handleRemoveActuacion(i)} className="text-slate-400 hover:text-rose-500 p-1.5 bg-white hover:bg-rose-50 rounded transition-colors cursor-pointer" title="Eliminar"><Trash2 className="w-4 h-4 mx-auto" /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* ARCHIVOS Y EVIDENCIAS ADJUNTAS */}
              <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-sm overflow-hidden">
                <div className="flex items-center justify-between mb-4">
                  <h4 className="font-bold text-slate-800 flex items-center gap-2 text-lg">
                    <Paperclip className="w-5 h-5 text-blue-600" /> Archivos Adjuntos a las Actuaciones
                  </h4>
                  <button
                    onClick={() => {
                      if (selectedReport?.user_name) {
                        sessionStorage.setItem('rd_biblioteca_filter_author', selectedReport.user_name);
                      }
                      setSelectedReport(null);
                      setActiveView('biblioteca');
                    }}
                    className="text-xs text-indigo-600 hover:text-indigo-800 font-bold flex items-center gap-1 hover:underline cursor-pointer"
                  >
                    <FolderSearch className="w-3.5 h-3.5" />
                    <span>Ver en Archivo Central</span>
                  </button>
                </div>
                {(() => {
                  let evList: any[] = [];
                  if (Array.isArray(selectedReport.evidences) && selectedReport.evidences.length > 0) {
                    evList = selectedReport.evidences;
                  } else if (Array.isArray(selectedReport.attachedFiles) && selectedReport.attachedFiles.length > 0) {
                    evList = selectedReport.attachedFiles;
                  } else if (typeof selectedReport.evidences === 'string' && selectedReport.evidences.length > 2) {
                    try { evList = JSON.parse(selectedReport.evidences); } catch (e) {}
                  }

                  return evList.length > 0 ? (
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                      {evList.map((ev: any, idx: number) => {
                        const fileUrl = ev.url || ev.dataUrl || '#';
                        const fileName = ev.name || `documento_adjunto_${idx + 1}.pdf`;
                        return (
                          <div key={idx} className="flex items-center justify-between p-3.5 bg-slate-50 hover:bg-slate-100/90 rounded-2xl border border-slate-200 transition-colors">
                            <div className="flex items-center gap-3 overflow-hidden pr-2">
                              <div className="bg-rose-100 text-rose-600 p-2.5 rounded-xl shrink-0 shadow-2xs">
                                <FileText className="w-5 h-5" />
                              </div>
                              <div className="overflow-hidden">
                                <p className="font-bold text-xs text-slate-900 truncate" title={fileName}>{fileName}</p>
                                {ev.note && <p className="text-[11px] text-slate-500 truncate mt-0.5">Nota: "{ev.note}"</p>}
                                {ev.size && <p className="text-[10px] text-slate-400 font-mono mt-0.5">{(ev.size / 1024).toFixed(1)} KB</p>}
                              </div>
                            </div>
                            <div className="flex items-center gap-1 shrink-0">
                              {String(fileUrl).includes('supabase.co/storage') ? (
                                <button
                                  type="button"
                                  onClick={() => setSystemAlert({
                                    isOpen: true,
                                    type: 'warning',
                                    title: 'Archivo de Servidor Anterior Fuera de Línea',
                                    message: `Este adjunto histórico (${fileName}) apunta al almacenamiento anterior de Supabase (uimuiqebgdettgmaebhi.supabase.co), cuyo dominio ya no se encuentra activo ni fue migrado a la base actual.\n\nSolo puede recuperarse si el empleado conserva el archivo original en su teléfono o computadora.`
                                  })}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-amber-100 hover:bg-amber-200 text-amber-800 font-bold text-xs rounded-xl transition-colors cursor-pointer"
                                  title="Enlace histórico fuera de línea"
                                >
                                  Servidor anterior
                                  <AlertCircle className="w-3.5 h-3.5" />
                                </button>
                              ) : (
                                <a
                                  href={fileUrl}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  download={fileName}
                                  className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-xs rounded-xl transition-colors shadow-2xs"
                                >
                                  Ver / Descargar
                                  <Download className="w-3.5 h-3.5" />
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="p-4 bg-slate-50 rounded-xl border border-slate-200 text-center text-slate-500 text-sm font-medium italic">
                      Sin archivos adjuntos registrados por el empleado en esta jornada.
                    </div>
                  );
                })()}
              </div>

              {/* LIBRO DE INGRESOS (REALIZADO) */}
              <div className="bg-white p-4 sm:p-6 rounded-2xl border-2 border-blue-200 shadow-sm overflow-hidden relative">
                <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                  <h4 className="font-bold text-slate-800 flex items-center gap-2 text-base sm:text-lg">
                    <FileText className="w-5 h-5 text-blue-500" /> Libro de Ingresos (Nuevos Casos)
                  </h4>
                  <button onClick={handleAddIngreso} className="text-xs bg-blue-500 hover:bg-blue-600 text-white px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1 cursor-pointer">+ Añadir Ingreso</button>
                </div>

                {/* Vista Móvil en Tarjetas Editables */}
                <div className="md:hidden space-y-3">
                  {adminIngresos.length === 0 ? (
                    <div className="p-5 text-center text-slate-500 italic text-xs font-medium bg-slate-50 rounded-xl border border-slate-200">
                      El empleado no dejó ingresos. Añade tú los ingresos si es necesario.
                    </div>
                  ) : adminIngresos.map((ing: any, i: number) => (
                    <div key={i} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black uppercase text-blue-700">Ingreso #{i + 1}</span>
                        <button type="button" onClick={() => handleRemoveIngreso(i)} className="p-1.5 text-rose-500 bg-white border border-rose-200 rounded-lg cursor-pointer" title="Quitar">
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <select value={ing.tipo || 'Judicial'} onChange={(e) => updateIngresoField(i, 'tipo', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white">
                          <option value="Judicial">Judicial</option>
                          <option value="Administrativo">Administrativo</option>
                          <option value="Notaría/Registro">Notaría/Registro</option>
                          <option value="Archivo Muerto">Archivo Muerto</option>
                          <option value="LetsSmart">LetsSmart</option>
                        </select>
                        <input type="text" value={ing.numeroExpediente || ''} onChange={(e) => updateIngresoField(i, 'numeroExpediente', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white" placeholder="Nº Exp." />
                      </div>
                      <textarea value={ing.organismoTribunal || ''} onChange={(e) => updateIngresoField(i, 'organismoTribunal', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={2} placeholder="Tribunal / Organismo" />
                      <textarea value={ing.partes || ''} onChange={(e) => updateIngresoField(i, 'partes', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={2} placeholder="Partes" />
                      <textarea value={ing.resumen || ''} onChange={(e) => updateIngresoField(i, 'resumen', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={3} placeholder="Resumen" />
                      <textarea value={ing.observaciones || ''} onChange={(e) => updateIngresoField(i, 'observaciones', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={2} placeholder="Observaciones" />
                    </div>
                  ))}
                </div>

                {/* Vista Escritorio Sin Scroll Horizontal */}
                <div className="hidden md:block">
                  <table className="w-full table-fixed text-sm text-left">
                    <thead className="bg-[#dbeafe] text-[#1e3a8a] font-extrabold uppercase text-[11px] border-b border-blue-200">
                      <tr>
                        <th className="p-2 w-[17%]">Tipo / Exp.</th>
                        <th className="p-2 w-[18%]">Tribunal / Org.</th>
                        <th className="p-2 w-[17%]">Partes</th>
                        <th className="p-2 w-[22%]">Resumen</th>
                        <th className="p-2 w-[20%]">Observaciones</th>
                        <th className="p-2 w-[6%] text-center">Acc.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {adminIngresos.length === 0 ? (
                        <tr><td colSpan={6} className="p-6 text-center text-slate-500 italic font-medium">El empleado no dejó ingresos. Añade tú los ingresos si es necesario.</td></tr>
                      ) : adminIngresos.map((ing: any, i: number) => (
                        <tr key={i} className="hover:bg-slate-50/50 transition-colors">
                          <td className="p-1.5 align-top">
                            <select value={ing.tipo || 'Judicial'} onChange={(e) => updateIngresoField(i, 'tipo', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white mb-1">
                              <option value="Judicial">Judicial</option>
                              <option value="Administrativo">Administrativo</option>
                              <option value="Notaría/Registro">Notaría/Registro</option>
                              <option value="Archivo Muerto">Archivo Muerto</option>
                              <option value="LetsSmart">LetsSmart</option>
                            </select>
                            <input type="text" value={ing.numeroExpediente || ''} onChange={(e) => updateIngresoField(i, 'numeroExpediente', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white" placeholder="Nº Exp." />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={ing.organismoTribunal || ''} onChange={(e) => updateIngresoField(i, 'organismoTribunal', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white resize-none" rows={3} placeholder="Tribunal" />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={ing.partes || ''} onChange={(e) => updateIngresoField(i, 'partes', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white resize-none" rows={3} placeholder="Partes" />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={ing.resumen || ''} onChange={(e) => updateIngresoField(i, 'resumen', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white resize-none" rows={3} placeholder="Resumen" />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={ing.observaciones || ''} onChange={(e) => updateIngresoField(i, 'observaciones', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white resize-none" rows={3} placeholder="Observaciones" />
                          </td>
                          <td className="p-1.5 align-top text-center">
                            <button onClick={() => handleRemoveIngreso(i)} className="text-slate-400 hover:text-rose-500 p-1.5 bg-white hover:bg-rose-50 rounded transition-colors cursor-pointer" title="Eliminar"><Trash2 className="w-4 h-4 mx-auto" /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* LIBRO DE PROGRAMACIÓN (EDITABLE) */}
              <div className="bg-white p-4 sm:p-6 rounded-2xl border-2 border-blue-200 shadow-sm overflow-hidden relative">
                <div className="flex flex-wrap justify-between items-center gap-2 mb-4">
                  <h4 className="font-bold text-slate-800 flex items-center gap-2 text-base sm:text-lg">
                    <CalendarIcon className="w-5 h-5 text-blue-600" /> Libro de Programación (Futuro)
                  </h4>
                  <button onClick={handleAddProgramacion} className="text-xs bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white px-3 py-1.5 rounded-lg font-bold transition-colors flex items-center gap-1 shadow-xs cursor-pointer">+ Añadir Tarea</button>
                </div>

                {/* Vista Móvil en Tarjetas Editables */}
                <div className="md:hidden space-y-3">
                  {adminProgramaciones.length === 0 ? (
                    <div className="p-5 text-center text-slate-500 italic text-xs font-medium bg-slate-50 rounded-xl border border-slate-200">
                      El empleado no dejó programación. Añade tú las tareas si es necesario.
                    </div>
                  ) : adminProgramaciones.map((prog: any, i: number) => (
                    <div key={i} className="p-3.5 rounded-2xl border border-slate-200 bg-slate-50/70 space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-black uppercase text-blue-700">Programación #{i + 1}</span>
                        <button type="button" onClick={() => handleRemoveProgramacion(i)} className="p-1.5 text-rose-500 bg-white border border-rose-200 rounded-lg cursor-pointer" title="Eliminar Tarea">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <input type="date" value={prog.fecha || ''} onChange={(e) => updateProgramacionField(i, 'fecha', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white" />
                        <input type="time" value={prog.hora || ''} onChange={(e) => updateProgramacionField(i, 'hora', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white" />
                      </div>
                      <textarea value={prog.organismoTribunal || ''} onChange={(e) => updateProgramacionField(i, 'organismoTribunal', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={2} placeholder="Órgano / Tribunal" />
                      <textarea value={prog.tipoActuacion || ''} onChange={(e) => updateProgramacionField(i, 'tipoActuacion', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded-lg bg-white resize-none" rows={2} placeholder="Descripción de la tarea" />
                      <textarea value={prog.observaciones || ''} onChange={(e) => updateProgramacionField(i, 'observaciones', e.target.value)} placeholder="Instrucciones del Jefe..." className="w-full p-2 text-xs border border-blue-200 bg-blue-50/50 rounded-lg resize-none" rows={2} />
                    </div>
                  ))}
                </div>

                {/* Vista Escritorio Sin Scroll Horizontal */}
                <div className="hidden md:block">
                  <table className="w-full table-fixed text-sm text-left">
                    <thead className="bg-[#dbeafe] text-[#1e3a8a] font-extrabold uppercase text-[11px] border-b border-blue-200">
                      <tr>
                        <th className="p-2 w-[18%]">Fecha / Hora</th>
                        <th className="p-2 w-[22%]">Tribunal / Lugar</th>
                        <th className="p-2 w-[27%]">Actuación a realizar</th>
                        <th className="p-2 w-[27%]">Instrucciones del Jefe</th>
                        <th className="p-2 w-[6%] text-center">Acc.</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {adminProgramaciones.length === 0 ? (
                        <tr><td colSpan={5} className="p-6 text-center text-slate-500 italic font-medium">El empleado no dejó programación. Añade tú las tareas si es necesario.</td></tr>
                      ) : adminProgramaciones.map((prog: any, i: number) => (
                        <tr key={i} className="hover:bg-blue-50/30 transition-colors">
                          <td className="p-1.5 space-y-1 align-top">
                            <input type="date" value={prog.fecha || ''} onChange={(e) => updateProgramacionField(i, 'fecha', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white" />
                            <input type="time" value={prog.hora || ''} onChange={(e) => updateProgramacionField(i, 'hora', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white" />
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={prog.organismoTribunal || ''} onChange={(e) => updateProgramacionField(i, 'organismoTribunal', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white resize-none" rows={3} placeholder="Órgano / Tribunal" />
                          </td>
                          <td className="p-1.5 align-top space-y-1.5">
                            {prog.numeroAsunto && (
                              <span className="inline-flex items-center px-2 py-0.5 rounded bg-blue-50 border border-blue-200 text-[10px] font-bold text-blue-800 max-w-full truncate">
                                {prog.numeroAsunto}
                              </span>
                            )}
                            <textarea value={prog.tipoActuacion || ''} onChange={(e) => updateProgramacionField(i, 'tipoActuacion', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-white resize-none" rows={2} placeholder="Descripción de la tarea" />
                            {(prog.resumen || '').trim() !== '' && (
                              <textarea value={prog.resumen || ''} onChange={(e) => updateProgramacionField(i, 'resumen', e.target.value)} className="w-full p-2 text-xs border border-slate-200 rounded outline-none focus:border-blue-400 focus:ring-2 focus:ring-blue-500/20 bg-slate-50/70 resize-none text-slate-600" rows={2} placeholder="Síntesis / detalle" />
                            )}
                          </td>
                          <td className="p-1.5 align-top">
                            <textarea value={prog.observaciones || ''} onChange={(e) => updateProgramacionField(i, 'observaciones', e.target.value)} placeholder="Ej: Asegúrate de llevar el sello..." className="w-full p-2 text-xs border border-blue-200 bg-blue-50/50 rounded outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/30 resize-none placeholder:text-blue-700/50 text-slate-800 font-medium" rows={3} />
                          </td>
                          <td className="p-1.5 text-center align-top pt-3">
                            <button onClick={() => handleRemoveProgramacion(i)} className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg transition-colors border border-transparent hover:border-rose-200 cursor-pointer" title="Eliminar Tarea"><X className="w-4 h-4 mx-auto" /></button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Investigaciones del Empleado */}
              {allInvestigaciones.filter(inv => inv.user === selectedReport.user && inv.date && inv.date.startsWith(selectedReport.date)).length > 0 && (
                <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-sm">
                  <h4 className="font-bold text-slate-800 flex items-center gap-2 text-lg mb-4">
                    <BookOpen className="w-5 h-5 text-blue-600" /> Investigaciones Aportadas (KANT)
                  </h4>
                  <div className="grid grid-cols-1 gap-4">
                    {allInvestigaciones.filter(inv => inv.user === selectedReport.user && inv.date && inv.date.startsWith(selectedReport.date)).map((inv: any, idx: number) => (
                      <div key={idx} className="bg-blue-50/60 p-4 border border-blue-200 rounded-xl">
                        <p className="font-bold text-slate-800 mb-2">{inv.tema}</p>
                        <p className="text-sm text-slate-600 line-clamp-2">{inv.resumen}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Archivos Adjuntos y PDF de Jornada */}
              <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-sm">
                <h4 className="font-bold text-slate-800 flex items-center gap-2 text-lg mb-4">
                  <FileText className="w-5 h-5 text-blue-500" /> Documentos de la Jornada
                </h4>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">

                  {/* Botón para descargar el PDF principal generado automáticamente */}
                  {selectedReport.pdfBase64 && !String(selectedReport.pdfBase64).includes('supabase.co/storage') ? (
                    <a
                      href={selectedReport.pdfBase64.startsWith('data:') || selectedReport.pdfBase64.startsWith('http') || selectedReport.pdfBase64.startsWith('/') ? selectedReport.pdfBase64 : `data:application/pdf;base64,${selectedReport.pdfBase64}`}
                      download={`Bitacora_${selectedReport.user}_${selectedReport.date}.pdf`}
                      className="flex items-center gap-3 p-4 bg-emerald-50 border-2 border-emerald-300 rounded-xl hover:border-emerald-500 hover:bg-emerald-100 transition-all cursor-pointer group shadow-sm"
                    >
                      <div className="w-10 h-10 bg-emerald-600 text-white rounded-lg flex items-center justify-center shadow-md">
                        <FileText className="w-5 h-5" />
                      </div>
                      <div className="overflow-hidden">
                        <p className="font-bold text-slate-900 truncate">Bitacora_{selectedReport.user}.pdf</p>
                        <p className="text-xs text-emerald-800 font-extrabold flex items-center gap-1"><Download className="w-4 h-4 mr-1" /> Ver / Descargar PDF Oficial</p>
                      </div>
                    </a>
                  ) : (
                    <button
                      onClick={async () => {
                        if (selectedReport.id) {
                          try {
                            const { data } = await supabase
                              .from('bitacoras')
                              .select('pdf_base64')
                              .eq('id', selectedReport.id)
                              .maybeSingle();
                            if (data?.pdf_base64 && data.pdf_base64.length > 50) {
                              const href = data.pdf_base64.startsWith('data:') ? data.pdf_base64 : `data:application/pdf;base64,${data.pdf_base64}`;
                              const a = document.createElement('a');
                              a.href = href;
                              a.download = `Bitacora_${selectedReport.user}_${selectedReport.date}.pdf`;
                              a.click();
                              return;
                            }
                          } catch {}
                        }
                        generateFallbackReportPdf({
                          ...selectedReport,
                          programaciones: adminProgramaciones || selectedReport.programaciones,
                          comentario_admin: adminComment || selectedReport.comentario_admin
                        });
                      }}
                      className="col-span-1 sm:col-span-2 flex items-center justify-between p-4 bg-blue-50/60 border-2 border-blue-300 rounded-xl hover:border-blue-500 hover:bg-blue-100/60 transition-all cursor-pointer group shadow-sm text-left"
                    >
                      <div className="flex items-center gap-3">
                        <div className="w-10 h-10 bg-gradient-to-br from-blue-600 to-indigo-600 text-white rounded-lg flex items-center justify-center shadow-md shrink-0">
                          <FileText className="w-5 h-5" />
                        </div>
                        <div>
                          <p className="font-extrabold text-slate-900">Bitacora_{selectedReport.user}_{selectedReport.date}.pdf</p>
                          <p className="text-xs text-blue-900 font-bold flex items-center gap-1">
                            <Zap className="w-4 h-4 mr-1 text-blue-600" /> Generar y Descargar Documento Oficial PDF (Reconstruido desde datos KANT)
                          </p>
                        </div>
                      </div>
                      <span className="px-4 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 text-white rounded-xl font-black text-xs shrink-0 ml-2 shadow-sm">
                        <Download className="w-4 h-4 inline mr-1" /> GENERAR PDF
                      </span>
                    </button>
                  )}

                  {selectedReport.evidences && selectedReport.evidences.map((ev: any, index: number) => (
                    <a key={index} href={ev.url} target="_blank" rel="noopener noreferrer" className="flex items-center gap-3 p-4 bg-slate-50 border border-slate-200 rounded-xl hover:border-blue-300 hover:bg-blue-50 transition-colors cursor-pointer group">
                      <div className="w-10 h-10 bg-white rounded-lg flex items-center justify-center border border-slate-200 group-hover:border-blue-300 transition-colors shrink-0">
                        <Download className="w-5 h-5 text-slate-400 group-hover:text-blue-500 transition-colors" />
                      </div>
                      <div className="overflow-hidden">
                        <p className="font-bold text-slate-700 truncate" title={ev.name}>{ev.name}</p>
                        <p className="text-xs text-slate-500 font-medium truncate" title={ev.note || 'Documento adjunto'}>{ev.note || 'Documento adjunto'} • Clic para ver/descargar</p>
                      </div>
                    </a>
                  ))}
                </div>
              </div>

              {/* Feedback Administrativo y Aprobación */}
              <div className="bg-white p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-sm">
                {isJefaturaUser(selectedReport.user) && (
                  <div className="bg-blue-50/70 p-4 rounded-xl border border-blue-200 mb-4 flex items-center gap-3">
                    <ShieldCheck className="w-6 h-6 text-blue-600 shrink-0" />
                    <div>
                      <span className="px-2.5 py-0.5 bg-blue-100 text-blue-800 text-[10px] font-extrabold uppercase tracking-wider rounded-full">
                        Régimen Jefatura / Directivo
                      </span>
                      <p className="text-xs text-slate-700 font-medium mt-1">
                        Bitácora emitida por Jefatura. Habilitada para revisión, edición de actuaciones/ingresos/programación y aprobación por cualquier miembro de la Dirección.
                      </p>
                    </div>
                  </div>
                )}
                <h4 className="font-bold text-slate-800 flex items-center gap-2 text-lg mb-2">
                  <MessageSquare className="w-5 h-5 text-blue-500" /> Feedback Administrativo / Observaciones
                </h4>
                <p className="text-sm text-slate-500 font-medium mb-4">Añade comentarios o observaciones oficiales. Se registrarán en el reporte PDF y se notificará.</p>
                <textarea
                  value={adminComment}
                  onChange={(e) => setAdminComment(e.target.value)}
                  placeholder="Escribe tus observaciones aquí..."
                  rows={4}
                  className="w-full p-4 text-lg border-2 border-slate-200 rounded-xl focus:ring-4 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all resize-none shadow-inner"
                />

                {/* HILO DE CONVERSACIÓN / RESPUESTAS DEL EMPLEADO */}
                {(() => {
                  const selUser = (selectedReport.user || '').toLowerCase().trim();
                  const matchedReplies = [
                    ...(Array.isArray(selectedReport.respuestas_hilo) ? selectedReport.respuestas_hilo : []),
                    ...employeeMessages.filter(m => {
                      const mAuthor = (m.author || '').toLowerCase().trim();
                      const sameUser = selUser && mAuthor && (selUser === mAuthor || selUser.includes(mAuthor) || mAuthor.includes(selUser));
                      const samePost = m.post_id && selectedReport.id && String(m.post_id) === String(selectedReport.id);
                      return samePost || sameUser;
                    })
                  ].filter((rep, idx, self) => idx === self.findIndex(t => (t.id && t.id === rep.id) || (t.mensaje === rep.mensaje && t.fecha === rep.fecha)));

                  if (matchedReplies.length === 0) return null;

                  return (
                    <div className="mt-4 pt-4 border-t border-slate-200 space-y-3">
                      <div className="flex items-center justify-between">
                        <h5 className="font-bold text-slate-800 text-sm flex items-center gap-2">
                          <MessageSquare className="w-4 h-4 text-emerald-600" /> 
                          Hilo de Conversación & Respuestas de {selectedReport.user}
                        </h5>
                        <button
                          onClick={() => handleOpenChatForReply({
                            author: selectedReport.user,
                            post_id: selectedReport.id,
                            fecha_bitacora: selectedReport.date
                          })}
                          className="px-3 py-1.5 bg-[#075E54] hover:bg-[#128C7E] text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-300" /> Abrir Chat WhatsApp
                        </button>
                      </div>
                      <div className="space-y-2 max-h-60 overflow-y-auto">
                        {matchedReplies.map((rep: any, rIdx: number) => (
                          <div key={rIdx} className="p-3 bg-emerald-50/80 border border-emerald-200 rounded-xl space-y-1">
                            <div className="flex items-center justify-between gap-2">
                              <span className="text-[11px] font-black text-emerald-900 flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-emerald-600" /> {rep.author || selectedReport.user}:
                              </span>
                              <span className="text-[10px] text-emerald-700 font-bold">{rep.fecha}</span>
                            </div>
                            <p className="text-xs text-slate-800 font-medium pl-4">
                              "{rep.mensaje}"
                            </p>
                          </div>
                        ))}
                      </div>
                    </div>
                  );
                })()}
                {/* ZONA DE ADMINISTRACIÓN PROTEGIDA (OCULTA POR DEFECTO PARA EVITAR CLICKS ACCIDENTALES) */}
                <div className="pt-6 border-t border-slate-200/80">
                  <details className="group border border-slate-200 rounded-2xl bg-white p-4 transition-all">
                    <summary className="cursor-pointer text-xs font-bold text-slate-500 hover:text-slate-700 flex items-center justify-between select-none list-none">
                      <span className="flex items-center gap-2">
                        <ShieldCheck className="w-4 h-4 text-slate-400 group-open:text-rose-500" />
                        <span>Opciones avanzadas de administración (Zona Protegida)</span>
                      </span>
                      <ChevronDown className="w-4 h-4 text-slate-400 transition-transform group-open:rotate-180" />
                    </summary>
                    <div className="mt-4 pt-4 border-t border-slate-100 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4 bg-rose-50/50 p-4 rounded-xl border border-rose-100">
                      <div>
                        <p className="text-xs font-bold text-rose-800 mb-0.5">
                          {selectedReport.isDraft ? 'Descartar este avance borrador' : 'Reapertura de jornada'}
                        </p>
                        <p className="text-[11px] text-slate-500 max-w-md">
                          {selectedReport.isDraft 
                            ? 'Elimina únicamente este borrador de avance en caso de que el empleado lo haya enviado por error.' 
                            : 'Elimina esta bitácora del sistema y permite al empleado marcar entrada nuevamente para este día.'}
                        </p>
                      </div>
                      {!selectedReport.isDraft ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSystemAlert({
                              isOpen: true,
                              type: 'warning',
                              title: '¿Confirmar Reapertura?',
                              message: `¿Estás seguro de reabrir y reiniciar la jornada de ${selectedReport.user} para el día ${selectedReport.date}? Esto eliminará su bitácora de ese día y le permitirá marcar entrada nuevamente.`,
                              showCancel: true,
                              confirmText: 'Sí, Reabrir Jornada',
                              cancelText: 'Cancelar',
                              onConfirm: async () => {
                                setSystemAlert(prev => ({ ...prev, isOpen: false }));
                                try {
                                  await submitToServer('/rd-intranet/v1/reset-user-day', { 
                                    post_id: selectedReport.id, 
                                    date: selectedReport.date,
                                    user: selectedReport.user,
                                    user_id: selectedReport.user_id
                                  });
                                  setReports(prev => prev.filter(r => r.id !== selectedReport.id));
                                  setSystemAlert({
                                    isOpen: true,
                                    type: 'success',
                                    title: 'Jornada Reabierta / Eliminada',
                                    message: 'La jornada ha sido eliminada y reabierta exitosamente en la base de datos.',
                                    onConfirm: () => {
                                      setSelectedReport(null);
                                      window.location.reload();
                                    }
                                  });
                                } catch (e) {
                                  setSystemAlert({
                                    isOpen: true,
                                    type: 'error',
                                    title: 'Error de Servidor',
                                    message: 'No se pudo reabrir la jornada. Intenta de nuevo más tarde.'
                                  });
                                }
                              }
                            });
                          }}
                          className="px-4 py-2.5 rounded-xl font-bold text-rose-700 bg-white hover:bg-rose-100 border border-rose-300 transition-colors text-xs flex items-center gap-2 shadow-xs cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Reabrir Jornada / Eliminar
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => {
                            setSystemAlert({
                              isOpen: true,
                              type: 'warning',
                              title: '¿Descartar Avance?',
                              message: `¿Estás seguro de que deseas descartar el avance de ${selectedReport.user}? Se borrarán las tareas que envió como prueba, pero NO se cerrará su sesión ni se afectará su asistencia.`,
                              showCancel: true,
                              confirmText: 'Sí, Descartar',
                              cancelText: 'Cancelar',
                              onConfirm: async () => {
                                setSystemAlert(prev => ({ ...prev, isOpen: false }));
                                try {
                                  await submitToServer('/rd-intranet/v1/admin-update-draft', {
                                    target_user_id: selectedReport.user_id,
                                    target_user: selectedReport.user,
                                    user: selectedReport.user,
                                    comentario_admin: '',
                                    programaciones: []
                                  });
                                  setSystemAlert({
                                    isOpen: true,
                                    type: 'success',
                                    title: 'Avance Descartado',
                                    message: 'Las tareas de avance han sido borradas correctamente de tu panel.',
                                    showCancel: false,
                                    onConfirm: () => {
                                      setAllDrafts(allDrafts.filter(d => d.user_id !== selectedReport.user_id));
                                      setSelectedReport(null);
                                      setSystemAlert(prev => ({ ...prev, isOpen: false }));
                                    }
                                  });
                                } catch (e) {
                                  setSystemAlert({
                                    isOpen: true,
                                    type: 'error',
                                    title: 'Error al Descartar',
                                    message: 'No se pudo descartar el avance en este momento. Inténtalo de nuevo.'
                                  });
                                }
                              }
                            });
                          }}
                          className="px-4 py-2.5 rounded-xl font-bold text-rose-700 bg-white hover:bg-rose-100 border border-rose-300 transition-colors text-xs flex items-center gap-2 shadow-xs cursor-pointer shrink-0"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Descartar Avance
                        </button>
                      )}
                    </div>
                  </details>
                </div>
              </div>

            </div>

            {/* Modal Footer (Limpio y seguro sin botones destructivos expuestos) */}
            <div className="bg-white p-6 sm:p-8 border-t border-slate-200 flex flex-col sm:flex-row justify-between items-center gap-4 rounded-b-3xl">
              {isReportApproved ? (
                <div className="flex items-center gap-2 text-emerald-700 bg-emerald-50 border border-emerald-200 px-4 py-2.5 rounded-xl font-bold text-xs sm:text-sm w-full sm:w-auto shadow-2xs">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                  <span>Bitácora ya revisada y aprobada{selectedReport.supervisado_por ? ` por ${normalizeSupervisorName(selectedReport.supervisado_por, selectedReport.date)}` : ''}.</span>
                </div>
              ) : (
                <div className="text-xs text-slate-400 font-medium hidden sm:block">
                  Al aprobar se notificará al empleado y se actualizará el estado de la bitácora.
                </div>
              )}

              <div className="flex items-center gap-3 w-full sm:w-auto justify-end">
                <button 
                  type="button"
                  onClick={() => setSelectedReport(null)} 
                  className="flex-1 sm:flex-none px-6 py-3 rounded-xl font-bold text-slate-600 bg-slate-100 hover:bg-slate-200 transition-colors text-sm cursor-pointer inline-flex items-center justify-center gap-1.5"
                >
                  <ChevronLeft className="w-4 h-4" /> Volver
                </button>

                {!isReportApproved ? (
                  <button 
                    type="button"
                    onClick={handleSaveComment} 
                    className="flex-1 sm:flex-none bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white px-8 py-3.5 rounded-xl font-bold shadow-lg shadow-blue-500/25 transition-all flex items-center justify-center gap-2.5 text-sm hover:-translate-y-0.5 cursor-pointer"
                  >
                    <CheckCircle2 className="w-4 h-4 text-emerald-200" /> Aprobar y Notificar
                  </button>
                ) : (
                  <button 
                    type="button"
                    onClick={handleSaveComment} 
                    className="flex-1 sm:flex-none bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-300 px-6 py-3.5 rounded-xl font-bold transition-all flex items-center justify-center gap-2 text-xs sm:text-sm cursor-pointer"
                    title="Actualizar observaciones o cambios realizados"
                  >
                    Guardar Modificaciones
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Confirmación de Reseteo */}
      {showResetModal && (
        <div className="fixed inset-0 bg-slate-900/35 backdrop-blur-md flex items-center justify-center z-[100] p-4 animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl w-full max-w-md overflow-hidden animate-in zoom-in-95 duration-300">
            <div className="p-8 text-center">
              <div className="w-16 h-16 bg-rose-100 text-rose-500 rounded-full flex items-center justify-center mx-auto mb-4">
                <AlertCircle className="w-8 h-8" />
              </div>
              <h3 className="text-2xl font-bold text-slate-800 mb-2">¿Borrar todos los datos?</h3>
              <p className="text-slate-500 font-medium mb-8">Esta acción eliminará de WordPress todas las bitácoras y correlativos de prueba. No se puede deshacer.</p>

              <div className="flex gap-4">
                <button
                  onClick={() => setShowResetModal(false)}
                  disabled={isResetting}
                  className="flex-1 py-3 px-4 bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold rounded-xl transition-colors disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  onClick={handleConfirmReset}
                  disabled={isResetting}
                  className="flex-1 py-3 px-4 bg-rose-500 hover:bg-rose-600 text-white font-bold rounded-xl transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
                >
                  {isResetting ? <span className="animate-pulse">Borrando...</span> : 'Sí, borrar todo'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
      {/* MODAL CHAT TIPO WHATSAPP */}
      <WhatsAppStyleChat
        isOpen={chatConfig.isOpen}
        onClose={() => setChatConfig({ ...chatConfig, isOpen: false })}
        currentUser={localStorage.getItem('rd_user_name') || 'Luis Delgado'}
        isJefatura={true}
        targetUser={chatConfig.targetUser}
        reportContext={chatConfig.reportContext}
        initialMessages={chatConfig.initialMessages}
        onMessageSent={(newMsg) => {
          setEmployeeMessages(prev => [newMsg, ...prev]);
        }}
        onMarkAtendido={(msgId) => {
          markEmployeeReplyRead(msgId);
        }}
      />

      {/* MODAL REPORTE OFICIAL DE ASISTENCIA Y CONTROL HORARIO */}
      <AttendanceReportModal
        isOpen={showAttendanceModal}
        onClose={() => setShowAttendanceModal(false)}
        initialEmployee="Carmen Luisa"
      />

      {/* NOTIFICACIÓN FLOTANTE DE MENSAJE NUEVO DE CHAT */}
      {chatToast && chatToast.isOpen && (
        <div className="fixed bottom-6 right-6 z-50 max-w-sm w-full bg-white text-slate-900 p-4 rounded-3xl shadow-2xl shadow-blue-950/20 border-2 border-emerald-400 animate-in slide-in-from-bottom-5 duration-300 flex items-start gap-3">
          <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
            <MessageSquare className="w-5 h-5 animate-bounce" />
          </div>
          <div className="flex-1 min-w-0">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">Nuevo Mensaje de Chat</span>
              <button 
                onClick={() => setChatToast(null)}
                className="text-slate-400 hover:text-slate-700 p-1 rounded-lg hover:bg-blue-50 transition-colors cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="font-bold text-sm text-slate-900 truncate mt-0.5 capitalize">
              {chatToast.sender}
            </p>
            <p className="text-xs text-slate-600 line-clamp-2 mt-0.5 italic">
              "{chatToast.message}"
            </p>
            <div className="mt-3 flex items-center gap-2">
              <button
                onClick={() => {
                  setActiveView('chat');
                  setChatToast(null);
                }}
                className="px-3.5 py-1.5 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 active:scale-95 text-white font-bold text-xs rounded-xl shadow-xs transition-all flex items-center gap-1.5 cursor-pointer"
              >
                <MessageSquare className="w-3.5 h-3.5" />
                <span>Abrir Chat</span>
              </button>
              <button
                onClick={() => setChatToast(null)}
                className="px-3 py-1.5 text-slate-500 hover:text-slate-800 text-xs font-semibold cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}
      </div>
    </AppShell>
  );
}

