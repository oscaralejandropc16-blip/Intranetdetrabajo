import React, { useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { Calendar, Clock, Plus, CheckCircle2, Building, FileText, CheckSquare, X } from 'lucide-react';
import type { AudienciaSemanal, AsuntoNuevo, SeguimientoPendiente } from '../../types/expedientes';
import { syncGlobalModalScrollLock } from '../../lib/modalScrollLock';

interface PlanificacionSemanalProps {
  audiencias: AudienciaSemanal[];
  asuntosNuevos: AsuntoNuevo[];
  seguimientos: SeguimientoPendiente[];
  onAddAudiencia: (aud: AudienciaSemanal) => void;
  onAddAsuntoNuevo: (asn: AsuntoNuevo) => void;
  onAddSeguimiento: (seg: SeguimientoPendiente) => void;
  onToggleSeguimientoEstatus: (id: string) => void;
}

export default function PlanificacionSemanal({
  audiencias,
  asuntosNuevos,
  seguimientos,
  onAddAudiencia,
  onAddAsuntoNuevo,
  onAddSeguimiento,
  onToggleSeguimientoEstatus
}: PlanificacionSemanalProps) {
  const [activeSubTab, setActiveSubTab] = useState<'audiencias' | 'asuntos' | 'seguimientos'>('audiencias');
  const [showAddModal, setShowAddModal] = useState(false);

  // Form states
  const [formType, setFormType] = useState<'audiencia' | 'asunto' | 'seguimiento'>('audiencia');

  // Form campos Audiencia
  const [audExpediente, setAudExpediente] = useState('');
  const [audJuzgado, setAudJuzgado] = useState('');
  const [audPartes, setAudPartes] = useState('');
  const [audFecha, setAudFecha] = useState(new Date().toISOString().split('T')[0]);
  const [audHora, setAudHora] = useState('09:00');
  const [audTipo] = useState('Audiencia Preliminar');
  const [audAbogado] = useState('');

  // Form campos Asunto Nuevo
  const [asnCliente, setAsnCliente] = useState('');
  const [asnMateria, setAsnMateria] = useState('');
  const [asnTribunal, setAsnTribunal] = useState('');
  const [asnFecha] = useState(new Date().toISOString().split('T')[0]);
  const [asnResponsable] = useState('');

  // Form campos Seguimiento
  const [segExpediente, setSegExpediente] = useState('');
  const [segDesc, setSegDesc] = useState('');
  const [segPrioridad, setSegPrioridad] = useState<'Alta' | 'Media' | 'Baja'>('Alta');
  const [segAsignado] = useState('');

  useEffect(() => {
    syncGlobalModalScrollLock();
    return () => { syncGlobalModalScrollLock(); };
  }, [showAddModal]);

  const handleSubmitForm = (e: React.FormEvent) => {
    e.preventDefault();
    if (formType === 'audiencia') {
      if (!audExpediente || !audJuzgado) return;
      const newAud: AudienciaSemanal = {
        id: 'aud-' + Date.now(),
        numeroExpediente: audExpediente,
        juzgado: audJuzgado,
        partes: audPartes || 'Partes sin especificar',
        fechaAudiencia: audFecha,
        horaAudiencia: audHora,
        tipoAudiencia: audTipo,
        estatus: 'Programada',
        abogadoAsignado: audAbogado || 'Abogado asignado'
      };
      onAddAudiencia(newAud);
    } else if (formType === 'asunto') {
      if (!asnCliente || !asnMateria) return;
      const newAsn: AsuntoNuevo = {
        id: 'asn-' + Date.now(),
        cliente: asnCliente,
        materia: asnMateria,
        tribunalDestino: asnTribunal || 'Tribunal por asignar',
        fechaEstimadaIntroduccion: asnFecha,
        estatus: 'Listo para introducir',
        responsable: asnResponsable || 'Abogado a cargo',
        detalles: 'Registrado desde la planificación semanal.'
      };
      onAddAsuntoNuevo(newAsn);
    } else {
      if (!segDesc) return;
      const newSeg: SeguimientoPendiente = {
        id: 'seg-' + Date.now(),
        numeroExpediente: segExpediente || 'Sin expediente',
        descripcion: segDesc,
        fechaLimite: new Date().toISOString().split('T')[0],
        prioridad: segPrioridad,
        estatus: 'Pendiente',
        asignadoA: segAsignado || 'Asistente Legal'
      };
      onAddSeguimiento(newSeg);
    }
    setShowAddModal(false);
  };

  return (
    <div className="space-y-6">

      {/* Selector de sub-sección y Botón Agregar */}
      <div className="flex flex-col sm:flex-row justify-between items-stretch sm:items-center gap-3 sm:gap-4 bg-white/95 p-3 sm:p-4 border border-blue-100 rounded-2xl shadow-xs min-w-0">
        <div className="flex items-center gap-1.5 sm:gap-2 overflow-x-auto scrollbar-none w-full sm:w-auto pb-0.5 sm:pb-0">
          <button
            onClick={() => setActiveSubTab('audiencias')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-2 ${activeSubTab === 'audiencias'
              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/20'
              : 'text-slate-600 hover:text-blue-700 bg-blue-50/70 border border-blue-100'
              }`}
          >
            <Calendar className="w-4 h-4" />
            Audiencias Fijadas ({audiencias.length})
          </button>

          <button
            onClick={() => setActiveSubTab('asuntos')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-2 ${activeSubTab === 'asuntos'
              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/20'
              : 'text-slate-600 hover:text-blue-700 bg-blue-50/70 border border-blue-100'
              }`}
          >
            <FileText className="w-4 h-4" />
            Asuntos Nuevos por Introducir ({asuntosNuevos.length})
          </button>

          <button
            onClick={() => setActiveSubTab('seguimientos')}
            className={`px-4 py-2 rounded-xl text-xs font-bold transition-all whitespace-nowrap cursor-pointer flex items-center gap-2 ${activeSubTab === 'seguimientos'
              ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/20'
              : 'text-slate-600 hover:text-blue-700 bg-blue-50/70 border border-blue-100'
              }`}
          >
            <CheckSquare className="w-4 h-4" />
            Seguimientos de Oficina ({seguimientos.length})
          </button>
        </div>

        <button
          onClick={() => {
            setFormType(activeSubTab === 'audiencias' ? 'audiencia' : activeSubTab === 'asuntos' ? 'asunto' : 'seguimiento');
            setShowAddModal(true);
          }}
          className="bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold px-4 py-2.5 rounded-xl text-xs uppercase tracking-wider flex items-center gap-2 shadow-md shadow-blue-500/20 cursor-pointer w-full sm:w-auto justify-center"
        >
          <Plus className="w-4 h-4" />
          Nuevo Registro
        </button>
      </div>

      {/* SUB-VISTA 1: AUDIENCIAS */}
      {activeSubTab === 'audiencias' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4 min-w-0">
          {audiencias.length === 0 ? (
            <div className="md:col-span-2 bg-white/95 border border-blue-100 p-8 rounded-2xl text-center text-slate-500 text-sm shadow-xs">
              No hay audiencias fijadas para esta semana.
            </div>
          ) : (
            audiencias.map((aud) => (
              <div key={aud.id} className="bg-white border border-blue-200 p-4 sm:p-5 rounded-2xl space-y-3 hover:border-blue-400 hover:-translate-y-0.5 transition-all shadow-md shadow-blue-950/8 min-w-0">
                <div className="flex flex-wrap justify-between items-start gap-2">
                  <span className="bg-blue-50 border border-blue-200/80 text-blue-700 text-xs font-bold px-2.5 py-1 rounded-lg">
                    EXP #{aud.numeroExpediente}
                  </span>
                  <span className="text-xs font-semibold text-slate-500 flex items-center gap-1">
                    <Clock className="w-3.5 h-3.5 text-sky-600 shrink-0" /> {aud.fechaAudiencia} - {aud.horaAudiencia}
                  </span>
                </div>

                <div className="min-w-0">
                  <h4 className="text-sm sm:text-base font-extrabold text-slate-900 break-words">{aud.partes}</h4>
                  <p className="text-xs text-slate-500 flex items-center gap-1.5 mt-1 font-medium break-words">
                    <Building className="w-3.5 h-3.5 text-blue-600 shrink-0" /> {aud.juzgado}
                  </p>
                </div>

                <div className="bg-blue-50/60 p-3 rounded-xl border border-blue-100/80 text-xs space-y-1 break-words">
                  <p className="text-slate-700 font-medium"><span className="text-slate-500 font-bold uppercase">Tipo:</span> {aud.tipoAudiencia}</p>
                  <p className="text-slate-700 font-medium"><span className="text-slate-500 font-bold uppercase">Abogado:</span> {aud.abogadoAsignado}</p>
                  {aud.notas && <p className="text-indigo-700 italic mt-1 font-sans">"{aud.notas}"</p>}
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUB-VISTA 2: ASUNTOS NUEVOS POR INTRODUCIR */}
      {activeSubTab === 'asuntos' && (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4 min-w-0">
          {asuntosNuevos.length === 0 ? (
            <div className="md:col-span-2 bg-white/95 border border-blue-100 p-8 rounded-2xl text-center text-slate-500 text-sm shadow-xs">
              No hay asuntos nuevos por introducir programados.
            </div>
          ) : (
            asuntosNuevos.map((asn) => (
              <div key={asn.id} className="bg-white border border-blue-200 p-4 sm:p-5 rounded-2xl space-y-3 hover:border-blue-400 hover:-translate-y-0.5 transition-all shadow-md shadow-blue-950/8 min-w-0">
                <div className="flex flex-wrap justify-between items-start gap-2">
                  <span className="bg-emerald-50 border border-emerald-200 text-emerald-700 text-xs font-bold px-2.5 py-1 rounded-lg">
                    {asn.estatus}
                  </span>
                  <span className="text-xs text-slate-500 font-medium">
                    Est. Ingreso: <strong className="text-slate-900">{asn.fechaEstimadaIntroduccion}</strong>
                  </span>
                </div>

                <div className="min-w-0">
                  <h4 className="text-sm sm:text-base font-extrabold text-slate-900 break-words">{asn.cliente}</h4>
                  <p className="text-xs text-blue-700 font-semibold mt-0.5 break-words">{asn.materia}</p>
                </div>

                <div className="bg-blue-50/60 p-3 rounded-xl border border-blue-100/80 text-xs space-y-1 break-words">
                  <p className="text-slate-700"><span className="text-slate-500 font-bold uppercase">Tribunal:</span> {asn.tribunalDestino}</p>
                  <p className="text-slate-700"><span className="text-slate-500 font-bold uppercase">Responsable:</span> {asn.responsable}</p>
                  <p className="text-slate-500 italic mt-1">{asn.detalles}</p>
                </div>
              </div>
            ))
          )}
        </div>
      )}

      {/* SUB-VISTA 3: SEGUIMIENTOS DE OFICINA */}
      {activeSubTab === 'seguimientos' && (
        <div className="space-y-3 min-w-0">
          {seguimientos.length === 0 ? (
            <div className="bg-white/95 border border-blue-100 p-8 rounded-2xl text-center text-slate-500 text-sm shadow-xs">
              No hay seguimientos registrados.
            </div>
          ) : (
            seguimientos.map((seg) => (
              <div
                key={seg.id}
                onClick={() => onToggleSeguimientoEstatus(seg.id)}
                className={`p-3.5 sm:p-4 rounded-2xl border transition-all cursor-pointer flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 shadow-xs min-w-0 ${seg.estatus === 'Completado'
                  ? 'bg-slate-50/90 border-slate-200 text-slate-400'
                  : 'bg-white/95 border-blue-100 hover:border-blue-300 text-slate-900'
                  }`}
              >
                <div className="flex items-start sm:items-center gap-3 min-w-0 flex-1">
                  <div className={`w-6 h-6 rounded-lg border flex items-center justify-center shrink-0 mt-0.5 sm:mt-0 transition-colors ${seg.estatus === 'Completado'
                    ? 'bg-emerald-50 border-emerald-300 text-emerald-600'
                    : 'border-blue-200 hover:border-blue-500 bg-white'
                    }`}>
                    {seg.estatus === 'Completado' && <CheckCircle2 className="w-4 h-4" />}
                  </div>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-xs font-bold text-blue-700">EXP #{seg.numeroExpediente}</span>
                      <span className={`text-[10px] font-bold px-2 py-0.5 rounded-md ${seg.prioridad === 'Alta' ? 'bg-rose-50 text-rose-700 border border-rose-200' : 'bg-blue-50 text-slate-600 border border-blue-100'
                        }`}>
                        Prioridad {seg.prioridad}
                      </span>
                    </div>
                    <p className={`text-sm font-semibold mt-0.5 break-words ${seg.estatus === 'Completado' ? 'line-through text-slate-400' : 'text-slate-900'}`}>
                      {seg.descripcion}
                    </p>
                    <p className="text-xs text-slate-500 mt-0.5">Asignado a: {seg.asignadoA}</p>
                  </div>
                </div>

                <span className={`self-end sm:self-center shrink-0 text-xs font-bold px-3 py-1 rounded-xl border ${seg.estatus === 'Completado'
                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
                  : 'bg-indigo-50 text-indigo-700 border-indigo-200'
                  }`}>
                  {seg.estatus}
                </span>
              </div>
            ))
          )}
        </div>
      )}

      {/* Modal para Agregar Nuevo Registro */}
      {showAddModal && createPortal(
        <div className="fixed inset-0 z-[70] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/45 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white/98 border-t sm:border border-blue-100 w-full max-w-lg max-h-[92dvh] overflow-y-auto overscroll-contain p-5 sm:p-6 rounded-t-3xl sm:rounded-3xl shadow-2xl shadow-blue-950/15 space-y-4 safe-area-pb">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base sm:text-lg font-extrabold text-slate-900 uppercase tracking-wide">
                Registrar {formType === 'audiencia' ? 'Audiencia Fijada' : formType === 'asunto' ? 'Asunto Nuevo' : 'Seguimiento'}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-600 cursor-pointer shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSubmitForm} className="space-y-4">
              {formType === 'audiencia' && (
                <>
                  <div>
                    <label className="text-xs text-slate-600 font-bold uppercase block mb-1">N° Expediente *</label>
                    <input
                      type="text"
                      required
                      placeholder="Ej. 57.380"
                      value={audExpediente}
                      onChange={(e) => setAudExpediente(e.target.value)}
                      className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Tribunal / Juzgado *</label>
                    <input
                      type="text"
                      required
                      placeholder="Ej. Tribunal 2do"
                      value={audJuzgado}
                      onChange={(e) => setAudJuzgado(e.target.value)}
                      className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Partes Involucradas</label>
                    <input
                      type="text"
                      placeholder="Ej. Pedro Pérez vs. María Gómez"
                      value={audPartes}
                      onChange={(e) => setAudPartes(e.target.value)}
                      className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Fecha</label>
                      <input
                        type="date"
                        value={audFecha}
                        onChange={(e) => setAudFecha(e.target.value)}
                        className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Hora</label>
                      <input
                        type="time"
                        value={audHora}
                        onChange={(e) => setAudHora(e.target.value)}
                        className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      />
                    </div>
                  </div>
                </>
              )}

              {formType === 'asunto' && (
                <>
                  <div>
                    <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Cliente / Solicitante *</label>
                    <input
                      type="text"
                      required
                      placeholder="Nombre del cliente"
                      value={asnCliente}
                      onChange={(e) => setAsnCliente(e.target.value)}
                      className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Materia / Procedimiento *</label>
                    <input
                      type="text"
                      required
                      placeholder="Ej. Divorcio, Cobro de Bolívares..."
                      value={asnMateria}
                      onChange={(e) => setAsnMateria(e.target.value)}
                      className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </div>
                  <div>
                    <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Tribunal Destino</label>
                    <input
                      type="text"
                      placeholder="Ej. Tribunal 1ro MSE"
                      value={asnTribunal}
                      onChange={(e) => setAsnTribunal(e.target.value)}
                      className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </div>
                </>
              )}

              {formType === 'seguimiento' && (
                <>
                  <div>
                    <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Descripción de la Gestión *</label>
                    <input
                      type="text"
                      required
                      placeholder="Ej. Retirar oficio de embargo"
                      value={segDesc}
                      onChange={(e) => setSegDesc(e.target.value)}
                      className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                    />
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                    <div>
                      <label className="text-xs text-slate-600 font-bold uppercase block mb-1">N° Expediente Asociado</label>
                      <input
                        type="text"
                        placeholder="Ej. 57.380"
                        value={segExpediente}
                        onChange={(e) => setSegExpediente(e.target.value)}
                        className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      />
                    </div>
                    <div>
                      <label className="text-xs text-slate-600 font-bold uppercase block mb-1">Prioridad</label>
                      <select
                        value={segPrioridad}
                        onChange={(e) => setSegPrioridad(e.target.value as 'Alta' | 'Media' | 'Baja')}
                        className="w-full p-3 bg-slate-50 focus:bg-white border border-blue-100 rounded-xl text-slate-900 text-sm outline-none cursor-pointer focus:ring-2 focus:ring-blue-500/20 focus:border-blue-400"
                      >
                        <option value="Alta">Alta</option>
                        <option value="Media">Media</option>
                        <option value="Baja">Baja</option>
                      </select>
                    </div>
                  </div>
                </>
              )}

              <div className="flex justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setShowAddModal(false)}
                  className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 text-xs font-bold rounded-xl cursor-pointer transition-colors"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  className="px-5 py-2 bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white text-xs font-bold rounded-xl shadow-md shadow-blue-500/20 transition-all cursor-pointer"
                >
                  Guardar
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
