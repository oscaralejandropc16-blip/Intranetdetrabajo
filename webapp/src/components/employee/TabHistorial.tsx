import { useState, useEffect, Fragment } from 'react';
import { History, Download, CheckCircle2, AlertCircle, Clock, MapPin, FileText, Paperclip, ExternalLink, File, ChevronDown, ChevronUp, MessageSquare, ChevronLeft, ChevronRight } from 'lucide-react';
import api from '../../lib/api';
import { normalizeSupervisorName, formatTime12h, checkIsJefatura, sortHistoryDesc, splitAndNormalizeBitacoraBooks } from '../../lib/supabaseAdapter';
import { cleanLocationForPdf } from '../../lib/locationUtils';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import SystemAlertModal, { type AlertType } from '../common/SystemAlertModal';
import AttendanceReportModal from '../common/AttendanceReportModal';
import type { EvidenceItem } from '../../types/libros';

interface BitacoraHistorial {
  id: number;
  date: string;
  clockIn: string;
  clockOut: string;
  status: string;
  comentario_admin?: string;
  supervisado_por?: string;
  ubicacionEntrada?: string;
  ubicacionSalida?: string;
  pdfBase64: string;
  content?: string;
  actuaciones?: any[];
  ingresos?: any[];
  programaciones?: any[];
  evidences?: EvidenceItem[];
}

