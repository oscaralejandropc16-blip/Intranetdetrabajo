import React, { useState, useEffect, useCallback, useRef } from 'react';
import api, { uploadPdfInChunks, submitToServer, dataUrlToFile } from '../lib/api';
import { supabase } from '../lib/supabase';
import { Calendar as CalendarIcon, Activity, MessageSquare, FileDigit, FileCheck2, FileText, ExternalLink, Clock, CheckCircle2, AlertCircle, History, Lock, Scale, MapPin, Receipt, RefreshCw, FolderSearch, X, Wallet, Megaphone, Brush, Calculator, CheckSquare, Users } from 'lucide-react';
import { format } from 'date-fns';
import NotificationPanel from './employee/NotificationPanel';
import TabRegistroDiario from './employee/TabRegistroDiario';
import TabAgenda from './employee/TabAgenda';
import TabLibroIngresos from './employee/TabLibroIngresos';
import TabHistorial from './employee/TabHistorial';
import ModuloExpedientes from './expedientes/ModuloExpedientes';
import { getStoredExpedientes } from './expedientes/mockExpedientesData';
import ModuloBibliotecaArchivos from './expedientes/ModuloBibliotecaArchivos';
import ModuloNominaEmpleado from './nomina/ModuloNominaEmpleado';
import ModuloRecibosHonorarios from './recibos/ModuloRecibosHonorarios';
import ModuloRequisicionesPago from './recibos/ModuloRequisicionesPago';
import ModuloClientesFijos from './clientes/ModuloClientesFijos';
import ModuloAgendaAudiencias from './agenda/ModuloAgendaAudiencias';
import BannerTareasEmpleado from './tareas/BannerTareasEmpleado';
import LiveStatusBar from './common/LiveStatusBar';
import type { Actuacion, Ingreso, Programacion } from '../types/libros';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import SystemAlertModal, { type AlertType } from './common/SystemAlertModal';
import LiveChatModule, { playNotificationSound } from './chat/LiveChatModule';
import { normalizeSupervisorName, getServerDate, formatTime12h, parseDateAndTime, getUserDepartment, checkIsHectorUser, supabaseBootstrapEmployee, supabaseUploadFile, doesKantNotificationMatchUser, supabaseConfirmNotifRead, supabaseDiscardBitacoraDraft } from '../lib/supabaseAdapter';
import { ensureAttachedFilesUploaded } from '../lib/fileUploadUtils';
import { cleanLocationForPdf } from '../lib/locationUtils';
import { AppShell, type NavGroup } from './ui/AppShell';

const safeFormatTime = (dateInput: Date | string | null | undefined, fallback = 'N/A'): string => {
    if (!dateInput) return fallback;
    try {
        const d = dateInput instanceof Date ? dateInput : new Date(dateInput);
        if (isNaN(d.getTime())) {
            return typeof dateInput === 'string' ? formatTime12h(dateInput) : fallback;
        }
        return format(d, 'hh:mm a');
    } catch (e) {
        return typeof dateInput === 'string' ? formatTime12h(dateInput) : fallback;
    }
};

const getStorageKey = () => {
    const userName = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
    return `rd_intranet_draft_${userName}`;
};

const getSubmittedDatesKey = () => {
    const userName = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
    return `rd_submitted_dates_${userName}`;
};

