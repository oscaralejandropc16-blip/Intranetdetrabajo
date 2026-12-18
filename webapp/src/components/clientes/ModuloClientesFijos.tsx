import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Archive,
  BookOpen,
  Check,
  Copy,
  Edit3,
  Loader2,
  Mail,
  MessageCircle,
  Phone,
  Plus,
  RefreshCw,
  RotateCcw,
  Search,
  ShieldCheck,
  Trash2,
  UserCheck,
  Users,
  X,
} from 'lucide-react';
import {
  type ClienteFijo,
  buildTelClienteHref,
  buildWhatsAppPhoneDigits,
  buildWhatsAppClienteUrl,
  formatTelefonoClienteInput,
} from '../../types/clientesFijos';
import {
  checkIsJefatura,
  checkIsSistemas,
  supabaseArchiveClienteFijo,
  supabaseDeleteClienteFijoPermanent,
  supabaseGetClientesFijos,
  supabaseGetExpedientes,
  supabaseLoadHonorariosData,
  supabaseLoadRequisicionesData,
  supabaseRestoreClienteFijo,
  supabaseSaveClienteFijo,
} from '../../lib/supabaseAdapter';
import { buildKnownClientsDirectory, normalizeClientSearchText, type KnownClientRecord } from '../../lib/knownClients';
import CedulaRifInput from '../recibos/CedulaRifInput';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';

interface ModuloClientesFijosProps {
  currentUser?: string;
  isJefatura?: boolean;
  globalExpedientes?: any[];
}

interface FormState {
  id: string;
  cloudId?: string;
  nombre: string;
  contactoNombre: string;
  telefonoPrincipal: string;
  telefonoAlterno: string;
  email: string;
  cedulaRif: string;
  direccion: string;
  nota: string;
}

const EMPTY_FORM: FormState = {
  id: '',
  nombre: '',
  contactoNombre: '',
  telefonoPrincipal: '',
  telefonoAlterno: '',
  email: '',
  cedulaRif: '',
  direccion: '',
  nota: '',
};