export default function TabHistorial() {
  const currentLoggedUser = localStorage.getItem('rd_user_name') || '';
  const isJefaturaUser = checkIsJefatura(currentLoggedUser, localStorage.getItem('rd_is_admin') === 'true');
  const userKey = currentLoggedUser.toLowerCase().replace(/[^a-z0-9]/g, '_');
  const userCacheKey = `rd_cached_user_history_${userKey}`;

  // Helper para verificar que la bitácora pertenece estrictamente al usuario logueado
  const isBitacoraOfCurrentUser = (item: any): boolean => {
    if (!currentLoggedUser) return true;
    const author = (item.user || item.author_name || item.author || '').toLowerCase();
    const cleanCurrent = currentLoggedUser.toLowerCase();

    if (cleanCurrent.includes('mariela')) {
      return author.includes('mariela');
    }
    if (cleanCurrent.includes('carmen')) {
      return author.includes('carmen');
    }
    if (cleanCurrent.includes('hector')) {
      return author.includes('hector');
    }
    if (cleanCurrent.includes('oscar')) {
      return author.includes('oscar');
    }
    if (cleanCurrent.includes('luis')) {
      return author.includes('luis') && !author.includes('carmen');
    }
    if (cleanCurrent.includes('victor')) {
      return author.includes('victor');
    }
    return author.includes(cleanCurrent);
  };

  const [historial, setHistorial] = useState<BitacoraHistorial[]>(() => {
    try {
      // Limpiar caché legacy compartida si existía
      localStorage.removeItem('rd_cached_user_history');
      const cached = localStorage.getItem(userCacheKey);
      if (cached) {
        const parsed = JSON.parse(cached);
        if (Array.isArray(parsed)) {
          return parsed.filter(isBitacoraOfCurrentUser).sort(sortHistoryDesc);
        }
      }
      return [];
    } catch (e) {
      return [];
    }
  });
  const [loading, setLoading] = useState(true);
  const [showAttendanceModal, setShowAttendanceModal] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const itemsPerPage = 6;
  const [systemAlert, setSystemAlert] = useState<{ isOpen: boolean; type: AlertType; title: string; message: string }>({
    isOpen: false,
    type: 'info',
    title: '',
    message: ''
  });

  useEffect(() => {
    const fetchHistory = async () => {
      try {
        const response = await api.get('/rd-intranet/v1/my-history', {
          params: { user: currentLoggedUser }
        });
        if (response.data && Array.isArray(response.data)) {
          const parsedData = response.data.map((r: any) => {
            const parseJson = (val: any) => {
              if (Array.isArray(val)) return val;
              if (typeof val === 'string') {
                try { return JSON.parse(val); } catch (e) { return []; }
              }
              return [];
            };
            const books = splitAndNormalizeBitacoraBooks(
              r.actuaciones ?? r.tareas,
              r.ingresos,
              r.programaciones,
              r.content || r.resumen || ''
            );
            return {
              ...r,
              actuaciones: books.actuaciones,
              ingresos: books.ingresos,
              programaciones: books.programaciones,
              evidences: parseJson(r.evidences)
            };
          });

          // Filtrar rigurosamente que solo pertenezcan al usuario logueado y ordenar del más reciente al más viejo (DESC)
          const strictlyMyData = parsedData.filter(isBitacoraOfCurrentUser).sort(sortHistoryDesc);
          setHistorial(strictlyMyData);
          try {
            localStorage.setItem(userCacheKey, JSON.stringify(strictlyMyData));
          } catch (e) { }
        } else {
          setHistorial([]);
        }
      } catch (error) {
        console.error('Error cargando el historial', error);
      } finally {
        setLoading(false);
      }
    };
    fetchHistory();
  }, [currentLoggedUser]);

  const toggleExpand = (id: number) => {
    setExpandedId(expandedId === id ? null : id);
  };

  const openMap = (locationStr: string) => {
    if (!locationStr || locationStr === 'N/A') return;
    const coords = locationStr.split('|||')[0];
    window.open(`https://www.google.com/maps/search/?api=1&query=${coords}`, '_blank');
  };

  const generateFallbackPdf = async (bitacora: BitacoraHistorial) => {
    try {
      const doc = new jsPDF({ orientation: 'landscape', compress: true });

      let logoBase64: string | null = null;
      try {
        logoBase64 = await new Promise<string | null>((resolve) => {
          const img = new Image();
          img.crossOrigin = 'Anonymous';
          img.onload = () => {
            const canvas = document.createElement('canvas');
            const maxDim = 120;
            let w = img.width || 120;
            let h = img.height || 120;
            if (w > maxDim || h > maxDim) {
              if (w > h) { h = Math.round((h * maxDim) / w); w = maxDim; }
              else { w = Math.round((w * maxDim) / h); h = maxDim; }
            }
            canvas.width = w;
            canvas.height = h;
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.drawImage(img, 0, 0, w, h);
              resolve(canvas.toDataURL('image/png', 0.8));
            } else { resolve(null); }
          };
          img.onerror = () => resolve(null);
          img.src = '/logo.png';
        });
      } catch (e) {
        console.warn('No se pudo cargar o redimensionar el logo para PDF', e);
      }

      if (logoBase64 && (doc as any).GState) {
        try {
          doc.setGState(new (doc as any).GState({ opacity: 0.07 }));
          doc.addImage(logoBase64, 'PNG', 98, 55, 100, 100, 'logo', 'FAST');
          doc.setGState(new (doc as any).GState({ opacity: 1.0 }));
        } catch (e) { }
      }

      let finalY = 62;

      doc.setFillColor(248, 250, 252);
      doc.setDrawColor(226, 232, 240);
      doc.roundedRect(14, 34, 269, 22, 2.5, 2.5, 'FD');

      doc.setFontSize(9.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      const userName = (bitacora as any).user || (bitacora as any).author_name || (bitacora as any).userName || localStorage.getItem('rd_user_name') || 'Empleado';
      doc.text('EMPLEADO:', 18, 42);
      doc.setFont('helvetica', 'normal');
      doc.text(userName, 45, 42);

      doc.setFont('helvetica', 'bold');
      doc.text('HORARIO:', 18, 51);
      doc.setFont('helvetica', 'normal');
      doc.text(`Entrada: ${formatTime12h(bitacora.clockIn)}   —   Salida: ${formatTime12h(bitacora.clockOut)}`, 45, 51);

      doc.setFont('helvetica', 'bold');
      doc.text('UBICACIÓN ENTRADA:', 135, 42);
      doc.setFont('helvetica', 'normal');
      const cleanLocIn = cleanLocationForPdf(bitacora.ubicacionEntrada);
      doc.text(cleanLocIn, 180, 42, { maxWidth: 95 });

      doc.setFont('helvetica', 'bold');
      doc.text('UBICACIÓN SALIDA:', 135, 51);
      doc.setFont('helvetica', 'normal');
      const cleanLocOut = cleanLocationForPdf(bitacora.ubicacionSalida);
      doc.text(cleanLocOut, 180, 51, { maxWidth: 95 });

      const parseJsonArray = (data: any) => {
        if (!data) return [];
        if (Array.isArray(data)) return data;
        if (typeof data === 'string') {
          try {
            const parsed = JSON.parse(data);
            return Array.isArray(parsed) ? parsed : [];
          } catch (e) {
            return [];
          }
        }
        return [];
      };

      const books = splitAndNormalizeBitacoraBooks(
        bitacora.actuaciones,
        bitacora.ingresos,
        bitacora.programaciones,
        bitacora.content || ''
      );
      const parsedActuaciones = books.actuaciones;
      const parsedIngresos = books.ingresos;
      const parsedProgramaciones = books.programaciones;
      const parsedEvidences = parseJsonArray(bitacora.evidences);

      // 1. Libro de Actuaciones
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('1. LIBRO DE ACTUACIONES DIARIAS (REGISTRO DE TRÁMITES Y DILIGENCIAS)', 14, finalY + 5);

      let actData: any[][] = [];
      if (parsedActuaciones.length > 0) {
        actData = parsedActuaciones.map((a: any) => [a.hora || 'N/A', a.numeroAsunto || 'N/A', a.partes || 'N/A', a.actuacion || 'N/A', a.observaciones || '']);
      } else if (bitacora.content && typeof bitacora.content === 'string' && bitacora.content.trim() !== '') {
        let cleanContent = bitacora.content.replace(/<[^>]*>?/gm, '').trim();
        if (cleanContent.includes('PROGRAMACIÓN FUTURA:')) {
          cleanContent = cleanContent.split('PROGRAMACIÓN FUTURA:')[0].replace('REPORTE HOY:', '').trim();
        }
        if (cleanContent === '' || cleanContent.toLowerCase().includes('sin actuaciones hoy')) {
          actData = [['—', '—', '—', 'Sin actuaciones o trámites registrados en esta jornada', '—']];
        } else {
          actData = [['—', '—', '—', cleanContent || 'Sin detalle adicional', '—']];
        }
      } else {
        actData = [['—', '—', '—', 'Sin actuaciones o trámites registrados en esta jornada', '—']];
      }

      autoTable(doc, {
        startY: finalY + 8,
        head: [['HORA', 'N° ASUNTO', 'PARTES INVOLUCRADAS', 'ACTUACIÓN / DILIGENCIA', 'OBSERVACIONES']],
        body: actData,
        theme: 'grid',
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        alternateRowStyles: { fillColor: [252, 253, 254] },
        styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
        margin: { left: 14, right: 14 }
      });
      finalY = (doc as any).lastAutoTable.finalY + 12;

      // 2. Libro de Ingresos
      if (finalY > 155) { doc.addPage('landscape'); finalY = 32; }
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('2. LIBRO DE INGRESOS (CAUSAS Y ASUNTOS ASIGNADOS)', 14, finalY + 5);

      let ingData: any[][] = [];
      if (parsedIngresos.length > 0) {
        ingData = parsedIngresos.map((i: any) => [i.tipo || 'N/A', i.numeroExpediente || 'N/A', i.organismoTribunal || 'N/A', i.partes || 'N/A', i.resumen || 'N/A', i.observaciones || '']);
      } else {
        ingData = [['—', '—', '—', '—', 'Sin nuevos ingresos o causas registradas en esta jornada', '—']];
      }

      autoTable(doc, {
        startY: finalY + 8,
        head: [['TIPO ASUNTO', 'N° EXPEDIENTE', 'TRIBUNAL / ORGANISMO', 'PARTES', 'SÍNTESIS DEL ASUNTO', 'OBSERVACIONES']],
        body: ingData,
        theme: 'grid',
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        alternateRowStyles: { fillColor: [252, 253, 254] },
        styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
        margin: { left: 14, right: 14 }
      });
      finalY = (doc as any).lastAutoTable.finalY + 12;

      // 3. Libro de Programación
      if (finalY > 155) { doc.addPage('landscape'); finalY = 32; }
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('3. LIBRO DE PROGRAMACIÓN (AGENDA DE ACTUACIONES FUTURAS)', 14, finalY + 5);

      let progData: any[][] = [];
      if (parsedProgramaciones.length > 0) {
        progData = parsedProgramaciones.map((p: any) => [`${p.fecha || ''} ${p.hora || ''}`.trim() || 'N/A', p.organismoTribunal || 'N/A', p.tipoActuacion || 'N/A', p.resumen || '—', p.observaciones || '—']);
      } else {
        progData = [['—', '—', '—', 'Sin programación o agenda futura registrada en la jornada', '—']];
      }

      autoTable(doc, {
        startY: finalY + 8,
        head: [['FECHA Y HORA', 'TRIBUNAL / LUGAR', 'ACTUACIÓN A REALIZAR', 'SÍNTESIS', 'OBSERVACIONES / INSTRUCCIONES']],
        body: progData,
        theme: 'grid',
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        alternateRowStyles: { fillColor: [252, 253, 254] },
        styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
        margin: { left: 14, right: 14 }
      });
      finalY = (doc as any).lastAutoTable.finalY + 12;

      // 4. Archivos Adjuntos a las Actuaciones
      if (finalY > 155) { doc.addPage('landscape'); finalY = 32; }
      doc.setFontSize(10.5);
      doc.setTextColor(15, 23, 42);
      doc.setFont('helvetica', 'bold');
      doc.text('4. ARCHIVOS Y EVIDENCIAS ADJUNTAS', 14, finalY + 5);

      let evData: any[][] = [];
      if (parsedEvidences.length > 0) {
        evData = parsedEvidences.map((ev: any) => [ev.name || 'Archivo Adjunto', ev.note || 'Sin nota explicativa', ev.url || 'Almacenado en servidor']);
      } else {
        evData = [['Sin archivos adjuntos', 'No se anexaron evidencias o documentos digitales en este día', '—']];
      }

      autoTable(doc, {
        startY: finalY + 8,
        head: [['NOMBRE DEL ARCHIVO', 'DESCRIPCIÓN / NOTA EXPLICATIVA', 'ENLACE CENTRAL']],
        body: evData,
        theme: 'grid',
        headStyles: { fillColor: [241, 245, 249], textColor: [15, 23, 42], fontStyle: 'bold', fontSize: 8.5, cellPadding: 3, lineColor: [203, 213, 225], lineWidth: 0.2 },
        bodyStyles: { fontSize: 8, textColor: [30, 41, 59], cellPadding: 3 },
        alternateRowStyles: { fillColor: [252, 253, 254] },
        styles: { lineColor: [226, 232, 240], lineWidth: 0.15 },
        margin: { left: 14, right: 14 }
      });

      const totalPages = (doc as any).internal.getNumberOfPages();
      for (let i = 1; i <= totalPages; i++) {
        doc.setPage(i);
        doc.setDrawColor(203, 213, 225);
        doc.setLineWidth(0.4);
        doc.line(14, 24, 283, 24);

        if (logoBase64) {
          try {
            doc.addImage(logoBase64, 'PNG', 14, 4, 24, 17, 'logo', 'FAST');
            if ((doc as any).GState) {
              doc.setGState(new (doc as any).GState({ opacity: 0.03 }));
            }
            doc.addImage(logoBase64, 'PNG', 98, 55, 100, 100, 'logo', 'FAST');
            if ((doc as any).GState) {
              doc.setGState(new (doc as any).GState({ opacity: 1.0 }));
            }
          } catch (e) { }
        }

        doc.setFont('helvetica', 'bold');
        doc.setFontSize(13);
        doc.setTextColor(15, 23, 42);
        doc.text('ROMÁN & DELGADO  |  ABOGADOS', logoBase64 ? 42 : 14, 11);
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text('SISTEMA INTEGRAL DE BITÁCORAS Y CONTROL DE GESTIÓN OFICIAL (KANT)', logoBase64 ? 42 : 14, 17.5);
        doc.setFontSize(11);
        doc.setTextColor(15, 23, 42);
        doc.text('REPORTE OFICIAL DE JORNADA', 283, 11, { align: 'right' });
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8.5);
        doc.setTextColor(100, 116, 139);
        doc.text(`Fecha: ${bitacora.date} — Empleado: ${userName}`, 283, 17.5, { align: 'right' });

        doc.setDrawColor(226, 232, 240);
        doc.line(14, 196, 283, 196);
        doc.setFont('helvetica', 'normal');
        doc.setFontSize(8);
        doc.setTextColor(100, 116, 139);
        doc.text('Román & Delgado Abogados — Documento Oficial Confidencial de Uso Interno (Plataforma KANT)', 14, 201);
        doc.text(`Página ${i} de ${totalPages}`, 283, 201, { align: 'right' });
      }

      const pdfBlob = doc.output('blob');
      const blobUrl = URL.createObjectURL(pdfBlob);
      const newWin = window.open(blobUrl, '_blank');
      if (!newWin) {
        doc.save(`Bitacora_${userName}_${bitacora.date}_OFICIAL.pdf`);
      }
    } catch (error) {
      console.error('Error generando PDF de respaldo:', error);
      setSystemAlert({
        isOpen: true,
        type: 'error',
        title: 'Error de PDF',
        message: 'Hubo un error al generar el documento oficial en formato PDF. Por favor, verifica tu conexión e intenta de nuevo.'
      });
    }
  };

  const sortedHistorial = [...historial].sort(sortHistoryDesc);

  return (
    <div className="bg-white p-8 rounded-3xl shadow-sm border border-slate-200 animate-in fade-in duration-500">
      <SystemAlertModal
        isOpen={systemAlert.isOpen}
        type={systemAlert.type}
        title={systemAlert.title}
        message={systemAlert.message}
        onClose={() => setSystemAlert({ ...systemAlert, isOpen: false })}
      />
      <div className="mb-8 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h3 className="text-2xl font-extrabold text-slate-900 flex items-center gap-3">
            <span className="w-10 h-10 rounded-2xl bg-gradient-to-br from-[#172554] to-[#1d4ed8] text-white flex items-center justify-center shadow-md shadow-blue-900/20">
              <History className="w-5 h-5" />
            </span>
            Mi Historial de Bitácoras
          </h3>
          <p className="text-slate-500 font-medium mt-1">Consulta tus reportes pasados, revisa los archivos adjuntos y descarga los PDF de cada jornada.</p>
        </div>
        {isJefaturaUser && (
          <button
            type="button"
            onClick={() => setShowAttendanceModal(true)}
            className="px-4 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-bold text-xs uppercase tracking-wider flex items-center justify-center gap-2 shadow-md shadow-blue-500/20 transition-all cursor-pointer shrink-0"
            title="Descargar reporte oficial consolidado de horas de entrada y salida"
          >
            <FileText className="w-4 h-4" /> Reporte de Asistencia (PDF)
          </button>
        )}
      </div>

      <div className="overflow-x-auto rounded-2xl border border-blue-200 shadow-sm bg-white">
        <table className="w-full text-sm text-left border-collapse">
          <thead className="bg-[#dbeafe] text-[#1e3a8a] font-extrabold uppercase tracking-wider text-xs border-b border-blue-200">
                <tr>
                  <th className="px-5 py-3.5 whitespace-nowrap w-28">Fecha</th>
                  <th className="px-5 py-3.5 whitespace-nowrap w-44">Jornada</th>
                  <th className="px-5 py-3.5 min-w-[200px]">Ubicación (GPS)</th>
                  <th className="px-5 py-3.5 whitespace-nowrap w-40">Archivos Adjuntos</th>
                  <th className="px-5 py-3.5 whitespace-nowrap w-36">Estado</th>
                  <th className="px-5 py-3.5 text-center whitespace-nowrap w-24">Acciones</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {loading ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-500 font-medium">
                      Cargando tu historial...
                    </td>
                  </tr>
                ) : sortedHistorial.length === 0 ? (
                  <tr>
                    <td colSpan={6} className="px-6 py-12 text-center text-slate-500 font-medium">
                      Aún no tienes bitácoras registradas en el historial.
                    </td>
                  </tr>
                ) : (
                  sortedHistorial
                    .slice((currentPage - 1) * itemsPerPage, currentPage * itemsPerPage)
                    .map((bitacora) => {
                      const hasEvidences = Array.isArray(bitacora.evidences) && bitacora.evidences.length > 0;
                      const isExpanded = expandedId === bitacora.id;

                      return (
                        <Fragment key={bitacora.id}>
                          <tr className="hover:bg-slate-50/70 transition-colors">
                            <td className="px-5 py-3.5 font-bold text-slate-800 whitespace-nowrap align-middle text-xs">
                              {bitacora.date}
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap align-middle">
                              <div className="flex flex-col gap-1 text-xs font-semibold">
                                <span className="flex items-center gap-1.5 text-emerald-700">
                                  <Clock className="w-3.5 h-3.5 text-emerald-600 shrink-0" /> Entrada: {formatTime12h(bitacora.clockIn)}
                                </span>
                                <span className="flex items-center gap-1.5 text-rose-600">
                                  <Clock className="w-3.5 h-3.5 text-rose-500 shrink-0" /> Salida: {formatTime12h(bitacora.clockOut)}
                                </span>
                              </div>
                            </td>
                            <td className="px-5 py-3.5 align-middle">
                              <div className="flex flex-col gap-1.5 min-w-[200px] max-w-[280px]">
                                {/* Entrada */}
                                {bitacora.ubicacionEntrada && bitacora.ubicacionEntrada !== 'N/A' ? (
                                  <div className="flex items-center justify-between gap-2 p-1.5 bg-slate-50 hover:bg-slate-100/80 rounded-lg border border-slate-200/80 transition-colors">
                                    <div className="flex items-center gap-1.5 overflow-hidden">
                                      <span className="w-1.5 h-1.5 rounded-full bg-emerald-500 shrink-0" />
                                      <span className="text-xs font-semibold text-slate-700 truncate" title={bitacora.ubicacionEntrada}>
                                        {cleanLocationForPdf(bitacora.ubicacionEntrada)}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => openMap(bitacora.ubicacionEntrada!)}
                                      className="text-[10px] font-bold text-blue-600 hover:text-blue-800 bg-blue-50 hover:bg-blue-100 px-1.5 py-0.5 rounded transition-colors flex items-center gap-0.5 shrink-0 cursor-pointer uppercase tracking-wider"
                                      title="Ver coordenadas en Google Maps"
                                    >
                                      <MapPin className="w-3 h-3" /> Entrada
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1.5 text-xs text-slate-400 font-medium px-1">
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                                    <span>Sin GPS (Entrada)</span>
                                  </div>
                                )}

                                {/* Salida */}
                                {bitacora.ubicacionSalida && bitacora.ubicacionSalida !== 'N/A' ? (
                                  <div className="flex items-center justify-between gap-2 p-1.5 bg-slate-50 hover:bg-slate-100/80 rounded-lg border border-slate-200/80 transition-colors">
                                    <div className="flex items-center gap-1.5 overflow-hidden">
                                      <span className="w-1.5 h-1.5 rounded-full bg-rose-500 shrink-0" />
                                      <span className="text-xs font-semibold text-slate-700 truncate" title={bitacora.ubicacionSalida}>
                                        {cleanLocationForPdf(bitacora.ubicacionSalida)}
                                      </span>
                                    </div>
                                    <button
                                      type="button"
                                      onClick={() => openMap(bitacora.ubicacionSalida!)}
                                      className="text-[10px] font-bold text-rose-600 hover:text-rose-800 bg-rose-50 hover:bg-rose-100 px-1.5 py-0.5 rounded transition-colors flex items-center gap-0.5 shrink-0 cursor-pointer uppercase tracking-wider"
                                      title="Ver coordenadas en Google Maps"
                                    >
                                      <MapPin className="w-3 h-3" /> Salida
                                    </button>
                                  </div>
                                ) : (
                                  <div className="flex items-center gap-1.5 text-xs text-slate-400 font-medium px-1">
                                    <span className="w-1.5 h-1.5 rounded-full bg-slate-300" />
                                    <span>Sin GPS (Salida)</span>
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="px-5 py-3.5 whitespace-nowrap align-middle">
                              {hasEvidences ? (
                                <button
                                  type="button"
                                  onClick={() => toggleExpand(bitacora.id)}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs transition-all border border-blue-200 cursor-pointer"
                                >
                                  <Paperclip className="w-3.5 h-3.5" />
                                  {bitacora.evidences!.length} {bitacora.evidences!.length === 1 ? 'archivo' : 'archivos'}
                                  {isExpanded ? <ChevronUp className="w-3.5 h-3.5 ml-0.5" /> : <ChevronDown className="w-3.5 h-3.5 ml-0.5" />}
                                </button>
                              ) : (
                                <span className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-slate-100 text-slate-400 font-semibold text-xs border border-slate-200">
                                  Sin archivos
                                </span>
                              )}
                            </td>
                            <td className="px-5 py-3.5 align-middle">
                              <div className="flex flex-col items-start gap-1.5">
                                <span className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-xs font-bold uppercase tracking-wide whitespace-nowrap border
                            ${bitacora.status === 'Enviado' ? 'bg-indigo-50 text-indigo-700 border-indigo-200' : 'bg-emerald-50 text-emerald-700 border-emerald-200'}
                          `}>
                                  {bitacora.status === 'Enviado' ? <AlertCircle className="w-3.5 h-3.5" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                                  {bitacora.status}
                                </span>
                                {bitacora.comentario_admin && (
                                  <div className="p-2.5 bg-blue-50/95 border border-blue-200 rounded-xl text-xs text-blue-950 shadow-xs max-w-xs mt-1 transition-all">
                                    <span className="font-bold text-blue-950 flex items-center gap-1 text-[10px] uppercase tracking-wider mb-0.5">
                                      <MessageSquare className="w-3 h-3 text-blue-600 shrink-0" />
                                      {(() => {
                                        const sup = normalizeSupervisorName(bitacora.supervisado_por, bitacora.date);
                                        return sup ? `${sup}:` : 'Jefatura:';
                                      })()}
                                    </span>
                                    <p className="italic text-blue-900 text-xs leading-relaxed break-words font-medium line-clamp-3" title={bitacora.comentario_admin}>
                                      "{bitacora.comentario_admin}"
                                    </p>
                                  </div>
                                )}
                              </div>
                            </td>
                            <td className="px-5 py-3.5 text-center whitespace-nowrap align-middle">
                              <button
                                type="button"
                                onClick={() => generateFallbackPdf(bitacora)}
                                className="inline-flex items-center justify-center gap-1.5 bg-blue-50 hover:bg-blue-600 text-blue-700 hover:text-white border border-blue-200 font-bold px-3 py-1.5 rounded-xl transition-all shadow-2xs text-xs cursor-pointer active:scale-95"
                                title="Ver o descargar PDF oficial con formato limpio"
                              >
                                <Download className="w-3.5 h-3.5" /> PDF
                              </button>
                            </td>
                          </tr>

                          {/* Fila desplegable con lista de archivos adjuntos */}
                          {isExpanded && hasEvidences && (
                            <tr className="bg-blue-50/40">
                              <td colSpan={6} className="px-5 py-3.5">
                                <div className="bg-white rounded-2xl p-4 border border-blue-200/80 shadow-sm space-y-3">
                                  <div className="flex items-center justify-between">
                                    <h4 className="text-xs font-black uppercase tracking-wider text-blue-900 flex items-center gap-2">
                                      <Paperclip className="w-4 h-4 text-blue-600" />
                                      Archivos Anexados el {bitacora.date} ({bitacora.evidences!.length})
                                    </h4>
                                  </div>
                                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    {bitacora.evidences!.map((ev, idx) => (
                                      <div key={idx} className="flex items-center justify-between p-3 bg-slate-50 hover:bg-slate-100/80 rounded-xl border border-slate-200 transition-colors">
                                        <div className="flex items-center gap-3 overflow-hidden pr-2">
                                          <div className="bg-blue-100 p-2 rounded-lg text-blue-600 shrink-0">
                                            <File className="w-5 h-5" />
                                          </div>
                                          <div className="overflow-hidden">
                                            <p className="font-bold text-xs text-slate-800 truncate" title={ev.name}>{ev.name}</p>
                                            {ev.note && <p className="text-[11px] text-slate-500 truncate mt-0.5">Nota: "{ev.note}"</p>}
                                          </div>
                                        </div>
                                        <a
                                          href={ev.url}
                                          target="_blank"
                                          rel="noopener noreferrer"
                                          className="inline-flex items-center gap-1.5 px-3 py-1.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-lg transition-colors shrink-0 shadow-sm"
                                        >
                                          Ver / Descargar
                                          <ExternalLink className="w-3.5 h-3.5" />
                                        </a>
                                      </div>
                                    ))}
                                  </div>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })
                )}
              </tbody>
          </table>
        </div>

        {/* Controles de Paginación de Historial */}
        {Math.ceil(sortedHistorial.length / itemsPerPage) > 1 && (
          <div className="flex flex-col sm:flex-row items-center justify-between gap-3 bg-white p-4 rounded-2xl border border-slate-200 shadow-sm">
            <span className="text-xs font-bold text-slate-500">
              Mostrando {((currentPage - 1) * itemsPerPage) + 1} - {Math.min(currentPage * itemsPerPage, sortedHistorial.length)} de {sortedHistorial.length} bitácoras registradas
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setCurrentPage(prev => Math.max(1, prev - 1))}
                disabled={currentPage === 1}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer"
              >
                <ChevronLeft className="w-4 h-4" /> Anterior
              </button>

              {Array.from({ length: Math.ceil(sortedHistorial.length / itemsPerPage) }, (_, i) => i + 1).map(page => (
                <button
                  key={page}
                  type="button"
                  onClick={() => setCurrentPage(page)}
                  className={`w-8 h-8 rounded-xl font-bold text-xs transition-all cursor-pointer ${currentPage === page
                    ? 'bg-gradient-to-r from-blue-600 to-indigo-600 text-white shadow-md shadow-blue-500/20'
                    : 'bg-blue-50/70 hover:bg-blue-100 text-slate-700 border border-blue-100'
                    }`}
                >
                  {page}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setCurrentPage(prev => Math.min(Math.ceil(sortedHistorial.length / itemsPerPage), prev + 1))}
                disabled={currentPage === Math.ceil(sortedHistorial.length / itemsPerPage)}
                className="px-3.5 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 disabled:opacity-40 disabled:cursor-not-allowed text-slate-700 font-bold text-xs flex items-center gap-1 transition-colors cursor-pointer"
              >
                Siguiente <ChevronRight className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {/* MODAL REPORTE CONSOLIDADO DE ASISTENCIA Y HORAS (SOLO JEFATURA) */}
        {isJefaturaUser && (
          <AttendanceReportModal
            isOpen={showAttendanceModal}
            onClose={() => setShowAttendanceModal(false)}
            initialEmployee={currentLoggedUser || 'Carmen Luisa'}
          />
        )}
      </div>
      );
}
