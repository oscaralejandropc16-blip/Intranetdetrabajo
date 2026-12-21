import { useState, useEffect, useMemo } from 'react';
import {
  Wallet, Download, CheckCircle2, Award,
  FileText, Search, RefreshCw, Building2,
  Eye, Image as ImageIcon, X,
  MessageSquare, Send, Loader2, Info
} from 'lucide-react';
import {
  type ReciboNomina,
  isPagoEspecialRecibo,
  isSameNominaPerson,
  getReciboNominaTitulo,
  getReciboPeriodoTexto,
  NOTA_POLITICA_NOMINA_EXTRAS,
  NOTA_CANAL_DUDAS_NOMINA,
  CONSULTA_NOMINA_MOTIVOS,
  buildMensajeConsultaNominaChat
} from '../../types/nomina';
import {
  formatFechaConstanciaLarga,
  getTipoConstanciaEtiquetaCorta,
  type ConstanciaLaboral
} from '../../types/constancias';
import { supabaseGetConstanciasLaborales, supabaseGetRecibosNomina, checkIsSistemas } from '../../lib/supabaseAdapter';
import { enviarAlertaCorreoConsultaNomina } from '../../lib/emailClient';
import { submitToServer } from '../../lib/api';
import { exportarReciboNominaPDF } from '../../lib/pdfExportNomina';
import { exportarConstanciaLaboralPDF } from '../../lib/pdfExportConstancia';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';
import PaginationBar, { usePagination } from '../common/PaginationBar';

interface ModuloNominaEmpleadoProps {
  onOpenChat?: (target?: string) => void;
}

