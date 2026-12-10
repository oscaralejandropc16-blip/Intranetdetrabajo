import React, { useState, useEffect, useMemo } from 'react';
import {
  ShieldCheck, KeyRound, Plus, Edit3, Trash2, Search,
  X, Eye, EyeOff, UserCheck, Cpu, RefreshCw,
  RotateCcw, History, UserX, Calendar, Lock, Copy, Check
} from 'lucide-react';
import {
  supabaseGetSystemUsers,
  supabaseSaveSystemUsers,
  supabaseToggleSystemUserActive,
  supabaseUpdateUserPassword,
  supabaseGetDeletedUsers,
  supabaseEliminarUsuarioConHistorial,
  supabaseRestaurarUsuario,
  supabasePurgarUsuarioDefinitivo,
  checkIsSistemas,
  type SystemUser,
  type DeletedSystemUser
} from '../../lib/supabaseAdapter';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';
import PaginationBar, { usePagination } from '../common/PaginationBar';

const PROTECTED_USERNAMES = new Set(['victor', 'luis', 'oscar', 'oscarpc']);

function isProtectedRootUser(user: Pick<SystemUser, 'username'>): boolean {
  return PROTECTED_USERNAMES.has(String(user.username || '').toLowerCase().trim());
}

/** Controles compartidos para alternar visibilidad y copiar la clave asignada de un usuario. */
function PasswordVisibilityActions({
  userLabel,
  isRevealed,
  isCopied,
  onToggle,
  onCopy,
  showCopy = true,
  compact = false,
}: {
  userLabel: string;
  isRevealed: boolean;
  isCopied: boolean;
  onToggle: () => void;
  onCopy: () => void;
  showCopy?: boolean;
  compact?: boolean;
}) {
  const iconSize = compact ? 'w-3.5 h-3.5' : 'w-4 h-4';
  const btnClass = compact
    ? 'p-1 rounded-md hover:bg-white text-slate-500 transition-colors cursor-pointer'
    : 'p-1.5 rounded-lg hover:bg-white text-slate-500 transition-colors cursor-pointer border border-transparent hover:border-slate-200';

  return (
    <>
      <button
        type="button"
        onClick={onToggle}
        className={`${btnClass} hover:text-blue-600`}
        title={isRevealed ? 'Ocultar clave asignada' : 'Ver clave asignada'}
        aria-label={isRevealed ? `Ocultar clave de ${userLabel}` : `Ver clave de ${userLabel}`}
      >
        {isRevealed ? <EyeOff className={iconSize} /> : <Eye className={iconSize} />}
      </button>
      {showCopy && (
        <button
          type="button"
          onClick={onCopy}
          className={`${btnClass} hover:text-emerald-600`}
          title="Copiar clave al portapapeles"
          aria-label={`Copiar clave de ${userLabel}`}
        >
          {isCopied ? <Check className={`${iconSize} text-emerald-600`} /> : <Copy className={iconSize} />}
        </button>
      )}
    </>
  );
}

