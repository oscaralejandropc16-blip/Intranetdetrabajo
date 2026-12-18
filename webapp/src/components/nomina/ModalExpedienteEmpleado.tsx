import React, { useState } from 'react';
import {
  X, User, FileText, Upload, Trash2, Eye, DollarSign,
  Award, CheckCircle2, Save, Plus, Download, Loader2,
  Image as ImageIcon, Pencil, Check, FolderOpen
} from 'lucide-react';
import {
  type PlantillaEmpleadoNomina,
  type DocumentoPersonal,
  type NovedadPersonal,
  type ReciboNomina,
  type DepartamentoPersonal,
  type TipoContratacion,
  isPagoEspecialRecibo,
  getReciboNominaTitulo,
  getReciboPeriodoTexto
} from '../../types/nomina';
import { type CapturePreviewPayload } from './ReciboCaptureAction';
import { supabaseUploadFile } from '../../lib/supabaseAdapter';
import { prepareFileForUpload } from '../../lib/fileUploadUtils';
import { exportarReciboNominaPDF } from '../../lib/pdfExportNomina';
import PaginationBar, { usePagination } from '../common/PaginationBar';

interface ModalExpedienteEmpleadoProps {
  empleado: PlantillaEmpleadoNomina;
  recibosHistoricos: ReciboNomina[];
  initialMode?: 'view' | 'edit';
  onClose: () => void;
  onSaveEmpleado: (updated: PlantillaEmpleadoNomina) => Promise<void>;
  onPreviewCapture?: (payload: CapturePreviewPayload) => void;
}