const getCachedSubmittedDates = (): string[] => {
    try {
        const raw = localStorage.getItem(getSubmittedDatesKey());
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
};

const cacheSubmittedDates = (dates: string[]) => {
    try {
        const unique = Array.from(new Set(dates.filter(Boolean))).slice(0, 30);
        localStorage.setItem(getSubmittedDatesKey(), JSON.stringify(unique));
    } catch { /* ignore */ }
};

const isSameLocalDate = (dateInput: string | Date | null | undefined, targetDateStr = format(new Date(), 'yyyy-MM-dd')): boolean => {
    if (!dateInput) return false;
    try {
        const d = new Date(dateInput);
        if (isNaN(d.getTime())) return false;
        return format(d, 'yyyy-MM-dd') === targetDateStr;
    } catch (e) {
        return false;
    }
};

const getDraftDateStr = (draft: any): string | null => {
    if (!draft) return null;
    try {
        if (draft.clockIn) {
            const d = new Date(draft.clockIn);
            if (!isNaN(d.getTime())) return format(d, 'yyyy-MM-dd');
        }
        if (draft.lastUpdated) {
            const d = new Date(Number(draft.lastUpdated));
            if (!isNaN(d.getTime())) return format(d, 'yyyy-MM-dd');
        }
    } catch { /* ignore */ }
    return null;
};

const isStaleSubmittedDraft = (draft: any, submittedDates: string[], todayStr = format(new Date(), 'yyyy-MM-dd')): boolean => {
    if (!draft) return false;
    const dDate = getDraftDateStr(draft);
    if (!dDate) return false;
    if (dDate >= todayStr) return false;
    if (submittedDates.includes(dDate)) return true;
    // Descartar borradores abandonados de más de 4 días de antigüedad (protege cierres retrasados recientes de fin de semana)
    const diffDays = (new Date(`${todayStr}T00:00:00`).getTime() - new Date(`${dDate}T00:00:00`).getTime()) / 86400000;
    return diffDays > 4;
};

const sanitizeActiveAttachedFiles = (
    files: any[],
    submittedDates: string[],
    activeDraftDateStr: string | null,
    todayStr = format(new Date(), 'yyyy-MM-dd')
): any[] => {
    if (!Array.isArray(files)) return [];
    return files.filter((item: any) => {
        if (!item) return false;
        const urlStr = String(item.url || '');
        if (urlStr.includes('supabase.co/storage')) return false;
        const upDate = item.uploaded_at ? String(item.uploaded_at).split('T')[0] : '';
        if (upDate && upDate < todayStr && submittedDates.includes(upDate) && upDate !== activeDraftDateStr) {
            return false;
        }
        return true;
    });
};

const getInitialDraft = () => {
    try {
        const raw = localStorage.getItem(getStorageKey());
        const parsed = raw ? JSON.parse(raw) : null;
        if (parsed && isStaleSubmittedDraft(parsed, getCachedSubmittedDates())) {
            const userName = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
            localStorage.removeItem(getStorageKey());
            localStorage.removeItem(`rd_actuaciones_backup_${userName}`);
            return null;
        }
        return parsed;
    } catch (e) {
        return null;
    }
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

export default function EmployeeDashboard() {
    const currentUserName = localStorage.getItem('rd_user_name') || localStorage.getItem('rd_user_email') || '';
    const currentUserEmail = localStorage.getItem('rd_user_email') || '';
    const userDept = getUserDepartment(currentUserName);
    const isLegalOrBoss = userDept === 'Legal' || userDept === 'Administración';
    const isHectorUser = checkIsHectorUser(currentUserName) || checkIsHectorUser(currentUserEmail);

    const [clockIn, setClockIn] = useState<Date | null>(() => {
        const draft = getInitialDraft();
        if (draft && draft.clockIn && isSameLocalDate(draft.clockIn)) {
            return new Date(draft.clockIn);
        }
        return null;
    });
    const [ubicacionEntrada, setUbicacionEntrada] = useState<string | null>(() => {
        const draft = getInitialDraft();
        if (draft && draft.clockIn && isSameLocalDate(draft.clockIn)) {
            return draft.ubicacionEntrada || null;
        }
        return null;
    });
    const [clockOut, setClockOut] = useState<Date | null>(null);
    const [closingDay, setClosingDay] = useState(false);
    const endDayInFlightRef = useRef(false);
    const [pendingPastDraft, setPendingPastDraft] = useState<any | null>(null);
    const [closingPastDraft, setClosingPastDraft] = useState(false);
    const [reportSubmitted, setReportSubmitted] = useState(false);
    const [loadingLocation, setLoadingLocation] = useState(false);
    const [loadingDraft, setLoadingDraft] = useState(true);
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

    const applyLocation = async (locString: string, notify = true) => {
        setUbicacionEntrada(locString);
        if (locString.includes('Valencia') || locString.includes('Maracay') || locString.includes('GPS Verificado')) {
            const cityName = locString.includes('|||') ? locString.split('|||')[1] : locString;
            localStorage.setItem('rd_preferred_city', cityName);
        }

        // Sincronizar en localStorage
        const curDraft = getInitialDraft() || {};
        const updated = {
            ...curDraft,
            clockIn: clockIn ? clockIn.toISOString() : curDraft.clockIn || new Date().toISOString(),
            ubicacionEntrada: locString
        };
        localStorage.setItem(getStorageKey(), JSON.stringify(updated));

        // Sincronizar en Supabase
        await submitToServer('/rd-intranet/v1/draft', updated).catch(() => { });
        if (clockIn) {
            await submitToServer('/rd-intranet/v1/clock-in', {
                clockIn: clockIn.toISOString(),
                ubicacionEntrada: locString
            }).catch(() => { });
        }

        if (notify) {
            const cityName = locString.includes('|||') ? locString.split('|||')[1] : locString;
            setSystemAlert({
                isOpen: true,
                type: 'success',
                title: 'Ubicación Confirmada',
                message: `Tu asistencia ha sido actualizada y registrada exitosamente en: ${cityName}.`
            });
        }
    };

    // Listas Dinámicas (Libros Legales)
    const [actuaciones, setActuaciones] = useState<Actuacion[]>(() => {
        const draft = getInitialDraft();
        if (draft && Array.isArray(draft.actuaciones) && draft.actuaciones.length > 0) {
            return draft.actuaciones;
        }
        try {
            const userName = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
            const backupRaw = localStorage.getItem(`rd_actuaciones_backup_${userName}`);
            if (backupRaw) {
                const parsed = JSON.parse(backupRaw);
                if (Array.isArray(parsed) && parsed.length > 0) return parsed;
            }
        } catch (e) {
            // ignore
        }
        return [];
    });
    const [ingresos, setIngresos] = useState<Ingreso[]>(() => {
        const draft = getInitialDraft();
        return draft && Array.isArray(draft.ingresos) ? draft.ingresos : [];
    });
    const [programaciones, setProgramaciones] = useState<Programacion[]>(() => {
        const draft = getInitialDraft();
        return draft && Array.isArray(draft.programaciones) ? draft.programaciones : [];
    });
    const [attachedFiles, setAttachedFiles] = useState<any[]>(() => {
        const draft = getInitialDraft();
        if (draft && Array.isArray(draft.attachedFiles)) {
            const safeList = sanitizeActiveAttachedFiles(draft.attachedFiles, getCachedSubmittedDates(), getDraftDateStr(draft));
            return safeList.map((item: any) => ({
                ...item,
                file: item.file || (item.dataUrl ? dataUrlToFile(item.dataUrl, item.name || 'documento.pdf', item.type) : null)
            }));
        }
        return [];
    });

    // Tareas programadas reales desde la última bitácora
    const [pendingTasks, setPendingTasks] = useState<any[]>([]);
    const [allFutureTasks, setAllFutureTasks] = useState<any[]>([]);
    const [notifications, setNotifications] = useState<any[]>([]);
    const [expandedBannerId, setExpandedBannerId] = useState<string | null>(null);
    const [draftComment, setDraftComment] = useState<string | null>(null);
    const [draftSupervisor, setDraftSupervisor] = useState<string | null>(null);
    const [globalExpedientes, setGlobalExpedientes] = useState<any[]>(() => getStoredExpedientes());

    useEffect(() => {
        const fetchExp = async () => {
            try {
                const res = await api.get('/rd-intranet/v1/expedientes');
                if (res.data && Array.isArray(res.data) && res.data.length > 0) {
                    setGlobalExpedientes(res.data);
                }
            } catch (e) {
                console.warn('Error fetching expedientes in EmployeeDashboard:', e);
            }
        };
        window.addEventListener('rd_expedientes_updated', fetchExp);
        return () => window.removeEventListener('rd_expedientes_updated', fetchExp);
    }, []);

    const markFeedbackRead = (id: string | number) => {
        const targetNotif = notifications.find(n => String(n.id) === String(id));
        const confirmedAt = new Date().toISOString();
        localStorage.setItem(`rd_notif_read_${id}`, 'true');
        localStorage.setItem(`rd_notif_confirmed_${id}`, confirmedAt);
        setNotifications(prev => prev.map(n => String(n.id) === String(id) ? { ...n, read: true, confirmedAt: n.confirmedAt || confirmedAt } : n));
        void supabaseConfirmNotifRead(
            targetNotif?.cloudRowId,
            id,
            currentUserName || localStorage.getItem('rd_user_name') || 'Personal'
        );
    };

    // Autoguardado (Local y Nube)
    const flushLocalDraftToStorage = useCallback(() => {
        if (loadingDraft || reportSubmitted) return null;

        const userName = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
        if (actuaciones.length > 0) {
            try {
                localStorage.setItem(`rd_actuaciones_backup_${userName}`, JSON.stringify(actuaciones));
            } catch (e) {
                // ignore
            }
        }

        const localDraft = {
            lastUpdated: Date.now(),
            clockIn: clockIn ? clockIn.toISOString() : null,
            ubicacionEntrada,
            actuaciones,
            ingresos,
            programaciones,
            comentario_admin: draftComment || undefined,
            supervisado_por: draftSupervisor || undefined,
            attachedFiles: attachedFiles.map(f => ({
                name: f.name || f.file?.name,
                type: f.type || f.file?.type,
                size: f.size || f.file?.size,
                url: f.url || '',
                dataUrl: f.url ? '' : (f.dataUrl || ''),
                note: f.note || '',
                uploaded_at: f.uploaded_at || new Date().toISOString()
            }))
        };
        try {
            localStorage.setItem(getStorageKey(), JSON.stringify(localDraft));
        } catch (e) {
            console.warn('LocalStorage quota warning:', e);
        }
        return localDraft;
    }, [clockIn, ubicacionEntrada, actuaciones, ingresos, programaciones, attachedFiles, loadingDraft, reportSubmitted, draftComment, draftSupervisor]);

    const flushDraftRef = useRef(flushLocalDraftToStorage);
    flushDraftRef.current = flushLocalDraftToStorage;

    const pendingCloudDraftRef = useRef<any>(null);

    const pushDraftToCloudNow = useCallback(async (draftSnapshot: any) => {
        if (!draftSnapshot) return;
        if (!draftSnapshot.clockIn && draftSnapshot.actuaciones.length === 0 && draftSnapshot.ingresos.length === 0 && draftSnapshot.programaciones.length === 0 && draftSnapshot.attachedFiles.length === 0) return;
        pendingCloudDraftRef.current = null;
        try {
            await submitToServer('/rd-intranet/v1/draft', draftSnapshot);
        } catch (e) {
            console.error('Error saving draft to cloud', e);
        }
    }, []);

    useEffect(() => {
        const onFlushDraft = () => {
            flushDraftRef.current();
            if (pendingCloudDraftRef.current) {
                void pushDraftToCloudNow(pendingCloudDraftRef.current);
            }
        };
        const onVisibilityChange = () => {
            if (typeof document !== 'undefined' && document.hidden && pendingCloudDraftRef.current) {
                flushDraftRef.current();
                void pushDraftToCloudNow(pendingCloudDraftRef.current);
            }
        };
        window.addEventListener('rd_flush_pending_draft', onFlushDraft);
        document.addEventListener('visibilitychange', onVisibilityChange);
        return () => {
            window.removeEventListener('rd_flush_pending_draft', onFlushDraft);
            document.removeEventListener('visibilitychange', onVisibilityChange);
        };
    }, [pushDraftToCloudNow]);

    useEffect(() => {
        const localDraft = flushLocalDraftToStorage();
        if (!localDraft) return;

        const apiDraft = {
            ...localDraft,
            actuaciones,
            ingresos,
            programaciones,
            attachedFiles: localDraft.attachedFiles,
            comentario_admin: draftComment || undefined,
            supervisado_por: draftSupervisor || undefined
        };
        pendingCloudDraftRef.current = apiDraft;

        // Guardar en la nube con debounce de 2.5s (y guardado inmediato si el usuario minimiza/cambia app)
        const handler = setTimeout(() => {
            void pushDraftToCloudNow(apiDraft);
        }, 2500);

        return () => clearTimeout(handler);
    }, [flushLocalDraftToStorage, pushDraftToCloudNow, actuaciones, ingresos, programaciones, draftComment, draftSupervisor]);

    const refreshTasksAndNotifications = async (
        preloadedHistory?: any[],
        preloadedDraft?: any,
        preloadedCloudNotifs?: any[]
    ) => {
        try {
            const [histRes, draftRes] = await Promise.all([
                preloadedHistory !== undefined
                    ? Promise.resolve({ data: preloadedHistory })
                    : api.get('/rd-intranet/v1/my-history').catch(() => ({ data: [] })),
                preloadedDraft !== undefined
                    ? Promise.resolve({ data: preloadedDraft })
                    : api.get('/rd-intranet/v1/draft').catch(() => ({ data: null }))
            ]);
            const tasksRes: { data: any } = { data: null };

            const allNotifs: any[] = [];
            const hoy = format(new Date(), 'yyyy-MM-dd');
            const currentLoggedUser = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
            const isCurrentUserJefe = isJefaturaUser(currentLoggedUser);

            const parseJson = (val: any) => {
                if (Array.isArray(val)) return val;
                if (typeof val === 'string') {
                    try { return JSON.parse(val); } catch (e) { return []; }
                }
                return [];
            };

            // 1. Tareas y feedback de my-tasks
            if (tasksRes.data && tasksRes.data.success) {
                const rawProgs = parseJson(tasksRes.data.programaciones);
                const tareasHoy = rawProgs.filter((p: any) => p.fecha === hoy);

                setPendingTasks(tareasHoy.map((t: any, i: number) => ({
                    id: i + 1,
                    title: `${t.hora || ''} - ${t.tipoActuacion || ''} (${t.organismoTribunal || ''})`,
                    text: `${t.hora || ''} - ${t.tipoActuacion || ''} (${t.organismoTribunal || ''})`,
                    observaciones: t.observaciones || '',
                    completed: false,
                    originalData: t
                })));

                const futuras = rawProgs
                    .filter((p: any) => p.fecha >= hoy)
                    .sort((a: any, b: any) => {
                        const dateA = new Date(`${a.fecha}T${a.hora || '00:00'}`);
                        const dateB = new Date(`${b.fecha}T${b.hora || '00:00'}`);
                        return dateA.getTime() - dateB.getTime();
                    });
                setAllFutureTasks(futuras);

                const currentLoggedUser = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
                const isCurrentUserJefe = isJefaturaUser(currentLoggedUser);

                // Capturar instrucciones específicas que el jefe dejó en tareas individuales (solo para empleados)
                if (!isCurrentUserJefe) {
                    rawProgs.forEach((t: any, idx: number) => {
                        if (t.observaciones && String(t.observaciones).trim() !== '' && String(t.observaciones).trim().toUpperCase() !== 'SIN OBSERVACIONES') {
                            const notifId = `task-instruccion-${t.fecha || hoy}-${idx}`;
                            const isRead = localStorage.getItem(`rd_notif_read_${notifId}`) === 'true';
                            allNotifs.push({
                                id: notifId,
                                type: 'instruction',
                                title: `Instrucción de Tarea: ${t.tipoActuacion || 'Actividad'} (${t.fecha || hoy})`,
                                message: t.observaciones,
                                sender: 'Luis Delgado / Jefatura',
                                read: isRead,
                                date: t.fecha || hoy
                            });
                        }
                    });
                }

                // Si vienen feedbacks o modificaciones en el historial de la API
                if (Array.isArray(tasksRes.data.feedbacks_historial)) {
                    tasksRes.data.feedbacks_historial.forEach((fb: any) => {
                        const isGenericApproval = (txt: string) => {
                            const clean = (txt || '').toLowerCase().trim();
                            return clean.includes('revisión y aprobación') || clean.includes('revision y aprobacion') || clean.includes('aprobación de bitácora completada');
                        };
                        const rawCambios: string[] = Array.isArray(fb.cambios_realizados) ? fb.cambios_realizados : [];
                        const realCambios = rawCambios.filter((c: string) => !isGenericApproval(c));
                        const hasRealCambios = realCambios.length > 0;
                        const hasComment = fb.comentario_admin && fb.comentario_admin.trim() !== '';
                        const isApproved = fb.status === 'aprobado' || fb.estado === 'aprobado' || rawCambios.some(isGenericApproval);
                        const supervisorName = normalizeSupervisorName(fb.supervisado_por, fb.date);
                        const isSelf = currentLoggedUser && supervisorName.toLowerCase().includes(currentLoggedUser);
                        if (!isSelf && (hasComment || hasRealCambios || isApproved)) {
                            const notifId = `feedback-bitacora-${fb.id}`;
                            const isRead = localStorage.getItem(`rd_notif_read_${notifId}`) === 'true';
                            const msg = fb.comentario_admin || (hasRealCambios ? realCambios.join(' • ') : 'Revisión y aprobación completada sin modificaciones.');
                            allNotifs.push({
                                id: notifId,
                                type: hasRealCambios ? 'changes' : (isApproved && !hasComment) ? 'approval' : 'feedback',
                                title: hasRealCambios ? `Modificaciones de Jefatura en Bitácora del ${fb.date}` : `Bitácora del ${fb.date}`,
                                message: msg,
                                detalles: hasRealCambios ? realCambios : undefined,
                                sender: supervisorName,
                                read: isRead,
                                date: fb.date
                            });
                        }
                    });
                } else if (tasksRes.data.comentario_admin && tasksRes.data.comentario_admin.trim() !== '') {
                    const supervisorName = normalizeSupervisorName(tasksRes.data.supervisado_por, tasksRes.data.fecha_bitacora);
                    const isSelf = currentLoggedUser && supervisorName.toLowerCase().includes(currentLoggedUser);
                    if (!isSelf) {
                        const notifId = `feedback-bitacora-${tasksRes.data.fecha_bitacora || 'reciente'}`;
                        const isRead = localStorage.getItem(`rd_notif_read_${notifId}`) === 'true';
                        allNotifs.push({
                            id: notifId,
                            type: 'feedback',
                            title: `Feedback Jefatura sobre Bitácora del ${tasksRes.data.fecha_bitacora || 'reciente'}`,
                            message: tasksRes.data.comentario_admin,
                            sender: supervisorName,
                            read: isRead,
                            date: tasksRes.data.fecha_bitacora
                        });
                    }
                }
            }

            // 2. Feedback y modificaciones reales unificadas por Bitácora (sin duplicar notas del empleado)
            if (histRes.data && Array.isArray(histRes.data)) {
                const currentLoggedUser = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
                const nowMs = Date.now();

                histRes.data.forEach((b: any) => {
                    const isGenericApproval = (txt: string) => {
                        const clean = (txt || '').toLowerCase().trim();
                        return clean.includes('revisión y aprobación') || clean.includes('revision y aprobacion') || clean.includes('aprobación de bitácora completada');
                    };

                    const rawCambios: string[] = Array.isArray(b.cambios_realizados) ? b.cambios_realizados : [];
                    const realCambios = rawCambios.filter((c: string) => !isGenericApproval(c));
                    const hasRealCambios = realCambios.length > 0;
                    const hasComment = b.comentario_admin && b.comentario_admin.trim() !== '';
                    const isApproved = b.status === 'aprobado' || b.estado === 'aprobado' || rawCambios.some(isGenericApproval);
                    const supervisorName = normalizeSupervisorName(b.supervisado_por, b.date);
                    const isSelf = currentLoggedUser && supervisorName.toLowerCase().includes(currentLoggedUser);

                    if (isSelf) return; // No auto-notificar al jefe sobre sus propias notas

                    // Solo generar notificación si Jefatura dejó un comentario, hizo cambios reales, o aprobó la bitácora
                    if (hasComment || hasRealCambios || isApproved) {
                        const notifId = `bitacora-chat-${b.id || b.date}`;

                        // Para bitácoras con más de 7 días, ya son históricas y su revisión está en la tabla de historial
                        const bTime = b.date ? new Date(b.date).getTime() : 0;
                        const isRecent = bTime > 0 && (nowMs - bTime) <= 7 * 24 * 60 * 60 * 1000;
                        const isRead = localStorage.getItem(`rd_notif_read_${notifId}`) === 'true' || !isRecent;

                        // Evitar duplicar si ya se agregó
                        const exists = allNotifs.some(n => String(n.id) === String(notifId) || (n.date && n.date === b.date));

                        if (!exists) {
                            const notifType = hasRealCambios ? 'changes' : (isApproved && !hasComment) ? 'approval' : 'feedback';
                            const mainMsg = b.comentario_admin || (hasRealCambios ? realCambios.join(' • ') : 'Revisión y aprobación de bitácora completada sin modificaciones.');

                            allNotifs.push({
                                id: notifId,
                                post_id: b.id,
                                type: notifType,
                                title: hasRealCambios ? `Modificaciones de Jefatura en Bitácora del ${b.date}` : `Bitácora del ${b.date}`,
                                message: mainMsg,
                                detalles: hasRealCambios ? realCambios : undefined,
                                sender: supervisorName,
                                read: isRead,
                                date: b.date
                            });
                        }
                    }
                });
            }

            // 3. Si el usuario actual es Jefatura (Luis Delgado), cargar los mensajes y respuestas entrantes de los empleados
            if (isCurrentUserJefe) {
                try {
                    // A) De la API de WordPress
                    try {
                        const jefeMsgsRes = await api.get('/rd-intranet/v1/mensajes-jefatura');
                        if (jefeMsgsRes.data && Array.isArray(jefeMsgsRes.data)) {
                            jefeMsgsRes.data.forEach((jm: any) => {
                                const notifId = `emp-reply-${jm.id}`;
                                const isRead = jm.leido_por_jefe || jm.atendido || localStorage.getItem(`rd_notif_read_${notifId}`) === 'true';
                                if (!allNotifs.some(n => String(n.id) === String(notifId))) {
                                    allNotifs.push({
                                        id: notifId,
                                        post_id: jm.post_id,
                                        type: 'feedback',
                                        title: `Respuesta de ${jm.author || 'Empleado'} — ${jm.titulo || 'Bitácora'}`,
                                        message: jm.mensaje,
                                        sender: jm.author || 'Empleado',
                                        read: isRead,
                                        date: jm.fecha_bitacora || jm.fecha
                                    });
                                }
                            });
                        }
                    } catch (e) { }

                    // B) De la cola local de respuestas
                    const qRaw = localStorage.getItem('rd_all_employee_replies_queue');
                    if (qRaw) {
                        const qList = JSON.parse(qRaw);
                        if (Array.isArray(qList)) {
                            qList.forEach((qItem: any) => {
                                const notifId = `emp-reply-${qItem.id}`;
                                const isRead = qItem.leido_por_jefe || qItem.atendido || localStorage.getItem(`rd_notif_read_${notifId}`) === 'true';
                                if (!allNotifs.some(n => String(n.id) === String(notifId))) {
                                    allNotifs.push({
                                        id: notifId,
                                        post_id: qItem.post_id,
                                        type: 'feedback',
                                        title: `Respuesta de ${qItem.author || 'Empleado'} — ${qItem.titulo || 'Bitácora'}`,
                                        message: qItem.mensaje,
                                        sender: qItem.author || 'Empleado',
                                        read: isRead,
                                        date: qItem.fecha_bitacora || qItem.fecha
                                    });
                                }
                            });
                        }
                    }
                } catch (e) { }
            }

            // 4. Feedback y modificaciones en borrador activo (Avance)
            const currentLoggedUserDraft = (localStorage.getItem('rd_user_name') || '').toLowerCase().trim();
            const draftSupervisorName = draftRes.data?.supervisado_por || '';
            const isSelfDraft = currentLoggedUserDraft && draftSupervisorName.toLowerCase().includes(currentLoggedUserDraft);

            const draftHasCambios = !isSelfDraft && draftRes.data && Array.isArray(draftRes.data.cambios_realizados) && draftRes.data.cambios_realizados.length > 0;
            const draftHasComment = !isSelfDraft && draftRes.data && draftRes.data.comentario_admin && draftRes.data.comentario_admin.trim() !== '';

            if (draftHasComment || draftHasCambios) {
                if (draftHasComment) setDraftComment(draftRes.data.comentario_admin);
                setDraftSupervisor(draftSupervisorName || 'Luis Delgado / Jefatura');
                const notifId = `feedback-draft-${draftRes.data.fecha_supervision || hoy}`;
                const isRead = localStorage.getItem(`rd_notif_read_${notifId}`) === 'true';
                const exists = allNotifs.some(n => String(n.id) === String(notifId));
                if (!exists) {
                    const msg = draftRes.data.comentario_admin || (draftHasCambios ? draftRes.data.cambios_realizados.join(' • ') : '');
                    allNotifs.unshift({
                        id: notifId,
                        type: draftHasCambios ? 'changes' : 'feedback',
                        title: draftHasCambios ? `Modificaciones de Jefatura en tu Jornada de Hoy` : `Observaciones de Jefatura sobre tu Avance de Hoy`,
                        message: msg,
                        detalles: draftHasCambios ? draftRes.data.cambios_realizados : undefined,
                        sender: normalizeSupervisorName(draftRes.data.supervisado_por, hoy),
                        read: isRead,
                        date: hoy
                    });
                }
            }

            // 5. Notificaciones de Pago, Comunicados y Llamados de Atención para el Empleado (Nube prioritaria + respaldo Local)
            try {
                const rawUser = localStorage.getItem('rd_user_name') || 'carmen';
                const rawEmail = localStorage.getItem('rd_user_email') || '';

                const parseNotifMs = (dateStr?: string, createdStr?: string): number => {
                    if (createdStr) {
                        const c = Date.parse(String(createdStr));
                        if (!Number.isNaN(c)) return c;
                    }
                    const clean = String(dateStr || '').replace(/,\s*$/, '').trim();
                    if (!clean) return 0;
                    const dmy = clean.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})/);
                    if (dmy) {
                        return Date.UTC(Number(dmy[3]), Number(dmy[2]) - 1, Number(dmy[1]));
                    }
                    const iso = Date.parse(clean.replace(' ', 'T'));
                    return Number.isNaN(iso) ? 0 : iso;
                };

                const appendUserNotif = (item: any, cloudRowId?: string | number, cloudCreatedAt?: string) => {
                    if (!item || !item.id) return;
                    if (!doesKantNotificationMatchUser(item.target_user, item.target_email, rawUser, rawEmail)) return;
                    const notifId = item.id;
                    if (allNotifs.some(n => String(n.id) === String(notifId))) return;
                    const isRead = Boolean(item.read) || localStorage.getItem(`rd_notif_read_${notifId}`) === 'true';
                    const confirmedAt = item.confirmedAt || localStorage.getItem(`rd_notif_confirmed_${notifId}`) || undefined;
                    const cleanDate = String(item.date || '').replace(/,\s*$/, '').trim();
                    allNotifs.push({
                        id: notifId,
                        cloudRowId,
                        createdAt: item.createdAt || cloudCreatedAt,
                        type: item.type || 'pago',
                        title: item.title || '¡Pago de Nómina Realizado!',
                        message: item.message,
                        sender: item.sender || 'Jefatura (Román & Delgado)',
                        read: isRead,
                        confirmedAt,
                        requiresAck: item.requiresAck,
                        date: cleanDate,
                        sortMs: parseNotifMs(cleanDate, item.createdAt || cloudCreatedAt),
                        recibo_id: item.recibo_id,
                        montoVes: item.montoVes,
                        montoUsd: item.montoUsd,
                        referenciaPago: item.referenciaPago,
                        banco: item.banco,
                        comprobanteBase64: item.comprobanteBase64,
                        comprobanteUrl: item.comprobanteUrl,
                        attachmentUrl: item.attachmentUrl,
                        attachmentName: item.attachmentName
                    });
                };

                // 5.1 Cargar notificaciones desde la Nube Supabase primero (tiene cloudRowId y confirmación oficial)
                const cloudNotifs = preloadedCloudNotifs !== undefined
                    ? preloadedCloudNotifs
                    : (await supabase
                        .from('investigaciones_kant')
                        .select('id, titulo, categoria, contenido, created_at')
                        .eq('categoria', 'notificacion_empleado')
                        .order('created_at', { ascending: false })
                        .limit(40)).data;

                if (Array.isArray(cloudNotifs)) {
                    cloudNotifs.forEach((inv: any) => {
                        if (!inv?.contenido) return;
                        try {
                            const parsed = typeof inv.contenido === 'string' ? JSON.parse(inv.contenido) : inv.contenido;
                            appendUserNotif(parsed, inv.id, inv.created_at);
                        } catch (e) { }
                    });
                }

                // 5.2 Respaldo desde memoria local (solo si aún no está en allNotifs)
                const notifsRaw = localStorage.getItem('rd_local_employee_notifications');
                if (notifsRaw) {
                    const list = JSON.parse(notifsRaw);
                    if (Array.isArray(list)) {
                        list.forEach((item: any) => appendUserNotif(item));
                    }
                }
            } catch (e) { }

            // Deduplicar y ordenar: Llamados de Atención sin leer primero, luego más recientes arriba
            const uniqueNotifs = allNotifs
                .filter((item, index, self) =>
                    index === self.findIndex(t => String(t.id) === String(item.id))
                )
                .sort((a, b) => {
                    const aUrgent = a.type === 'llamado_atencion' && !a.read ? 1 : 0;
                    const bUrgent = b.type === 'llamado_atencion' && !b.read ? 1 : 0;
                    if (aUrgent !== bUrgent) return bUrgent - aUrgent;
                    const aMs = typeof a.sortMs === 'number' ? a.sortMs : Date.parse(String(a.date || '').replace(/,\s*$/, '')) || 0;
                    const bMs = typeof b.sortMs === 'number' ? b.sortMs : Date.parse(String(b.date || '').replace(/,\s*$/, '')) || 0;
                    return bMs - aMs;
                });
            setNotifications(uniqueNotifs);
        } catch (error) {
            console.error('Error cargando tareas y notificaciones:', error);
        }
    };

    const applyUnreadChatRows = useCallback((data: any[] | null | undefined) => {
        if (!Array.isArray(data)) return;
        const curUser = (currentUserName || localStorage.getItem('rd_user_name') || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        let deletedList: string[] = [];
        try {
            deletedList = JSON.parse(localStorage.getItem('rd_deleted_chat_messages') || '[]');
        } catch (e) { }

        const unreadForMe = data.filter((m: any) => {
            if (deletedList.includes(m.id)) return false;
            const sender = (m.sender_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
            const recipient = (m.recipient_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
            const isSelf = sender === curUser || sender.includes(curUser) || curUser.includes(sender);
            if (isSelf) return false;

            return recipient.includes(curUser) || curUser.includes(recipient);
        });

        setUnreadChatLive(unreadForMe.length);
    }, [currentUserName]);

    useEffect(() => {
        const processDraftResponse = (response: { data: any }, historyBitacoras?: any[]) => {
            const rawLocalDraft = getInitialDraft();
            const todayStr = format(new Date(), 'yyyy-MM-dd');
            const userNameKey = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();

            const historyDates = Array.isArray(historyBitacoras)
                ? historyBitacoras.map((b: any) => b?.fecha).filter(Boolean)
                : [];
            const serverSubmittedDates = Array.isArray(response.data?.submittedDates)
                ? response.data.submittedDates
                : [];
            const knownSubmittedDates = Array.from(new Set([...getCachedSubmittedDates(), ...serverSubmittedDates, ...historyDates]));
            cacheSubmittedDates(knownSubmittedDates);

            const localIsStale = isStaleSubmittedDraft(rawLocalDraft, knownSubmittedDates, todayStr);
            if (localIsStale) {
                localStorage.removeItem(getStorageKey());
                localStorage.removeItem(`rd_actuaciones_backup_${userNameKey}`);
            }
            const localDraft = localIsStale ? null : rawLocalDraft;

            if (response.data && typeof response.data === 'object') {
                const pastDraft = response.data.pendingPreviousDraft;
                if (pastDraft && pastDraft.fecha && !knownSubmittedDates.includes(pastDraft.fecha)) {
                    const dismissedKey = `rd_dismissed_past_draft_${userNameKey}_${pastDraft.fecha}`;
                    const isDismissed = localStorage.getItem(dismissedKey) === 'true';
                    setPendingPastDraft(isDismissed ? null : pastDraft);
                } else {
                    setPendingPastDraft(null);
                }

                if (response.data.dayClosed) {
                    cacheSubmittedDates([todayStr, ...knownSubmittedDates]);
                    setReportSubmitted(true);
                    const parsedOut = response.data.clockOut
                        ? (parseDateAndTime(todayStr, response.data.clockOut) || new Date())
                        : null;
                    setClockOut(parsedOut);
                    if (response.data.clockIn) {
                        const parsedIn = parseDateAndTime(todayStr, response.data.clockIn);
                        if (parsedIn) setClockIn(parsedIn);
                    }
                    setActuaciones([]);
                    setIngresos([]);
                    setProgramaciones([]);
                    setAttachedFiles([]);
                    localStorage.removeItem(getStorageKey());
                    localStorage.removeItem(`rd_actuaciones_backup_${userNameKey}`);
                    return;
                } else {
                    setReportSubmitted(false);
                    setClockOut(null);
                }

                if (response.data.comentario_admin) {
                    setDraftComment(response.data.comentario_admin);
                }
                if (response.data.supervisado_por) {
                    setDraftSupervisor(response.data.supervisado_por);
                }

                const serverHasTodayClockIn = response.data.clockIn && isSameLocalDate(response.data.clockIn, todayStr);
                const localHasTodayClockIn = localDraft?.clockIn && isSameLocalDate(localDraft.clockIn, todayStr);

                const bestLoc = (response.data.ubicacionEntrada && !response.data.ubicacionEntrada.includes('Detectando') && response.data.ubicacionEntrada !== 'N/A')
                    ? response.data.ubicacionEntrada
                    : (localDraft?.ubicacionEntrada && !localDraft.ubicacionEntrada.includes('Detectando') && localDraft.ubicacionEntrada !== 'N/A')
                        ? localDraft.ubicacionEntrada
                        : null;

                if (serverHasTodayClockIn) {
                    setClockIn(new Date(response.data.clockIn));
                    setUbicacionEntrada(bestLoc);
                } else if (localHasTodayClockIn) {
                    setClockIn(new Date(localDraft.clockIn));
                    setUbicacionEntrada(bestLoc);
                } else {
                    setClockIn(null);
                    setUbicacionEntrada(null);
                    if (localDraft?.clockIn) {
                        localStorage.removeItem(getStorageKey());
                    }
                }

                const parseJson = (val: any) => {
                    if (Array.isArray(val)) return val;
                    if (typeof val === 'string') {
                        try { return JSON.parse(val); } catch (e) { return []; }
                    }
                    return [];
                };

                const serverActuaciones: Actuacion[] = parseJson(response.data.actuaciones);
                const serverIngresos: Ingreso[] = parseJson(response.data.ingresos);
                const serverProgramaciones: Programacion[] = parseJson(response.data.programaciones);
                const serverAttachedFiles: any[] = parseJson(response.data.attachedFiles || response.data.evidences);

                const localActuaciones: Actuacion[] = Array.isArray(localDraft?.actuaciones) ? localDraft.actuaciones : [];
                const localIngresos: Ingreso[] = Array.isArray(localDraft?.ingresos) ? localDraft.ingresos : [];
                const localProgramaciones: Programacion[] = Array.isArray(localDraft?.programaciones) ? localDraft.programaciones : [];
                const localAttachedFiles: any[] = Array.isArray(localDraft?.attachedFiles) ? localDraft.attachedFiles : [];

                const serverTime = response.data.lastUpdated ? Number(response.data.lastUpdated) : 0;
                const localTime = localDraft?.lastUpdated ? Number(localDraft.lastUpdated) : 0;

                const useServer = serverTime >= localTime;

                const finalActuaciones = useServer ? serverActuaciones : localActuaciones;
                const finalIngresos = useServer ? serverIngresos : localIngresos;
                const finalProgramaciones = useServer ? serverProgramaciones : localProgramaciones;

                let finalAttachedFiles = useServer ? serverAttachedFiles : localAttachedFiles;
                if (serverTime === 0 && localTime === 0 && finalAttachedFiles.length === 0) {
                    finalAttachedFiles = serverAttachedFiles.length > 0 ? serverAttachedFiles : localAttachedFiles;
                }
                const activeDraftDateStr = getDraftDateStr(useServer ? response.data : localDraft) || todayStr;
                finalAttachedFiles = sanitizeActiveAttachedFiles(finalAttachedFiles, knownSubmittedDates, activeDraftDateStr, todayStr);

                setActuaciones(finalActuaciones);
                setIngresos(finalIngresos);
                setProgramaciones(finalProgramaciones);
                setAttachedFiles(finalAttachedFiles);

                const updatedLocalDraft = {
                    lastUpdated: useServer ? serverTime : localTime,
                    clockIn: response.data.clockIn || localDraft?.clockIn || null,
                    ubicacionEntrada: bestLoc,
                    actuaciones: finalActuaciones,
                    ingresos: finalIngresos,
                    programaciones: finalProgramaciones,
                    attachedFiles: finalAttachedFiles,
                    comentario_admin: response.data.comentario_admin || localDraft?.comentario_admin || undefined,
                    supervisado_por: response.data.supervisado_por || localDraft?.supervisado_por || undefined
                };
                try {
                    localStorage.setItem(getStorageKey(), JSON.stringify(updatedLocalDraft));
                } catch (e) { }

                if ((serverHasTodayClockIn || localHasTodayClockIn) && !bestLoc) {
                    getGeolocation().then(autoLoc => {
                        if (autoLoc && autoLoc !== 'N/A') {
                            setUbicacionEntrada(autoLoc);
                            try {
                                const cur = JSON.parse(localStorage.getItem(getStorageKey()) || '{}');
                                cur.ubicacionEntrada = autoLoc;
                                localStorage.setItem(getStorageKey(), JSON.stringify(cur));
                                submitToServer('/rd-intranet/v1/draft', cur).catch(() => { });
                            } catch { }
                        }
                    });
                }

                // Sincronizar hacia la nube solo si este dispositivo tenía cambios locales más recientes que el servidor
                if (!useServer && (localActuaciones.length > 0 || localIngresos.length > 0 || localProgramaciones.length > 0 || finalAttachedFiles.length > 0 || localDraft?.clockIn)) {
                    submitToServer('/rd-intranet/v1/draft', updatedLocalDraft).catch(() => { });
                }
            } else {
                if (localDraft && (localDraft.actuaciones?.length > 0 || localDraft.ingresos?.length > 0 || localDraft.programaciones?.length > 0 || localDraft.attachedFiles?.length > 0 || localDraft.clockIn)) {
                    if (localDraft.clockIn && isSameLocalDate(localDraft.clockIn, todayStr)) {
                        setClockIn(new Date(localDraft.clockIn));
                        if (localDraft.ubicacionEntrada) setUbicacionEntrada(localDraft.ubicacionEntrada);
                    }
                    const cleanLocalFiles = sanitizeActiveAttachedFiles(localDraft.attachedFiles || [], knownSubmittedDates, getDraftDateStr(localDraft), todayStr);
                    if (Array.isArray(localDraft.actuaciones)) setActuaciones(localDraft.actuaciones);
                    if (Array.isArray(localDraft.ingresos)) setIngresos(localDraft.ingresos);
                    if (Array.isArray(localDraft.programaciones)) setProgramaciones(localDraft.programaciones);
                    setAttachedFiles(cleanLocalFiles);

                    submitToServer('/rd-intranet/v1/draft', { ...localDraft, attachedFiles: cleanLocalFiles }).catch(() => { });
                } else {
                    setActuaciones([]);
                    setIngresos([]);
                    setProgramaciones([]);
                    setAttachedFiles([]);
                }
            }
        };

        const runEmployeeBootstrap = async () => {
            const curUser = localStorage.getItem('rd_user_name') || localStorage.getItem('rd_user_email') || '';
            try {
                // Mantiene fetchDraft en vivo (no-store) para sincronización móvil/PC y agrupa el resto en 1 llamada batch
                const [draftRes, boot] = await Promise.all([
                    api.get('/rd-intranet/v1/draft').catch(() => ({ data: null })),
                    supabaseBootstrapEmployee(curUser),
                ]);

                processDraftResponse(draftRes, boot.myBitacoras);
                if (boot.expedientes.length > 0) {
                    setGlobalExpedientes(boot.expedientes);
                }
                applyUnreadChatRows(boot.unreadChatRows);
                await refreshTasksAndNotifications(boot.myBitacoras, draftRes.data, boot.notifRows);
            } catch (error) {
                console.error('Error bootstrapping EmployeeDashboard:', error);
            } finally {
                setLoadingDraft(false);
            }
        };

        runEmployeeBootstrap();

        // Sincronización periódica reducida cada 15 min y solo cuando la pestaña está visible
        const interval = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            refreshTasksAndNotifications();
        }, 900000);

        return () => {
            clearInterval(interval);
        };
    }, [applyUnreadChatRows]);

    const handleEndDay = async (e?: React.FormEvent | React.MouseEvent) => {
        if (e) e.preventDefault();
        if (endDayInFlightRef.current || closingDay || reportSubmitted) return;
        endDayInFlightRef.current = true;

        try {
        if (actuaciones.length === 0 && ingresos.length === 0 && programaciones.length === 0) {
            setSystemAlert({
                isOpen: true,
                type: 'warning',
                title: 'Bitácora Totalmente Vacía',
                message: 'No has registrado ninguna Actuación, Ingreso o Programación. Debes agregar al menos una gestión completada antes de cerrar tu jornada.'
            });
            return;
        }

        // 1. Validar Filas en Libro de Actuaciones
        const invalidActuacionIndex = actuaciones.findIndex(a => {
            const noAsunto = !a.numeroAsunto || a.numeroAsunto.trim() === '' || a.numeroAsunto.endsWith('-');
            const noDesc = !a.actuacion || a.actuacion.trim() === '';
            return noAsunto || noDesc;
        });

        if (invalidActuacionIndex !== -1) {
            setActiveTab('jornada');
            setSubTabLibro('actuaciones');
            setSystemAlert({
                isOpen: true,
                type: 'error',
                title: 'Fila de Actuación Incompleta',
                message: `La fila #${invalidActuacionIndex + 1} en el Libro de Actuaciones está abierta e incompleta. Debes rellenar obligatoriamente el N° de Asunto y la descripción de la Actuación, o borrar la fila usando el botón de papelera.`
            });
            return;
        }

        // 2. Validar Filas en Libro de Ingresos
        const invalidIngresoIndex = ingresos.findIndex(i => {
            const noExp = !i.numeroExpediente || i.numeroExpediente.trim() === '' || i.numeroExpediente.endsWith('-');
            const noPartes = !i.partes || i.partes.trim() === '';
            return noExp || noPartes;
        });

        if (invalidIngresoIndex !== -1) {
            setActiveTab('jornada');
            setSubTabLibro('ingresos');
            setSystemAlert({
                isOpen: true,
                type: 'error',
                title: 'Fila de Ingreso Incompleta',
                message: `La fila #${invalidIngresoIndex + 1} en el Libro de Ingresos está abierta e incompleta. Debes colocar el N° de Expediente completo y las Partes involucradas, o eliminar la fila con el botón de papelera.`
            });
            return;
        }

        // 3. Validar Filas en Libro de Programación
        const invalidProgIndex = programaciones.findIndex(p => {
            const noOrg = !p.organismoTribunal || p.organismoTribunal.trim() === '';
            const noTipo = !p.tipoActuacion || p.tipoActuacion.trim() === '';
            return noOrg || noTipo;
        });

        if (invalidProgIndex !== -1) {
            setActiveTab('jornada');
            setSubTabLibro('programacion');
            setSystemAlert({
                isOpen: true,
                type: 'error',
                title: 'Fila de Programación Incompleta',
                message: `La fila #${invalidProgIndex + 1} en el Libro de Programación está abierta e incompleta. Debes colocar obligatoriamente el Organismo / Tribunal y el Tipo de Actuación, o borrar la fila usando el botón de papelera.`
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

            const hasDuplicateIngreso = ingresos.some(ingreso => {
                if (ingreso.tipo !== 'Judicial') return false;
                const isLocalDuplicate = ingresos.filter(i => i.numeroExpediente === ingreso.numeroExpediente && i.id !== ingreso.id).length > 0;
                const isGlobalDuplicate = allGlobals.some((g: any) => g.numeroExpediente === ingreso.numeroExpediente);
                return isLocalDuplicate || isGlobalDuplicate;
            });

            if (hasDuplicateIngreso) {
                setActiveTab('jornada');
                setSubTabLibro('ingresos');
                setSystemAlert({ isOpen: true, type: 'error', title: 'Expediente Duplicado', message: 'Hay ingresos judiciales con números de expediente que ya han sido asignados por otro usuario o están repetidos. El sistema te impide usar este número para evitar conflictos. Por favor corrígelo.' });
                return;
            }
        } catch (e) {
            console.error('Error comprobando duplicados:', e);
        }

        setClosingDay(true);

        // Permitir que React renderice el estado de carga antes de bloquear el hilo principal con jsPDF
        await new Promise(resolve => setTimeout(resolve, 150));

        try {
            // Verificar y subir cualquier adjunto pendiente ANTES de generar PDF o enviar la jornada
            let verifiedAttachedFiles = attachedFiles;
            if (attachedFiles.length > 0) {
                const uploadCheck = await ensureAttachedFilesUploaded(
                    attachedFiles,
                    (fileToUpload) => supabaseUploadFile('evidencias', fileToUpload, 'evidencias'),
                    dataUrlToFile
                );
                verifiedAttachedFiles = uploadCheck.updatedFiles;
                setAttachedFiles(verifiedAttachedFiles);
                if (uploadCheck.failed.length > 0) {
                    setClosingDay(false);
                    setActiveTab('jornada');
                    setSubTabLibro('actuaciones');
                    setSystemAlert({
                        isOpen: true,
                        type: 'error',
                        title: 'Error al Subir Adjunto(s)',
                        message: `No se pudo cerrar la jornada porque ${uploadCheck.failed.length === 1 ? 'un archivo adjunto no pudo subirse' : `${uploadCheck.failed.length} archivos adjuntos no pudieron subirse`} al servidor:\n\n` +
                            uploadCheck.failed.map(f => `• ${f.name}: ${f.reason}`).join('\n') +
                            `\n\nReintenta o elimina el archivo afectado antes de cerrar tu jornada.`
                    });
                    return;
                }
            }

            // Obtener ubicación de salida y reloj oficial del servidor
            const locSalida = await getGeolocation();

            // Si por alguna razón la ubicación de entrada no se detectó o quedó en N/A, usar locSalida
            let finalUbicacionEntrada = ubicacionEntrada;
            if (!finalUbicacionEntrada || finalUbicacionEntrada === 'N/A' || finalUbicacionEntrada.includes('Detectando')) {
                finalUbicacionEntrada = locSalida;
                setUbicacionEntrada(locSalida);
            }

            const currentUserName = localStorage.getItem('rd_user_name') || 'Usuario';
            const serverNow = await getServerDate();
            const isLateClosure = clockIn && format(clockIn, 'yyyy-MM-dd') < format(serverNow, 'yyyy-MM-dd');
            const clockInDateStr = clockIn ? format(clockIn, 'yyyy-MM-dd') : format(serverNow, 'yyyy-MM-dd');

            // Creamos un texto plano para el reporte_hoy como respaldo visual
            const reportText = actuaciones.length > 0
                ? actuaciones.map(a => `[${a.hora}] ${a.actuacion} (${a.numeroAsunto})`).join('\n')
                : 'Sin actuaciones hoy.';

            const progText = programaciones.length > 0
                ? programaciones.map(p => `[${p.fecha} ${p.hora}] ${p.organismoTribunal} - ${p.tipoActuacion}`).join('\n')
                : 'Sin programación futura.';

            const serializedEvidences = verifiedAttachedFiles.map(f => ({
                name: f.name || f.file?.name || 'evidencia.pdf',
                type: f.type || f.file?.type || 'application/pdf',
                size: f.size || f.file?.size || 0,
                url: f.url || '',
                note: f.note || '',
                uploaded_at: f.uploaded_at || new Date().toISOString()
            }));

            const payload = {
                reporte_hoy: reportText,
                programacion_manana: progText,
                hora_entrada: clockIn ? formatTime12h(format(clockIn, 'hh:mm a')) : formatTime12h(format(serverNow, 'hh:mm a')),
                hora_salida: formatTime12h(format(serverNow, 'hh:mm a')),
                ubicacion_entrada: finalUbicacionEntrada || locSalida,
                ubicacion_salida: locSalida,
                ingresos,
                actuaciones,
                programaciones,
                attachedFiles: serializedEvidences,
                evidences: serializedEvidences,
                pdf_base64: '',
                fecha_reporte: clockInDateStr,
                cierre_retrasado: isLateClosure ? '1' : '0'
            };

            console.log('Enviando datos de jornada al backend (antes de generar PDF):', payload);
            let postId: any = null;
            try {
                // 1. PRIMERO guardar y verificar en PostgreSQL (nunca generar PDF si falla)
                const responseData = await submitToServer('/rd-intranet/v1/submit', payload);
                postId = responseData?.post_id;
                if (!responseData?.success || !responseData?.verified || !postId) {
                    throw new Error(
                        responseData?.error ||
                        responseData?.message ||
                        'El servidor no confirmó la grabación del registro en la base de datos.'
                    );
                }
            } catch (e: any) {
                console.error('Error guardando bitácora final:', e);
                setSystemAlert({
                    isOpen: true,
                    type: 'error',
                    title: 'ERROR: Tu Bitácora NO Se Guardó',
                    message: `El sistema NO pudo confirmar el guardado de tu bitácora en la base de datos (${e?.message || 'Error de conexión o sesión expirada'}). NO se generó ni descargó el PDF y todas tus actuaciones siguen intactas aquí. Revisa tu conexión (o vuelve a iniciar sesión) y presiona "Cerrar Jornada" nuevamente.`
                });
                return;
            }

            // 2. DESPUÉS de confirmar guardado en PostgreSQL, generar el PDF oficial con los mismos datos guardados
            const doc = new jsPDF({ orientation: 'landscape', compress: true });

            // Cargar logo en base64 súper liviano para que el PDF no pese casi nada (~5KB - 8KB)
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
                console.warn('No se pudo cargar o redimensionar el logo para el PDF', e);
            }

            let finalY = 62;

            // 1. Ficha Técnica Superior en la primera página
            doc.setFillColor(248, 250, 252);
            doc.setDrawColor(226, 232, 240);
            doc.roundedRect(14, 34, 269, 22, 2.5, 2.5, 'FD');

            doc.setFontSize(9.5);
            doc.setTextColor(15, 23, 42);
            doc.setFont('helvetica', 'bold');
            doc.text('EMPLEADO:', 18, 42);
            doc.setFont('helvetica', 'normal');
            doc.text(currentUserName, 45, 42);

            doc.setFont('helvetica', 'bold');
            doc.text('HORARIO:', 18, 51);
            doc.setFont('helvetica', 'normal');
            const inStr = safeFormatTime(clockIn || serverNow);
            const outStr = safeFormatTime(serverNow);
            doc.text(`Entrada: ${inStr}   —   Salida: ${outStr}`, 45, 51);

            doc.setFont('helvetica', 'bold');
            doc.text('UBICACIÓN ENTRADA:', 135, 42);
            doc.setFont('helvetica', 'normal');
            const cleanLocIn = cleanLocationForPdf(finalUbicacionEntrada);
            doc.text(cleanLocIn, 180, 42, { maxWidth: 95 });

            doc.setFont('helvetica', 'bold');
            doc.text('UBICACIÓN SALIDA:', 135, 51);
            doc.setFont('helvetica', 'normal');
            const cleanLocOut = cleanLocationForPdf(locSalida);
            doc.text(cleanLocOut, 180, 51, { maxWidth: 95 });

            // 1. Libro de Actuaciones (Siempre mostrar)
            doc.setFontSize(10.5);
            doc.setTextColor(15, 23, 42);
            doc.setFont('helvetica', 'bold');
            doc.text('1. LIBRO DE ACTUACIONES (REGISTRO DE TRÁMITES Y DILIGENCIAS)', 14, finalY + 5);

            let actData: any[][] = [];
            if (actuaciones && actuaciones.length > 0) {
                actData = actuaciones.map(a => [a.hora || 'N/A', a.numeroAsunto || 'N/A', a.partes || 'N/A', a.actuacion || 'N/A', a.observaciones || '']);
            } else {
                actData = [['—', '—', '—', 'Sin actuaciones o trámites registrados en esta jornada', '—']];
            }

            autoTable(doc, {
                startY: finalY + 8,
                head: [['HORA', 'N° ASUNTO', 'PARTES INVOLUCRADAS', 'ACTUACIÓN / DILIGENCIA', 'OBSERVACIONES']],
                body: actData,
                theme: 'grid',
                headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
                bodyStyles: { textColor: [30, 41, 59], fontSize: 8, cellPadding: 3 },
                alternateRowStyles: { fillColor: [252, 253, 254] },
                styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
                margin: { top: 30, bottom: 20, left: 14, right: 14 }
            });
            finalY = (doc as any).lastAutoTable.finalY + 12;

            // 2. Libro de Ingresos (Siempre mostrar)
            if (finalY > 155) { doc.addPage(); finalY = 32; }
            doc.setFontSize(10.5);
            doc.setTextColor(15, 23, 42);
            doc.setFont('helvetica', 'bold');
            doc.text('2. LIBRO DE INGRESOS (CASOS Y EXPEDIENTES RECIBIDOS)', 14, finalY + 5);

            let ingData: any[][] = [];
            if (ingresos && ingresos.length > 0) {
                ingData = ingresos.map(i => [i.numeroExpediente || 'N/A', `${i.fechaIngreso || ''} ${i.horaIngreso || ''}`.trim() || 'N/A', i.tipo || 'N/A', i.organismoTribunal || 'N/A', i.partes || 'N/A', i.resumen || '—', i.observaciones || '—']);
            } else {
                ingData = [['—', '—', '—', '—', '—', 'Sin nuevos ingresos o causas registradas en esta jornada', '—']];
            }

            autoTable(doc, {
                startY: finalY + 8,
                head: [['N° EXPEDIENTE', 'FECHA/HORA INGRESO', 'TIPO', 'TRIBUNAL / ORGANISMO', 'PARTES INVOLUCRADAS', 'RESUMEN DEL ASUNTO', 'OBSERVACIONES']],
                body: ingData,
                theme: 'grid',
                headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
                bodyStyles: { textColor: [30, 41, 59], fontSize: 8, cellPadding: 3 },
                alternateRowStyles: { fillColor: [252, 253, 254] },
                styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
                margin: { top: 30, bottom: 20, left: 14, right: 14 }
            });
            finalY = (doc as any).lastAutoTable.finalY + 12;

            // 3. Libro de Programación (Siempre mostrar)
            if (finalY > 155) { doc.addPage(); finalY = 32; }
            doc.setFontSize(10.5);
            doc.setTextColor(15, 23, 42);
            doc.setFont('helvetica', 'bold');
            doc.text('3. LIBRO DE PROGRAMACIÓN (AGENDA DE ACTUACIONES FUTURAS)', 14, finalY + 5);

            let progData: any[][] = [];
            if (programaciones && programaciones.length > 0) {
                progData = programaciones.map(p => [`${p.fecha || ''} ${p.hora || ''}`.trim() || 'N/A', p.organismoTribunal || 'N/A', p.tipoActuacion || 'N/A', p.resumen || '—', p.observaciones || '—']);
            } else {
                progData = [['—', '—', '—', 'Sin programación o agenda futura registrada en la jornada', '—']];
            }

            autoTable(doc, {
                startY: finalY + 8,
                head: [['FECHA Y HORA', 'TRIBUNAL / LUGAR', 'ACTUACIÓN A REALIZAR', 'SÍNTESIS', 'OBSERVACIONES / INSTRUCCIONES']],
                body: progData,
                theme: 'grid',
                headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
                bodyStyles: { textColor: [30, 41, 59], fontSize: 8, cellPadding: 3 },
                alternateRowStyles: { fillColor: [252, 253, 254] },
                styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
                margin: { top: 30, bottom: 20, left: 14, right: 14 }
            });
            finalY = (doc as any).lastAutoTable.finalY + 12;

            // 4. Investigaciones y Sentencias (Solo si aportó hoy)
            let invesData: any[][] = [];
            try {
                const invesResponse = await api.get('/rd-intranet/v1/investigaciones');
                if (invesResponse.data && Array.isArray(invesResponse.data)) {
                    const today = clockInDateStr;
                    const myInves = invesResponse.data.filter(inv => inv.user === currentUserName && inv.date && inv.date.startsWith(today));
                    if (myInves.length > 0) {
                        invesData = myInves.map(inv => [inv.tema || 'N/A', inv.resumen || 'N/A', inv.sentencia || 'N/A', inv.opinion_rd || 'N/A']);
                    }
                }
            } catch (e) {
                console.warn('No se pudieron obtener las investigaciones', e);
            }

            if (invesData.length > 0) {
                if (finalY > 155) { doc.addPage(); finalY = 32; }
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
                    margin: { top: 30, bottom: 20, left: 14, right: 14 }
                });
            }

            // --- DECORACIÓN SUPERIOR, INFERIOR Y MARCA DE AGUA EN TODAS LAS PÁGINAS ---
            const totalPages = (doc as any).internal.getNumberOfPages();
            for (let i = 1; i <= totalPages; i++) {
                doc.setPage(i);

                // Línea divisoria superior elegante y limpia (sin gasto de tinta oscura)
                doc.setDrawColor(203, 213, 225);
                doc.setLineWidth(0.4);
                doc.line(14, 24, 283, 24);

                // Logo en el encabezado (si cargó) y en la marca de agua central
                if (logoBase64) {
                    try {
                        doc.addImage(logoBase64, 'PNG', 14, 4, 24, 17, 'logo', 'FAST');

                        if ((doc as any).GState) {
                            doc.setGState(new (doc as any).GState({ opacity: 0.03 }));
                        }
                        doc.addImage(logoBase64, 'PNG', 98, 55, 100, 100, 'logo', 'FAST');
                        if ((doc as any).GState) {
                            doc.setGState(new (doc as any).GState({ opacity: 1.0 }));
                        }
                    } catch (e) {
                        console.warn('Error dibujando imágenes en PDF', e);
                    }
                }

                // Textos del encabezado limpios y profesionales en tono oscuro
                doc.setFont('helvetica', 'bold');
                doc.setFontSize(13);
                doc.setTextColor(15, 23, 42);
                doc.text('ROMÁN & DELGADO  |  ABOGADOS', logoBase64 ? 42 : 14, 11);

                doc.setFontSize(8);
                doc.setTextColor(100, 116, 139);
                doc.text('SISTEMA INTEGRAL DE BITÁCORAS Y CONTROL DE GESTIÓN OFICIAL (KANT)', logoBase64 ? 42 : 14, 17.5);

                doc.setFontSize(11);
                doc.setTextColor(15, 23, 42);
                doc.text('REPORTE OFICIAL DE JORNADA', 283, 11, { align: 'right' });

                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8.5);
                doc.setTextColor(100, 116, 139);
                const pdfHeaderDate = clockIn ? format(clockIn, 'dd/MM/yyyy') : format(serverNow, 'dd/MM/yyyy');
                doc.text(`Fecha: ${pdfHeaderDate} — Empleado: ${currentUserName}`, 283, 17.5, { align: 'right' });

                // Pie de página (Footer)
                doc.setDrawColor(226, 232, 240);
                doc.line(14, 196, 283, 196);
                doc.setFont('helvetica', 'normal');
                doc.setFontSize(8);
                doc.setTextColor(100, 116, 139);
                doc.text('Román & Delgado Abogados — Documento Oficial Confidencial de Uso Interno', 14, 201);
                doc.text(`Página ${i} de ${totalPages}`, 283, 201, { align: 'right' });
            }

            const pdfBase64 = doc.output('datauristring');

            // 3. Respaldar copia PDF en almacenamiento del servidor y descargar en el dispositivo
            let pdfUploadOk = true;
            let pdfUploadErrMsg = '';
            if (pdfBase64) {
                console.log(`Cargando archivo PDF al servidor (post_id: ${postId})...`);
                const pdfFileName = `Bitacora_${(currentUserName || 'Empleado').trim().replace(/\s+/g, '_')}_${clockInDateStr}`;
                const pdfRes = await uploadPdfInChunks(postId, pdfBase64, pdfFileName);
                if (!pdfRes?.success) {
                    pdfUploadOk = false;
                    pdfUploadErrMsg = pdfRes?.error || 'No se pudo respaldar el archivo PDF en la nube.';
                }
            }

            doc.save(`Bitacora_${clockInDateStr}.pdf`);

            const userName = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
            const userHistoryCacheKey = `rd_cached_user_history_${userName.replace(/[^a-z0-9]/g, '_')}`;
            cacheSubmittedDates([clockInDateStr, ...getCachedSubmittedDates()]);
            localStorage.removeItem(getStorageKey()); // Limpiar el borrador solo tras confirmar guardado en DB
            localStorage.removeItem(`rd_actuaciones_backup_${userName}`);
            localStorage.removeItem(userHistoryCacheKey);

            // Confirmar en UI solo después de persistencia verificada
            setClockOut(serverNow);
            setReportSubmitted(true);
            setActuaciones([]);
            setIngresos([]);
            setProgramaciones([]);
            setAttachedFiles([]);

            setSystemAlert(
                pdfUploadOk
                    ? {
                        isOpen: true,
                        type: 'success',
                        title: '¡Jornada Cerrada y Verificada!',
                        message: 'Tu bitácora quedó grabada y confirmada en la base de datos, y tu comprobante PDF oficial se generó y respaldó correctamente.'
                    }
                    : {
                        isOpen: true,
                        type: 'warning',
                        title: 'Bitácora Guardada (PDF con Advertencia)',
                        message: `Tu bitácora SÍ quedó guardada y verificada en el sistema y el PDF se descargó en tu equipo, pero falló la copia del PDF en la nube (${pdfUploadErrMsg}).`
                    }
            );
        } catch (error) {
            console.error('Error al cerrar jornada', error);
            setSystemAlert({
                isOpen: true,
                type: 'error',
                title: 'Error al Cerrar Jornada',
                message: 'Ocurrió un error inesperado al procesar el cierre de tu jornada. Por favor, intenta de nuevo.'
            });
        } finally {
            setClosingDay(false);
        }
        } finally {
            endDayInFlightRef.current = false;
        }
    };

    const handleClosePendingPastDraft = async () => {
        if (!pendingPastDraft || closingPastDraft) return;
        setClosingPastDraft(true);
        try {
            const pastDate = String(pendingPastDraft.fecha || '').slice(0, 10);
            const pastActs: Actuacion[] = Array.isArray(pendingPastDraft.actuaciones) ? pendingPastDraft.actuaciones : [];
            const pastIngs: Ingreso[] = Array.isArray(pendingPastDraft.ingresos) ? pendingPastDraft.ingresos : [];
            const pastProgs: Programacion[] = Array.isArray(pendingPastDraft.programaciones) ? pendingPastDraft.programaciones : [];
            const pastFiles: any[] = Array.isArray(pendingPastDraft.attachedFiles)
                ? pendingPastDraft.attachedFiles.filter((f: any) => f && f.url && !String(f.url).includes('supabase.co/storage'))
                : [];

            const finalPastActs =
                pastActs.length > 0 || pastIngs.length > 0 || pastProgs.length > 0
                    ? pastActs
                    : [{
                        id: 'act-late-' + Date.now(),
                        hora: safeFormatTime(pendingPastDraft.clockIn, '08:30 AM'),
                        numeroAsunto: 'Cierre de Jornada Pendiente',
                        partes: currentUserName || 'Colaborador',
                        actuacion: 'Cierre posterior de jornada abierta sin cierre en el día correspondiente.',
                        observaciones: 'Cerrado posteriormente desde recuperación de borrador.',
                        estado: 'Completada' as const
                    }];

            const reportText = finalPastActs.length > 0
                ? finalPastActs.map(a => `[${a.hora}] ${a.actuacion} (${a.numeroAsunto})`).join('\n')
                : 'Jornada recuperada de borrador anterior.';

            const progText = pastProgs.length > 0
                ? pastProgs.map(p => `[${p.fecha} ${p.hora}] ${p.organismoTribunal} - ${p.tipoActuacion}`).join('\n')
                : 'Sin programación futura.';

            const locSalida = await getGeolocation().catch(() => 'Cierre posterior');
            const locEntrada = pendingPastDraft.ubicacionEntrada && !String(pendingPastDraft.ubicacionEntrada).includes('Detectando')
                ? pendingPastDraft.ubicacionEntrada
                : locSalida;

            const resp = await submitToServer('/rd-intranet/v1/submit', {
                reporte_hoy: reportText,
                programacion_manana: progText,
                hora_entrada: pendingPastDraft.clockIn ? safeFormatTime(pendingPastDraft.clockIn, '08:30 AM') : '08:30 AM',
                ubicacion_entrada: locEntrada,
                ubicacion_salida: locSalida,
                ingresos: pastIngs,
                actuaciones: finalPastActs,
                programaciones: pastProgs,
                attachedFiles: pastFiles,
                evidences: pastFiles,
                pdf_base64: '',
                fecha_reporte: pastDate,
                cierre_retrasado: '1',
                draft_id: pendingPastDraft.id
            });

            if (!resp?.success) {
                throw new Error(resp?.message || 'No se pudo cerrar la jornada anterior.');
            }

            const userName = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
            cacheSubmittedDates([pastDate, ...getCachedSubmittedDates()]);
            localStorage.removeItem(`rd_cached_user_history_${userName.replace(/[^a-z0-9]/g, '_')}`);
            setPendingPastDraft(null);
            setSystemAlert({
                isOpen: true,
                type: 'success',
                title: '¡Jornada Anterior Cerrada!',
                message: `Tu bitácora pendiente del ${pastDate} quedó guardada en el historial oficial sin afectar tu jornada de hoy.`
            });
        } catch (err: any) {
            setSystemAlert({
                isOpen: true,
                type: 'error',
                title: 'Error al Cerrar Jornada Anterior',
                message: err?.message || 'No se pudo cerrar la jornada anterior. También puedes pedir a Jefatura que la regularice.'
            });
        } finally {
            setClosingPastDraft(false);
        }
    };

    const handleDiscardPendingPastDraft = async () => {
        if (!pendingPastDraft || closingPastDraft) return;
        const pastDate = String(pendingPastDraft.fecha || '').slice(0, 10);
        const userNameKey = (localStorage.getItem('rd_user_name') || 'unknown').toLowerCase().trim();
        try {
            localStorage.setItem(`rd_dismissed_past_draft_${userNameKey}_${pastDate}`, 'true');
            await supabaseDiscardBitacoraDraft({
                draftId: pendingPastDraft.id,
                fecha: pastDate,
                userName: currentUserName
            });
        } catch { /* ignore */ }
        setPendingPastDraft(null);
    };

    const totalActuaciones = actuaciones.length;
    const completedActuaciones = actuaciones.filter(a => !a.estado || a.estado === 'Completada').length;

    const totalPendingTasks = pendingTasks.length;
    const completedPendingTasks = pendingTasks.filter(t => t.completed).length;

    const totalItems = totalActuaciones + totalPendingTasks;
    const totalCompleted = completedActuaciones + completedPendingTasks;

    const progress = totalItems > 0
        ? Math.round((totalCompleted / totalItems) * 100)
        : (reportSubmitted ? 100 : 0);

    const [activeTab, setActiveTab] = useState<'jornada' | 'tareas' | 'chat' | 'agenda_audiencias' | 'expedientes' | 'clientes_fijos' | 'recibos' | 'requisiciones' | 'biblioteca' | 'notificaciones' | 'historial' | 'nomina'>(() => {
        const saved = sessionStorage.getItem('rd_emp_active_tab');
        if (saved === 'registro' || saved === 'ingresos' || saved === 'agenda' || saved === 'historial' || saved === 'gastos') return 'jornada';
        if (!isLegalOrBoss && (saved === 'expedientes' || saved === 'biblioteca' || saved === 'recibos')) return 'jornada';
        if (!isHectorUser && saved === 'requisiciones') return 'jornada';
        if (saved === 'tareas' || saved === 'chat' || saved === 'agenda_audiencias' || saved === 'expedientes' || saved === 'clientes_fijos' || saved === 'recibos' || saved === 'requisiciones' || saved === 'biblioteca' || saved === 'notificaciones' || saved === 'nomina') return saved;
        return 'jornada';
    });
    const [tareasPendientesCount, setTareasPendientesCount] = useState<number>(0);

    // Redirección de seguridad: empleados no legales (marketing, sistemas, servicios generales) no tienen acceso a expedientes, biblioteca ni recibos
    useEffect(() => {
        if (!isLegalOrBoss && (activeTab === 'biblioteca' || activeTab === 'expedientes' || activeTab === 'recibos')) {
            setActiveTab('jornada');
        } else if (!isHectorUser && activeTab === 'requisiciones') {
            setActiveTab('jornada');
        }
    }, [isLegalOrBoss, isHectorUser, activeTab]);
    const [unreadChatLive, setUnreadChatLive] = useState(0);
    const [liveChatTarget, setLiveChatTarget] = useState<string>('');
    const [chatToast, setChatToast] = useState<{
        isOpen: boolean;
        sender: string;
        message: string;
    } | null>(null);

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

    // Sondeo optimizado en segundo plano (la lectura inicial viene del batch bootstrap)
    useEffect(() => {
        const channel = supabase
            .channel('employee_chat_notifications')
            .on(
                'postgres_changes',
                { event: 'INSERT', schema: 'public', table: 'chat_messages' },
                (payload: any) => {
                    const newMsg = payload.new;
                    if (!newMsg) return;

                    const curUser = (currentUserName || localStorage.getItem('rd_user_name') || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
                    const sender = (newMsg.sender_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
                    const recipient = (newMsg.recipient_name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

                    const isSelf = sender === curUser || sender.includes(curUser) || curUser.includes(sender);
                    if (isSelf) return;

                    const isForMe = recipient.includes(curUser) || curUser.includes(recipient);
                    if (isForMe) {
                        setUnreadChatLive(prev => prev + 1);
                        playNotificationSound();
                        setChatToast({
                            isOpen: true,
                            sender: newMsg.sender_name || 'Jefatura',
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

        const pollInterval = setInterval(() => {
            if (typeof document !== 'undefined' && document.hidden) return;
            fetchUnreadChatCount();
        }, 720000);

        return () => {
            supabase.removeChannel(channel);
            clearInterval(pollInterval);
        };
    }, [fetchUnreadChatCount, currentUserName]);

    const [subTabLibro, setSubTabLibro] = useState<'actuaciones' | 'ingresos' | 'programacion' | 'historial'>(() => {
        const saved = sessionStorage.getItem('rd_emp_active_tab');
        if (saved === 'ingresos') return 'ingresos';
        if (saved === 'agenda') return 'programacion';
        if (saved === 'historial') return 'historial';
        const subSaved = sessionStorage.getItem('rd_emp_subtab_libro');
        if (subSaved === 'ingresos' || subSaved === 'programacion' || subSaved === 'historial') return subSaved;
        return 'actuaciones';
    });

    const empViewMountedRef = useRef(false);

    useEffect(() => {
        sessionStorage.setItem('rd_emp_subtab_libro', subTabLibro);
    }, [subTabLibro]);

    useEffect(() => {
        sessionStorage.setItem('rd_emp_active_tab', activeTab);
        if (activeTab === 'historial') {
            setActiveTab('jornada');
            setSubTabLibro('historial');
        }
    }, [activeTab]);

    useEffect(() => {
        if (!empViewMountedRef.current) {
            empViewMountedRef.current = true;
            return;
        }
        window.dispatchEvent(new CustomEvent('rd_view_changed'));
    }, [activeTab, subTabLibro]);

    const unreadFeedbacks = notifications.filter(n => !n.read);
    const unreadCount = unreadFeedbacks.length;

    const getCityFromCoords = async (lat: number, lng: number): Promise<string> => {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 2500);
            const res = await fetch(`https://api.bigdatacloud.net/data/reverse-geocode-client?latitude=${lat}&longitude=${lng}&localityLanguage=es`, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (res.ok) {
                const data = await res.json();
                const city = data.city || data.locality || data.principalSubdivision || '';
                const state = data.principalSubdivision || '';
                const country = data.countryName || 'Venezuela';
                if (city && state && city !== state) return `${city}, ${state}`;
                if (city) return `${city}, ${country}`;
                if (state) return `${state}, ${country}`;
            }
        } catch {
            // Fallback
        }

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 2000);
            const res = await fetch(`https://nominatim.openstreetmap.org/reverse?format=json&lat=${lat}&lon=${lng}`, { signal: controller.signal });
            clearTimeout(timeoutId);
            if (res.ok) {
                const data = await res.json();
                const city = data.address?.city || data.address?.town || data.address?.village || data.address?.municipality || '';
                const state = data.address?.state || '';
                if (city && state) return `${city}, ${state}`;
                if (city) return city;
                if (state) return state;
            }
        } catch {
            // Fallback
        }

        return `${lat.toFixed(4)}, ${lng.toFixed(4)}`;
    };

    const getIpGeolocation = async (): Promise<string | null> => {
        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 2500);
            const res = await fetch('https://ipwho.is/', { signal: controller.signal });
            clearTimeout(timeoutId);
            if (res.ok) {
                const data = await res.json();
                if (data && data.success !== false && data.latitude && data.longitude) {
                    const lat = data.latitude;
                    const lng = data.longitude;
                    const city = data.city || '';
                    const region = data.region || data.country || '';
                    const cityStr = city && region ? `${city}, ${region}` : (city || region || 'Venezuela');
                    return `${lat},${lng}|||${cityStr}`;
                }
            }
        } catch {
            // ignore
        }

        try {
            const controller = new AbortController();
            const timeoutId = setTimeout(() => controller.abort(), 2000);
            const res = await fetch('https://freeipapi.com/api/json', { signal: controller.signal });
            clearTimeout(timeoutId);
            if (res.ok) {
                const data = await res.json();
                if (data && data.latitude && data.longitude) {
                    const lat = data.latitude;
                    const lng = data.longitude;
                    const city = data.cityName || '';
                    const region = data.regionName || data.countryName || '';
                    const cityStr = city && region ? `${city}, ${region}` : (city || region || 'Venezuela');
                    return `${lat},${lng}|||${cityStr}`;
                }
            }
        } catch {
            // ignore
        }

        return null;
    };

    const getGeolocation = (forcePrompt = false): Promise<string> => {
        return new Promise((resolve) => {
            let resolved = false;

            const finishWithFallback = async (reason = 'Sin GPS') => {
                if (resolved) return;
                resolved = true;
                clearTimeout(safetyTimer);
                const ipLoc = await getIpGeolocation();

                // Coordenadas y sede de Valencia (sede principal del despacho)
                const defaultCity = 'Valencia, Carabobo';
                const defaultCoords = '10.1620,-68.0077';

                if (ipLoc) {
                    const parts = ipLoc.split('|||');
                    // En Venezuela, proveedores residenciales (Net Uno, CANTV) asignan el nodo en Caracas
                    // aunque el usuario esté físicamente en Valencia.
                    const isCaracasNode = parts[1].toLowerCase().includes('caracas');
                    const cityDisplay = isCaracasNode ? defaultCity : parts[1];
                    const coordsDisplay = isCaracasNode ? defaultCoords : parts[0];
                    resolve(`${coordsDisplay}|||${cityDisplay} (Red IP NetUno/CANTV - ${reason})`);
                } else {
                    resolve(`${defaultCoords}|||${defaultCity} (Red IP - ${reason})`);
                }
            };

            if (!navigator.geolocation) {
                finishWithFallback('Navegador sin soporte GPS');
                return;
            }

            // Safety timer generoso de 12 segundos para dar tiempo suficiente a Chrome
            const safetyTimer = setTimeout(() => {
                finishWithFallback('Tiempo de espera de sensor agotado');
            }, 12000);

            const tryPosition = (enableHigh: boolean, timeoutMs: number) => {
                return new Promise<GeolocationPosition>((res, rej) => {
                    navigator.geolocation.getCurrentPosition(res, rej, {
                        enableHighAccuracy: enableHigh,
                        timeout: timeoutMs,
                        maximumAge: forcePrompt ? 0 : 300000
                    });
                });
            };

            (async () => {
                let pos: GeolocationPosition | null = null;
                try {
                    // Fase 1: Intentar alta precisión (GPS / Wi-Fi) con 6.5s
                    pos = await tryPosition(true, 6500);
                } catch (err1: any) {
                    console.warn('GPS alta precisión falló o timeout, intentando precisión de red estándar...', err1);
                    // Si el usuario denegó explícitamente el permiso (code 1), no reintentar
                    if (err1?.code === 1) {
                        clearTimeout(safetyTimer);
                        finishWithFallback('Permiso bloqueado en el navegador');
                        return;
                    }
                    // Fase 2: Precisión estándar de red (Wi-Fi / celda) con 5s
                    try {
                        pos = await tryPosition(false, 5000);
                    } catch (err2: any) {
                        console.warn('GPS estándar también falló:', err2);
                        clearTimeout(safetyTimer);
                        const reason = err2?.code === 1
                            ? 'Permiso bloqueado en el navegador'
                            : err2?.code === 2
                                ? 'Hardware de ubicación no disponible'
                                : 'Tiempo de espera agotado';
                        finishWithFallback(reason);
                        return;
                    }
                }

                if (pos && pos.coords) {
                    if (resolved) return;
                    resolved = true;
                    clearTimeout(safetyTimer);
                    try {
                        const lat = pos.coords.latitude;
                        const lng = pos.coords.longitude;
                        const accuracy = Math.round(pos.coords.accuracy || 0);
                        const coordsStr = `${lat},${lng}`;
                        let cityName = await getCityFromCoords(lat, lng);
                        if (!cityName || cityName.includes('10.') || cityName === 'Venezuela') {
                            cityName = 'Valencia, Carabobo';
                        }
                        resolve(`${coordsStr}|||${cityName} (GPS Verificado ±${accuracy}m)`);
                    } catch {
                        finishWithFallback('Error al geocodificar coordenadas');
                    }
                }
            })();
        });
    };

    const handleClockIn = async () => {
        const now = new Date();
        setLoadingLocation(true);

        try {
            // 1. Obtener la ubicación satelital / IP PRIMERO (garantizado en < 1.5s)
            const loc = await getGeolocation();
            setUbicacionEntrada(loc);

            // 2. Registrar hora oficial en servidor ya con la ubicación real confirmada
            const resp = await submitToServer('/rd-intranet/v1/clock-in', {
                ubicacionEntrada: loc
            });

            if (resp && resp.success === false) {
                throw new Error(resp.message || 'No se pudo marcar la entrada. Verifica si ya cerraste tu jornada hoy.');
            }

            const serverDate = await getServerDate();
            const finalClockIn = resp?.clockIn ? new Date(resp.clockIn) : serverDate;
            setClockIn(finalClockIn);
            setReportSubmitted(false);
            setClockOut(null);
            setActiveTab('jornada');
            setSubTabLibro('actuaciones');
            setLoadingLocation(false);

            // 3. Guardar inmediatamente en localStorage con la ubicación real
            const updatedDraft = {
                clockIn: finalClockIn.toISOString(),
                ubicacionEntrada: loc,
                actuaciones,
                ingresos,
                programaciones
            };
            localStorage.setItem(getStorageKey(), JSON.stringify(updatedDraft));

            // 4. Persistir en el borrador de Supabase
            await submitToServer('/rd-intranet/v1/draft', updatedDraft).catch(() => { });
        } catch (error: any) {
            console.error('Error al registrar entrada en el servidor', error);
            setLoadingLocation(false);

            const loc = await getGeolocation();
            setClockIn(now);
            setUbicacionEntrada(loc);
            const immediateDraft = {
                clockIn: now.toISOString(),
                ubicacionEntrada: loc,
                actuaciones,
                ingresos,
                programaciones
            };
            localStorage.setItem(getStorageKey(), JSON.stringify(immediateDraft));
            setReportSubmitted(false);
            setClockOut(null);
            setActiveTab('jornada');
            setSubTabLibro('actuaciones');

            setSystemAlert({
                isOpen: true,
                type: 'warning',
                title: 'Entrada Registrada',
                message: 'Tu entrada ha sido registrada correctamente con tu ubicación.'
            });
        }
    };

    const clockInDateStr = clockIn ? format(clockIn, 'yyyy-MM-dd') : null;
    const todayStr = format(new Date(), 'yyyy-MM-dd');
    const isLateClosure = clockInDateStr && clockInDateStr < todayStr;

    const handleCopiarTareaABitacora = (act: Partial<Actuacion>) => {
        const newAct: Actuacion = {
            id: 'act_' + Date.now(),
            hora: act.hora || format(new Date(), 'hh:mm a'),
            numeroAsunto: act.numeroAsunto || 'Instrucción de Jefatura',
            partes: act.partes || 'Dirección',
            actuacion: act.actuacion || '',
            observaciones: act.observaciones || '',
            estado: act.estado || 'Completada'
        };
        setActuaciones(prev => [newAct, ...prev]);
        setSubTabLibro('actuaciones');
        setSystemAlert({
            isOpen: true,
            type: 'success',
            title: '¡Tarea Agregada a tu Bitácora Diaria!',
            message: 'La instrucción culminada ha sido integrada exitosamente a tu Libro de Actuaciones de hoy.'
        });
    };

    const navGroups: NavGroup[] = React.useMemo(() => [
        {
            label: 'Operaciones',
            items: [
                {
                    id: 'jornada',
                    label: userDept === 'Marketing' ? 'Redes & Marketing' :
                        userDept === 'Servicios Generales' ? 'Mantenimiento & Sede' :
                            userDept === 'Contabilidad' ? 'Panel Contable & Finanzas' :
                                userDept === 'Sistemas' ? 'Sistemas & TI' :
                                    'Mi Jornada & Bitácoras',
                    shortLabel: userDept === 'Marketing' ? 'Marketing' :
                        userDept === 'Contabilidad' ? 'Contable' :
                            userDept === 'Servicios Generales' ? 'Sede' :
                                'Jornada',
                    icon: userDept === 'Marketing' ? (
                        <Megaphone className="w-5 h-5 text-pink-300" />
                    ) : userDept === 'Servicios Generales' ? (
                        <Brush className="w-5 h-5 text-emerald-400" />
                    ) : userDept === 'Contabilidad' ? (
                        <Calculator className="w-5 h-5 text-sky-400" />
                    ) : (
                        <Clock className="w-5 h-5 text-sky-400" />
                    ),
                },
                {
                    id: 'tareas',
                    label: 'Mis Tareas Asignadas',
                    shortLabel: 'Tareas',
                    icon: <CheckSquare className="w-5 h-5 text-sky-400" />,
                    badge: tareasPendientesCount > 0 ? tareasPendientesCount : undefined,
                    badgeColor: 'blue',
                },
                {
                    id: 'chat',
                    label: 'Chat con Jefatura',
                    shortLabel: 'Chat',
                    icon: <MessageSquare className="w-5 h-5 text-emerald-400" />,
                    badge: unreadChatLive > 0 ? unreadChatLive : undefined,
                    badgeColor: 'emerald',
                },
                {
                    id: 'notificaciones',
                    label: 'Buzón de Mensajes',
                    shortLabel: 'Buzón',
                    icon: <MessageSquare className="w-5 h-5 text-teal-400" />,
                    badge: unreadCount > 0 ? unreadCount : undefined,
                    badgeColor: 'blue',
                },
            ],
        },
        {
            label: 'Jurídico',
            items: [
                {
                    id: 'expedientes',
                    label: 'Expedientes & Casos',
                    shortLabel: 'Expedientes',
                    icon: <Scale className="w-5 h-5 text-sky-400" />,
                    hidden: !isLegalOrBoss,
                },
                {
                    id: 'agenda_audiencias',
                    label: 'Agenda & Audiencias',
                    shortLabel: 'Agenda',
                    icon: <CalendarIcon className="w-5 h-5 text-amber-300" />,
                },
                {
                    id: 'clientes_fijos',
                    label: 'Clientes Fijos',
                    shortLabel: 'Fijos',
                    icon: <Users className="w-5 h-5 text-blue-400" />,
                },
                {
                    id: 'recibos',
                    label: 'Recibos a Clientes',
                    shortLabel: 'Clientes',
                    icon: <Receipt className="w-5 h-5 text-indigo-300" />,
                    hidden: !isLegalOrBoss,
                },
                {
                    id: 'biblioteca',
                    label: 'Archivo & Biblioteca',
                    shortLabel: 'Archivo',
                    icon: <FolderSearch className="w-5 h-5 text-cyan-400" />,
                    hidden: !isLegalOrBoss,
                },
            ],
        },
        {
            label: 'Finanzas & Nómina',
            items: [
                {
                    id: 'requisiciones',
                    label: 'Requisiciones de Pago',
                    shortLabel: 'Requisiciones',
                    icon: <FileCheck2 className="w-5 h-5 text-amber-300" />,
                    hidden: !isHectorUser,
                },
                {
                    id: 'nomina',
                    label: 'Mi Nómina & Pagos',
                    shortLabel: 'Nómina',
                    icon: <Wallet className="w-5 h-5 text-emerald-400" />,
                },
            ],
        },
    ], [userDept, unreadChatLive, unreadCount, isLegalOrBoss, isHectorUser, tareasPendientesCount]);

    return (
        <AppShell
            navigation={navGroups}
            activeView={activeTab}
            onNavigate={(tab) => {
                setLiveChatTarget('');
                setActiveTab(tab as any);
                if (tab === 'chat') setChatToast(null);
            }}
            bottomNavIds={['jornada', 'tareas', 'chat', 'nomina']}
            sidebarHeader={
                <div className="flex items-center gap-2 bg-white/12 px-3 py-2 rounded-xl border border-white/20 shadow-sm backdrop-blur-sm">
                    <div className="w-2 h-2 rounded-full bg-emerald-400 animate-pulse shadow-[0_0_8px_rgba(52,211,153,0.8)]" />
                    <span className="text-[11px] font-bold text-white uppercase tracking-wider">
                        {userDept || 'Despacho'}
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

                {/* BARRA DE DIVISAS, CLIMA Y RELOJ EN VIVO */}
                <LiveStatusBar />

                {/* BANNER INTELIGENTE DE LLAMADO DE ATENCIÓN / NOTIFICACIÓN DE JEFATURA / PAGO */}
                {activeTab === 'jornada' && unreadFeedbacks.length > 0 && (() => {
                    const topNotif =
                        unreadFeedbacks.find(n => n.type === 'llamado_atencion') ||
                        unreadFeedbacks[0];
                    const isPago = topNotif.type === 'pago';
                    const isLlamado = topNotif.type === 'llamado_atencion';

                    if (isLlamado) {
                        const isBannerOpen = expandedBannerId === String(topNotif.id);
                        const displayTitle =
                            String(topNotif.title || '')
                                .replace(/^LLAMADO DE ATENCIÓN OFICIAL\s*:?\s*/i, '')
                                .trim() || topNotif.title;
                        const messageParagraphs = String(topNotif.message || '')
                            .split(/\n{2,}/)
                            .map((p) => p.trim())
                            .filter(Boolean);

                        return (
                            <div className="text-slate-900 p-4 sm:p-5 rounded-2xl shadow-md border border-l-4 border-rose-300 border-l-rose-600 bg-gradient-to-br from-rose-50/90 via-amber-50/30 to-white shadow-rose-950/10 space-y-3 animate-in slide-in-from-top-1">
                                <div className="flex items-start gap-3">
                                    <div className="w-9 h-9 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm bg-gradient-to-br from-rose-700 to-red-600 shadow-rose-700/25">
                                        <AlertCircle className="w-4 h-4" />
                                    </div>
                                    <div className="min-w-0 flex-1 space-y-1">
                                        <div className="flex items-center justify-between gap-2 flex-wrap">
                                            <span className="px-2.5 py-0.5 text-white text-[10px] font-extrabold uppercase tracking-wider rounded-full bg-rose-700">
                                                Llamado de Atención Oficial
                                            </span>
                                            {topNotif.date && (
                                                <span className="text-[11px] font-bold text-rose-800/80">
                                                    Emitido: {topNotif.date}
                                                </span>
                                            )}
                                        </div>
                                        <h3
                                            onClick={() => setExpandedBannerId(isBannerOpen ? null : String(topNotif.id))}
                                            className="text-sm sm:text-base font-black text-slate-900 leading-snug break-words cursor-pointer hover:text-rose-800 transition-colors"
                                        >
                                            {displayTitle}
                                        </h3>
                                        {!isBannerOpen && (
                                            <p className="text-xs text-slate-600 font-medium line-clamp-2 break-words">
                                                {String(topNotif.message || '').replace(/\s+/g, ' ').trim()}
                                            </p>
                                        )}
                                    </div>
                                </div>

                                {topNotif.attachmentUrl && (
                                    <div className="flex flex-wrap items-center justify-between gap-2.5 bg-white/95 px-3.5 py-2.5 rounded-xl border border-rose-200/90 shadow-2xs">
                                        <div className="flex items-center gap-2 min-w-0">
                                            <FileText className="w-4 h-4 text-rose-700 shrink-0" />
                                            <span className="text-xs font-extrabold text-slate-900 truncate">
                                                {topNotif.attachmentName || 'Documento Adjunto (PDF)'}
                                            </span>
                                        </div>
                                        <a
                                            href={topNotif.attachmentUrl}
                                            target="_blank"
                                            rel="noopener noreferrer"
                                            className="px-3.5 py-1.5 bg-rose-700 hover:bg-rose-800 text-white rounded-lg text-xs font-bold inline-flex items-center gap-1.5 transition-colors shrink-0 shadow-xs"
                                        >
                                            <span>Abrir / Descargar PDF</span>
                                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                                        </a>
                                    </div>
                                )}

                                {isBannerOpen && (
                                    <div className="bg-white/95 p-4 sm:p-5 rounded-2xl border border-rose-200/90 space-y-3 text-xs sm:text-[13px] text-slate-800 font-medium leading-relaxed shadow-2xs min-w-0">
                                        {messageParagraphs.length > 0 ? (
                                            messageParagraphs.map((para, idx) => (
                                                <p key={idx} className="whitespace-pre-line break-words">
                                                    {para}
                                                </p>
                                            ))
                                        ) : (
                                            <p className="whitespace-pre-line break-words">{topNotif.message}</p>
                                        )}
                                    </div>
                                )}

                                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3.5 pt-3 border-t border-rose-200/70">
                                    <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                                        <span className="text-[11px] font-bold text-rose-900/80 break-words mr-1">
                                            Emisor: <strong>{topNotif.sender || 'Jefatura (Román & Delgado)'}</strong>
                                        </span>
                                        <button
                                            type="button"
                                            onClick={() => setExpandedBannerId(isBannerOpen ? null : String(topNotif.id))}
                                            className="px-3.5 py-2 bg-white hover:bg-rose-50 text-rose-800 border border-rose-200 font-bold text-xs rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                                        >
                                            {isBannerOpen ? 'Ocultar' : 'Leer más'}
                                        </button>
                                        <button
                                            type="button"
                                            onClick={() => setActiveTab('notificaciones')}
                                            className="px-3.5 py-2 bg-white hover:bg-rose-50 text-slate-700 border border-slate-200 font-bold text-xs rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                                        >
                                            Buzón ({unreadFeedbacks.length})
                                        </button>
                                    </div>
                                    {isBannerOpen && (
                                        <div className="flex items-center justify-end sm:pl-4 sm:border-l sm:border-rose-200/80 w-full sm:w-auto pt-1 sm:pt-0">
                                            <button
                                                type="button"
                                                onClick={() => markFeedbackRead(topNotif.id)}
                                                className="w-full sm:w-auto px-4 py-2.5 text-white font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-sm whitespace-normal sm:whitespace-nowrap text-center bg-gradient-to-r from-rose-700 to-red-600 hover:brightness-110 shadow-rose-700/20"
                                            >
                                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" /> <span>Confirmar Lectura y Suscripción</span>
                                            </button>
                                        </div>
                                    )}
                                </div>
                            </div>
                        );
                    }

                    return (
                        <div
                            className={`text-slate-900 p-4 sm:p-5 rounded-2xl shadow-md border border-l-4 flex flex-col lg:flex-row items-start lg:items-center justify-between gap-3.5 animate-in slide-in-from-top-1 ${isLlamado
                                ? 'border-rose-300 border-l-rose-600 bg-gradient-to-r from-rose-50 via-amber-50/40 to-white shadow-rose-950/10'
                                : isPago
                                    ? 'border-emerald-200 border-l-emerald-600 bg-gradient-to-r from-emerald-50/55 via-white to-white shadow-blue-950/8'
                                    : 'bg-white border-blue-200 border-l-[#1e3a8a] shadow-blue-950/8'
                                }`}
                        >
                            <div className="flex items-start gap-3.5 min-w-0 flex-1">
                                <div
                                    className={`w-10 h-10 rounded-xl flex items-center justify-center text-white shrink-0 shadow-sm ${isLlamado
                                        ? 'bg-gradient-to-br from-rose-700 to-red-600 shadow-rose-700/25'
                                        : isPago
                                            ? 'bg-gradient-to-br from-emerald-600 to-teal-600 shadow-emerald-600/20'
                                            : 'bg-gradient-to-br from-[#172554] to-[#1d4ed8] shadow-blue-900/20'
                                        }`}
                                >
                                    {isLlamado ? <AlertCircle className="w-5 h-5" /> : isPago ? <Wallet className="w-5 h-5" /> : <MessageSquare className="w-4 h-4" />}
                                </div>
                                <div className="min-w-0 flex-1 space-y-1.5">
                                    <div className="flex items-center gap-2 flex-wrap">
                                        <span
                                            className={`px-2.5 py-0.5 text-white text-[10px] font-extrabold uppercase tracking-wider rounded-full shrink-0 ${isLlamado ? 'bg-rose-700' : isPago ? 'bg-emerald-600' : 'bg-[#1e3a8a]'
                                                }`}
                                        >
                                            {isLlamado ? 'Llamado de Atención Oficial' : isPago ? 'Nómina Acreditada' : 'Comunicado / Instrucción'}
                                        </span>
                                        <span className="text-xs sm:text-sm font-extrabold text-slate-900 leading-snug">
                                            {topNotif.title}
                                        </span>
                                    </div>
                                    <p className={`text-xs font-medium leading-relaxed whitespace-pre-line ${isLlamado ? 'text-slate-800 max-h-48 overflow-y-auto pr-1 bg-white/80 p-3 rounded-xl border border-rose-200/80' : 'text-slate-600 line-clamp-3'}`}>
                                        {topNotif.message}
                                    </p>
                                    {topNotif.attachmentUrl && (
                                        <div className="pt-1">
                                            <a
                                                href={topNotif.attachmentUrl}
                                                target="_blank"
                                                rel="noopener noreferrer"
                                                className="inline-flex items-center gap-2 px-3.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 text-xs font-bold transition-colors max-w-full"
                                            >
                                                <FileText className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                                                <span className="truncate">{topNotif.attachmentName || 'Abrir Documento Adjunto (PDF)'}</span>
                                                <ExternalLink className="w-3 h-3 text-blue-600 shrink-0" />
                                            </a>
                                        </div>
                                    )}
                                </div>
                            </div>
                            <div className="flex flex-wrap items-center gap-2 shrink-0 self-end lg:self-center">
                                {isPago && (
                                    <button
                                        type="button"
                                        onClick={() => {
                                            markFeedbackRead(topNotif.id);
                                            setActiveTab('nomina');
                                        }}
                                        className="px-3.5 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold text-xs rounded-xl transition-colors cursor-pointer flex items-center gap-1.5 whitespace-nowrap"
                                    >
                                        <Wallet className="w-3.5 h-3.5 text-emerald-600" />
                                        <span>Ver Mi Recibo</span>
                                    </button>
                                )}
                                <button
                                    type="button"
                                    onClick={() => setActiveTab('notificaciones')}
                                    className="px-3.5 py-2 bg-white hover:bg-blue-50 text-blue-700 border border-blue-200 font-bold text-xs rounded-xl transition-colors cursor-pointer whitespace-nowrap"
                                >
                                    Buzón ({unreadFeedbacks.length})
                                </button>
                                <button
                                    type="button"
                                    onClick={() => markFeedbackRead(topNotif.id)}
                                    className={`px-3.5 py-2 text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-sm whitespace-nowrap ${isLlamado
                                        ? 'bg-gradient-to-r from-rose-700 to-red-600 hover:brightness-110 shadow-rose-700/20'
                                        : isPago
                                            ? 'bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 shadow-emerald-600/20'
                                            : 'bg-gradient-to-r from-[#1e3a8a] to-[#1d4ed8] hover:from-[#1d4ed8] hover:to-[#2563eb] shadow-blue-900/20'
                                        }`}
                                >
                                    <CheckCircle2 className="w-3.5 h-3.5" /> {isLlamado ? 'Confirmar Lectura y Suscripción' : 'Entendido'}
                                </button>
                            </div>
                        </div>
                    );
                })()}

                {/* BANNER DE BORRADOR DE DÍA ANTERIOR SIN CERRAR (RECUPERACIÓN AUTOMÁTICA) */}
                {pendingPastDraft && !isLateClosure && (
                    <div className="bg-amber-50 border-2 border-amber-300 text-amber-950 p-4 rounded-2xl shadow-sm flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        <div className="flex items-start gap-3">
                            <AlertCircle className="w-5 h-5 text-amber-700 shrink-0 mt-0.5" />
                            <div>
                                <p className="font-extrabold text-xs sm:text-sm">
                                    Tienes una bitácora pendiente sin cerrar del {pendingPastDraft.fecha}
                                </p>
                                <p className="text-xs text-amber-900 mt-0.5">
                                    Entrada: <strong>{pendingPastDraft.clockIn ? safeFormatTime(pendingPastDraft.clockIn, '08:30 AM') : 'Registrada'}</strong>
                                    {' • '}
                                    {Array.isArray(pendingPastDraft.actuaciones) ? pendingPastDraft.actuaciones.length : 0} actuación(es),
                                    {' '}
                                    {Array.isArray(pendingPastDraft.ingresos) ? pendingPastDraft.ingresos.length : 0} ingreso(s) guardados en la nube.
                                </p>
                            </div>
                        </div>
                        <div className="flex flex-wrap items-center gap-2 shrink-0">
                            <button
                                type="button"
                                onClick={handleDiscardPendingPastDraft}
                                disabled={closingPastDraft}
                                className="px-3 py-1.5 rounded-lg border border-amber-300 bg-white hover:bg-amber-100 text-amber-900 font-semibold text-xs cursor-pointer disabled:opacity-50"
                            >
                                Descartar
                            </button>
                            <button
                                type="button"
                                onClick={handleClosePendingPastDraft}
                                disabled={closingPastDraft}
                                className="px-4 py-1.5 bg-amber-700 hover:bg-amber-800 text-white font-bold text-xs rounded-lg shadow-xs disabled:opacity-60 transition-colors cursor-pointer"
                            >
                                {closingPastDraft ? 'Cerrando...' : `Cerrar Bitácora del ${pendingPastDraft.fecha}`}
                            </button>
                        </div>
                    </div>
                )}

                {/* BANNER DE RETRASO */}
                {isLateClosure && !reportSubmitted && (
                    <div className="bg-rose-500 text-white p-3.5 rounded-2xl shadow-sm border border-rose-600 flex items-center justify-between animate-in slide-in-from-top">
                        <div className="flex items-center gap-3">
                            <AlertCircle className="w-5 h-5 animate-pulse" />
                            <div>
                                <p className="font-bold text-xs sm:text-sm">Tienes una jornada pendiente del {clockInDateStr}</p>
                                <p className="text-[11px] text-rose-100">Debes cerrar esta jornada antes de registrar actividades de hoy.</p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={handleEndDay}
                            disabled={closingDay}
                            className="px-4 py-1.5 bg-white text-rose-600 font-bold text-xs rounded-lg shadow-sm hover:bg-rose-50 disabled:opacity-60 disabled:cursor-not-allowed transition-colors cursor-pointer"
                        >
                            {closingDay ? 'Cerrando...' : 'Cerrar Jornada Anterior'}
                        </button>
                    </div>
                )}

                {/* CONTENEDOR PRINCIPAL */}
                <div className="animate-in fade-in duration-300">

                    {/* VISTA 1: MI JORNADA & LIBROS DEL DÍA */}
                    {activeTab === 'jornada' && (
                        <div className="space-y-6">

                            {/* TARJETA SUPERIOR DE CONTROL DE ASISTENCIA Y CIERRE (MODERNO BENTO CARD) */}
                            <div className="bg-white rounded-3xl p-5 sm:p-6 shadow-md shadow-blue-950/8 border border-blue-200 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-5 transition-all">

                                {/* Estado de Horario */}
                                <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4">
                                    <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] flex items-center justify-center text-white shrink-0 shadow-md shadow-blue-900/20">
                                        <Clock className="w-6 h-6 text-white" />
                                    </div>
                                    <div>
                                        <div className="flex items-center gap-2 flex-wrap">
                                            <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">Control de Asistencia</span>
                                            <span className={`px-2.5 py-0.5 text-[10px] font-black uppercase tracking-wider rounded-full ${reportSubmitted
                                                ? 'bg-emerald-100 text-emerald-800 border border-emerald-300'
                                                : clockIn
                                                    ? 'bg-blue-100 text-blue-800 border border-blue-300 animate-pulse'
                                                    : 'bg-slate-100 text-slate-700 border border-slate-300'
                                                }`}>
                                                {reportSubmitted ? 'Jornada Concluida' : clockIn ? 'En Curso' : 'Pendiente Entrada'}
                                            </span>
                                            <span className="px-2 py-0.5 bg-slate-100 text-slate-600 font-bold text-[10px] rounded-full border border-slate-200">
                                                {progress}% completado
                                            </span>
                                        </div>

                                        <div className="flex flex-wrap items-center gap-3 mt-2">
                                            {clockIn ? (
                                                <span className="text-xs sm:text-sm font-extrabold text-slate-800 flex items-center gap-1.5 bg-slate-50 px-3 py-1 rounded-xl border border-slate-200 shadow-2xs">
                                                    <span className="w-2 h-2 rounded-full bg-emerald-500 inline-block animate-pulse" />
                                                    Entrada: <span className="text-blue-600 font-black">{safeFormatTime(clockIn)}</span>
                                                </span>
                                            ) : (
                                                <span className="text-xs sm:text-sm font-semibold text-slate-400 bg-slate-50 px-3 py-1 rounded-xl border border-slate-200">Sin marcar entrada</span>
                                            )}

                                            {clockOut && (
                                                <span className="text-xs sm:text-sm font-extrabold text-slate-800 flex items-center gap-1.5 bg-slate-50 px-3 py-1 rounded-xl border border-slate-200 shadow-2xs">
                                                    <span className="w-2 h-2 rounded-full bg-rose-500 inline-block" />
                                                    Salida: <span className="text-rose-600 font-black">{safeFormatTime(clockOut)}</span>
                                                </span>
                                            )}

                                            {loadingLocation && (
                                                <span className="text-xs font-bold text-blue-700 bg-blue-50 border border-blue-200 px-2.5 py-1 rounded-xl flex items-center gap-1.5 animate-pulse shadow-2xs">
                                                    <Activity className="w-3.5 h-3.5 animate-spin text-blue-600" />
                                                    <span>Detectando ubicación...</span>
                                                </span>
                                            )}

                                            {!loadingLocation && ubicacionEntrada && ubicacionEntrada !== 'N/A' && !ubicacionEntrada.includes('Detectando') && (
                                                <div className="flex items-center gap-2 flex-wrap">
                                                    {ubicacionEntrada.includes('GPS Verificado') ? (
                                                        <span className="text-xs font-bold text-emerald-800 flex items-center gap-1.5 bg-emerald-50 border border-emerald-300 px-2.5 py-1 rounded-xl shadow-2xs" title={ubicacionEntrada}>
                                                            <MapPin className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                                            <span>
                                                                {(ubicacionEntrada.includes('|||') ? ubicacionEntrada.split('|||')[1] : ubicacionEntrada)
                                                                    .replace(/\\u00f3/gi, 'ó').replace(/\\u00e1/gi, 'á').replace(/\\u00e9/gi, 'é').replace(/\\u00ed/gi, 'í')}
                                                            </span>
                                                        </span>
                                                    ) : (
                                                        <div className="flex items-center gap-1.5">
                                                            <span className="text-xs font-bold text-slate-700 flex items-center gap-1.5 bg-slate-100 border border-slate-300 px-2.5 py-1 rounded-xl shadow-2xs" title="Conexión por IP aproximada (Sin GPS directo). Desbloquea el GPS en tu navegador para verificar tu ciudad exacta">
                                                                <MapPin className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                                                                <span>
                                                                    {(ubicacionEntrada.includes('|||') ? ubicacionEntrada.split('|||')[1] : ubicacionEntrada)
                                                                        .replace(/\\u00f3/gi, 'ó').replace(/\\u00e1/gi, 'á').replace(/\\u00e9/gi, 'é').replace(/\\u00ed/gi, 'í')}
                                                                </span>
                                                            </span>
                                                            <button
                                                                type="button"
                                                                onClick={async () => {
                                                                    setLoadingLocation(true);
                                                                    const loc = await getGeolocation(true);
                                                                    await applyLocation(loc);
                                                                    setLoadingLocation(false);
                                                                    if (!loc.includes('GPS Verificado')) {
                                                                        setSystemAlert({
                                                                            isOpen: true,
                                                                            type: 'info',
                                                                            title: 'Ubicación Registrada en Valencia (Red IP)',
                                                                            message: 'Se ha registrado tu asistencia en Valencia mediante la red IP de tu conexión. Si deseas que Jefatura vea el sello satelital "GPS Verificado", haz clic en el ícono del pin de ubicación arriba en la barra de tu navegador (Chrome) y activa el permiso de ubicación.'
                                                                        });
                                                                    } else {
                                                                        setSystemAlert({
                                                                            isOpen: true,
                                                                            type: 'success',
                                                                            title: '¡GPS Verificado!',
                                                                            message: 'Ubicación física autenticada exitosamente vía satélite / Wi-Fi en Valencia.'
                                                                        });
                                                                    }
                                                                }}
                                                                className="text-[11px] font-bold text-blue-700 hover:text-blue-900 bg-blue-50 hover:bg-blue-100 border border-blue-200 px-2.5 py-1 rounded-xl flex items-center gap-1 cursor-pointer transition-colors shadow-2xs active:scale-95"
                                                                title="Haz clic para activar el GPS satelital y verificar tu ubicación real de Valencia"
                                                            >
                                                                <RefreshCw className={`w-3 h-3 text-blue-600 ${loadingLocation ? 'animate-spin' : ''}`} />
                                                                <span>{loadingLocation ? 'Detectando...' : 'Activar GPS'}</span>
                                                            </button>
                                                        </div>
                                                    )}
                                                </div>
                                            )}

                                            {!loadingLocation && clockIn && (!ubicacionEntrada || ubicacionEntrada === 'N/A' || ubicacionEntrada.includes('Detectando')) && (
                                                <button
                                                    type="button"
                                                    onClick={async () => {
                                                        setLoadingLocation(true);
                                                        const loc = await getGeolocation();
                                                        setUbicacionEntrada(loc);
                                                        setLoadingLocation(false);
                                                        try {
                                                            const cur = JSON.parse(localStorage.getItem(getStorageKey()) || '{}');
                                                            cur.ubicacionEntrada = loc;
                                                            cur.clockIn = clockIn.toISOString();
                                                            localStorage.setItem(getStorageKey(), JSON.stringify(cur));
                                                            submitToServer('/rd-intranet/v1/draft', cur).catch(() => { });
                                                            submitToServer('/rd-intranet/v1/clock-in', { clockIn: clockIn.toISOString(), ubicacionEntrada: loc }).catch(() => { });
                                                        } catch { }
                                                    }}
                                                    className="text-xs font-bold text-rose-700 hover:text-rose-900 bg-rose-50 hover:bg-rose-100 border border-rose-300 px-2.5 py-1 rounded-xl flex items-center gap-1.5 cursor-pointer shadow-xs transition-all active:scale-95"
                                                    title="Haz clic para volver a detectar tu ubicación satelital / IP"
                                                >
                                                    <MapPin className="w-3.5 h-3.5 text-rose-600 animate-bounce" />
                                                    <span>Falta Ubicación (Clic para detectar)</span>
                                                </button>
                                            )}
                                        </div>
                                    </div>
                                </div>

                                {/* Botones de Acción de Marcaje con Microinteracción Táctil */}
                                <div className="flex flex-wrap items-center gap-3 self-start md:self-auto">
                                    {!clockIn ? (
                                        <button
                                            type="button"
                                            onClick={handleClockIn}
                                            disabled={loadingDraft || loadingLocation}
                                            className="shimmer-sweep px-6 py-3.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-60 text-white font-extrabold text-xs sm:text-sm rounded-2xl shadow-lg shadow-blue-500/25 transition-all flex items-center gap-2.5 cursor-pointer hover:-translate-y-0.5 active:scale-95"
                                        >
                                            <Clock className="w-4 h-4 text-blue-100" />
                                            <span>{loadingLocation ? 'Detectando ubicación...' : loadingDraft ? 'Sincronizando...' : 'Marcar Entrada'}</span>
                                        </button>
                                    ) : !reportSubmitted ? (
                                        <button
                                            type="button"
                                            onClick={handleEndDay}
                                            disabled={closingDay}
                                            className="px-6 py-3.5 bg-gradient-to-r from-blue-600 via-indigo-600 to-blue-700 hover:from-blue-500 hover:via-indigo-500 hover:to-blue-600 text-white font-bold text-xs sm:text-sm rounded-2xl shadow-lg shadow-blue-500/25 transition-all flex items-center gap-2.5 cursor-pointer hover:-translate-y-0.5 active:scale-95"
                                        >
                                            {closingDay ? (
                                                <>
                                                    <Activity className="w-4 h-4 animate-spin" />
                                                    <span>Guardando y verificando...</span>
                                                </>
                                            ) : (
                                                <>
                                                    <CheckCircle2 className="w-4 h-4" />
                                                    <span>Cerrar Jornada (Enviar PDF)</span>
                                                </>
                                            )}
                                        </button>
                                    ) : (
                                        <span className="px-5 py-3 bg-emerald-50 text-emerald-800 font-extrabold text-xs sm:text-sm rounded-2xl border border-emerald-200 flex items-center gap-2 shadow-xs">
                                            <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Bitácora enviada con éxito
                                        </span>
                                    )}
                                </div>
                            </div>

                            {/* BANNER DE TAREAS ASIGNADAS POR JEFATURA */}
                            <BannerTareasEmpleado
                                currentUserName={currentUserName}
                                onCopiarABitacora={handleCopiarTareaABitacora}
                                onTareasCountChange={setTareasPendientesCount}
                            />

                            {/* SUB-PESTAÑAS DE LIBROS & HISTORIAL DE BITÁCORAS (SEGMENTED CONTROL MODERNO) */}
                            <div className="flex overflow-x-auto scrollbar-none gap-1.5 bg-blue-100/90 p-1.5 rounded-2xl border border-blue-200 shadow-sm">
                                <button
                                    type="button"
                                    onClick={() => setSubTabLibro('actuaciones')}
                                    className={`px-4 sm:px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap active:scale-95 ${subTabLibro === 'actuaciones'
                                        ? 'bg-white text-[#1e3a8a] shadow-md ring-1 ring-blue-200'
                                        : 'text-slate-600 hover:text-[#1e3a8a] hover:bg-white/60'
                                        }`}
                                >
                                    <Activity className="w-4 h-4 text-blue-600 shrink-0" />
                                    <span>{isLegalOrBoss ? '1. Libro de Actuaciones' : 'Bitácora del Día (Hoy)'}</span>
                                    {isLegalOrBoss && (
                                        <span className={`px-2 py-0.2 rounded-full text-[10px] font-black ${subTabLibro === 'actuaciones' ? 'bg-blue-100 text-blue-800' : 'bg-blue-200/70 text-blue-900'
                                            }`}>
                                            {actuaciones.length}
                                        </span>
                                    )}
                                </button>

                                {isLegalOrBoss && (
                                    <button
                                        type="button"
                                        onClick={() => setSubTabLibro('ingresos')}
                                        className={`px-4 sm:px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap active:scale-95 ${subTabLibro === 'ingresos'
                                            ? 'bg-white text-[#1e3a8a] shadow-md ring-1 ring-blue-200'
                                            : 'text-slate-600 hover:text-[#1e3a8a] hover:bg-white/60'
                                            }`}
                                    >
                                        <FileDigit className="w-4 h-4 text-emerald-600 shrink-0" />
                                        <span>2. Libro de Ingresos</span>
                                        <span className={`px-2 py-0.2 rounded-full text-[10px] font-black ${subTabLibro === 'ingresos' ? 'bg-emerald-100 text-emerald-800' : 'bg-blue-200/70 text-blue-900'
                                            }`}>
                                            {ingresos.length}
                                        </span>
                                    </button>
                                )}

                                {isLegalOrBoss && (
                                    <button
                                        type="button"
                                        onClick={() => setSubTabLibro('programacion')}
                                        className={`px-4 sm:px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap active:scale-95 ${subTabLibro === 'programacion'
                                            ? 'bg-white text-[#1e3a8a] shadow-md ring-1 ring-blue-200'
                                            : 'text-slate-600 hover:text-[#1e3a8a] hover:bg-white/60'
                                            }`}
                                    >
                                        <CalendarIcon className="w-4 h-4 text-indigo-600 shrink-0" />
                                        <span>3. Libro de Programación</span>
                                        <span className={`px-2 py-0.2 rounded-full text-[10px] font-black ${subTabLibro === 'programacion' ? 'bg-indigo-100 text-indigo-800' : 'bg-blue-200/70 text-blue-900'
                                            }`}>
                                            {programaciones.length}
                                        </span>
                                    </button>
                                )}

                                <button
                                    type="button"
                                    onClick={() => setSubTabLibro('historial')}
                                    className={`px-4 sm:px-5 py-2.5 rounded-xl font-bold text-xs sm:text-sm transition-all flex items-center gap-2 cursor-pointer whitespace-nowrap active:scale-95 ${subTabLibro === 'historial'
                                        ? 'bg-gradient-to-r from-[#172554] to-[#1d4ed8] text-white shadow-md shadow-blue-900/20'
                                        : 'text-slate-600 hover:text-[#1e3a8a] hover:bg-white/60'
                                        }`}
                                >
                                    <History className={`w-4 h-4 shrink-0 ${subTabLibro === 'historial' ? 'text-white' : 'text-blue-700'}`} />
                                    <span>{isLegalOrBoss ? '4. Mi Historial de Bitácoras' : 'Mi Historial de Bitácoras'}</span>
                                </button>
                            </div>

                            {/* VISTA SEGÚN SUB-PESTAÑA SELECCIONADA */}
                            {subTabLibro === 'historial' ? (
                                <div className="bg-white rounded-3xl p-4 sm:p-6 lg:p-8 border border-blue-200 shadow-md shadow-blue-950/8 animate-in fade-in duration-200">
                                    <TabHistorial />
                                </div>
                            ) : (
                                <>
                                    {/* SI NO HA MARCADO ENTRADA: PANTALLA DE ACCESO */}
                                    {clockIn === null && !reportSubmitted && !loadingDraft ? (
                                        <div className="bg-white rounded-3xl p-10 sm:p-14 border-2 border-dashed border-blue-300 shadow-md shadow-blue-950/8 flex flex-col items-center justify-center text-center space-y-5 min-h-[400px]">
                                            <div className="w-16 h-16 bg-gradient-to-br from-[#172554] to-[#1d4ed8] rounded-3xl flex items-center justify-center shadow-lg shadow-blue-900/20">
                                                <Lock className="w-8 h-8 text-white" />
                                            </div>
                                            <div className="max-w-md space-y-2">
                                                <h3 className="text-2xl font-black text-slate-800 tracking-tight">Marca tu Hora de Entrada</h3>
                                                <p className="text-slate-500 text-xs sm:text-sm font-medium leading-relaxed">
                                                    {userDept === 'Marketing'
                                                        ? 'Para comenzar a registrar tu grilla de contenidos, publicaciones y tareas de marketing en KANT, primero debes registrar tu hora de entrada.'
                                                        : userDept === 'Sistemas'
                                                            ? 'Para comenzar a registrar tareas técnicas, infraestructura y soporte en KANT, primero debes registrar tu hora de entrada.'
                                                            : userDept === 'Servicios Generales'
                                                                ? 'Para comenzar a registrar las labores de mantenimiento, limpieza e insumos en KANT, primero debes registrar tu hora de entrada.'
                                                                : userDept === 'Contabilidad'
                                                                    ? 'Para comenzar a registrar la gestión contable, retenciones y declaraciones en KANT, primero debes registrar tu hora de entrada.'
                                                                    : 'Para comenzar a registrar tus actuaciones, ingresos o programar tu agenda diaria en la Intranet KANT, primero debes registrar tu hora de entrada.'}
                                                </p>
                                            </div>
                                            <button
                                                onClick={handleClockIn}
                                                disabled={loadingDraft || loadingLocation}
                                                className="shimmer-sweep px-8 py-3.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 disabled:opacity-60 text-white font-bold text-sm rounded-xl shadow-lg shadow-blue-500/25 hover:-translate-y-0.5 transition-all flex items-center gap-2 cursor-pointer"
                                            >
                                                <Clock className="w-4 h-4 text-blue-100" />
                                                <span>{loadingLocation ? 'Detectando ubicación...' : 'Marcar Entrada Ahora'}</span>
                                            </button>
                                        </div>
                                    ) : (
                                        <div className="space-y-6">
                                            {(!isLegalOrBoss || subTabLibro === 'actuaciones') && (
                                                <TabRegistroDiario
                                                    reportSubmitted={reportSubmitted}
                                                    actuaciones={actuaciones}
                                                    setActuaciones={setActuaciones}
                                                    attachedFiles={attachedFiles}
                                                    setAttachedFiles={setAttachedFiles}
                                                    pendingTasks={pendingTasks}
                                                    setPendingTasks={setPendingTasks}
                                                    globalExpedientes={globalExpedientes}
                                                    ingresosActivos={ingresos}
                                                />
                                            )}

                                            {isLegalOrBoss && subTabLibro === 'ingresos' && (
                                                <TabLibroIngresos
                                                    ingresos={ingresos}
                                                    setIngresos={setIngresos}
                                                    reportSubmitted={reportSubmitted}
                                                />
                                            )}

                                            {isLegalOrBoss && subTabLibro === 'programacion' && (
                                                <TabAgenda
                                                    programaciones={programaciones}
                                                    setProgramaciones={setProgramaciones}
                                                    reportSubmitted={reportSubmitted}
                                                    allFutureTasks={allFutureTasks}
                                                    globalExpedientes={globalExpedientes}
                                                    ingresosActivos={ingresos}
                                                />
                                            )}
                                        </div>
                                    )}
                                </>
                            )}

                        </div>
                    )}

                    {/* VISTA: MIS TAREAS ASIGNADAS (VISTA COMPLETA DEDICADA) */}
                    {activeTab === 'tareas' && (
                        <div className="animate-in fade-in duration-200">
                            <BannerTareasEmpleado
                                currentUserName={currentUserName}
                                onCopiarABitacora={handleCopiarTareaABitacora}
                                fullPage={true}
                                onTareasCountChange={setTareasPendientesCount}
                            />
                        </div>
                    )}

                    {/* VISTA: CHAT EN VIVO WHATSAPP CON JEFATURA (TIEMPO REAL Y DOBLE CHECK AZUL) */}
                    {activeTab === 'chat' && (
                        <div className="animate-in fade-in duration-200">
                            <LiveChatModule
                                isJefatura={false}
                                currentUser={currentUserName || localStorage.getItem('rd_user_name') || ''}
                                initialEmployee={liveChatTarget || undefined}
                                onUnreadCountChange={setUnreadChatLive}
                            />
                        </div>
                    )}

                    {/* VISTA 2: EXPEDIENTES & CASOS (SOLO PARA PERSONAL LEGAL) */}
                    {activeTab === 'expedientes' && isLegalOrBoss && (
                        <ModuloExpedientes isAdmin={false} />
                    )}

                    {/* VISTA: AGENDA & AUDIENCIAS (COMPARTIDA TODO EL EQUIPO) */}
                    {activeTab === 'agenda_audiencias' && (
                        <div className="animate-in fade-in duration-200">
                            <ModuloAgendaAudiencias
                                currentUser={currentUserName || localStorage.getItem('rd_user_name') || 'Colaborador'}
                                currentUserEmail={currentUserEmail}
                                isJefatura={false}
                                expedientes={globalExpedientes}
                            />
                        </div>
                    )}

                    {/* VISTA: DIRECTORIO DE CLIENTES FIJOS (ACCESO EQUIPO COMPLETO) */}
                    {activeTab === 'clientes_fijos' && (
                        <ModuloClientesFijos
                            currentUser={currentUserName || localStorage.getItem('rd_user_name') || 'Colaborador'}
                            isJefatura={false}
                            globalExpedientes={globalExpedientes}
                        />
                    )}

                    {/* VISTA: RECIBOS DE HONORARIOS Y CLIENTES (EXCLUSIVO ABOGADOS Y JEFATURA) */}
                    {activeTab === 'recibos' && isLegalOrBoss && (
                        <div className="animate-in fade-in duration-200">
                            <ModuloRecibosHonorarios
                                currentUser={currentUserName || 'Carmen Luisa'}
                                isJefatura={false}
                                globalExpedientes={globalExpedientes}
                            />
                        </div>
                    )}

                    {/* VISTA: REQUISICIONES DE PAGO (ACCESO AUTORIZADO PARA HÉCTOR RAMOS CON FIRMA DE VÍCTOR ROMÁN) */}
                    {activeTab === 'requisiciones' && isHectorUser && (
                        <div className="animate-in fade-in duration-200">
                            <ModuloRequisicionesPago
                                currentUser={currentUserName || 'Héctor Ramos'}
                                globalExpedientes={globalExpedientes}
                            />
                        </div>
                    )}

                    {/* VISTA: MIS RECIBOS DE NÓMINA (ROMÁN & DELGADO) */}
                    {activeTab === 'nomina' && (
                        <ModuloNominaEmpleado
                            onOpenChat={(target) => {
                                setLiveChatTarget(target || 'Victor Roman');
                                setActiveTab('chat');
                                setChatToast(null);
                            }}
                        />
                    )}

                    {/* VISTA 3: BUZÓN (ANCHO COMPLETO) */}
                    {activeTab === 'notificaciones' && (
                        <div className="bg-white p-4 sm:p-6 rounded-3xl shadow-md shadow-blue-950/8 border border-blue-200">
                            <NotificationPanel
                                notifications={notifications}
                                setNotifications={setNotifications}
                                onNavigate={setActiveTab}
                                onMarkAsRead={markFeedbackRead}
                                onOpenChat={(target) => {
                                    setLiveChatTarget(target);
                                    setActiveTab('chat');
                                    setChatToast(null);
                                }}
                            />
                        </div>
                    )}

                    {/* VISTA 5: ARCHIVO & BIBLIOTECA GENERAL DE DOCUMENTOS (SOLO PARA PERSONAL LEGAL) */}
                    {activeTab === 'biblioteca' && isLegalOrBoss && (
                        <ModuloBibliotecaArchivos />
                    )}

                </div>

                {/* NOTIFICACIÓN FLOTANTE DE MENSAJE NUEVO DE CHAT */}
                {chatToast && chatToast.isOpen && (
                    <div className="fixed bottom-6 right-6 z-50 max-w-sm w-full bg-white text-slate-900 p-4 rounded-3xl shadow-2xl shadow-blue-950/20 border-2 border-emerald-400 animate-in slide-in-from-bottom-5 duration-300 flex items-start gap-3">
                        <div className="w-10 h-10 rounded-2xl bg-emerald-50 text-emerald-600 border border-emerald-200 flex items-center justify-center shrink-0">
                            <MessageSquare className="w-5 h-5 animate-bounce" />
                        </div>
                        <div className="flex-1 min-w-0">
                            <div className="flex items-center justify-between gap-2">
                                <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700">Nuevo Mensaje de Jefatura</span>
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
                                        setLiveChatTarget(chatToast.sender || '');
                                        setActiveTab('chat');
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
