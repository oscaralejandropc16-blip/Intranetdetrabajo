import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { Search, Plus, FileText, Calendar, AlertCircle, Eye, FolderSearch, ChevronRight, ChevronLeft, ChevronsLeft, ChevronsRight, Scale, Download, X, Trash2, AlertTriangle, CheckCircle2, GitMerge, Loader2 } from 'lucide-react';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { ExpedienteJudicial, AudienciaSemanal, AsuntoNuevo, SeguimientoPendiente } from '../../types/expedientes';
import {
  areTribunalesEquivalentOrCompatible,
  autoConsolidateExactDuplicates,
  isGenericPartes,
  mergeExpedientesGroup,
  normalizeExpKey
} from '../../lib/expedientesDedupe';
import {
  getStoredExpedientes,
  getStoredAudiencias,
  saveStoredAudiencias,
  getStoredAsuntosNuevos,
  saveStoredAsuntosNuevos,
  getStoredSeguimientos,
  saveStoredSeguimientos
} from './mockExpedientesData';
import api, { submitToServer } from '../../lib/api';
import { syncGlobalModalScrollLock } from '../../lib/modalScrollLock';
import DetalleExpedienteModal from './DetalleExpedienteModal';
import PlanificacionSemanal from './PlanificacionSemanal';
import BadgeLapsoProcesal from './BadgeLapsoProcesal';
import { calcularComputoProcesal } from '../../lib/lapsosProcesales';
import { checkIsJefatura } from '../../App';

interface ModuloExpedientesProps {
  isAdmin?: boolean;
}

function sanitizeAccidental044CacheOnce() {
  try {
    const flag = 'rd_revert_044_20261125_v1';
    if (localStorage.getItem(flag) === '1') return;

    const accidentalIds = new Set([
      'act-despacho-1795630050816',
      'act-despacho-1795630046328',
      'act-despacho-1795629775919',
      'act-despacho-1795629770361'
    ]);

    for (const key of ['rd_cached_expedientes', 'rd_expedientes_list_v1']) {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const list = JSON.parse(raw);
      if (!Array.isArray(list)) continue;

      let touched = false;
      const cleaned = list.map((item: any) => {
        if (item?.numeroExpediente !== 'RD-AD-2026-044' && item?.numero !== 'RD-AD-2026-044') {
          return item;
        }
        touched = true;
        const acts = Array.isArray(item.actuaciones)
          ? item.actuaciones.filter((a: any) => {
              if (!a) return false;
              if (accidentalIds.has(a.id)) return false;
              if (
                a.fecha === '2026-11-25' &&
                String(a.id || '').startsWith('act-despacho-') &&
                String(a.registradoPor || '').toLowerCase().includes('scar')
              ) {
                return false;
              }
              return true;
            })
          : item.actuaciones;

        const next: any = { ...item, actuaciones: acts };
        if (
          next.controlProcesal?.fechaInicioEtapa === '2026-11-25' &&
          next.controlProcesal?.notasProcesales === 'Iniciado automáticamente por el sistema.'
        ) {
          delete next.controlProcesal;
        }
        if (String(next.usuario || '').toLowerCase().includes('scar')) {
          next.usuario = 'mariela isabel';
        }
        if (String(next.responsableAsignado || '').toLowerCase().includes('scar')) {
          next.responsableAsignado = 'mariela isabel';
        }
        if (acts?.[0]?.fecha) {
          next.ultimaActualizacion = acts[0].fecha;
        }
        return next;
      });

      if (touched) {
        localStorage.setItem(key, JSON.stringify(cleaned));
      }
    }

    localStorage.setItem(flag, '1');
  } catch (e) {
    console.warn('Error limpiando caché local de expediente:', e);
  }
}