const DOC_TIPO_OPTIONS: { value: DocumentoPersonal['tipo']; label: string; badgeCls: string }[] = [
  { value: 'pago_firmado', label: 'Pago Firmado', badgeCls: 'bg-emerald-100 text-emerald-800 border-emerald-200' },
  { value: 'renuncia', label: 'Carta de Renuncia', badgeCls: 'bg-amber-100 text-amber-800 border-amber-200' },
  { value: 'finiquito', label: 'Finiquito / Liquidación', badgeCls: 'bg-purple-100 text-purple-800 border-purple-200' },
  { value: 'contrato', label: 'Contrato', badgeCls: 'bg-blue-100 text-blue-800 border-blue-200' },
  { value: 'cedula', label: 'Cédula', badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'rif', label: 'RIF', badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'residencia', label: 'Residencia', badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'cv', label: 'Currículum', badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'titulo', label: 'Título / Cert.', badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' },
  { value: 'otro', label: 'Otro Documento', badgeCls: 'bg-slate-100 text-slate-700 border-slate-200' }
];

function getDocTipoMeta(tipo: DocumentoPersonal['tipo']) {
  return DOC_TIPO_OPTIONS.find(o => o.value === tipo) || DOC_TIPO_OPTIONS[DOC_TIPO_OPTIONS.length - 1];
}

function detectDocTipoFromFilename(fileName: string, preferred: DocumentoPersonal['tipo'] | 'auto'): DocumentoPersonal['tipo'] {
  if (preferred !== 'auto') return preferred;
  const n = fileName.toLowerCase();
  if (/renuncia|egreso|retiro/.test(n)) return 'renuncia';
  if (/finiquito|liquidac|prestacion/.test(n)) return 'finiquito';
  if (/recibo|pago|nomina|quincena|utilidad|bono|firmad/.test(n)) return 'pago_firmado';
  if (/contrato|convenio/.test(n)) return 'contrato';
  if (/cedula|c\.i/.test(n)) return 'cedula';
  if (/\brif\b/.test(n)) return 'rif';
  if (/cv|curriculum|hoja/.test(n)) return 'cv';
  return 'pago_firmado';
}

export default function ModalExpedienteEmpleado({
  empleado,
  recibosHistoricos,
  initialMode = 'view',
  onClose,
  onSaveEmpleado,
  onPreviewCapture
}: ModalExpedienteEmpleadoProps) {
  const currentLoggedUser = localStorage.getItem('rd_user_name') || 'Jefatura';

  const [mode, setMode] = useState<'view' | 'edit'>(initialMode);
  const [viewTab, setViewTab] = useState<'resumen' | 'pagos'>('resumen');
  const [editTab, setEditTab] = useState<'archivos' | 'datos' | 'notas'>('archivos');
  const [docFilter, setDocFilter] = useState<'todos' | 'pagos' | 'egreso' | 'otros'>('todos');

  const [formData, setFormData] = useState<PlantillaEmpleadoNomina>({
    ...empleado,
    rif: empleado.rif || '',
    departamento: empleado.departamento || 'Legal',
    tipoContratacion: empleado.tipoContratacion || 'Nomina Interna',
    fechaIngreso: empleado.fechaIngreso || '',
    estadoLaboral: empleado.estadoLaboral || 'activo',
    fechaEgreso: empleado.fechaEgreso || '',
    motivoEgreso: empleado.motivoEgreso || '',
    telefonoEmergencia: empleado.telefonoEmergencia || '',
    direccionHabitacion: empleado.direccionHabitacion || '',
    resumenPerfil: empleado.resumenPerfil || '',
    documentos: empleado.documentos || [],
    novedades: empleado.novedades || []
  });

  const [isSaving, setIsSaving] = useState(false);
  const [saveSuccess, setSaveSuccess] = useState(false);
  const [showExtraFicha, setShowExtraFicha] = useState(false);

  // Carga múltiple directa (sin pasos obligatorios)
  const [uploadTipoTarget, setUploadTipoTarget] = useState<DocumentoPersonal['tipo'] | 'auto'>('auto');
  const [isUploadingFiles, setIsUploadingFiles] = useState(false);
  const [isDraggingOver, setIsDraggingOver] = useState(false);

  // Renombrar archivo inline opcional
  const [renamingDocId, setRenamingDocId] = useState<string | null>(null);
  const [renameDocVal, setRenameDocVal] = useState('');

  // Formulario de nueva nota / novedad
  const [novedadTipo, setNovedadTipo] = useState<NovedadPersonal['tipo']>('aumento');
  const [novedadTitulo, setNovedadTitulo] = useState('');
  const [novedadDesc, setNovedadDesc] = useState('');

  const docs = formData.documentos || [];
  const novedadesList = formData.novedades || [];
  const isRetirado = formData.estadoLaboral === 'retirado';

  const recibosEmpleado = recibosHistoricos.filter(r =>
    r.empleadoNombre.toLowerCase().trim() === empleado.nombre.toLowerCase().trim() ||
    (r.cedula && empleado.cedula && empleado.cedula !== 'V-' && r.cedula.trim() === empleado.cedula.trim())
  );
  const novedadesPagination = usePagination(novedadesList, 5);
  const pagosPagination = usePagination(recibosEmpleado, 6);

  const filteredDocs = docs.filter(d => {
    if (docFilter === 'pagos') return d.tipo === 'pago_firmado';
    if (docFilter === 'egreso') return d.tipo === 'renuncia' || d.tipo === 'finiquito';
    if (docFilter === 'otros') return !['pago_firmado', 'renuncia', 'finiquito'].includes(d.tipo);
    return true;
  });

  const handleGuardarFicha = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    setIsSaving(true);
    setSaveSuccess(false);
    try {
      await onSaveEmpleado(formData);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 3000);
    } catch (err) {
      console.error('Error guardando expediente:', err);
    } finally {
      setIsSaving(false);
    }
  };

  // Subir uno o varios PDF/fotos de un solo clic sin borrar los ya guardados
  const handleSubirVariosArchivos = async (fileList: FileList | File[]) => {
    const files = Array.from(fileList || []);
    if (files.length === 0) return;

    setIsUploadingFiles(true);
    try {
      const uploadedDocs: DocumentoPersonal[] = [];
      for (const rawFile of files) {
        const prepared = await prepareFileForUpload(rawFile);
        const tipoFinal = detectDocTipoFromFilename(prepared.name, uploadTipoTarget);
        const cleanName = `${empleado.id}_${tipoFinal}_${Date.now()}_${Math.random().toString(36).slice(2, 5)}`;
        const fileUrl = await supabaseUploadFile('evidencias', prepared, 'expedientes_personal', cleanName);

        uploadedDocs.push({
          id: `doc_${tipoFinal}_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
          tipo: tipoFinal,
          nombre: prepared.name,
          url: fileUrl,
          formato: prepared.type || 'application/pdf',
          tamanio: `${(prepared.size / 1024).toFixed(1)} KB`,
          uploadedAt: new Date().toISOString()
        });
      }

      const updatedProfile = {
        ...formData,
        documentos: [...uploadedDocs, ...(formData.documentos || [])]
      };
      setFormData(updatedProfile);
      await onSaveEmpleado(updatedProfile);
      setSaveSuccess(true);
      setTimeout(() => setSaveSuccess(false), 2500);
    } catch (e: any) {
      console.error('Error subiendo archivos:', e);
      alert(e?.message || 'Error subiendo uno o más archivos. Verifica el tamaño máximo (3,1 MB) o tu conexión.');
    } finally {
      setIsUploadingFiles(false);
      setIsDraggingOver(false);
    }
  };

  const handleCambiarTipoDoc = async (docId: string, nuevoTipo: DocumentoPersonal['tipo']) => {
    const updatedDocs = docs.map(d => (d.id === docId ? { ...d, tipo: nuevoTipo } : d));
    const updatedProfile = { ...formData, documentos: updatedDocs };
    setFormData(updatedProfile);
    await onSaveEmpleado(updatedProfile);
  };

  const handleGuardarNombreDoc = async (docId: string) => {
    const limpio = renameDocVal.trim();
    if (!limpio) {
      setRenamingDocId(null);
      return;
    }
    const updatedDocs = docs.map(d => (d.id === docId ? { ...d, nombre: limpio } : d));
    const updatedProfile = { ...formData, documentos: updatedDocs };
    setFormData(updatedProfile);
    setRenamingDocId(null);
    await onSaveEmpleado(updatedProfile);
  };

  const handleEliminarDocumento = async (docId: string) => {
    const updatedDocs = docs.filter(d => d.id !== docId);
    const updatedProfile = { ...formData, documentos: updatedDocs };
    setFormData(updatedProfile);
    await onSaveEmpleado(updatedProfile);
  };

  const handleAgregarNovedad = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!novedadTitulo.trim() || !novedadDesc.trim()) return;

    const nueva: NovedadPersonal = {
      id: `nov_${Date.now()}`,
      fecha: new Date().toLocaleDateString('es-VE'),
      tipo: novedadTipo,
      titulo: novedadTitulo.trim(),
      descripcion: novedadDesc.trim(),
      registradoPor: currentLoggedUser
    };

    const updatedNovedades = [nueva, ...novedadesList];
    const updatedProfile = { ...formData, novedades: updatedNovedades };
    setFormData(updatedProfile);
    setNovedadTitulo('');
    setNovedadDesc('');
    await onSaveEmpleado(updatedProfile);
  };

  const handleEliminarNovedad = async (id: string) => {
    const updatedNovedades = novedadesList.filter(n => n.id !== id);
    const updatedProfile = { ...formData, novedades: updatedNovedades };
    setFormData(updatedProfile);
    await onSaveEmpleado(updatedProfile);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-6 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200 overflow-y-auto">
      <div className="bg-white border-t sm:border border-blue-200 rounded-t-3xl sm:rounded-3xl max-w-4xl w-full shadow-2xl shadow-blue-950/25 overflow-hidden my-0 sm:my-auto max-h-[92vh] flex flex-col animate-in slide-in-from-bottom sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200 safe-area-pb">
        {/* Drag handle móvil */}
        <div className="sm:hidden flex justify-center pt-3 pb-1 bg-[#172554]">
          <div className="w-10 h-1 bg-white/30 rounded-full" />
        </div>

        {/* 1. Header con selector claro: Consultar vs Editar / Subir */}
        <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-4 sm:p-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-blue-800/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-11 h-11 rounded-2xl bg-white text-[#1e3a8a] font-black text-base flex items-center justify-center shadow-md shrink-0">
              {empleado.nombre.split(' ').map(n => n[0]).slice(0, 2).join('').toUpperCase()}
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-base sm:text-xl font-extrabold text-white truncate">{formData.nombre}</h2>
                {isRetirado ? (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-black uppercase bg-amber-400/25 text-amber-100 border border-amber-300/50">
                    Retirado{formData.fechaEgreso ? ` • ${formData.fechaEgreso}` : ''}
                  </span>
                ) : (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold uppercase bg-emerald-500/25 text-emerald-100 border border-emerald-300/40">
                    Activo
                  </span>
                )}
              </div>
              <p className="text-xs text-blue-100/85 font-medium truncate">
                {formData.cargo} • {formData.cedula}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 self-end sm:self-center shrink-0">
            {saveSuccess && (
              <span className="bg-emerald-500/25 text-emerald-100 text-[11px] font-bold px-2.5 py-1 rounded-xl border border-emerald-300/40 flex items-center gap-1">
                <CheckCircle2 className="w-3.5 h-3.5" /> Guardado
              </span>
            )}

            {/* Toggle Consultar vs Editar / Subir */}
            <div className="inline-flex bg-white/15 p-1 rounded-xl border border-white/25">
              <button
                type="button"
                onClick={() => setMode('view')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${mode === 'view' ? 'bg-white text-[#1e3a8a] font-black shadow-xs' : 'text-blue-100 hover:text-white'}`}
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Consultar</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('edit')}
                className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer flex items-center gap-1.5 ${mode === 'edit' ? 'bg-amber-400 text-slate-950 font-black shadow-xs' : 'text-blue-100 hover:text-white'}`}
              >
                <Pencil className="w-3.5 h-3.5" />
                <span>Editar / Subir</span>
              </button>
            </div>

            <button
              type="button"
              onClick={onClose}
              className="p-2 text-white bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl transition-colors cursor-pointer"
              title="Cerrar expediente"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* 2. Pestañas según Modo */}
        {mode === 'view' ? (
          <div className="flex overflow-x-auto gap-2 px-4 py-2 bg-slate-100 border-b border-slate-200 shrink-0 text-xs font-bold">
            <button
              type="button"
              onClick={() => setViewTab('resumen')}
              className={`px-4 py-2 rounded-xl flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${viewTab === 'resumen' ? 'bg-white text-slate-900 font-black shadow-xs ring-1 ring-slate-200' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <FolderOpen className="w-4 h-4 text-blue-600" />
              <span>Expediente y Archivos ({docs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setViewTab('pagos')}
              className={`px-4 py-2 rounded-xl flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${viewTab === 'pagos' ? 'bg-white text-slate-900 font-black shadow-xs ring-1 ring-slate-200' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <DollarSign className="w-4 h-4 text-emerald-600" />
              <span>Pagos en Sistema ({recibosEmpleado.length})</span>
            </button>
          </div>
        ) : (
          <div className="flex overflow-x-auto gap-2 px-4 py-2 bg-amber-50/80 border-b border-amber-200 shrink-0 text-xs font-bold">
            <button
              type="button"
              onClick={() => setEditTab('archivos')}
              className={`px-4 py-2 rounded-xl flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${editTab === 'archivos' ? 'bg-white text-slate-900 font-black shadow-xs ring-1 ring-amber-300' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <Upload className="w-4 h-4 text-indigo-600" />
              <span>Subir Archivos ({docs.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setEditTab('datos')}
              className={`px-4 py-2 rounded-xl flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${editTab === 'datos' ? 'bg-white text-slate-900 font-black shadow-xs ring-1 ring-amber-300' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <User className="w-4 h-4 text-blue-600" />
              <span>Editar Datos y Estado</span>
            </button>
            <button
              type="button"
              onClick={() => setEditTab('notas')}
              className={`px-4 py-2 rounded-xl flex items-center gap-2 transition-all cursor-pointer whitespace-nowrap ${editTab === 'notas' ? 'bg-white text-slate-900 font-black shadow-xs ring-1 ring-amber-300' : 'text-slate-600 hover:text-slate-900'}`}
            >
              <Award className="w-4 h-4 text-amber-600" />
              <span>Notas / Novedades ({novedadesList.length})</span>
            </button>
          </div>
        )}

        {/* 3. Contenido */}
        <div className="p-4 sm:p-6 overflow-y-auto flex-1 space-y-5">

          {/* ===================== MODO CONSULTAR (SOLO LECTURA LIMPIA) ===================== */}
          {mode === 'view' && viewTab === 'resumen' && (
            <div className="space-y-5">
              {/* Resumen compacto de datos personales / egreso */}
              <div className="bg-slate-50 rounded-2xl border border-slate-200/80 p-4 grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Cédula / RIF</span>
                  <span className="font-mono font-bold text-slate-900">
                    {formData.cedula}{formData.rif ? ` • ${formData.rif}` : ''}
                  </span>
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Teléfono / Correo</span>
                  <span className="font-semibold text-slate-800 block truncate">
                    {formData.telefono || '—'}
                  </span>
                  {formData.email && <span className="text-[11px] text-slate-500 block truncate">{formData.email}</span>}
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">Pago / Cuenta</span>
                  <span className="font-semibold text-slate-800 block">
                    {formData.tipoPago} • {formData.banco}
                  </span>
                  {!isRetirado && (
                    <span className="text-[11px] font-bold text-emerald-700">$ {formData.sueldoMensual.toFixed(2)}/mes</span>
                  )}
                </div>
                <div>
                  <span className="text-[10px] font-bold uppercase text-slate-400 block">
                    {isRetirado ? 'Salida / Motivo' : 'Departamento'}
                  </span>
                  {isRetirado ? (
                    <>
                      <span className="font-bold text-amber-800 block">{formData.fechaEgreso || 'Retirado'}</span>
                      {formData.motivoEgreso && (
                        <span className="text-[11px] text-slate-600 block truncate" title={formData.motivoEgreso}>
                          {formData.motivoEgreso}
                        </span>
                      )}
                    </>
                  ) : (
                    <>
                      <span className="font-bold text-slate-800 block">{formData.departamento || 'Legal'}</span>
                      <span className="text-[11px] text-slate-500">{formData.tipoContratacion || 'Nómina'}</span>
                    </>
                  )}
                </div>
              </div>

              {/* Archivos Guardados */}
              <div className="space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <FileText className="w-4 h-4 text-blue-600" />
                    <span>Archivos y Pagos Firmados ({docs.length})</span>
                  </h3>

                  {docs.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[11px] font-bold">
                      {[
                        { id: 'todos' as const, label: 'Todos' },
                        { id: 'pagos' as const, label: 'Pagos Firmados' },
                        { id: 'egreso' as const, label: 'Renuncia / Finiquito' },
                        { id: 'otros' as const, label: 'Contrato / Otros' }
                      ].map(f => (
                        <button
                          key={f.id}
                          type="button"
                          onClick={() => setDocFilter(f.id)}
                          className={`px-2.5 py-1 rounded-lg border cursor-pointer transition-colors ${docFilter === f.id
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50'
                            }`}
                        >
                          {f.label}
                        </button>
                      ))}
                    </div>
                  )}
                </div>

                {docs.length === 0 ? (
                  <div className="text-center py-8 bg-slate-50 rounded-2xl border border-dashed border-slate-300 space-y-2.5">
                    <p className="text-xs font-bold text-slate-600">
                      Todavía no hay archivos cargados en este expediente.
                    </p>
                    <button
                      type="button"
                      onClick={() => {
                        setMode('edit');
                        setEditTab('archivos');
                      }}
                      className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <Upload className="w-3.5 h-3.5" /> Subir Archivos Ahora
                    </button>
                  </div>
                ) : filteredDocs.length === 0 ? (
                  <div className="text-center py-6 bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-500">
                    No hay archivos en esta categoría.{' '}
                    <button type="button" onClick={() => setDocFilter('todos')} className="text-blue-700 font-bold underline cursor-pointer">
                      Ver todos
                    </button>
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white overflow-hidden">
                    {filteredDocs.map(doc => {
                      const meta = getDocTipoMeta(doc.tipo);
                      return (
                        <div key={doc.id} className="p-3 sm:px-4 flex items-center justify-between gap-3 hover:bg-slate-50/70 transition-colors">
                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className={`px-2 py-0.5 rounded-full text-[10px] font-black border shrink-0 ${meta.badgeCls}`}>
                                {meta.label}
                              </span>
                              <span className="font-bold text-xs sm:text-sm text-slate-900 truncate" title={doc.nombre}>
                                {doc.nombre}
                              </span>
                            </div>
                            <p className="text-[10px] text-slate-400 mt-0.5">
                              {doc.fechaDocumento ? `Fecha: ${doc.fechaDocumento}` : `Subido: ${new Date(doc.uploadedAt).toLocaleDateString('es-VE')}`}
                              {doc.tamanio ? ` • ${doc.tamanio}` : ''}
                            </p>
                          </div>

                          <a
                            href={doc.url || doc.base64}
                            target="_blank"
                            rel="noreferrer"
                            className="px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl inline-flex items-center gap-1.5 transition-colors shrink-0 shadow-xs"
                          >
                            <Eye className="w-3.5 h-3.5" /> Ver
                          </a>
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Notas guardadas (solo si existen) */}
              {novedadesList.length > 0 && (
                <div className="space-y-2.5">
                  <h3 className="text-sm font-black text-slate-900 flex items-center gap-2">
                    <Award className="w-4 h-4 text-amber-600" />
                    <span>Notas del Expediente ({novedadesList.length})</span>
                  </h3>
                  <div className="space-y-2">
                    {novedadesList.slice(0, 5).map(nov => (
                      <div key={nov.id} className="p-3 bg-slate-50 border border-slate-200 rounded-xl text-xs space-y-0.5">
                        <div className="flex items-center gap-2 text-[10px] text-slate-500">
                          <span className="font-black uppercase text-slate-700">{nov.tipo}</span>
                          <span>• {nov.fecha}</span>
                          <span>• {nov.registradoPor}</span>
                        </div>
                        <p className="font-bold text-slate-900">{nov.titulo}</p>
                        <p className="text-slate-600 whitespace-pre-wrap">{nov.descripcion}</p>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}

          {/* ===================== MODO EDITAR: 1. SUBIR ARCHIVOS ===================== */}
          {mode === 'edit' && editTab === 'archivos' && (
            <div className="space-y-5">
              {/* Selector opcional de etiqueta antes de elegir varios archivos */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDraggingOver(true);
                }}
                onDragLeave={() => setIsDraggingOver(false)}
                onDrop={(e) => {
                  e.preventDefault();
                  setIsDraggingOver(false);
                  if (e.dataTransfer.files?.length) {
                    void handleSubirVariosArchivos(e.dataTransfer.files);
                  }
                }}
                className={`rounded-2xl border-2 border-dashed p-5 text-center space-y-3 transition-all ${isDraggingOver
                  ? 'border-indigo-500 bg-indigo-50'
                  : 'border-indigo-300 bg-indigo-50/40'
                  }`}
              >
                <div className="flex flex-wrap items-center justify-center gap-1.5 text-[11px]">
                  <span className="text-slate-500 font-bold mr-1">Etiquetar como:</span>
                  {[
                    { val: 'auto' as const, label: 'Detectar automático' },
                    { val: 'pago_firmado' as const, label: 'Pago Firmado' },
                    { val: 'renuncia' as const, label: 'Carta de Renuncia' },
                    { val: 'finiquito' as const, label: 'Finiquito / Liq.' },
                    { val: 'contrato' as const, label: 'Contrato' },
                    { val: 'otro' as const, label: 'Otro' }
                  ].map(opt => (
                    <button
                      key={opt.val}
                      type="button"
                      onClick={() => setUploadTipoTarget(opt.val)}
                      className={`px-2.5 py-1 rounded-lg font-bold border cursor-pointer transition-colors ${uploadTipoTarget === opt.val
                        ? 'bg-indigo-600 text-white border-indigo-600'
                        : 'bg-white text-slate-600 border-slate-200 hover:bg-indigo-50'
                        }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                <label className={`inline-flex items-center justify-center gap-2 px-5 py-3 bg-indigo-600 hover:bg-indigo-700 text-white rounded-2xl text-xs sm:text-sm font-black shadow-md shadow-indigo-600/20 cursor-pointer transition-all active:scale-95 ${isUploadingFiles ? 'opacity-60 pointer-events-none' : ''}`}>
                  {isUploadingFiles ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Subiendo archivos...
                    </>
                  ) : (
                    <>
                      <Upload className="w-4 h-4" /> Elegir PDF o Fotos (puedes seleccionar varios a la vez)
                    </>
                  )}
                  <input
                    type="file"
                    multiple
                    accept=".pdf,image/png,image/jpeg,image/webp"
                    className="hidden"
                    onChange={e => {
                      if (e.target.files?.length) {
                        void handleSubirVariosArchivos(e.target.files);
                      }
                      e.target.value = '';
                    }}
                  />
                </label>

                <p className="text-[11px] text-slate-500">
                  También puedes arrastrar y soltar varios archivos aquí. Nada se sobrescribe.
                </p>
              </div>

              {/* Lista editable de todos los archivos */}
              <div className="space-y-2.5">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-500">
                  Archivos Guardados ({docs.length})
                </h4>

                {docs.length === 0 ? (
                  <div className="text-center py-6 bg-slate-50 rounded-2xl border border-slate-200 text-xs text-slate-400">
                    No hay archivos cargados aún.
                  </div>
                ) : (
                  <div className="space-y-2">
                    {docs.map(doc => (
                      <div key={doc.id} className="bg-white rounded-2xl border border-slate-200 p-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
                        <div className="min-w-0 flex-1 space-y-1">
                          {renamingDocId === doc.id ? (
                            <div className="flex items-center gap-1.5">
                              <input
                                type="text"
                                value={renameDocVal}
                                onChange={e => setRenameDocVal(e.target.value)}
                                className="flex-1 bg-slate-50 border border-blue-400 rounded-lg px-2.5 py-1 text-xs font-bold text-slate-900 outline-none"
                                autoFocus
                              />
                              <button
                                type="button"
                                onClick={() => void handleGuardarNombreDoc(doc.id)}
                                className="p-1.5 bg-emerald-600 text-white rounded-lg cursor-pointer"
                                title="Guardar nombre"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                              <button
                                type="button"
                                onClick={() => setRenamingDocId(null)}
                                className="p-1.5 bg-slate-100 text-slate-600 rounded-lg cursor-pointer"
                              >
                                <X className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <div className="flex items-center gap-1.5 min-w-0">
                              <span className="font-extrabold text-slate-900 truncate" title={doc.nombre}>
                                {doc.nombre}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingDocId(doc.id);
                                  setRenameDocVal(doc.nombre);
                                }}
                                className="p-1 text-slate-400 hover:text-blue-600 rounded cursor-pointer shrink-0"
                                title="Cambiar nombre visible"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                            </div>
                          )}
                          <div className="text-[10px] text-slate-400">
                            {doc.fechaDocumento ? `${doc.fechaDocumento} • ` : ''}
                            {doc.tamanio || 'PDF'}
                          </div>
                        </div>

                        <div className="flex items-center gap-2 shrink-0 justify-end">
                          <select
                            value={doc.tipo}
                            onChange={e => void handleCambiarTipoDoc(doc.id, e.target.value as DocumentoPersonal['tipo'])}
                            className="bg-slate-50 border border-slate-200 rounded-lg px-2 py-1.5 text-[11px] font-bold text-slate-700 outline-none focus:border-blue-500 cursor-pointer"
                          >
                            {DOC_TIPO_OPTIONS.map(opt => (
                              <option key={opt.value} value={opt.value}>{opt.label}</option>
                            ))}
                          </select>

                          <a
                            href={doc.url || doc.base64}
                            target="_blank"
                            rel="noreferrer"
                            className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold text-[11px] rounded-lg inline-flex items-center gap-1"
                          >
                            <Eye className="w-3.5 h-3.5" /> Ver
                          </a>

                          <button
                            type="button"
                            onClick={() => void handleEliminarDocumento(doc.id)}
                            className="p-1.5 bg-rose-50 hover:bg-rose-100 text-rose-600 rounded-lg transition-colors cursor-pointer"
                            title="Borrar archivo"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* ===================== MODO EDITAR: 2. DATOS Y ESTADO ===================== */}
          {mode === 'edit' && editTab === 'datos' && (
            <form onSubmit={handleGuardarFicha} className="space-y-4">
              <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5">
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Nombre Completo *</label>
                  <input
                    type="text"
                    required
                    value={formData.nombre}
                    onChange={e => setFormData({ ...formData, nombre: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Cédula *</label>
                  <input
                    type="text"
                    required
                    value={formData.cedula}
                    onChange={e => setFormData({ ...formData, cedula: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Cargo *</label>
                  <input
                    type="text"
                    required
                    value={formData.cargo}
                    onChange={e => setFormData({ ...formData, cargo: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Teléfono / WhatsApp</label>
                  <input
                    type="text"
                    placeholder="0414-1234567"
                    value={formData.telefono || ''}
                    onChange={e => setFormData({ ...formData, telefono: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Correo Electrónico</label>
                  <input
                    type="email"
                    placeholder="empleado@romanydelgado.com"
                    value={formData.email || ''}
                    onChange={e => setFormData({ ...formData, email: e.target.value })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Sueldo Mensual ($ USD)</label>
                  <input
                    type="number"
                    step="any"
                    min="0"
                    value={formData.sueldoMensual}
                    onChange={e => setFormData({ ...formData, sueldoMensual: Number(e.target.value) || 0 })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-black text-emerald-600 outline-none focus:border-blue-500"
                  />
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Departamento</label>
                  <select
                    value={formData.departamento || 'Legal'}
                    onChange={e => setFormData({ ...formData, departamento: e.target.value as DepartamentoPersonal })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="Legal">Legal / Asesoría Jurídica</option>
                    <option value="Marketing">Marketing &amp; Redes</option>
                    <option value="Contabilidad">Contabilidad &amp; Finanzas</option>
                    <option value="Servicios Generales">Servicios Generales</option>
                    <option value="Sistemas">Sistemas &amp; TI</option>
                    <option value="Administración">Administración</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Contratación</label>
                  <select
                    value={formData.tipoContratacion || 'Nomina Interna'}
                    onChange={e => setFormData({ ...formData, tipoContratacion: e.target.value as TipoContratacion })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="Nomina Interna">Nómina Interna</option>
                    <option value="Honorarios Profesionales">Honorarios Profesionales</option>
                    <option value="Servicios Externos">Servicios Externos</option>
                  </select>
                </div>
                <div>
                  <label className="text-[11px] font-bold text-slate-700 block mb-1">Frecuencia</label>
                  <select
                    value={formData.frecuenciaPago || 'quincenal'}
                    onChange={e => setFormData({ ...formData, frecuenciaPago: e.target.value as any })}
                    className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none focus:border-blue-500 cursor-pointer"
                  >
                    <option value="quincenal">Quincenal (15 y Último)</option>
                    <option value="mensual_ultimo">Mensual (El último)</option>
                  </select>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setShowExtraFicha(prev => !prev)}
                className="text-xs font-bold text-blue-700 hover:underline cursor-pointer"
              >
                {showExtraFicha ? 'Ocultar datos adicionales' : '+ Más datos (RIF, fecha ingreso, dirección, emergencia)'}
              </button>

              {showExtraFicha && (
                <div className="grid grid-cols-1 sm:grid-cols-2 md:grid-cols-3 gap-3.5 p-3.5 rounded-2xl bg-slate-50 border border-slate-200">
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">RIF</label>
                    <input
                      type="text"
                      placeholder="V-12345678-0"
                      value={formData.rif || ''}
                      onChange={e => setFormData({ ...formData, rif: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Fecha de Ingreso</label>
                    <input
                      type="date"
                      value={formData.fechaIngreso || ''}
                      onChange={e => setFormData({ ...formData, fechaIngreso: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Tel. Emergencia</label>
                    <input
                      type="text"
                      value={formData.telefonoEmergencia || ''}
                      onChange={e => setFormData({ ...formData, telefonoEmergencia: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
                    />
                  </div>
                  <div className="sm:col-span-2 md:col-span-3">
                    <label className="text-[11px] font-bold text-slate-700 block mb-1">Dirección de Habitación</label>
                    <input
                      type="text"
                      value={formData.direccionHabitacion || ''}
                      onChange={e => setFormData({ ...formData, direccionHabitacion: e.target.value })}
                      className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
                    />
                  </div>
                </div>
              )}

              {/* Estado Laboral */}
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4 space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2">
                  <div>
                    <h4 className="text-xs font-black uppercase tracking-wider text-slate-700">Estado en el Despacho</h4>
                    <p className="text-[11px] text-slate-500">
                      Si renunció o salió, pásalo a Retirado para no incluirlo en quincenas sin perder su archivo.
                    </p>
                  </div>
                  <div className="grid grid-cols-2 sm:inline-flex bg-white p-1 rounded-xl border border-slate-200 shrink-0">
                    <button
                      type="button"
                      onClick={() => setFormData({ ...formData, estadoLaboral: 'activo' })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${!isRetirado ? 'bg-emerald-600 text-white shadow-xs font-black' : 'text-slate-600 hover:text-slate-900'}`}
                    >
                      Activo
                    </button>
                    <button
                      type="button"
                      onClick={() => setFormData({
                        ...formData,
                        estadoLaboral: 'retirado',
                        fechaEgreso: formData.fechaEgreso || new Date().toISOString().split('T')[0],
                        motivoEgreso: formData.motivoEgreso || 'Renuncia voluntaria'
                      })}
                      className={`px-3 py-1.5 rounded-lg text-xs font-bold transition-all cursor-pointer ${isRetirado ? 'bg-amber-600 text-white shadow-xs font-black' : 'text-slate-600 hover:text-slate-900'}`}
                    >
                      Retirado / Renunció
                    </button>
                  </div>
                </div>

                {isRetirado && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-2 border-t border-slate-200/80">
                    <div>
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Fecha de Salida</label>
                      <input
                        type="date"
                        value={formData.fechaEgreso || ''}
                        onChange={e => setFormData({ ...formData, fechaEgreso: e.target.value })}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
                      />
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-700 block mb-1">Motivo de Salida</label>
                      <input
                        type="text"
                        placeholder="Ej: Renuncia voluntaria..."
                        value={formData.motivoEgreso || ''}
                        onChange={e => setFormData({ ...formData, motivoEgreso: e.target.value })}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
                      />
                    </div>
                  </div>
                )}
              </div>

              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={isSaving}
                  className="px-6 py-2.5 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-black text-xs shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-50"
                >
                  {isSaving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  <span>Guardar Cambios</span>
                </button>
              </div>
            </form>
          )}

          {/* ===================== MODO EDITAR: 3. NOTAS / NOVEDADES ===================== */}
          {mode === 'edit' && editTab === 'notas' && (
            <div className="space-y-5">
              <div className="bg-slate-50 border border-slate-200 rounded-2xl p-4">
                <h4 className="text-xs font-black uppercase tracking-wider text-slate-700 mb-3 flex items-center gap-1.5">
                  <Plus className="w-4 h-4 text-emerald-600" /> Agregar Nota / Novedad
                </h4>
                <form onSubmit={handleAgregarNovedad} className="space-y-3">
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                    <div>
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">Tipo</label>
                      <select
                        value={novedadTipo}
                        onChange={e => setNovedadTipo(e.target.value as any)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none cursor-pointer"
                      >
                        <option value="aumento">Aumento / Ajuste</option>
                        <option value="permiso">Permiso</option>
                        <option value="reposo">Reposo Médico</option>
                        <option value="felicitacion">Reconocimiento</option>
                        <option value="acuerdo">Acuerdo / Bono</option>
                        <option value="observacion">Llamado de Atención / Obs.</option>
                        <option value="egreso">Renuncia / Retiro</option>
                      </select>
                    </div>
                    <div className="sm:col-span-2">
                      <label className="text-[11px] font-bold text-slate-600 block mb-1">Título *</label>
                      <input
                        type="text"
                        required
                        placeholder="Ej: Acuerdo de pago o entrega de carta..."
                        value={novedadTitulo}
                        onChange={e => setNovedadTitulo(e.target.value)}
                        className="w-full bg-white border border-slate-200 rounded-xl px-3 py-2 text-xs font-semibold text-slate-900 outline-none"
                      />
                    </div>
                  </div>
                  <textarea
                    rows={2}
                    required
                    placeholder="Detalle..."
                    value={novedadDesc}
                    onChange={e => setNovedadDesc(e.target.value)}
                    className="w-full bg-white border border-slate-200 rounded-xl p-3 text-xs font-medium text-slate-800 outline-none"
                  />
                  <div className="flex justify-end">
                    <button
                      type="submit"
                      className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl font-bold text-xs flex items-center gap-1.5 cursor-pointer"
                    >
                      <Save className="w-3.5 h-3.5" /> Guardar Nota
                    </button>
                  </div>
                </form>
              </div>

              {novedadesList.length > 0 && (
                <>
                  <div className="space-y-2.5">
                    {novedadesPagination.paginatedItems.map(nov => (
                      <div key={nov.id} className="p-3.5 bg-white border border-slate-200 rounded-2xl flex items-start justify-between gap-3 text-xs">
                        <div className="space-y-0.5">
                          <div className="flex items-center gap-2 text-[10px] text-slate-400">
                            <span className="font-black uppercase text-slate-700">{nov.tipo}</span>
                            <span>• {nov.fecha}</span>
                            <span>• {nov.registradoPor}</span>
                          </div>
                          <h5 className="font-extrabold text-slate-900">{nov.titulo}</h5>
                          <p className="text-slate-600 whitespace-pre-wrap">{nov.descripcion}</p>
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleEliminarNovedad(nov.id)}
                          className="p-1.5 text-slate-400 hover:text-rose-600 rounded-lg hover:bg-rose-50 cursor-pointer shrink-0"
                          title="Eliminar nota"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))}
                  </div>
                  <PaginationBar
                    totalItems={novedadesPagination.totalItems}
                    currentPage={novedadesPagination.page}
                    pageSize={novedadesPagination.pageSize}
                    onPageChange={novedadesPagination.setPage}
                    onPageSizeChange={novedadesPagination.setPageSize}
                    itemLabel="notas"
                  />
                </>
              )}
            </div>
          )}

          {/* ===================== MODO CONSULTAR: PAGOS EN SISTEMA ===================== */}
          {mode === 'view' && viewTab === 'pagos' && (
            <div className="space-y-4">
              {recibosEmpleado.length === 0 ? (
                <div className="text-center py-10 bg-slate-50 rounded-2xl border border-slate-200/60 text-slate-400 text-xs italic">
                  Aún no hay recibos emitidos en el sistema para {formData.nombre}.
                </div>
              ) : (
                <>
                  <div className="md:hidden space-y-3">
                    {pagosPagination.paginatedItems.map(r => (
                      <div key={r.id} className="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 space-y-2.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <span className="font-mono font-bold text-slate-800 bg-white border border-slate-200 px-2 py-0.5 rounded text-[10px]">
                              {r.numeroRecibo}
                            </span>
                            <p className="font-bold text-slate-800 mt-1">
                              {isPagoEspecialRecibo(r)
                                ? `${getReciboNominaTitulo(r)} • ${getReciboPeriodoTexto(r)}`
                                : `Q${r.quincena} • Mes ${r.mes}/${r.anio} (${r.periodoInicio} al ${r.periodoFin})`}
                            </p>
                          </div>
                          <div className="text-right shrink-0">
                            <span className="font-black text-emerald-600 block">
                              Bs. {r.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                            </span>
                            <span className="text-[10px] text-slate-500 font-bold">
                              Ref. $ {r.netoPagarUsd.toFixed(2)}
                            </span>
                          </div>
                        </div>

                        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-600 pt-1 border-t border-slate-200/70">
                          <span>{r.fechaPago || 'Sin fecha'} {r.referenciaPago ? `• Ref: ${r.referenciaPago}` : ''}</span>
                          <div className="flex items-center gap-1.5">
                            {(r.comprobanteUrl || r.comprobanteBase64) && onPreviewCapture && (
                              <button
                                type="button"
                                onClick={() => onPreviewCapture({
                                  url: r.comprobanteUrl || r.comprobanteBase64 || '',
                                  title: `Comprobante • ${r.empleadoNombre} (${r.numeroRecibo})`,
                                  recibo: r
                                })}
                                className="min-h-[36px] px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 text-[11px]"
                              >
                                <ImageIcon className="w-3.5 h-3.5" /> Capture
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => exportarReciboNominaPDF(r)}
                              className="min-h-[36px] px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1.5 text-[11px]"
                            >
                              <Download className="w-3.5 h-3.5" /> PDF
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>

                  <div className="hidden md:block overflow-x-auto rounded-2xl border border-slate-200 shadow-xs">
                    <table className="w-full text-xs text-left">
                      <thead className="bg-[#dbeafe] font-extrabold uppercase text-[10px] text-[#1e3a8a] border-b border-blue-200">
                        <tr>
                          <th className="py-3 px-4">N° Recibo</th>
                          <th className="py-3 px-4">Período</th>
                          <th className="py-3 px-4">Fecha de Pago</th>
                          <th className="py-3 px-4 text-right">Monto</th>
                          <th className="py-3 px-4">Ref.</th>
                          <th className="py-3 px-4 text-center">Acción</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {pagosPagination.paginatedItems.map(r => (
                          <tr key={r.id} className="hover:bg-slate-50/70 transition-colors">
                            <td className="py-3 px-4 font-mono font-bold text-slate-800">{r.numeroRecibo}</td>
                            <td className="py-3 px-4 font-semibold text-slate-700">
                              {isPagoEspecialRecibo(r)
                                ? `${getReciboNominaTitulo(r)} • ${getReciboPeriodoTexto(r)}`
                                : `Q${r.quincena} • Mes ${r.mes}/${r.anio} (${r.periodoInicio} al ${r.periodoFin})`}
                            </td>
                            <td className="py-3 px-4 text-slate-600">{r.fechaPago || '—'}</td>
                            <td className="py-3 px-4 text-right">
                              <span className="font-black text-emerald-600 block">
                                Bs. {r.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                              </span>
                              <span className="text-[10px] text-slate-400 font-bold">
                                Ref. $ {r.netoPagarUsd.toFixed(2)}
                              </span>
                            </td>
                            <td className="py-3 px-4 font-mono text-slate-600 font-medium">
                              {r.referenciaPago || '—'}
                            </td>
                            <td className="py-3 px-4 text-center">
                              <div className="inline-flex items-center gap-1.5">
                                {(r.comprobanteUrl || r.comprobanteBase64) && onPreviewCapture && (
                                  <button
                                    type="button"
                                    onClick={() => onPreviewCapture({
                                      url: r.comprobanteUrl || r.comprobanteBase64 || '',
                                      title: `Comprobante • ${r.empleadoNombre} (${r.numeroRecibo})`,
                                      recibo: r
                                    })}
                                    className="px-2.5 py-1.5 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 border border-emerald-200 font-bold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 text-[11px]"
                                    title="Ver capture"
                                  >
                                    <ImageIcon className="w-3.5 h-3.5" /> Capture
                                  </button>
                                )}
                                <button
                                  type="button"
                                  onClick={() => exportarReciboNominaPDF(r)}
                                  className="px-3 py-1.5 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold rounded-lg transition-colors cursor-pointer inline-flex items-center gap-1 text-[11px]"
                                >
                                  <Download className="w-3.5 h-3.5" /> PDF
                                </button>
                              </div>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>

                  <PaginationBar
                    totalItems={pagosPagination.totalItems}
                    currentPage={pagosPagination.page}
                    pageSize={pagosPagination.pageSize}
                    onPageChange={pagosPagination.setPage}
                    onPageSizeChange={pagosPagination.setPageSize}
                    itemLabel="recibos"
                  />
                </>
              )}
            </div>
          )}

        </div>

        {/* 4. Footer */}
        <div className="bg-slate-50 p-3.5 sm:px-5 border-t border-slate-200 flex items-center justify-between gap-2 shrink-0">
          <span className="text-[11px] text-slate-500 font-medium">
            {mode === 'view' ? 'Modo lectura • Solo consulta' : 'Modo edición • Los archivos se guardan al instante'}
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-5 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 font-bold text-xs rounded-xl transition-colors cursor-pointer"
          >
            Cerrar
          </button>
        </div>
      </div>
    </div>
  );
}
