import React, { useState, useMemo } from 'react';
import { CheckCircle2, Clock, XCircle, Plus, X, UploadCloud, MessageSquare, Trash2, FileText, AlertCircle, RotateCw, FolderSearch, ExternalLink, Loader2, RefreshCw } from 'lucide-react';
import { format } from 'date-fns';
import type { Actuacion } from '../../types/libros';
import { fileToDataUrl, dataUrlToFile } from '../../lib/api';
import { prepareFileForUpload, formatReadableFileSize } from '../../lib/fileUploadUtils';
import { supabaseUploadFile, getUserDepartment } from '../../lib/supabaseAdapter';
import ExpedienteSelectorModal from '../common/ExpedienteSelectorModal';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';
import EstudioMarketingGrilla from '../marketing/EstudioMarketingGrilla';
import EstudioMantenimientoSede from '../mantenimiento/EstudioMantenimientoSede';
import EstudioContabilidad from '../contabilidad/EstudioContabilidad';

interface TabRegistroDiarioProps {
  reportSubmitted: boolean;
  actuaciones: Actuacion[];
  setActuaciones: React.Dispatch<React.SetStateAction<Actuacion[]>>;
  attachedFiles: any[];
  setAttachedFiles: (f: any[]) => void;
  pendingTasks: any[];
  setPendingTasks: (t: any) => void;
  globalExpedientes?: any[];
  ingresosActivos?: any[];
}

