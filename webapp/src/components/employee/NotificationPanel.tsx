import React, { useState, useMemo, useEffect } from 'react';
import {
  MessageSquare,
  AlertCircle,
  CheckCircle2,
  Search,
  CheckCheck,
  Inbox,
  Edit3,
  RotateCcw,
  Calendar,
  CornerDownRight,
  ShieldCheck,
  X,
  Wallet,
  Image as ImageIcon,
  Eye,
  Download,
  ChevronDown,
  ChevronUp,
  FileText,
  ExternalLink
} from 'lucide-react';
import { checkIsFromBoss } from '../chat/WhatsAppStyleChat';
import { normalizeSupervisorName, supabaseGetRecibosNomina } from '../../lib/supabaseAdapter';
import PaginationBar from '../common/PaginationBar';
import { exportarReciboNominaPDF } from '../../lib/pdfExportNomina';

export interface Notification {
  id: string | number;
  cloudRowId?: string | number;
  post_id?: number | string;
  type: string;
  title: string;
  message: string;
  sender: string;
  read: boolean;
  confirmedAt?: string;
  requiresAck?: boolean;
  date?: string;
  detalles?: string[];
  recibo_id?: string;
  montoVes?: number;
  montoUsd?: number;
  referenciaPago?: string;
  banco?: string;
  comprobanteBase64?: string;
  comprobanteUrl?: string;
  attachmentUrl?: string;
  attachmentName?: string;
  respuestas?: Array<{
    id: string;
    mensaje: string;
    fecha: string;
    author: string;
  }>;
}

interface NotificationPanelProps {
  notifications: Notification[];
  setNotifications: React.Dispatch<React.SetStateAction<Notification[]>>;
  onNavigate?: (tab: any) => void;
  onMarkAsRead?: (id: string | number) => void;
  onOpenChat?: (targetUser: string) => void;
}

