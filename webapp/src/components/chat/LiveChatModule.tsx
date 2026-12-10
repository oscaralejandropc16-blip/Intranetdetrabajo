import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import {
  Send,
  CheckCheck,
  MessageSquare,
  ShieldCheck,
  User,
  CheckCircle2,
  Search,
  Trash2,
  X,
  Zap,
  RefreshCw,
  Users,
  Receipt,
  ArrowLeft
} from 'lucide-react';
import api, { submitToServer } from '../../lib/api';
import { supabase } from '../../lib/supabase';
import { supabaseGetDeletedUsers } from '../../lib/supabaseAdapter';
import SystemAlertModal from '../common/SystemAlertModal';
import { formatChatMessageMeta } from '../../lib/chatUtils';

const generateUUID = (): string => {
  if (typeof crypto !== 'undefined' && crypto.randomUUID) {
    return crypto.randomUUID();
  }
  return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, (c) => {
    const r = Math.random() * 16 | 0;
    const v = c === 'x' ? r : (r & 0x3 | 0x8);
    return v.toString(16);
  });
};

export interface LiveChatMessage {
  id: string;
  notif_id?: string;
  post_id?: number | string;
  author: string;
  author_role?: 'jefatura' | 'empleado' | 'admin';
  recipient?: string;
  mensaje: string;
  titulo?: string;
  fecha: string;
  fecha_timestamp?: number;
  fecha_bitacora?: string;
  time?: string;
  created_at?: string;
  leido_por_jefe?: boolean;
  leido_por_empleado?: boolean;
  atendido?: boolean;
}

export interface ConversationItem {
  employee: string;
  role: string;
  isArchived?: boolean;
  unreadCountJefe: number;
  unreadCountEmpleado: number;
  lastMessage: string;
  lastMessageTime: string;
  lastMessageIsMe: boolean;
  totalMessages: number;
}

interface LiveChatModuleProps {
  isJefatura: boolean;
  currentUser?: string;
  initialEmployee?: string;
  onUnreadCountChange?: (count: number) => void;
  className?: string;
  compactMode?: boolean;
}

