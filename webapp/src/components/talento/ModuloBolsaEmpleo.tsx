import { useState, useEffect, useCallback, useMemo } from 'react';
import { 
  Briefcase, Search, Filter, RefreshCw, ExternalLink, 
  MessageCircle, Mail, FileText, Clock, 
  Trash2, AlertCircle, MessageSquare, Save, X,
  ChevronLeft, ChevronRight, CheckCircle2, Users,
  Phone, Send, Loader2, Copy, Check, Link2
} from 'lucide-react';
import { supabase } from '../../lib/supabase';
import { supabaseGetCandidatosBolsa, invalidateCandidatosCache } from '../../lib/supabaseAdapter';
import { enviarCorreoCandidatoBolsa } from '../../lib/emailClient';
import { format } from 'date-fns';
import { es } from 'date-fns/locale';

const WP_BRIDGE_SNIPPET = `// Pegar en WordPress (rd_enviar_cv) justo después de subir el CV con wp_handle_upload:
wp_remote_post('https://kant.romanydelgado.com/api/bolsa-postulacion', [
  'timeout' => 15,
  'headers' => ['Content-Type' => 'application/json'],
  'body'    => wp_json_encode([
    'nombre'    => $nombre,
    'email'     => $email,
    'telefono'  => $telefono,
    'cargo'     => $cargo,
    'cv_url'    => $cv_url,
    'skipEmail' => true, // false si KANT debe enviar el acuse desde asistente@romanydelgado.com
  ]),
]);`;

export interface CandidatoBolsa {
  id: number;
  nombre: string;
  email: string;
  telefono: string;
  cargo: string;
  cv_url: string;
  estado: 'nuevo' | 'contactado' | 'en_revision' | 'descartado';
  notas: string | null;
  created_at: string;
}

type BolsaTemplateId = 'acuse' | 'entrevista' | 'personalizado';

function buildCandidatoTemplate(tplId: BolsaTemplateId, c: CandidatoBolsa): { subject: string; body: string } {
  const nombre = c.nombre || 'Postulante';
  const cargo = c.cargo || 'Talento General';

  if (tplId === 'acuse') {
    return {
      subject: `Confirmación de Postulación Recibida — ${cargo} • Román & Delgado C.A.`,
      body: [
        `Estimado(a) ${nombre},`,
        '',
        `Le confirmamos que hemos recibido satisfactoriamente su currículum vitae y los datos de su postulación para el área de ${cargo} en Román & Delgado C.A.`,
        '',
        `Nuestro equipo de Talento Humano y Jefatura ya cuenta con su perfil profesional para revisarlo detalladamente. En caso de avanzar a la siguiente etapa de evaluación, nos pondremos en contacto con usted oportunamente por esta vía electrónica o al número telefónico registrado.`,
        '',
        'Agradecemos su interés en formar parte de nuestra firma.'
      ].join('\n')
    };
  }

  if (tplId === 'entrevista') {
    return {
      subject: `Invitación a Entrevista — ${cargo} • Román & Delgado C.A.`,
      body: [
        `Estimado(a) ${nombre},`,
        '',
        `Tras revisar tu postulación para el área de ${cargo}, nuestro equipo de Jefatura en Román & Delgado C.A. desea invitarte a sostener una entrevista de evaluación.`,
        '',
        'Por favor indícanos tu disponibilidad horaria en los próximos días para coordinar la fecha y hora de la reunión (presencial en Valencia o por videollamada).',
        '',
        'Quedamos atentos a tu respuesta.'
      ].join('\n')
    };
  }

  return {
    subject: `Seguimiento a tu Postulación — ${cargo} • Román & Delgado C.A.`,
    body: `Estimado(a) ${nombre},\n\nTe escribimos desde el equipo de Talento Humano de Román & Delgado C.A. en relación con tu postulación para el área de ${cargo}.\n\n`
  };
}