export default function ModuloExpedientes({ isAdmin: propIsAdmin }: ModuloExpedientesProps = {}) {
  const currentUserName = localStorage.getItem('rd_user_name') || '';
  const isJefe = propIsAdmin !== undefined
    ? propIsAdmin
    : checkIsJefatura(currentUserName, localStorage.getItem('rd_is_admin') === 'true');
  const [expedientes, setExpedientes] = useState<ExpedienteJudicial[]>(() => {
    sanitizeAccidental044CacheOnce();
    try {
      const cached = localStorage.getItem('rd_cached_expedientes');
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed) && parsed.length > 0) {
          parsed.sort((a: any, b: any) => {
            const dateA = a.actuaciones?.[0]?.fecha || a.ultimaActualizacion || a.fechaRegistro || '';
            const dateB = b.actuaciones?.[0]?.fecha || b.ultimaActualizacion || b.fechaRegistro || '';
            return dateB.localeCompare(dateA);
          });
          return parsed;
        }
      }
    } catch (e) {
      console.warn('Error al leer caché de expedientes:', e);
    }
    const initial = getStoredExpedientes();
    initial.sort((a: any, b: any) => {
      const dateA = a.actuaciones?.[0]?.fecha || a.ultimaActualizacion || a.fechaRegistro || '';
      const dateB = b.actuaciones?.[0]?.fecha || b.ultimaActualizacion || b.fechaRegistro || '';
      return dateB.localeCompare(dateA);
    });
    return initial;
  });
  const [audiencias, setAudiencias] = useState<AudienciaSemanal[]>(() => getStoredAudiencias());
  const [asuntosNuevos, setAsuntosNuevos] = useState<AsuntoNuevo[]>(() => getStoredAsuntosNuevos());
  const [seguimientos, setSeguimientos] = useState<SeguimientoPendiente[]>(() => getStoredSeguimientos());
  const [isLoading, setIsLoading] = useState<boolean>(() => {
    try {
      const cached = localStorage.getItem('rd_cached_expedientes');
      return !cached || JSON.parse(cached).length === 0;
    } catch {
      return false;
    }
  });

  const [activeTab, setActiveTab] = useState<'expedientes' | 'planificacion'>('expedientes');
  const [searchTerm, setSearchTerm] = useState('');
  const [juzgadoFilter, setJuzgadoFilter] = useState('Todos');
  const [estatusFilter, setEstatusFilter] = useState('Todos');
  const [lapsoFilter, setLapsoFilter] = useState('Todos');

  // Estados de Paginación
  const [currentPage, setCurrentPage] = useState(1);
  const [itemsPerPage, setItemsPerPage] = useState(10);

  const [selectedExpediente, setSelectedExpediente] = useState<ExpedienteJudicial | null>(null);
  const [showNuevoExpedienteModal, setShowNuevoExpedienteModal] = useState(false);

  // Estados para detección, fusión y eliminación de duplicados (exclusivo para Jefatura)
  const [showDuplicatesOnly, setShowDuplicatesOnly] = useState<boolean>(false);
  const [confirmDeleteExp, setConfirmDeleteExp] = useState<ExpedienteJudicial | null>(null);
  const [mergeGroupCandidate, setMergeGroupCandidate] = useState<{
    items: ExpedienteJudicial[];
    selectedPrincipalId: string;
  } | null>(null);
  const [isMerging, setIsMerging] = useState(false);
  const [actionFeedback, setActionFeedback] = useState<string | null>(null);

  useEffect(() => {
    syncGlobalModalScrollLock();
    return () => { syncGlobalModalScrollLock(); };
  }, [showNuevoExpedienteModal, confirmDeleteExp, mergeGroupCandidate]);

  // Campos para Nuevo Expediente
  const [numExp, setNumExp] = useState('');
  const [juzgado, setJuzgado] = useState('Tribunal 2do');
  const [partes, setPartes] = useState('');
  const [procedimiento, setProcedimiento] = useState('');
  const [estatus, setEstatus] = useState('EN TRÁMITE');
  const [sede, setSede] = useState('Valencia');

  // Cargar desde API y Sincronizar datos locales
  useEffect(() => {
    const fetchAndSync = async () => {
      if (expedientes.length === 0) {
        setIsLoading(true);
      }
      try {
        const response = await api.get('/rd-intranet/v1/expedientes');
        let serverExpedientes: ExpedienteJudicial[] = [];
        if (Array.isArray(response.data)) {
          serverExpedientes = response.data;
        } else if (Array.isArray(response)) {
          serverExpedientes = response as any;
        }

        // Sincronización silenciosa de datos locales al servidor
        const localData = localStorage.getItem('rd_expedientes');
        if (localData) {
          try {
            const localExpedientes: ExpedienteJudicial[] = JSON.parse(localData);
            // Verificar si hay expedientes locales que no están en el servidor
            const missingOnServer = localExpedientes.filter(
              local => !serverExpedientes.some(server => server.numeroExpediente === local.numeroExpediente)
            );

            if (missingOnServer.length > 0) {
              console.log(`Sincronizando ${missingOnServer.length} expedientes locales al servidor...`);
              await submitToServer('/rd-intranet/v1/expedientes', { expedientes: missingOnServer });

              // Refetch after sync
              const newRes = await api.get('/rd-intranet/v1/expedientes');
              if (Array.isArray(newRes.data)) serverExpedientes = newRes.data;
              else if (Array.isArray(newRes)) serverExpedientes = newRes as any;
            }
          } catch (e) {
            console.error('Error sincronizando expedientes locales:', e);
          }
          // Limpiar local storage de expedientes ya que ahora usamos el servidor
          localStorage.removeItem('rd_expedientes');
        }

        if (serverExpedientes.length > 0) {
          const formatted = serverExpedientes.map(exp => {
            const userStr = (exp as any).usuario || (exp as any).registradoPor || exp.responsableAsignado;
            let acts = exp.actuaciones || [];

            // Si no tiene actuaciones estructuradas, generamos una inicial usando el resumen o la bitácora
            if (acts.length === 0) {
              const txt = (exp as any).actuacion || (exp as any).resumenActuacion || (exp as any).detalles || 'Ingreso inicial de expediente';
              acts = [{
                id: 'act-init-' + Math.random(),
                fecha: exp.ultimaActualizacion || exp.fechaRegistro || new Date().toISOString().split('T')[0],
                actuacion: txt,
                estatusResultante: exp.estatusActual || 'EN TRÁMITE',
                registradoPor: userStr || 'Sistema'
              }];
            }

            const localMatch = expedientes.find(e => e.numeroExpediente === exp.numeroExpediente || e.id === exp.id);
            return {
              ...exp,
              id: exp.id || 'exp-' + Math.random(),
              juzgado: exp.juzgado || 'Desconocido',
              procedimiento: exp.procedimiento || (exp as any).tipo || 'General',
              estatusActual: exp.estatusActual || 'EN TRÁMITE',
              sede: exp.sede || 'Desconocida',
              fechaRegistro: exp.fechaRegistro || (acts[0] ? acts[0].fecha : new Date().toISOString().split('T')[0]),
              ultimaActualizacion: acts[0] ? acts[0].fecha : (exp.ultimaActualizacion || new Date().toISOString().split('T')[0]),
              responsableAsignado: userStr || exp.responsableAsignado || 'Sistema',
              actuaciones: acts,
              controlProcesal: exp.controlProcesal || localMatch?.controlProcesal
            };
          }) as ExpedienteJudicial[];

          const consolidated = autoConsolidateExactDuplicates(formatted) as ExpedienteJudicial[];

          // Ordenar del más nuevo al más viejo
          consolidated.sort((a, b) => {
            const dateA = a.actuaciones[0]?.fecha || a.ultimaActualizacion || a.fechaRegistro || '';
            const dateB = b.actuaciones[0]?.fecha || b.ultimaActualizacion || b.fechaRegistro || '';
            return dateB.localeCompare(dateA);
          });

          setExpedientes(consolidated);
          try {
            localStorage.setItem('rd_cached_expedientes', JSON.stringify(consolidated));
          } catch (err) {
            console.warn('Error al guardar expedientes en caché:', err);
          }
        }
      } catch (err) {
        console.error('Error fetching expedientes:', err);
      } finally {
        setIsLoading(false);
      }
    };
    fetchAndSync();
    const handleRemoteUpdate = () => fetchAndSync();
    window.addEventListener('rd_expedientes_updated', handleRemoteUpdate);
    return () => window.removeEventListener('rd_expedientes_updated', handleRemoteUpdate);
  }, []);

  // Persistir audiencias y seguimientos locales (fase futura para conectarlos al servidor)

  useEffect(() => {
    saveStoredAudiencias(audiencias);
  }, [audiencias]);

  useEffect(() => {
    saveStoredAsuntosNuevos(asuntosNuevos);
  }, [asuntosNuevos]);

  useEffect(() => {
    saveStoredSeguimientos(seguimientos);
  }, [seguimientos]);

  // Manejar actualización de expediente desde el modal
  const handleUpdateExpediente = async (updated: ExpedienteJudicial) => {
    const newArr = expedientes.map(e => e.id === updated.id ? updated : e);
    setExpedientes(newArr);
    setSelectedExpediente(updated);
    try {
      localStorage.setItem('rd_cached_expedientes', JSON.stringify(newArr));
    } catch (e) {
      console.warn('Error guardando en caché:', e);
    }

    // Guardar en el servidor
    try {
      await submitToServer('/rd-intranet/v1/expedientes', { expedientes: [updated] });
    } catch (e) {
      console.error('Error al actualizar expediente:', e);
    }
  };

  // Manejar eliminación de expediente (exclusivo para jefatura)
  const handleDeleteExpediente = async (exp: ExpedienteJudicial) => {
    if (!isJefe) {
      setActionFeedback('Acción restringida: Solo el personal de jefatura tiene permisos para eliminar expedientes del sistema.');
      setTimeout(() => setActionFeedback(null), 4000);
      return;
    }
    // 1. Actualización optimista local
    const filtered = expedientes.filter(e => e.id !== exp.id && e.numeroExpediente !== exp.numeroExpediente);
    setExpedientes(filtered);
    if (selectedExpediente?.id === exp.id || selectedExpediente?.numeroExpediente === exp.numeroExpediente) {
      setSelectedExpediente(null);
    }

    try {
      localStorage.setItem('rd_cached_expedientes', JSON.stringify(filtered));
      const stored = localStorage.getItem('rd_expedientes_list_v1');
      if (stored) {
        const parsed = JSON.parse(stored).filter((e: any) => e.id !== exp.id && e.numeroExpediente !== exp.numeroExpediente);
        localStorage.setItem('rd_expedientes_list_v1', JSON.stringify(parsed));
      }
    } catch (e) {
      console.warn('Error actualizando caché al eliminar:', e);
    }

    // 2. Eliminar en Supabase
    try {
      await submitToServer('/rd-intranet/v1/delete-expediente', { id: exp.id, numero: exp.numeroExpediente });
    } catch (e) {
      console.error('Error eliminando expediente en servidor:', e);
    }

    window.dispatchEvent(new CustomEvent('rd_expedientes_updated'));
  };

  // Fusionar expedientes duplicados en uno solo conservando actuaciones y metadatos (exclusivo Jefatura)
  const handleMergeExpedientes = async (items: ExpedienteJudicial[], preferredPrincipalId: string) => {
    if (!isJefe) {
      setActionFeedback('Acción restringida: Solo el personal de jefatura puede fusionar expedientes.');
      setTimeout(() => setActionFeedback(null), 4000);
      return;
    }
    const chosen = items.find(i => i.id === preferredPrincipalId) || items[0];
    if (!chosen) return;
    const others = items.filter(i => i !== chosen);
    const nestedSources = items.flatMap(i =>
      Array.isArray(i.mergedPendingSources) ? i.mergedPendingSources : []
    );

    setIsMerging(true);
    try {
      const res: any = await submitToServer('/rd-intranet/v1/merge-expedientes', {
        canonical: chosen,
        sources: [...others, ...nestedSources],
        preferredPrincipalKey: chosen.id || chosen.numeroExpediente,
      });

      const mergedExp: ExpedienteJudicial = res?.merged || mergeExpedientesGroup(items, chosen.id).canonical;
      const absorbedKeys = new Set(
        others.flatMap(o => [normalizeExpKey(o.id), normalizeExpKey(o.numeroExpediente)]).filter(Boolean)
      );

      const nextList = expedientes
        .filter(e => !absorbedKeys.has(normalizeExpKey(e.id)) && !absorbedKeys.has(normalizeExpKey(e.numeroExpediente)))
        .map(e => (e.id === chosen.id || e.numeroExpediente === chosen.numeroExpediente ? mergedExp : e));

      if (!nextList.some(e => e.id === mergedExp.id || e.numeroExpediente === mergedExp.numeroExpediente)) {
        nextList.unshift(mergedExp);
      }

      setExpedientes(nextList);
      try {
        localStorage.setItem('rd_cached_expedientes', JSON.stringify(nextList));
      } catch { }

      setMergeGroupCandidate(null);
      window.dispatchEvent(new CustomEvent('rd_expedientes_updated'));
      setActionFeedback(`Expedientes fusionados en #${mergedExp.numeroExpediente} conservando todas sus actuaciones.`);
      setTimeout(() => setActionFeedback(null), 4000);
    } catch (e: any) {
      console.error('Error fusionando expedientes:', e);
      setActionFeedback(e?.message || 'No se pudo completar la fusión en Supabase.');
      setTimeout(() => setActionFeedback(null), 4000);
    } finally {
      setIsMerging(false);
    }
  };

  // Consolidar permanentemente en Supabase todos los duplicados exactos ya unificados visualmente
  const handleConsolidatePendingExactInDb = async () => {
    const pendingCards = expedientes.filter(
      e => Array.isArray(e.mergedPendingSources) && e.mergedPendingSources.length > 0
    );
    if (!isJefe || pendingCards.length === 0) return;

    setIsMerging(true);
    try {
      let mergedCount = 0;
      const updatedCards = new Map<string, ExpedienteJudicial>();
      for (const card of pendingCards) {
        const sources = card.mergedPendingSources || [];
        const res: any = await submitToServer('/rd-intranet/v1/merge-expedientes', {
          canonical: card,
          sources,
          preferredPrincipalKey: card.id || card.numeroExpediente,
        });
        if (res?.success) {
          mergedCount++;
          updatedCards.set(card.id, res.merged || { ...card, mergedPendingSources: [] });
        }
      }
      if (mergedCount > 0) {
        const nextList = expedientes.map(e => updatedCards.get(e.id) || e);
        setExpedientes(nextList);
        try {
          localStorage.setItem('rd_cached_expedientes', JSON.stringify(nextList));
        } catch { }
        window.dispatchEvent(new CustomEvent('rd_expedientes_updated'));
        setActionFeedback(`Se consolidaron ${mergedCount} grupo(s) de duplicados exactos en Supabase.`);
        setTimeout(() => setActionFeedback(null), 4000);
      }
    } finally {
      setIsMerging(false);
    }
  };

  // Agregar nuevo expediente
  const handleCreateExpediente = (e: React.FormEvent) => {
    e.preventDefault();
    if (!numExp || !partes) return;

    const todayStr = new Date().toISOString().split('T')[0];
    const cleanNum = numExp.replace(/[^0-9]/g, '') || String(Math.floor(Math.random() * 90000 + 10000));
    const generatedCorrelativo = `RD-J-${new Date().getFullYear()}-${cleanNum}`;

    const newExp: ExpedienteJudicial = {
      id: 'exp-' + Date.now(),
      numeroExpediente: numExp.trim(),
      codigoCorrelativo: generatedCorrelativo,
      juzgado: juzgado.trim(),
      partes: partes.trim(),
      procedimiento: procedimiento.trim() || 'General',
      estatusActual: estatus.trim() || 'EN TRÁMITE',
      sede,
      fechaRegistro: todayStr,
      ultimaActualizacion: todayStr,
      responsableAsignado: localStorage.getItem('rd_user_name') || 'Abogado Asignado',
      actuaciones: [
        {
          id: 'act-init-' + Date.now(),
          fecha: todayStr,
          actuacion: 'Registro de expediente en el sistema intranet.',
          estatusResultante: estatus.trim() || 'EN TRÁMITE',
          registradoPor: localStorage.getItem('rd_user_name') || 'Sistema'
        }
      ]
    };

    const updatedList = [newExp, ...expedientes];
    setExpedientes(updatedList);
    try {
      localStorage.setItem('rd_cached_expedientes', JSON.stringify(updatedList));
    } catch (e) {
      console.warn('Error guardando en caché:', e);
    }
    setShowNuevoExpedienteModal(false);
    setNumExp('');

    // Guardar en servidor
    submitToServer('/rd-intranet/v1/expedientes', { expedientes: [newExp] })
      .catch(e => console.error('Error creando expediente:', e));

    setPartes('');
    setProcedimiento('');
  };

  // Detección inteligente de duplicados exactos o posibles casos repetidos en distinto tribunal
  const duplicatesAnalysis = useMemo(() => {
    const map = new Map<string, { matches: ExpedienteJudicial[]; reason: string; kind: 'exact' | 'other_tribunal' }>();

    for (let i = 0; i < expedientes.length; i++) {
      const a = expedientes[i];
      const normPartesA = normalizeExpKey(a.partes);
      const normNumA = normalizeExpKey(a.numeroExpediente);

      const conflictingMatches: ExpedienteJudicial[] = [];
      let detectedReason = '';
      let kind: 'exact' | 'other_tribunal' = 'other_tribunal';

      for (let j = 0; j < expedientes.length; j++) {
        if (i === j) continue;
        const b = expedientes[j];
        const normPartesB = normalizeExpKey(b.partes);
        const normNumB = normalizeExpKey(b.numeroExpediente);

        let isMatch = false;
        let reason = '';

        // 1. Mismo número exacto de expediente o correlativo
        if (normNumA.length >= 3 && normNumA === normNumB) {
          isMatch = true;
          kind = 'exact';
          reason = `Número de expediente idéntico (#${b.numeroExpediente})`;
        }
        // 2. Mismas partes procesales concretas
        else if (!isGenericPartes(a.partes) && normPartesA === normPartesB) {
          isMatch = true;
          if (areTribunalesEquivalentOrCompatible(a.juzgado, b.juzgado)) {
            kind = 'exact';
            reason = `Duplicado exacto en el mismo tribunal ("${b.partes}")`;
          } else {
            reason = `Mismas partes en distinto tribunal ("${b.partes}")`;
          }
        }

        if (isMatch) {
          conflictingMatches.push(b);
          if (!detectedReason) detectedReason = reason;
        }
      }

      if (conflictingMatches.length > 0) {
        map.set(a.id, { matches: conflictingMatches, reason: detectedReason, kind });
        if (a.numeroExpediente) {
          map.set(a.numeroExpediente, { matches: conflictingMatches, reason: detectedReason, kind });
        }
      }
    }

    const duplicatesList = expedientes.filter(exp =>
      map.has(exp.id) || (exp.numeroExpediente ? map.has(exp.numeroExpediente) : false)
    );
    const pendingExactDbCount = expedientes.filter(
      exp => Array.isArray(exp.mergedPendingSources) && exp.mergedPendingSources.length > 0
    ).length;

    const totalItemsNeedingReview = expedientes.filter(
      exp =>
        map.has(exp.id) ||
        (exp.numeroExpediente ? map.has(exp.numeroExpediente) : false) ||
        (Array.isArray(exp.mergedPendingSources) && exp.mergedPendingSources.length > 0)
    ).length;

    return {
      duplicatesMap: map,
      duplicatesList,
      totalDuplicates: totalItemsNeedingReview,
      pendingExactDbCount
    };
  }, [expedientes]);

  // Filtrado dinámico con búsqueda flexible inteligente (bidireccional)
  const filteredExpedientes = expedientes.filter((item) => {
    // Si el filtro de duplicados está activo (exclusivo jefatura)
    if (showDuplicatesOnly) {
      const isDup =
        duplicatesAnalysis.duplicatesMap.has(item.id) ||
        (item.numeroExpediente ? duplicatesAnalysis.duplicatesMap.has(item.numeroExpediente) : false) ||
        (Array.isArray(item.mergedPendingSources) && item.mergedPendingSources.length > 0);
      if (!isDup) return false;
    }

    const rawSearch = searchTerm.trim().toLowerCase();
    const matchJuzgado = juzgadoFilter === 'Todos' || item.juzgado === juzgadoFilter;
    const matchEstatus = estatusFilter === 'Todos' || item.estatusActual === estatusFilter;

    let matchLapso = true;
    if (lapsoFilter !== 'Todos') {
      const comp = calcularComputoProcesal(item.controlProcesal);
      if (lapsoFilter === 'urgente') matchLapso = comp.estado === 'urgente';
      else if (lapsoFilter === 'alerta') matchLapso = comp.estado === 'alerta' || comp.estado === 'urgente';
      else if (lapsoFilter === 'sin_despacho') matchLapso = (item.controlProcesal?.diasSinDespacho || []).length > 0;
      else if (lapsoFilter === 'vencido') matchLapso = comp.estado === 'vencido';
      else if (lapsoFilter === 'con_etapa') matchLapso = !!item.controlProcesal?.etapaActualNombre;
      else if (lapsoFilter === 'sin_etapa') matchLapso = !item.controlProcesal?.etapaActualNombre;
    }

    if (!rawSearch) {
      return matchJuzgado && matchEstatus && matchLapso;
    }

    const normalize = (str: string) => str.toLowerCase().replace(/[^a-z0-9]/g, '');
    const cleanSearch = normalize(rawSearch);

    const expDigits = (item.numeroExpediente.match(/\d+/g) || []).join('');
    const cleanNumExp = normalize(item.numeroExpediente);
    const itemCorrelativo = item.codigoCorrelativo || `RD-J-2026-${expDigits || '0000'}`;
    const cleanCorrelativo = normalize(itemCorrelativo);
    const correlativeDigits = (itemCorrelativo.match(/\d+/g) || []).join('');

    const searchDigits = (rawSearch.match(/\d+/g) || []).join('');

    // 1. Coincidencia directa de texto en cualquier campo
    const directMatch =
      item.numeroExpediente.toLowerCase().includes(rawSearch) ||
      itemCorrelativo.toLowerCase().includes(rawSearch) ||
      (item.mergedFromRefs || []).some(ref => ref.toLowerCase().includes(rawSearch)) ||
      item.partes.toLowerCase().includes(rawSearch) ||
      item.juzgado.toLowerCase().includes(rawSearch) ||
      item.procedimiento.toLowerCase().includes(rawSearch) ||
      item.estatusActual.toLowerCase().includes(rawSearch) ||
      (item.responsableAsignado || '').toLowerCase().includes(rawSearch) ||
      (item.actuaciones[0]?.registradoPor || '').toLowerCase().includes(rawSearch) ||
      (item.controlProcesal?.etapaActualNombre || '').toLowerCase().includes(rawSearch);

    // 2. Coincidencia numérica bidireccional despojando caracteres especiales
    const numericMatch =
      (searchDigits.length >= 2 && expDigits.length >= 2 && (searchDigits.includes(expDigits) || expDigits.includes(searchDigits))) ||
      (searchDigits.length >= 2 && correlativeDigits.length >= 2 && (searchDigits.includes(correlativeDigits) || correlativeDigits.includes(searchDigits))) ||
      (cleanSearch.length >= 2 && (cleanNumExp.includes(cleanSearch) || cleanCorrelativo.includes(cleanSearch) || cleanSearch.includes(cleanNumExp) || cleanSearch.includes(cleanCorrelativo)));

    const matchSearch = directMatch || numericMatch;

    return matchSearch && matchJuzgado && matchEstatus && matchLapso;
  });

  // Resetear a la primera página si cambian los filtros o la búsqueda
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, juzgadoFilter, estatusFilter, lapsoFilter, showDuplicatesOnly]);

  // Orden estricto del más nuevo al más viejo
  const sortedExpedientes = [...filteredExpedientes].sort((a, b) => {
    const dateA = a.actuaciones[0]?.fecha || a.ultimaActualizacion || a.fechaRegistro || '';
    const dateB = b.actuaciones[0]?.fecha || b.ultimaActualizacion || b.fechaRegistro || '';
    return dateB.localeCompare(dateA);
  });

  // Cálculos de paginación
  const totalPages = Math.max(1, Math.ceil(sortedExpedientes.length / itemsPerPage));
  const safeCurrentPage = Math.min(currentPage, totalPages);
  const startIndex = (safeCurrentPage - 1) * itemsPerPage;
  const endIndex = startIndex + itemsPerPage;
  const paginatedExpedientes = itemsPerPage >= 9999 ? sortedExpedientes : sortedExpedientes.slice(startIndex, endIndex);

  const getStatusBadgeStyle = (status: string) => {
    const s = status.toUpperCase();
    if (s.includes('SENTENCIADO')) return 'bg-emerald-50 text-emerald-700 border-emerald-200';
    if (s.includes('FIJADO') || s.includes('AUDIENCIA')) return 'bg-sky-50 text-sky-700 border-sky-200';
    if (s.includes('ESPERA') || s.includes('PENDIENTE')) return 'bg-indigo-50 text-indigo-700 border-indigo-200';
    if (s.includes('ACÉFALO') || s.includes('SUSPENDIDO')) return 'bg-rose-50 text-rose-700 border-rose-200';
    return 'bg-purple-50 text-purple-700 border-purple-200';
  };

  const handleDownloadPdf = async (e?: React.MouseEvent) => {
    if (e) {
      e.preventDefault();
    }
    try {
      const doc = new jsPDF({ orientation: 'landscape' });
      const pageWidth = doc.internal.pageSize.getWidth();

      // Encabezado calcado del formato físico original de Word
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(13);
      doc.setTextColor(30, 41, 59);
      doc.text('Dr. Víctor Román & Dr. Luis Delgado', pageWidth / 2, 14, { align: 'center' });

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(10);
      doc.setTextColor(71, 85, 105);
      doc.text('Despacho de Abogados - Román & Delgado', pageWidth / 2, 19, { align: 'center' });

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(11);
      doc.setTextColor(217, 119, 6); // Ámbar / Oro
      doc.text('RELACIÓN DE EXPEDIENTES JUDICIALES', pageWidth / 2, 25, { align: 'center' });

      const monthName = new Date().toLocaleDateString('es-ES', { month: 'long' }).toUpperCase();
      doc.setFont('helvetica', 'bold');
      doc.setFontSize(9);
      doc.setTextColor(30, 41, 59);
      doc.text(`SEDE VALENCIA  -  MES: ${monthName} ${new Date().getFullYear()}`, pageWidth - 14, 25, { align: 'right' });

      // Filas formateadas
      const tableRows = filteredExpedientes.map(exp => {
        const ultimaAct = exp.actuaciones[0]?.actuacion || 'Sin actuaciones registradas';
        return [
          exp.numeroExpediente,
          exp.juzgado,
          exp.partes,
          exp.procedimiento,
          ultimaAct,
          exp.estatusActual
        ];
      });

      autoTable(doc, {
        startY: 29,
        head: [['Expediente', 'Juzgado', 'Partes', 'Procedimiento', 'Actuación', 'Estatus']],
        body: tableRows,
        theme: 'grid',
        headStyles: {
          fillColor: [15, 23, 42],
          textColor: [255, 255, 255],
          fontStyle: 'bold',
          fontSize: 8.5,
          halign: 'center'
        },
        bodyStyles: {
          fontSize: 8,
          textColor: [30, 41, 59],
          valign: 'middle'
        },
        columnStyles: {
          0: { cellWidth: 28, fontStyle: 'bold', halign: 'center' },
          1: { cellWidth: 32 },
          2: { cellWidth: 62, fontStyle: 'bold' },
          3: { cellWidth: 45 },
          4: { cellWidth: 68 },
          5: { cellWidth: 35, fontStyle: 'bold', halign: 'center' }
        },
        alternateRowStyles: {
          fillColor: [248, 250, 252]
        }
      });

      doc.save(`RELACION_EXPEDIENTES_VALENCIA_${monthName}_${new Date().getFullYear()}.pdf`);
    } catch (e) {
      console.error('Error al generar PDF impreso de expedientes', e);
    }
  };

  return (
    <div className="space-y-4 sm:space-y-6 min-w-0 max-w-full">

      {/* Cabecera Principal del Módulo */}
      <div className="bg-white border border-blue-200 p-3.5 sm:p-5 rounded-2xl sm:rounded-3xl shadow-md shadow-blue-950/8 space-y-3.5 min-w-0">
        <div className="flex flex-col lg:flex-row justify-between items-stretch lg:items-center gap-3 min-w-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] flex items-center justify-center text-white shadow-md shadow-blue-900/20 flex-shrink-0">
              <Scale className="w-5 h-5" />
            </div>
            <div className="min-w-0 flex-1">
              <h2 className="text-base sm:text-xl font-extrabold text-slate-900 tracking-tight leading-snug break-words">
                Gestión de Expedientes Judiciales
              </h2>
              <p className="text-[11px] sm:text-xs text-slate-500 leading-snug">
                Control de causas, historial de actuaciones y agenda de audiencias
              </p>
            </div>
          </div>

          {/* Navegación por pestañas de alto nivel */}
          <div className={`grid ${isJefe ? 'grid-cols-2' : 'grid-cols-2'} sm:flex sm:flex-wrap items-center bg-blue-100/90 p-1 rounded-xl border border-blue-200 w-full lg:w-auto flex-shrink-0 gap-1`}>
            <button
              onClick={() => {
                setActiveTab('expedientes');
                setShowDuplicatesOnly(false);
              }}
              className={`min-w-0 sm:flex-none px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap ${activeTab === 'expedientes' && !showDuplicatesOnly
                  ? 'bg-[#1e3a8a] text-white shadow-sm font-bold'
                  : 'text-slate-700 hover:text-[#1e3a8a] hover:bg-white/75'
                }`}
            >
              <FolderSearch className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Expedientes</span>
              <span className={`text-[10px] px-1.5 py-0.2 rounded font-bold shrink-0 ${activeTab === 'expedientes' && !showDuplicatesOnly
                  ? 'bg-blue-700/60 text-white'
                  : 'bg-slate-200 text-slate-700'
                }`}>
                {isLoading && expedientes.length === 0 ? '...' : expedientes.length}
              </span>
            </button>

            {isJefe && (
              <button
                onClick={() => {
                  setActiveTab('expedientes');
                  if (duplicatesAnalysis.totalDuplicates === 0) {
                    setActionFeedback('¡Excelente! No se detectaron expedientes repetidos ni duplicados.');
                    setTimeout(() => setActionFeedback(null), 3500);
                  } else {
                    setShowDuplicatesOnly(prev => !prev);
                  }
                }}
                className={`min-w-0 sm:flex-none px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap ${showDuplicatesOnly
                    ? 'bg-rose-600 text-white shadow-xs font-bold ring-1 ring-rose-500'
                    : duplicatesAnalysis.totalDuplicates > 0
                      ? 'bg-rose-50 text-rose-700 border border-rose-200 hover:bg-rose-100'
                      : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                  }`}
                title="Detector de expedientes repetidos o duplicados (Exclusivo Jefatura)"
              >
                <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${duplicatesAnalysis.totalDuplicates > 0 ? 'text-rose-600' : 'text-slate-500'}`} />
                <span className="truncate">
                  {duplicatesAnalysis.totalDuplicates > 0
                    ? `Repetidos (${duplicatesAnalysis.totalDuplicates})`
                    : 'Sin Repetidos'}
                </span>
              </button>
            )}

            <button
              onClick={() => {
                setActiveTab('planificacion');
                setShowDuplicatesOnly(false);
              }}
              className={`${isJefe ? 'col-span-2 sm:col-auto' : ''} min-w-0 sm:flex-none px-2.5 sm:px-3.5 py-2 sm:py-1.5 rounded-lg text-[11px] sm:text-xs font-semibold transition-all cursor-pointer flex items-center justify-center gap-1.5 whitespace-nowrap ${activeTab === 'planificacion'
                  ? 'bg-blue-600 text-white shadow-xs font-bold'
                  : 'text-slate-600 hover:text-slate-900 hover:bg-white/60'
                }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">Agenda &amp; Audiencias</span>
            </button>
          </div>
        </div>

        {/* Buscador inteligente si estamos en vista de Expedientes */}
        {activeTab === 'expedientes' && (
          <div className="bg-[#eef4ff] border border-blue-200 p-3 sm:p-3.5 rounded-2xl grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-12 gap-2.5 min-w-0">
            <div className="lg:col-span-4 sm:col-span-2 relative min-w-0">
              <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400 w-4 h-4 pointer-events-none" />
              <input
                type="text"
                placeholder="Buscar por N° expediente, partes, tribunal..."
                value={searchTerm}
                onChange={(e) => setSearchTerm(e.target.value)}
                className="w-full pl-10 pr-16 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all shadow-2xs"
              />
              {searchTerm && (
                <button
                  onClick={() => setSearchTerm('')}
                  className="absolute right-3.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 text-xs font-semibold cursor-pointer"
                >
                  Limpiar
                </button>
              )}
            </div>

            <div className="lg:col-span-2 sm:col-span-1 min-w-0">
              <select
                value={juzgadoFilter}
                onChange={(e) => setJuzgadoFilter(e.target.value)}
                className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-700 text-xs font-semibold outline-none cursor-pointer hover:border-slate-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-2xs truncate"
              >
                <option value="Todos">Todos los Juzgados</option>
                <option value="Tribunal 2do">Tribunal 2do</option>
                <option value="Tribunal 4to">Tribunal 4to</option>
                <option value="1 Juicio TP">1 Juicio TP</option>
                <option value="Tribunal 7mo MSE">Tribunal 7mo MSE</option>
                <option value="Tribunal 1ro MSE">Tribunal 1ro MSE</option>
                <option value="Juicio 6">Juicio 6</option>
              </select>
            </div>

            <div className="lg:col-span-2 sm:col-span-1 min-w-0">
              <select
                value={estatusFilter}
                onChange={(e) => setEstatusFilter(e.target.value)}
                className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-700 text-xs font-semibold outline-none cursor-pointer hover:border-slate-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-2xs truncate"
              >
                <option value="Todos">Todos los Estatus</option>
                <option value="SENTENCIADO">SENTENCIADO</option>
                <option value="FIJADO EL CARTEL">FIJADO EL CARTEL</option>
                <option value="EN ESPERA DE PRONUNCIAMIENTO">EN ESPERA DE PRONUNCIAMIENTO</option>
                <option value="SENTENCIADO Y OFICIADO">SENTENCIADO Y OFICIADO</option>
                <option value="TRIBUNAL ACÉFALO">TRIBUNAL ACÉFALO</option>
                <option value="POR RETIRAR COPIAS">POR RETIRAR COPIAS</option>
              </select>
            </div>

            <div className="lg:col-span-2 sm:col-span-1 min-w-0">
              <select
                value={lapsoFilter}
                onChange={(e) => setLapsoFilter(e.target.value)}
                className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-slate-700 text-xs font-bold outline-none cursor-pointer hover:border-slate-300 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 shadow-2xs truncate"
              >
                <option value="Todos">Todos los Lapsos</option>
                <option value="urgente">Urgentes (≤ 2 días hábiles)</option>
                <option value="alerta">Por Vencer (≤ 5 días)</option>
                <option value="sin_despacho">Con Días Sin Despacho</option>
                <option value="vencido">Lapsos Vencidos</option>
                <option value="con_etapa">Con Etapa Asignada</option>
                <option value="sin_etapa">Sin Etapa Asignada</option>
              </select>
            </div>

            <div className="lg:col-span-2 sm:col-span-1 flex gap-2 min-w-0">
              <button
                onClick={handleDownloadPdf}
                title="Generar PDF Imprimible idéntico al reporte de Word"
                className="flex-1 bg-white hover:bg-slate-100 border border-slate-200 text-slate-700 font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs whitespace-nowrap"
              >
                <Download className="w-3.5 h-3.5 text-slate-600 shrink-0" />
                <span>PDF</span>
              </button>

              <button
                onClick={() => setShowNuevoExpedienteModal(true)}
                className="flex-1 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold py-2.5 px-3 rounded-xl text-xs flex items-center justify-center gap-1.5 transition-all shadow-sm cursor-pointer whitespace-nowrap"
              >
                <Plus className="w-4 h-4 shrink-0" />
                <span>Nuevo</span>
              </button>
            </div>
          </div>
        )}

        {/* Banner Informativo cuando el filtro de duplicados está activo */}
        {showDuplicatesOnly && (
          <div className="bg-rose-50 border border-rose-200 p-4 rounded-2xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3 text-rose-900 shadow-2xs animate-in fade-in duration-300">
            <div className="flex items-start gap-3">
              <div className="p-2.5 bg-rose-100 text-rose-700 rounded-xl mt-0.5 border border-rose-200 flex-shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-0.5">
                <div className="flex items-center gap-2 flex-wrap">
                  <h4 className="text-sm font-black text-rose-950 tracking-tight">
                    Detector de Expedientes Repetidos Activo
                  </h4>
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-rose-600 text-white font-extrabold shadow-2xs">
                    {duplicatesAnalysis.totalDuplicates} {duplicatesAnalysis.totalDuplicates === 1 ? 'caso repetido' : 'casos repetidos'}
                  </span>
                </div>
                <p className="text-xs text-rose-800 max-w-2xl">
                  Los duplicados exactos se unifican automáticamente en pantalla. Aquí ves los expedientes que comparten partes en distinto tribunal o aún tienen copias por consolidar en Supabase: usa <strong>"Fusionar"</strong> para unir todas sus actuaciones en un solo expediente sin perder historial.
                </p>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {isJefe && duplicatesAnalysis.pendingExactDbCount > 0 && (
                <button
                  type="button"
                  disabled={isMerging}
                  onClick={() => void handleConsolidatePendingExactInDb()}
                  className="px-3.5 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-bold inline-flex items-center gap-1.5 transition-all whitespace-nowrap cursor-pointer shadow-2xs disabled:opacity-60"
                >
                  {isMerging ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <GitMerge className="w-3.5 h-3.5" />}
                  <span>Consolidar exactos ({duplicatesAnalysis.pendingExactDbCount})</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setShowDuplicatesOnly(false)}
                className="px-3.5 py-2 rounded-xl bg-white border border-rose-200 hover:bg-rose-100 text-rose-800 text-xs font-bold transition-all whitespace-nowrap cursor-pointer shadow-2xs"
              >
                Ver todos los expedientes
              </button>
            </div>
          </div>
        )}
      </div>

      {/* VISTA 1: TABLA Y TARJETAS DE EXPEDIENTES */}
      {activeTab === 'expedientes' && (
        <div className="space-y-4">

          <div className="flex justify-between items-center px-1">
            {isLoading && expedientes.length === 0 ? (
              <p className="text-xs text-blue-600 font-medium flex items-center gap-2 animate-pulse">
                <span className="w-2 h-2 rounded-full bg-blue-600 animate-ping inline-block" />
                Conectando con la base de datos de expedientes...
              </p>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <p className="text-xs text-slate-500 font-semibold">
                  Mostrando <strong className="text-slate-900 font-bold">{sortedExpedientes.length > 0 ? startIndex + 1 : 0} - {Math.min(endIndex, sortedExpedientes.length)}</strong> de {sortedExpedientes.length} expedientes {sortedExpedientes.length !== expedientes.length ? `(filtrados de ${expedientes.length})` : 'registrados'}
                </p>
                {totalPages > 1 && (
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full bg-slate-100 border border-slate-200 text-slate-700 font-semibold">
                    Página {safeCurrentPage} de {totalPages}
                  </span>
                )}
              </div>
            )}
          </div>

          {isLoading && expedientes.length === 0 ? (
            <div className="bg-white border border-slate-200/90 p-12 rounded-3xl text-center space-y-4 shadow-xs animate-in fade-in duration-300">
              <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mx-auto"></div>
              <div className="space-y-1">
                <h4 className="text-base font-bold text-slate-900">Sincronizando Expedientes Judiciales...</h4>
                <p className="text-xs text-slate-500 max-w-sm mx-auto">
                  Conectando con la base de datos central en tiempo real. Un momento por favor.
                </p>
              </div>
            </div>
          ) : sortedExpedientes.length === 0 ? (
            <div className="bg-white border border-slate-200/90 p-12 rounded-3xl text-center space-y-3 shadow-xs">
              <AlertCircle className="w-10 h-10 text-slate-400 mx-auto" />
              <h4 className="text-base font-bold text-slate-900">No se encontraron expedientes</h4>
              <p className="text-xs text-slate-500 max-w-md mx-auto">
                {searchTerm
                  ? `No hay ningún expediente que coincida con el término "${searchTerm}". Intenta buscar por otro número de expediente o parte procesal.`
                  : 'No hay expedientes con los filtros seleccionados.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4">
              {paginatedExpedientes.map((exp) => {
                const ultimaAct = exp.actuaciones[0];
                const expDigits = (exp.numeroExpediente.match(/\d+/g) || []).join('');
                const correlativoBadge = exp.codigoCorrelativo || `RD-J-2026-${expDigits || '0000'}`;
                const autorName = ultimaAct?.registradoPor || exp.responsableAsignado || (exp as any).usuario || 'Sistema';
                const dupInfo = duplicatesAnalysis.duplicatesMap.get(exp.id) ||
                  (exp.numeroExpediente ? duplicatesAnalysis.duplicatesMap.get(exp.numeroExpediente) : undefined);

                return (
                  <div
                    key={exp.id}
                    onClick={() => setSelectedExpediente(exp)}
                    className={`bg-white p-3.5 sm:p-5 rounded-2xl transition-all duration-200 shadow-sm shadow-blue-950/5 hover:shadow-md group cursor-pointer space-y-3.5 sm:space-y-4 border min-w-0 overflow-hidden ${dupInfo
                        ? 'border-rose-300 hover:border-rose-400 bg-rose-50/20'
                        : 'border-blue-200 hover:border-blue-400'
                      }`}
                  >
                    <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-2.5 sm:gap-3 border-b border-slate-100 pb-3 min-w-0">
                      <div className="flex items-center gap-1.5 sm:gap-2 flex-wrap min-w-0 w-full sm:w-auto">
                        <span className="bg-blue-50 text-blue-700 font-extrabold text-[11px] sm:text-xs px-2.5 sm:px-3 py-1 rounded-lg border border-blue-200/80 tracking-wider shadow-2xs max-w-full break-all">
                          EXP #{exp.numeroExpediente}
                        </span>
                        <span className="text-[11px] sm:text-xs font-semibold px-2 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-600 max-w-full truncate">
                          Ref: {correlativoBadge}
                        </span>
                        <span className="text-[11px] sm:text-xs font-semibold px-2 sm:px-2.5 py-0.5 rounded-md bg-slate-50 border border-slate-200 text-slate-600 max-w-full break-words">
                          {exp.juzgado}
                        </span>
                        <span className="text-[11px] sm:text-xs font-medium text-slate-500">
                          Sede: {exp.sede}
                        </span>
                        {exp.mergedFromRefs && exp.mergedFromRefs.length > 0 && (
                          <span
                            className="text-[11px] font-bold px-2 py-0.5 rounded-md bg-emerald-50 text-emerald-800 border border-emerald-200 inline-flex items-center gap-1"
                            title={`Unificado automáticamente con: ${exp.mergedFromRefs.join(', ')}`}
                          >
                            <GitMerge className="w-3 h-3 text-emerald-600 shrink-0" />
                            Unificado (+{exp.mergedFromRefs.length})
                          </span>
                        )}
                        {dupInfo && (
                          <span
                            className={`text-[11px] sm:text-xs font-black px-2 sm:px-2.5 py-0.5 rounded-md border flex items-center gap-1 shadow-2xs ${dupInfo.kind === 'exact'
                                ? 'bg-rose-50 text-rose-700 border-rose-200'
                                : 'bg-amber-50 text-amber-800 border-amber-200'
                              }`}
                          >
                            <AlertTriangle className={`w-3.5 h-3.5 shrink-0 ${dupInfo.kind === 'exact' ? 'text-rose-600' : 'text-amber-600'}`} />
                            {dupInfo.kind === 'exact' ? 'DUPLICADO' : 'OTRO TRIBUNAL'}
                          </span>
                        )}
                      </div>

                      <div className="flex items-center gap-2 flex-wrap max-w-full">
                        {/* Nota: Se eliminó el BadgeLapsoProcesal duplicado de la cabecera */}
                        <span className={`text-[11px] sm:text-xs font-bold px-2.5 sm:px-3 py-0.5 sm:py-1 rounded-full border max-w-full break-words ${getStatusBadgeStyle(exp.estatusActual)}`}>
                          {exp.estatusActual}
                        </span>
                      </div>
                    </div>

                    {/* Alerta visible en la tarjeta si tiene duplicado o coincidencia */}
                    {dupInfo && (
                      <div
                        className={`border rounded-xl px-3.5 py-2.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs min-w-0 ${dupInfo.kind === 'exact'
                            ? 'bg-rose-50 border-rose-200 text-rose-800'
                            : 'bg-amber-50 border-amber-200 text-amber-900'
                          }`}
                      >
                        <div className="flex items-start sm:items-center gap-2 font-bold min-w-0">
                          <AlertTriangle className={`w-4 h-4 flex-shrink-0 mt-0.5 sm:mt-0 ${dupInfo.kind === 'exact' ? 'text-rose-600' : 'text-amber-600'}`} />
                          <span className="break-words">{dupInfo.reason}</span>
                        </div>
                        <span className="text-[11px] font-mono font-semibold break-all">
                          Coincide con #{dupInfo.matches.map(m => m.numeroExpediente).join(', ')}
                        </span>
                      </div>
                    )}

                    <div className="grid grid-cols-1 md:grid-cols-12 gap-3 sm:gap-4 items-stretch md:items-center min-w-0">
                      {/* Partes y Procedimiento */}
                      <div className="md:col-span-4 space-y-0.5 min-w-0">
                        <p className="text-[10px] text-slate-400 uppercase tracking-wider font-bold">Partes Procesales</p>
                        <h3 className="text-sm font-bold text-slate-900 group-hover:text-blue-600 transition-colors leading-snug break-words">
                          {exp.partes}
                        </h3>
                        <p className="text-xs text-blue-600 font-medium flex items-start gap-1 pt-0.5 min-w-0">
                          <FileText className="w-3.5 h-3.5 shrink-0 mt-0.5" />
                          <span className="break-words min-w-0">{exp.procedimiento}</span>
                        </p>
                      </div>

                      {/* Control y Estado del Lapso Procesal */}
                      <div className="md:col-span-2 flex flex-col justify-center min-w-0">
                        <BadgeLapsoProcesal
                          control={exp.controlProcesal}
                          onOpenConfig={() => setSelectedExpediente(exp)}
                        />
                      </div>

                      {/* Última Actuación Destacada */}
                      <div className="md:col-span-3 space-y-1.5 bg-slate-50 p-3 rounded-xl border border-slate-200/80 min-w-0">
                        <div className="flex items-center justify-between gap-2 text-[11px] flex-wrap">
                          <span className="text-slate-500 font-bold uppercase tracking-wider">Última Actuación</span>
                          <span className="text-blue-600 font-semibold">{ultimaAct?.fecha || exp.ultimaActualizacion}</span>
                        </div>
                        <p className="text-xs text-slate-700 font-medium line-clamp-2 break-words">
                          {ultimaAct ? ultimaAct.actuacion : 'Sin actuaciones registradas'}
                        </p>
                        <div className="text-[11px] text-slate-600 font-semibold pt-1 border-t border-slate-200/80 flex items-center justify-between gap-2 flex-wrap min-w-0">
                          <span className="text-slate-400 font-medium shrink-0">Registrado por:</span>
                          <span className="text-slate-800 font-bold truncate max-w-full">{autorName}</span>
                        </div>
                      </div>

                      {/* Botón Fusionar / Eliminar (Solo Jefatura) y Ver Ficha sin solaparse */}
                      <div className="md:col-span-3 flex flex-wrap items-center justify-end gap-2 pt-2 md:pt-0 border-t md:border-t-0 border-slate-100 min-w-0">
                        {isJefe && dupInfo && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setMergeGroupCandidate({
                                items: [exp, ...dupInfo.matches],
                                selectedPrincipalId: exp.id,
                              });
                            }}
                            className="bg-amber-600 hover:bg-amber-700 text-white font-bold px-3 py-2 rounded-xl text-xs inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer shadow-2xs whitespace-nowrap"
                            title="Unificar estos expedientes en uno solo conservando todas sus actuaciones (Solo Jefatura)"
                          >
                            <GitMerge className="w-3.5 h-3.5 shrink-0" />
                            <span>Fusionar</span>
                          </button>
                        )}
                        {isJefe && exp.mergedPendingSources && exp.mergedPendingSources.length > 0 && !dupInfo && (
                          <button
                            type="button"
                            disabled={isMerging}
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleMergeExpedientes([exp, ...(exp.mergedPendingSources || [])], exp.id);
                            }}
                            className="bg-emerald-600 hover:bg-emerald-700 text-white font-bold px-2.5 py-2 rounded-xl text-xs inline-flex items-center justify-center gap-1 transition-all cursor-pointer shadow-2xs whitespace-nowrap disabled:opacity-60"
                            title="Consolidar copias exactas en la base de datos de Supabase"
                          >
                            <GitMerge className="w-3.5 h-3.5 shrink-0" />
                            <span>Consolidar</span>
                          </button>
                        )}
                        {isJefe && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              setConfirmDeleteExp(exp);
                            }}
                            className="p-2 text-slate-400 hover:text-rose-600 bg-slate-50 md:bg-transparent hover:bg-rose-50 border border-slate-200 md:border-transparent hover:border-rose-200 rounded-xl transition-all cursor-pointer shrink-0"
                            title="Eliminar este expediente del sistema (Solo Jefatura)"
                          >
                            <Trash2 className="w-4 h-4 shrink-0" />
                          </button>
                        )}
                        <button
                          onClick={(e) => {
                            e.stopPropagation();
                            setSelectedExpediente(exp);
                          }}
                          className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-3.5 py-2 rounded-xl text-xs transition-all flex items-center justify-center gap-1.5 shadow-sm shadow-blue-500/20 cursor-pointer whitespace-nowrap"
                        >
                          <Eye className="w-4 h-4 shrink-0" />
                          <span>Ficha</span>
                          <ChevronRight className="w-3.5 h-3.5 shrink-0" />
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Barra de Navegación y Paginación */}
          {sortedExpedientes.length > 0 && (
            <div className="flex flex-col md:flex-row items-center justify-between gap-3 sm:gap-4 pt-3.5 pb-3 border-t border-slate-200/80 bg-white p-3.5 sm:p-4 rounded-2xl shadow-xs min-w-0">
              {/* Selector de cantidad por página y resumen */}
              <div className="flex items-center gap-2 sm:gap-3 text-xs text-slate-500 flex-wrap justify-center sm:justify-start">
                <div className="flex items-center gap-1.5">
                  <span>Mostrar:</span>
                  <select
                    value={itemsPerPage}
                    onChange={(e) => {
                      setItemsPerPage(Number(e.target.value));
                      setCurrentPage(1);
                    }}
                    className="bg-slate-50 border border-slate-200 text-slate-700 font-bold px-3 py-1.5 rounded-xl text-xs outline-none cursor-pointer hover:border-blue-400 transition-colors shadow-2xs"
                  >
                    <option value={5}>5 expedientes</option>
                    <option value={10}>10 expedientes</option>
                    <option value={20}>20 expedientes</option>
                    <option value={50}>50 expedientes</option>
                    <option value={9999}>Ver todos ({sortedExpedientes.length})</option>
                  </select>
                </div>
                <span className="hidden sm:inline text-slate-300">|</span>
                <span className="text-slate-600 font-medium text-center">
                  Expedientes <strong className="text-slate-900">{startIndex + 1}</strong> a <strong className="text-slate-900">{Math.min(endIndex, sortedExpedientes.length)}</strong> de <strong className="text-blue-600">{sortedExpedientes.length}</strong>
                </span>
              </div>

              {/* Controles de navegación */}
              {totalPages > 1 && (
                <div className="flex items-center gap-1.5 flex-wrap justify-center">
                  <button
                    onClick={() => setCurrentPage(1)}
                    disabled={safeCurrentPage === 1}
                    title="Primera página"
                    className="p-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer shadow-2xs"
                  >
                    <ChevronsLeft className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                    disabled={safeCurrentPage === 1}
                    title="Página anterior"
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1 shadow-2xs"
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
                            <span className="px-1.5 text-slate-400 text-xs font-bold">...</span>
                          )}
                          <button
                            onClick={() => setCurrentPage(page)}
                            className={`w-8 h-8 rounded-xl text-xs font-black transition-all cursor-pointer flex items-center justify-center ${safeCurrentPage === page
                                ? 'bg-blue-600 text-white shadow-xs'
                                : 'bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 shadow-2xs'
                              }`}
                          >
                            {page}
                          </button>
                        </React.Fragment>
                      );
                    })}

                  <button
                    onClick={() => setCurrentPage(prev => Math.min(totalPages, prev + 1))}
                    disabled={safeCurrentPage === totalPages}
                    title="Página siguiente"
                    className="px-3 py-2 rounded-xl bg-white border border-slate-200 text-xs font-bold text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer flex items-center gap-1 shadow-2xs"
                  >
                    <span className="hidden sm:inline">Siguiente</span>
                    <ChevronRight className="w-4 h-4" />
                  </button>
                  <button
                    onClick={() => setCurrentPage(totalPages)}
                    disabled={safeCurrentPage === totalPages}
                    title="Última página"
                    className="p-2 rounded-xl bg-white border border-slate-200 text-slate-600 hover:text-slate-900 hover:bg-slate-50 disabled:opacity-30 disabled:cursor-not-allowed transition-all cursor-pointer shadow-2xs"
                  >
                    <ChevronsRight className="w-4 h-4" />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* VISTA 2: PLANIFICACIÓN SEMANAL */}
      {activeTab === 'planificacion' && (
        <PlanificacionSemanal
          audiencias={audiencias}
          asuntosNuevos={asuntosNuevos}
          seguimientos={seguimientos}
          onAddAudiencia={(aud) => setAudiencias([aud, ...audiencias])}
          onAddAsuntoNuevo={(asn) => setAsuntosNuevos([asn, ...asuntosNuevos])}
          onAddSeguimiento={(seg) => setSeguimientos([seg, ...seguimientos])}
          onToggleSeguimientoEstatus={(id) => {
            setSeguimientos(
              seguimientos.map(s =>
                s.id === id ? { ...s, estatus: s.estatus === 'Completado' ? 'Pendiente' : 'Completado' } : s
              )
            );
          }}
        />
      )}

      {/* Modal Ficha Detallada de Expediente */}
      {selectedExpediente && (
        <DetalleExpedienteModal
          expediente={selectedExpediente}
          onClose={() => setSelectedExpediente(null)}
          onUpdateExpediente={handleUpdateExpediente}
          onDeleteExpediente={isJefe ? handleDeleteExpediente : undefined}
        />
      )}

      {/* Modal Crear Nuevo Expediente */}
      {showNuevoExpedienteModal && createPortal(
        <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white border-t sm:border border-blue-200 w-full max-w-lg max-h-[92dvh] sm:max-h-[90vh] flex flex-col rounded-t-3xl sm:rounded-3xl shadow-2xl shadow-blue-950/25 overflow-hidden text-slate-900 animate-in slide-in-from-bottom sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200 safe-area-pb">
            <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#172554] shrink-0">
              <div className="w-10 h-1 bg-white/30 rounded-full" />
            </div>
            <div className="shrink-0 bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-4 sm:p-5 flex justify-between items-center gap-3 border-b border-blue-800/60">
              <h3 className="text-base sm:text-lg font-extrabold text-white flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                  <Plus className="w-5 h-5 text-sky-200" />
                </div>
                <span className="truncate">Registrar Nuevo Expediente</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowNuevoExpedienteModal(false)}
                className="text-white bg-white/15 hover:bg-white/25 border border-white/25 p-1.5 rounded-xl transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateExpediente} className="p-4 sm:p-6 pb-0 space-y-4 overflow-y-auto overscroll-contain flex-1 min-h-0">
              <div>
                <label className="text-xs text-slate-600 font-bold uppercase block mb-1">
                  N° de Expediente *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej: 57.380 o Prov-V-2026-00100"
                  value={numExp}
                  onChange={(e) => setNumExp(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              <div>
                <label className="text-xs text-slate-600 font-bold uppercase block mb-1">
                  Tribunal / Juzgado *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej: Tribunal 2do de Primera Instancia"
                  value={juzgado}
                  onChange={(e) => setJuzgado(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              <div>
                <label className="text-xs text-slate-600 font-bold uppercase block mb-1">
                  Partes Procesales *
                </label>
                <input
                  type="text"
                  required
                  placeholder="Ej. José De Sousa contra Francisco Texeira"
                  value={partes}
                  onChange={(e) => setPartes(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              <div>
                <label className="text-xs text-slate-600 font-bold uppercase block mb-1">
                  Procedimiento / Materia
                </label>
                <input
                  type="text"
                  placeholder="Ej: Divorcio Mutuo Acuerdo, Cobro de Bolívares..."
                  value={procedimiento}
                  onChange={(e) => setProcedimiento(e.target.value)}
                  className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 placeholder:text-slate-400 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-xs text-slate-600 font-bold uppercase block mb-1">
                    Estatus Inicial
                  </label>
                  <input
                    type="text"
                    value={estatus}
                    onChange={(e) => setEstatus(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                </div>

                <div>
                  <label className="text-xs text-slate-600 font-bold uppercase block mb-1">
                    Sede
                  </label>
                  <input
                    type="text"
                    value={sede}
                    onChange={(e) => setSede(e.target.value)}
                    className="w-full px-3.5 py-2.5 bg-slate-50 border border-slate-200 rounded-xl text-slate-900 text-sm outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
                  />
                </div>
              </div>

              <div className="sticky bottom-0 -mx-4 sm:-mx-6 px-4 sm:px-6 py-3.5 bg-white/95 backdrop-blur-sm border-t border-slate-100 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setShowNuevoExpedienteModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-semibold rounded-xl transition-colors cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold rounded-xl shadow-sm transition-all cursor-pointer"
                >
                  Guardar Expediente
                </button>
              </div>
            </form>
          </div>
        </div>,
        document.body
      )}

      {/* Modal de Fusión de Expedientes (Jefatura) */}
      {mergeGroupCandidate && createPortal(
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white border-t sm:border border-amber-200 w-full max-w-lg max-h-[92dvh] overflow-y-auto overscroll-contain p-5 sm:p-6 rounded-t-3xl sm:rounded-3xl shadow-2xl space-y-4 text-slate-900 safe-area-pb">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-xl bg-amber-50 border border-amber-200 text-amber-700 flex items-center justify-center shrink-0">
                  <GitMerge className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="text-base sm:text-lg font-black text-slate-900">
                    Fusionar Expedientes en Uno
                  </h3>
                  <p className="text-xs text-slate-600">
                    Elige qué número quedará como principal. Todas las actuaciones se unirán sin borrar historial.
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setMergeGroupCandidate(null)}
                className="p-1.5 rounded-lg hover:bg-slate-100 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="space-y-2">
              {mergeGroupCandidate.items.map(item => {
                const selected = item.id === mergeGroupCandidate.selectedPrincipalId;
                return (
                  <label
                    key={item.id}
                    className={`flex items-start gap-3 p-3.5 rounded-xl border cursor-pointer transition-colors ${selected
                        ? 'bg-amber-50/70 border-amber-500 ring-1 ring-amber-500'
                        : 'bg-slate-50 border-slate-200 hover:bg-slate-100/70'
                      }`}
                  >
                    <input
                      type="radio"
                      name="mergePrincipal"
                      checked={selected}
                      onChange={() =>
                        setMergeGroupCandidate(prev =>
                          prev ? { ...prev, selectedPrincipalId: item.id } : null
                        )
                      }
                      className="mt-1 text-amber-600"
                    />
                    <div className="min-w-0 flex-1 space-y-1 text-xs">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-black text-blue-800">#{item.numeroExpediente}</span>
                        <span className="text-[11px] font-bold text-slate-500">
                          {item.actuaciones?.length || 0} actuación(es)
                        </span>
                      </div>
                      <div className="font-bold text-slate-900">{item.partes}</div>
                      <div className="text-[11px] text-slate-600">{item.juzgado} • {item.sede}</div>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2 border-t border-slate-100">
              <button
                type="button"
                disabled={isMerging}
                onClick={() => setMergeGroupCandidate(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isMerging}
                onClick={() =>
                  void handleMergeExpedientes(
                    mergeGroupCandidate.items,
                    mergeGroupCandidate.selectedPrincipalId
                  )
                }
                className="flex-1 py-2.5 bg-amber-600 hover:bg-amber-700 text-white text-xs font-black rounded-xl shadow-xs transition-all cursor-pointer flex items-center justify-center gap-1.5 disabled:opacity-60"
              >
                {isMerging ? <Loader2 className="w-4 h-4 animate-spin" /> : <GitMerge className="w-4 h-4" />}
                <span>{isMerging ? 'Fusionando...' : 'Fusionar Expedientes'}</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Modal de Confirmación de Eliminación Definitiva (Jefatura) */}
      {confirmDeleteExp && createPortal(
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white/98 border-t sm:border border-rose-200 w-full max-w-md max-h-[92dvh] overflow-y-auto overscroll-contain p-5 sm:p-7 rounded-t-3xl sm:rounded-3xl shadow-2xl shadow-blue-950/15 space-y-4 text-slate-900 safe-area-pb">
            <div className="w-12 h-12 rounded-2xl bg-rose-50 text-rose-600 flex items-center justify-center mx-auto border border-rose-200 shadow-2xs">
              <Trash2 className="w-6 h-6" />
            </div>

            <div className="text-center space-y-1">
              <h3 className="text-lg font-black text-slate-900">¿Eliminar Expediente del Sistema?</h3>
              <p className="text-xs text-slate-500">
                Esta acción borrará este expediente de forma permanente de Supabase y de todos los dispositivos del despacho.
              </p>
            </div>

            <div className="bg-slate-50 p-4 rounded-2xl border border-slate-200/80 space-y-2 text-xs min-w-0">
              <div className="flex justify-between items-center gap-2">
                <span className="text-slate-500 font-semibold shrink-0">N° Expediente:</span>
                <span className="text-blue-600 font-black break-all text-right">#{confirmDeleteExp.numeroExpediente}</span>
              </div>
              <div className="flex justify-between items-start gap-2 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">Partes Procesales:</span>
                <span className="text-slate-900 font-medium text-right break-words min-w-0">{confirmDeleteExp.partes}</span>
              </div>
              <div className="flex justify-between items-start gap-2 min-w-0">
                <span className="text-slate-500 font-semibold flex-shrink-0">Tribunal / Sede:</span>
                <span className="text-slate-700 text-right break-words min-w-0">{confirmDeleteExp.juzgado} ({confirmDeleteExp.sede})</span>
              </div>
              {(() => {
                const dup = duplicatesAnalysis.duplicatesMap.get(confirmDeleteExp.id) ||
                  (confirmDeleteExp.numeroExpediente ? duplicatesAnalysis.duplicatesMap.get(confirmDeleteExp.numeroExpediente) : undefined);
                if (dup) {
                  return (
                    <div className="pt-2 border-t border-slate-200 text-[11px] text-rose-700 font-medium">
                      <strong>Motivo de duplicidad:</strong> {dup.reason}. Se conservará el otro expediente correspondiente.
                    </div>
                  );
                }
                return null;
              })()}
            </div>

            <div className="flex flex-col-reverse sm:flex-row gap-2.5 pt-2">
              <button
                type="button"
                onClick={() => setConfirmDeleteExp(null)}
                className="flex-1 py-2.5 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl transition-all cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={async () => {
                  const toDelete = confirmDeleteExp;
                  setConfirmDeleteExp(null);
                  await handleDeleteExpediente(toDelete);
                  setActionFeedback(`Expediente #${toDelete.numeroExpediente} eliminado correctamente.`);
                  setTimeout(() => setActionFeedback(null), 3500);
                }}
                className="flex-1 py-2.5 bg-rose-600 hover:bg-rose-700 text-white text-xs font-black rounded-xl shadow-xs transition-all cursor-pointer flex items-center justify-center gap-1.5"
              >
                <Trash2 className="w-4 h-4" />
                <span>Sí, Eliminar</span>
              </button>
            </div>
          </div>
        </div>,
        document.body
      )}

      {/* Notificación Toast de Éxito */}
      {actionFeedback && (
        <div className="fixed bottom-20 sm:bottom-6 left-4 right-4 sm:left-auto sm:right-6 z-50 bg-emerald-600 text-white px-4 py-3 rounded-2xl shadow-2xl flex items-center gap-2 text-xs font-bold animate-in slide-in-from-bottom-5">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{actionFeedback}</span>
        </div>
      )}
    </div>
  );
}