export default function NotificationPanel({ notifications, setNotifications, onNavigate, onMarkAsRead, onOpenChat }: NotificationPanelProps) {
  const [filterTab, setFilterTab] = useState<'unread' | 'read' | 'all'>('unread');
  const [typeFilter, setTypeFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(5);

  const [captureModalImg, setCaptureModalImg] = useState<{ url: string; title: string } | null>(null);
  const [downloadingReciboId, setDownloadingReciboId] = useState<string | null>(null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const toggleExpand = (id: string | number) => {
    const k = String(id);
    setExpandedIds(prev => ({ ...prev, [k]: !prev[k] }));
  };
  const [localRepliesMap, setLocalRepliesMap] = useState<Record<string, any[]>>(() => {
    try {
      return JSON.parse(localStorage.getItem('rd_local_employee_replies') || '{}');
    } catch (e) {
      return {};
    }
  });

  // Limpieza de mensajes de prueba previos (solo frases de prueba iniciales)
  useEffect(() => {
    try {
      const isInitialDummy = (txt: string) => {
        const clean = (txt || '').toLowerCase().trim();
        return clean.includes('tengo una duda con respecto a este punto') || clean === 'probando';
      };

      const qRaw = localStorage.getItem('rd_all_employee_replies_queue');
      if (qRaw) {
        const qList = JSON.parse(qRaw);
        if (Array.isArray(qList)) {
          const cleaned = qList.filter((m: any) => !isInitialDummy(m.mensaje));
          localStorage.setItem('rd_all_employee_replies_queue', JSON.stringify(cleaned));
        }
      }

      const mapRaw = localStorage.getItem('rd_local_employee_replies');
      if (mapRaw) {
        const map = JSON.parse(mapRaw);
        let changed = false;
        Object.keys(map).forEach(k => {
          if (Array.isArray(map[k])) {
            const initialLen = map[k].length;
            map[k] = map[k].filter((m: any) => !isInitialDummy(m.mensaje));
            if (map[k].length !== initialLen) changed = true;
          }
        });
        if (changed) {
          localStorage.setItem('rd_local_employee_replies', JSON.stringify(map));
          setLocalRepliesMap(map);
        }
      }
    } catch (e) { }
  }, []);

  const handleMarkAsRead = (id: string | number) => {
    if (onMarkAsRead) {
      onMarkAsRead(id);
      return;
    }
    const newNotifs = notifications.map(n => {
      if (String(n.id) === String(id)) {
        localStorage.setItem(`rd_notif_read_${n.id}`, 'true');
        return { ...n, read: true };
      }
      return n;
    });
    setNotifications(newNotifs);
  };

  const handleMarkAsUnread = (id: string | number) => {
    const newNotifs = notifications.map(n => {
      if (String(n.id) === String(id)) {
        localStorage.removeItem(`rd_notif_read_${n.id}`);
        return { ...n, read: false };
      }
      return n;
    });
    setNotifications(newNotifs);
  };

  const handleMarkAllAsRead = () => {
    const unreadItems = notifications.filter(n => !n.read);
    const newNotifs = notifications.map(n => {
      localStorage.setItem(`rd_notif_read_${n.id}`, 'true');
      return { ...n, read: true };
    });
    setNotifications(newNotifs);
    if (onMarkAsRead) {
      unreadItems.forEach(n => onMarkAsRead(n.id));
    }
  };

  const unreadCount = notifications.filter(n => !n.read).length;
  const readCount = notifications.filter(n => n.read).length;
  const totalCount = notifications.length;

  // Filtrado reactivo
  const filteredNotifications = useMemo(() => {
    return notifications.filter(n => {
      // 1. Filtro por estado de lectura
      if (filterTab === 'unread' && n.read) return false;
      if (filterTab === 'read' && !n.read) return false;

      // 2. Filtro por tipo
      if (typeFilter !== 'all') {
        if (typeFilter === 'changes' && n.type !== 'changes') return false;
        if (typeFilter === 'llamado_atencion' && n.type !== 'llamado_atencion') return false;
        if (typeFilter === 'instruction' && n.type !== 'instruction') return false;
        if (typeFilter === 'feedback' && n.type !== 'feedback') return false;
        if (typeFilter === 'pago' && n.type !== 'pago') return false;
        if (typeFilter === 'agenda' && n.type !== 'agenda') return false;
      }

      // 3. Buscador por texto
      if (searchQuery.trim() !== '') {
        const query = searchQuery.toLowerCase().trim();
        const inTitle = (n.title || '').toLowerCase().includes(query);
        const inMessage = (n.message || '').toLowerCase().includes(query);
        const inSender = (n.sender || '').toLowerCase().includes(query);
        const inDate = (n.date || '').toLowerCase().includes(query);
        const inDetalles = Array.isArray(n.detalles) && n.detalles.some(d => d.toLowerCase().includes(query));
        return inTitle || inMessage || inSender || inDate || inDetalles;
      }

      return true;
    });
  }, [notifications, filterTab, typeFilter, searchQuery]);

  const totalPages = Math.ceil(filteredNotifications.length / itemsPerPage) || 1;
  const validCurrentPage = Math.min(currentPage, totalPages);
  const paginatedList = filteredNotifications.slice((validCurrentPage - 1) * itemsPerPage, validCurrentPage * itemsPerPage);

  const getTypeBadge = (type: string) => {
    switch (type) {
      case 'approval':
        return (
          <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-800 text-[10px] font-black uppercase tracking-wider rounded-full border border-emerald-200 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-500"></span>
            Bitácora Aprobada
          </span>
        );
      case 'changes':
        return (
          <span className="px-2.5 py-0.5 bg-rose-100 text-rose-800 text-[10px] font-black uppercase tracking-wider rounded-full border border-rose-200 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-500"></span>
            Modificación Jefatura
          </span>
        );
      case 'llamado_atencion':
        return (
          <span className="px-2.5 py-0.5 bg-rose-100 text-rose-900 text-[10px] font-black uppercase tracking-wider rounded-full border border-rose-300 flex items-center gap-1 shadow-2xs">
            <span className="w-1.5 h-1.5 rounded-full bg-rose-600 animate-pulse"></span>
            Llamado de Atención Oficial
          </span>
        );
      case 'instruction':
        return (
          <span className="px-2.5 py-0.5 bg-indigo-100 text-indigo-900 text-[10px] font-black uppercase tracking-wider rounded-full border border-indigo-200 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-indigo-600"></span>
            Comunicado / Instrucción
          </span>
        );
      case 'pago':
        return (
          <span className="px-2.5 py-0.5 bg-emerald-100 text-emerald-950 text-[10px] font-black uppercase tracking-wider rounded-full border border-emerald-300 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-emerald-600"></span>
            Pago de Nómina Realizado
          </span>
        );
      case 'agenda':
        return (
          <span className="px-2.5 py-0.5 bg-sky-100 text-sky-900 text-[10px] font-extrabold uppercase tracking-wider rounded-md border border-sky-300 flex items-center gap-1">
            Agenda &amp; Audiencias
          </span>
        );
      default:
        return (
          <span className="px-2.5 py-0.5 bg-blue-100 text-blue-800 text-[10px] font-black uppercase tracking-wider rounded-full border border-blue-200 flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full bg-blue-500"></span>
            Observación de Bitácora
          </span>
        );
    }
  };

  return (
    <div className="space-y-5 animate-in fade-in duration-300">

      {/* 1. BARRA SUPERIOR DE FILTROS, PESTAÑAS Y BÚSQUEDA */}
      <div className="flex flex-col gap-3 bg-slate-50/80 p-3.5 rounded-2xl border border-slate-200/80">

        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Pestañas de Estado de Lectura */}
          <div className="flex flex-wrap items-center gap-1.5 bg-white p-1 rounded-xl border border-slate-200 shadow-xs max-w-full">
            <button
              type="button"
              onClick={() => { setFilterTab('unread'); setCurrentPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${filterTab === 'unread'
                  ? 'bg-blue-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-slate-50'
                }`}
            >
              <span>No Leídos</span>
              {unreadCount > 0 && (
                <span className={`px-1.5 py-0.2 rounded-full text-[10px] font-bold ${filterTab === 'unread' ? 'bg-white text-blue-700' : 'bg-rose-500 text-white'
                  }`}>
                  {unreadCount}
                </span>
              )}
            </button>

            <button
              type="button"
              onClick={() => { setFilterTab('read'); setCurrentPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${filterTab === 'read'
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-blue-700 hover:bg-blue-50/70'
                }`}
            >
              <span>Leídos</span>
              <span className="text-[10px] opacity-70">({readCount})</span>
            </button>

            <button
              type="button"
              onClick={() => { setFilterTab('all'); setCurrentPage(1); }}
              className={`px-3 py-1.5 rounded-lg text-xs font-black transition-all flex items-center gap-1.5 cursor-pointer ${filterTab === 'all'
                  ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                  : 'text-slate-600 hover:text-blue-700 hover:bg-blue-50/70'
                }`}
            >
              <span>Todos</span>
              <span className="text-[10px] opacity-70">({totalCount})</span>
            </button>
          </div>

          {unreadCount > 0 && (
            <button
              type="button"
              onClick={handleMarkAllAsRead}
              title="Marcar todos como leídos"
              className="px-3 py-1.5 bg-white hover:bg-slate-100 text-blue-600 font-bold text-xs rounded-xl border border-slate-200 transition-colors flex items-center gap-1.5 shrink-0 shadow-xs cursor-pointer"
            >
              <CheckCheck className="w-3.5 h-3.5" />
              <span>Marcar todos</span>
            </button>
          )}
        </div>

        {/* Buscador y Filtro por Categoría */}
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
          <div className="relative flex-1 min-w-0">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => { setSearchQuery(e.target.value); setCurrentPage(1); }}
              placeholder="Buscar por asunto, mensaje, remitente o fecha..."
              className="w-full pl-9 pr-8 py-2 bg-white border border-slate-200 rounded-xl text-xs font-medium text-slate-800 placeholder-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery('')}
                className="absolute right-2.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <select
            value={typeFilter}
            onChange={(e) => { setTypeFilter(e.target.value); setCurrentPage(1); }}
            className="w-full sm:w-auto min-w-0 bg-white border border-slate-200 text-slate-700 text-xs font-bold rounded-xl px-3 py-2 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none cursor-pointer shadow-xs"
          >
            <option value="all">Todas las Categorías</option>
            <option value="agenda">Agenda &amp; Audiencias</option>
            <option value="llamado_atencion">Llamados de Atención</option>
            <option value="instruction">Comunicados / Instrucciones</option>
            <option value="pago">Pagos de Nómina</option>
            <option value="approval">Bitácoras Aprobadas</option>
            <option value="changes">Modificaciones de Jefatura</option>
            <option value="feedback">Observaciones de Bitácora</option>
          </select>
        </div>

      </div>

      {/* 2. LISTADO DE MENSAJES Y RESPUESTAS */}
      {filteredNotifications.length === 0 ? (
        <div className="bg-slate-50/50 rounded-3xl p-10 sm:p-14 border border-dashed border-slate-200 text-center space-y-3">
          <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center mx-auto text-slate-400">
            <Inbox className="w-6 h-6" />
          </div>
          <div>
            <h4 className="text-base font-bold text-slate-700">
              {filterTab === 'unread' ? '¡Bandeja al día!' : 'No hay mensajes'}
            </h4>
            <p className="text-slate-500 text-xs mt-1 max-w-sm mx-auto">
              {filterTab === 'unread'
                ? 'No tienes instrucciones o correcciones pendientes por responder.'
                : 'No se encontraron mensajes que coincidan con los filtros aplicados.'}
            </p>
          </div>
          {(searchQuery || typeFilter !== 'all') && (
            <button
              type="button"
              onClick={() => { setSearchQuery(''); setTypeFilter('all'); }}
              className="px-4 py-2 bg-white hover:bg-slate-100 text-slate-700 font-bold text-xs rounded-xl border border-slate-200 transition-colors inline-flex items-center gap-1.5 cursor-pointer"
            >
              <RotateCcw className="w-3.5 h-3.5" /> Limpiar filtros
            </button>
          )}
        </div>
      ) : (
        <div className="space-y-3.5">
          {paginatedList.map((notif) => {
            const isUnread = !notif.read;
            const notifKey = String(notif.id);
            const isExpanded = Boolean(expandedIds[notifKey]);
            const notifDate = notif.date || '';
            const displayTitle =
              notif.type === 'llamado_atencion'
                ? (String(notif.title || '').replace(/^LLAMADO DE ATENCIÓN OFICIAL\s*:?\s*/i, '').trim() || notif.title)
                : notif.title;
            const summaryPreview =
              notif.type === 'pago'
                ? `Bs. ${(notif.montoVes ?? 0) > 0 ? notif.montoVes?.toLocaleString('es-VE', { minimumFractionDigits: 2 }) : 'Acreditado'}${(notif.montoUsd ?? 0) > 0 ? ` (Ref: $ ${notif.montoUsd?.toFixed(2)})` : ''} • ${notif.banco || 'Banco'}${notif.referenciaPago ? ` • Ref: ${notif.referenciaPago}` : ''}`
                : Array.isArray(notif.detalles) && notif.detalles.length > 0
                  ? `${notif.detalles.length} cambio(s): ${notif.detalles.join(' • ')}`
                  : String(notif.message || '').replace(/\s+/g, ' ').trim();

            // Obtener todas las respuestas combinando mapa local y cola global
            let globalQueueReplies: any[] = [];
            try {
              const qRaw = localStorage.getItem('rd_all_employee_replies_queue');
              if (qRaw) {
                const qList = JSON.parse(qRaw);
                if (Array.isArray(qList)) {
                  globalQueueReplies = qList.filter((item: any) => {
                    const sameNotif = item.notif_id && (String(item.notif_id) === notifKey || String(item.notif_id).includes(notifDate));
                    const samePost = item.post_id && notif.post_id && String(item.post_id) === String(notif.post_id);
                    const sameDate = item.fecha_bitacora && notifDate && item.fecha_bitacora === notifDate;
                    return sameNotif || samePost || sameDate;
                  });
                }
              }
            } catch (e) { }

            const deletedList = (() => {
              try { return JSON.parse(localStorage.getItem('rd_deleted_chat_messages') || '[]'); } catch (e) { return []; }
            })();

            const replies = [
              ...(notif.respuestas || []),
              ...(localRepliesMap[notifKey] || []),
              ...globalQueueReplies
            ].filter(m => !deletedList.includes(m.id) && (!m.mensaje || !deletedList.includes(m.mensaje.trim())))
              .filter((rep, idx, self) => idx === self.findIndex(t => (t.id && t.id === rep.id) || (t.mensaje === rep.mensaje && t.fecha === rep.fecha)))
              .sort((a, b) => {
                const parseIdTime = (id: string) => {
                  if (!id) return 0;
                  const parts = id.split('_');
                  return parts.length >= 2 ? parseInt(parts[1], 10) || 0 : 0;
                };
                const tA = parseIdTime(a.id);
                const tB = parseIdTime(b.id);
                if (tA && tB && tA !== tB) return tA - tB;
                return (a.fecha || '').localeCompare(b.fecha || '');
              });

            return (
              <div
                key={notif.id}
                className={`border rounded-2xl p-4 sm:p-5 transition-all relative overflow-hidden group space-y-3.5 ${isUnread
                    ? notif.type === 'llamado_atencion' || notif.type === 'changes'
                      ? 'bg-rose-50/75 border-rose-300 shadow-xs'
                      : notif.type === 'instruction'
                        ? 'bg-indigo-50/70 border-indigo-200 shadow-xs'
                        : 'bg-blue-50/60 border-blue-200 shadow-xs'
                    : 'bg-white border-slate-200/90 hover:border-slate-300 shadow-xs'
                  }`}
              >
                {/* Contenido Principal a todo el ancho */}
                <div className="flex items-start gap-3 min-w-0">
                  <div className={`w-9 h-9 rounded-xl flex items-center justify-center shrink-0 shadow-xs ${isUnread
                      ? notif.type === 'approval' || notif.type === 'pago'
                        ? 'bg-emerald-600 text-white'
                        : notif.type === 'llamado_atencion' || notif.type === 'changes'
                          ? 'bg-rose-600 text-white'
                          : notif.type === 'instruction'
                            ? 'bg-gradient-to-br from-blue-600 to-indigo-600 text-white'
                            : notif.type === 'agenda'
                              ? 'bg-sky-600 text-white'
                              : 'bg-blue-600 text-white'
                      : 'bg-slate-100 text-slate-500'
                    }`}>
                    {notif.type === 'approval' ? (
                      <CheckCircle2 className="w-4 h-4" />
                    ) : notif.type === 'pago' ? (
                      <Wallet className="w-4 h-4" />
                    ) : notif.type === 'agenda' ? (
                      <Calendar className="w-4 h-4" />
                    ) : notif.type === 'changes' ? (
                      <Edit3 className="w-4 h-4" />
                    ) : notif.type === 'instruction' || notif.type === 'llamado_atencion' ? (
                      <AlertCircle className="w-4 h-4" />
                    ) : (
                      <MessageSquare className="w-4 h-4" />
                    )}
                  </div>

                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      {getTypeBadge(notif.type)}
                      {notif.date && (
                        <span className="text-[11px] font-bold text-slate-500 flex items-center gap-1">
                          <Calendar className="w-3 h-3 text-slate-400" /> {String(notif.date).replace(/,\s*$/, '').trim()}
                        </span>
                      )}
                      {isUnread && (
                        <span className="w-2 h-2 rounded-full bg-blue-600" title="Mensaje No Leído"></span>
                      )}
                    </div>

                    <h4
                      onClick={() => toggleExpand(notif.id)}
                      className="text-sm sm:text-base font-black tracking-tight text-slate-900 break-words cursor-pointer hover:text-blue-800 transition-colors"
                    >
                      {displayTitle}
                    </h4>

                    {!isExpanded ? (
                      <p className={`text-xs leading-relaxed line-clamp-2 break-words ${notif.type === 'pago' ? 'font-bold text-emerald-800' : 'text-slate-600 font-medium'}`}>
                        {summaryPreview}
                      </p>
                    ) : (
                      <>
                    {/* Mensaje Principal o Detalles */}
                      {notif.type === 'pago' ? (
                        <div className="mt-2 p-3.5 rounded-2xl bg-gradient-to-br from-emerald-50 via-emerald-50/70 to-teal-50 border border-emerald-300 text-xs text-emerald-950 space-y-3 shadow-xs">
                          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 border-b border-emerald-200/70 pb-2.5">
                            <div>
                              <span className="text-[10px] font-extrabold uppercase tracking-wider text-emerald-700 block">Monto Acreditado</span>
                              <div className="flex items-baseline gap-2">
                                <span className="text-lg font-black text-emerald-950">
                                  Bs. {(notif.montoVes ?? 0) > 0 ? notif.montoVes?.toLocaleString('es-VE', { minimumFractionDigits: 2 }) : 'Acreditado'}
                                </span>
                                {(notif.montoUsd ?? 0) > 0 && (
                                  <span className="text-xs font-bold text-emerald-700">
                                    (Ref: $ {notif.montoUsd?.toFixed(2)})
                                  </span>
                                )}
                              </div>
                            </div>

                            {/* Banco y Referencia */}
                            <div className="text-left sm:text-right">
                              <span className="text-[10px] font-bold text-slate-500 uppercase block">Datos de Pago</span>
                              <div className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-white/90 border border-emerald-300 rounded-lg text-[11px] font-black text-emerald-900 mt-0.5">
                                <span>{notif.banco || 'Banco'}</span>
                                {notif.referenciaPago && (
                                  <>
                                    <span className="text-emerald-400">•</span>
                                    <span>Ref: {notif.referenciaPago}</span>
                                  </>
                                )}
                              </div>
                            </div>
                          </div>

                          <p className="text-[11px] text-emerald-850 font-medium leading-relaxed">
                            {notif.message}
                          </p>

                          {/* Acciones del Pago: Capture, Descargar PDF y Mis Recibos */}
                          <div className="flex flex-wrap items-center gap-2 pt-1">
                            {/* Ver Capture Bancario si existe */}
                            {(notif.comprobanteBase64 || notif.comprobanteUrl) && (
                              <button
                                type="button"
                                onClick={() => setCaptureModalImg({
                                  url: notif.comprobanteBase64 || notif.comprobanteUrl || '',
                                  title: `Comprobante de Pago • ${notif.title}`
                                })}
                                className="px-3 py-1.5 bg-white hover:bg-slate-50 text-emerald-900 border border-emerald-300 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-xs cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5 text-emerald-600" /> Ver Capture Bancario
                              </button>
                            )}

                            {/* Descargar Recibo Oficial en PDF */}
                            {notif.recibo_id && (
                              <button
                                type="button"
                                disabled={downloadingReciboId === notif.recibo_id}
                                onClick={async () => {
                                  try {
                                    setDownloadingReciboId(notif.recibo_id || null);
                                    const rawLocal = localStorage.getItem('rd_local_recibos_nomina');
                                    let reciboToExport = null;
                                    if (rawLocal) {
                                      const list = JSON.parse(rawLocal);
                                      reciboToExport = list.find((r: any) => String(r.id) === String(notif.recibo_id));
                                    }
                                    if (!reciboToExport) {
                                      const cloudRecibos = await supabaseGetRecibosNomina();
                                      reciboToExport = cloudRecibos.find(r => String(r.id) === String(notif.recibo_id));
                                    }
                                    if (reciboToExport) {
                                      await exportarReciboNominaPDF(reciboToExport);
                                    } else {
                                      if (onNavigate) onNavigate('nomina');
                                    }
                                  } catch (e) {
                                    if (onNavigate) onNavigate('nomina');
                                  } finally {
                                    setDownloadingReciboId(null);
                                  }
                                }}
                                className="px-3 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-xs cursor-pointer disabled:opacity-50"
                              >
                                <Download className="w-3.5 h-3.5" />
                                {downloadingReciboId === notif.recibo_id ? 'Generando PDF...' : 'Descargar Recibo (PDF)'}
                              </button>
                            )}

                            {/* Ir a Mis Recibos */}
                            {onNavigate && (
                              <button
                                type="button"
                                onClick={() => {
                                  handleMarkAsRead(notif.id);
                                  onNavigate('nomina');
                                }}
                                className="px-3 py-1.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all shadow-sm shadow-blue-500/20 cursor-pointer"
                              >
                                <Wallet className="w-3.5 h-3.5 text-blue-100" /> Ir a Mis Recibos
                              </button>
                            )}
                          </div>
                        </div>
                      ) : notif.type === 'approval' ? (
                        <div className="mt-1.5 p-2.5 rounded-xl bg-emerald-50/70 border border-emerald-200/80 text-xs text-emerald-950 space-y-1">
                          <p className="font-bold flex items-center gap-1.5 text-emerald-900">
                            <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Revisión y aprobación completada
                          </p>
                          <p className="text-[11px] text-emerald-800 font-medium">
                            {notif.message && !notif.message.toLowerCase().includes('revisión y aprobación') && !notif.message.toLowerCase().includes('revision y aprobacion')
                              ? `Observación: "${notif.message}"`
                              : 'Tu bitácora fue supervisada y aprobada con éxito por Jefatura sin modificaciones en tus tareas.'}
                          </p>
                        </div>
                      ) : Array.isArray(notif.detalles) && notif.detalles.length > 0 ? (
                        <div className="mt-1.5 space-y-1 p-2.5 rounded-xl bg-white border border-slate-200/80">
                          <p className="text-[11px] font-bold text-slate-900">Modificaciones y asignaciones de Jefatura:</p>
                          <ul className="text-xs text-slate-700 font-medium space-y-0.5 pl-4 list-disc">
                            {notif.detalles.map((d, i) => (
                              <li key={i} className="break-words leading-relaxed">{d}</li>
                            ))}
                          </ul>
                        </div>
                      ) : (
                        <div className="space-y-2 mt-1">
                          <div className="text-xs leading-relaxed break-words font-medium text-slate-800 bg-white/90 p-3.5 rounded-xl border border-slate-200/80 space-y-2.5">
                            {String(notif.message || '')
                              .split(/\n{2,}/)
                              .map((p) => p.trim())
                              .filter(Boolean)
                              .map((para, pIdx) => (
                                <p key={pIdx} className="whitespace-pre-line">
                                  {para}
                                </p>
                              ))}
                          </div>
                          {notif.type === 'llamado_atencion' && notif.read && (
                            <p className="text-[11px] font-bold text-emerald-700 flex items-center gap-1">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                              <span>
                                Lectura confirmada
                                {notif.confirmedAt ? ` el ${new Date(notif.confirmedAt).toLocaleString('es-VE', { dateStyle: 'short', timeStyle: 'short' })}` : ''}
                              </span>
                            </p>
                          )}
                        </div>
                      )}
                      </>
                    )}

                    {(notif.attachmentUrl || (notif.type === 'agenda' && onNavigate)) && (
                      <div className="pt-1 flex flex-wrap items-center gap-2">
                        {notif.attachmentUrl && (
                          <a
                            href={notif.attachmentUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className={`inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border text-xs font-bold transition-colors max-w-full shadow-2xs ${notif.type === 'llamado_atencion'
                              ? 'bg-rose-700 hover:bg-rose-800 text-white border-rose-700'
                              : notif.type === 'agenda'
                                ? 'bg-slate-900 hover:bg-slate-800 text-white border-slate-900'
                                : 'bg-blue-50 hover:bg-blue-100 text-blue-900 border-blue-200'
                              }`}
                          >
                            {notif.type === 'agenda' ? (
                              <Calendar className="w-3.5 h-3.5 shrink-0 text-amber-300" />
                            ) : (
                              <FileText className="w-3.5 h-3.5 shrink-0" />
                            )}
                            <span className="truncate">{notif.attachmentName || 'Abrir / Descargar Documento (PDF)'}</span>
                            <ExternalLink className="w-3.5 h-3.5 shrink-0" />
                          </a>
                        )}
                        {notif.type === 'agenda' && onNavigate && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleMarkAsRead(notif.id);
                              onNavigate('agenda_audiencias');
                            }}
                            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-sky-300 bg-sky-50 hover:bg-sky-100 text-sky-900 text-xs font-bold transition-colors cursor-pointer"
                          >
                            <Calendar className="w-3.5 h-3.5" />
                            <span>Abrir Agenda &amp; Audiencias</span>
                          </button>
                        )}
                      </div>
                    )}

                  </div>
                </div>

                {/* Pie de tarjeta limpio: Emisor y Botones */}
                <div className="pt-3 border-t border-slate-200/70 flex flex-col sm:flex-row sm:items-center justify-between gap-3.5">
                  <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
                    <p className="text-[10px] font-bold text-slate-500 uppercase tracking-wider mr-1">
                      Emisor: <span className="text-slate-800 font-extrabold">{notif.type === 'agenda' ? (notif.sender || 'Equipo KANT') : `${normalizeSupervisorName(notif.sender, notif.date) || 'Luis Delgado'} (Jefatura)`}</span>
                    </p>

                    {isExpanded && (
                      <>
                        <button
                          type="button"
                          onClick={() => toggleExpand(notif.id)}
                          className="px-3.5 py-2 bg-white hover:bg-slate-100 text-slate-700 border border-slate-200 font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
                        >
                          <ChevronUp className="w-3.5 h-3.5" />
                          <span>Ocultar</span>
                        </button>

                        <button
                          type="button"
                          onClick={() => {
                            const targetBoss = normalizeSupervisorName(notif.sender, notif.date) || 'Luis Delgado';
                            if (onOpenChat) {
                              onOpenChat(targetBoss);
                            } else if (onNavigate) {
                              onNavigate('chat');
                            }
                          }}
                          className="px-3.5 py-2 bg-[#075E54] hover:bg-[#128C7E] text-white font-bold text-xs rounded-xl transition-all flex items-center gap-1.5 cursor-pointer shadow-xs"
                          title="Ir al Chat en Vivo WhatsApp con Jefatura"
                        >
                          <MessageSquare className="w-3.5 h-3.5 text-emerald-300" />
                          <span>Ir al Chat en Vivo</span>
                          {replies.length > 0 && (
                            <span className="px-1.5 py-0.2 bg-emerald-400 text-slate-950 font-black rounded-full text-[9px]">
                              {replies.length}
                            </span>
                          )}
                        </button>
                      </>
                    )}
                  </div>

                  {/* Acción primaria derecha: Leer más (si está colapsado) o Confirmar Lectura (separado del resto) */}
                  <div className={`flex items-center justify-end gap-3 w-full sm:w-auto shrink-0 ${isExpanded ? 'sm:pl-4 sm:border-l sm:border-slate-200 pt-1 sm:pt-0' : ''}`}>
                    {!isExpanded ? (
                      <button
                        type="button"
                        onClick={() => toggleExpand(notif.id)}
                        className={`px-3.5 py-2 font-bold text-xs rounded-xl border transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs ${notif.type === 'llamado_atencion' && isUnread
                          ? 'bg-rose-700 hover:bg-rose-800 text-white border-rose-700'
                          : 'bg-white hover:bg-slate-100 text-slate-700 border-slate-200'
                          }`}
                      >
                        <ChevronDown className="w-3.5 h-3.5" />
                        <span>Leer más</span>
                      </button>
                    ) : isUnread ? (
                      <button
                        type="button"
                        onClick={() => handleMarkAsRead(notif.id)}
                        className={`w-full sm:w-auto px-4 py-2 font-bold text-xs rounded-xl transition-all flex items-center justify-center gap-1.5 cursor-pointer shadow-2xs ${notif.type === 'llamado_atencion'
                          ? 'bg-rose-700 hover:bg-rose-800 text-white'
                          : 'bg-slate-100 hover:bg-slate-200 text-slate-700'
                          }`}
                        title={notif.type === 'llamado_atencion' ? 'Confirmar lectura y suscripción' : 'Marcar bitácora como atendida'}
                      >
                        <CheckCircle2 className={`w-3.5 h-3.5 ${notif.type === 'llamado_atencion' ? 'text-white' : 'text-emerald-600'}`} />
                        <span>{notif.type === 'llamado_atencion' ? 'Confirmar Lectura' : 'Leído'}</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => handleMarkAsUnread(notif.id)}
                        className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-500 hover:text-slate-800 rounded-xl transition-colors cursor-pointer"
                        title="Volver a marcar como pendiente"
                      >
                        <RotateCcw className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>

                {/* HILO DE RESPUESTAS RECIENTES (SOLO AL EXPANDIR) */}
                {isExpanded && replies.length > 0 && (
                  <div className="mt-3 pt-3 border-t border-slate-200/80 space-y-2">
                    <p className="text-[10px] font-black uppercase tracking-wider text-slate-500 flex items-center gap-1">
                      <CornerDownRight className="w-3.5 h-3.5 text-emerald-600" /> Última actividad en esta Bitácora:
                    </p>
                    <div className="space-y-1.5">
                      {replies.slice(-2).map((rep, rIdx) => {
                        const isFromBoss = checkIsFromBoss(rep.author, rep.author_role);
                        return (
                          <div
                            key={rIdx}
                            className={`p-2.5 rounded-xl border flex items-start justify-between gap-3 text-xs transition-all ${isFromBoss
                                ? 'bg-blue-50/90 border-blue-200 shadow-2xs'
                                : 'bg-emerald-50/80 border-emerald-200 shadow-2xs'
                              }`}
                          >
                            <div className="space-y-0.5 min-w-0">
                              <span className={`font-black flex items-center gap-1.5 text-[11px] ${isFromBoss ? 'text-blue-950' : 'text-emerald-950'}`}>
                                {isFromBoss ? (
                                  <>
                                    <ShieldCheck className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                                    <span>{rep.author || 'Luis Delgado (Jefatura)'}:</span>
                                  </>
                                ) : (
                                  <>
                                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
                                    <span>Tú ({rep.author || 'Carmen Luisa'}):</span>
                                  </>
                                )}
                              </span>
                              <p className="text-slate-800 font-medium pl-5 truncate">{rep.mensaje}</p>
                            </div>
                            <span className={`text-[10px] font-bold shrink-0 ${isFromBoss ? 'text-blue-800' : 'text-emerald-700'}`}>{rep.fecha}</span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

              </div>
            );
          })}
        </div>
      )}

      {/* 4. BARRA DE PAGINACIÓN INFERIOR */}
      {filteredNotifications.length > 0 && (
        <PaginationBar
          totalItems={filteredNotifications.length}
          currentPage={validCurrentPage}
          pageSize={itemsPerPage}
          onPageChange={setCurrentPage}
          onPageSizeChange={(nextSize) => {
            setItemsPerPage(nextSize);
            setCurrentPage(1);
          }}
          itemLabel="mensajes"
          pageSizeOptions={[5, 10, 20]}
        />
      )}

      {/* MODAL DE PREVISUALIZACIÓN DE CAPTURE BANCARIO */}
      {captureModalImg && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white border border-blue-200 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl shadow-blue-950/25 flex flex-col max-h-[90vh]">
            <div className="p-4 px-6 border-b border-blue-800/60 bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] flex items-center justify-between text-white">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-sky-200" />
                <h3 className="font-extrabold text-sm sm:text-base truncate text-white">{captureModalImg.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setCaptureModalImg(null)}
                className="p-1.5 bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 overflow-y-auto flex items-center justify-center bg-kant-canvas min-h-[250px]">
              <img
                src={captureModalImg.url}
                alt="Capture de pago bancario"
                className="max-w-full max-h-[70vh] object-contain rounded-2xl border border-blue-200 shadow-md"
              />
            </div>
            <div className="p-3 px-6 border-t border-blue-200 flex justify-end gap-3 bg-white">
              <a
                href={captureModalImg.url}
                download="Comprobante_Pago_Nomina.png"
                className="px-4 py-2 bg-gradient-to-r from-emerald-600 to-teal-600 hover:from-emerald-500 hover:to-teal-500 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-all shadow-sm cursor-pointer"
              >
                <Download className="w-4 h-4" /> Descargar Imagen
              </a>
              <button
                type="button"
                onClick={() => setCaptureModalImg(null)}
                className="px-4 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