export default function ModuloBolsaEmpleo() {
  const [candidatos, setCandidatos] = useState<CandidatoBolsa[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchTerm, setSearchTerm] = useState('');
  const [filtroCargo, setFiltroCargo] = useState('Todos');
  const [filtroEstado, setFiltroEstado] = useState('Todos');
  const [editingNotesId, setEditingNotesId] = useState<number | null>(null);
  const [tempNotes, setTempNotes] = useState('');
  const [updatingId, setUpdatingId] = useState<number | null>(null);

  // Modal de correo formal desde asistente@romanydelgado.com
  const [emailModalCandidate, setEmailModalCandidate] = useState<CandidatoBolsa | null>(null);
  const [emailTemplateId, setEmailTemplateId] = useState<BolsaTemplateId>('acuse');
  const [emailSubject, setEmailSubject] = useState<string>('');
  const [emailBody, setEmailBody] = useState<string>('');
  const [isSendingEmail, setIsSendingEmail] = useState<boolean>(false);
  const [emailStatusBanner, setEmailStatusBanner] = useState<{ type: 'success' | 'error'; text: string } | null>(null);
  const [globalEmailNotice, setGlobalEmailNotice] = useState<string | null>(null);
  const [showIntegrationBox, setShowIntegrationBox] = useState<boolean>(false);
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  // Paginación
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [pageSize, setPageSize] = useState<number>(8);

  // 1. Cargar postulantes con caché compartida en memoria (sin recargas en visibilitychange)
  const fetchCandidatos = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);

    try {
      const data = await supabaseGetCandidatosBolsa(forceRefresh);
      if (data) {
        setCandidatos(data as CandidatoBolsa[]);
      }
    } catch (err) {
      console.error('Fallo de red al consultar candidatos:', err);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    fetchCandidatos(false);
  }, [fetchCandidatos]);

  // 2. Cambiar estado del candidato (Nuevo -> Contactado -> En Revisión -> Descartado)
  const handleCambiarEstado = async (id: number, nuevoEstado: CandidatoBolsa['estado']) => {
    setUpdatingId(id);
    try {
      const { error } = await supabase
        .from('candidatos_bolsa')
        .update({ estado: nuevoEstado })
        .eq('id', id);

      if (!error) {
        invalidateCandidatosCache();
        setCandidatos(prev => prev.map(c => c.id === id ? { ...c, estado: nuevoEstado } : c));
      } else {
        alert('No se pudo actualizar el estado: ' + error.message);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setUpdatingId(null);
    }
  };

  // 3. Guardar notas internas de Jefatura
  const handleSaveNotes = async (id: number) => {
    setUpdatingId(id);
    try {
      const { error } = await supabase
        .from('candidatos_bolsa')
        .update({ notas: tempNotes })
        .eq('id', id);

      if (!error) {
        invalidateCandidatosCache();
        setCandidatos(prev => prev.map(c => c.id === id ? { ...c, notas: tempNotes } : c));
        setEditingNotesId(null);
      }
    } catch (e) {
      console.error(e);
    } finally {
      setUpdatingId(null);
    }
  };

  // 4. Eliminar candidato (Exclusivo Jefatura)
  const handleDeleteCandidato = async (id: number, nombre: string) => {
    if (!window.confirm(`¿Estás seguro de que deseas eliminar la postulación de ${nombre}? Esta acción no se puede deshacer.`)) {
      return;
    }
    try {
      const { error } = await supabase
        .from('candidatos_bolsa')
        .delete()
        .eq('id', id);

      if (!error) {
        invalidateCandidatosCache();
        setCandidatos(prev => prev.filter(c => c.id !== id));
      }
    } catch (e) {
      console.error(e);
    }
  };

  // 5. Filtrado de candidatos
  const candidatosFiltrados = useMemo(() => {
    return candidatos.filter(c => {
      const matchesSearch = 
        c.nombre.toLowerCase().includes(searchTerm.toLowerCase()) ||
        c.email.toLowerCase().includes(searchTerm.toLowerCase()) ||
        c.telefono.includes(searchTerm);
      
      const matchesCargo = filtroCargo === 'Todos' || c.cargo === filtroCargo;
      const matchesEstado = filtroEstado === 'Todos' || c.estado === filtroEstado;

      return matchesSearch && matchesCargo && matchesEstado;
    });
  }, [candidatos, searchTerm, filtroCargo, filtroEstado]);

  // Paginación calculada
  const totalPages = Math.max(1, Math.ceil(candidatosFiltrados.length / pageSize));
  const paginatedCandidatos = useMemo(() => {
    const startIndex = (currentPage - 1) * pageSize;
    return candidatosFiltrados.slice(startIndex, startIndex + pageSize);
  }, [candidatosFiltrados, currentPage, pageSize]);

  // Reset page when filter changes
  useEffect(() => {
    setCurrentPage(1);
  }, [searchTerm, filtroCargo, filtroEstado, pageSize]);

  // Métricas rápidas
  const totalPostulados = candidatos.length;
  const totalNuevos = candidatos.filter(c => c.estado === 'nuevo').length;
  const totalContactados = candidatos.filter(c => c.estado === 'contactado').length;
  const totalEnRevision = candidatos.filter(c => c.estado === 'en_revision').length;

  const cargosDisponibles = Array.from(new Set(candidatos.map(c => c.cargo))).filter(Boolean);

  const handleOpenEmailModal = (c: CandidatoBolsa, defaultTpl: BolsaTemplateId = 'acuse') => {
    const preset = buildCandidatoTemplate(defaultTpl, c);
    setEmailModalCandidate(c);
    setEmailTemplateId(defaultTpl);
    setEmailSubject(preset.subject);
    setEmailBody(preset.body);
    setEmailStatusBanner(null);
    setGlobalEmailNotice(null);
  };

  const handleSelectEmailTemplate = (tplId: BolsaTemplateId) => {
    if (!emailModalCandidate) return;
    const preset = buildCandidatoTemplate(tplId, emailModalCandidate);
    setEmailTemplateId(tplId);
    setEmailSubject(preset.subject);
    setEmailBody(preset.body);
    setEmailStatusBanner(null);
  };

  const handleSendCandidateEmail = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!emailModalCandidate || !emailModalCandidate.email) return;
    setIsSendingEmail(true);
    setEmailStatusBanner(null);

    try {
      const res = await enviarCorreoCandidatoBolsa({
        destinoEmail: emailModalCandidate.email,
        nombre: emailModalCandidate.nombre,
        cargo: emailModalCandidate.cargo,
        subject: emailSubject,
        bodyText: emailBody
      });

      if (!res.ok) {
        setEmailStatusBanner({
          type: 'error',
          text: res.errorMessage || 'No se pudo enviar el correo al postulante.'
        });
        return;
      }

      const targetRecipient = res.to || emailModalCandidate.email;
      const fromAddr = res.from || 'asistente@romanydelgado.com';

      if (emailModalCandidate.estado === 'nuevo') {
        await handleCambiarEstado(emailModalCandidate.id, 'contactado');
      }

      // Cerrar el modal automáticamente al enviar para evitar envíos duplicados
      setEmailModalCandidate(null);
      setEmailSubject('');
      setEmailBody('');
      setEmailStatusBanner(null);
      setGlobalEmailNotice(
        `Correo enviado exitosamente a ${targetRecipient} desde ${fromAddr}.`
      );
    } finally {
      setIsSendingEmail(false);
    }
  };

  const handleCopyText = async (key: string, value: string) => {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedKey(key);
      setTimeout(() => setCopiedKey((prev) => (prev === key ? null : prev)), 1800);
    } catch {}
  };

  // Formato de enlace a WhatsApp
  const getWhatsAppLink = (c: CandidatoBolsa) => {
    let cleanPhone = c.telefono.replace(/[^0-9]/g, '');
    if (cleanPhone.startsWith('0')) {
      cleanPhone = '58' + cleanPhone.substring(1);
    } else if (!cleanPhone.startsWith('58') && cleanPhone.length === 10) {
      cleanPhone = '58' + cleanPhone;
    }
    const mensaje = encodeURIComponent(
      `Hola ${c.nombre}, te escribimos de Román & Delgado respecto a tu postulación para el área de ${c.cargo} recibida a través de nuestra web.`
    );
    return `https://wa.me/${cleanPhone}?text=${mensaje}`;
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      
      {/* 1. HEADER PRINCIPAL EJECUTIVO */}
      <div className="bg-white p-6 sm:p-7 rounded-3xl border border-blue-200 shadow-md shadow-blue-950/8 relative overflow-hidden">
        <div className="relative z-10 flex flex-col md:flex-row md:items-center justify-between gap-6">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full bg-blue-100/80 border border-blue-200 text-[#1e3a8a] text-xs font-bold uppercase tracking-wider mb-2.5">
              <Users className="w-3.5 h-3.5 text-blue-700" />
              Talento Humano & Reclutamiento
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 flex items-center gap-3">
              <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-900/20">
                <Briefcase className="w-6 h-6" />
              </span>
              Bolsa de Empleo & Postulaciones
            </h2>
            <p className="text-slate-500 text-xs sm:text-sm mt-1 max-w-2xl font-normal leading-relaxed">
              Panel exclusivo de Jefatura para revisar credenciales, contactar a postulantes vía WhatsApp o correo y gestionar su proceso de selección.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 self-start md:self-center shrink-0">
            <button
              type="button"
              onClick={() => setShowIntegrationBox((prev) => !prev)}
              className="px-3.5 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 rounded-xl font-bold text-xs flex items-center gap-2 transition-all cursor-pointer"
            >
              <Link2 className="w-4 h-4 text-blue-600" />
              <span>Formulario Web &amp; Auto-Acuse</span>
            </button>
            <button
              onClick={() => fetchCandidatos(true)}
              disabled={refreshing}
              className="px-4 py-2.5 bg-slate-100 hover:bg-slate-200 active:scale-95 text-slate-700 border border-slate-200 rounded-xl font-bold text-xs flex items-center gap-2 shadow-2xs transition-all cursor-pointer"
            >
              <RefreshCw className={`w-4 h-4 text-slate-500 ${refreshing ? 'animate-spin text-blue-600' : ''}`} />
              <span>Actualizar</span>
            </button>
          </div>
        </div>

        {showIntegrationBox && (
          <div className="relative z-10 mt-5 p-4 rounded-2xl bg-blue-50/80 border border-blue-200 space-y-3 text-xs">
            <div>
              <strong className="text-slate-900 font-black block">
                Acuse Automático desde asistente@romanydelgado.com al Recibir CV
              </strong>
              <p className="text-slate-600 mt-0.5 leading-relaxed">
                Todo postulante que envíe su currículum mediante el formulario público de KANT o el endpoint conectado desde{' '}
                <code className="px-1 py-0.5 bg-white border border-blue-200 rounded">romanydelgado.com</code> queda guardado aquí y recibe al instante un correo formal confirmando que nuestro equipo revisará sus datos.
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
              <div className="bg-white border border-blue-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-black uppercase text-slate-400 block">Enlace Público (Trabaja con Nosotros)</span>
                  <code className="text-[11px] font-mono text-blue-800 truncate block">https://kant.romanydelgado.com/postulacion</code>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyText('public_url', 'https://kant.romanydelgado.com/postulacion')}
                  className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'public_url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'public_url' ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>
              <div className="bg-white border border-blue-200 rounded-xl p-2.5 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <span className="text-[10px] font-black uppercase text-slate-400 block">Endpoint API / Webhook Web (POST JSON o FormData)</span>
                  <code className="text-[11px] font-mono text-blue-800 truncate block">https://kant.romanydelgado.com/api/bolsa-postulacion</code>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyText('api_url', 'https://kant.romanydelgado.com/api/bolsa-postulacion')}
                  className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'api_url' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'api_url' ? 'Copiado' : 'Copiar'}</span>
                </button>
              </div>
            </div>
            <div className="bg-white border border-blue-200 rounded-xl p-3 space-y-2">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[10px] font-black uppercase text-slate-500 block">
                    Puente WordPress (romanydelgado.com • acción PHP rd_enviar_cv)
                  </span>
                  <span className="text-[11px] text-slate-500">
                    Reemplaza la conexión al antiguo Supabase en WordPress con este envío a KANT (soporta archivos de hasta 10 MB alojados en WordPress).
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => handleCopyText('wp_php', WP_BRIDGE_SNIPPET)}
                  className="px-2.5 py-1.5 rounded-lg bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-[11px] flex items-center gap-1 shrink-0 cursor-pointer"
                >
                  {copiedKey === 'wp_php' ? <Check className="w-3.5 h-3.5 text-emerald-600" /> : <Copy className="w-3.5 h-3.5" />}
                  <span>{copiedKey === 'wp_php' ? 'Snippet Copiado' : 'Copiar PHP'}</span>
                </button>
              </div>
              <pre className="text-[11px] font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-lg p-2.5 overflow-x-auto leading-relaxed">
                {WP_BRIDGE_SNIPPET}
              </pre>
            </div>
          </div>
        )}

        {/* 2. MÉTRICAS KPI RESUMEN */}
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 mt-6 pt-6 border-t border-slate-100">
          {/* Total Postulados */}
          <div className="bg-slate-50/70 p-4 rounded-2xl border border-slate-200/80 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold text-slate-500 uppercase tracking-wider block">Total Postulados</span>
              <span className="text-2xl font-black text-slate-900 mt-0.5 block">{totalPostulados}</span>
              <span className="text-[10px] text-slate-400 font-medium">Registrados vía web</span>
            </div>
            <div className="p-3 bg-white rounded-2xl border border-slate-200 text-slate-700 shadow-2xs">
              <Users className="w-5 h-5 text-slate-700" />
            </div>
          </div>

          {/* Nuevos por Responder */}
          <div className="bg-blue-50/50 p-4 rounded-2xl border border-blue-200/80 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold text-blue-700 uppercase tracking-wider block">Nuevos por Responder</span>
              <span className="text-2xl font-black text-blue-700 mt-0.5 block">{totalNuevos}</span>
              <span className="text-[10px] text-blue-600 font-medium">Requieren contacto inicial</span>
            </div>
            <div className="p-3 bg-white rounded-2xl border border-blue-200 text-blue-600 shadow-2xs">
              <Clock className="w-5 h-5 text-blue-600" />
            </div>
          </div>

          {/* Contactados */}
          <div className="bg-emerald-50/50 p-4 rounded-2xl border border-emerald-200/80 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold text-emerald-800 uppercase tracking-wider block">Contactados</span>
              <span className="text-2xl font-black text-emerald-700 mt-0.5 block">{totalContactados}</span>
              <span className="text-[10px] text-emerald-600 font-medium">WhatsApp o Correo enviado</span>
            </div>
            <div className="p-3 bg-white rounded-2xl border border-emerald-200 text-emerald-600 shadow-2xs">
              <CheckCircle2 className="w-5 h-5 text-emerald-600" />
            </div>
          </div>

          {/* En Entrevista / Revisión */}
          <div className="bg-indigo-50/50 p-4 rounded-2xl border border-indigo-200/80 flex items-center justify-between">
            <div>
              <span className="text-[11px] font-bold text-indigo-800 uppercase tracking-wider block">En Entrevista</span>
              <span className="text-2xl font-black text-indigo-700 mt-0.5 block">{totalEnRevision}</span>
              <span className="text-[10px] text-indigo-600 font-medium">Evaluación en curso</span>
            </div>
            <div className="p-3 bg-white rounded-2xl border border-indigo-200 text-indigo-600 shadow-2xs">
              <Briefcase className="w-5 h-5 text-indigo-600" />
            </div>
          </div>
        </div>
      </div>

      {/* 3. BARRA DE BÚSQUEDA Y FILTROS */}
      {globalEmailNotice && (
        <div className="bg-emerald-50 border border-emerald-200 rounded-2xl p-3.5 text-xs text-emerald-950 flex items-center justify-between gap-3 shadow-2xs animate-in fade-in duration-150">
          <div className="flex items-center gap-2 font-bold">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{globalEmailNotice}</span>
          </div>
          <button
            type="button"
            onClick={() => setGlobalEmailNotice(null)}
            className="p-1 text-emerald-700 hover:bg-emerald-100 rounded-lg cursor-pointer shrink-0"
            title="Cerrar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      <div className="bg-white p-4 rounded-3xl border border-blue-200 shadow-md shadow-blue-950/8 flex flex-col md:flex-row gap-3 items-stretch md:items-center justify-between">
        <div className="relative flex-1">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
          <input
            type="text"
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            placeholder="Buscar por nombre, correo o teléfono..."
            className="w-full pl-10 pr-4 py-2 bg-slate-50 border border-slate-200 rounded-2xl text-xs font-bold text-slate-800 focus:bg-white focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 outline-none transition-all shadow-2xs"
          />
        </div>

        <div className="flex flex-wrap gap-2.5 items-center">
          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl shadow-2xs">
            <Filter className="w-3.5 h-3.5 text-slate-500" />
            <select
              value={filtroCargo}
              onChange={e => setFiltroCargo(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="Todos">Todas las áreas</option>
              {cargosDisponibles.map(cargo => (
                <option key={cargo} value={cargo}>{cargo}</option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5 bg-slate-50 border border-slate-200 px-3 py-1.5 rounded-xl shadow-2xs">
            <select
              value={filtroEstado}
              onChange={e => setFiltroEstado(e.target.value)}
              className="bg-transparent text-xs font-bold text-slate-700 outline-none cursor-pointer"
            >
              <option value="Todos">Todos los estados</option>
              <option value="nuevo">Nuevos</option>
              <option value="contactado">Contactados / Respondidos</option>
              <option value="en_revision">En Entrevista / Revisión</option>
              <option value="descartado">Descartados</option>
            </select>
          </div>

          {(searchTerm || filtroCargo !== 'Todos' || filtroEstado !== 'Todos') && (
            <button
              onClick={() => {
                setSearchTerm('');
                setFiltroCargo('Todos');
                setFiltroEstado('Todos');
              }}
              className="px-2.5 py-1.5 text-xs font-bold text-rose-600 hover:bg-rose-50 rounded-xl border border-rose-200 transition-colors cursor-pointer flex items-center gap-1"
            >
              <X className="w-3.5 h-3.5" /> Limpiar
            </button>
          )}
        </div>
      </div>

      {/* 4. LISTA DE CANDIDATOS */}
      {loading ? (
        <div className="bg-white p-16 rounded-3xl border border-slate-200/90 text-center shadow-2xs">
          <RefreshCw className="w-8 h-8 text-blue-600 animate-spin mx-auto mb-3" />
          <p className="text-slate-600 font-bold text-sm">Consultando base de postulaciones...</p>
        </div>
      ) : candidatosFiltrados.length === 0 ? (
        <div className="bg-white p-16 rounded-3xl border border-slate-200/90 text-center shadow-2xs">
          <AlertCircle className="w-10 h-10 text-slate-300 mx-auto mb-3" />
          <h3 className="text-slate-800 font-bold text-base mb-1">No se encontraron postulantes</h3>
          <p className="text-slate-500 text-xs max-w-md mx-auto">
            {searchTerm || filtroCargo !== 'Todos' || filtroEstado !== 'Todos'
              ? 'Intenta ajustar o limpiar los filtros de búsqueda.'
              : 'Aún no hay currículums registrados a través del formulario de la web.'}
          </p>
        </div>
      ) : (
        <div className="space-y-3.5">
          {paginatedCandidatos.map(c => {
            const fechaFormateada = c.created_at ? (() => {
              try {
                return format(new Date(c.created_at), "d 'de' MMMM, yyyy - hh:mm a", { locale: es });
              } catch {
                return c.created_at;
              }
            })() : 'Fecha no registrada';

            const isNuevo = c.estado === 'nuevo';

            return (
              <div 
                key={c.id} 
                className={`bg-white rounded-2xl border transition-all duration-200 shadow-2xs hover:shadow-xs p-5 flex flex-col lg:flex-row lg:items-center justify-between gap-5 ${
                  isNuevo 
                    ? 'border-blue-300/90 border-l-4 border-l-blue-600 bg-gradient-to-r from-blue-50/30 via-white to-white' 
                    : 'border-slate-200/90'
                }`}
              >
                {/* DATOS DEL CANDIDATO */}
                <div className="flex items-start gap-4 flex-1 min-w-0">
                  <div className={`w-12 h-12 rounded-2xl font-black text-sm flex items-center justify-center shrink-0 shadow-2xs ${
                    isNuevo 
                      ? 'bg-blue-600 text-white' 
                      : 'bg-slate-100 text-slate-700 border border-slate-200'
                  }`}>
                    {c.nombre.substring(0, 2).toUpperCase()}
                  </div>

                  <div className="space-y-1.5 flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <h4 className="font-extrabold text-slate-900 text-base leading-tight truncate">
                        {c.nombre}
                      </h4>

                      <span className="px-2.5 py-0.5 rounded-full text-xs font-bold bg-slate-100 text-slate-700 border border-slate-200/80">
                        {c.cargo}
                      </span>

                      {/* BADGE DE ESTADO (CERO EMOJIS, CERO AMARILLO) */}
                      {c.estado === 'nuevo' && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-black bg-blue-50 text-blue-700 border border-blue-200">
                          <span className="w-2 h-2 rounded-full bg-blue-600 animate-pulse" />
                          Nuevo
                        </span>
                      )}
                      {c.estado === 'contactado' && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-emerald-50 text-emerald-800 border border-emerald-200">
                          <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                          Respondido / Contactado
                        </span>
                      )}
                      {c.estado === 'en_revision' && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-bold bg-indigo-50 text-indigo-800 border border-indigo-200">
                          <Briefcase className="w-3.5 h-3.5 text-indigo-600" />
                          En Entrevista
                        </span>
                      )}
                      {c.estado === 'descartado' && (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-xs font-medium bg-slate-100 text-slate-500 border border-slate-200">
                          Descartado
                        </span>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-500">
                      <span className="flex items-center gap-1">
                        <Mail className="w-3.5 h-3.5 text-slate-400" />
                        <strong className="text-slate-700 font-semibold">{c.email}</strong>
                      </span>
                      <span className="flex items-center gap-1">
                        <Phone className="w-3.5 h-3.5 text-slate-400" />
                        <strong className="text-slate-700 font-semibold">{c.telefono}</strong>
                      </span>
                      <span className="flex items-center gap-1 text-slate-400">
                        <Clock className="w-3.5 h-3.5" />
                        {fechaFormateada}
                      </span>
                    </div>

                    {/* NOTAS INTERNAS DE JEFATURA */}
                    {editingNotesId === c.id ? (
                      <div className="mt-2 flex gap-2 max-w-lg animate-in fade-in duration-150">
                        <input
                          type="text"
                          value={tempNotes}
                          onChange={e => setTempNotes(e.target.value)}
                          placeholder="Añadir nota interna (ej. 'Llamar el viernes')..."
                          className="flex-1 px-3 py-1.5 text-xs bg-slate-50 border border-blue-300 rounded-xl outline-none focus:bg-white focus:ring-2 focus:ring-blue-500/20"
                          autoFocus
                        />
                        <button
                          onClick={() => handleSaveNotes(c.id)}
                          disabled={updatingId === c.id}
                          className="px-3.5 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl flex items-center gap-1 shadow-xs cursor-pointer active:scale-95"
                        >
                          <Save className="w-3.5 h-3.5" /> Guardar
                        </button>
                        <button
                          onClick={() => setEditingNotesId(null)}
                          className="px-2.5 py-1.5 text-slate-500 hover:text-slate-800 text-xs font-bold cursor-pointer"
                        >
                          Cancelar
                        </button>
                      </div>
                    ) : (
                      <div className="mt-1 flex items-center gap-2">
                        {c.notas ? (
                          <p className="text-xs text-slate-700 bg-slate-100 border border-slate-200 px-2.5 py-1 rounded-lg inline-flex items-center gap-1.5">
                            <MessageSquare className="w-3 h-3 text-blue-600 shrink-0" />
                            <span><strong>Nota Jefatura:</strong> {c.notas}</span>
                          </p>
                        ) : null}
                        <button
                          onClick={() => {
                            setEditingNotesId(c.id);
                            setTempNotes(c.notas || '');
                          }}
                          className="text-[11px] text-slate-400 hover:text-blue-600 underline font-medium cursor-pointer"
                        >
                          {c.notas ? 'Editar nota' : '+ Añadir nota interna'}
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* ACCIONES DIRECTAS: WHATSAPP, CORREO, CV Y CAMBIO DE ESTADO */}
                <div className="flex flex-wrap lg:flex-nowrap items-center gap-2 pt-3 lg:pt-0 border-t lg:border-t-0 border-slate-100 shrink-0">
                  
                  {/* BOTÓN WHATSAPP */}
                  <a
                    href={getWhatsAppLink(c)}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={() => {
                      if (c.estado === 'nuevo') handleCambiarEstado(c.id, 'contactado');
                    }}
                    className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white rounded-xl text-xs font-bold flex items-center gap-1.5 shadow-xs transition-all cursor-pointer"
                    title="Escribir directo por WhatsApp"
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WhatsApp</span>
                  </a>

                  {/* BOTÓN CORREO FORMAL DESDE ASISTENTE@ROMANYDELGADO.COM */}
                  <button
                    type="button"
                    onClick={() => handleOpenEmailModal(c, c.estado === 'nuevo' ? 'acuse' : 'entrevista')}
                    className="px-3.5 py-2 bg-sky-50 hover:bg-sky-100 text-sky-700 border border-sky-200 active:scale-95 rounded-xl text-xs font-bold flex items-center gap-1.5 transition-all cursor-pointer"
                    title="Enviar correo formal desde asistente@romanydelgado.com"
                  >
                    <Mail className="w-4 h-4 text-sky-600" />
                    <span>{c.estado === 'nuevo' ? 'Enviar Acuse / Correo' : 'Correo'}</span>
                  </button>

                  {/* BOTÓN VER / DESCARGAR CV (AZUL EJECUTIVO, SIN AMARILLO) */}
                  {c.cv_url ? (
                    <a
                      href={c.cv_url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="px-3.5 py-2 bg-blue-600 hover:bg-blue-700 active:scale-95 text-white font-bold rounded-xl text-xs flex items-center gap-1.5 shadow-md shadow-blue-600/20 transition-all cursor-pointer"
                      title="Abrir Currículum Vitae adjunto"
                    >
                      <FileText className="w-4 h-4" />
                      <span>Ver CV</span>
                      <ExternalLink className="w-3 h-3 ml-0.5 opacity-80" />
                    </a>
                  ) : (
                    <span className="px-3 py-2 bg-slate-100 text-slate-500 border border-slate-200 rounded-xl text-xs font-semibold flex items-center gap-1.5">
                      <FileText className="w-4 h-4 text-slate-400" />
                      <span>Sin CV adjunto</span>
                    </span>
                  )}

                  {/* CAMBIAR ESTADO RÁPIDO (CERO EMOJIS) */}
                  <select
                    value={c.estado}
                    onChange={e => handleCambiarEstado(c.id, e.target.value as CandidatoBolsa['estado'])}
                    disabled={updatingId === c.id}
                    className="bg-slate-50 hover:bg-slate-100 border border-slate-200 text-xs font-bold text-slate-700 rounded-xl px-3 py-2 outline-none cursor-pointer focus:border-blue-500 shadow-2xs"
                  >
                    <option value="nuevo">Pendiente / Nuevo</option>
                    <option value="contactado">Contactado</option>
                    <option value="en_revision">En Entrevista</option>
                    <option value="descartado">Descartado</option>
                  </select>

                  {/* ELIMINAR */}
                  <button
                    onClick={() => handleDeleteCandidato(c.id, c.nombre)}
                    className="p-2 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-xl transition-all cursor-pointer"
                    title="Eliminar postulación"
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>

                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* 5. PAGINACIÓN */}
      {candidatosFiltrados.length > 0 && (
        <div className="bg-white p-4 rounded-3xl border border-slate-200/90 shadow-2xs flex flex-col sm:flex-row items-center justify-between gap-4 text-xs">
          <div className="text-slate-500 font-medium flex items-center gap-3">
            <span>
              Mostrando <strong className="text-slate-800 font-bold">{Math.min(candidatosFiltrados.length, (currentPage - 1) * pageSize + 1)}</strong> a <strong className="text-slate-800 font-bold">{Math.min(candidatosFiltrados.length, currentPage * pageSize)}</strong> de <strong className="text-slate-800 font-bold">{candidatosFiltrados.length}</strong> postulaciones
            </span>

            <div className="flex items-center gap-1.5 pl-3 border-l border-slate-200">
              <span className="text-slate-400">Por pág:</span>
              <select
                value={pageSize}
                onChange={e => setPageSize(Number(e.target.value))}
                className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1 text-xs font-bold text-slate-700 outline-none cursor-pointer"
              >
                <option value={4}>4</option>
                <option value={8}>8</option>
                <option value={15}>15</option>
                <option value={30}>30</option>
              </select>
            </div>
          </div>

          {totalPages > 1 && (
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={currentPage === 1}
                onClick={() => setCurrentPage(p => Math.max(1, p - 1))}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-bold flex items-center gap-1 transition-all cursor-pointer"
              >
                <ChevronLeft className="w-3.5 h-3.5" /> Anterior
              </button>

              <div className="flex items-center gap-1">
                {Array.from({ length: totalPages }, (_, i) => i + 1).map(page => (
                  <button
                    key={page}
                    type="button"
                    onClick={() => setCurrentPage(page)}
                    className={`min-w-[32px] h-8 rounded-xl font-bold transition-all cursor-pointer text-xs flex items-center justify-center ${
                      page === currentPage 
                        ? 'bg-blue-600 text-white shadow-xs' 
                        : 'text-slate-600 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    {page}
                  </button>
                ))}
              </div>

              <button
                type="button"
                disabled={currentPage === totalPages}
                onClick={() => setCurrentPage(p => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 rounded-xl border border-slate-200 text-slate-600 hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed font-bold flex items-center gap-1 transition-all cursor-pointer"
              >
                Siguiente <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {/* 6. MODAL DE ENVÍO DE CORREO FORMAL AL CANDIDATO (DESDE ASISTENTE@ROMANYDELGADO.COM) */}
      {emailModalCandidate && (
        <div
          onClick={(e) => {
            if (e.target === e.currentTarget) setEmailModalCandidate(null);
          }}
          className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200"
        >
          <div className="bg-white rounded-3xl shadow-2xl shadow-blue-950/25 border border-blue-200 w-full max-w-lg max-h-[90vh] overflow-hidden flex flex-col animate-in zoom-in-95 duration-200">
            <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-4 sm:p-5 flex items-center justify-between border-b border-blue-800/60 shrink-0">
              <div className="flex items-center gap-3 min-w-0">
                <div className="w-10 h-10 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center shrink-0">
                  <Mail className="w-5 h-5 text-sky-200" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-base font-extrabold text-white truncate">Enviar Correo Formal al Postulante</h3>
                  <p className="text-xs text-blue-100/85 truncate">
                    Para: {emailModalCandidate.nombre} ({emailModalCandidate.email})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setEmailModalCandidate(null)}
                className="p-2 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSendCandidateEmail} className="p-5 sm:p-6 space-y-4">
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] font-bold text-slate-400">Plantilla:</span>
                {([
                  ['acuse', 'Acuse Formal (Revisión)'],
                  ['entrevista', 'Invitar a Entrevista'],
                  ['personalizado', 'Personalizado']
                ] as const).map(([tplKey, tplLabel]) => (
                  <button
                    key={tplKey}
                    type="button"
                    onClick={() => handleSelectEmailTemplate(tplKey)}
                    className={`px-3 py-1.5 rounded-xl text-[11px] font-bold border transition-colors cursor-pointer ${
                      emailTemplateId === tplKey
                        ? 'bg-blue-700 text-white border-blue-700'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100'
                    }`}
                  >
                    {tplLabel}
                  </button>
                ))}
              </div>

              {emailStatusBanner && (
                <div
                  className={`p-3 rounded-2xl border text-xs font-bold ${
                    emailStatusBanner.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-rose-50 border-rose-200 text-rose-800'
                  }`}
                >
                  {emailStatusBanner.text}
                </div>
              )}

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block mb-1">Asunto</label>
                <input
                  type="text"
                  required
                  value={emailSubject}
                  onChange={(e) => setEmailSubject(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 text-xs font-bold text-slate-900 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-slate-500 block mb-1">
                  Mensaje Formal (se enviará desde asistente@romanydelgado.com)
                </label>
                <textarea
                  rows={8}
                  required
                  value={emailBody}
                  onChange={(e) => setEmailBody(e.target.value)}
                  className="w-full px-3.5 py-2.5 rounded-2xl border border-slate-200 text-xs text-slate-900 leading-relaxed focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="pt-2 border-t border-slate-100 flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEmailModalCandidate(null)}
                  className="px-4 py-2.5 rounded-xl text-slate-600 hover:bg-slate-100 font-bold text-xs cursor-pointer"
                >
                  Cerrar
                </button>
                <button
                  type="submit"
                  disabled={isSendingEmail}
                  className="px-5 py-2.5 bg-blue-600 hover:bg-blue-700 disabled:opacity-60 text-white rounded-xl font-black text-xs flex items-center gap-2 cursor-pointer shadow-md shadow-blue-600/20"
                >
                  {isSendingEmail ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                  <span>{isSendingEmail ? 'Enviando...' : 'Enviar Correo Formal'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

    </div>
  );
}