// Determinar si un autor/rol corresponde a Jefatura
export const isUserBoss = (author?: string, role?: string): boolean => {
  const clean = (author || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  if (clean.includes('carmen') || clean.includes('castillo') || clean.includes('mariela') || clean.includes('hector') || clean.includes('oscar') || role === 'empleado') return false;
  if (role === 'jefatura' || role === 'admin') return true;
  return clean.includes('roman') ||
    clean.includes('jefe') ||
    clean.includes('jefatura') ||
    clean.includes('admin') ||
    clean === 'luis' ||
    clean.startsWith('luis ') ||
    clean.includes('luis delgado') ||
    clean === 'victor' ||
    clean.startsWith('victor ');
};

// Reproducir un sutil tono de notificación cuando entra un nuevo mensaje
export const playNotificationSound = () => {
  try {
    const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
    if (AudioCtx) {
      const ctx = new AudioCtx();
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(587.33, ctx.currentTime); // D5
      osc.frequency.exponentialRampToValueAtTime(880, ctx.currentTime + 0.15); // A5
      gain.gain.setValueAtTime(0.08, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.25);
      osc.connect(gain);
      gain.connect(ctx.destination);
      osc.start();
      osc.stop(ctx.currentTime + 0.25);
    }
  } catch (e) {
    // Ignorar si el navegador bloquea audio sin interacción previa
  }
};

export const LiveChatModule: React.FC<LiveChatModuleProps> = ({
  isJefatura,
  currentUser,
  initialEmployee,
  onUnreadCountChange,
  className = '',
  compactMode = false
}) => {
  const DEFAULT_CONTACTS: ConversationItem[] = [
    {
      employee: 'Luis Delgado',
      role: 'Socio Director / Jefatura',
      unreadCountJefe: 0,
      unreadCountEmpleado: 0,
      lastMessage: 'Canal oficial disponible',
      lastMessageTime: '',
      lastMessageIsMe: false,
      totalMessages: 0
    },
    {
      employee: 'Victor Roman',
      role: 'Socio Director / Jefatura',
      unreadCountJefe: 0,
      unreadCountEmpleado: 0,
      lastMessage: 'Canal oficial disponible',
      lastMessageTime: '',
      lastMessageIsMe: false,
      totalMessages: 0
    },
    {
      employee: 'Mariela Isabel',
      role: 'Abogado / Empleado',
      unreadCountJefe: 0,
      unreadCountEmpleado: 0,
      lastMessage: 'Canal oficial disponible',
      lastMessageTime: '',
      lastMessageIsMe: false,
      totalMessages: 0
    },
    {
      employee: 'Hector',
      role: 'Abogado / Empleado',
      unreadCountJefe: 0,
      unreadCountEmpleado: 0,
      lastMessage: 'Canal oficial disponible',
      lastMessageTime: '',
      lastMessageIsMe: false,
      totalMessages: 0
    },
    {
      employee: 'Luis Alejandro Castillo García',
      role: 'Abogado / Empleado',
      unreadCountJefe: 0,
      unreadCountEmpleado: 0,
      lastMessage: 'Canal oficial disponible',
      lastMessageTime: '',
      lastMessageIsMe: false,
      totalMessages: 0
    },
    {
      employee: 'oscarpc20',
      role: 'Empleado (Pruebas)',
      unreadCountJefe: 0,
      unreadCountEmpleado: 0,
      lastMessage: 'Canal oficial disponible',
      lastMessageTime: '',
      lastMessageIsMe: false,
      totalMessages: 0
    }
  ];

  const effectiveCurrentUser = currentUser || localStorage.getItem('rd_user_name') || (isJefatura ? 'Victor Roman' : 'Mariela Isabel');

  // Identificadores de usuarios dados de baja para excluir del directorio
  const [deletedUserNames, setDeletedUserNames] = useState<string[]>(() => {
    try {
      const cached = localStorage.getItem('rd_system_deleted_users_history');
      if (cached) {
        const list = JSON.parse(cached);
        if (Array.isArray(list)) {
          return list.flatMap((u: any) => [u.username, u.fullName, u.email].filter(Boolean));
        }
      }
    } catch (e) { }
    return ['carmen', 'carmen luisa', 'abgcarmendelgado.990@gmail.com', 'contador'];
  });

  useEffect(() => {
    supabaseGetDeletedUsers().then(list => {
      if (Array.isArray(list) && list.length > 0) {
        const names = list.flatMap(u => [u.username, u.fullName, u.email].filter(Boolean));
        setDeletedUserNames(names);
      }
    }).catch(() => { });
  }, []);

  const isContactDeleted = useCallback((name?: string) => {
    if (!name) return false;
    const clean = name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    return deletedUserNames.some(d => {
      const dClean = (d || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      return dClean && (clean === dClean || clean.includes(dClean) || dClean.includes(clean));
    });
  }, [deletedUserNames]);

  // Inicializar contacto activo asegurando que no sea el mismo usuario ni un usuario dado de baja
  const [conversations, setConversations] = useState<ConversationItem[]>(DEFAULT_CONTACTS);

  const resolveTargetContact = useCallback((rawName: string | undefined, list: ConversationItem[]) => {
    if (!rawName || !rawName.trim()) return '';
    const clean = (s?: string) => (s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const targetClean = clean(rawName);
    const currClean = clean(effectiveCurrentUser);
    if (!targetClean || (!isJefatura && isContactDeleted(rawName))) return '';
    if (currClean && (currClean === targetClean || currClean.includes(targetClean) || targetClean.includes(currClean))) return '';

    const match = list.find(c => {
      const empClean = clean(c.employee);
      return empClean === targetClean || empClean.includes(targetClean) || targetClean.includes(empClean);
    });
    return match ? match.employee : rawName.trim();
  }, [effectiveCurrentUser, isContactDeleted, isJefatura]);

  const [activeEmployee, setActiveEmployee] = useState<string>(() => {
    return resolveTargetContact(initialEmployee, DEFAULT_CONTACTS);
  });

  const lastInitialPropRef = useRef<string>(initialEmployee || '');
  useEffect(() => {
    const nextInit = initialEmployee || '';
    if (nextInit !== lastInitialPropRef.current) {
      lastInitialPropRef.current = nextInit;
      if (nextInit) {
        const resolved = resolveTargetContact(nextInit, conversations);
        if (resolved) {
          setActiveEmployee(resolved);
          activeEmployeeRef.current = resolved;
        }
      }
    }
  }, [initialEmployee, conversations, resolveTargetContact]);

  const [messages, setMessages] = useState<LiveChatMessage[]>([]);
  const [inputText, setInputText] = useState('');
  const [isSending, setIsSending] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [filterMode, setFilterMode] = useState<'todos' | 'pendientes' | 'atendidos'>('todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchConversation, setSearchConversation] = useState('');
  const [deleteConfirm, setDeleteConfirm] = useState<{ isOpen: boolean; msgId: string; msgText?: string }>({
    isOpen: false,
    msgId: '',
    msgText: ''
  });

  const chatContainerRef = useRef<HTMLDivElement>(null);
  const activeEmployeeRef = useRef<string>(activeEmployee);
  const initialFetchDoneRef = useRef(false);
  const prevMessagesCountRef = useRef(0);
  const messagesRef = useRef<LiveChatMessage[]>([]);
  messagesRef.current = messages;
  const isUserTouchingRef = useRef(false);
  const isUserScrolledUpRef = useRef(false);

  const scrollToBottom = useCallback((smooth = false) => {
    if (isUserTouchingRef.current) return;
    if (chatContainerRef.current) {
      const el = chatContainerRef.current;
      if (smooth) {
        el.scrollTo({ top: el.scrollHeight, behavior: 'smooth' });
      } else {
        el.scrollTop = el.scrollHeight;
      }
    }
  }, []);

  // Función para obtener la lista de mensajes del backend y sincronizar localStorage
  const fetchMessages = useCallback(async (silent = true) => {
    if (!activeEmployee) {
      setMessages([]);
      return;
    }
    if (!silent) setIsRefreshing(true);
    try {
      // 1. Obtener mensajes del servidor para la conversación entre el usuario actual y el contacto seleccionado
      const response = await api.get('/rd-intranet/v1/chat/messages', {
        params: {
          employee: activeEmployee,
          user: effectiveCurrentUser
        }
      });

      let serverMsgs: LiveChatMessage[] = [];
      if (Array.isArray(response.data)) {
        serverMsgs = response.data;
      }

      // 2. Limpiar y combinar con cola local offline y respuestas heredadas locales
      const deletedList: string[] = JSON.parse(localStorage.getItem('rd_deleted_chat_messages') || '[]');
      const qRaw = localStorage.getItem('rd_all_employee_replies_queue');
      let localQ: LiveChatMessage[] = [];
      if (qRaw) {
        try {
          const parsed = JSON.parse(qRaw);
          if (Array.isArray(parsed)) {
            // Solo retener mensajes que aún no están en el servidor y no estén eliminados
            localQ = parsed.filter(m =>
              m && m.id &&
              !deletedList.includes(m.id) &&
              !serverMsgs.some(s => s.id === m.id || (s.mensaje === m.mensaje && s.author === m.author))
            );
            localStorage.setItem('rd_all_employee_replies_queue', JSON.stringify(localQ));
          }
        } catch (e) { }
      }

      const legacyReplies: LiveChatMessage[] = [];
      try {
        const legacyMapRaw = localStorage.getItem('rd_local_employee_replies');
        if (legacyMapRaw) {
          const legacyMap = JSON.parse(legacyMapRaw);
          if (legacyMap && typeof legacyMap === 'object') {
            Object.values(legacyMap).forEach((items: any) => {
              if (!Array.isArray(items)) return;
              items.forEach((item: any) => {
                if (!item || !item.mensaje || !item.id || deletedList.includes(item.id)) return;
                if (serverMsgs.some(s => s.id === item.id || (s.mensaje === item.mensaje && s.author === item.author))) return;
                const repAuthor = item.author || 'Carmen Luisa';
                const fromBoss = isUserBoss(repAuthor, item.author_role);
                legacyReplies.push({
                  ...item,
                  author: repAuthor,
                  recipient: item.recipient || (fromBoss ? activeEmployee : 'jefatura')
                });
              });
            });
          }
        }
      } catch (e) { }

      // 3. Filtrar eliminados y deduplicar estrictamente por ID único
      const combined = [...serverMsgs, ...localQ, ...legacyReplies]
        .filter(m => m && m.id && !deletedList.includes(m.id) && (!m.mensaje || !deletedList.includes(m.mensaje.trim())))
        .filter((msg, idx, self) => idx === self.findIndex(t => t.id === msg.id));

      // Detectar si hay mensajes nuevos de la otra persona para reproducir sonido
      if (initialFetchDoneRef.current && combined.length > prevMessagesCountRef.current) {
        const lastAdded = combined[0];
        if (lastAdded) {
          const isFromBoss = isUserBoss(lastAdded.author, lastAdded.author_role);
          const isOtherParty = isJefatura ? !isFromBoss : isFromBoss;
          if (isOtherParty) {
            playNotificationSound();
          }
        }
      }

      // Auto-marcar como leídos y atendidos los mensajes de esta conversación activa
      const unattendedIds: string[] = [];
      const markedCombined = combined.map(m => {
        const fromBoss = isUserBoss(m.author, m.author_role);
        if (isJefatura && !fromBoss && (!m.leido_por_jefe || !m.atendido)) {
          unattendedIds.push(String(m.id));
          return { ...m, leido_por_jefe: true, atendido: true };
        } else if (!isJefatura && fromBoss && !m.leido_por_empleado) {
          unattendedIds.push(String(m.id));
          return { ...m, leido_por_empleado: true };
        }
        return m;
      });

      // Si había mensajes pendientes, persistir inmediatamente como atendidos y leídos
      if (unattendedIds.length > 0) {
        if (isJefatura) {
          try {
            const existing = JSON.parse(localStorage.getItem('rd_jefe_attended_replies') || '[]');
            const updatedAtt = Array.from(new Set([...existing, ...unattendedIds]));
            localStorage.setItem('rd_jefe_attended_replies', JSON.stringify(updatedAtt));
          } catch (e) { }

          unattendedIds.forEach(id => {
            submitToServer('/rd-intranet/v1/marcar-mensaje-leido-jefe', { reply_id: id, atendido: true }).catch(() => { });
          });
        }

        try {
          const qRaw = localStorage.getItem('rd_all_employee_replies_queue');
          if (qRaw) {
            const qList = JSON.parse(qRaw);
            if (Array.isArray(qList)) {
              const updatedQ = qList.map((item: any) => {
                if (unattendedIds.includes(String(item.id))) {
                  return { ...item, leido_por_jefe: true, atendido: true, leido_por_empleado: true };
                }
                return item;
              });
              localStorage.setItem('rd_all_employee_replies_queue', JSON.stringify(updatedQ));
            }
          }
        } catch (e) { }

        try {
          const mapRaw = localStorage.getItem('rd_local_employee_replies');
          if (mapRaw) {
            const parsedMap = JSON.parse(mapRaw);
            Object.keys(parsedMap).forEach(k => {
              if (Array.isArray(parsedMap[k])) {
                parsedMap[k] = parsedMap[k].map((item: any) => {
                  if (unattendedIds.includes(String(item.id))) {
                    return { ...item, leido_por_jefe: true, atendido: true };
                  }
                  return item;
                });
              }
            });
            localStorage.setItem('rd_local_employee_replies', JSON.stringify(parsedMap));
          }
        } catch (e) { }

        submitToServer('/rd-intranet/v1/chat/mark-read', {
          is_jefatura: isJefatura,
          employee: activeEmployee,
          user: effectiveCurrentUser
        }).catch(() => { });

        // Directamente actualizar Supabase para asegurar leido = true inmediato
        const uuidRegex = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
        const validUuids = unattendedIds.filter(id => uuidRegex.test(id));
        if (validUuids.length > 0) {
          supabase
            .from('chat_messages')
            .update({ leido: true })
            .in('id', validUuids)
            .then(() => { });
        }

        window.dispatchEvent(new CustomEvent('rd_chat_read', { detail: { employee: activeEmployee, ids: unattendedIds } }));
        window.dispatchEvent(new Event('rd_employee_messages_updated'));

        setConversations(prev => prev.map(c => {
          const cName = (c.employee || '').toLowerCase().trim();
          const aName = (activeEmployee || '').toLowerCase().trim();
          if (cName === aName || cName.includes(aName) || aName.includes(cName)) {
            return { ...c, unreadCountJefe: 0, unreadCountEmpleado: 0, unreadCount: 0 };
          }
          return c;
        }));
      }

      prevMessagesCountRef.current = markedCombined.length;
      initialFetchDoneRef.current = true;
      setMessages(markedCombined);

      // Auto scroll inmediato al cargar mensajes si el usuario no está leyendo arriba
      requestAnimationFrame(() => {
        if (chatContainerRef.current && !isUserTouchingRef.current && !isUserScrolledUpRef.current) {
          chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
        }
      });

      // Calcular no leídos restantes
      let unread = 0;
      markedCombined.forEach(m => {
        const fromBoss = isUserBoss(m.author, m.author_role);
        if (isJefatura && !fromBoss && (!m.leido_por_jefe || !m.atendido)) {
          unread++;
        } else if (!isJefatura && fromBoss && !m.leido_por_empleado) {
          unread++;
        }
      });

      if (onUnreadCountChange) {
        onUnreadCountChange(unread);
      }
    } catch (err) {
      console.warn('Sincronizando chat con almacenamiento local:', err);
    } finally {
      if (!silent) setIsRefreshing(false);
    }
  }, [activeEmployee, effectiveCurrentUser, isJefatura, onUnreadCountChange]);

  // Cargar lista de conversaciones (para todos: Jefatura y Empleados)
  const fetchConversations = useCallback(async () => {
    try {
      const res = await api.get('/rd-intranet/v1/chat/conversations', {
        params: { user: effectiveCurrentUser }
      });
      if (Array.isArray(res.data) && res.data.length > 0) {
        setConversations(res.data);

        // Si no hay conversación abierta activa, sincronizar el contador global con las conversaciones
        if (!activeEmployeeRef.current) {
          const totalUnread = res.data.reduce((acc: number, conv: any) => {
            return acc + (isJefatura ? (conv.unreadCountJefe || 0) : (conv.unreadCountEmpleado || 0));
          }, 0);
          if (onUnreadCountChange) {
            onUnreadCountChange(totalUnread);
          }
        }

        // Si el usuario ya tenía una conversación activa abierta, verificar que siga en la lista
        const curActiveClean = (activeEmployeeRef.current || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        if (curActiveClean) {
          const matched = res.data.find((c: any) => {
            const cClean = (c.employee || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
            return cClean === curActiveClean || cClean.includes(curActiveClean) || curActiveClean.includes(cClean);
          });
          if (!matched) {
            setActiveEmployee('');
            activeEmployeeRef.current = '';
          } else if (matched.employee !== activeEmployeeRef.current) {
            setActiveEmployee(matched.employee);
            activeEmployeeRef.current = matched.employee;
          }
        }
      }
    } catch (e) {
      // ignore
    }
  }, [effectiveCurrentUser, isJefatura, onUnreadCountChange]);

  // Marcar todos los chats como leídos
  const handleMarkAllRead = useCallback(async () => {
    try {
      await submitToServer('/rd-intranet/v1/chat/mark-all-read', {
        user: effectiveCurrentUser
      });
      setConversations(prev => prev.map(c => ({
        ...c,
        unreadCountJefe: 0,
        unreadCountEmpleado: 0,
        unreadCount: 0
      })));
      if (onUnreadCountChange) {
        onUnreadCountChange(0);
      }
    } catch (e) {
      console.warn('Error marcando todos los chats como leídos:', e);
    }
  }, [effectiveCurrentUser, onUnreadCountChange]);

  // Marcar automáticamente como leídos los mensajes que veo en pantalla
  const markAsRead = useCallback(async () => {
    const currentMsgs = messagesRef.current;
    if (currentMsgs.length === 0) return;

    let needsUpdate = false;
    const cleanCurrent = (effectiveCurrentUser || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const updated = currentMsgs.map(m => {
      const author = (m.author || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      const isFromMe = author.includes(cleanCurrent) || cleanCurrent.includes(author);
      if (!isFromMe) {
        if (isJefatura && !m.leido_por_jefe) {
          needsUpdate = true;
          return { ...m, leido_por_jefe: true };
        } else if (!isJefatura && !m.leido_por_empleado) {
          needsUpdate = true;
          return { ...m, leido_por_empleado: true };
        }
      }
      return m;
    });

    if (needsUpdate) {
      setMessages(updated);
      try {
        // Actualizar cola local
        const qRaw = localStorage.getItem('rd_all_employee_replies_queue');
        if (qRaw) {
          const qList = JSON.parse(qRaw);
          if (Array.isArray(qList)) {
            const updatedQ = qList.map((item: any) => {
              const author = (item.author || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
              const isFromMe = author.includes(cleanCurrent) || cleanCurrent.includes(author);
              if (!isFromMe) {
                if (isJefatura) return { ...item, leido_por_jefe: true };
                return { ...item, leido_por_empleado: true };
              }
              return item;
            });
            localStorage.setItem('rd_all_employee_replies_queue', JSON.stringify(updatedQ));
          }
        }

        // Llamar al backend para persistir doble check azul en Supabase
        await submitToServer('/rd-intranet/v1/chat/mark-read', {
          is_jefatura: isJefatura,
          employee: activeEmployee,
          user: effectiveCurrentUser
        });
      } catch (e) { }
    }
  }, [activeEmployee, effectiveCurrentUser, isJefatura]);

  // Suscripción Realtime a Supabase + polling de respaldo
  useEffect(() => {
    fetchMessages(true);
    fetchConversations();

    // Canal Realtime para recibir mensajes nuevos y eliminaciones al instante en todas las ventanas
    const channel = supabase
      .channel('chat_messages_live')
      .on(
        'postgres_changes',
        { event: '*', schema: 'public', table: 'chat_messages' },
        (payload) => {
          if (payload.eventType === 'INSERT') {
            fetchMessages(true);
            fetchConversations();
          } else if (payload.eventType === 'DELETE') {
            const delId = payload.old?.id;
            if (delId) {
              setMessages(prev => prev.filter(m => m.id !== delId));
              try {
                const delList: string[] = JSON.parse(localStorage.getItem('rd_deleted_chat_messages') || '[]');
                if (!delList.includes(delId)) {
                  delList.push(delId);
                  localStorage.setItem('rd_deleted_chat_messages', JSON.stringify(delList));
                }
              } catch (e) { }
              fetchConversations();
            }
          } else if (payload.eventType === 'UPDATE') {
            fetchMessages(true);
          }
        }
      )
      .subscribe();

    // Sondeo ligero activo solo mientras la ventana de chat está abierta y visible
    const interval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchMessages(true);
    }, 180000);

    const convInterval = setInterval(() => {
      if (typeof document !== 'undefined' && document.hidden) return;
      fetchConversations();
    }, 600000);

    return () => {
      supabase.removeChannel(channel);
      clearInterval(interval);
      clearInterval(convInterval);
    };
  }, [fetchConversations, fetchMessages]);

  // Auto-marcar como leído al cambiar de conversación
  useEffect(() => {
    markAsRead();
  }, [activeEmployee, markAsRead]);

  // Enviar un mensaje nuevo
  const handleSend = async (customText?: string) => {
    const textToSend = (customText || inputText).trim();
    if (!textToSend || isSending) return;

    setIsSending(true);
    const nowStr = new Date().toLocaleTimeString('es-VE', { hour: '2-digit', minute: '2-digit', hour12: true });
    const dateStr = new Date().toLocaleDateString('es-VE', { day: 'numeric', month: 'short' });
    const fullDate = `${dateStr}, ${nowStr}`;

    const newMsgId = generateUUID();
    const newMsg: LiveChatMessage = {
      id: newMsgId,
      author: effectiveCurrentUser,
      author_role: isJefatura ? 'jefatura' : 'empleado',
      recipient: activeEmployee,
      mensaje: textToSend,
      fecha: fullDate,
      time: nowStr,
      created_at: new Date().toISOString(),
      fecha_timestamp: Math.floor(Date.now() / 1000),
      fecha_bitacora: new Date().toISOString().split('T')[0],
      titulo: 'Mensaje Directo',
      leido_por_jefe: isJefatura,
      leido_por_empleado: !isJefatura,
      atendido: false
    };

    // Actualización optimista inmediata en UI
    const updatedMessages = [newMsg, ...messages];
    setMessages(updatedMessages);
    setInputText('');
    setTimeout(() => scrollToBottom(true), 40);

    // Enviar al backend (Supabase)
    try {
      const res = await submitToServer('/rd-intranet/v1/chat/send', {
        id: newMsg.id,
        mensaje: newMsg.mensaje,
        author: newMsg.author,
        author_role: newMsg.author_role,
        is_jefatura: isJefatura,
        recipient: newMsg.recipient,
        date: newMsg.fecha_bitacora
      });

      if (res?.msg?.id && res.msg.id !== newMsg.id) {
        setMessages(prev => prev.map(m => m.id === newMsg.id ? { ...m, id: res.msg.id } : m));
      }
      fetchConversations();
    } catch (err) {
      console.warn('Mensaje guardado localmente (offline):', err);
    } finally {
      setIsSending(false);
    }
  };

  // Alternar estatus de Atendido (para Jefatura)
  const handleToggleAtendido = (msgId: string) => {
    let nextState = true;
    setMessages(prev => prev.map(m => {
      if (m.id === msgId) {
        nextState = !m.atendido;
        return { ...m, atendido: nextState, leido_por_jefe: true };
      }
      return m;
    }));

    try {
      const existing: string[] = JSON.parse(localStorage.getItem('rd_jefe_attended_replies') || '[]');
      let updated: string[];
      if (nextState) {
        updated = Array.from(new Set([...existing, String(msgId)]));
      } else {
        updated = existing.filter(id => id !== String(msgId));
      }
      localStorage.setItem('rd_jefe_attended_replies', JSON.stringify(updated));
    } catch (e) { }

    submitToServer('/rd-intranet/v1/marcar-mensaje-leido-jefe', { reply_id: msgId, atendido: nextState }).catch(() => { });
    window.dispatchEvent(new CustomEvent('rd_chat_read', { detail: { employee: activeEmployee, ids: [msgId] } }));
  };

  // Eliminar mensaje
  const handleDeleteMessage = async (msgId: string, msgText?: string) => {
    setMessages(prev => prev.filter(m => m.id !== msgId));

    try {
      // 1. Quitar de la cola local
      const qRaw = localStorage.getItem('rd_all_employee_replies_queue');
      if (qRaw) {
        const qList = JSON.parse(qRaw);
        const filteredQ = qList.filter((m: any) => m.id !== msgId);
        localStorage.setItem('rd_all_employee_replies_queue', JSON.stringify(filteredQ));
      }

      // 2. Agregar a lista negra de eliminados
      const delList: string[] = JSON.parse(localStorage.getItem('rd_deleted_chat_messages') || '[]');
      if (msgId && !delList.includes(msgId)) {
        delList.push(msgId);
        localStorage.setItem('rd_deleted_chat_messages', JSON.stringify(delList));
      }

      // 3. Notificar y borrar de la base de datos Supabase
      await submitToServer('/rd-intranet/v1/chat/delete', { id: msgId, mensaje: msgText });
      fetchConversations();
    } catch (e) {
      console.error('Error al eliminar mensaje:', e);
    }
  };

  // Filtrado y ordenamiento cronológico (más antiguos arriba, más recientes abajo)
  const filteredMessages = useMemo(() => {
    const cleanCurrent = (effectiveCurrentUser || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const cleanActive = (activeEmployee || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const activeIsArchived = isContactDeleted(activeEmployee) || conversations.some(c => {
      const cClean = (c.employee || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
      return c.isArchived && (cClean === cleanActive || cClean.includes(cleanActive) || cleanActive.includes(cClean));
    });

    const matchesActiveTarget = (val: string) => {
      if (!val || !cleanActive) return false;
      if (val === cleanActive || val.includes(cleanActive) || cleanActive.includes(val)) return true;
      if (cleanActive.includes('carmen') && val.includes('carmen')) return true;
      return false;
    };

    return messages
      .filter(m => {
        // Excluir alertas de gastos del chat personal entre colegas
        if ((m as any).tipo_alerta === 'gasto' || (m.mensaje || '').toLowerCase().includes('relación de gastos')) {
          return false;
        }

        const author = (m.author || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
        const recipient = (m.recipient || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

        // 0. Historial completo para cuentas dadas de baja consultadas por Jefatura
        const isArchivedBossMatch = isJefatura && activeIsArchived && (matchesActiveTarget(author) || matchesActiveTarget(recipient));

        // 1. Mensaje de mí para el contacto activo
        const isFromCurrentToActive =
          (author.includes(cleanCurrent) || cleanCurrent.includes(author)) &&
          (recipient.includes(cleanActive) || cleanActive.includes(recipient) || (isUserBoss(cleanActive) && recipient.includes('jefatura')));

        // 2. Mensaje del contacto activo para mí
        const isFromActiveToCurrent =
          (author.includes(cleanActive) || cleanActive.includes(author)) &&
          (recipient.includes(cleanCurrent) || cleanCurrent.includes(recipient) || !recipient || (isUserBoss(cleanCurrent) && recipient.includes('jefatura')));

        if (!isArchivedBossMatch && !isFromCurrentToActive && !isFromActiveToCurrent) {
          return false;
        }

        // Filtro por Atendidos / Pendientes
        if (filterMode === 'pendientes' && m.atendido) return false;
        if (filterMode === 'atendidos' && !m.atendido) return false;

        // Buscador de texto
        if (searchQuery.trim()) {
          const q = searchQuery.toLowerCase().trim();
          return (m.mensaje || '').toLowerCase().includes(q) || (m.author || '').toLowerCase().includes(q);
        }

        return true;
      })
      .sort((a, b) => {
        const parseIdTime = (id: string) => {
          if (!id) return 0;
          const parts = id.split('_');
          if (parts.length >= 2) {
            const num = parseInt(parts[1], 10);
            if (!isNaN(num) && num > 1000000) return num;
          }
          return 0;
        };
        const tA = (a.created_at ? new Date(a.created_at).getTime() : 0) || (a.fecha_timestamp ? a.fecha_timestamp * 1000 : 0) || parseIdTime(a.id);
        const tB = (b.created_at ? new Date(b.created_at).getTime() : 0) || (b.fecha_timestamp ? b.fecha_timestamp * 1000 : 0) || parseIdTime(b.id);
        if (tA && tB && tA !== tB) return tA - tB;
        return (a.fecha || '').localeCompare(b.fecha || '');
      });
  }, [activeEmployee, conversations, effectiveCurrentUser, filterMode, isContactDeleted, isJefatura, messages, searchQuery]);

  // Scroll automático fluido al fondo al cambiar de conversación o recibir mensajes
  useEffect(() => {
    activeEmployeeRef.current = activeEmployee;
    isUserScrolledUpRef.current = false;

    // Ejecutar scroll inmediato en el siguiente frame de renderizado
    const rAF = requestAnimationFrame(() => {
      if (chatContainerRef.current && !isUserTouchingRef.current) {
        chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
      }
    });

    // Un único respaldo breve a 60ms para cuando las fuentes o layout terminen de asentarse
    const t = setTimeout(() => {
      if (chatContainerRef.current && !isUserTouchingRef.current) {
        chatContainerRef.current.scrollTop = chatContainerRef.current.scrollHeight;
      }
    }, 60);

    return () => {
      cancelAnimationFrame(rAF);
      clearTimeout(t);
    };
  }, [activeEmployee, filteredMessages.length]);

  // Asegurar scroll al fondo al montar o cuando el contenedor cambia dimensiones
  useEffect(() => {
    const el = chatContainerRef.current;
    if (!el) return;
    const ro = new ResizeObserver(() => {
      if (!isUserTouchingRef.current && !isUserScrolledUpRef.current && el) {
        el.scrollTop = el.scrollHeight;
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  // Presets de respuestas rápidas
  const quickPresets = isJefatura ? [
    'Entendido y revisado.',
    'Por favor envíame el soporte.',
    'Revisa las correcciones indicadas.',
    'Aprobado, excelente trabajo.',
    '¿En qué estatus quedó este caso?'
  ] : [
    'Listo jefe, ya corregí este punto.',
    'Ya adjunté el comprobante en la bitácora.',
    'Tengo una duda con respecto a este expediente.',
    'En proceso, finalizo en la tarde.',
    'Entendido perfectamente.'
  ];

  const pendingCount = messages.filter(m => {
    if (m.atendido) return false;
    const fromBoss = isUserBoss(m.author, m.author_role);
    return isJefatura ? (!fromBoss && !m.leido_por_jefe) : (fromBoss && !m.leido_por_empleado);
  }).length;

  const attendedCount = messages.filter(m => m.atendido).length;

  const totalDirectoryUnread = useMemo(() => {
    return (conversations || []).reduce((acc, c) => {
      return acc + (isJefatura ? (c.unreadCountJefe || 0) : (c.unreadCountEmpleado || 0));
    }, 0);
  }, [conversations, isJefatura]);

  // Filtrado de contactos excluyendo al usuario logueado (manteniendo historial archivado solo para Jefatura)
  const filteredConversations = (conversations || []).filter(c => {
    if (!c || !c.employee) return false;
    const isArchivedOrDeleted = Boolean(c.isArchived) || isContactDeleted(c.employee);
    if (!isJefatura && isArchivedOrDeleted) return false;
    const empLower = (c.employee || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const currLower = (effectiveCurrentUser || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const isSelf = (empLower && currLower) ? (empLower.includes(currLower) || currLower.includes(empLower)) : false;
    if (isSelf) return false;
    if (!searchConversation) return true;
    const searchLow = (searchConversation || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    return empLower.includes(searchLow) || ((c.lastMessage || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().includes(searchLow));
  });

  return (
    <div
      className={`bg-[#0b141a] rounded-2xl sm:rounded-3xl shadow-2xl border border-white/10 overflow-hidden flex flex-col md:flex-row text-white h-[calc(100dvh-175px)] sm:h-[calc(100vh-210px)] min-h-[460px] md:min-h-[520px] max-h-[850px] ${className}`}
      style={{
        height: compactMode ? '580px' : undefined,
        minHeight: compactMode ? '580px' : undefined
      }}
    >

      {/* SIDEBAR DE CONVERSACIONES / DIRECTORIO DE LA FIRMA */}
      <div className={`w-full md:w-80 lg:w-96 bg-[#111b21] border-r border-white/5 flex flex-col shrink-0 h-full overflow-hidden transition-all duration-300 ${activeEmployee ? 'hidden md:flex' : 'flex'}`}>

        {/* Header del Sidebar */}
        <div className="p-3.5 bg-[#1f2c34] border-b border-white/5 flex items-center justify-between">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-full bg-emerald-600 flex items-center justify-center font-bold text-white shadow-sm ring-2 ring-emerald-400/30">
              <ShieldCheck className="w-5 h-5" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white">Directorio KANT</h3>
              <p className="text-[10px] text-emerald-400 flex items-center gap-1 font-medium">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
                <span>{effectiveCurrentUser} • Conectado</span>
              </p>
            </div>
          </div>

          <div className="flex items-center gap-1">
            {totalDirectoryUnread > 0 && (
              <button
                onClick={handleMarkAllRead}
                title="Marcar todos los chats como leídos"
                className="px-2.5 py-1 text-[11px] font-bold text-emerald-300 hover:text-white bg-emerald-500/20 hover:bg-emerald-500/30 border border-emerald-500/30 rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-sm active:scale-95"
              >
                <CheckCheck className="w-3.5 h-3.5 text-emerald-400" />
                <span>Marcar Leído</span>
              </button>
            )}
            <button
              onClick={() => {
                fetchConversations();
                if (activeEmployee) fetchMessages(false);
              }}
              title="Actualizar mensajes"
              className="p-2 text-slate-400 hover:text-white hover:bg-white/5 rounded-full transition-colors cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-emerald-400' : ''}`} />
            </button>
          </div>
        </div>

        {/* Buscador de Empleados / Chats */}
        <div className="p-2.5 border-b border-white/5 bg-[#111b21]">
          <div className="relative">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar conversación..."
              value={searchConversation}
              onChange={(e) => setSearchConversation(e.target.value)}
              className="w-full pl-9 pr-3 py-1.5 bg-[#202c33] rounded-xl text-xs text-white placeholder-slate-400 outline-none border border-transparent focus:border-emerald-500/40 transition-all font-normal"
            />
            {searchConversation && (
              <button onClick={() => setSearchConversation('')} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white">
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>

        {/* Lista de Chats / Empleados */}
        <div className="flex-1 overflow-y-auto divide-y divide-white/5">
          {filteredConversations.map((conv, cIdx) => {
            const isArchived = Boolean(conv.isArchived) || isContactDeleted(conv.employee);
            const activeNorm = (activeEmployee || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
            const convNorm = (conv.employee || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
            const isActive = Boolean(activeNorm) && activeNorm === convNorm;
            const contactUnread = isJefatura ? conv.unreadCountJefe : conv.unreadCountEmpleado;

            return (
              <button
                key={cIdx}
                type="button"
                onClick={() => {
                  setActiveEmployee(conv.employee);
                  setConversations(prev => prev.map(c =>
                    c.employee === conv.employee ? { ...c, unreadCountJefe: 0, unreadCountEmpleado: 0, unreadCount: 0 } : c
                  ));
                  submitToServer('/rd-intranet/v1/chat/mark-read', {
                    is_jefatura: isJefatura,
                    employee: conv.employee,
                    user: effectiveCurrentUser
                  }).catch(() => { });
                }}
                className={`w-full p-3 flex items-start gap-3 text-left transition-colors cursor-pointer relative ${isActive ? 'bg-[#2a3942]' : 'hover:bg-[#202c33]/60'
                  } ${isArchived ? 'opacity-85' : ''}`}
              >
                <div className="relative shrink-0">
                  <div className={`w-10 h-10 rounded-full border border-white/10 flex items-center justify-center text-white font-bold text-sm shadow-xs ${isArchived ? 'bg-rose-900/40 text-rose-200 border-rose-500/30' : isUserBoss(conv.employee) ? 'bg-blue-600/30 text-blue-200' : 'bg-[#202c33]'
                    }`}>
                    {(conv.employee || 'U').charAt(0).toUpperCase()}
                  </div>
                  <span
                    className={`absolute bottom-0 right-0 w-2.5 h-2.5 rounded-full border-2 border-[#111b21] ${isArchived ? 'bg-rose-500' : isUserBoss(conv.employee) ? 'bg-blue-400' : 'bg-emerald-400'
                      }`}
                    title={isArchived ? 'Ex-empleado • Historial de solo lectura' : isUserBoss(conv.employee) ? 'Socio Director / Jefatura' : 'Equipo KANT'}
                  ></span>
                </div>

                <div className="flex-1 min-w-0">
                  <div className="flex items-center justify-between gap-1 mb-0.5">
                    <div className="flex items-center gap-1.5 min-w-0">
                      <h4 className="text-xs font-bold text-white truncate">{conv.employee}</h4>
                      {isArchived && (
                        <span className="px-1.5 py-0.2 rounded bg-rose-500/20 text-rose-300 border border-rose-500/30 text-[9px] font-black uppercase shrink-0">
                          Baja
                        </span>
                      )}
                    </div>
                    {conv.lastMessageTime && (
                      <span className="text-[10px] text-slate-400 shrink-0">{conv.lastMessageTime.split(',')[1] || conv.lastMessageTime}</span>
                    )}
                  </div>

                  <p className="text-[11px] text-slate-400 truncate flex items-center gap-1">
                    {conv.lastMessageIsMe && (
                      <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb] shrink-0 inline" />
                    )}
                    <span>{conv.lastMessage || 'Conversación activa'}</span>
                  </p>
                </div>

                {!isActive && contactUnread > 0 && (
                  <span className="px-2 py-0.5 bg-emerald-500 text-slate-950 font-black rounded-full text-[10px] shadow-sm shrink-0 self-center animate-pulse">
                    {contactUnread}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Footer de Estado */}
        <div className="p-3 bg-[#182229] border-t border-white/5 text-[11px] text-slate-400 flex items-center justify-between">
          <span className="flex items-center gap-1.5">
            <Users className="w-3.5 h-3.5 text-emerald-400" />
            <span>{filteredConversations.length} Contacto(s)</span>
          </span>
          {totalDirectoryUnread > 0 ? (
            <span className="text-emerald-400 font-bold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400 animate-pulse"></span>
              {totalDirectoryUnread} sin leer
            </span>
          ) : pendingCount > 0 ? (
            <span className="text-sky-400 font-bold flex items-center gap-1">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400 animate-pulse"></span>
              {pendingCount} pendientes
            </span>
          ) : null}
        </div>
      </div>

      {/* ÁREA PRINCIPAL DE CHAT (VENTANA DE CONVERSACIÓN) */}
      <div className={`flex-1 flex flex-col h-full overflow-hidden bg-[#0b141a] relative ${!activeEmployee ? 'hidden md:flex' : 'flex'}`}>
        {!activeEmployee ? (
          <div className="flex-1 hidden md:flex flex-col items-center justify-center p-8 text-center text-slate-400 bg-[#0b141a]">
            <div className="w-20 h-20 rounded-3xl bg-[#111b21] border border-white/10 flex items-center justify-center mb-5 text-emerald-400 shadow-2xl ring-1 ring-emerald-500/20">
              <MessageSquare className="w-10 h-10" />
            </div>
            <h3 className="text-lg font-bold text-white mb-2 tracking-tight">Directorio KANT</h3>
            <p className="text-xs text-slate-400 max-w-sm leading-relaxed mb-6 font-normal">
              Selecciona una conversación del panel izquierdo para comenzar a chatear en tiempo real con Jefatura o tu equipo.
            </p>
            <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-[#182229] border border-white/5 text-[11px] text-blue-300/80 shadow-md">
              <ShieldCheck className="w-4 h-4 text-blue-400 shrink-0" />
              <span>Canal oficial confidencial de Román & Delgado • Encriptación interna</span>
            </div>
          </div>
        ) : (
          <>
            {/* WHATSAPP-STYLE HEADER */}
            <div className="bg-[#1f2c34] px-3.5 py-3 sm:px-5 sm:py-3.5 border-b border-white/5 flex items-center justify-between gap-3 text-white">
              <div className="flex items-center gap-2.5 sm:gap-3 min-w-0">
                {/* Back button for mobile */}
                <button
                  onClick={() => setActiveEmployee('')}
                  className="md:hidden p-1.5 -ml-1 text-slate-300 hover:text-white rounded-full hover:bg-white/5 transition-colors cursor-pointer"
                  title="Volver al Directorio"
                >
                  <ArrowLeft className="w-5 h-5" />
                </button>
                <div className="relative shrink-0">
                  <div className={`w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center text-white font-bold text-xs sm:text-sm shadow-md ring-2 ${isContactDeleted(activeEmployee)
                    ? 'bg-rose-700 ring-rose-400/30'
                    : isUserBoss(activeEmployee)
                      ? 'bg-blue-600 ring-blue-400/30'
                      : 'bg-emerald-600 ring-emerald-400/30'
                    }`}>
                    {isContactDeleted(activeEmployee) ? <X className="w-4 h-4 sm:w-5 sm:h-5 text-white" /> : isUserBoss(activeEmployee) ? <ShieldCheck className="w-4 h-4 sm:w-5 sm:h-5" /> : <User className="w-4 h-4 sm:w-5 sm:h-5" />}
                  </div>
                  <span
                    className={`absolute bottom-0 right-0 w-2.5 h-2.5 sm:w-3 sm:h-3 rounded-full border-2 border-[#1f2c34] ${isContactDeleted(activeEmployee)
                      ? 'bg-rose-500'
                      : isUserBoss(activeEmployee)
                        ? 'bg-blue-400'
                        : 'bg-emerald-400'
                      }`}
                    title={isContactDeleted(activeEmployee) ? 'Cuenta dada de baja' : isUserBoss(activeEmployee) ? 'Jefatura' : 'Equipo KANT'}
                  ></span>
                </div>

                <div className="min-w-0">
                  <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap">
                    <h3 className="text-xs sm:text-base font-bold text-white truncate max-w-[140px] sm:max-w-xs">
                      {activeEmployee}
                    </h3>
                    <span className={`px-2 py-0.5 rounded-full text-[8.5px] sm:text-[9px] font-black uppercase tracking-wider ${isContactDeleted(activeEmployee)
                      ? 'bg-rose-500/20 text-rose-300 border border-rose-500/30'
                      : isUserBoss(activeEmployee)
                        ? 'bg-blue-500/20 text-blue-300 border border-blue-500/30'
                        : 'bg-emerald-500/20 text-emerald-300 border border-emerald-500/30'
                      }`}>
                      {isContactDeleted(activeEmployee) ? 'Inactivo / Baja' : isUserBoss(activeEmployee) ? 'Jefatura' : 'Equipo'}
                    </span>
                  </div>
                  <p className="text-[10px] sm:text-[11px] text-slate-400 flex items-center gap-1.5">
                    {isContactDeleted(activeEmployee) ? (
                      <>
                        <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
                        <span className="text-rose-400 font-medium">Cuenta dada de baja • Acceso denegado</span>
                      </>
                    ) : (
                      <>
                        <span className={`w-1.5 h-1.5 rounded-full ${isUserBoss(activeEmployee) ? 'bg-blue-400' : 'bg-emerald-400'}`}></span>
                        <span className="text-slate-300 font-medium">
                          {isUserBoss(activeEmployee) ? 'Socio Director • Despacho Román & Delgado' : 'Equipo KANT • Canal Oficial'}
                        </span>
                      </>
                    )}
                  </p>
                </div>
              </div>

              {/* Botones de Control y Filtros */}
              <div className="flex items-center gap-1.5 sm:gap-2">
                {/* Segmented Filter Pills */}
                <div className="hidden sm:flex items-center bg-[#111b21] p-0.5 rounded-xl border border-white/5 text-[11px]">
                  <button
                    type="button"
                    onClick={() => setFilterMode('todos')}
                    className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${filterMode === 'todos' ? 'bg-[#2a3942] text-white shadow-xs' : 'text-slate-400 hover:text-slate-200'
                      }`}
                  >
                    Todos ({filteredMessages.length})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('pendientes')}
                    className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer flex items-center gap-1 ${filterMode === 'pendientes' ? 'bg-[#2a3942] text-sky-400 shadow-xs' : 'text-slate-400 hover:text-slate-200'
                      }`}
                  >
                    Pendientes ({pendingCount})
                  </button>
                  <button
                    type="button"
                    onClick={() => setFilterMode('atendidos')}
                    className={`px-2.5 py-1 rounded-lg font-bold transition-all cursor-pointer ${filterMode === 'atendidos' ? 'bg-[#2a3942] text-emerald-400 shadow-xs' : 'text-slate-400 hover:text-slate-200'
                      }`}
                  >
                    Atendidos ({attendedCount})
                  </button>
                </div>

                <button
                  onClick={() => setSearchQuery(searchQuery ? '' : ' ')}
                  title="Buscar en mensajes"
                  className={`p-2 rounded-full transition-colors cursor-pointer ${searchQuery ? 'bg-emerald-600 text-white' : 'text-slate-400 hover:text-white hover:bg-white/5'
                    }`}
                >
                  <Search className="w-4 h-4" />
                </button>

                <button
                  onClick={() => fetchMessages(false)}
                  title="Sincronizar mensajes"
                  className="p-2 text-slate-400 hover:text-white hover:bg-white/5 rounded-full transition-colors cursor-pointer"
                >
                  <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin text-emerald-400' : ''}`} />
                </button>
              </div>
            </div>

            {/* SEARCH BAR ACTIVA */}
            {searchQuery !== '' && (
              <div className="bg-[#111b21] px-4 py-2 border-b border-white/5 flex items-center gap-2 animate-in slide-in-from-top-1">
                <Search className="w-3.5 h-3.5 text-slate-400" />
                <input
                  type="text"
                  placeholder="Buscar en esta conversación..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  className="w-full bg-transparent text-xs text-white placeholder-slate-500 outline-none"
                />
                {searchQuery && (
                  <button onClick={() => setSearchQuery('')} className="text-slate-400 hover:text-white text-xs">
                    <X className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            )}

            {/* CHAT MESSAGES BODY */}
            <div
              ref={chatContainerRef}
              onScroll={() => {
                const el = chatContainerRef.current;
                if (!el) return;
                const dist = el.scrollHeight - el.scrollTop - el.clientHeight;
                isUserScrolledUpRef.current = dist > 120;
              }}
              onTouchStart={() => {
                isUserTouchingRef.current = true;
              }}
              onTouchEnd={() => {
                setTimeout(() => {
                  isUserTouchingRef.current = false;
                }, 120);
              }}
              onTouchCancel={() => {
                isUserTouchingRef.current = false;
              }}
              className="flex-1 overflow-y-auto p-3.5 sm:p-5 space-y-3 relative overscroll-contain"
              style={{
                backgroundColor: '#0b141a',
                backgroundImage: 'radial-gradient(#1f2c34 1px, transparent 1px)',
                backgroundSize: '20px 20px',
                WebkitOverflowScrolling: 'touch',
                overscrollBehaviorY: 'contain',
                touchAction: 'pan-y'
              }}
            >
              {/* Security & Confidentiality notice */}
              <div className="flex justify-center">
                <div className="bg-[#182229] border border-white/5 rounded-xl px-3.5 py-1.5 text-center shadow-sm max-w-sm">
                  <p className="text-[10px] text-emerald-300/90 font-medium flex items-center justify-center gap-1.5">
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                    Canal oficial confidencial de Román & Delgado • Encriptación interna
                  </p>
                </div>
              </div>

              {filteredMessages.length === 0 ? (
                <div className="flex flex-col items-center justify-center h-48 text-center text-slate-400 space-y-2">
                  <div className="w-12 h-12 rounded-2xl bg-white/5 flex items-center justify-center text-slate-500">
                    <MessageSquare className="w-6 h-6" />
                  </div>
                  <p className="text-xs font-medium">No hay mensajes aún en esta conversación.</p>
                  <p className="text-[11px] text-slate-500">Escribe abajo o selecciona una respuesta rápida para iniciar el diálogo.</p>
                </div>
              ) : (
                filteredMessages.map((msg, index) => {
                  const cleanAuthor = (msg.author || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
                  const cleanCurrent = (effectiveCurrentUser || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();

                  const isSystemNotification = (msg as any).tipo_alerta === 'gasto' ||
                    (msg.mensaje || '').toLowerCase().includes('relación de gastos') ||
                    (msg.titulo || '').toLowerCase().includes('gastos');

                  // REGLA FUNDAMENTAL DE ALINEACIÓN:
                  // isMe = true (Tú a la DERECHA en verde) solo si el autor coincide con el usuario actualmente logueado y NO es un aviso del sistema
                  const isMe = !isSystemNotification && (
                    cleanAuthor === cleanCurrent ||
                    (cleanCurrent.includes('victor') && cleanAuthor.includes('victor')) ||
                    (cleanCurrent.includes('luis') && !cleanCurrent.includes('carmen') && !cleanCurrent.includes('castillo') && cleanAuthor.includes('luis') && !cleanAuthor.includes('carmen') && !cleanAuthor.includes('castillo')) ||
                    (cleanCurrent.includes('carmen') && cleanAuthor.includes('carmen')) ||
                    (cleanCurrent.includes('castillo') && cleanAuthor.includes('castillo')) ||
                    (cleanCurrent.includes('mariela') && cleanAuthor.includes('mariela')) ||
                    (cleanCurrent.includes('hector') && cleanAuthor.includes('hector')) ||
                    (cleanCurrent.includes('oscar') && cleanAuthor.includes('oscar'))
                  );

                  // REGLA DE DOBLE CHECK AZUL:
                  // Un mensaje propio (isMe) está LEÍDO si el destinatario abrió y leyó la conversación
                  const isReadByRecipient = isMe && (
                    msg.atendido === true ||
                    (isUserBoss(msg.recipient || activeEmployee) ? msg.leido_por_jefe : msg.leido_por_empleado)
                  );

                  const headerLabel = isSystemNotification
                    ? 'Notificación del Sistema (Gastos)'
                    : (isMe ? 'Tú' : (msg.author || activeEmployee));

                  const canDelete = isMe || isJefatura || isSystemNotification;

                  const prevMsg = index > 0 ? filteredMessages[index - 1] : null;
                  const meta = formatChatMessageMeta(msg);
                  const prevMeta = prevMsg ? formatChatMessageMeta(prevMsg) : null;
                  const showDateDivider = !prevMeta || prevMeta.dateGroupKey !== meta.dateGroupKey;

                  return (
                    <React.Fragment key={msg.id}>
                      {/* SEPARADOR DE FECHA ESTILO WHATSAPP */}
                      {showDateDivider && (
                        <div className="flex justify-center my-2.5 select-none pointer-events-none sticky top-1 z-10">
                          <span className="bg-[#182229]/95 text-slate-300 text-[10px] font-bold px-3 py-1 rounded-full border border-white/10 shadow-md backdrop-blur-md uppercase tracking-wider">
                            {meta.dividerTitle}
                          </span>
                        </div>
                      )}

                      <div
                        className={`flex flex-col ${isSystemNotification ? 'items-center my-2' : (isMe ? 'items-end' : 'items-start')} group`}
                      >
                        <div
                          className={`max-w-[85%] sm:max-w-[75%] rounded-2xl p-3 sm:p-3.5 shadow-md relative transition-all ${isSystemNotification
                            ? 'bg-[#182229] border border-blue-500/30 text-blue-100 rounded-2xl text-center'
                            : (isMe
                              ? 'bg-[#005c4b] text-white rounded-tr-xs'
                              : 'bg-[#202c33] text-slate-100 rounded-tl-xs')
                            } ${msg.atendido ? 'ring-1 ring-emerald-400/40' : ''}`}
                        >
                          {/* Header de la burbuja */}
                          <div className={`flex items-center ${isSystemNotification ? 'justify-center' : 'justify-between'} gap-3 mb-1`}>
                            <span className={`text-[10px] font-black uppercase tracking-wider flex items-center gap-1.5 ${isSystemNotification ? 'text-blue-400' : (isMe ? 'text-emerald-200' : 'text-blue-400')
                              }`}>
                              {isSystemNotification && <Receipt className="w-3.5 h-3.5 text-blue-400" />}
                              {headerLabel}
                            </span>
                            {msg.atendido && !isSystemNotification && (
                              <span className="px-1.5 py-0.2 rounded text-[8px] font-black uppercase tracking-wider bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 flex items-center gap-1">
                                <CheckCircle2 className="w-2.5 h-2.5" /> Atendido
                              </span>
                            )}
                          </div>

                          {/* Texto del mensaje */}
                          <p className={`text-xs sm:text-sm font-normal leading-relaxed whitespace-pre-wrap select-text ${isSystemNotification ? 'text-blue-200/90' : ''}`}>
                            {msg.mensaje}
                          </p>

                          {/* Footer con hora estilo WhatsApp, checks de lectura y botón de eliminar */}
                          <div className="flex items-center justify-end gap-1.5 mt-1 text-[9.5px] text-white/60 font-medium">
                            {canDelete && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  setDeleteConfirm({
                                    isOpen: true,
                                    msgId: msg.id,
                                    msgText: msg.mensaje
                                  });
                                }}
                                title={isMe ? 'Eliminar tu mensaje' : 'Eliminar mensaje (Jefatura)'}
                                className="opacity-60 sm:opacity-0 sm:group-hover:opacity-100 hover:text-rose-400 p-1 hover:bg-white/10 rounded transition-all cursor-pointer mr-1"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            )}

                            {/* HORA Y FECHA TIPO WHATSAPP */}
                            <span
                              className="font-mono text-[9.5px] text-white/70 opacity-80 whitespace-nowrap tracking-tight"
                              title={meta.dateFormatted ? `${meta.dateFormatted} • ${meta.timeFormatted}` : meta.timeFormatted}
                            >
                              {meta.fullLabel}
                            </span>

                            {/* ICONOS DE ESTADO DE LECTURA (DOBLE CHECK AZUL COMO WHATSAPP) */}
                            {isMe && (
                              isReadByRecipient ? (
                                <span title="Leído por el destinatario (Doble Check Azul)">
                                  <CheckCheck className="w-3.5 h-3.5 text-[#53bdeb] shrink-0" />
                                </span>
                              ) : (
                                <span title="Enviado / Entregado (Doble Check Gris)">
                                  <CheckCheck className="w-3.5 h-3.5 text-white/60 shrink-0" />
                                </span>
                              )
                            )}
                          </div>

                          {/* Acciones de Jefatura (Marcar como Atendido) */}
                          {isJefatura && !isMe && (
                            <div className="mt-2 pt-1.5 border-t border-white/5 flex items-center justify-end">
                              <button
                                onClick={() => handleToggleAtendido(msg.id)}
                                className={`text-[10px] font-bold px-2 py-0.5 rounded-md flex items-center gap-1 transition-all cursor-pointer ${msg.atendido
                                  ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30'
                                  : 'bg-white/5 text-slate-300 hover:bg-white/10 hover:text-white'
                                  }`}
                              >
                                <CheckCircle2 className="w-3 h-3" />
                                {msg.atendido ? 'Atendido' : 'Marcar como Atendido'}
                              </button>
                            </div>
                          )}
                        </div>
                      </div>
                    </React.Fragment>
                  );
                })
              )}
              {/* Espaciador inferior */}
              <div className="h-1 w-full pointer-events-none" />
            </div>

            {isContactDeleted(activeEmployee) ? (
              <div className="bg-[#182229] px-4 py-3 border-t border-white/5 text-center">
                <p className="text-xs font-semibold text-rose-300/90">
                  Historial de solo lectura • {activeEmployee} fue dado de baja y no admite nuevos mensajes.
                </p>
              </div>
            ) : (
              <>
                {/* QUICK REPLY PRESETS */}
                <div className="bg-[#111b21] px-3 py-2 border-t border-white/5 flex items-center gap-1.5 overflow-x-auto scrollbar-none">
                  <span className="text-[10px] text-slate-500 font-bold uppercase tracking-wider shrink-0 flex items-center gap-1 pl-1">
                    <Zap className="w-3 h-3 text-blue-400" /> Rápidas:
                  </span>
                  {quickPresets.map((preset, pIdx) => (
                    <button
                      key={pIdx}
                      onClick={() => handleSend(preset)}
                      className="flex-shrink-0 px-2.5 py-1 rounded-full bg-[#202c33] hover:bg-emerald-600/30 hover:border-emerald-500/40 text-slate-300 hover:text-white border border-white/5 text-[11px] font-medium transition-all cursor-pointer whitespace-nowrap"
                    >
                      {preset}
                    </button>
                  ))}
                </div>

                {/* WHATSAPP-STYLE INPUT BAR */}
                <div className="bg-[#1f2c34] p-3 sm:p-3.5 border-t border-white/5 flex items-center gap-2">
                  <input
                    type="text"
                    placeholder={activeEmployee ? `Escribe un mensaje a ${activeEmployee}...` : "Escribe tu mensaje..."}
                    value={inputText}
                    onChange={(e) => setInputText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.shiftKey) {
                        e.preventDefault();
                        handleSend();
                      }
                    }}
                    className="flex-1 bg-[#2a3942] text-white placeholder-slate-400 text-xs sm:text-sm px-4 py-2.5 rounded-2xl outline-none border border-transparent focus:border-emerald-500/50 transition-all font-normal"
                  />

                  <button
                    onClick={() => handleSend()}
                    disabled={!inputText.trim() || isSending}
                    className={`w-10 h-10 rounded-full flex items-center justify-center transition-all cursor-pointer shadow-md ${inputText.trim() && !isSending
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white scale-105 active:scale-95'
                      : 'bg-[#2a3942] text-slate-500 cursor-not-allowed'
                      }`}
                    title="Enviar mensaje"
                  >
                    <Send className="w-4 h-4 ml-0.5" />
                  </button>
                </div>
              </>
            )}
          </>
        )}

      </div>

      {/* MODAL DE CONFIRMACIÓN PARA ELIMINAR MENSAJE */}
      <SystemAlertModal
        isOpen={deleteConfirm.isOpen}
        type="warning"
        title="¿Eliminar Mensaje?"
        message="¿Estás seguro de que deseas eliminar este mensaje? Se removerá de forma permanente de la conversación."
        confirmText="Sí, Eliminar"
        cancelText="Cancelar"
        showCancel={true}
        onClose={() => setDeleteConfirm({ isOpen: false, msgId: '', msgText: '' })}
        onConfirm={() => {
          handleDeleteMessage(deleteConfirm.msgId, deleteConfirm.msgText);
          setDeleteConfirm({ isOpen: false, msgId: '', msgText: '' });
        }}
      />
    </div>
  );
};

export default LiveChatModule;