export default function ModuloControlUsuarios() {
  const currentUserName = localStorage.getItem('rd_user_name') || '';
  const isSistemas = checkIsSistemas(currentUserName);

  const [activeTab, setActiveTab] = useState<'activos' | 'eliminados'>('activos');
  const [users, setUsers] = useState<SystemUser[]>([]);
  const [deletedUsers, setDeletedUsers] = useState<DeletedSystemUser[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [deletedSearchQuery, setDeletedSearchQuery] = useState<string>('');
  const [deptFilter, setDeptFilter] = useState<string>('todos');
  const [statusFilter, setStatusFilter] = useState<'todos' | 'activos' | 'inactivos'>('todos');

  // Modales
  const [createModalOpen, setCreateModalOpen] = useState<boolean>(false);
  const [editModalOpen, setEditModalOpen] = useState<boolean>(false);
  const [passwordModalUser, setPasswordModalUser] = useState<SystemUser | null>(null);

  // Formularios
  const [editingUser, setEditingUser] = useState<SystemUser | null>(null);
  const [userForm, setUserForm] = useState<{
    fullName: string;
    username: string;
    email: string;
    password: string;
    department: 'Legal' | 'Marketing' | 'Contabilidad' | 'Servicios Generales' | 'Sistemas' | 'Administración';
    role: 'jefatura' | 'empleado' | 'sistemas';
    active: boolean;
  }>({
    fullName: '',
    username: '',
    email: '',
    password: '',
    department: 'Legal',
    role: 'empleado',
    active: true
  });

  const [newPassword, setNewPassword] = useState<string>('');
  const [showPassword, setShowPassword] = useState<boolean>(false);
  const [revealedPasswords, setRevealedPasswords] = useState<Record<string, boolean>>({});
  const [copiedUserId, setCopiedUserId] = useState<string | null>(null);
  const [showCurrentInModal, setShowCurrentInModal] = useState<boolean>(false);

  // Alerta del sistema
  const [systemAlert, setSystemAlert] = useState<{
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
    showCancel?: boolean;
    onConfirm?: () => void;
    confirmText?: string;
    cancelText?: string;
    isDestructive?: boolean;
  }>({
    isOpen: false,
    type: 'info',
    title: '',
    message: ''
  });

  // Cargar usuarios activos y dados de baja usando caché al abrir y remoto al refrescar manualmente
  const loadUsers = async (forceRemote = false) => {
    setLoading(true);
    try {
      const [dataActivos, dataEliminados] = await Promise.all([
        supabaseGetSystemUsers(forceRemote),
        supabaseGetDeletedUsers()
      ]);
      setUsers(dataActivos);
      setDeletedUsers(dataEliminados);
    } catch (err) {
      console.error('Error cargando usuarios:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    if (isSistemas) {
      loadUsers(false);
    }
  }, [isSistemas]);

  // Formato amigable de fecha de baja
  const formatDeletedDate = (isoString?: string) => {
    if (!isoString) return 'Fecha no registrada';
    try {
      const d = new Date(isoString);
      return d.toLocaleString('es-VE', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
      });
    } catch (e) {
      return isoString;
    }
  };

  // Filtrado de usuarios eliminados
  const filteredDeletedUsers = useMemo(() => {
    if (!deletedSearchQuery.trim()) return deletedUsers;
    const q = deletedSearchQuery.toLowerCase().trim();
    return deletedUsers.filter(d =>
      d.fullName.toLowerCase().includes(q) ||
      d.username.toLowerCase().includes(q) ||
      d.email.toLowerCase().includes(q) ||
      d.department.toLowerCase().includes(q) ||
      (d.motivo && d.motivo.toLowerCase().includes(q)) ||
      (d.deletedBy && d.deletedBy.toLowerCase().includes(q))
    );
  }, [deletedUsers, deletedSearchQuery]);

  const deletedPagination = usePagination(filteredDeletedUsers, 5);

  // Filtrado
  const filteredUsers = useMemo(() => {
    return users.filter(u => {
      if (deptFilter !== 'todos' && u.department !== deptFilter) return false;
      const isUserActive = u.active !== false;
      if (statusFilter === 'activos' && !isUserActive) return false;
      if (statusFilter === 'inactivos' && isUserActive) return false;
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase().trim();
        const matchName = u.fullName.toLowerCase().includes(q);
        const matchUser = u.username.toLowerCase().includes(q);
        const matchEmail = u.email.toLowerCase().includes(q);
        const matchDept = u.department.toLowerCase().includes(q);
        return matchName || matchUser || matchEmail || matchDept;
      }
      return true;
    });
  }, [users, deptFilter, statusFilter, searchQuery]);

  // Contadores
  const totalUsers = users.length;
  const activeUsersCount = users.filter(u => u.active !== false).length;
  const inactiveUsersCount = users.filter(u => u.active === false).length;
  const legalUsers = users.filter(u => u.department === 'Legal').length;
  const techUsers = users.filter(u => u.department === 'Sistemas').length;

  // Abrir Modal Crear
  const handleOpenCreate = () => {
    setUserForm({
      fullName: '',
      username: '',
      email: '',
      password: '',
      department: 'Legal',
      role: 'empleado',
      active: true
    });
    setCreateModalOpen(true);
  };

  // Abrir Modal Editar
  const handleOpenEdit = (user: SystemUser) => {
    setEditingUser(user);
    setUserForm({
      fullName: user.fullName,
      username: user.username,
      email: user.email,
      password: '',
      department: user.department,
      role: user.role,
      active: user.active !== false
    });
    setEditModalOpen(true);
  };

  // Guardar Nuevo Usuario
  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!userForm.fullName.trim() || !userForm.username.trim()) {
      setSystemAlert({
        isOpen: true,
        type: 'warning',
        title: 'Campos requeridos',
        message: 'Por favor complete el nombre completo y el nombre de usuario.'
      });
      return;
    }

    const cleanUsername = userForm.username.toLowerCase().trim().replace(/\s+/g, '');
    const cleanEmail = userForm.email.trim() || `${cleanUsername}@romanydelgado.com`;

    // Verificar si ya existe
    const exists = users.some(u => u.username.toLowerCase() === cleanUsername || u.email.toLowerCase() === cleanEmail.toLowerCase());
    if (exists) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Usuario ya existe',
        message: `Ya existe un usuario con el identificador "${cleanUsername}" o el correo "${cleanEmail}".`
      });
      return;
    }

    const newUser: SystemUser = {
      id: `usr_${Date.now()}_${Math.random().toString(36).substring(7)}`,
      fullName: userForm.fullName.trim(),
      username: cleanUsername,
      email: cleanEmail,
      department: userForm.department,
      role: userForm.role,
      passwordHash: userForm.password.trim() || '123456',
      active: true,
      createdAt: new Date().toISOString()
    };

    const updated = [...users, newUser];
    setUsers(updated);
    setCreateModalOpen(false);

    await supabaseSaveSystemUsers(updated);

    setSystemAlert({
      isOpen: true,
      type: 'success',
      title: 'Usuario Creado Exitosamente',
      message: `El usuario "${newUser.fullName}" (@${newUser.username}) ha sido creado con acceso al departamento de ${newUser.department}. Clave asignada: ${newUser.passwordHash}`
    });
  };

  // Guardar Edición de Usuario
  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser) return;

    const cleanEmail = userForm.email.trim() || editingUser.email;
    const nextActive = isProtectedRootUser(editingUser) ? true : userForm.active;

    const updatedList = users.map(u => {
      if (u.id === editingUser.id) {
        return {
          ...u,
          fullName: userForm.fullName.trim(),
          email: cleanEmail,
          department: userForm.department,
          role: userForm.role,
          active: nextActive,
          updatedAt: new Date().toISOString()
        };
      }
      return u;
    });

    setUsers(updatedList);
    setEditModalOpen(false);
    setEditingUser(null);

    const saved = await supabaseSaveSystemUsers(updatedList);

    setSystemAlert({
      isOpen: true,
      type: saved ? 'success' : 'warning',
      title: saved ? 'Usuario Actualizado' : 'Guardado Localmente',
      message: saved
        ? `Los datos, correo y permisos de "${userForm.fullName}" han sido actualizados en la plataforma.`
        : `Los cambios de "${userForm.fullName}" se aplicaron localmente, pero hubo un problema al sincronizar con la nube.`
    });
  };

  // Helpers para ver y copiar clave asignada en Sistemas TI
  const getAssignedPassword = (user: SystemUser) =>
    user.passwordHash?.trim() || '123456';

  const toggleRevealPassword = (userId: string) => {
    setRevealedPasswords(prev => ({ ...prev, [userId]: !prev[userId] }));
  };

  const handleCopyPassword = async (user: SystemUser) => {
    try {
      await navigator.clipboard.writeText(getAssignedPassword(user));
      setCopiedUserId(user.id);
      setTimeout(() => {
        setCopiedUserId(prev => (prev === user.id ? null : prev));
      }, 1800);
    } catch {
      // Clipboard no disponible
    }
  };

  // Abrir Modal de Cambio de Clave
  const handleOpenPasswordModal = (user: SystemUser) => {
    setPasswordModalUser(user);
    setNewPassword('');
    setShowPassword(false);
    setShowCurrentInModal(false);
  };

  // Guardar Nueva Clave
  const handleSavePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!passwordModalUser || !newPassword.trim()) {
      setSystemAlert({
        isOpen: true,
        type: 'warning',
        title: 'Clave requerida',
        message: 'Por favor ingrese la nueva contraseña de acceso.'
      });
      return;
    }

    const cleanPass = newPassword.trim();
    const updated = users.map(u => {
      if (u.id === passwordModalUser.id) {
        return { ...u, passwordHash: cleanPass, updatedAt: new Date().toISOString() };
      }
      return u;
    });

    setUsers(updated);
    const targetUser = passwordModalUser;
    setPasswordModalUser(null);
    setNewPassword('');

    await supabaseUpdateUserPassword(targetUser.id, cleanPass);
    await supabaseSaveSystemUsers(updated);

    setSystemAlert({
      isOpen: true,
      type: 'success',
      title: 'Clave de Acceso Modificada',
      message: `La contraseña de "${targetUser.fullName}" (@${targetUser.username}) ha sido actualizada exitosamente a: "${cleanPass}". El usuario ya puede iniciar sesión con esta nueva clave.`
    });
  };

  // Inactivar o Reactivar Usuario Temporalmente (sin enviarlo al historial de eliminados)
  const handleToggleUserStatus = (user: SystemUser) => {
    if (isProtectedRootUser(user)) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Acción Protegida',
        message: 'Las cuentas administrativas principales (Víctor, Luis y Óscar) no pueden inactivarse para evitar bloqueos del sistema.'
      });
      return;
    }

    const currentlyActive = user.active !== false;
    const nextActive = !currentlyActive;

    setSystemAlert({
      isOpen: true,
      type: currentlyActive ? 'warning' : 'info',
      title: currentlyActive
        ? `¿Inactivar acceso a ${user.fullName}?`
        : `¿Reactivar acceso a ${user.fullName}?`,
      message: currentlyActive
        ? `La cuenta "@${user.username}" pasará a estado INACTIVO.\n\nConsecuencias:\n• El usuario ya NO podrá iniciar sesión en KANT.\n• Seguirá visible en este directorio para cuando quieras volver a activarlo.`
        : `La cuenta "@${user.username}" volverá a estado ACTIVO y podrá iniciar sesión normalmente en KANT.`,
      showCancel: true,
      confirmText: currentlyActive ? 'Sí, Inactivar Cuenta' : 'Sí, Reactivar Cuenta',
      cancelText: 'Cancelar',
      isDestructive: currentlyActive,
      onConfirm: async () => {
        const ok = await supabaseToggleSystemUserActive(user.id, nextActive);
        await loadUsers(true);
        setSystemAlert({
          isOpen: true,
          type: ok ? (nextActive ? 'success' : 'info') : 'error',
          title: ok
            ? (nextActive ? 'Usuario Reactivado' : 'Usuario Inactivado')
            : 'No se pudo guardar el cambio',
          message: ok
            ? nextActive
              ? `El usuario "@${user.username}" ha sido reactivado con acceso a KANT.`
              : `El usuario "@${user.username}" fue marcado como inactivo y su acceso quedó suspendido temporalmente.`
            : 'Ocurrió un error al actualizar el estado del usuario en la base de datos.'
        });
      }
    });
  };

  // Eliminar / Dar de Baja Usuario y Enviar al Historial
  const handleDeleteUser = (user: SystemUser) => {
    if (isProtectedRootUser(user)) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Acción Bloqueada',
        message: 'No es posible dar de baja a los administradores principales del sistema (Víctor, Luis y Óscar).'
      });
      return;
    }

    setSystemAlert({
      isOpen: true,
      type: 'warning',
      title: `¿Dar de baja a ${user.fullName}?`,
      message: `¿Está seguro de que desea revocar el acceso a "@${user.username}" de la plataforma KANT?

Consecuencias Inmediatas:
• El usuario ya NO podrá iniciar sesión en KANT (computadoras ni teléfonos móviles).
• La cuenta pasará automáticamente al "Historial de Usuarios Eliminados".
• Podrá restaurar su acceso en cualquier momento si lo requiere.`,
      showCancel: true,
      confirmText: 'Sí, Dar de Baja y Mover al Historial',
      cancelText: 'Cancelar',
      isDestructive: true,
      onConfirm: async () => {
        const ok = await supabaseEliminarUsuarioConHistorial(
          user,
          currentUserName || 'Óscar (Sistemas TI)',
          'Baja aplicada desde el panel de control de Sistemas & TI'
        );
        await loadUsers(true);
        setSystemAlert({
          isOpen: true,
          type: ok ? 'info' : 'error',
          title: ok ? 'Usuario Dado de Baja' : 'Error al Dar de Baja',
          message: ok
            ? `El usuario "@${user.username}" fue dado de baja y transferido al Historial de Usuarios Eliminados. Su inicio de sesión ha quedado denegado.`
            : 'No se pudo completar la baja en la base de datos. Inténtalo nuevamente.'
        });
      }
    });
  };

  // Restaurar Acceso a Usuario
  const handleRestaurarUsuario = (deletedUser: DeletedSystemUser) => {
    setSystemAlert({
      isOpen: true,
      type: 'info',
      title: `¿Restaurar acceso a ${deletedUser.fullName}?`,
      message: `¿Desea reactivar la cuenta de "@${deletedUser.username}" en la plataforma KANT?

Efectos:
• Se reactivará como usuario activo en el departamento de ${deletedUser.department}.
• El usuario podrá volver a ingresar normalmente a la intranet con su clave asignada.
• Se removerá del historial de cuentas dadas de baja.`,
      showCancel: true,
      confirmText: 'Sí, Restaurar Acceso',
      cancelText: 'Cancelar',
      onConfirm: async () => {
        const ok = await supabaseRestaurarUsuario(deletedUser);
        await loadUsers(true);
        setSystemAlert({
          isOpen: true,
          type: ok ? 'success' : 'error',
          title: ok ? 'Usuario Reactivado' : 'Error al Restaurar',
          message: ok
            ? `El usuario "${deletedUser.fullName}" (@${deletedUser.username}) ha sido reactivado exitosamente con acceso activo a KANT.`
            : 'No se pudo reactivar el usuario en la base de datos.'
        });
      }
    });
  };

  // Purgar Registro Definitivamente del Historial
  const handlePurgarUsuario = (deletedUser: DeletedSystemUser) => {
    setSystemAlert({
      isOpen: true,
      type: 'error',
      title: `¿Purgar definitivamente a ${deletedUser.fullName}?`,
      message: `ATENCIÓN: Se eliminará permanentemente a "@${deletedUser.username}" del historial de auditoría de bajas. Esta acción es irreversible.`,
      showCancel: true,
      confirmText: 'Sí, Purgar Definitivo',
      cancelText: 'Cancelar',
      isDestructive: true,
      onConfirm: async () => {
        const ok = await supabasePurgarUsuarioDefinitivo(deletedUser.id);
        await loadUsers(true);
        setSystemAlert({
          isOpen: true,
          type: ok ? 'info' : 'error',
          title: ok ? 'Registro Purgado' : 'Error al Purgar',
          message: ok
            ? `El registro de "@${deletedUser.username}" fue eliminado definitivamente del historial de auditoría.`
            : 'No se pudo purgar el registro de la base de datos.'
        });
      }
    });
  };

  // Color badge por departamento
  const getDeptBadge = (dept: string) => {
    switch (dept) {
      case 'Legal':
        return 'bg-blue-50 text-blue-700 border-blue-200';
      case 'Marketing':
        return 'bg-purple-50 text-purple-700 border-purple-200';
      case 'Sistemas':
        return 'bg-cyan-50 text-cyan-700 border-cyan-200';
      case 'Contabilidad':
        return 'bg-emerald-50 text-emerald-700 border-emerald-200';
      case 'Servicios Generales':
        return 'bg-teal-50 text-teal-700 border-teal-200';
      case 'Administración':
        return 'bg-rose-50 text-rose-700 border-rose-200';
      default:
        return 'bg-slate-50 text-slate-700 border-slate-200';
    }
  };

  if (!isSistemas) {
    return (
      <div className="bg-white/95 border border-blue-100 p-8 rounded-3xl text-center text-slate-900 max-w-xl mx-auto my-8 shadow-xl shadow-blue-950/10">
        <div className="w-14 h-14 rounded-2xl bg-indigo-50 border border-indigo-200 flex items-center justify-center text-indigo-600 mx-auto mb-4">
          <ShieldCheck className="w-7 h-7" />
        </div>
        <h3 className="text-xl font-extrabold text-slate-900 mb-2">Módulo Restringido</h3>
        <p className="text-slate-600 text-sm leading-relaxed font-medium">
          El control y gestión de cuentas, roles y claves de acceso está reservado exclusivamente para el superadministrador de Sistemas & TI (Óscar).
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-6 animate-in fade-in duration-300">

      {/* CABECERA PRINCIPAL ZAFIRO & BLANCO NÍTIDO */}
      <div className="bg-white rounded-3xl p-6 sm:p-8 text-slate-900 shadow-md shadow-blue-950/8 relative overflow-hidden border border-blue-200">
        <div className="pointer-events-none absolute -right-16 -top-16 w-64 h-64 bg-sky-100/70 rounded-full blur-3xl" />
        <div className="pointer-events-none absolute -left-16 -bottom-16 w-64 h-64 bg-blue-100/70 rounded-full blur-3xl" />

        <div className="relative z-10 flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
          <div className="flex items-center gap-4">
            <div className="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] border border-blue-700/30 flex items-center justify-center text-white shrink-0 shadow-md shadow-blue-900/20">
              <Cpu className="w-8 h-8" />
            </div>
            <div>
              <div className="inline-flex items-center gap-1.5 px-3 py-0.5 rounded-full bg-cyan-50 border border-cyan-200 text-cyan-800 text-[10px] font-black uppercase tracking-wider mb-1">
                <ShieldCheck className="w-3.5 h-3.5 text-cyan-600" /> Administración de Sistemas & TI
              </div>
              <h2 className="text-xl sm:text-2xl font-black text-slate-900">
                Control de Acceso, Usuarios & Roles
              </h2>
              <p className="text-xs sm:text-sm text-slate-600 mt-0.5 font-medium">
                Crea cuentas, asigna roles de departamento y gestiona las claves de acceso de la plataforma KANT.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2.5 w-full md:w-auto">
            <button
              onClick={() => loadUsers(true)}
              className="p-3 bg-white hover:bg-blue-50 text-slate-600 hover:text-blue-700 rounded-xl transition-all cursor-pointer border border-blue-200/80 shadow-2xs"
              title="Refrescar lista de usuarios"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
            <button
              onClick={handleOpenCreate}
              className="flex-1 md:flex-none px-5 py-3 bg-gradient-to-r from-blue-600 to-cyan-600 hover:from-blue-500 hover:to-cyan-500 text-white font-bold rounded-xl text-xs sm:text-sm shadow-lg shadow-blue-500/20 flex items-center justify-center gap-2 active:scale-95 transition-all cursor-pointer"
            >
              <Plus className="w-4 h-4 stroke-[2.75]" />
              <span>Crear Nuevo Usuario</span>
            </button>
          </div>
        </div>

        {/* METRICS ROW */}
        <div className="relative z-10 grid grid-cols-2 sm:grid-cols-5 gap-3 sm:gap-4 mt-6 pt-6 border-t border-blue-100/80">
          <button
            type="button"
            onClick={() => { setActiveTab('activos'); setStatusFilter('todos'); }}
            className={`rounded-2xl p-3.5 border text-left transition-all cursor-pointer ${activeTab === 'activos' && statusFilter === 'todos'
              ? 'bg-blue-50/90 border-blue-300 shadow-2xs'
              : 'bg-white/90 hover:bg-blue-50/50 border-blue-100'
              }`}
          >
            <span className="text-[10px] font-black uppercase tracking-wider text-slate-500 block">En Directorio</span>
            <div className="text-xl sm:text-2xl font-black text-slate-900 mt-0.5">{totalUsers}</div>
          </button>
          <button
            type="button"
            onClick={() => { setActiveTab('activos'); setStatusFilter('activos'); }}
            className={`rounded-2xl p-3.5 border text-left transition-all cursor-pointer ${activeTab === 'activos' && statusFilter === 'activos'
              ? 'bg-emerald-50 border-emerald-300 shadow-2xs'
              : 'bg-white/90 hover:bg-emerald-50/50 border-blue-100'
              }`}
          >
            <span className="text-[10px] font-black uppercase tracking-wider text-emerald-700 block">Cuentas Activas</span>
            <div className="text-xl sm:text-2xl font-black text-emerald-700 mt-0.5">{activeUsersCount}</div>
          </button>
          <div className="bg-white/90 rounded-2xl p-3.5 border border-blue-100 shadow-2xs">
            <span className="text-[10px] font-black uppercase tracking-wider text-blue-700 block">Área Legal / TI</span>
            <div className="text-xl sm:text-2xl font-black text-blue-700 mt-0.5">
              {legalUsers} <span className="text-xs font-bold text-cyan-600">/ {techUsers}</span>
            </div>
          </div>
          <button
            type="button"
            onClick={() => { setActiveTab('activos'); setStatusFilter(prev => (prev === 'inactivos' ? 'todos' : 'inactivos')); }}
            className={`rounded-2xl p-3.5 border text-left transition-all cursor-pointer ${activeTab === 'activos' && statusFilter === 'inactivos'
              ? 'bg-amber-50 border-amber-300 shadow-sm ring-1 ring-amber-200'
              : 'bg-white/90 hover:bg-amber-50/60 border-amber-100'
              }`}
          >
            <span className="text-[10px] font-black uppercase tracking-wider text-amber-700 flex items-center justify-between">
              <span>Inactivos</span>
              <UserX className="w-3.5 h-3.5 text-amber-600" />
            </span>
            <div className="text-xl sm:text-2xl font-black text-amber-700 mt-0.5">{inactiveUsersCount}</div>
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('eliminados')}
            className={`col-span-2 sm:col-span-1 rounded-2xl p-3.5 border text-left transition-all cursor-pointer ${activeTab === 'eliminados'
              ? 'bg-rose-50 border-rose-300 shadow-sm ring-1 ring-rose-200'
              : 'bg-white/90 hover:bg-rose-50/70 border-blue-100 hover:border-rose-200'
              }`}
          >
            <span className="text-[10px] font-black uppercase tracking-wider text-rose-700 flex items-center justify-between">
              <span>Bajas / Historial</span>
              <History className="w-3.5 h-3.5 text-rose-600" />
            </span>
            <div className="text-xl sm:text-2xl font-black text-rose-700 mt-0.5">{deletedUsers.length}</div>
          </button>
        </div>
      </div>

      {/* SELECTOR DE PESTAÑAS: USUARIOS vs HISTORIAL DE ELIMINADOS */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-2 p-1.5 bg-blue-100/85 rounded-2xl border border-blue-200 shadow-2xs w-full sm:w-auto">
          <button
            onClick={() => setActiveTab('activos')}
            className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all cursor-pointer ${activeTab === 'activos'
              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/20'
              : 'text-slate-600 hover:text-blue-700 hover:bg-white/70'
              }`}
          >
            <UserCheck className={`w-4 h-4 ${activeTab === 'activos' ? 'text-cyan-200' : 'text-slate-400'}`} />
            <span>Directorio de Usuarios</span>
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${activeTab === 'activos' ? 'bg-white/20 text-white' : 'bg-white text-blue-700 border border-blue-100'
              }`}>
              {users.length}
            </span>
          </button>

          <button
            onClick={() => setActiveTab('eliminados')}
            className={`flex-1 sm:flex-initial flex items-center justify-center gap-2 px-4 sm:px-5 py-2.5 rounded-xl text-xs sm:text-sm font-extrabold transition-all cursor-pointer ${activeTab === 'eliminados'
              ? 'bg-rose-600 text-white shadow-md shadow-rose-500/20'
              : 'text-slate-600 hover:text-rose-700 hover:bg-rose-50'
              }`}
          >
            <History className={`w-4 h-4 ${activeTab === 'eliminados' ? 'text-rose-100' : 'text-slate-400'}`} />
            <span>Historial de Bajas</span>
            <span className={`px-2 py-0.5 rounded-full text-[11px] font-black ${activeTab === 'eliminados'
              ? 'bg-white/20 text-white'
              : deletedUsers.length > 0
                ? 'bg-rose-100 text-rose-700'
                : 'bg-white text-slate-700'
              }`}>
              {deletedUsers.length}
            </span>
          </button>
        </div>

        {activeTab === 'activos' && (
          <div className="flex items-center gap-1.5 flex-wrap">
            {(['todos', 'activos', 'inactivos'] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold transition-all cursor-pointer border ${statusFilter === st
                  ? st === 'inactivos'
                    ? 'bg-amber-100 text-amber-800 border-amber-300'
                    : 'bg-slate-800 text-white border-slate-800'
                  : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                  }`}
              >
                {st === 'todos' ? `Todos (${users.length})` : st === 'activos' ? `Activos (${activeUsersCount})` : `Inactivos (${inactiveUsersCount})`}
              </button>
            ))}
          </div>
        )}
        {activeTab === 'eliminados' && (
          <div className="text-xs text-rose-500 font-bold hidden sm:block">
            {filteredDeletedUsers.length} cuentas en historial de bajas con acceso denegado
          </div>
        )}
      </div>

      {/* VISTA 1: DIRECTORIO DE USUARIOS */}
      {activeTab === 'activos' && (
        <div className="space-y-4 animate-in fade-in duration-200">
          {/* BARRA DE FILTROS Y BÚSQUEDA */}
          <div className="bg-white rounded-3xl p-4 sm:p-5 shadow-sm border border-slate-200 flex flex-col md:flex-row items-stretch md:items-center justify-between gap-3">

            {/* Pestañas de departamentos */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-1 md:pb-0 scrollbar-none">
              {['todos', 'Legal', 'Marketing', 'Sistemas', 'Contabilidad', 'Servicios Generales', 'Administración'].map((dept) => (
                <button
                  key={dept}
                  onClick={() => setDeptFilter(dept)}
                  className={`px-3 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer ${deptFilter === dept
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-sm'
                    : 'bg-blue-50/70 text-slate-600 hover:bg-blue-100/70 border border-blue-100'
                    }`}
                >
                  {dept === 'todos' ? 'Todos' : dept}
                </button>
              ))}
            </div>

            {/* Input de Búsqueda */}
            <div className="relative md:w-64 shrink-0">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Buscar por nombre, @usuario..."
                className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-bold text-slate-800 outline-none focus:bg-white focus:border-cyan-500 transition-all"
              />
            </div>
          </div>

          {/* DIRECTORIO RESPONSIVO */}
          <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
            {loading ? (
              <div className="p-12 text-center text-slate-400 font-bold text-sm">
                Cargando directorio de usuarios de la plataforma...
              </div>
            ) : filteredUsers.length === 0 ? (
              <div className="py-12 px-4 text-center text-slate-500 font-medium text-xs sm:text-sm">
                No se encontraron usuarios coincidentes con el filtro actual.
              </div>
            ) : (
              <>
                {/* VISTA MÓVIL / TABLET (< md): TARJETAS SIN CORTE HORIZONTAL */}
                <div className="md:hidden divide-y divide-slate-100">
                  {filteredUsers.map((u) => {
                    const isProtected = isProtectedRootUser(u);
                    const isActive = u.active !== false;
                    const isRevealed = Boolean(revealedPasswords[u.id]);
                    const assignedPass = getAssignedPassword(u);
                    const initials = u.fullName
                      .split(' ')
                      .map(p => p[0])
                      .slice(0, 2)
                      .join('')
                      .toUpperCase();

                    return (
                      <div key={u.id} className={`p-4 space-y-3 ${!isActive ? 'bg-amber-50/35' : ''}`}>
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-center gap-3 min-w-0">
                            <div className={`w-10 h-10 rounded-xl border font-black flex items-center justify-center text-xs shrink-0 ${isActive ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-amber-100 border-amber-200 text-amber-800'}`}>
                              {initials}
                            </div>
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className={`font-extrabold text-sm ${isActive ? 'text-slate-900' : 'text-slate-600 line-through'}`}>
                                  {u.fullName}
                                </span>
                                {!isActive && (
                                  <span className="px-2 py-0.5 rounded-md bg-amber-100 text-amber-800 border border-amber-200 text-[10px] font-black uppercase">
                                    Inactivo
                                  </span>
                                )}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">{u.email}</div>
                              <div className="text-[11px] font-mono font-bold text-slate-700 mt-0.5">@{u.username}</div>
                            </div>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider border ${getDeptBadge(u.department)}`}>
                              {u.department}
                            </span>
                            <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider ${u.role === 'jefatura'
                              ? 'bg-rose-100 text-rose-800'
                              : u.role === 'sistemas'
                                ? 'bg-cyan-100 text-cyan-800'
                                : 'bg-slate-100 text-slate-700'
                              }`}>
                              {u.role === 'jefatura' ? 'Jefatura' : u.role === 'sistemas' ? 'Admin TI' : 'Colaborador'}
                            </span>
                          </div>

                          <div className="inline-flex items-center gap-1 px-2 py-1 bg-slate-100 border border-slate-200/80 rounded-lg text-[11px] font-mono font-bold text-slate-700">
                            <span className={isRevealed ? 'text-slate-900 select-all px-1' : 'text-slate-500 tracking-wider px-1'}>
                              {isRevealed ? assignedPass : '••••••••'}
                            </span>
                            <PasswordVisibilityActions
                              userLabel={u.fullName}
                              isRevealed={isRevealed}
                              isCopied={copiedUserId === u.id}
                              onToggle={() => toggleRevealPassword(u.id)}
                              onCopy={() => handleCopyPassword(u)}
                              showCopy={isRevealed}
                              compact
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 pt-1">
                          <button
                            type="button"
                            onClick={() => handleOpenPasswordModal(u)}
                            className="px-2.5 py-2 bg-sky-50 hover:bg-sky-100 text-sky-700 rounded-xl text-xs font-bold border border-sky-200 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <KeyRound className="w-3.5 h-3.5" /> Clave
                          </button>
                          <button
                            type="button"
                            onClick={() => handleOpenEdit(u)}
                            className="px-2.5 py-2 bg-slate-50 hover:bg-slate-100 text-slate-700 rounded-xl text-xs font-bold border border-slate-200 flex items-center justify-center gap-1.5 cursor-pointer"
                          >
                            <Edit3 className="w-3.5 h-3.5" /> Editar
                          </button>
                          {isProtected ? (
                            <div className="col-span-2 px-2.5 py-2 bg-slate-50 text-slate-500 rounded-xl text-[11px] font-bold border border-slate-200 flex items-center justify-center gap-1.5">
                              <Lock className="w-3.5 h-3.5" /> Cuenta Principal Protegida
                            </div>
                          ) : (
                            <>
                              <button
                                type="button"
                                onClick={() => handleToggleUserStatus(u)}
                                className={`px-2.5 py-2 rounded-xl text-xs font-bold border flex items-center justify-center gap-1.5 cursor-pointer ${isActive
                                  ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                                  : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                                  }`}
                              >
                                {isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                                <span>{isActive ? 'Inactivar' : 'Activar'}</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteUser(u)}
                                className="px-2.5 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 rounded-xl text-xs font-bold border border-rose-200 flex items-center justify-center gap-1.5 cursor-pointer"
                              >
                                <Trash2 className="w-3.5 h-3.5" /> Dar de Baja
                              </button>
                            </>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* VISTA ESCRITORIO (>= md): TABLA COMPACTA CON ACCIONES FIJAS A LA DERECHA */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#dbeafe] text-[#1e3a8a] border-b border-blue-200 text-[10px] font-extrabold uppercase tracking-wider">
                        <th className="py-3.5 pl-4 pr-2">Usuario & Acceso</th>
                        <th className="py-3.5 px-2.5 text-center">Depto / Rol</th>
                        <th className="py-3.5 px-2.5 text-center">Estado</th>
                        <th className="py-3.5 px-2.5 text-center">Clave</th>
                        <th className="py-3.5 pl-2 pr-4 text-right sticky right-0 bg-[#dbeafe] z-10 shadow-[-6px_0_10px_-6px_rgba(30,58,138,0.16)]">Acciones TI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {filteredUsers.map((u) => {
                        const isProtected = isProtectedRootUser(u);
                        const isActive = u.active !== false;
                        const initials = u.fullName
                          .split(' ')
                          .map(p => p[0])
                          .slice(0, 2)
                          .join('')
                          .toUpperCase();

                        return (
                          <tr key={u.id} className={`group transition-colors ${isActive ? 'hover:bg-slate-50/90 bg-white' : 'bg-amber-50/35 hover:bg-amber-50/60'}`}>

                            {/* Usuario, Correo y @login */}
                            <td className="py-3 pl-4 pr-2 min-w-[210px] max-w-[260px]">
                              <div className="flex items-center gap-2.5">
                                <div className={`w-8 h-8 rounded-xl border font-black flex items-center justify-center text-[11px] shrink-0 ${isActive ? 'bg-slate-100 border-slate-200 text-slate-700' : 'bg-amber-100 border-amber-200 text-amber-800'}`}>
                                  {initials}
                                </div>
                                <div className="min-w-0">
                                  <div className="flex items-center gap-1.5 flex-wrap">
                                    <span className={`font-extrabold truncate ${isActive ? 'text-slate-900' : 'text-slate-600 line-through'}`}>
                                      {u.fullName}
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-400 truncate" title={u.email}>{u.email}</div>
                                  <div className="text-[10px] font-mono font-bold text-slate-600">@{u.username}</div>
                                </div>
                              </div>
                            </td>

                            {/* Departamento + Rol */}
                            <td className="py-3 px-2.5 text-center whitespace-nowrap">
                              <div className="flex flex-col items-center gap-1">
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-black uppercase tracking-wider border ${getDeptBadge(u.department)}`}>
                                  {u.department}
                                </span>
                                <span className={`inline-flex items-center px-2 py-0.5 rounded-md text-[10px] font-bold uppercase tracking-wider ${u.role === 'jefatura'
                                  ? 'bg-rose-100 text-rose-800'
                                  : u.role === 'sistemas'
                                    ? 'bg-cyan-100 text-cyan-800'
                                    : 'bg-slate-100 text-slate-600'
                                  }`}>
                                  {u.role === 'jefatura' ? 'Jefatura' : u.role === 'sistemas' ? 'Admin TI' : 'Colaborador'}
                                </span>
                              </div>
                            </td>

                            {/* Estado */}
                            <td className="py-3 px-2.5 text-center whitespace-nowrap">
                              {isActive ? (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-black uppercase tracking-wider">
                                  Activo
                                </span>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 border border-amber-300 text-[10px] font-black uppercase tracking-wider">
                                  Inactivo
                                </span>
                              )}
                            </td>

                            {/* Clave */}
                            <td className="py-3 px-2.5 text-center font-mono whitespace-nowrap">
                              {(() => {
                                const isRevealed = Boolean(revealedPasswords[u.id]);
                                const assignedPass = getAssignedPassword(u);
                                return (
                                  <div className="inline-flex items-center gap-1 px-2 py-1 bg-slate-100 border border-slate-200/80 rounded-lg text-[11px] font-bold text-slate-700">
                                    <span className={isRevealed ? 'text-slate-900 select-all px-0.5' : 'text-slate-500 tracking-wider px-0.5'}>
                                      {isRevealed ? assignedPass : '••••••'}
                                    </span>
                                    <PasswordVisibilityActions
                                      userLabel={u.fullName}
                                      isRevealed={isRevealed}
                                      isCopied={copiedUserId === u.id}
                                      onToggle={() => toggleRevealPassword(u.id)}
                                      onCopy={() => handleCopyPassword(u)}
                                      showCopy={isRevealed}
                                      compact
                                    />
                                  </div>
                                );
                              })()}
                            </td>

                            {/* Acciones TI siempre visibles */}
                            <td className={`py-3 pl-2 pr-4 text-right sticky right-0 z-10 whitespace-nowrap shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.08)] transition-colors ${isActive ? 'bg-white group-hover:bg-slate-50' : 'bg-[#fefaf0] group-hover:bg-amber-50'}`}>
                              <div className="flex items-center justify-end gap-1.5">

                                {/* Cambiar Clave */}
                                <button
                                  type="button"
                                  onClick={() => handleOpenPasswordModal(u)}
                                  className="px-2 py-1.5 bg-sky-50 hover:bg-sky-100 text-sky-700 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer border border-sky-200"
                                  title="Cambiar la clave de acceso"
                                >
                                  <KeyRound className="w-3.5 h-3.5" />
                                  <span className="hidden lg:inline">Clave</span>
                                </button>

                                {/* Editar Datos / Correo / Rol */}
                                <button
                                  type="button"
                                  onClick={() => handleOpenEdit(u)}
                                  className="p-1.5 bg-slate-50 hover:bg-blue-50 text-slate-600 hover:text-blue-700 border border-slate-200 hover:border-blue-200 rounded-lg transition-colors cursor-pointer"
                                  title="Editar nombre, correo, departamento o rol"
                                >
                                  <Edit3 className="w-3.5 h-3.5" />
                                </button>

                                {isProtected ? (
                                  <span
                                    className="inline-flex items-center gap-1 px-2 py-1.5 bg-slate-100 text-slate-500 border border-slate-200 rounded-lg text-[10px] font-bold"
                                    title="Cuenta principal del sistema protegida contra inactivación o baja"
                                  >
                                    <Lock className="w-3 h-3" />
                                    <span className="hidden xl:inline">Protegido</span>
                                  </span>
                                ) : (
                                  <>
                                    {/* Inactivar / Activar */}
                                    <button
                                      type="button"
                                      onClick={() => handleToggleUserStatus(u)}
                                      className={`px-2 py-1.5 rounded-lg text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer border ${isActive
                                        ? 'bg-amber-50 hover:bg-amber-100 text-amber-800 border-amber-200'
                                        : 'bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border-emerald-200'
                                        }`}
                                      title={isActive
                                        ? 'Inactivar acceso temporalmente sin borrar del directorio'
                                        : 'Reactivar acceso del usuario'}
                                    >
                                      {isActive ? <UserX className="w-3.5 h-3.5" /> : <UserCheck className="w-3.5 h-3.5" />}
                                      <span>{isActive ? 'Inactivar' : 'Activar'}</span>
                                    </button>

                                    {/* Eliminar / Dar de Baja */}
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteUser(u)}
                                      className="px-2 py-1.5 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-lg text-[11px] font-bold transition-colors flex items-center gap-1 cursor-pointer"
                                      title="Dar de baja y mover al Historial de Eliminados"
                                    >
                                      <Trash2 className="w-3.5 h-3.5" />
                                      <span className="hidden xl:inline">Baja</span>
                                    </button>
                                  </>
                                )}
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 pb-4">
                  <PaginationBar
                    totalItems={deletedPagination.totalItems}
                    currentPage={deletedPagination.page}
                    pageSize={deletedPagination.pageSize}
                    onPageChange={deletedPagination.setPage}
                    onPageSizeChange={deletedPagination.setPageSize}
                    itemLabel="bajas"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* VISTA 2: HISTORIAL DE USUARIOS ELIMINADOS */}
      {activeTab === 'eliminados' && (
        <div className="space-y-4 animate-in fade-in duration-200">

          {/* BANNER DE AUDITORÍA Y SEGURIDAD */}
          <div className="bg-gradient-to-r from-rose-50 via-white to-blue-50/50 border border-rose-200 rounded-3xl p-6 text-slate-900 shadow-sm flex flex-col md:flex-row items-start md:items-center justify-between gap-5">
            <div className="flex items-center gap-4">
              <div className="w-12 h-12 rounded-2xl bg-rose-100 border border-rose-200 flex items-center justify-center text-rose-600 shrink-0">
                <UserX className="w-6 h-6" />
              </div>
              <div>
                <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full bg-rose-100 border border-rose-200 text-rose-700 text-[10px] font-black uppercase tracking-wider mb-1">
                  <Lock className="w-3 h-3" /> Bloqueo de Acceso Activo
                </div>
                <h3 className="text-base sm:text-lg font-extrabold text-slate-900">
                  Historial de Auditoría & Cuentas Dadas de Baja
                </h3>
                <p className="text-xs text-slate-600 mt-0.5 max-w-2xl leading-relaxed font-medium">
                  Las cuentas en este listado tienen el acceso <strong>estrictamente bloqueado</strong> en la plataforma KANT (computadoras y móviles). Puedes restaurar su acceso con un clic si el colaborador se reincorpora o purgar el registro definitivamente.
                </p>
              </div>
            </div>

            {/* Buscador de eliminados */}
            <div className="relative min-w-[260px] w-full md:w-auto">
              <Search className="w-4 h-4 absolute left-3.5 top-1/2 -translate-y-1/2 text-slate-400" />
              <input
                type="text"
                value={deletedSearchQuery}
                onChange={(e) => {
                  setDeletedSearchQuery(e.target.value);
                  deletedPagination.resetPage();
                }}
                placeholder="Buscar en eliminados..."
                className="w-full pl-10 pr-4 py-2.5 bg-white border border-rose-200 rounded-xl text-xs font-bold text-slate-900 placeholder-slate-400 outline-none focus:border-rose-500 transition-all"
              />
            </div>
          </div>

          {/* TABLA Y TARJETAS DE USUARIOS ELIMINADOS */}
          <div className="bg-white rounded-3xl shadow-sm border border-slate-200 overflow-hidden">
            {loading ? (
              <div className="p-12 text-center text-slate-400 font-bold text-sm">
                Cargando historial de cuentas eliminadas...
              </div>
            ) : filteredDeletedUsers.length === 0 ? (
              <div className="py-14 px-4 text-center">
                <div className="flex flex-col items-center justify-center max-w-md mx-auto text-center">
                  <div className="w-12 h-12 rounded-2xl bg-slate-100 flex items-center justify-center text-slate-400 mb-3">
                    <History className="w-6 h-6" />
                  </div>
                  <h4 className="font-extrabold text-slate-800 text-sm">No hay registros de baja</h4>
                  <p className="text-slate-400 text-xs mt-1">
                    {deletedSearchQuery
                      ? 'No se encontraron coincidencias para la búsqueda actual en el historial.'
                      : 'No hay usuarios dados de baja actualmente en la plataforma.'}
                  </p>
                </div>
              </div>
            ) : (
              <>
                {/* VISTA MÓVIL HISTORIAL */}
                <div className="md:hidden divide-y divide-slate-100">
                  {deletedPagination.paginatedItems.map((d) => (
                    <div key={d.id} className="p-4 space-y-2.5">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="font-extrabold text-slate-900 text-sm flex items-center gap-2">
                            <span>{d.fullName}</span>
                            <span className="px-2 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-black uppercase">Baja</span>
                          </div>
                          <div className="text-[11px] text-slate-400">{d.email}</div>
                          <div className="text-[11px] font-mono text-rose-700 font-bold mt-0.5 line-through">@{d.username}</div>
                        </div>
                        <span className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-black uppercase border ${getDeptBadge(d.department)}`}>
                          {d.department}
                        </span>
                      </div>
                      <div className="text-[11px] text-slate-500">
                        {formatDeletedDate(d.deletedAt)} • Por: <span className="font-bold text-cyan-700">{d.deletedBy || 'Óscar (Sistemas TI)'}</span>
                      </div>
                      <div className="flex items-center gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleRestaurarUsuario(d)}
                          className="flex-1 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 cursor-pointer"
                        >
                          <RotateCcw className="w-3.5 h-3.5" /> Restaurar Acceso
                        </button>
                        <button
                          type="button"
                          onClick={() => handlePurgarUsuario(d)}
                          className="px-3 py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Trash2 className="w-3.5 h-3.5" /> Purgar
                        </button>
                      </div>
                    </div>
                  ))}
                </div>

                {/* VISTA ESCRITORIO HISTORIAL */}
                <div className="hidden md:block overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="bg-[#dbeafe] text-[#1e3a8a] border-b border-blue-200 text-[10px] font-extrabold uppercase tracking-wider">
                        <th className="py-3.5 pl-4 pr-2">Usuario & Colaborador</th>
                        <th className="py-3.5 px-2.5">Depto</th>
                        <th className="py-3.5 px-2.5">Fecha de Baja</th>
                        <th className="py-3.5 px-2.5">Auditoría / Motivo</th>
                        <th className="py-3.5 pl-2 pr-4 text-right sticky right-0 bg-[#dbeafe] z-10 shadow-[-6px_0_10px_-6px_rgba(30,58,138,0.16)]">Acciones TI</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {deletedPagination.paginatedItems.map((d) => {
                        const initials = d.fullName
                          .split(' ')
                          .map(p => p[0])
                          .slice(0, 2)
                          .join('')
                          .toUpperCase() || 'EX';

                        return (
                          <tr key={d.id} className="group hover:bg-rose-50/40 transition-colors bg-white">
                            <td className="py-3.5 pl-4 pr-2">
                              <div className="flex items-center gap-2.5">
                                <div className="w-9 h-9 rounded-xl bg-rose-50 border border-rose-200 text-rose-700 font-black flex items-center justify-center text-xs shrink-0 relative">
                                  {initials}
                                  <span className="absolute -bottom-1 -right-1 w-3.5 h-3.5 bg-rose-600 rounded-full border-2 border-white flex items-center justify-center">
                                    <X className="w-2 h-2 text-white stroke-[3]" />
                                  </span>
                                </div>
                                <div>
                                  <div className="font-extrabold text-slate-900 flex items-center gap-1.5">
                                    <span>{d.fullName}</span>
                                    <span className="px-1.5 py-0.5 rounded-md bg-rose-100 text-rose-800 text-[10px] font-black uppercase">
                                      Baja
                                    </span>
                                  </div>
                                  <div className="text-[11px] text-slate-400">{d.email}</div>
                                  <div className="text-[10px] font-mono text-rose-700 font-bold line-through">@{d.username}</div>
                                </div>
                              </div>
                            </td>

                            <td className="py-3.5 px-2.5 whitespace-nowrap">
                              <span className={`inline-flex items-center px-2 py-0.5 rounded-lg text-[10px] font-black uppercase tracking-wider border ${getDeptBadge(d.department)}`}>
                                {d.department}
                              </span>
                            </td>

                            <td className="py-3.5 px-2.5 whitespace-nowrap">
                              <div className="flex items-center gap-1.5 text-slate-700 font-bold text-[11px]">
                                <Calendar className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                                <span>{formatDeletedDate(d.deletedAt)}</span>
                              </div>
                            </td>

                            <td className="py-3.5 px-2.5 max-w-[240px]">
                              <div className="text-[11px] font-black text-slate-700">
                                Por: <span className="text-cyan-700">{d.deletedBy || 'Óscar (Sistemas TI)'}</span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-0.5 leading-snug">
                                {d.motivo || 'Baja de usuario solicitada por Sistemas & TI'}
                              </div>
                            </td>

                            <td className="py-3.5 pl-2 pr-4 text-right sticky right-0 z-10 bg-white group-hover:bg-[#fff6f6] whitespace-nowrap shadow-[-6px_0_10px_-6px_rgba(15,23,42,0.08)]">
                              <div className="flex items-center justify-end gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => handleRestaurarUsuario(d)}
                                  className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 rounded-xl text-[11px] font-bold transition-all flex items-center gap-1 cursor-pointer"
                                  title="Restaurar acceso y reactivar usuario en KANT"
                                >
                                  <RotateCcw className="w-3.5 h-3.5" />
                                  <span>Restaurar</span>
                                </button>

                                <button
                                  type="button"
                                  onClick={() => handlePurgarUsuario(d)}
                                  className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 border border-rose-200 rounded-xl transition-colors cursor-pointer"
                                  title="Purgar registro definitivamente del historial"
                                >
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
                <div className="px-4 pb-4">
                  <PaginationBar
                    totalItems={deletedPagination.totalItems}
                    currentPage={deletedPagination.page}
                    pageSize={deletedPagination.pageSize}
                    onPageChange={deletedPagination.setPage}
                    onPageSizeChange={deletedPagination.setPageSize}
                    itemLabel="bajas"
                  />
                </div>
              </>
            )}
          </div>
        </div>
      )}

      {/* MODAL 1: CREAR NUEVO USUARIO */}
      {createModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl shadow-blue-950/25 border border-blue-200 w-full max-w-lg overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-5 flex items-center justify-between border-b border-blue-800/60">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-white shadow-sm">
                  <UserCheck className="w-5 h-5 text-sky-200" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Crear Nuevo Usuario</h3>
                  <p className="text-xs text-blue-100/85 font-medium">Registra una nueva cuenta con rol y clave personalizada</p>
                </div>
              </div>
              <button
                onClick={() => setCreateModalOpen(false)}
                className="p-2 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="p-6 space-y-4">
              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                  Nombre Completo *
                </label>
                <input
                  type="text"
                  required
                  value={userForm.fullName}
                  onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
                  placeholder="Ej: Anthony David Moya"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-cyan-500 focus:bg-white transition-all"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Nombre de Usuario (@login) *
                  </label>
                  <input
                    type="text"
                    required
                    value={userForm.username}
                    onChange={(e) => setUserForm({ ...userForm, username: e.target.value })}
                    placeholder="Ej: davidmoya"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-cyan-500 focus:bg-white transition-all font-mono"
                  />
                </div>
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Correo Electrónico
                  </label>
                  <input
                    type="email"
                    value={userForm.email}
                    onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                    placeholder="david@romanydelgado.com"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-900 outline-none focus:border-cyan-500 focus:bg-white transition-all"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Departamento de Trabajo *
                  </label>
                  <select
                    value={userForm.department}
                    onChange={(e) => setUserForm({ ...userForm, department: e.target.value as any })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-cyan-500 cursor-pointer"
                  >
                    <option value="Legal">Legal (Abogados / Asistentes)</option>
                    <option value="Marketing">Marketing Digital & Contenido</option>
                    <option value="Sistemas">Sistemas & Infraestructura TI</option>
                    <option value="Contabilidad">Contabilidad, Finanzas & SENIAT</option>
                    <option value="Servicios Generales">Servicios Generales & Sede</option>
                    <option value="Administración">Administración & Jefatura</option>
                  </select>
                </div>
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Rol en la Plataforma *
                  </label>
                  <select
                    value={userForm.role}
                    onChange={(e) => setUserForm({ ...userForm, role: e.target.value as any })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-cyan-500 cursor-pointer"
                  >
                    <option value="empleado">Colaborador / Empleado</option>
                    <option value="jefatura">Jefatura / Directivo</option>
                    <option value="sistemas">Administrador de Sistemas TI</option>
                  </select>
                </div>
              </div>

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                  Contraseña Inicial de Acceso *
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={userForm.password}
                    onChange={(e) => setUserForm({ ...userForm, password: e.target.value })}
                    placeholder="Define la contraseña inicial (ej: 123456)"
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl pl-3.5 pr-10 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-cyan-500 focus:bg-white transition-all font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setCreateModalOpen(false)}
                  className="px-4 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 font-bold text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-cyan-600 hover:bg-cyan-700 text-white rounded-xl font-black text-xs shadow-lg shadow-cyan-600/30 flex items-center gap-2 cursor-pointer transition-all"
                >
                  <Plus className="w-4 h-4" /> Guardar y Habilitar Acceso
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 2: EDITAR USUARIO (ROL / DEPARTAMENTO) */}
      {editModalOpen && editingUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl shadow-blue-950/25 border border-blue-200 w-full max-w-lg overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-5 flex items-center justify-between border-b border-blue-800/60">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-white shadow-sm">
                  <Edit3 className="w-5 h-5 text-sky-200" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Editar Usuario</h3>
                  <p className="text-xs text-blue-100/85 font-medium">@{editingUser.username}</p>
                </div>
              </div>
              <button
                onClick={() => setEditModalOpen(false)}
                className="p-2 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="p-6 space-y-4">
              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                  Nombre Completo *
                </label>
                <input
                  type="text"
                  required
                  value={userForm.fullName}
                  onChange={(e) => setUserForm({ ...userForm, fullName: e.target.value })}
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 focus:bg-white transition-all"
                />
              </div>

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                  Correo Electrónico *
                </label>
                <input
                  type="email"
                  required
                  value={userForm.email}
                  onChange={(e) => setUserForm({ ...userForm, email: e.target.value })}
                  placeholder="correo@romanydelgado.com"
                  className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-medium text-slate-900 outline-none focus:border-blue-500 focus:bg-white transition-all"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Departamento de Trabajo *
                  </label>
                  <select
                    value={userForm.department}
                    onChange={(e) => setUserForm({ ...userForm, department: e.target.value as any })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="Legal">Legal (Abogados / Asistentes)</option>
                    <option value="Marketing">Marketing Digital & Contenido</option>
                    <option value="Sistemas">Sistemas & Infraestructura TI</option>
                    <option value="Contabilidad">Contabilidad, Finanzas & SENIAT</option>
                    <option value="Servicios Generales">Servicios Generales & Sede</option>
                    <option value="Administración">Administración & Jefatura</option>
                  </select>
                </div>

                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Rol en la Plataforma *
                  </label>
                  <select
                    value={userForm.role}
                    onChange={(e) => setUserForm({ ...userForm, role: e.target.value as any })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs font-bold text-slate-900 outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="empleado">Colaborador / Empleado</option>
                    <option value="jefatura">Jefatura / Directivo</option>
                    <option value="sistemas">Administrador de Sistemas TI</option>
                  </select>
                </div>
              </div>

              {!isProtectedRootUser(editingUser) && (
                <div>
                  <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                    Estado de Acceso
                  </label>
                  <select
                    value={userForm.active ? 'activo' : 'inactivo'}
                    onChange={(e) => setUserForm({ ...userForm, active: e.target.value === 'activo' })}
                    className={`w-full border rounded-xl px-3.5 py-2.5 text-xs font-bold outline-none cursor-pointer ${userForm.active
                      ? 'bg-emerald-50/70 border-emerald-200 text-emerald-800'
                      : 'bg-amber-50 border-amber-300 text-amber-900'
                      }`}
                  >
                    <option value="activo">Activo (Puede iniciar sesión normalmente)</option>
                    <option value="inactivo">Inactivo (Acceso suspendido temporalmente)</option>
                  </select>
                </div>
              )}

              <div className="pt-4 border-t border-slate-100 flex flex-wrap items-center justify-between gap-2">
                {!isProtectedRootUser(editingUser) ? (
                  <button
                    type="button"
                    onClick={() => {
                      const target = editingUser;
                      setEditModalOpen(false);
                      setEditingUser(null);
                      handleDeleteUser(target);
                    }}
                    className="px-3.5 py-2.5 rounded-xl bg-rose-50 hover:bg-rose-100 text-rose-700 border border-rose-200 font-bold text-xs flex items-center gap-1.5 cursor-pointer transition-all"
                  >
                    <Trash2 className="w-3.5 h-3.5" /> Dar de Baja
                  </button>
                ) : (
                  <span className="text-[11px] font-bold text-slate-400 flex items-center gap-1">
                    <Lock className="w-3.5 h-3.5" /> Cuenta raíz protegida
                  </span>
                )}

                <div className="flex items-center gap-2 ml-auto">
                  <button
                    type="button"
                    onClick={() => setEditModalOpen(false)}
                    className="px-4 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 font-bold text-xs cursor-pointer"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-xs shadow-lg shadow-blue-600/30 flex items-center gap-2 cursor-pointer transition-all"
                  >
                    Actualizar Datos
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* MODAL 3: CAMBIAR CLAVE DE ACCESO */}
      {passwordModalUser && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white rounded-3xl shadow-2xl shadow-blue-950/25 border border-blue-200 w-full max-w-md overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-5 flex items-center justify-between border-b border-blue-800/60">
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-white shadow-sm">
                  <KeyRound className="w-5 h-5 text-sky-200" />
                </div>
                <div>
                  <h3 className="text-base font-extrabold text-white">Cambiar Contraseña</h3>
                  <p className="text-xs text-blue-100/85 font-medium">{passwordModalUser.fullName} (@{passwordModalUser.username})</p>
                </div>
              </div>
              <button
                onClick={() => setPasswordModalUser(null)}
                className="p-2 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSavePassword} className="p-6 space-y-4">
              <div className="bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-extrabold uppercase tracking-wider text-slate-500 block">
                    Clave Actual Asignada
                  </span>
                  <span className="text-xs font-mono font-bold text-slate-900 select-all">
                    {showCurrentInModal ? getAssignedPassword(passwordModalUser) : '••••••••'}
                  </span>
                </div>
                <div className="flex items-center gap-1 shrink-0">
                  <PasswordVisibilityActions
                    userLabel={passwordModalUser.fullName}
                    isRevealed={showCurrentInModal}
                    isCopied={copiedUserId === passwordModalUser.id}
                    onToggle={() => setShowCurrentInModal(prev => !prev)}
                    onCopy={() => handleCopyPassword(passwordModalUser)}
                  />
                </div>
              </div>

              <div>
                <label className="text-xs font-bold uppercase tracking-wider text-slate-700 block mb-1">
                  Nueva Contraseña para este Usuario *
                </label>
                <div className="relative">
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Escribe la nueva clave..."
                    className="w-full bg-slate-50 border border-blue-100 rounded-xl pl-3.5 pr-10 py-2.5 text-sm font-bold text-slate-900 outline-none focus:border-blue-500 focus:bg-white transition-all font-mono"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword(!showPassword)}
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600 cursor-pointer"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
                <span className="text-[11px] text-slate-400 mt-1.5 block">
                  El usuario podrá iniciar sesión inmediatamente utilizando esta clave en cualquier dispositivo.
                </span>
              </div>

              <div className="pt-4 border-t border-slate-100 flex justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setPasswordModalUser(null)}
                  className="px-4 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 font-bold text-xs cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2.5 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs rounded-xl shadow-md shadow-blue-500/20 flex items-center gap-2 cursor-pointer transition-all"
                >
                  <KeyRound className="w-4 h-4" /> Guardar Nueva Clave
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal de Alerta del Sistema */}
      <SystemAlertModal
        isOpen={systemAlert.isOpen}
        type={systemAlert.type}
        title={systemAlert.title}
        message={systemAlert.message}
        showCancel={systemAlert.showCancel}
        confirmText={systemAlert.confirmText}
        cancelText={systemAlert.cancelText}
        isDestructive={systemAlert.isDestructive}
        onClose={() => setSystemAlert(prev => ({ ...prev, isOpen: false }))}
        onConfirm={() => {
          const confirmCallback = systemAlert.onConfirm;
          setSystemAlert(prev => ({ ...prev, isOpen: false, onConfirm: undefined }));
          if (confirmCallback) {
            Promise.resolve(confirmCallback());
          }
        }}
      />
    </div>
  );
}