export default function ModuloNominaEmpleado({ onOpenChat }: ModuloNominaEmpleadoProps) {
  const currentUserName = localStorage.getItem('rd_user_name') || 'Carmen Luisa';

  const [recibos, setRecibos] = useState<ReciboNomina[]>([]);
  const [misConstancias, setMisConstancias] = useState<ConstanciaLaboral[]>([]);
  const [loading, setLoading] = useState<boolean>(true);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [previewCapture, setPreviewCapture] = useState<{ url: string; title: string } | null>(null);
  const [consultaRecibo, setConsultaRecibo] = useState<ReciboNomina | null>(null);
  const [consultaDestinatario, setConsultaDestinatario] = useState<'Jefatura' | 'Victor Roman' | 'Luis Delgado'>('Jefatura');
  const [consultaMotivo, setConsultaMotivo] = useState<string>(CONSULTA_NOMINA_MOTIVOS[0]);
  const [consultaDias, setConsultaDias] = useState<string>('');
  const [consultaDetalle, setConsultaDetalle] = useState<string>('');
  const [enviandoConsulta, setEnviandoConsulta] = useState<boolean>(false);

  const [systemAlert, setSystemAlert] = useState<{
    isOpen: boolean;
    type: AlertType;
    title: string;
    message: string;
    showCancel?: boolean;
    confirmText?: string;
    cancelText?: string;
    onConfirm?: () => void;
  }>({
    isOpen: false,
    type: 'info',
    title: '',
    message: ''
  });

  const fetchMisRecibos = async () => {
    setLoading(true);
    try {
      // Filtrar por el nombre del usuario conectado (si es Óscar/Sistemas, usar 'oscar' para match exacto con su ficha)
      const filterTarget = checkIsSistemas(currentUserName) ? 'oscar' : currentUserName;
      const myEmail = (() => {
        try {
          return localStorage.getItem('rd_user_email') || '';
        } catch {
          return '';
        }
      })();
      const [data, constList] = await Promise.all([
        supabaseGetRecibosNomina(filterTarget),
        supabaseGetConstanciasLaborales().catch(() => []),
      ]);
      // Solo mostrar aquellos en estado 'pagado'
      const pagados = data.filter(r => r.estado === 'pagado');
      setRecibos(pagados);
      const propias = (constList || []).filter(c =>
        isSameNominaPerson(c.trabajadorNombre, currentUserName, c.trabajadorEmail, myEmail)
      );
      setMisConstancias(propias);
    } catch (err) {
      console.error('Error cargando recibos del empleado:', err);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchMisRecibos();
  }, [currentUserName]);

  // Recibo más reciente (última quincena pagada)
  const ultimoRecibo = useMemo(() => {
    if (recibos.length === 0) return null;
    return recibos[0];
  }, [recibos]);

  // Filtrado por buscador
  const filteredRecibos = useMemo(() => {
    return recibos.filter(r => {
      const q = searchQuery.toLowerCase();
      return r.numeroRecibo.toLowerCase().includes(q) ||
        r.periodoInicio.includes(q) ||
        r.periodoFin.includes(q) ||
        (r.categoriaEspecial ? r.categoriaEspecial.toLowerCase().includes(q) : false) ||
        (r.periodoReferenciaTexto ? r.periodoReferenciaTexto.toLowerCase().includes(q) : false) ||
        (r.mes && String(r.mes).includes(q));
    });
  }, [recibos, searchQuery]);

  const recibosPagination = usePagination(filteredRecibos, 6);

  // Descarga de PDF
  const handleDescargar = async (recibo: ReciboNomina) => {
    setDownloadingId(recibo.id);
    try {
      await exportarReciboNominaPDF(recibo);
    } catch (e: any) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error de Descarga',
        message: 'No se pudo generar el archivo PDF del recibo.'
      });
    } finally {
      setDownloadingId(null);
    }
  };

  const handleAbrirConsulta = (recibo: ReciboNomina) => {
    setConsultaRecibo(recibo);
    setConsultaDestinatario('Jefatura');
    setConsultaMotivo(CONSULTA_NOMINA_MOTIVOS[0]);
    setConsultaDias('');
    setConsultaDetalle('');
  };

  const handleEnviarConsultaChat = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!consultaRecibo || enviandoConsulta) return;
    if (!consultaDetalle.trim()) {
      setSystemAlert({
        isOpen: true,
        type: 'warning',
        title: 'Describe tu consulta',
        message: 'Indica brevemente qué días asististe, qué actividades realizaste o cuál es tu duda sobre el pago.'
      });
      return;
    }

    setEnviandoConsulta(true);
    try {
      const msgBody = buildMensajeConsultaNominaChat({
        recibo: consultaRecibo,
        motivo: consultaMotivo,
        diasReportados: consultaDias,
        detalle: consultaDetalle
      });
      const msgId = typeof crypto !== 'undefined' && crypto.randomUUID
        ? crypto.randomUUID()
        : `nom_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      const dateIso = new Date().toISOString().split('T')[0];

      await submitToServer('/rd-intranet/v1/chat/send', {
        id: msgId,
        mensaje: msgBody,
        author: currentUserName,
        author_role: 'empleado',
        is_jefatura: false,
        recipient: consultaDestinatario,
        date: dateIso
      });

      const mailRes = await enviarAlertaCorreoConsultaNomina({
        recibo: consultaRecibo,
        destinatario: consultaDestinatario,
        motivo: consultaMotivo,
        diasReportados: consultaDias,
        detalle: consultaDetalle,
        empleadoNombre: currentUserName
      });

      window.dispatchEvent(new Event('rd_employee_messages_updated'));
      const targetForChat = consultaDestinatario === 'Jefatura' ? 'Victor Roman' : consultaDestinatario;
      const reciboNum = consultaRecibo.numeroRecibo;
      setConsultaRecibo(null);

      const correoConfirmTxt = mailRes.ok && mailRes.sent.length > 0
        ? ` Además se envió aviso automático a ${mailRes.sent.join(' y ')}.`
        : '';

      setSystemAlert({
        isOpen: true,
        type: 'success',
        title: 'Consulta Enviada a Jefatura',
        message: `Tu reporte sobre el recibo ${reciboNum} se envió directo al Chat en Vivo de ${consultaDestinatario === 'Jefatura' ? 'Jefatura (Víctor Román / Luis Delgado)' : consultaDestinatario}.${correoConfirmTxt}\n\nRecuerda que los días adicionales verificados se cuadran y pagan en la 2da quincena.`,
        showCancel: Boolean(onOpenChat),
        confirmText: onOpenChat ? 'Ver en Chat en Vivo' : 'Entendido',
        cancelText: 'Cerrar',
        onConfirm: () => {
          setSystemAlert(prev => ({ ...prev, isOpen: false }));
          if (onOpenChat) onOpenChat(targetForChat);
        }
      });
    } catch (err: any) {
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'No se pudo enviar',
        message: err?.message || 'Error al enviar tu consulta al Chat en Vivo. Inténtalo de nuevo.'
      });
    } finally {
      setEnviandoConsulta(false);
    }
  };

  return (
    <div className="space-y-6 animate-in fade-in duration-200">
      {/* 1. Encabezado con Estética Ejecutiva */}
      <div className="bg-white border border-blue-200 rounded-3xl p-4 sm:p-6 lg:p-7 text-slate-900 shadow-md shadow-blue-950/8 relative overflow-hidden">
        <div className="relative z-10 flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <div className="inline-flex items-center gap-2 px-3 py-1 bg-blue-100/80 text-[#1e3a8a] border border-blue-200 rounded-full text-xs font-bold uppercase tracking-wider mb-2.5">
              <Building2 className="w-3.5 h-3.5 text-blue-700" /> Portal del Trabajador • Román & Delgado
            </div>
            <h2 className="text-2xl sm:text-3xl font-extrabold tracking-tight text-slate-900 flex items-center gap-3">
              <span className="w-11 h-11 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shrink-0 shadow-md shadow-blue-900/20">
                <Wallet className="w-6 h-6" />
              </span>
              Mi Nómina &amp; Pagos
            </h2>
            <p className="text-slate-500 text-xs sm:text-sm mt-1 max-w-xl font-normal leading-relaxed">
              Consulta el desglose de tus pagos quincenales, asignaciones, retenciones de ley y descarga tus comprobantes oficiales con membrete formal.
            </p>
          </div>

          <button
            onClick={fetchMisRecibos}
            className="px-4 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center gap-2 transition-all cursor-pointer border border-slate-200 shrink-0 shadow-2xs"
          >
            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Actualizar
          </button>
        </div>

        <div className="relative z-10 mt-4 pt-4 border-t border-blue-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-slate-700 leading-relaxed">
            <Info className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
            <div>
              <strong className="text-slate-900">Política de Días Adicionales y Consultas:</strong>{' '}
              <span>{NOTA_POLITICA_NOMINA_EXTRAS} </span>
              <span className="text-slate-600">{NOTA_CANAL_DUDAS_NOMINA}</span>
            </div>
          </div>
          {ultimoRecibo && (
            <button
              type="button"
              onClick={() => handleAbrirConsulta(ultimoRecibo)}
              className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-800 border border-blue-200 text-xs font-extrabold inline-flex items-center justify-center gap-1.5 transition-all cursor-pointer shrink-0 whitespace-nowrap"
            >
              <MessageSquare className="w-3.5 h-3.5 text-blue-600" />
              <span>Reportar Duda / Días Extra</span>
            </button>
          )}
        </div>
      </div>

      {/* Reconocimientos y Constancias Emitidas para este Colaborador */}
      {misConstancias.length > 0 && (
        <div className="bg-gradient-to-r from-amber-50/80 via-white to-blue-50/40 border border-amber-300/80 rounded-3xl p-4 sm:p-5 shadow-sm space-y-3">
          <div className="flex items-center gap-2.5">
            <span className="w-9 h-9 rounded-2xl bg-amber-100 text-amber-800 border border-amber-200 flex items-center justify-center shrink-0">
              <Award className="w-5 h-5" />
            </span>
            <div>
              <h3 className="text-sm sm:text-base font-black text-slate-900">
                Mis Certificados &amp; Constancias ({misConstancias.length})
              </h3>
              <p className="text-[11px] text-slate-500">
                Reconocimientos y constancias oficiales emitidas por Jefatura y guardadas en KANT.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
            {misConstancias.map(c => (
              <div
                key={c.id}
                className="bg-white rounded-2xl border border-amber-200/80 p-3.5 flex items-center justify-between gap-3 shadow-2xs"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-1.5 mb-0.5">
                    <span className="font-mono text-[10px] font-bold bg-slate-100 px-1.5 py-0.5 rounded text-slate-700">
                      {c.numeroCorrelativo}
                    </span>
                    <span className="text-[10px] font-black text-amber-800 bg-amber-50 border border-amber-200 px-2 py-0.5 rounded-full">
                      {getTipoConstanciaEtiquetaCorta(c.tipo)}{c.periodoTexto ? ` • ${c.periodoTexto}` : ''}
                    </span>
                  </div>
                  <div className="text-xs font-extrabold text-slate-900 truncate">{c.trabajadorCargo}</div>
                  <div className="text-[10px] text-slate-500">
                    Emitido el {formatFechaConstanciaLarga(c.fechaEmision)}
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void exportarConstanciaLaboralPDF(c)}
                  className="px-3 py-2 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-1.5 shrink-0 cursor-pointer shadow-xs"
                >
                  <Download className="w-3.5 h-3.5" /> PDF
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* 2. Tarjeta Destacada de Último Pago */}
      {ultimoRecibo && (
        <div className="bg-white border border-emerald-200 border-l-4 border-l-emerald-600 bg-gradient-to-r from-emerald-50/55 via-white to-white rounded-3xl p-4 sm:p-6 lg:p-7 text-slate-900 shadow-md shadow-blue-950/8 relative overflow-hidden">
          <div className="flex flex-col xl:flex-row justify-between items-start xl:items-center gap-5">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 px-3 py-1 bg-emerald-100 text-emerald-800 rounded-full text-[11px] font-extrabold uppercase tracking-wider mb-2">
                <CheckCircle2 className="w-4 h-4 text-emerald-600" /> Último Pago Acreditado
              </div>
              <h3 className="text-xl sm:text-2xl font-extrabold text-slate-900 flex flex-wrap items-center gap-2">
                {isPagoEspecialRecibo(ultimoRecibo) ? (
                  <>
                    <span>{getReciboNominaTitulo(ultimoRecibo)} • {getReciboPeriodoTexto(ultimoRecibo)}</span>
                    <span className="px-2 py-0.5 bg-amber-50 text-amber-800 border border-amber-200 font-bold text-[11px] rounded-full uppercase tracking-wider">
                      Pago Especial
                    </span>
                  </>
                ) : (
                  <>
                    <span>{ultimoRecibo.modalidadLiquidacion === 'mensual_completo' ? 'Sueldo Mensual Completo' : 'Quincena'} del {ultimoRecibo.periodoInicio} al {ultimoRecibo.periodoFin}</span>
                    {ultimoRecibo.modalidadLiquidacion === 'mensual_completo' && (
                      <span className="px-2 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 font-bold text-[11px] rounded-full uppercase tracking-wider">
                        El Último (100%)
                      </span>
                    )}
                  </>
                )}
              </h3>
              <p className="text-xs text-slate-600 mt-1.5 flex flex-wrap items-center gap-2">
                <span>Recibo Nº {ultimoRecibo.numeroRecibo}</span>
                <span>•</span>
                <span>Acreditado vía {ultimoRecibo.tipoPago} ({ultimoRecibo.banco}{ultimoRecibo.numeroCuenta ? ` • Cta: ••${ultimoRecibo.numeroCuenta.replace(/\D/g, '').slice(-4)}` : ''})</span>
                {ultimoRecibo.referenciaPago && (
                  <>
                    <span>•</span>
                    <span className="px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-md font-mono font-bold">
                      Ref: {ultimoRecibo.referenciaPago}
                    </span>
                  </>
                )}
                {ultimoRecibo.fechaPago && (
                  <>
                    <span>•</span>
                    <span>Fecha: {ultimoRecibo.fechaPago}</span>
                  </>
                )}
              </p>
            </div>

            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-3 w-full xl:w-auto shrink-0">
              {/* Monto Principal en Bolívares */}
              <div className="bg-white border border-emerald-200 px-5 py-3 rounded-2xl text-left sm:text-right shadow-sm shrink-0">
                <span className="text-[10px] font-bold uppercase tracking-wider text-slate-500 block whitespace-nowrap">Monto Neto Acreditado</span>
                <span className="text-xl sm:text-2xl font-black text-emerald-700 block whitespace-nowrap mt-0.5">
                  Bs. {ultimoRecibo.netoPagarVes > 0
                    ? ultimoRecibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })
                    : (ultimoRecibo.netoPagarUsd * (ultimoRecibo.tasaCambio || 1)).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                </span>
                <span className="text-xs font-bold text-slate-600 block whitespace-nowrap">
                  Ref. $ {ultimoRecibo.netoPagarUsd.toFixed(2)} {ultimoRecibo.tasaCambio ? `• Tasa BCV: ${ultimoRecibo.tasaCambio.toFixed(2)}` : ''}
                </span>
              </div>

              {/* Botones de Acción */}
              <div className="flex flex-wrap sm:flex-nowrap items-center gap-2 w-full sm:w-auto shrink-0">
                {(ultimoRecibo.comprobanteBase64 || ultimoRecibo.comprobanteUrl) && (
                  <button
                    onClick={() => setPreviewCapture({
                      url: ultimoRecibo.comprobanteBase64 || ultimoRecibo.comprobanteUrl || '',
                      title: isPagoEspecialRecibo(ultimoRecibo)
                        ? `Capture • ${getReciboNominaTitulo(ultimoRecibo)}`
                        : `Capture de Pago • Quincena ${ultimoRecibo.periodoInicio} al ${ultimoRecibo.periodoFin}`
                    })}
                    className="min-h-[44px] px-4 py-3 bg-slate-50 hover:bg-slate-100 text-slate-700 font-bold rounded-2xl text-xs flex items-center justify-center gap-2 transition-all cursor-pointer border border-slate-200 shadow-2xs whitespace-nowrap"
                    title="Ver capture o comprobante bancario"
                  >
                    <Eye className="w-4 h-4 text-emerald-600" />
                    <span>Capture</span>
                  </button>
                )}

                <button
                  onClick={() => handleAbrirConsulta(ultimoRecibo)}
                  className="min-h-[44px] px-4 py-3 bg-blue-50 hover:bg-blue-100 text-blue-800 font-bold rounded-2xl text-xs flex items-center justify-center gap-2 transition-all cursor-pointer border border-blue-200 whitespace-nowrap"
                  title="Enviar duda, inconformidad o días adicionales al Chat en Vivo con Jefatura"
                >
                  <MessageSquare className="w-4 h-4 text-blue-600" />
                  <span>Duda / Días Extra</span>
                </button>

                <button
                  onClick={() => handleDescargar(ultimoRecibo)}
                  disabled={downloadingId === ultimoRecibo.id}
                  className="flex-1 min-h-[44px] sm:flex-none px-5 py-3 bg-gradient-to-r from-[#172554] to-[#1d4ed8] hover:from-[#1e3a8a] hover:to-[#2563eb] text-white font-extrabold rounded-2xl text-xs sm:text-sm shadow-md shadow-blue-900/20 flex items-center justify-center gap-2 transition-all cursor-pointer disabled:opacity-50 whitespace-nowrap active:scale-95"
                >
                  <Download className="w-4 h-4 shrink-0" />
                  <span>{downloadingId === ultimoRecibo.id ? 'Descargando...' : 'Descargar Recibo (PDF)'}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* 3. Listado Completo de Historial */}
      <div className="bg-white rounded-3xl border border-slate-200/80 p-4 sm:p-6 lg:p-8 shadow-sm space-y-6">
        <div className="flex flex-col sm:flex-row justify-between items-start sm:items-center gap-4">
          <div>
            <h3 className="text-lg font-bold text-slate-900 flex items-center gap-2">
              <FileText className="w-5 h-5 text-blue-600" /> Histórico de Recibos y Comprobantes
            </h3>
            <p className="text-slate-500 text-xs mt-0.5">
              Todos tus recibos oficiales quedan guardados y listos para descargar en cualquier momento.
            </p>
          </div>

          <div className="relative w-full sm:w-72">
            <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              placeholder="Buscar por fecha, mes o recibo..."
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                recibosPagination.resetPage();
              }}
              className="w-full bg-slate-50 border border-slate-200 rounded-2xl pl-10 pr-4 py-2 text-xs font-bold text-slate-800 outline-none focus:border-emerald-500 transition-all"
            />
          </div>
        </div>

        {filteredRecibos.length === 0 ? (
          <div className="text-center py-12 bg-slate-50 rounded-2xl border border-dashed border-slate-300">
            <Wallet className="w-12 h-12 text-slate-300 mx-auto mb-3" />
            <p className="text-slate-700 font-bold text-sm">No hay recibos de nómina emitidos aún</p>
            <p className="text-slate-400 text-xs mt-1">
              Apenas la Jefatura procese y emita tu pago quincenal, recibirás una notificación y el comprobante aparecerá disponible aquí.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {recibosPagination.paginatedItems.map(recibo => (
              <div
                key={recibo.id}
                className="bg-slate-50 hover:bg-white rounded-2xl border border-slate-200 p-5 transition-all shadow-sm hover:shadow-md flex flex-col justify-between"
              >
                <div>
                  <div className="flex justify-between items-start mb-3">
                    <span className="px-2.5 py-0.5 bg-slate-200 text-slate-700 rounded-md font-mono text-[10px] font-bold">
                      {recibo.numeroRecibo}
                    </span>
                    <span className="inline-flex items-center gap-1 px-2 py-0.5 bg-emerald-100 text-emerald-800 rounded-full text-[10px] font-black uppercase">
                      <CheckCircle2 className="w-3 h-3 text-emerald-600" /> Pagado
                    </span>
                  </div>

                  <h4 className="font-extrabold text-slate-900 text-sm flex items-center justify-between gap-2">
                    {isPagoEspecialRecibo(recibo) ? (
                      <span>{getReciboNominaTitulo(recibo)}</span>
                    ) : (
                      <span>{recibo.modalidadLiquidacion === 'mensual_completo' ? 'Mes Completo (El Último)' : `Quincena ${recibo.quincena}`} • {recibo.mes}/{recibo.anio}</span>
                    )}
                  </h4>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {isPagoEspecialRecibo(recibo)
                      ? `${getReciboPeriodoTexto(recibo)}${recibo.fechaPago ? ` • ${recibo.fechaPago.split(' ')[0]}` : ''}`
                      : `${recibo.periodoInicio} al ${recibo.periodoFin}`}
                  </p>

                  {recibo.referenciaPago && (
                    <div className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 bg-slate-200/80 rounded-md text-[10px] font-bold text-slate-700">
                      <span>Ref: {recibo.referenciaPago}</span>
                    </div>
                  )}

                  <div className="mt-3 pt-3 border-t border-slate-200/80 grid grid-cols-2 gap-2 text-xs">
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Devengado</span>
                      <span className="font-bold text-emerald-600">$ {recibo.totalDevengado.toFixed(2)}</span>
                    </div>
                    <div>
                      <span className="text-[10px] font-bold text-slate-400 uppercase block">Deducciones</span>
                      <span className="font-bold text-rose-500">
                        {recibo.totalDeducciones > 0 ? `$ -${recibo.totalDeducciones.toFixed(2)}` : '—'}
                      </span>
                    </div>
                  </div>

                  {/* Neto Cobrado Destacado en Bs. */}
                  <div className="mt-3 bg-white p-3 rounded-xl border border-slate-200 flex justify-between items-center">
                    <span className="text-xs font-black text-slate-700">Neto Cobrado:</span>
                    <div className="text-right">
                      <span className="text-base font-black text-emerald-600 block">
                        Bs. {recibo.netoPagarVes > 0
                          ? recibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })
                          : (recibo.netoPagarUsd * (recibo.tasaCambio || 1)).toLocaleString('es-VE', { minimumFractionDigits: 2 })}
                      </span>
                      <span className="text-[10px] font-bold text-slate-400 block">
                        Ref. $ {recibo.netoPagarUsd.toFixed(2)}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-4 pt-3 border-t border-slate-200 flex flex-wrap sm:flex-nowrap items-center gap-2">
                  {(recibo.comprobanteBase64 || recibo.comprobanteUrl) && (
                    <button
                      onClick={() => setPreviewCapture({
                        url: recibo.comprobanteBase64 || recibo.comprobanteUrl || '',
                        title: `Capture de Pago • Recibo ${recibo.numeroRecibo}`
                      })}
                      className="min-h-[38px] px-3 py-2 bg-slate-100 hover:bg-slate-200 text-slate-700 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer"
                      title="Ver capture bancario"
                    >
                      <Eye className="w-3.5 h-3.5 text-emerald-600" />
                      <span>Capture</span>
                    </button>
                  )}

                  <button
                    onClick={() => handleAbrirConsulta(recibo)}
                    className="min-h-[38px] px-3 py-2 bg-amber-50 hover:bg-amber-100 text-amber-800 border border-amber-200 rounded-xl text-xs font-bold flex items-center justify-center gap-1.5 transition-all cursor-pointer whitespace-nowrap"
                    title="Reportar duda o días adicionales al Chat de Jefatura"
                  >
                    <MessageSquare className="w-3.5 h-3.5 text-amber-700" />
                    <span>Duda / Extra</span>
                  </button>

                  <button
                    onClick={() => handleDescargar(recibo)}
                    disabled={downloadingId === recibo.id}
                    className="flex-1 min-h-[38px] py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold flex items-center justify-center gap-2 transition-all cursor-pointer shadow-md shadow-blue-600/20 disabled:opacity-50 active:scale-95"
                  >
                    <Download className="w-4 h-4 shrink-0" />
                    <span>{downloadingId === recibo.id ? 'Descargando...' : 'Descargar PDF'}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}
        <PaginationBar
          totalItems={recibosPagination.totalItems}
          currentPage={recibosPagination.page}
          pageSize={recibosPagination.pageSize}
          onPageChange={recibosPagination.setPage}
          onPageSizeChange={recibosPagination.setPageSize}
          itemLabel="recibos"
          pageSizeOptions={[6, 12, 24, 48]}
        />
      </div>

      {/* Modal Buzón de Consulta de Nómina -> Chat en Vivo Jefatura */}
      {consultaRecibo && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <form
            onSubmit={handleEnviarConsultaChat}
            className="bg-white border border-blue-200 rounded-3xl max-w-lg w-full overflow-hidden shadow-2xl shadow-blue-950/25 flex flex-col max-h-[92dvh]"
          >
            <div className="p-4 sm:p-5 border-b border-blue-800/60 flex items-center justify-between gap-3 text-white bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] shrink-0">
              <div className="min-w-0">
                <span className="text-[10px] font-black uppercase tracking-wider text-sky-200 block">
                  Chat Directo con Jefatura • KANT
                </span>
                <h3 className="font-extrabold text-sm sm:text-base truncate text-white">
                  Consultar / Reportar Días Extra ({consultaRecibo.numeroRecibo})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setConsultaRecibo(null)}
                className="p-1.5 bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl text-white transition-colors cursor-pointer shrink-0"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-4 sm:p-5 flex-1 min-h-0 overflow-y-auto overscroll-contain space-y-4">
              <div className="p-3 rounded-2xl bg-blue-50 border border-blue-200 text-xs text-blue-900 leading-relaxed">
                <strong>Recuerda:</strong> {NOTA_POLITICA_NOMINA_EXTRAS} Este mensaje llegará directo al <strong>Chat en Vivo de Jefatura</strong> en KANT (no necesitas escribir al WhatsApp personal).
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="text-[11px] font-black uppercase text-slate-600 block mb-1">
                    Enviar a
                  </label>
                  <select
                    value={consultaDestinatario}
                    onChange={(e) => setConsultaDestinatario(e.target.value as 'Jefatura' | 'Victor Roman' | 'Luis Delgado')}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-blue-500"
                  >
                    <option value="Jefatura">Jefatura (Víctor Román / Luis Delgado)</option>
                    <option value="Victor Roman">Dr. Víctor Román</option>
                    <option value="Luis Delgado">Dr. Luis Delgado</option>
                  </select>
                </div>

                <div>
                  <label className="text-[11px] font-black uppercase text-slate-600 block mb-1">
                    Motivo
                  </label>
                  <select
                    value={consultaMotivo}
                    onChange={(e) => setConsultaMotivo(e.target.value)}
                    className="w-full px-3 py-2.5 rounded-xl border border-slate-200 bg-slate-50 text-xs font-bold text-slate-800 outline-none focus:border-blue-500"
                  >
                    {CONSULTA_NOMINA_MOTIVOS.map((m) => (
                      <option key={m} value={m}>{m}</option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="text-[11px] font-black uppercase text-slate-600 block mb-1">
                  Días o fechas específicas (opcional)
                </label>
                <input
                  type="text"
                  value={consultaDias}
                  onChange={(e) => setConsultaDias(e.target.value)}
                  placeholder="Ej: Sábado 12/12 y Domingo 13/12"
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-semibold text-slate-800 outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="text-[11px] font-black uppercase text-slate-600 block mb-1">
                  Qué asististe a hacer / Detalle de tu consulta *
                </label>
                <textarea
                  rows={4}
                  value={consultaDetalle}
                  onChange={(e) => setConsultaDetalle(e.target.value)}
                  placeholder="Ej: Tal día asistí al despacho / tribunal y realicé estas diligencias; o tengo duda con el monto del descuento..."
                  required
                  className="w-full px-3.5 py-2.5 rounded-xl border border-slate-200 bg-white text-xs font-medium text-slate-800 outline-none focus:border-blue-500 resize-none"
                />
              </div>
            </div>

            <div className="p-3.5 px-5 border-t border-slate-200 bg-slate-50 flex items-center justify-end gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => setConsultaRecibo(null)}
                className="px-4 py-2.5 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={enviandoConsulta || !consultaDetalle.trim()}
                className="px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold inline-flex items-center gap-2 shadow-sm cursor-pointer disabled:opacity-60"
              >
                {enviandoConsulta ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />}
                <span>{enviandoConsulta ? 'Enviando...' : 'Enviar al Chat de Jefatura'}</span>
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal de Previsualización de Capture */}
      {previewCapture && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-6 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
          <div className="bg-white border border-blue-200 rounded-3xl max-w-2xl w-full overflow-hidden shadow-2xl shadow-blue-950/25 flex flex-col max-h-[90vh]">
            <div className="p-4 px-6 border-b border-blue-800/60 flex items-center justify-between text-white bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8]">
              <div className="flex items-center gap-2">
                <ImageIcon className="w-5 h-5 text-sky-200" />
                <h3 className="font-extrabold text-sm sm:text-base truncate text-white">{previewCapture.title}</h3>
              </div>
              <button
                type="button"
                onClick={() => setPreviewCapture(null)}
                className="p-1.5 bg-white/15 hover:bg-white/25 border border-white/25 rounded-xl text-white transition-colors cursor-pointer"
              >
                <X className="w-5 h-5" />
              </button>
            </div>
            <div className="p-4 flex-1 min-h-0 overflow-y-auto overscroll-contain flex flex-col items-center bg-slate-50 min-h-[250px]">
              <img
                src={previewCapture.url}
                alt="Capture de pago bancario"
                className="my-auto max-w-full max-h-[70vh] object-contain rounded-2xl border border-slate-200 shadow-md"
              />
            </div>
            <div className="p-3 px-6 border-t border-slate-200 flex justify-end gap-3 bg-slate-50 shrink-0">
              <a
                href={previewCapture.url}
                download="Comprobante_Pago_Nomina.jpg"
                className="px-4 py-2 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-bold inline-flex items-center gap-2 transition-all shadow-sm cursor-pointer"
              >
                <Download className="w-4 h-4" /> Descargar Imagen
              </a>
              <button
                type="button"
                onClick={() => setPreviewCapture(null)}
                className="px-4 py-2 bg-slate-200 hover:bg-slate-300 text-slate-700 rounded-xl text-xs font-bold transition-colors cursor-pointer"
              >
                Cerrar
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Modal de Alerta */}
      <SystemAlertModal
        isOpen={systemAlert.isOpen}
        type={systemAlert.type}
        title={systemAlert.title}
        message={systemAlert.message}
        showCancel={systemAlert.showCancel}
        confirmText={systemAlert.confirmText}
        cancelText={systemAlert.cancelText}
        onConfirm={systemAlert.onConfirm}
        onClose={() => setSystemAlert(prev => ({ ...prev, isOpen: false }))}
      />
    </div>
  );
}
