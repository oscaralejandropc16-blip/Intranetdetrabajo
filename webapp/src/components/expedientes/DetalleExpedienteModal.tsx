import React, { useEffect, useMemo, useState } from 'react';
import { X, Calendar, Clock, Building, FileText, Plus, CheckCircle2, History, Send, Trash2 } from 'lucide-react';
import type { ExpedienteJudicial, ActuacionHistorial } from '../../types/expedientes';
import { sortHistoryDesc } from '../../lib/supabaseAdapter';
import { syncGlobalModalScrollLock } from '../../lib/modalScrollLock';
import SystemAlertModal from '../common/SystemAlertModal';
import PaginationBar, { usePagination } from '../common/PaginationBar';
import CalendarioLapsosProcesales from './CalendarioLapsosProcesales';

interface DetalleExpedienteModalProps {
  expediente: ExpedienteJudicial;
  initialTab?: 'actuaciones' | 'lapsos';
  onClose: () => void;
  onUpdateExpediente: (updated: ExpedienteJudicial) => void;
  onDeleteExpediente?: (expediente: ExpedienteJudicial) => void;
}

function getActuacionBadge(act: ActuacionHistorial): { label: string; className: string } | null {
  const raw = String(act.estatusResultante || '').trim();
  const upper = raw.toUpperCase();
  const isIngresoLibro =
    typeof act.actuacion === 'string' && act.actuacion.startsWith('Ingreso en libro oficial:');

  if (isIngresoLibro && (!raw || upper === 'EN TRÁMITE' || upper === 'INGRESADO' || upper === 'REGISTRADO')) {
    return { label: 'Ingreso registrado', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
  }
  if (upper === 'INGRESADO' || upper === 'REGISTRADO') {
    return { label: 'Ingreso registrado', className: 'bg-indigo-50 text-indigo-700 border-indigo-200' };
  }
  if (upper === 'COMPLETADA' || upper === 'COMPLETADO' || upper === 'FINALIZADA' || upper === 'FINALIZADO') {
    return { label: '✓ Completada', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  if (upper === 'EN PROCESO' || upper === 'PENDIENTE') {
    return { label: raw, className: 'bg-amber-50 text-amber-700 border-amber-200' };
  }
  if (!raw) return null;
  if (upper === 'ACTIVO') {
    return { label: 'Estado del caso: ACTIVO', className: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  }
  return { label: `Estado del caso: ${raw}`, className: 'bg-slate-100 text-slate-700 border-slate-200' };
}

export default function DetalleExpedienteModal({
  expediente,
  initialTab = 'actuaciones',
  onClose,
  onUpdateExpediente,
  onDeleteExpediente
}: DetalleExpedienteModalProps) {
  const [tabActiva, setTabActiva] = useState<'lapsos' | 'actuaciones'>(initialTab);
  const [showAddForm, setShowAddForm] = useState(false);
  const [nuevaActuacion, setNuevaActuacion] = useState('');
  const [nuevoEstatus, setNuevoEstatus] = useState(expediente.estatusActual);
  const [observaciones, setObservaciones] = useState('');
  const [registradoPor] = useState(() => localStorage.getItem('rd_user_name') || 'Usuario');
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [successMsg, setSuccessMsg] = useState('');
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);

  const sortedActuaciones = useMemo(
    () => [...expediente.actuaciones].sort(sortHistoryDesc),
    [expediente.actuaciones]
  );
  const actuacionesPagination = usePagination(sortedActuaciones, 5);

  useEffect(() => {
    syncGlobalModalScrollLock();
    return () => { syncGlobalModalScrollLock(); };
  }, [confirmDeleteOpen]);

  const handleAddActuacion = (e: React.FormEvent) => {
    e.preventDefault();
    if (!nuevaActuacion.trim()) return;

    setIsSubmitting(true);
    setSuccessMsg('');

    const todayStr = new Date().toISOString().split('T')[0];
    const nowTimeStr = new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

    const newAct: ActuacionHistorial = {
      id: 'act-' + Date.now(),
      fecha: todayStr,
      hora: nowTimeStr,
      actuacion: nuevaActuacion.trim(),
      estatusResultante: nuevoEstatus.trim() || expediente.estatusActual,
      registradoPor: registradoPor || 'Abogado en ejercicio',
      observaciones: observaciones.trim() || undefined
    };

    const updatedExpediente: ExpedienteJudicial = {
      ...expediente,
      estatusActual: nuevoEstatus.trim() || expediente.estatusActual,
      ultimaActualizacion: todayStr,
      actuaciones: [newAct, ...expediente.actuaciones]
    };

    setTimeout(() => {
      onUpdateExpediente(updatedExpediente);
      setIsSubmitting(false);
      setSuccessMsg('Actuación guardada.');
      setNuevaActuacion('');
      setObservaciones('');
      setShowAddForm(false);
      setTimeout(() => setSuccessMsg(''), 3000);
    }, 250);
  };

  const getStatusBadgeStyle = (status: string) => {
    const s = status.toUpperCase();
    if (s.includes('SENTENCIADO')) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (s.includes('FIJADO') || s.includes('AUDIENCIA')) return 'bg-sky-50 text-sky-700 border-sky-200';
    if (s.includes('ESPERA') || s.includes('PENDIENTE')) return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    if (s.includes('ACÉFALO') || s.includes('SUSPENDIDO')) return 'bg-rose-50 text-rose-700 border-rose-200';
    return 'bg-purple-50 text-purple-700 border-purple-200';
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
      <div className="bg-white border-t sm:border border-blue-200 w-full max-w-4xl max-h-[93dvh] sm:max-h-[92vh] flex flex-col rounded-t-3xl sm:rounded-3xl shadow-2xl shadow-blue-950/25 overflow-hidden relative animate-in slide-in-from-bottom sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200 safe-area-pb text-slate-900">
        {/* Drag handle móvil */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#172554] shrink-0">
          <div className="w-10 h-1 bg-white/30 rounded-full" />
        </div>

        {/* Cabecera del Modal */}
        <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-4 sm:p-5 border-b border-blue-800/60 flex justify-between items-start gap-2.5 shrink-0">
          <div className="space-y-1.5 min-w-0 flex-1">
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="bg-white text-[#1e3a8a] font-extrabold text-[11px] px-2.5 py-0.5 rounded-md border border-blue-200 tracking-wider shadow-2xs max-w-full break-all">
                EXPEDIENTE #{expediente.numeroExpediente}
              </span>
              <span className="text-sky-100 text-[11px] font-semibold px-2 py-0.5 rounded-md bg-white/15 border border-white/25">
                Sede {expediente.sede}
              </span>
              <span className={`text-[11px] font-bold px-2 py-0.5 rounded-full border max-w-full break-words ${getStatusBadgeStyle(expediente.estatusActual)}`}>
                {expediente.estatusActual}
              </span>
            </div>
            <h2 className="text-base sm:text-lg font-extrabold text-white tracking-tight break-words leading-snug">
              {expediente.partes}
            </h2>
            <p className="text-xs text-blue-100/90 flex items-center gap-x-2 gap-y-1 flex-wrap">
              <span className="flex items-center gap-1 text-white font-medium break-words">
                <Building className="w-3.5 h-3.5 text-sky-300 shrink-0" /> {expediente.juzgado}
              </span>
              <span className="text-white/40 hidden sm:inline">•</span>
              <span className="flex items-center gap-1 text-sky-200 font-medium break-words">
                <FileText className="w-3.5 h-3.5 shrink-0" /> {expediente.procedimiento}
              </span>
              <span className="text-white/40 hidden sm:inline">•</span>
              <span className="text-blue-100 font-medium">
                Resp.: <strong className="text-white">{expediente.responsableAsignado || 'Sin asignar'}</strong> ({expediente.ultimaActualizacion})
              </span>
            </p>
          </div>

          <button
            type="button"
            onClick={onClose}
            className="text-white bg-white/15 hover:bg-white/25 border border-white/25 p-1.5 rounded-xl transition-colors cursor-pointer shrink-0"
            title="Cerrar modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Cuerpo con Scroll */}
        <div className="flex-1 overflow-y-auto overscroll-contain p-3.5 sm:p-5 space-y-4 min-w-0">

          {/* Pestañas de Navegación del Modal */}
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-xl border border-slate-200/80 overflow-x-auto scrollbar-none">
            <button
              type="button"
              onClick={() => setTabActiva('actuaciones')}
              className={`flex items-center gap-1.5 px-3 py-1.5 sm:py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${tabActiva === 'actuaciones'
                ? 'bg-blue-600 text-white shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
            >
              <History className="w-3.5 h-3.5 shrink-0" />
              <span>Historial de Actuaciones</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold ${tabActiva === 'actuaciones' ? 'bg-blue-700/70 text-white' : 'bg-slate-200 text-slate-700'
                }`}>
                {expediente.actuaciones?.length || 0}
              </span>
            </button>

            <button
              type="button"
              onClick={() => setTabActiva('lapsos')}
              className={`flex items-center gap-1.5 px-3 py-1.5 sm:py-2 rounded-lg text-xs font-semibold transition-all cursor-pointer whitespace-nowrap shrink-0 ${tabActiva === 'lapsos'
                ? 'bg-blue-600 text-white shadow-xs font-bold'
                : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
            >
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Lapsos (Días Hábiles)</span>
              {expediente.controlProcesal?.etapaActualNombre && (
                <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold max-w-[120px] truncate ${tabActiva === 'lapsos' ? 'bg-blue-700/70 text-white' : 'bg-slate-200 text-slate-700'
                  }`}>
                  {expediente.controlProcesal.etapaActualNombre}
                </span>
              )}
            </button>
          </div>

          {/* Contenido Pestaña: Lapsos (Días Hábiles) */}
          {tabActiva === 'lapsos' && (
            <CalendarioLapsosProcesales
              expediente={expediente}
              onUpdateExpediente={onUpdateExpediente}
              currentUser={registradoPor}
            />
          )}

          {/* Contenido Pestaña: Ver Historial + Botón Opcional Agregar Actuación */}
          {tabActiva === 'actuaciones' && (
            <div className="space-y-4">
              {/* Barra superior limpia: Ver historial arriba + botón para abrir formulario cuando se necesite */}
              <div className="flex flex-wrap items-center justify-between gap-2.5 pb-2 border-b border-slate-100">
                <div className="flex items-center gap-2">
                  <History className="w-4 h-4 text-blue-600 shrink-0" />
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Actuaciones del Caso ({expediente.actuaciones.length})
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowAddForm(prev => !prev)}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer ${showAddForm
                    ? 'bg-slate-100 hover:bg-slate-200 text-slate-700 border border-slate-200'
                    : 'bg-slate-900 hover:bg-slate-800 text-white shadow-xs'
                    }`}
                >
                  {showAddForm ? <X className="w-3.5 h-3.5" /> : <Plus className="w-3.5 h-3.5 text-amber-300" />}
                  <span>{showAddForm ? 'Cerrar Formulario' : 'Agregar Actuación'}</span>
                </button>
              </div>

              {successMsg && (
                <div className="bg-emerald-50 border border-emerald-200 p-3 rounded-xl text-emerald-800 text-xs font-semibold flex items-center gap-2">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 flex-shrink-0" />
                  <span>{successMsg}</span>
                </div>
              )}

              {/* Formulario oculto por defecto para priorizar la lectura */}
              {showAddForm && (
                <div className="bg-slate-50 border border-slate-200 p-3.5 sm:p-4 rounded-2xl space-y-3 shadow-2xs">
                  <form onSubmit={handleAddActuacion} className="space-y-3">
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                      <div>
                        <label className="text-xs text-slate-700 font-bold block mb-1">
                          ¿Qué se realizó en este expediente? *
                        </label>
                        <input
                          type="text"
                          required
                          placeholder="Ej. Consignado escrito, audiencia realizada, sin despacho..."
                          value={nuevaActuacion}
                          onChange={(e) => setNuevaActuacion(e.target.value)}
                          className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                        />
                      </div>

                      <div>
                        <label className="text-xs text-slate-700 font-bold block mb-1">
                          Estatus Actual (opcional)
                        </label>
                        <input
                          type="text"
                          placeholder="Ej. EN TRÁMITE, SENTENCIADO..."
                          value={nuevoEstatus}
                          onChange={(e) => setNuevoEstatus(e.target.value)}
                          className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none"
                        />
                      </div>
                    </div>

                    <div>
                      <label className="text-xs text-slate-700 font-bold block mb-1">
                        Nota / Comentario (opcional)
                      </label>
                      <textarea
                        rows={2}
                        placeholder="Detalles adicionales si hace falta..."
                        value={observaciones}
                        onChange={(e) => setObservaciones(e.target.value)}
                        className="w-full px-3.5 py-2 bg-white border border-slate-300 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none resize-none"
                      />
                    </div>

                    <div className="flex justify-end gap-2">
                      <button
                        type="button"
                        onClick={() => setShowAddForm(false)}
                        className="px-3.5 py-2 rounded-xl bg-white border border-slate-300 text-slate-700 text-xs font-semibold hover:bg-slate-100 cursor-pointer"
                      >
                        Cancelar
                      </button>
                      <button
                        type="submit"
                        disabled={isSubmitting || !nuevaActuacion.trim()}
                        className="bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white font-bold px-4 py-2 rounded-xl text-xs inline-flex items-center gap-1.5 transition-all cursor-pointer"
                      >
                        <Send className="w-3.5 h-3.5 shrink-0" />
                        {isSubmitting ? 'Guardando...' : 'Guardar Actuación'}
                      </button>
                    </div>
                  </form>
                </div>
              )}

              {/* Historial / Línea de Tiempo de Actuaciones directamente arriba */}
              <div className="space-y-3 min-w-0">

                {expediente.actuaciones.length === 0 ? (
                  <div className="bg-slate-50 border border-slate-200 p-6 rounded-2xl text-center text-slate-500 text-sm">
                    No hay actuaciones registradas en la bitácora aún.
                  </div>
                ) : (
                  <>
                    <div className="relative border-l-2 border-slate-200 ml-2 sm:ml-4 pl-4 sm:pl-6 space-y-4 sm:space-y-5">
                      {actuacionesPagination.paginatedItems.map((act) => {
                        const badge = getActuacionBadge(act);
                        return (
                        <div key={act.id} className="relative group min-w-0">
                          {/* Punto del Timeline */}
                          <div className="absolute -left-[23px] sm:-left-[31px] top-2.5 w-3.5 h-3.5 sm:w-4 sm:h-4 rounded-full bg-white border-2 border-blue-600 group-hover:bg-blue-600 transition-colors shadow-2xs"></div>

                          <div className="bg-white border border-slate-200/90 p-3 sm:p-4 rounded-2xl space-y-2 hover:border-blue-400/60 transition-all shadow-2xs min-w-0">
                            <div className="flex items-center justify-between flex-wrap gap-2 min-w-0">
                              <div className="flex items-center gap-2 flex-wrap text-xs text-slate-500 min-w-0">
                                <span className="font-bold text-blue-600 flex items-center gap-1">
                                  <Calendar className="w-3.5 h-3.5 shrink-0" /> {act.fecha}
                                </span>
                                {act.hora && (
                                  <span className="flex items-center gap-1 text-slate-500 font-medium">
                                    <Clock className="w-3.5 h-3.5 shrink-0" /> {act.hora}
                                  </span>
                                )}
                                {act.registradoPor && (
                                  <span className="text-slate-400 break-words">| Por: <strong className="text-slate-700">{act.registradoPor}</strong></span>
                                )}
                              </div>

                              {badge && (
                                <span className={`text-[11px] sm:text-xs font-semibold px-2.5 py-0.5 rounded-md border max-w-full break-words ${badge.className}`}>
                                  {badge.label}
                                </span>
                              )}
                            </div>

                            <p className="text-xs sm:text-sm font-semibold text-slate-900 leading-relaxed break-words">
                              {act.actuacion}
                            </p>

                            {act.observaciones && (
                              <p className="text-xs text-slate-600 bg-slate-50 p-2.5 rounded-xl border border-slate-200 italic break-words">
                                "{act.observaciones}"
                              </p>
                            )}
                          </div>
                        </div>
                        );
                      })}
                    </div>
                    <PaginationBar
                      totalItems={actuacionesPagination.totalItems}
                      currentPage={actuacionesPagination.page}
                      pageSize={actuacionesPagination.pageSize}
                      onPageChange={actuacionesPagination.setPage}
                      onPageSizeChange={actuacionesPagination.setPageSize}
                      itemLabel="actuaciones"
                    />
                  </>
                )}
              </div>
            </div>
          )}

        </div>

        {/* Pie del Modal */}
        <div className="bg-white p-3.5 sm:px-5 border-t border-slate-100 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-between gap-2.5 shrink-0">
          {onDeleteExpediente ? (
            <button
              type="button"
              onClick={() => setConfirmDeleteOpen(true)}
              className="w-full sm:w-auto justify-center bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-semibold px-3 py-2 sm:py-1.5 rounded-xl text-xs transition-all flex items-center gap-1.5 cursor-pointer shadow-2xs"
            >
              <Trash2 className="w-3.5 h-3.5 shrink-0" /> Eliminar Expediente
            </button>
          ) : <div className="hidden sm:block" />}

          <button
            type="button"
            onClick={onClose}
            className="w-full sm:w-auto justify-center bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-4 py-2.5 sm:py-1.5 rounded-xl text-xs transition-all flex items-center cursor-pointer shadow-sm shadow-blue-500/20"
          >
            Cerrar Ficha
          </button>
        </div>

      </div>

      {/* Modal de confirmación profesional para eliminar expediente */}
      <SystemAlertModal
        isOpen={confirmDeleteOpen}
        type="warning"
        title="¿Eliminar Expediente Definitivamente?"
        message={`¿Estás seguro de que deseas eliminar permanentemente el expediente #${expediente.numeroExpediente}?\n\nPartes: ${expediente.partes}\nTribunal: ${expediente.juzgado || 'No especificado'}\n\n¿Qué pasará al confirmar? Se borrará este expediente y su historial de actuaciones de la base de datos de Román & Delgado. Esta acción es irreversible.`}
        showCancel={true}
        confirmText="Sí, eliminar definitivamente"
        cancelText="Conservar expediente"
        isDestructive={true}
        badgeText="eliminación permanente"
        onClose={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          setConfirmDeleteOpen(false);
          if (onDeleteExpediente) {
            onDeleteExpediente(expediente);
          }
          onClose();
        }}
      />
    </div>
  );
}