function formatAuditDate(iso?: string): string {
  if (!iso) return 'Fecha no registrada';
  try {
    const d = new Date(iso);
    if (isNaN(d.getTime())) return iso;
    return d.toLocaleString('es-VE', {
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return iso;
  }
}

function PhoneActionRow({
  label,
  phone,
  clientName,
  copiedKey,
  onCopy,
}: {
  label?: string;
  phone: string;
  clientName: string;
  copiedKey: string | null;
  onCopy: (text: string, key: string) => void;
}) {
  const rowKey = `${clientName}_${label || 'main'}_${phone}`;
  const waUrl = buildWhatsAppClienteUrl(phone);
  const telHref = buildTelClienteHref(phone);
  const isCopied = copiedKey === rowKey;

  return (
    <div className="flex items-center justify-between gap-2 bg-slate-50 border border-slate-200/80 rounded-xl px-3 py-2">
      <div className="min-w-0">
        {label && <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block">{label}</span>}
        <span className="font-mono font-extrabold text-slate-900 text-xs sm:text-sm select-all block truncate">
          {phone}
        </span>
      </div>

      <div className="flex items-center gap-1 shrink-0">
        {waUrl && (
          <a
            href={waUrl}
            target="_blank"
            rel="noopener noreferrer"
            title={`Escribir por WhatsApp a ${clientName}`}
            className="p-1.5 rounded-lg bg-emerald-50 hover:bg-emerald-600 text-emerald-700 hover:text-white border border-emerald-200 transition-colors"
          >
            <MessageCircle className="w-3.5 h-3.5" />
          </a>
        )}
        {telHref && (
          <a
            href={telHref}
            title={`Llamar a ${phone}`}
            className="p-1.5 rounded-lg bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 transition-colors"
          >
            <Phone className="w-3.5 h-3.5" />
          </a>
        )}
        <button
          type="button"
          onClick={() => onCopy(phone, rowKey)}
          title="Copiar teléfono"
          className="p-1.5 rounded-lg bg-white hover:bg-slate-100 text-slate-600 border border-slate-200 transition-colors cursor-pointer"
        >
          {isCopied ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
        </button>
      </div>
    </div>
  );
}

export default function ModuloClientesFijos({
  currentUser,
  isJefatura = false,
  globalExpedientes = [],
}: ModuloClientesFijosProps) {
  const loggedUser = currentUser || localStorage.getItem('rd_user_name') || 'Usuario';
  const isAdminBoss = Boolean(isJefatura) || checkIsJefatura(loggedUser) || checkIsSistemas(loggedUser);

  const [clientes, setClientes] = useState<ClienteFijo[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [activeTab, setActiveTab] = useState<'directorio' | 'papelera'>('directorio');
  const [searchQuery, setSearchQuery] = useState('');
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const [showFormModal, setShowFormModal] = useState(false);
  const [editingOriginal, setEditingOriginal] = useState<ClienteFijo | null>(null);
  const [form, setForm] = useState<FormState>(EMPTY_FORM);

  const [showImportModal, setShowImportModal] = useState(false);
  const [loadingImport, setLoadingImport] = useState(false);
  const [importCandidates, setImportCandidates] = useState<KnownClientRecord[]>([]);
  const [importSearch, setImportSearch] = useState('');
  const [selectedImportKeys, setSelectedImportKeys] = useState<Record<string, boolean>>({});
  const [importingBulk, setImportingBulk] = useState(false);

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

  const loadClientes = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const list = await supabaseGetClientesFijos(forceRefresh);
      setClientes(list);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadClientes(false);
  }, [loadClientes]);

  // Evitar scroll en el fondo mientras hay un modal abierto (móvil/escritorio)
  useEffect(() => {
    if (!showFormModal && !showImportModal) return;
    const prevOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = prevOverflow;
    };
  }, [showFormModal, showImportModal]);

  const activos = useMemo(() => clientes.filter(c => c.estado === 'activo'), [clientes]);
  const archivados = useMemo(
    () =>
      clientes
        .filter(c => c.estado === 'archivado')
        .sort((a, b) => (b.archivedAt || b.updatedAt || '').localeCompare(a.archivedAt || a.updatedAt || '')),
    [clientes]
  );

  useEffect(() => {
    if (!isAdminBoss && activeTab === 'papelera') {
      setActiveTab('directorio');
    }
  }, [isAdminBoss, activeTab]);

  const filteredActivos = useMemo(() => {
    const q = normalizeClientSearchText(searchQuery);
    if (!q) return activos;
    const tokens = q.split(/\s+/).filter(Boolean);
    return activos.filter(c => {
      const blob = normalizeClientSearchText(
        `${c.nombre} ${c.contactoNombre || ''} ${c.telefonoPrincipal} ${c.telefonoAlterno || ''} ${c.cedulaRif || ''} ${c.email || ''} ${c.nota || ''}`
      );
      return tokens.every(t => blob.includes(t));
    });
  }, [activos, searchQuery]);

  const filteredArchivados = useMemo(() => {
    const q = normalizeClientSearchText(searchQuery);
    if (!q) return archivados;
    const tokens = q.split(/\s+/).filter(Boolean);
    return archivados.filter(c => {
      const blob = normalizeClientSearchText(
        `${c.nombre} ${c.contactoNombre || ''} ${c.telefonoPrincipal} ${c.cedulaRif || ''} ${c.archivedBy || ''}`
      );
      return tokens.every(t => blob.includes(t));
    });
  }, [archivados, searchQuery]);

  const handleCopyPhone = (text: string, key: string) => {
    navigator.clipboard.writeText(text);
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(prev => (prev === key ? null : prev)), 1800);
  };

  const openNewModal = (prefill?: Partial<FormState>) => {
    setEditingOriginal(null);
    setForm({
      ...EMPTY_FORM,
      ...prefill,
      telefonoPrincipal: prefill?.telefonoPrincipal
        ? formatTelefonoClienteInput(prefill.telefonoPrincipal)
        : '',
      telefonoAlterno: prefill?.telefonoAlterno
        ? formatTelefonoClienteInput(prefill.telefonoAlterno)
        : '',
    });
    setShowFormModal(true);
  };

  const openEditModal = (cliente: ClienteFijo) => {
    setEditingOriginal(cliente);
    setForm({
      id: cliente.id,
      cloudId: cliente.cloudId,
      nombre: cliente.nombre || '',
      contactoNombre: cliente.contactoNombre || '',
      telefonoPrincipal: cliente.telefonoPrincipal || '',
      telefonoAlterno: cliente.telefonoAlterno || '',
      email: cliente.email || '',
      cedulaRif: cliente.cedulaRif || '',
      direccion: cliente.direccion || '',
      nota: cliente.nota || '',
    });
    setShowFormModal(true);
  };

  const findDuplicateCliente = (candidateName: string, candidateRif: string, candidatePhone: string, excludeId?: string) => {
    const normName = normalizeClientSearchText(candidateName);
    const normRif = candidateRif.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
    const normPhone = buildWhatsAppPhoneDigits(candidatePhone);

    return clientes.find(c => {
      if (excludeId && c.id === excludeId) return false;
      if (normName && normalizeClientSearchText(c.nombre) === normName) return true;
      if (normRif && (c.cedulaRif || '').replace(/[^a-zA-Z0-9]/g, '').toUpperCase() === normRif) return true;
      if (normPhone && buildWhatsAppPhoneDigits(c.telefonoPrincipal) === normPhone) return true;
      return false;
    });
  };

  const handleSaveForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = form.nombre.trim();
    const cleanPhone = form.telefonoPrincipal.trim();

    if (!cleanName || !cleanPhone) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Datos incompletos',
        message: 'Debes indicar al menos el Nombre / Razón Social y el Teléfono Principal.',
      });
      return;
    }

    if (buildWhatsAppPhoneDigits(cleanPhone).length < 7) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: 'Teléfono no válido',
        message: 'Ingresa un número telefónico completo (mínimo 7 dígitos, ej: 0414-123-4567).',
      });
      return;
    }

    const dup = findDuplicateCliente(cleanName, form.cedulaRif, cleanPhone, editingOriginal?.id);
    if (dup) {
      setAlert({
        isOpen: true,
        type: 'warning',
        title: dup.estado === 'archivado' ? 'Cliente encontrado en Papelera' : 'Cliente ya registrado',
        message:
          dup.estado === 'archivado'
            ? `"${dup.nombre}" ya estuvo en el directorio y fue archivado por ${dup.archivedBy || 'un usuario'}. Jefatura puede restaurarlo desde la pestaña Papelera.`
            : `"${dup.nombre}" ya existe en el directorio (${dup.telefonoPrincipal}). Edítalo en la lista para no crear duplicados.`,
      });
      return;
    }

    setSaving(true);
    try {
      const nowIso = new Date().toISOString();
      const record: ClienteFijo = editingOriginal
        ? {
            ...editingOriginal,
            nombre: cleanName,
            contactoNombre: form.contactoNombre.trim() || undefined,
            telefonoPrincipal: cleanPhone,
            telefonoAlterno: form.telefonoAlterno.trim() || undefined,
            email: form.email.trim() || undefined,
            cedulaRif: form.cedulaRif.trim() || undefined,
            direccion: form.direccion.trim() || undefined,
            nota: form.nota.trim() || undefined,
            updatedBy: loggedUser,
            updatedAt: nowIso,
          }
        : {
            id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
            nombre: cleanName,
            contactoNombre: form.contactoNombre.trim() || undefined,
            telefonoPrincipal: cleanPhone,
            telefonoAlterno: form.telefonoAlterno.trim() || undefined,
            email: form.email.trim() || undefined,
            cedulaRif: form.cedulaRif.trim() || undefined,
            direccion: form.direccion.trim() || undefined,
            nota: form.nota.trim() || undefined,
            estado: 'activo',
            createdBy: loggedUser,
            createdAt: nowIso,
            updatedBy: loggedUser,
            updatedAt: nowIso,
          };

      const saved = await supabaseSaveClienteFijo(record);
      setClientes(prev => {
        const rest = prev.filter(item => item.id !== saved.id);
        return [saved, ...rest].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }));
      });
      setShowFormModal(false);
    } catch (err: any) {
      setAlert({
        isOpen: true,
        type: 'error',
        title: 'No se pudo guardar en la nube',
        message: err?.message || 'Error de conexión guardando el contacto. Inténtalo nuevamente.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleRequestArchive = (cliente: ClienteFijo) => {
    setAlert({
      isOpen: true,
      type: 'warning',
      title: '¿Quitar cliente del directorio?',
      message: `"${cliente.nombre}" dejará de mostrarse como cliente fijo y pasará a la Papelera bajo tu nombre (${loggedUser}) por si Jefatura necesita restaurarlo o darle de baja definitiva.`,
      showCancel: true,
      confirmText: 'Sí, Quitar',
      onConfirm: async () => {
        try {
          const archived = await supabaseArchiveClienteFijo(cliente, loggedUser);
          setClientes(prev => prev.map(item => (item.id === archived.id ? archived : item)));
        } catch (err: any) {
          setAlert({
            isOpen: true,
            type: 'error',
            title: 'Error al archivar',
            message: err?.message || 'No se pudo mover el contacto a la Papelera.',
          });
        }
      },
    });
  };

  const handleRestore = async (cliente: ClienteFijo) => {
    if (!isAdminBoss) return;
    try {
      const restored = await supabaseRestoreClienteFijo(cliente, loggedUser);
      setClientes(prev =>
        prev
          .map(item => (item.id === restored.id ? restored : item))
          .sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' }))
      );
      setAlert({
        isOpen: true,
        type: 'success',
        title: 'Cliente Restaurado',
        message: `"${cliente.nombre}" volvió al directorio activo de Clientes Fijos.`,
      });
    } catch (err: any) {
      setAlert({
        isOpen: true,
        type: 'error',
        title: 'Error al restaurar',
        message: err?.message || 'No se pudo restaurar el contacto.',
      });
    }
  };

  const handlePermanentDelete = (cliente: ClienteFijo) => {
    if (!isAdminBoss) return;
    setAlert({
      isOpen: true,
      type: 'error',
      title: '¿Eliminar definitivamente?',
      message: `Se dará de baja permanente a "${cliente.nombre}" de la base de datos. Esta acción ya no se puede revertir.`,
      showCancel: true,
      confirmText: 'Eliminar Definitivo',
      onConfirm: async () => {
        try {
          await supabaseDeleteClienteFijoPermanent(cliente);
          setClientes(prev => prev.filter(item => item.id !== cliente.id));
        } catch (err: any) {
          setAlert({
            isOpen: true,
            type: 'error',
            title: 'Error al eliminar',
            message: err?.message || 'No se pudo eliminar definitivamente el registro.',
          });
        }
      },
    });
  };

  const handleOpenImportModal = async () => {
    setShowImportModal(true);
    setLoadingImport(true);
    setSelectedImportKeys({});
    setImportSearch('');
    try {
      const [recRes, reqRes, expRes] = await Promise.all([
        supabaseLoadHonorariosData().catch(() => ({ recibos: [] })),
        supabaseLoadRequisicionesData().catch(() => ({ requisiciones: [] })),
        globalExpedientes.length > 0
          ? Promise.resolve({ expedientes: globalExpedientes })
          : supabaseGetExpedientes().catch(() => ({ expedientes: [] })),
      ]);

      const known = buildKnownClientsDirectory(
        recRes?.recibos || [],
        reqRes?.requisiciones || [],
        expRes?.expedientes || []
      );

      const existingKeys = new Set(clientes.map(c => normalizeClientSearchText(c.nombre)));
      const available = known
        .filter(item => !existingKeys.has(item.key))
        .sort((a, b) => Number(Boolean(b.telefono)) - Number(Boolean(a.telefono)) || a.nombre.localeCompare(b.nombre, 'es'));

      setImportCandidates(available);
    } finally {
      setLoadingImport(false);
    }
  };

  const filteredImportCandidates = useMemo(() => {
    const q = normalizeClientSearchText(importSearch);
    if (!q) return importCandidates;
    return importCandidates.filter(c =>
      normalizeClientSearchText(`${c.nombre} ${c.cedulaRif || ''} ${c.telefono || ''}`).includes(q)
    );
  }, [importCandidates, importSearch]);

  const handleBulkImportWithPhones = async () => {
    const chosen = importCandidates.filter(c => selectedImportKeys[c.key] && c.telefono);
    if (chosen.length === 0) return;

    setImportingBulk(true);
    try {
      const savedItems: ClienteFijo[] = [];
      for (const item of chosen) {
        const nowIso = new Date().toISOString();
        const saved = await supabaseSaveClienteFijo({
          id: `cf_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
          nombre: item.nombre,
          telefonoPrincipal: formatTelefonoClienteInput(item.telefono || ''),
          email: item.email,
          cedulaRif: item.cedulaRif,
          direccion: item.direccion,
          estado: 'activo',
          createdBy: loggedUser,
          createdAt: nowIso,
          updatedBy: loggedUser,
          updatedAt: nowIso,
        });
        savedItems.push(saved);
      }
      setClientes(prev => [...savedItems, ...prev].sort((a, b) => a.nombre.localeCompare(b.nombre, 'es', { sensitivity: 'base' })));
      setShowImportModal(false);
      setAlert({
        isOpen: true,
        type: 'success',
        title: 'Importación completada',
        message: `Se agregaron ${savedItems.length} cliente(s) fijo(s) al directorio.`,
      });
    } catch (err: any) {
      setAlert({
        isOpen: true,
        type: 'error',
        title: 'Error importando contactos',
        message: err?.message || 'Ocurrió un error al importar algunos contactos.',
      });
    } finally {
      setImportingBulk(false);
    }
  };

  const selectedWithPhoneCount = importCandidates.filter(c => selectedImportKeys[c.key] && c.telefono).length;

  return (
    <div className="space-y-4 animate-in fade-in duration-200">
      {/* Header Principal */}
      <div className="bg-white border border-blue-200 rounded-3xl p-4 sm:p-5 shadow-xs space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="min-w-0">
            <h2 className="text-xl sm:text-2xl font-extrabold tracking-tight text-slate-900 flex items-center gap-3">
              <span className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-900/20">
                <Users className="w-5 h-5" />
              </span>
              <span>Clientes Fijos</span>
            </h2>
            <p className="text-xs text-slate-500 mt-1">
              Directorio oficial de teléfonos ({activos.length} activos{isAdminBoss && archivados.length > 0 ? ` • ${archivados.length} en papelera` : ''}). Sincronizado con Recibos y Requisiciones.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={handleOpenImportModal}
              className="px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl font-bold text-xs flex items-center gap-1.5 transition-all cursor-pointer"
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-600" />
              <span>Importar desde Kant</span>
            </button>

            <button
              type="button"
              onClick={() => openNewModal()}
              className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-xs flex items-center gap-1.5 shadow-sm shadow-blue-600/25 transition-all cursor-pointer active:scale-95"
            >
              <Plus className="w-4 h-4" />
              <span>Nuevo Cliente</span>
            </button>

            <button
              type="button"
              onClick={() => loadClientes(true)}
              disabled={loading}
              className="p-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl transition-all cursor-pointer disabled:opacity-50"
              title="Actualizar directorio"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
            </button>
          </div>
        </div>

        {/* Barra de Pestañas (Papelera solo visible para Jefatura) y Buscador */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 pt-1 border-t border-slate-100">
          {isAdminBoss ? (
            <div className="inline-flex bg-slate-100 p-1 rounded-2xl border border-slate-200/80 self-start">
              <button
                type="button"
                onClick={() => setActiveTab('directorio')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer ${
                  activeTab === 'directorio'
                    ? 'bg-white text-blue-700 shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Directorio ({activos.length})
              </button>
              <button
                type="button"
                onClick={() => setActiveTab('papelera')}
                className={`px-3.5 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${
                  activeTab === 'papelera'
                    ? 'bg-amber-600 text-white shadow-2xs font-black'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Papelera ({archivados.length})</span>
              </button>
            </div>
          ) : (
            <div className="flex items-center gap-1.5 text-xs font-bold text-slate-600">
              <UserCheck className="w-4 h-4 text-blue-600" />
              <span>Directorio Activo ({activos.length})</span>
            </div>
          )}

          <div className="relative w-full sm:w-80">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={
                activeTab === 'papelera'
                  ? 'Buscar en papelera o usuario...'
                  : 'Buscar nombre, contacto, teléfono o RIF...'
              }
              className="w-full bg-slate-50 border border-slate-200 hover:border-blue-400 focus:bg-white rounded-xl pl-9 pr-8 py-2 text-xs font-semibold text-slate-800 outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 transition-all"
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
      </div>

      {/* Contenido Principal */}
      {loading ? (
        <div className="bg-white rounded-3xl border border-slate-200 p-12 text-center text-slate-500">
          <Loader2 className="w-7 h-7 animate-spin text-blue-600 mx-auto mb-2" />
          <p className="text-xs font-bold">Cargando directorio de clientes fijos...</p>
        </div>
      ) : activeTab === 'directorio' ? (
        filteredActivos.length === 0 ? (
          <div className="bg-white rounded-3xl border border-dashed border-slate-300 p-10 text-center space-y-3">
            <Phone className="w-10 h-10 text-slate-300 mx-auto" />
            <div>
              <p className="text-sm font-black text-slate-800">
                {searchQuery ? 'No hay clientes con esa búsqueda' : 'Aún no hay clientes fijos registrados'}
              </p>
              <p className="text-xs text-slate-500 mt-1">
                {searchQuery
                  ? 'Prueba con otro nombre o limpia el buscador.'
                  : 'Agrega el primero con "Nuevo Cliente" o usa "Importar desde Kant" para jalar clientes ya cargados.'}
              </p>
            </div>
            {!searchQuery && (
              <div className="flex flex-wrap items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => openNewModal()}
                  className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <Plus className="w-4 h-4" /> Nuevo Cliente
                </button>
                <button
                  type="button"
                  onClick={handleOpenImportModal}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer"
                >
                  <BookOpen className="w-4 h-4 text-blue-600" /> Importar desde Kant
                </button>
              </div>
            )}
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3.5">
            {filteredActivos.map(c => (
              <div
                key={c.id}
                className="bg-white rounded-2xl border border-slate-200/90 hover:border-blue-300 p-4 shadow-2xs flex flex-col justify-between gap-3 transition-all"
              >
                <div className="space-y-2.5">
                  {/* Nombre y RIF */}
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <h4 className="font-extrabold text-slate-900 text-sm leading-snug break-words">
                        {c.nombre}
                      </h4>
                      {c.contactoNombre && (
                        <p className="text-[11px] font-semibold text-slate-600 mt-0.5 truncate">
                          Contacto: {c.contactoNombre}
                        </p>
                      )}
                    </div>
                    {c.cedulaRif && (
                      <span className="font-mono text-[10px] font-bold bg-slate-100 text-slate-700 border border-slate-200 px-2 py-0.5 rounded-lg shrink-0">
                        {c.cedulaRif}
                      </span>
                    )}
                  </div>

                  {/* Teléfonos */}
                  <div className="space-y-1.5">
                    <PhoneActionRow
                      label={c.telefonoAlterno ? 'Principal' : undefined}
                      phone={c.telefonoPrincipal}
                      clientName={c.nombre}
                      copiedKey={copiedKey}
                      onCopy={handleCopyPhone}
                    />
                    {c.telefonoAlterno && (
                      <PhoneActionRow
                        label="Alterno"
                        phone={c.telefonoAlterno}
                        clientName={c.nombre}
                        copiedKey={copiedKey}
                        onCopy={handleCopyPhone}
                      />
                    )}
                  </div>

                  {/* Correo o Nota */}
                  {(c.email || c.nota) && (
                    <div className="space-y-1 text-[11px] text-slate-600 pt-0.5">
                      {c.email && (
                        <a
                          href={`mailto:${c.email}`}
                          className="inline-flex items-center gap-1.5 text-blue-700 hover:underline font-medium truncate max-w-full"
                        >
                          <Mail className="w-3 h-3 shrink-0" />
                          <span className="truncate">{c.email}</span>
                        </a>
                      )}
                      {c.nota && (
                        <p className="text-slate-500 bg-slate-50 px-2.5 py-1.5 rounded-lg border border-slate-100 text-[11px] leading-snug">
                          {c.nota}
                        </p>
                      )}
                    </div>
                  )}
                </div>

                {/* Pie de Tarjeta */}
                <div className="flex items-center justify-between gap-2 pt-2.5 border-t border-slate-100">
                  <span className="text-[10px] text-slate-400 font-medium truncate">
                    {c.updatedBy ? `Editado: ${c.updatedBy}` : `Por: ${c.createdBy}`}
                  </span>

                  <div className="flex items-center gap-1.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => openEditModal(c)}
                      className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 border border-blue-200 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Edit3 className="w-3 h-3" /> Editar
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRequestArchive(c)}
                      title="Quitar del directorio (se guarda registro en Papelera de Jefatura)"
                      className="px-2.5 py-1.5 rounded-lg bg-slate-50 hover:bg-amber-50 text-slate-600 hover:text-amber-700 border border-slate-200 hover:border-amber-200 text-[11px] font-bold inline-flex items-center gap-1 transition-colors cursor-pointer"
                    >
                      <Archive className="w-3 h-3" /> Quitar
                    </button>
                  </div>
                </div>
              </div>
            ))}
          </div>
        )
      ) : (
        /* PESTAÑA PAPELERA (EXCLUSIVA JEFATURA) */
        <div className="bg-white rounded-3xl border border-amber-200/80 p-4 sm:p-5 space-y-4 shadow-2xs">
          <div className="flex items-start gap-2.5 bg-amber-50 border border-amber-200 rounded-2xl p-3 text-xs text-amber-900">
            <ShieldCheck className="w-4 h-4 text-amber-700 shrink-0 mt-0.5" />
            <span>
              <strong>Papelera de Auditoría (Solo Jefatura):</strong> Aquí aparecen los clientes que alguien quitó del directorio, mostrando quién lo hizo y cuándo. Puedes <strong>Restaurarlos</strong> o <strong>Eliminarlos definitivamente</strong>.
            </span>
          </div>

          {filteredArchivados.length === 0 ? (
            <div className="text-center py-10 text-slate-400 text-xs font-semibold">
              No hay clientes en papelera.
            </div>
          ) : (
            <div className="space-y-2.5">
              {filteredArchivados.map(c => (
                <div
                  key={c.id}
                  className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-extrabold text-slate-900 text-sm">{c.nombre}</h4>
                      {c.cedulaRif && (
                        <span className="font-mono text-[10px] font-bold bg-white border border-slate-200 px-1.5 py-0.5 rounded text-slate-600">
                          {c.cedulaRif}
                        </span>
                      )}
                    </div>
                    <div className="text-xs font-mono font-bold text-slate-700">
                      {c.telefonoPrincipal}
                      {c.telefonoAlterno ? ` • Alt: ${c.telefonoAlterno}` : ''}
                      {c.contactoNombre ? ` • ${c.contactoNombre}` : ''}
                    </div>
                    <div className="inline-flex flex-wrap items-center gap-1.5 text-[11px] bg-amber-100/80 text-amber-900 border border-amber-200 px-2.5 py-0.5 rounded-lg font-bold">
                      <span>Quitado por: {c.archivedBy || 'Usuario'}</span>
                      <span>•</span>
                      <span>{formatAuditDate(c.archivedAt)}</span>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => handleRestore(c)}
                      className="px-3 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer shadow-2xs"
                    >
                      <RotateCcw className="w-3.5 h-3.5" /> Restaurar
                    </button>
                    <button
                      type="button"
                      onClick={() => handlePermanentDelete(c)}
                      className="px-3 py-2 rounded-xl bg-rose-50 hover:bg-rose-600 text-rose-700 hover:text-white border border-rose-200 text-xs font-bold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <Trash2 className="w-3.5 h-3.5" /> Dar de Baja
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>
      )}

      {/* MODAL AGREGAR / EDITAR CLIENTE FIJO */}
      {showFormModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overscroll-contain">
          <div className="bg-white rounded-3xl w-full max-w-lg max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 shrink-0">
              <h3 className="text-base font-black text-slate-900">
                {editingOriginal ? 'Editar Cliente Fijo' : 'Nuevo Cliente Fijo'}
              </h3>
              <button
                type="button"
                onClick={() => setShowFormModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-200/70 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveForm} className="flex flex-col flex-1 min-h-0">
              <div className="p-5 space-y-3.5 overflow-y-auto overscroll-contain">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    Nombre o Razón Social <span className="text-red-600">*</span>
                  </label>
                  <input
                    type="text"
                    required
                    value={form.nombre}
                    onChange={(e) => setForm(prev => ({ ...prev, nombre: e.target.value }))}
                    placeholder="Ej: Soluciones Vin-Agro, C.A."
                    className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    Persona de Contacto (opcional)
                  </label>
                  <input
                    type="text"
                    value={form.contactoNombre}
                    onChange={(e) => setForm(prev => ({ ...prev, contactoNombre: e.target.value }))}
                    placeholder="Ej: Ing. Carlos / Departamento de Pagos"
                    className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      Teléfono Principal <span className="text-red-600">*</span>
                    </label>
                    <input
                      type="tel"
                      required
                      value={form.telefonoPrincipal}
                      onChange={(e) =>
                        setForm(prev => ({
                          ...prev,
                          telefonoPrincipal: formatTelefonoClienteInput(e.target.value, prev.telefonoPrincipal),
                        }))
                      }
                      placeholder="0414-123-4567"
                      className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">
                      Teléfono Alterno (opcional)
                    </label>
                    <input
                      type="tel"
                      value={form.telefonoAlterno}
                      onChange={(e) =>
                        setForm(prev => ({
                          ...prev,
                          telefonoAlterno: formatTelefonoClienteInput(e.target.value, prev.telefonoAlterno),
                        }))
                      }
                      placeholder="0241-824-0000"
                      className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-mono font-bold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <CedulaRifInput
                    label="Cédula / R.I.F. (opcional)"
                    required={false}
                    value={form.cedulaRif}
                    onChange={(nextVal) => setForm(prev => ({ ...prev, cedulaRif: nextVal }))}
                  />

                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1.5">
                      Correo Electrónico (opcional)
                    </label>
                    <input
                      type="email"
                      value={form.email}
                      onChange={(e) => setForm(prev => ({ ...prev, email: e.target.value }))}
                      placeholder="pagos@empresa.com"
                      className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                    />
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">
                    Nota breve (opcional)
                  </label>
                  <input
                    type="text"
                    value={form.nota}
                    onChange={(e) => setForm(prev => ({ ...prev, nota: e.target.value }))}
                    placeholder="Ej: Iguala mensual mercantil / Preguntar por administración"
                    className="w-full px-3 py-2.5 bg-white border border-slate-200 rounded-xl text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20"
                  />
                </div>
              </div>

              <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-end gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => setShowFormModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={saving}
                  className="px-5 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black inline-flex items-center gap-1.5 shadow-sm shadow-blue-600/20 cursor-pointer disabled:opacity-60"
                >
                  {saving && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  <span>{editingOriginal ? 'Guardar Cambios' : 'Guardar Cliente'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL IMPORTAR DESDE KANT (RECIBOS, REQUISICIONES Y EXPEDIENTES) */}
      {showImportModal && (
        <div className="fixed inset-0 z-50 bg-slate-900/55 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 overscroll-contain">
          <div className="bg-white rounded-3xl w-full max-w-2xl max-h-[90vh] flex flex-col shadow-2xl border border-slate-200 overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-100 flex items-center justify-between bg-slate-50/70 shrink-0">
              <div>
                <h3 className="text-base font-black text-slate-900">Importar Clientes Existentes</h3>
                <p className="text-[11px] text-slate-500">
                  Clientes detectados en Recibos, Requisiciones o Expedientes que aún no están en Clientes Fijos.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowImportModal(false)}
                className="p-1.5 rounded-xl hover:bg-slate-200/70 text-slate-500 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-4 border-b border-slate-100 shrink-0">
              <div className="relative">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={importSearch}
                  onChange={(e) => setImportSearch(e.target.value)}
                  placeholder="Filtrar lista por nombre, RIF o teléfono..."
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-9 pr-3 py-2 text-xs font-semibold text-slate-800 outline-none focus:border-blue-500"
                />
              </div>
            </div>

            <div className="p-4 overflow-y-auto overscroll-contain flex-1 min-h-0 space-y-2">
              {loadingImport ? (
                <div className="py-10 text-center text-slate-500 text-xs font-semibold">
                  <Loader2 className="w-6 h-6 animate-spin text-blue-600 mx-auto mb-2" />
                  Buscando clientes en Kant...
                </div>
              ) : filteredImportCandidates.length === 0 ? (
                <div className="py-10 text-center text-slate-500 text-xs font-semibold">
                  No hay más clientes pendientes por importar.
                </div>
              ) : (
                filteredImportCandidates.map(item => (
                  <div
                    key={item.key}
                    className="rounded-2xl border border-slate-200 p-3 flex items-center justify-between gap-3 hover:bg-slate-50 transition-colors"
                  >
                    <div className="flex items-start gap-2.5 min-w-0">
                      {item.telefono ? (
                        <input
                          type="checkbox"
                          checked={Boolean(selectedImportKeys[item.key])}
                          onChange={(e) =>
                            setSelectedImportKeys(prev => ({ ...prev, [item.key]: e.target.checked }))
                          }
                          className="mt-1 rounded border-slate-300 text-blue-600 cursor-pointer"
                        />
                      ) : (
                        <span className="w-4 h-4 mt-0.5 shrink-0" />
                      )}
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-extrabold text-slate-900 text-xs">{item.nombre}</span>
                          {item.cedulaRif && (
                            <span className="font-mono text-[10px] font-bold bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">
                              {item.cedulaRif}
                            </span>
                          )}
                        </div>
                        <div className="text-[11px] text-slate-500 mt-0.5">
                          {item.telefono ? (
                            <span className="font-mono font-bold text-emerald-700">{item.telefono}</span>
                          ) : (
                            <span className="italic text-amber-700">Sin teléfono guardado (agrégalo al importar)</span>
                          )}
                          {item.email ? ` • ${item.email}` : ''}
                        </div>
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={() => {
                        setShowImportModal(false);
                        openNewModal({
                          nombre: item.nombre,
                          cedulaRif: item.cedulaRif || '',
                          telefonoPrincipal: item.telefono || '',
                          email: item.email || '',
                          direccion: item.direccion || '',
                        });
                      }}
                      className="px-3 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 text-[11px] font-bold shrink-0 cursor-pointer transition-colors"
                    >
                      {item.telefono ? 'Editar y Agregar' : '+ Completar Tlf'}
                    </button>
                  </div>
                ))
              )}
            </div>

            <div className="px-5 py-3.5 border-t border-slate-100 bg-slate-50/70 flex items-center justify-between gap-2 shrink-0">
              <span className="text-[11px] text-slate-500 font-medium">
                {selectedWithPhoneCount} seleccionado(s) con teléfono listo
              </span>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={() => setShowImportModal(false)}
                  className="px-4 py-2 rounded-xl border border-slate-200 bg-white hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
                >
                  Cerrar
                </button>
                {selectedWithPhoneCount > 0 && (
                  <button
                    type="button"
                    disabled={importingBulk}
                    onClick={handleBulkImportWithPhones}
                    className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer disabled:opacity-60"
                  >
                    {importingBulk && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                    <span>Importar Seleccionados ({selectedWithPhoneCount})</span>
                  </button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}

      {/* MODAL DE ALERTA */}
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
