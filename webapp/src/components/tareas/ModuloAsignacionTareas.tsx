import React, { useState, useEffect, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import {
  CheckSquare, Plus, Search, Filter, RefreshCw, Clock,
  CheckCircle2, MessageCircle, Trash2, Calendar,
  User, Scale, X, Send, FileText, RotateCcw,
  ChevronLeft, ChevronRight, ChevronsLeft, ChevronsRight
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { supabaseGetSystemUsers, supabaseGetDeletedUsers, supabaseGetTareasAsignadas, supabaseGetExpedientes, invalidateTareasCache, type SystemUser } from '../../lib/supabaseAdapter';
import type { TareaAsignada } from '../../types/tareas';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';

interface ModuloAsignacionTareasProps {
  currentBossName?: string;
}

export default function ModuloAsignacionTareas({ currentBossName }: ModuloAsignacionTareasProps) {
  const bossName = currentBossName || localStorage.getItem('rd_user_name') || 'Jefatura';

  const [tareas, setTareas] = useState<TareaAsignada[]>([]);
  const [empleados, setEmpleados] = useState<SystemUser[]>([]);
  const [expedientes, setExpedientes] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);

  // Filtros
  const [searchQuery, setSearchQuery] = useState('');
  const [filtroEmpleado, setFiltroEmpleado] = useState('Todos');
  const [filtroEstado, setFiltroEstado] = useState('Todos');
  const [filtroPrioridad, setFiltroPrioridad] = useState('Todos');

  // Paginación
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState<number>(5);

  // Resetear a página 1 cuando cambian los filtros o búsqueda
  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, filtroEmpleado, filtroEstado, filtroPrioridad]);

  // Modal Nueva Tarea
  const [modalOpen, setModalOpen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [formAsignadoA, setFormAsignadoA] = useState('');
  const [formTitulo, setFormTitulo] = useState('');
  const [formDescripcion, setFormDescripcion] = useState('');
  const [formExpediente, setFormExpediente] = useState('');
  const [formFechaLimite, setFormFechaLimite] = useState(format(new Date(), 'yyyy-MM-dd'));
  const [formPrioridad, setFormPrioridad] = useState<'urgente' | 'alta' | 'normal' | 'baja'>('normal');

  const formAsignadoARef = useRef(formAsignadoA);
  formAsignadoARef.current = formAsignadoA;

  // 1. Cargar datos (sin dependencia circular ni recargas en visibilitychange)
  const loadData = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);

    try {
      const [tareasData, users, deletedUsers, expRes] = await Promise.all([
        supabaseGetTareasAsignadas(forceRefresh),
        supabaseGetSystemUsers(),
        supabaseGetDeletedUsers(),
        supabaseGetExpedientes()
      ]);

      if (tareasData) {
        setTareas(tareasData as TareaAsignada[]);
      }

      const isUserDeleted = (u: SystemUser) => deletedUsers.some(d =>
        (d.username && u.username && d.username.toLowerCase() === u.username.toLowerCase()) ||
        (d.email && u.email && d.email.toLowerCase() === u.email.toLowerCase()) ||
        (d.fullName && u.fullName && d.fullName.toLowerCase().trim() === u.fullName.toLowerCase().trim())
      );
      const soloEmpleados = users.filter(u => u.active !== false && u.role === 'empleado' && !isUserDeleted(u));
      setEmpleados(soloEmpleados);
      const currentSelected = formAsignadoARef.current;
      if (soloEmpleados.length > 0 && (!currentSelected || !soloEmpleados.some(e => (e.username || e.fullName) === currentSelected))) {
        setFormAsignadoA(soloEmpleados[0].username || soloEmpleados[0].fullName);
      }

      if (expRes?.expedientes && Array.isArray(expRes.expedientes)) {
        setExpedientes(expRes.expedientes.slice(0, 60).map((e: any) => ({
          numero: e.numeroExpediente || e.numero,
          titulo: e.partes || e.titulo
        })));
      }
    } catch (e) {
      console.error('Error cargando módulo de tareas:', e);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    loadData(false);
  }, [loadData]);

  // 2. Crear nueva tarea
  const handleCreateTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!formTitulo.trim() || !formAsignadoA) return;

    setSubmitting(true);
    try {
      const selectedEmp = empleados.find(
        e => e.username === formAsignadoA || e.fullName === formAsignadoA
      );
      const empNombre = selectedEmp ? selectedEmp.fullName : formAsignadoA;

      const payload = {
        asignado_por: bossName,
        asignado_a: formAsignadoA.toLowerCase().trim(),
        asignado_a_nombre: empNombre,
        titulo: formTitulo.trim(),
        descripcion: formDescripcion.trim() || null,
        expediente_asociado: formExpediente.trim() || null,
        fecha_limite: formFechaLimite || null,
        prioridad: formPrioridad,
        estado: 'pendiente'
      };

      const { data, error } = await supabase
        .from('tareas_asignadas')
        .insert(payload)
        .select()
        .single();

      if (!error && data) {
        invalidateTareasCache();
        setTareas(prev => [data as TareaAsignada, ...prev]);
        setModalOpen(false);
        setFormTitulo('');
        setFormDescripcion('');
        setFormExpediente('');
        setFormFechaLimite(format(new Date(), 'yyyy-MM-dd'));
        setFormPrioridad('normal');
      } else {
        alert('Error al asignar tarea: ' + (error?.message || 'Error desconocido'));
      }
    } catch (err: any) {
      alert('Fallo de red: ' + err.message);
    } finally {
      setSubmitting(false);
    }
  };

  // 3. Cambiar estado manualmente por Jefatura
  const handleStatusChange = async (id: number, nuevoEstado: TareaAsignada['estado']) => {
    try {
      const updatePayload: any = { estado: nuevoEstado };
      if (nuevoEstado === 'completada') {
        updatePayload.completada_en = new Date().toISOString();
      }

      const { error } = await supabase
        .from('tareas_asignadas')
        .update(updatePayload)
        .eq('id', id);

      if (!error) {
        invalidateTareasCache();
        setTareas(prev => prev.map(t => t.id === id ? { ...t, ...updatePayload } : t));
      }
    } catch (e) {
      console.error(e);
    }
  };

  // 4. Eliminar tarea
  const handleDeleteTask = async (id: number, titulo: string) => {
    if (!window.confirm(`¿Deseas eliminar la tarea "${titulo}"?`)) return;
    try {
      const { error } = await supabase
        .from('tareas_asignadas')
        .delete()
        .eq('id', id);

      if (!error) {
        invalidateTareasCache();
        setTareas(prev => prev.filter(t => t.id !== id));
      }
    } catch (e) {
      console.error(e);
    }
  };

  // Filtrado
  const tareasFiltradas = tareas.filter(t => {
    const matchSearch =
      t.titulo.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.descripcion || '').toLowerCase().includes(searchQuery.toLowerCase()) ||
      (t.asignado_a_nombre || t.asignado_a).toLowerCase().includes(searchQuery.toLowerCase());

    const matchEmp = filtroEmpleado === 'Todos' ||
      t.asignado_a.toLowerCase() === filtroEmpleado.toLowerCase() ||
      (t.asignado_a_nombre || '').toLowerCase() === filtroEmpleado.toLowerCase();

    const matchEstado = filtroEstado === 'Todos' || t.estado === filtroEstado;
    const matchPrio = filtroPrioridad === 'Todos' || t.prioridad === filtroPrioridad;

    return matchSearch && matchEmp && matchEstado && matchPrio;
  });

  // Métricas
  const totalTareas = tareas.length;
  const pendientesCount = tareas.filter(t => t.estado === 'pendiente').length;
  const enProgresoCount = tareas.filter(t => t.estado === 'en_proceso').length;
  const completadasCount = tareas.filter(t => t.estado === 'completada').length;

  // Cálculos de Paginación
  const totalPages = Math.max(1, Math.ceil(tareasFiltradas.length / itemsPerPage));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const endIndex = Math.min(startIndex + itemsPerPage, tareasFiltradas.length);
  const tareasPaginadas = tareasFiltradas.slice(startIndex, startIndex + itemsPerPage);

  const handlePageChange = (newPage: number) => {
    const validPage = Math.max(1, Math.min(totalPages, newPage));
    setCurrentPage(validPage);
    const el = document.getElementById('listado-tareas-jefatura');
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-300">

      {/* BANNER PRINCIPAL DE JEFATURA */}
      <div className="bg-white p-6 lg:p-7 rounded-3xl border border-blue-200 shadow-md shadow-blue-950/8 relative overflow-hidden">
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-6 pb-6 border-b border-blue-100">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-100/80 border border-blue-200 text-[#1e3a8a] text-xs font-bold uppercase tracking-wider mb-2.5">
              <CheckSquare className="w-3.5 h-3.5 text-blue-700" />
              <span>Gestión de Equipo &bull; Despacho Román &amp; Delgado</span>
            </div>
            <h2 className="text-2xl lg:text-3xl font-extrabold tracking-tight text-slate-900 flex items-center gap-3">
              <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-900/20">
                <CheckSquare className="w-6 h-6" />
              </span>
              Delegación &amp; Asignación de Tareas
            </h2>
            <p className="text-slate-500 text-xs sm:text-sm mt-1 max-w-2xl font-medium leading-relaxed">
              Asigna instrucciones, investigaciones y actuaciones directas a cada empleado desde tu usuario.
            </p>
          </div>

          <div className="flex items-center gap-3 self-start md:self-center">
            <button
              onClick={() => loadData(true)}
              disabled={refreshing}
              className="px-4 py-2.5 bg-slate-50 hover:bg-slate-100 active:scale-95 text-slate-700 border border-slate-200 rounded-xl font-bold text-xs flex items-center gap-2 shadow-2xs transition-all cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 ${refreshing ? 'animate-spin' : ''}`} />
              <span>Actualizar</span>
            </button>

            <button
              onClick={() => setModalOpen(true)}
              className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold text-xs rounded-xl flex items-center gap-2 shadow-sm shadow-blue-600/20 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4" />
              <span>Asignar Nueva Tarea</span>
            </button>
          </div>
        </div>

        {/* METRICAS RESUMEN (ESTILO EJECUTIVO LIGHT) */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4 pt-6">
          <div className="bg-slate-50/80 border border-slate-200/90 p-4 rounded-2xl flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-slate-200/60 text-slate-700 flex items-center justify-center shrink-0">
              <CheckSquare className="w-5 h-5 text-slate-700" />
            </div>
            <div>
              <span className="text-[11px] font-bold text-slate-500 block uppercase tracking-wider">Total Asignadas</span>
              <span className="text-2xl font-black text-slate-900">{totalTareas}</span>
            </div>
          </div>

          <div className="bg-blue-50/50 border border-blue-200/80 p-4 rounded-2xl flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-blue-100 text-blue-700 flex items-center justify-center shrink-0">
              <Clock className="w-5 h-5 text-blue-700" />
            </div>
            <div>
              <span className="text-[11px] font-bold text-blue-700 block uppercase tracking-wider">Pendientes</span>
              <span className="text-2xl font-black text-blue-900">{pendientesCount}</span>
            </div>
          </div>

          <div className="bg-indigo-50/50 border border-indigo-200/80 p-4 rounded-2xl flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-indigo-100 text-indigo-700 flex items-center justify-center shrink-0">
              <RefreshCw className="w-5 h-5 text-indigo-700" />
            </div>
            <div>
              <span className="text-[11px] font-bold text-indigo-700 block uppercase tracking-wider">En Progreso</span>
              <span className="text-2xl font-black text-indigo-900">{enProgresoCount}</span>
            </div>
          </div>

          <div className="bg-emerald-50/50 border border-emerald-200/80 p-4 rounded-2xl flex items-center gap-3.5">
            <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center shrink-0">
              <CheckCircle2 className="w-5 h-5 text-emerald-700" />
            </div>
            <div>
              <span className="text-[11px] font-bold text-emerald-700 block uppercase tracking-wider">Completadas</span>
              <span className="text-2xl font-black text-emerald-900">{completadasCount}</span>
            </div>
          </div>
        </div>
      </div>

      {/* BARRA DE BÚSQUEDA Y FILTROS */}
      <div id="listado-tareas-jefatura" className="bg-white p-4 rounded-2xl border border-blue-200 shadow-md shadow-blue-950/8 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between scroll-mt-6">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchQuery}
            onChange={e => setSearchQuery(e.target.value)}
            placeholder="Buscar tarea, instrucción o empleado..."
            className="w-full pl-10 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-xs sm:text-sm font-medium text-slate-800 placeholder:text-slate-400 focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all"
          />
        </div>

        <div className="flex flex-wrap gap-2.5 items-center">
          {/* Filtro por Empleado */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl">
            <User className="w-3.5 h-3.5 text-slate-500" />
            <select
              value={filtroEmpleado}
              onChange={e => setFiltroEmpleado(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="Todos">Todos los empleados</option>
              {empleados.map(emp => (
                <option key={emp.username || emp.fullName} value={emp.username || emp.fullName}>
                  {emp.fullName}
                </option>
              ))}
            </select>
          </div>

          {/* Filtro por Estado */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl">
            <Filter className="w-3.5 h-3.5 text-slate-500" />
            <select
              value={filtroEstado}
              onChange={e => setFiltroEstado(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="Todos">Todos los estados</option>
              <option value="pendiente">Pendientes</option>
              <option value="en_proceso">En Progreso</option>
              <option value="completada">Completadas</option>
            </select>
          </div>

          {/* Filtro por Prioridad */}
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-2 rounded-xl">
            <select
              value={filtroPrioridad}
              onChange={e => setFiltroPrioridad(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="Todos">Todas las prioridades</option>
              <option value="urgente">Urgentes</option>
              <option value="alta">Altas</option>
              <option value="normal">Normales</option>
            </select>
          </div>

          {/* Botón Limpiar Filtros */}
          {(searchQuery || filtroEmpleado !== 'Todos' || filtroEstado !== 'Todos' || filtroPrioridad !== 'Todos') && (
            <button
              onClick={() => {
                setSearchQuery('');
                setFiltroEmpleado('Todos');
                setFiltroEstado('Todos');
                setFiltroPrioridad('Todos');
              }}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold transition-all flex items-center gap-1.5 cursor-pointer"
              title="Restablecer filtros"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Limpiar</span>
            </button>
          )}
        </div>
      </div>

      {/* LISTADO DE TAREAS */}
      {loading ? (
        <div className="bg-white p-16 rounded-3xl border border-slate-200 text-center">
          <RefreshCw className="w-8 h-8 text-blue-600 animate-spin mx-auto mb-3" />
          <p className="text-slate-600 font-bold text-sm">Cargando tareas asignadas...</p>
        </div>
      ) : tareasFiltradas.length === 0 ? (
        <div className="bg-white p-16 rounded-3xl border border-slate-200 text-center">
          <CheckSquare className="w-12 h-12 text-slate-300 mx-auto mb-3" />
          <h3 className="text-slate-800 font-bold text-lg mb-1">No hay tareas con estos filtros</h3>
          <p className="text-slate-500 text-sm max-w-md mx-auto mb-5">
            {searchQuery || filtroEmpleado !== 'Todos' || filtroEstado !== 'Todos'
              ? 'Prueba modificando tus términos de búsqueda o filtros.'
              : 'Aún no has delegado tareas directas a los empleados.'}
          </p>
          <button
            onClick={() => setModalOpen(true)}
            className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm transition-all cursor-pointer"
          >
            + Asignar la primera tarea
          </button>
        </div>
      ) : (
        <div className="space-y-4">
          <div className="grid grid-cols-1 gap-4">
            {tareasPaginadas.map(t => {
              const fechaLimiteFormateada = t.fecha_limite ? (() => {
                try {
                  return format(new Date(t.fecha_limite + 'T12:00:00'), "d 'de' MMMM", { locale: es });
                } catch {
                  return t.fecha_limite;
                }
              })() : 'Sin fecha límite';

              const fechaCreadaFormateada = t.created_at ? (() => {
                try {
                  return format(new Date(t.created_at), "d MMM, h:mm a", { locale: es });
                } catch {
                  return t.created_at;
                }
              })() : '';

              // Mensaje de WhatsApp ejecutivo y elegante para el empleado
              const msgWhatsApp = encodeURIComponent(
                `*Román & Delgado — Intranet KANT*\n\nHola *${t.asignado_a_nombre || t.asignado_a}*, te saluda *${bossName}*.\n\n*Tarea asignada:* ${t.titulo}${t.expediente_asociado ? `\n*Expediente:* ${t.expediente_asociado}` : ''}${t.fecha_limite ? `\n*Fecha límite:* ${fechaLimiteFormateada}` : ''}${t.descripcion ? `\n*Instrucciones:* ${t.descripcion}` : ''}\n\nFavor mantener actualizado el estatus en la plataforma KANT: https://kant.romanydelgado.com`
              );

              return (
                <div
                  key={t.id}
                  className={`bg-white rounded-3xl border transition-all duration-200 shadow-2xs hover:shadow-xs p-5 sm:p-6 flex flex-col lg:flex-row lg:items-center justify-between gap-5 ${t.prioridad === 'urgente' && t.estado !== 'completada'
                    ? 'border-rose-200 bg-rose-50/15'
                    : t.estado === 'completada'
                      ? 'border-emerald-200 bg-emerald-50/15'
                      : 'border-slate-200/90'
                    }`}
                >
                  {/* INFORMACIÓN DE LA TAREA */}
                  <div className="space-y-3 flex-1 min-w-0">

                    {/* BADGES SUPERIORES */}
                    <div className="flex flex-wrap items-center gap-2">
                      {/* Prioridad */}
                      {t.prioridad === 'urgente' && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-rose-50 text-rose-700 border border-rose-200">
                          URGENTE
                        </span>
                      )}
                      {t.prioridad === 'alta' && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-50 text-indigo-700 border border-indigo-200">
                          Alta
                        </span>
                      )}
                      {t.prioridad === 'normal' && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          Normal
                        </span>
                      )}

                      {/* Estado */}
                      {t.estado === 'pendiente' && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200">
                          Pendiente
                        </span>
                      )}
                      {t.estado === 'en_proceso' && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-blue-50 text-blue-700 border border-blue-200">
                          En Progreso
                        </span>
                      )}
                      {t.estado === 'completada' && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-700 border border-emerald-200 flex items-center gap-1 shadow-2xs">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" /> Completada
                        </span>
                      )}

                      {(() => {
                        if (t.estado === 'completada' || !t.fecha_limite) return null;
                        const dueMs = Date.parse(`${t.fecha_limite}T23:59:59`);
                        if (Number.isNaN(dueMs)) return null;
                        const diffDays = Math.floor((Date.now() - dueMs) / 86400000);
                        if (diffDays <= 0) return null;
                        return (
                          <span className="px-2.5 py-0.5 rounded-full text-xs font-black bg-rose-600 text-white shadow-2xs">
                            Vencida hace {diffDays} {diffDays === 1 ? 'día' : 'días'}
                          </span>
                        );
                      })()}

                      {/* Expediente relacionado */}
                      {t.expediente_asociado && (
                        <span className="px-2.5 py-0.5 rounded-full text-xs font-semibold bg-slate-50 text-slate-700 border border-slate-200 flex items-center gap-1">
                          <Scale className="w-3 h-3 text-slate-600" />
                          Exp: {t.expediente_asociado}
                        </span>
                      )}
                    </div>

                    {/* Título de la Tarea */}
                    <h4 className="text-base sm:text-lg font-black text-slate-900 leading-snug">
                      {t.titulo}
                    </h4>

                    {/* Descripción o Instrucciones de Jefatura */}
                    {t.descripcion && (
                      <div className="bg-slate-50/90 border border-slate-200/80 rounded-2xl p-3.5 space-y-1">
                        <div className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-slate-400">
                          <FileText className="w-3 h-3 text-slate-400" />
                          <span>Instrucciones de Jefatura:</span>
                        </div>
                        <p className="text-xs sm:text-sm text-slate-700 font-medium whitespace-pre-line leading-relaxed">
                          {t.descripcion}
                        </p>
                      </div>
                    )}

                    {/* REPORTE DE CULMINACIÓN DEL EMPLEADO (ESTILO ELEGANTE KANT) */}
                    {t.respuesta_empleado && (
                      <div className="bg-gradient-to-br from-emerald-50/90 via-teal-50/30 to-white border-l-4 border-l-emerald-600 border border-emerald-200/90 rounded-2xl p-4 shadow-xs space-y-2 mt-2">
                        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-emerald-200/60 pb-2">
                          <div className="flex items-center gap-2">
                            <div className="w-6 h-6 rounded-lg bg-emerald-600 text-white flex items-center justify-center font-black text-xs shadow-xs">
                              <CheckCircle2 className="w-3.5 h-3.5" />
                            </div>
                            <span className="font-extrabold text-xs text-emerald-950 flex items-center gap-1.5">
                              Reporte de Cumplimiento &bull; <span className="text-emerald-700 capitalize font-black">{t.asignado_a_nombre || t.asignado_a}</span>
                            </span>
                          </div>
                          {t.completada_en && (
                            <span className="text-[11px] font-bold text-emerald-800 bg-emerald-100/80 px-2.5 py-0.5 rounded-full flex items-center gap-1 shadow-2xs">
                              <Clock className="w-3 h-3 text-emerald-600" />
                              {(() => {
                                try {
                                  return format(new Date(t.completada_en), "d MMM, h:mm a", { locale: es });
                                } catch {
                                  return '';
                                }
                              })()}
                            </span>
                          )}
                        </div>
                        <div className="bg-white/80 border border-emerald-200/60 rounded-xl p-3 shadow-2xs">
                          <p className="text-xs sm:text-sm text-slate-800 font-medium italic whitespace-pre-line leading-relaxed">
                            "{t.respuesta_empleado}"
                          </p>
                        </div>
                      </div>
                    )}

                    {/* Meta: Asignado a, Fecha límite, etc. */}
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-xs text-slate-500 pt-1">
                      <span className="inline-flex items-center gap-1 font-semibold text-slate-700">
                        <User className="w-3.5 h-3.5 text-blue-600" />
                        Asignada a: <strong className="text-slate-900">{t.asignado_a_nombre || t.asignado_a}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1">
                        <Calendar className="w-3.5 h-3.5 text-slate-400" />
                        Límite: <strong className={t.prioridad === 'urgente' ? 'text-rose-600' : 'text-slate-700'}>{fechaLimiteFormateada}</strong>
                      </span>
                      <span className="inline-flex items-center gap-1 text-slate-400">
                        <Clock className="w-3.5 h-3.5" />
                        Asignada por {t.asignado_por} ({fechaCreadaFormateada})
                      </span>
                    </div>

                  </div>

                  {/* ACCIONES DE JEFATURA */}
                  <div className="flex flex-wrap lg:flex-nowrap items-center gap-2.5 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100 shrink-0">

                    {/* RECORDAR POR WHATSAPP */}
                    <a
                      href={`https://wa.me/?text=${msgWhatsApp}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-sm active:scale-95 transition-all"
                      title="Enviar recordatorio por WhatsApp"
                    >
                      <MessageCircle className="w-4 h-4" />
                      <span>WhatsApp</span>
                    </a>

                    {/* SELECTOR DE ESTADO */}
                    <select
                      value={t.estado}
                      onChange={e => handleStatusChange(t.id, e.target.value as TareaAsignada['estado'])}
                      className="bg-slate-50 hover:bg-slate-100 border border-slate-300 text-xs font-bold text-slate-700 rounded-xl px-2.5 py-2 outline-none cursor-pointer"
                    >
                      <option value="pendiente">Pendiente</option>
                      <option value="en_proceso">En Progreso</option>
                      <option value="completada">Completada</option>
                    </select>

                    {/* ELIMINAR */}
                    <button
                      onClick={() => handleDeleteTask(t.id, t.titulo)}
                      className="p-2 text-slate-400 hover:text-red-600 hover:bg-red-50 rounded-xl transition-all cursor-pointer"
                      title="Eliminar tarea"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>

                  </div>

                </div>
              );
            })}
          </div>

          {/* BARRA DE PAGINACIÓN */}
          <div className="bg-white p-4 rounded-2xl border border-slate-200/90 shadow-xs flex flex-col sm:flex-row items-center justify-between gap-4">

            {/* Selector de cantidad por página y resumen */}
            <div className="flex items-center gap-3 text-xs text-slate-500 flex-wrap justify-center sm:justify-start">
              <div className="flex items-center gap-1.5">
                <span className="font-semibold text-slate-600">Mostrar:</span>
                <select
                  value={itemsPerPage}
                  onChange={(e) => {
                    setItemsPerPage(Number(e.target.value));
                    setCurrentPage(1);
                  }}
                  className="bg-slate-50 border border-slate-200 text-slate-800 font-bold px-2.5 py-1.5 rounded-xl text-xs outline-none cursor-pointer hover:border-blue-500 transition-colors"
                >
                  <option value={5}>5 tareas</option>
                  <option value={10}>10 tareas</option>
                  <option value={20}>20 tareas</option>
                  <option value={50}>50 tareas</option>
                  <option value={9999}>Ver todas ({tareasFiltradas.length})</option>
                </select>
              </div>

              <span className="text-slate-300">|</span>

              <span className="text-slate-600 font-medium">
                Mostrando <strong className="text-slate-900 font-bold">{tareasFiltradas.length === 0 ? 0 : startIndex + 1}</strong> a <strong className="text-slate-900 font-bold">{endIndex}</strong> de <strong className="text-blue-600 font-bold">{tareasFiltradas.length}</strong> tareas
              </span>
            </div>

            {/* Controles de navegación */}
            {totalPages > 1 && (
              <div className="flex items-center gap-1.5 flex-wrap justify-center">
                <button
                  onClick={() => handlePageChange(1)}
                  disabled={safeCurrentPage === 1}
                  title="Primera página"
                  className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 hover:border-slate-300 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  <ChevronsLeft className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handlePageChange(safeCurrentPage - 1)}
                  disabled={safeCurrentPage === 1}
                  title="Página anterior"
                  className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 hover:border-slate-300 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1"
                >
                  <ChevronLeft className="w-4 h-4" />
                  <span className="hidden sm:inline">Anterior</span>
                </button>

                {/* Botones numéricos de página */}
                {Array.from({ length: totalPages }, (_, i) => i + 1)
                  .filter(page => {
                    return (
                      page === 1 ||
                      page === totalPages ||
                      Math.abs(page - safeCurrentPage) <= 1
                    );
                  })
                  .map((page, idx, array) => {
                    const prevPage = array[idx - 1];
                    const showEllipsis = prevPage && page - prevPage > 1;

                    return (
                      <React.Fragment key={page}>
                        {showEllipsis && (
                          <span className="px-1 text-slate-400 text-xs font-bold">...</span>
                        )}
                        <button
                          onClick={() => handlePageChange(page)}
                          className={`w-8 h-8 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center ${safeCurrentPage === page
                            ? 'bg-blue-600 text-white shadow-sm shadow-blue-500/25 font-black'
                            : 'bg-slate-50 border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-100 hover:border-slate-300'
                            }`}
                        >
                          {page}
                        </button>
                      </React.Fragment>
                    );
                  })}

                <button
                  onClick={() => handlePageChange(safeCurrentPage + 1)}
                  disabled={safeCurrentPage === totalPages}
                  title="Página siguiente"
                  className="px-3 py-2 rounded-xl bg-slate-50 border border-slate-200 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-100 hover:border-slate-300 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1"
                >
                  <span className="hidden sm:inline">Siguiente</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
                <button
                  onClick={() => handlePageChange(totalPages)}
                  disabled={safeCurrentPage === totalPages}
                  title="Última página"
                  className="p-2 rounded-xl bg-slate-50 border border-slate-200 text-slate-500 hover:text-slate-900 hover:bg-slate-100 hover:border-slate-300 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer"
                >
                  <ChevronsRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      {/* MODAL: ASIGNAR NUEVA TAREA (Renderizado en body vía Portal para abrir siempre centrado en pantalla) */}
      {modalOpen && createPortal(
        <div className="fixed inset-0 z-[60] bg-slate-900/50 backdrop-blur-md flex items-center justify-center p-3 sm:p-4 overflow-y-auto animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl shadow-blue-950/25 border border-blue-200 max-w-lg w-full max-h-[92vh] overflow-y-auto my-auto animate-in zoom-in-95 duration-200">

            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-5 sm:p-6 flex items-center justify-between border-b border-blue-800/60">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 text-sky-200 flex items-center justify-center font-bold">
                  <Plus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-extrabold text-white text-base">Asignar Tarea a Empleado</h3>
                  <p className="text-xs text-blue-100/85">Aparecerá en el KANT del empleado asignado</p>
                </div>
              </div>
              <button
                onClick={() => setModalOpen(false)}
                className="p-1.5 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl transition-all cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateTask} className="p-6 space-y-4">

              {/* Empleado Destino */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Seleccionar Empleado *
                </label>
                <select
                  value={formAsignadoA}
                  onChange={e => setFormAsignadoA(e.target.value)}
                  required
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-semibold text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all cursor-pointer"
                >
                  {empleados.map(emp => (
                    <option key={emp.username || emp.fullName} value={emp.username || emp.fullName}>
                      {emp.fullName} ({emp.department || 'Legal'})
                    </option>
                  ))}
                </select>
              </div>

              {/* Título de la Tarea */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Título de la Tarea / Actuación *
                </label>
                <input
                  type="text"
                  value={formTitulo}
                  onChange={e => setFormTitulo(e.target.value)}
                  required
                  placeholder="Ej. Revisar expediente 4521 en Tribunal 2do de Control"
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all"
                />
              </div>

              {/* Instrucciones Detalladas */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Instrucciones o Detalles
                </label>
                <textarea
                  value={formDescripcion}
                  onChange={e => setFormDescripcion(e.target.value)}
                  rows={3}
                  placeholder="Instrucciones específicas, diligencias a consignar, teléfono de contacto..."
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-sm font-medium text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all resize-none"
                />
              </div>

              {/* Expediente Asociado */}
              <div>
                <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                  Expediente / Caso Relacionado (Opcional)
                </label>
                <select
                  value={formExpediente}
                  onChange={e => setFormExpediente(e.target.value)}
                  className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all cursor-pointer"
                >
                  <option value="">-- Ninguno o No Aplica --</option>
                  {expedientes.map(exp => (
                    <option key={exp.numero} value={exp.numero}>
                      {exp.numero} - {exp.titulo}
                    </option>
                  ))}
                </select>
              </div>

              <div className="grid grid-cols-2 gap-3">
                {/* Fecha Límite */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Fecha Objetivo / Límite
                  </label>
                  <input
                    type="date"
                    value={formFechaLimite}
                    onChange={e => setFormFechaLimite(e.target.value)}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all"
                  />
                </div>

                {/* Prioridad */}
                <div>
                  <label className="block text-xs font-bold text-slate-700 uppercase tracking-wider mb-1.5">
                    Prioridad
                  </label>
                  <select
                    value={formPrioridad}
                    onChange={e => setFormPrioridad(e.target.value as any)}
                    className="w-full px-3.5 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:border-blue-500 focus:bg-white transition-all cursor-pointer"
                  >
                    <option value="normal">Normal</option>
                    <option value="alta">Alta</option>
                    <option value="urgente">Urgente</option>
                  </select>
                </div>
              </div>

              {/* Botones */}
              <div className="flex items-center justify-end gap-3 pt-4 border-t border-slate-100">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-slate-600 hover:text-slate-900 font-bold text-xs rounded-xl"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-sm shadow-blue-600/20 flex items-center gap-2 cursor-pointer active:scale-95 transition-all"
                >
                  <Send className="w-3.5 h-3.5" />
                  <span>{submitting ? 'Asignando...' : 'Asignar Tarea'}</span>
                </button>
              </div>

            </form>

          </div>
        </div>,
        document.body
      )}

    </div>
  );
}