export default function TabRegistroDiario({
  reportSubmitted,
  actuaciones, setActuaciones, attachedFiles, setAttachedFiles,
  pendingTasks, setPendingTasks,
  globalExpedientes = [],
  ingresosActivos = []
}: TabRegistroDiarioProps) {

  const currentUserName = localStorage.getItem('rd_user_name') || localStorage.getItem('rd_user_email') || '';
  const userDept = useMemo(() => getUserDepartment(currentUserName), [currentUserName]);

  const deptConfig = useMemo(() => {
    switch (userDept) {
      case 'Marketing':
        return {
          title: 'Grilla de Contenido & Marketing Digital',
          subtitle: 'Registra los contenidos a trabajar, copies, formatos y enlaces de Drive para revisión y aprobación de Jefatura.',
          btnNew: '+ Nuevo Contenido de Marketing',
          col1: 'Hora',
          col2: 'Canal / Red Social *',
          col2Placeholder: 'Ej: Instagram (@romanydelgado), TikTok, LinkedIn, Web...',
          col3: 'Formato / Tipo',
          col3Placeholder: 'Ej: Reel, Carrusel, Historia, Post, Guion...',
          col4: 'Copywriting / Enlace Drive / Pieza Visual *',
          col4Placeholder: 'Texto del copy, guión o enlace a la carpeta de Google Drive...',
          col5: 'Estatus',
          col6: 'Feedback / Aprobación Jefatura',
          col6Placeholder: 'Observaciones de Víctor Román / Luis Delgado, fecha de publicación...',
          emptyText: 'No has registrado ningún contenido hoy. Haz clic en "+ Nuevo Contenido de Marketing".',
          showExpedienteSelector: false,
          attachmentsTitle: 'Material Visual & Archivos de Marketing',
          attachmentsSubtitle: 'Anexa piezas gráficas, capturas de métricas, guiones o videos de referencia para tus publicaciones de hoy.',
          attachmentsDropzoneText: 'Haz clic o arrastra imágenes, videos o guiones para anexar a la grilla'
        };
      case 'Servicios Generales':
        return {
          title: 'Bitácora de Servicios Generales, Sede & Mantenimiento',
          subtitle: 'Control de mantenimiento, limpieza, insumos, compras y estado de las instalaciones del despacho.',
          btnNew: '+ Nueva Tarea / Mantenimiento',
          col1: 'Hora',
          col2: 'Área / Espacio *',
          col2Placeholder: 'Ej: Sala de Juntas, Oficinas, Cocina, Baños...',
          col3: 'Insumo / Tipo',
          col3Placeholder: 'Ej: Limpieza profunda, Reparación, Insumos café...',
          col4: 'Detalle de Labor / Insumo Requerido *',
          col4Placeholder: 'Qué labor se realizó o qué insumos hace falta reponer...',
          col5: 'Estatus',
          col6: 'Prioridad / Observaciones',
          col6Placeholder: 'Notas para Jefatura, urgencia o estado de compra...',
          emptyText: 'No has registrado ninguna labor hoy. Haz clic en "+ Nueva Tarea / Mantenimiento".',
          showExpedienteSelector: false,
          attachmentsTitle: 'Comprobantes & Fotos de Mantenimiento',
          attachmentsSubtitle: 'Anexa fotografías de las áreas atendidas, facturas de compras o comprobantes de insumos de hoy.',
          attachmentsDropzoneText: 'Haz clic o arrastra fotos o facturas para anexar a la bitácora'
        };
      case 'Contabilidad':
        return {
          title: 'Bitácora de Contabilidad, Finanzas & SENIAT',
          subtitle: 'Registro diario de conciliaciones bancarias, cierres, impuestos SENIAT, retenciones y balances.',
          btnNew: '+ Nueva Operación / Asiento',
          col1: 'Hora',
          col2: 'Cuenta / Entidad *',
          col2Placeholder: 'Ej: Banesco, SENIAT, Facturación, Nómina...',
          col3: 'Partida / Proveedor',
          col3Placeholder: 'Ej: Declaración IVA, ISLR, Pago Servicios...',
          col4: 'Detalle Contable / Monto *',
          col4Placeholder: 'Descripción de la operación, monto o trámite fiscal...',
          col5: 'Estatus',
          col6: 'Comprobantes / Notas',
          col6Placeholder: 'N° de transferencia, observaciones para Jefatura...',
          emptyText: 'No has registrado ninguna operación hoy. Haz clic en "+ Nueva Operación / Asiento".',
          showExpedienteSelector: false,
          attachmentsTitle: 'Soportes Contables & Facturas SENIAT',
          attachmentsSubtitle: 'Anexa facturas, planillas de pago SENIAT, comprobantes de retención o estados de cuenta bancarios.',
          attachmentsDropzoneText: 'Haz clic o arrastra facturas, planillas o soportes para anexar'
        };
      case 'Sistemas':
        return {
          title: 'Bitácora de Sistemas, Plataforma KANT & Infraestructura',
          subtitle: 'Registro de desarrollo web, servidores, base de datos Supabase, integraciones y soporte técnico.',
          btnNew: '+ Nueva Tarea de Sistemas',
          col1: 'Hora',
          col2: 'Módulo / Servidor *',
          col2Placeholder: 'Ej: Nómina, Supabase, Bitácoras, Auth, Servidores...',
          col3: 'Componente / Tarea',
          col3Placeholder: 'Ej: Bugfix, Feature, Optimización, Script, Backup...',
          col4: 'Detalle Técnico / Cambios Implementados *',
          col4Placeholder: 'Descripción de los cambios o solución implementada...',
          col5: 'Estatus',
          col6: 'Notas de Despliegue',
          col6Placeholder: 'Commit, pull request o notas técnicas...',
          emptyText: 'No has registrado ninguna tarea técnica hoy. Haz clic en "+ Nueva Tarea de Sistemas".',
          showExpedienteSelector: false,
          attachmentsTitle: 'Archivos & Soportes Técnicos',
          attachmentsSubtitle: 'Anexa logs de error, capturas de pantalla, diagramas de arquitectura o scripts de soporte para tus tareas de hoy.',
          attachmentsDropzoneText: 'Haz clic o arrastra capturas, logs o archivos técnicos para anexar'
        };
      default:
        return {
          title: 'Libro de Actuaciones',
          subtitle: 'Registra detalladamente tus gestiones y actuaciones de hoy.',
          btnNew: 'Nueva Actuación',
          col1: 'Hora',
          col2: 'N° Asunto *',
          col2Placeholder: 'Ej. RD-J-2026...',
          col3: 'Partes',
          col3Placeholder: 'Ej. Parte A vs. Parte B',
          col4: 'Actuación *',
          col4Placeholder: 'Describe qué se hizo *',
          col5: 'Estado',
          col6: 'Observaciones',
          col6Placeholder: 'Notas o estatus',
          emptyText: 'No has registrado ninguna actuación. Haz clic en "Nueva Actuación".',
          showExpedienteSelector: true,
          attachmentsTitle: 'Archivos Adjuntos a las Actuaciones',
          attachmentsSubtitle: 'Anexa documentos o imágenes de soporte para tus actuaciones de hoy. Quedarán archivados y podrás consultarlos (tú y la jefatura) en cualquier momento desde el historial.',
          attachmentsDropzoneText: 'Haz clic o arrastra archivos aquí para anexar a la bitácora'
        };
    }
  }, [userDept]);

  const [activeSelectorRowId, setActiveSelectorRowId] = useState<string | null>(null);

  const handleToggleTask = (id: number) => {
    if (reportSubmitted) return;
    setPendingTasks((tasks: any) => tasks.map((t: any) => t.id === id ? { ...t, completed: !t.completed } : t));
  };

  const [uploadingFiles, setUploadingFiles] = useState(false);
  const [retryingIndex, setRetryingIndex] = useState<number | null>(null);
  const [uploadAlert, setUploadAlert] = useState<{
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
  }>({ isOpen: false, type: 'warning', title: '', message: '' });
  const [lastUploadErrorBanner, setLastUploadErrorBanner] = useState<string[]>([]);

  const handleFileUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    if (!e.target.files || e.target.files.length === 0) return;
    setUploadingFiles(true);
    setLastUploadErrorBanner([]);
    const selected = Array.from(e.target.files);
    const errors: string[] = [];
    const warnings: string[] = [];
    const validAdded: any[] = [];

    for (const rawFile of selected) {
      let preparedFile = rawFile;
      try {
        preparedFile = await prepareFileForUpload(rawFile);
      } catch (prepErr: any) {
        errors.push(prepErr?.message || `No se pudo procesar "${rawFile.name}" (${formatReadableFileSize(rawFile.size)}).`);
        continue;
      }

      let cloudUrl = '';
      let uploadErrMsg = '';
      try {
        cloudUrl = await supabaseUploadFile('evidencias', preparedFile, 'evidencias');
      } catch (uploadErr: any) {
        uploadErrMsg = uploadErr?.message || 'Error de conexión al subir a la nube.';
        console.warn('Subida al servidor falló:', uploadErr);
      }

      if (cloudUrl) {
        validAdded.push({
          file: preparedFile,
          name: preparedFile.name,
          type: preparedFile.type,
          size: preparedFile.size,
          url: cloudUrl,
          dataUrl: '',
          note: '',
          uploaded_at: new Date().toISOString()
        });
        continue;
      }

      // Si falló la subida inmediata por red o servidor, intentar respaldo local solo si cabe holgadamente
      let dataUrl = '';
      if (preparedFile.size < 1.5 * 1024 * 1024) {
        try {
          dataUrl = await fileToDataUrl(preparedFile);
        } catch (err) {
          console.warn('Error generando respaldo local:', err);
        }
      }

      if (!dataUrl) {
        errors.push(`"${rawFile.name}": ${uploadErrMsg || 'No se pudo subir al servidor ni guardar respaldo local.'}`);
        continue;
      }

      warnings.push(`"${preparedFile.name}" no alcanzó a subir a la nube (${uploadErrMsg}). Quedó solo en espera local; usa "Reintentar" o verifica tu conexión.`);
      validAdded.push({
        file: preparedFile,
        name: preparedFile.name,
        type: preparedFile.type,
        size: preparedFile.size,
        url: '',
        dataUrl,
        uploadFailed: true,
        uploadError: uploadErrMsg,
        note: '',
        uploaded_at: new Date().toISOString()
      });
    }

    if (validAdded.length > 0) {
      setAttachedFiles([...attachedFiles, ...validAdded]);
    }
    setUploadingFiles(false);
    e.target.value = '';

    const combinedMessages = [...errors, ...warnings];
    if (combinedMessages.length > 0) {
      setLastUploadErrorBanner(combinedMessages);
      setUploadAlert({
        isOpen: true,
        type: errors.length > 0 ? 'error' : 'warning',
        title: errors.length > 0 ? 'No se pudo cargar archivo(s)' : 'Subida Pendiente a la Nube',
        message: combinedMessages.join('\n\n')
      });
    }
  };

  const handleRetrySingleFile = async (index: number) => {
    const target = attachedFiles[index];
    if (!target || retryingIndex !== null) return;
    setRetryingIndex(index);
    try {
      let fileToUpload: File | null = target.file instanceof File ? target.file : null;
      if (!fileToUpload && target.dataUrl) {
        fileToUpload = dataUrlToFile(target.dataUrl, target.name || 'evidencia.jpg', target.type);
      }
      if (!fileToUpload) {
        throw new Error('Este adjunto ya no conserva el archivo original en el dispositivo. Elimínalo y vuelve a seleccionarlo.');
      }
      const prepared = await prepareFileForUpload(fileToUpload);
      const url = await supabaseUploadFile('evidencias', prepared, 'evidencias');
      const updated = [...attachedFiles];
      updated[index] = {
        ...target,
        file: prepared,
        name: prepared.name,
        type: prepared.type,
        size: prepared.size,
        url,
        dataUrl: '',
        uploadFailed: false,
        uploadError: ''
      };
      setAttachedFiles(updated);
      setLastUploadErrorBanner([]);
    } catch (err: any) {
      setUploadAlert({
        isOpen: true,
        type: 'error',
        title: 'Error al Reintentar Subida',
        message: err?.message || 'No se pudo completar la subida del archivo.'
      });
    } finally {
      setRetryingIndex(null);
    }
  };

  const updateFileNote = (index: number, note: string) => {
    const updated = [...attachedFiles];
    updated[index].note = note;
    setAttachedFiles(updated);
  };

  const removeFile = (index: number) => {
    setAttachedFiles(attachedFiles.filter((_, i) => i !== index));
  };

  const renderUploadStatusFeedback = () => (
    <>
      {uploadingFiles && (
        <div className="mb-4 p-3.5 bg-blue-50 border border-blue-200 rounded-xl flex items-center gap-3 text-blue-700 animate-pulse text-sm font-semibold">
          <Loader2 className="w-5 h-5 animate-spin text-blue-600 shrink-0" />
          <span>Optimizando y subiendo archivo(s) de forma segura al servidor...</span>
        </div>
      )}
      {lastUploadErrorBanner.length > 0 && (
        <div className="mb-4 p-4 bg-rose-50 border-2 border-rose-200 rounded-2xl flex items-start justify-between gap-3 text-rose-800 shadow-xs">
          <div className="flex items-start gap-3">
            <AlertCircle className="w-5 h-5 text-rose-600 shrink-0 mt-0.5" />
            <div className="space-y-1 text-xs sm:text-sm font-semibold">
              <p className="font-extrabold text-rose-900">Atención con la carga de archivos:</p>
              {lastUploadErrorBanner.map((msg, idx) => (
                <p key={idx} className="leading-snug">{msg}</p>
              ))}
            </div>
          </div>
          <button
            type="button"
            onClick={() => setLastUploadErrorBanner([])}
            className="p-1 text-rose-500 hover:text-rose-700 hover:bg-rose-100 rounded-lg cursor-pointer shrink-0"
            title="Ocultar aviso"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}
    </>
  );

  const handleOpenFileSafe = (fileObj: any) => {
    const targetUrl = fileObj?.url || '';
    if (targetUrl.includes('supabase.co/storage')) {
      setUploadAlert({
        isOpen: true,
        type: 'warning',
        title: 'Archivo de Servidor Anterior',
        message: `"${fileObj.name || 'Este adjunto'}" pertenece al servidor anterior de Supabase que ya no está en línea. Si necesitas incluirlo hoy, elimínalo y vuelve a adjuntarlo desde tu dispositivo.`
      });
      return;
    }
    if (targetUrl) {
      window.open(targetUrl, '_blank', 'noopener,noreferrer');
    }
  };

  const handleAddActuacion = () => {
    const newActuacion: Actuacion = {
      id: Math.random().toString(36).substring(7),
      hora: format(new Date(), 'HH:mm'),
      numeroAsunto: '',
      partes: '',
      actuacion: '',
      observaciones: '',
      estado: 'Completada'
    };
    setActuaciones([...actuaciones, newActuacion]);
  };

  const handleRemoveActuacion = (id: string) => {
    setActuaciones(actuaciones.filter(a => a.id !== id));
  };

  const updateActuacionField = (id: string, field: keyof Actuacion, value: string) => {
    setActuaciones(actuaciones.map(a => {
      if (a.id === id) {
        const updated = { ...a, [field]: value };
        // Auto-completar partes si es numeroAsunto
        if (field === 'numeroAsunto') {
          const matchingExpediente = allCombinedExpedientes.find((e: any) => e.numeroExpediente === value);
          if (matchingExpediente && !updated.partes) {
            updated.partes = matchingExpediente.partes;
          }
        }
        return updated;
      }
      return a;
    }));
  };

  // Combinar expedientes globales con los ingresos de esta misma sesión (deduplicación inteligente)
  const allCombinedExpedientes = useMemo(() => {
    const list: any[] = [];
    const seen = new Set<string>();

    const normalize = (val: string) => (val || '').toLowerCase().replace(/[^a-z0-9]/g, '');

    // 1. Ingresos registrados en esta sesión / día (prioridad máxima con distintivo)
    (ingresosActivos || []).forEach(ing => {
      const num = (ing.numeroExpediente || '').trim();
      const norm = normalize(num);
      if (num && norm.length >= 2 && !seen.has(norm)) {
        seen.add(norm);
        list.push({
          id: ing.id,
          numeroExpediente: num,
          partes: ing.partes || '',
          organismoTribunal: ing.organismoTribunal || '',
          tipo: ing.tipo || 'Judicial',
          isNewToday: true
        });
      }
    });

    // 2. Expedientes globales del sistema
    (globalExpedientes || []).forEach(exp => {
      const num = (exp.numeroExpediente || exp.numero || exp.codigoCorrelativo || '').trim();
      const norm = normalize(num);
      if (num && norm.length >= 2 && !seen.has(norm)) {
        seen.add(norm);
        list.push({
          id: exp.id,
          numeroExpediente: num,
          partes: exp.partes || exp.titulo || '',
          organismoTribunal: exp.organismoTribunal || exp.tribunal || exp.juzgado || '',
          tipo: exp.tipo || exp.materia || 'Judicial',
          isNewToday: false
        });
      }
    });

    return list;
  }, [globalExpedientes, ingresosActivos]);

  const handleSelectExpedienteForActuacion = (exp: any) => {
    if (!activeSelectorRowId) return;
    setActuaciones(prev => prev.map(a => {
      if (a.id === activeSelectorRowId) {
        return {
          ...a,
          numeroAsunto: exp.numeroExpediente,
          partes: exp.partes || a.partes
        };
      }
      return a;
    }));
    setActiveSelectorRowId(null);
  };

  const renderCompactAttachmentsSection = (cfg: {
    inputId: string;
    containerClass: string;
    title: string;
    badge: string;
    subtitle: string;
    dropzoneBorder: string;
    dropzoneText: string;
    dropzoneHint: string;
    listTitle: string;
    accentText: string;
  }) => (
    <>
      <div className={cfg.containerClass}>
        <div className="flex items-center justify-between gap-4 mb-2">
          <div className="flex items-center gap-3">
            <UploadCloud className={`w-6 h-6 ${cfg.accentText}`} />
            <h3 className="text-xl font-bold text-slate-800">
              {cfg.title}
              <span className="text-xs px-2.5 py-1 bg-slate-100 text-slate-600 rounded-full font-semibold border border-slate-200 ml-2">{cfg.badge}</span>
            </h3>
          </div>
        </div>
        <p className="text-sm text-slate-500 font-medium mb-4">{cfg.subtitle}</p>

        <div className={`border-2 border-dashed ${cfg.dropzoneBorder} rounded-2xl p-8 text-center transition-all group mb-6 relative`}>
          <input type="file" id={cfg.inputId} disabled={reportSubmitted || uploadingFiles} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" multiple onChange={handleFileUpload} />
          <div className="flex flex-col items-center gap-3 pointer-events-none">
            <div className={`w-14 h-14 bg-white rounded-2xl flex items-center justify-center shadow-xs border ${cfg.accentText}`}>
              <UploadCloud className="w-7 h-7" />
            </div>
            <div>
              <span className="font-bold text-base block text-slate-700">{cfg.dropzoneText}</span>
              <span className="text-xs text-slate-400 font-bold mt-0.5 block">{cfg.dropzoneHint}</span>
            </div>
          </div>
        </div>

        {renderUploadStatusFeedback()}

        {attachedFiles.length > 0 && (
          <div className="space-y-3">
            <h4 className="text-xs font-bold text-slate-600 uppercase tracking-wider">{cfg.listTitle} ({attachedFiles.length}):</h4>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {attachedFiles.map((file, idx) => (
                <div key={idx} className={`flex items-center justify-between p-3 rounded-2xl border text-xs ${file.url ? 'bg-slate-50 border-slate-200' : 'bg-rose-50/60 border-rose-200'}`}>
                  <div className="flex items-center gap-2 min-w-0">
                    <FileText className={`w-4 h-4 shrink-0 ${file.url ? cfg.accentText : 'text-rose-600'}`} />
                    <span className="font-bold text-slate-800 truncate">{file.name || file.file?.name}</span>
                    {file.url ? (
                      <span className="shrink-0 px-1.5 py-0.5 bg-emerald-100 text-emerald-700 text-[10px] font-bold rounded">En la nube ✓</span>
                    ) : (
                      <span className="shrink-0 px-1.5 py-0.5 bg-rose-100 text-rose-700 text-[10px] font-bold rounded">Sin subir</span>
                    )}
                  </div>
                  <div className="flex items-center gap-1 shrink-0">
                    {!file.url && !reportSubmitted && (
                      <button type="button" onClick={() => handleRetrySingleFile(idx)} disabled={retryingIndex === idx} className="px-2 py-1 bg-amber-100 hover:bg-amber-200 text-amber-800 rounded-lg font-bold text-[11px] cursor-pointer">
                        {retryingIndex === idx ? '...' : 'Reintentar'}
                      </button>
                    )}
                    {!reportSubmitted && (
                      <button type="button" onClick={() => removeFile(idx)} className="p-1 hover:bg-rose-50 text-slate-400 hover:text-rose-600 rounded-lg cursor-pointer">
                        <X className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
      <SystemAlertModal
        isOpen={uploadAlert.isOpen}
        onClose={() => setUploadAlert(prev => ({ ...prev, isOpen: false }))}
        type={uploadAlert.type}
        title={uploadAlert.title}
        message={uploadAlert.message}
      />
    </>
  );

  if (userDept === 'Marketing') {
    return (
      <div className="animate-in fade-in zoom-in-95 duration-300">
        <EstudioMarketingGrilla
          actuaciones={actuaciones}
          setActuaciones={setActuaciones}
          reportSubmitted={reportSubmitted}
        />
        {renderCompactAttachmentsSection({
          inputId: 'evidencia_mkt',
          containerClass: 'mt-8 bg-white p-6 lg:p-8 rounded-3xl border border-blue-200 shadow-md shadow-blue-950/8',
          title: 'Material Visual, Miniaturas & Adjuntos de Marketing',
          badge: 'Opcional',
          subtitle: 'Anexa artes gráficos, capturas de pantalla de métricas de Instagram o miniaturas de los posts para que queden archivados formalmente en tu bitácora de hoy.',
          dropzoneBorder: 'border-purple-200 bg-purple-50/20 hover:bg-purple-50/50 hover:border-purple-300',
          dropzoneText: 'Arrastra imágenes, artes o documentos de marketing aquí',
          dropzoneHint: 'Imágenes JPG/PNG (auto-optimizadas) · PDF/Word máx. 3,1 MB',
          listTitle: 'Artes y Archivos Adjuntados',
          accentText: 'text-purple-600'
        })}
      </div>
    );
  }

  if (userDept === 'Servicios Generales') {
    return (
      <div className="animate-in fade-in zoom-in-95 duration-300 space-y-6">
        <EstudioMantenimientoSede
          actuaciones={actuaciones}
          setActuaciones={setActuaciones}
          pendingTasks={pendingTasks}
          setPendingTasks={setPendingTasks}
          reportSubmitted={reportSubmitted}
        />
        {renderCompactAttachmentsSection({
          inputId: 'evidencia_mantenimiento',
          containerClass: 'bg-white p-6 lg:p-8 rounded-3xl border border-slate-200 shadow-xs',
          title: 'Fotos de Áreas, Insumos & Facturas de Compras',
          badge: 'Opcional',
          subtitle: 'Anexa fotografías de las áreas atendidas, compras de insumos para cafetería o comprobantes de la sede para que queden archivados formalmente en tu bitácora de hoy.',
          dropzoneBorder: 'border-teal-200 bg-teal-50/20 hover:bg-teal-50/50 hover:border-teal-300',
          dropzoneText: 'Arrastra fotos de áreas o facturas de compras aquí',
          dropzoneHint: 'Fotos JPG/PNG (auto-optimizadas) · PDF/Documentos máx. 3,1 MB',
          listTitle: 'Archivos y Evidencias Adjuntas',
          accentText: 'text-teal-600'
        })}
      </div>
    );
  }

  if (userDept === 'Contabilidad') {
    return (
      <div className="animate-in fade-in zoom-in-95 duration-300 space-y-6">
        <EstudioContabilidad
          actuaciones={actuaciones}
          setActuaciones={setActuaciones}
          pendingTasks={pendingTasks}
          setPendingTasks={setPendingTasks}
          reportSubmitted={reportSubmitted}
        />
        {renderCompactAttachmentsSection({
          inputId: 'evidencia_contabilidad',
          containerClass: 'bg-white p-6 lg:p-8 rounded-3xl border border-slate-200 shadow-xs',
          title: 'Comprobantes Fiscales, XML SENIAT & Soportes Bancarios',
          badge: 'Archivos Adjuntos',
          subtitle: 'Anexa declaraciones de IVA, comprobantes de retención ISLR, estados de cuenta bancarios o facturas para que queden vinculados formalmente a tu bitácora contable de hoy.',
          dropzoneBorder: 'border-blue-200 bg-blue-50/20 hover:bg-blue-50/50 hover:border-blue-300',
          dropzoneText: 'Arrastra archivos PDF, XML de SENIAT, Excel o capturas aquí',
          dropzoneHint: 'Imágenes JPG/PNG (auto-optimizadas) · PDF/XML/XLSX máx. 3,1 MB',
          listTitle: 'Documentos Contables Adjuntos',
          accentText: 'text-blue-600'
        })}
      </div>
    );
  }

  return (
    <div className="animate-in fade-in zoom-in-95 duration-300">
      <div className="bg-white p-4 sm:p-6 rounded-2xl shadow-xs border border-slate-200/90 space-y-6">

        {/* Sección: Tareas Programadas (Solo visible si hay tareas para hoy) */}
        {pendingTasks.length > 0 && (
          <section className="mb-2">
            <div className="flex items-center justify-between mb-2.5">
              <div className="flex items-center gap-2">
                <CheckCircle2 className="w-5 h-5 text-emerald-600" />
                <h3 className="text-base font-bold text-slate-800">Mi Agenda para Hoy</h3>
                <span className="text-[11px] px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-800 font-bold">
                  {pendingTasks.filter(t => t.completed).length}/{pendingTasks.length} completadas
                </span>
              </div>
            </div>

            <div className="bg-slate-50/70 p-3.5 rounded-xl border border-slate-200/80 space-y-2">
              {pendingTasks.map((task) => {
                const note = task.observaciones || task.originalData?.observaciones;
                return (
                  <label key={task.id} className={`group flex flex-col sm:flex-row items-start sm:items-center gap-3 p-3 rounded-xl border transition-all cursor-pointer ${task.completed ? 'bg-emerald-50/50 border-emerald-400 shadow-2xs' : 'bg-white border-slate-200 hover:border-emerald-300'}`}>
                    <div className="flex items-center gap-2.5 self-start sm:self-center">
                      <div className={`flex items-center justify-center w-5 h-5 rounded-md border-2 transition-colors ${task.completed ? 'bg-emerald-600 border-emerald-600' : 'bg-transparent border-slate-300 group-hover:border-emerald-500'}`}>
                        {task.completed && <CheckCircle2 className="w-3.5 h-3.5 text-white" />}
                      </div>
                      <input
                        type="checkbox"
                        checked={task.completed}
                        disabled={reportSubmitted}
                        onChange={() => handleToggleTask(task.id)}
                        className="hidden"
                      />
                    </div>
                    <div className="flex-1 w-full min-w-0">
                      <span className={`font-bold text-sm block ${task.completed ? 'text-emerald-700 line-through opacity-75' : 'text-slate-800'}`}>
                        {task.title || task.text}
                      </span>
                      {note && (
                        <div className="mt-1.5 p-2.5 bg-blue-50/80 border border-blue-200 rounded-lg flex items-start gap-2 text-xs">
                          <AlertCircle className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                          <div>
                            <span className="text-[10px] font-black uppercase tracking-wider text-blue-900 block">
                              Instrucción de Jefatura:
                            </span>
                            <p className="font-medium text-slate-800 mt-0.5 leading-relaxed">
                              {note}
                            </p>
                          </div>
                        </div>
                      )}
                    </div>
                  </label>
                );
              })}
            </div>
            <hr className="border-slate-100 mt-4" />
          </section>
        )}

        {/* Sección: Libro de Actuaciones */}
        <section>
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 mb-3">
            <div className="flex items-center gap-2.5">
              <FileText className="w-5 h-5 text-blue-600" />
              <h3 className="text-base sm:text-lg font-bold text-slate-900">{deptConfig.title}</h3>
              <span className="text-xs px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 font-bold border border-slate-200">
                {actuaciones.length} {actuaciones.length === 1 ? 'actuación' : 'actuaciones'}
              </span>
            </div>
            {!reportSubmitted && (
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleAddActuacion}
                  className="bg-blue-600 hover:bg-blue-700 text-white font-bold py-2 px-4 rounded-xl transition-all shadow-xs flex items-center gap-1.5 text-xs cursor-pointer active:scale-95"
                >
                  <Plus className="w-4 h-4" /> {deptConfig.btnNew}
                </button>
              </div>
            )}
          </div>

          <div className="overflow-x-auto rounded-2xl border border-blue-200 shadow-sm">
            <table className="w-full text-sm text-left">
              <thead className="bg-[#dbeafe] text-[#1e3a8a] font-extrabold uppercase tracking-wider text-[11px] border-b border-blue-200">
                <tr>
                  <th className="px-3 py-3 w-28">{deptConfig.col1}</th>
                  <th className="px-3 py-3 min-w-[200px]">{deptConfig.col2} <span className="text-rose-500 font-black">*</span></th>
                  <th className="px-3 py-3 min-w-[160px]">{deptConfig.col3}</th>
                  <th className="px-3 py-3 min-w-[200px]">{deptConfig.col4}</th>
                  <th className="px-3 py-3 w-36">{deptConfig.col5}</th>
                  <th className="px-3 py-3 min-w-[180px]">{deptConfig.col6}</th>
                  {!reportSubmitted && <th className="px-3 py-3 w-12 text-center"></th>}
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {actuaciones.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="px-4 py-8 text-center text-slate-500 font-medium">
                      {deptConfig.emptyText}
                    </td>
                  </tr>
                ) : (
                  actuaciones.map((actuacion) => (
                    <tr key={actuacion.id} className="hover:bg-slate-50/50 transition-colors">
                      <td className="px-3 py-3 align-top">
                        <input
                          type="time"
                          value={actuacion.hora}
                          disabled={reportSubmitted}
                          onChange={(e) => updateActuacionField(actuacion.id, 'hora', e.target.value)}
                          className="w-full p-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/50 outline-none text-slate-700 bg-white"
                        />
                      </td>
                      <td className="px-3 py-3 align-top">
                        <div className="flex items-center relative">
                          <input
                            type="text"
                            value={actuacion.numeroAsunto}
                            disabled={reportSubmitted}
                            required
                            onChange={(e) => updateActuacionField(actuacion.id, 'numeroAsunto', e.target.value)}
                            className={`w-full p-2 border ${deptConfig.showExpedienteSelector ? 'rounded-l-lg' : 'rounded-lg'} focus:ring-2 outline-none font-semibold text-slate-800 transition-colors ${!actuacion.numeroAsunto || actuacion.numeroAsunto.trim() === ''
                              ? 'border-rose-300 bg-rose-50/20 focus:ring-rose-400 focus:border-rose-400'
                              : 'border-slate-200 focus:ring-blue-500/50 bg-white'
                              }`}
                            placeholder={deptConfig.col2Placeholder}
                          />
                          {!reportSubmitted && deptConfig.showExpedienteSelector && (
                            <button
                              type="button"
                              onClick={() => setActiveSelectorRowId(actuacion.id)}
                              className="px-2.5 py-2.5 bg-blue-50 hover:bg-blue-100 text-blue-600 rounded-r-lg border border-l-0 border-slate-200 transition-all flex items-center justify-center cursor-pointer shrink-0 hover:scale-105 active:scale-95 group/bicho"
                              title="Abrir catálogo de expedientes registrados para seleccionar"
                            >
                              <FolderSearch className="w-4 h-4 text-blue-600 group-hover/bicho:text-blue-700" />
                            </button>
                          )}
                        </div>
                        {!reportSubmitted && deptConfig.showExpedienteSelector && (
                          <button
                            type="button"
                            onClick={() => setActiveSelectorRowId(actuacion.id)}
                            className="text-[10px] text-blue-600 hover:text-blue-800 font-bold mt-1 flex items-center gap-1 cursor-pointer transition-colors"
                          >
                            <FolderSearch className="w-3 h-3" /> Seleccionar ({allCombinedExpedientes.length} disponibles)
                          </button>
                        )}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <textarea
                          value={actuacion.partes}
                          disabled={reportSubmitted}
                          onChange={(e) => updateActuacionField(actuacion.id, 'partes', e.target.value)}
                          rows={2}
                          className="w-full p-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/50 outline-none text-slate-700 resize-none bg-white"
                          placeholder={deptConfig.col3Placeholder}
                        />
                      </td>
                      <td className="px-3 py-3 align-top">
                        <textarea
                          value={actuacion.actuacion}
                          disabled={reportSubmitted}
                          onChange={(e) => updateActuacionField(actuacion.id, 'actuacion', e.target.value)}
                          rows={3}
                          className={`w-full p-2 border rounded-lg focus:ring-2 outline-none text-slate-700 font-medium resize-none transition-colors ${!actuacion.actuacion || actuacion.actuacion.trim() === ''
                            ? 'border-rose-300 bg-rose-50/20 focus:ring-rose-400 focus:border-rose-400'
                            : 'border-slate-200 focus:ring-blue-500/50 bg-white'
                            }`}
                          placeholder={deptConfig.col4Placeholder}
                        />
                      </td>
                      <td className="px-3 py-3 align-top">
                        {(() => {
                          const currentStatus = actuacion.estado || 'Completada';
                          return (
                            <button
                              type="button"
                              disabled={reportSubmitted}
                              onClick={() => {
                                if (reportSubmitted) return;
                                const nextStatus =
                                  currentStatus === 'Completada' ? 'En trámite' :
                                    currentStatus === 'En trámite' ? 'Pendiente' : 'Completada';
                                updateActuacionField(actuacion.id, 'estado', nextStatus);
                              }}
                              className={`w-full py-2.5 px-3 rounded-xl font-bold text-xs flex items-center justify-between gap-2 transition-all border shadow-sm ${reportSubmitted ? 'cursor-not-allowed opacity-80' : 'cursor-pointer hover:scale-[1.02] active:scale-[0.98]'
                                } ${currentStatus === 'Completada' ? 'bg-emerald-50 text-emerald-700 border-emerald-300 hover:bg-emerald-100/80 hover:border-emerald-400' :
                                  currentStatus === 'En trámite' ? 'bg-indigo-50 text-indigo-700 border-indigo-200 hover:bg-indigo-100/80 hover:border-indigo-300' :
                                    'bg-rose-50 text-rose-700 border-rose-300 hover:bg-rose-100/80 hover:border-rose-400'
                                }`}
                              title="Haz clic para alternar el estado: Completada, En trámite o Pendiente"
                            >
                              <div className="flex items-center gap-1.5 truncate">
                                {currentStatus === 'Completada' && <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />}
                                {currentStatus === 'En trámite' && <Clock className="w-4 h-4 text-indigo-600 shrink-0" />}
                                {currentStatus === 'Pendiente' && <XCircle className="w-4 h-4 text-rose-600 shrink-0" />}
                                <span className="truncate">{currentStatus}</span>
                              </div>
                              {!reportSubmitted && (
                                <RotateCw className="w-3 h-3 opacity-50 shrink-0 ml-1" />
                              )}
                            </button>
                          );
                        })()}
                      </td>
                      <td className="px-3 py-3 align-top">
                        <textarea
                          value={actuacion.observaciones}
                          disabled={reportSubmitted}
                          onChange={(e) => updateActuacionField(actuacion.id, 'observaciones', e.target.value)}
                          rows={3}
                          className="w-full p-2 border border-slate-200 rounded-lg focus:ring-2 focus:ring-blue-500/50 outline-none text-slate-700 resize-none bg-white"
                          placeholder={deptConfig.col6Placeholder}
                        />
                      </td>
                      {!reportSubmitted && (
                        <td className="px-3 py-3 align-top text-center">
                          <button
                            type="button"
                            onClick={() => handleRemoveActuacion(actuacion.id)}
                            className="p-1.5 text-slate-400 hover:text-rose-500 hover:bg-rose-50 rounded-lg transition-colors border border-transparent hover:border-rose-100"
                            title="Eliminar fila"
                          >
                            <X className="w-5 h-5" />
                          </button>
                        </td>
                      )}
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </section>

        <hr className="border-slate-100" />

        {/* Sección: Evidencias y Documentos con Notas (Opcional) */}
        <section>
          <div className="flex items-center justify-between gap-4 mb-2">
            <div className="flex items-center gap-3">
              <UploadCloud className="w-6 h-6 text-blue-600" />
              <h3 className="text-xl font-bold text-slate-800">{deptConfig.attachmentsTitle} <span className="text-xs px-2.5 py-1 bg-slate-100 text-slate-600 rounded-full font-semibold border border-slate-200 ml-2">Opcional</span></h3>
            </div>
          </div>
          <p className="text-sm text-slate-500 font-medium mb-4">{deptConfig.attachmentsSubtitle}</p>

          <div className="border-2 border-dashed border-slate-300 bg-slate-50/50 rounded-2xl p-8 text-center hover:bg-slate-100 hover:border-slate-400 transition-all group mb-6 relative">
            <input type="file" id="evidencia" disabled={reportSubmitted || uploadingFiles} className="absolute inset-0 w-full h-full opacity-0 cursor-pointer" multiple onChange={handleFileUpload} />
            <div className="flex flex-col items-center gap-4 pointer-events-none">
              <div className="w-16 h-16 bg-white rounded-full flex items-center justify-center shadow-sm border border-slate-200 transition-all group-hover:scale-105">
                <UploadCloud className="w-8 h-8 text-blue-600" />
              </div>
              <div>
                <span className="font-bold text-lg block text-slate-700">{deptConfig.attachmentsDropzoneText}</span>
                <span className="text-sm text-slate-500 font-bold mt-1 block">Imágenes JPG/PNG (auto-optimizadas) · PDF, Word, Excel máx. 3,1 MB</span>
              </div>
            </div>
          </div>

          {renderUploadStatusFeedback()}

          {/* Lista de archivos seleccionados con input para notas */}
          {attachedFiles.length > 0 && (() => {
            const allUploadedValid = attachedFiles.every(f => f.url && !String(f.url).includes('supabase.co/storage'));
            return (
            <div className="space-y-4">
              <div className="flex items-center justify-between px-1 gap-2 flex-wrap">
                <span className="text-xs font-bold text-slate-500 uppercase tracking-wider">
                  {attachedFiles.length} documento{attachedFiles.length > 1 ? 's' : ''} adjunto{attachedFiles.length > 1 ? 's' : ''} a esta jornada
                </span>
                {allUploadedValid ? (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold rounded-lg shadow-2xs">
                    <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600" />
                    Respaldado en la nube
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1.5 px-2.5 py-1 bg-amber-50 border border-amber-300 text-amber-800 text-xs font-bold rounded-lg shadow-2xs">
                    <AlertCircle className="w-3.5 h-3.5 text-amber-600" />
                    Pendiente o enlace de servidor anterior
                  </span>
                )}
              </div>

              {attachedFiles.map((fileObj, index) => {
                const isLegacyDead = String(fileObj.url || '').includes('supabase.co/storage');
                const hasCloudUrl = Boolean(fileObj.url) && !isLegacyDead;
                return (
                <div key={index} className={`border-2 rounded-xl p-4 flex flex-col xl:flex-row gap-4 items-start xl:items-center shadow-xs transition-colors ${hasCloudUrl ? 'bg-white border-slate-200 hover:border-slate-300' : 'bg-amber-50/40 border-amber-300'}`}>
                  <div className="flex items-center gap-3 w-full xl:w-2/5 min-w-0">
                    <div className={`p-3 rounded-xl shrink-0 ${hasCloudUrl ? 'bg-blue-50 text-blue-600' : 'bg-amber-100 text-amber-700'}`}>
                      <FileText className="w-6 h-6" />
                    </div>
                    <div className="overflow-hidden min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-bold text-slate-800 text-sm truncate" title={fileObj.name || fileObj.file?.name}>
                          {fileObj.name || fileObj.file?.name || 'Archivo adjunto'}
                        </p>
                        {hasCloudUrl ? (
                          <span className="shrink-0 px-2 py-0.5 bg-emerald-100 text-emerald-700 text-[10px] font-bold rounded-md">
                            En la nube ✓
                          </span>
                        ) : isLegacyDead ? (
                          <span className="shrink-0 px-2 py-0.5 bg-rose-100 text-rose-700 text-[10px] font-bold rounded-md">
                            Servidor anterior (re-subir)
                          </span>
                        ) : (
                          <span className="shrink-0 px-2 py-0.5 bg-amber-100 text-amber-800 text-[10px] font-bold rounded-md">
                            Pendiente de subir
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-slate-400 font-mono mt-0.5">
                        {fileObj.size ? formatReadableFileSize(fileObj.size) : (fileObj.file?.size ? formatReadableFileSize(fileObj.file.size) : 'Borrador')}
                      </p>
                    </div>
                  </div>
                  <div className="flex-1 w-full relative">
                    <MessageSquare className="absolute left-3 top-3.5 w-4 h-4 text-slate-400" />
                    <input
                      type="text"
                      disabled={reportSubmitted}
                      placeholder="Añade una nota o descripción a este documento..."
                      value={fileObj.note || ''}
                      onChange={(e) => updateFileNote(index, e.target.value)}
                      className="w-full pl-9 pr-4 py-2.5 bg-slate-50 border border-slate-200 rounded-lg outline-none focus:ring-2 focus:ring-blue-500 focus:border-blue-500 font-medium text-slate-700 text-xs sm:text-sm"
                    />
                  </div>
                  <div className="flex items-center gap-2 shrink-0 self-end xl:self-center">
                    {!hasCloudUrl && !isLegacyDead && !reportSubmitted && (
                      <button
                        type="button"
                        onClick={() => handleRetrySingleFile(index)}
                        disabled={retryingIndex === index}
                        className="inline-flex items-center gap-1.5 px-3 py-2 bg-amber-500 hover:bg-amber-600 text-white font-bold text-xs rounded-lg transition-colors cursor-pointer"
                        title="Reintentar subida al servidor"
                      >
                        <RefreshCw className={`w-3.5 h-3.5 ${retryingIndex === index ? 'animate-spin' : ''}`} />
                        <span>{retryingIndex === index ? 'Subiendo...' : 'Reintentar'}</span>
                      </button>
                    )}
                    {fileObj.url && (
                      <button
                        type="button"
                        onClick={() => handleOpenFileSafe(fileObj)}
                        className={`inline-flex items-center gap-1.5 px-3 py-2 font-bold text-xs rounded-lg transition-colors border cursor-pointer ${isLegacyDead ? 'bg-rose-50 hover:bg-rose-100 text-rose-700 border-rose-200' : 'bg-indigo-50 hover:bg-indigo-100 text-indigo-700 border-indigo-200/80'}`}
                        title={isLegacyDead ? 'Enlace de servidor anterior no migrado' : 'Abrir y verificar documento'}
                      >
                        <ExternalLink className="w-3.5 h-3.5" />
                        <span>{isLegacyDead ? 'Sin conexión' : 'Ver'}</span>
                      </button>
                    )}
                    {!reportSubmitted && (
                      <button
                        type="button"
                        onClick={() => removeFile(index)}
                        className="text-slate-400 hover:text-red-500 bg-white hover:bg-red-50 border border-slate-200 p-2 rounded-lg transition-colors cursor-pointer"
                        title="Eliminar adjunto"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    )}
                  </div>
                </div>
              );})}
            </div>
            );
          })()}
        </section>

      </div>

      <SystemAlertModal
        isOpen={uploadAlert.isOpen}
        onClose={() => setUploadAlert(prev => ({ ...prev, isOpen: false }))}
        type={uploadAlert.type}
        title={uploadAlert.title}
        message={uploadAlert.message}
      />

      {/* Modal Interactivo de Selección de Expediente (El bichito de expedientes) */}
      <ExpedienteSelectorModal
        isOpen={!!activeSelectorRowId}
        onClose={() => setActiveSelectorRowId(null)}
        onSelect={handleSelectExpedienteForActuacion}
        expedientes={allCombinedExpedientes}
        currentValue={actuaciones.find(a => a.id === activeSelectorRowId)?.numeroAsunto || ''}
      />
    </div>
  );
}
