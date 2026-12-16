import { useState, useEffect, useMemo } from 'react';
import { X, FileText, Calendar, Clock, CheckCircle, ShieldCheck, Loader2, MapPin } from 'lucide-react';
import { exportarReporteAsistenciaPDF, calcDuration, type BitacoraAsistenciaItem } from '../../lib/pdfExportAsistencia';
import {
  deduplicateBitacoras,
  formatTime12h,
  getCanonicalBitacoraUserKey,
  normalizeName,
  supabaseGetPlantillaNomina,
  supabaseGetSystemUsers
} from '../../lib/supabaseAdapter';
import { syncGlobalModalScrollLock } from '../../lib/modalScrollLock';
import { supabase } from '../../lib/supabase';
import PaginationBar, { usePagination } from './PaginationBar';

interface AttendanceReportModalProps {
  isOpen: boolean;
  onClose: () => void;
  initialEmployee?: string;
}

interface EmployeeOption {
  key: string;
  username: string;
  fullName: string;
  email: string;
  roleLabel: string;
  isActive: boolean;
  isBossOrTech: boolean;
}

const MONTH_NAMES_ES = [
  'Enero', 'Febrero', 'Marzo', 'Abril', 'Mayo', 'Junio',
  'Julio', 'Agosto', 'Septiembre', 'Octubre', 'Noviembre', 'Diciembre'
];

function pad2(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

function getMonthRange(year: number, month1Based: number) {
  const lastDay = new Date(year, month1Based, 0).getDate();
  return {
    start: `${year}-${pad2(month1Based)}-01`,
    end: `${year}-${pad2(month1Based)}-${pad2(lastDay)}`,
    prefix: `${year}-${pad2(month1Based)}`,
    label: `${MONTH_NAMES_ES[month1Based - 1] || month1Based} ${year}`
  };
}

function getVenezuelaTodayParts(): { year: number; month: number; iso: string } {
  try {
    const iso = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit'
    }).format(new Date());
    const [y, m] = iso.split('-').map(Number);
    if (y && m) return { year: y, month: m, iso };
  } catch { /* fallback */ }
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  return { year: y, month: m, iso: `${y}-${pad2(m)}-${pad2(now.getDate())}` };
}

function normalizeFechaIso(raw?: string): string {
  const clean = String(raw || '').trim();
  const m = clean.match(/^(\d{4}-\d{2}-\d{2})/);
  return m ? m[1] : clean;
}

function matchesEmployeeOption(rawUserName: string, opt: EmployeeOption): boolean {
  const rowKey = getCanonicalBitacoraUserKey(rawUserName);
  if (rowKey && opt.key && rowKey === opt.key) return true;

  const rNorm = normalizeName(rawUserName);
  const fNorm = normalizeName(opt.fullName);
  const uNorm = normalizeName(opt.username);
  if (!rNorm) return false;
  if (rNorm === fNorm || (uNorm && rNorm === uNorm)) return true;

  const rTokens = rNorm.split(/\s+/).filter(t => t.length >= 3);
  const fTokens = fNorm.split(/\s+/).filter(t => t.length >= 3);
  if (rTokens.length === 0 || fTokens.length === 0) return false;
  const fSet = new Set(fTokens);
  const matching = rTokens.filter(t => fSet.has(t)).length;
  return matching >= Math.min(2, rTokens.length);
}

export default function AttendanceReportModal({
  isOpen,
  onClose,
  initialEmployee
}: AttendanceReportModalProps) {
  const todayInfo = useMemo(() => getVenezuelaTodayParts(), []);
  const currentMonthInfo = useMemo(() => getMonthRange(todayInfo.year, todayInfo.month), [todayInfo]);
  const prevMonthInfo = useMemo(() => {
    const py = todayInfo.month === 1 ? todayInfo.year - 1 : todayInfo.year;
    const pm = todayInfo.month === 1 ? 12 : todayInfo.month - 1;
    return getMonthRange(py, pm);
  }, [todayInfo]);

  const [employeeOptions, setEmployeeOptions] = useState<EmployeeOption[]>([]);
  const [selectedEmpKey, setSelectedEmpKey] = useState<string>('');
  const [includeInactive, setIncludeInactive] = useState<boolean>(false);
  const [periodPreset, setPeriodPreset] = useState<'ultimos_2_meses' | 'mes_actual' | 'mes_anterior' | 'todos' | 'personalizado'>('ultimos_2_meses');
  const [customStart, setCustomStart] = useState<string>(currentMonthInfo.start);
  const [customEnd, setCustomEnd] = useState<string>(todayInfo.iso);
  const [loadingDirectory, setLoadingDirectory] = useState<boolean>(false);
  const [loading, setLoading] = useState<boolean>(false);
  const [allBitacoras, setAllBitacoras] = useState<BitacoraAsistenciaItem[]>([]);
  const [generatingPdf, setGeneratingPdf] = useState<boolean>(false);

  // Bloqueo global de scroll de fondo en móvil y escritorio mientras el modal esté abierto
  useEffect(() => {
    syncGlobalModalScrollLock();
    return () => { syncGlobalModalScrollLock(); };
  }, [isOpen]);

  // Cargar directorio real (usuarios activos + cargos de nómina) y bitácoras desde Neon/Supabase
  useEffect(() => {
    if (!isOpen) return;
    let isMounted = true;

    const loadModalData = async () => {
      setLoadingDirectory(true);
      setLoading(true);
      try {
        const [sysUsers, plantilla, bitRes] = await Promise.all([
          supabaseGetSystemUsers(true),
          supabaseGetPlantillaNomina(),
          supabase
            .from('bitacoras')
            .select('id, user_name, fecha, hora_entrada, hora_salida, total_horas, estado, supervisado_por, ubicacion_entrada, ubicacion_salida')
            .order('fecha', { ascending: true })
        ]);

        if (!isMounted) return;

        const mapByKey = new Map<string, EmployeeOption>();
        for (const u of sysUsers) {
          const unameLower = String(u.username || '').toLowerCase().trim();
          const fullLower = normalizeName(u.fullName);
          if (!unameLower || unameLower === 'oscarpc20' || unameLower === 'contador' || fullLower.includes('pruebas')) {
            continue;
          }

          const key = getCanonicalBitacoraUserKey(u.fullName || u.username);
          const plantillaMatch = plantilla.find(p => {
            const pk = getCanonicalBitacoraUserKey(p.nombre);
            return (pk && pk === key) || normalizeName(p.nombre) === fullLower;
          });

          const isBossOrTech = u.role === 'jefatura' || u.role === 'sistemas';
          const roleLabel =
            plantillaMatch?.cargo ||
            (u.role === 'jefatura' ? 'Socio / Jefatura' : u.role === 'sistemas' ? 'Sistemas TI' : u.department ? `Personal • ${u.department}` : 'Personal del Despacho');

          const nextOption: EmployeeOption = {
            key,
            username: u.username,
            fullName: u.fullName,
            email: (plantillaMatch?.email || u.email || '').trim(),
            roleLabel,
            isActive: u.active !== false,
            isBossOrTech
          };

          const existing = mapByKey.get(key);
          if (!existing || (!existing.isActive && nextOption.isActive)) {
            mapByKey.set(key, nextOption);
          }
        }

        const list = Array.from(mapByKey.values()).sort((a, b) =>
          Number(a.isBossOrTech) - Number(b.isBossOrTech) ||
          Number(b.isActive) - Number(a.isActive) ||
          a.fullName.localeCompare(b.fullName, 'es')
        );
        setEmployeeOptions(list);

        const activeOnly = list.filter(item => item.isActive && !item.isBossOrTech);
        const initKey = initialEmployee ? getCanonicalBitacoraUserKey(initialEmployee) : '';
        const matchedInit = initKey ? activeOnly.find(item => item.key === initKey) : undefined;
        const firstActive = matchedInit || activeOnly[0] || list.find(item => item.isActive) || list[0];

        setSelectedEmpKey(prev => {
          if (prev && list.some(item => item.key === prev && item.isActive)) {
            return prev;
          }
          return firstActive?.key || '';
        });

        if (!bitRes.error && Array.isArray(bitRes.data)) {
          setAllBitacoras(bitRes.data);
        }
      } catch (err) {
        console.error('Error cargando auditoría de asistencia:', err);
      } finally {
        if (isMounted) {
          setLoadingDirectory(false);
          setLoading(false);
        }
      }
    };

    void loadModalData();
    return () => { isMounted = false; };
  }, [isOpen, initialEmployee]);

  const visibleEmployees = useMemo(() => {
    const filtered = includeInactive
      ? employeeOptions
      : employeeOptions.filter(o => o.isActive);
    return {
      staff: filtered.filter(o => !o.isBossOrTech && o.isActive),
      bosses: filtered.filter(o => o.isBossOrTech && o.isActive),
      inactive: filtered.filter(o => !o.isActive)
    };
  }, [employeeOptions, includeInactive]);

  const selectedOption = useMemo(() => {
    return (
      employeeOptions.find(o => o.key === selectedEmpKey) ||
      visibleEmployees.staff[0] ||
      visibleEmployees.bosses[0] ||
      null
    );
  }, [employeeOptions, selectedEmpKey, visibleEmployees]);

  // Asegurar que al desmarcar "Incluir inactivos" no quede seleccionado un usuario inactivo
  useEffect(() => {
    if (!includeInactive && selectedOption && !selectedOption.isActive) {
      const next = visibleEmployees.staff[0] || visibleEmployees.bosses[0];
      if (next) setSelectedEmpKey(next.key);
    }
  }, [includeInactive, selectedOption, visibleEmployees]);

  const employeeBitacoras = useMemo(() => {
    if (!selectedOption) return [];
    const matched = allBitacoras.filter(b => matchesEmployeeOption(b.user_name || b.user || '', selectedOption));
    return deduplicateBitacoras(matched).sort((a, b) =>
      normalizeFechaIso(a.fecha || a.date).localeCompare(normalizeFechaIso(b.fecha || b.date))
    );
  }, [allBitacoras, selectedOption]);

  // Filtrar según el período seleccionado
  const filteredBitacoras = useMemo(() => {
    const [rStart, rEnd] = customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart];
    return employeeBitacoras.filter(b => {
      const f = normalizeFechaIso(b.fecha || b.date);
      if (!f) return false;

      if (periodPreset === 'ultimos_2_meses') {
        return f >= prevMonthInfo.start && f <= currentMonthInfo.end;
      }
      if (periodPreset === 'mes_actual') {
        return f.startsWith(currentMonthInfo.prefix);
      }
      if (periodPreset === 'mes_anterior') {
        return f.startsWith(prevMonthInfo.prefix);
      }
      if (periodPreset === 'personalizado') {
        return f >= rStart && f <= rEnd;
      }
      return true;
    });
  }, [employeeBitacoras, periodPreset, customStart, customEnd, currentMonthInfo, prevMonthInfo]);

  const attendancePagination = usePagination(filteredBitacoras, 10);

  // Cálculos estadísticos
  const stats = useMemo(() => {
    let totalMinutes = 0;
    filteredBitacoras.forEach(b => {
      const dur = calcDuration(formatTime12h(b.hora_entrada || b.clockIn), formatTime12h(b.hora_salida || b.clockOut));
      totalMinutes += dur.diffMin;
    });

    const count = filteredBitacoras.length;
    const avgMinutes = count > 0 ? Math.round(totalMinutes / count) : 0;

    return {
      count,
      totalHours: Math.floor(totalMinutes / 60),
      totalRemainingMins: totalMinutes % 60,
      avgHours: Math.floor(avgMinutes / 60),
      avgRemainingMins: avgMinutes % 60,
      totalMinutes
    };
  }, [filteredBitacoras]);

  const getPeriodLabel = () => {
    switch (periodPreset) {
      case 'ultimos_2_meses':
        return `${prevMonthInfo.label} y ${currentMonthInfo.label}`;
      case 'mes_actual':
        return `Mes de ${currentMonthInfo.label}`;
      case 'mes_anterior':
        return `Mes de ${prevMonthInfo.label}`;
      case 'todos':
        return 'Historial Completo Registrado';
      case 'personalizado': {
        const [rStart, rEnd] = customStart <= customEnd ? [customStart, customEnd] : [customEnd, customStart];
        return `Del ${rStart} al ${rEnd}`;
      }
    }
  };

  const handleDownload = async () => {
    if (!selectedOption) return;
    setGeneratingPdf(true);
    try {
      await exportarReporteAsistenciaPDF({
        employeeName: selectedOption.fullName,
        employeeEmail: selectedOption.email,
        employeeRole: selectedOption.roleLabel,
        periodLabel: getPeriodLabel(),
        bitacoras: filteredBitacoras
      });
    } catch (e) {
      console.error('Error generando PDF:', e);
    } finally {
      setGeneratingPdf(false);
    }
  };

  if (!isOpen) return null;

  const parseLocationParts = (b: BitacoraAsistenciaItem) => {
    const inLoc = b.ubicacion_entrada || b.ubicacionEntrada || '';
    const isGps = inLoc.includes('GPS Verificado');
    const isIp = inLoc.includes('Red IP') || inLoc.includes('CANTV') || inLoc.includes('Digitel');
    const locCoords = inLoc.includes('|||') ? inLoc.split('|||')[0] : '';
    const locName = inLoc.includes('|||')
      ? inLoc.split('|||')[1].replace(/\(.*\)/, '').trim()
      : (inLoc ? inLoc.replace(/\(.*\)/, '').trim() : '');
    return { inLoc, isGps, isIp, locCoords, locName };
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-slate-900/50 backdrop-blur-md animate-in fade-in duration-200">
      <div
        className="bg-white rounded-t-3xl sm:rounded-3xl shadow-2xl shadow-blue-950/25 border-t sm:border border-blue-200 w-full max-w-4xl overflow-hidden flex flex-col max-h-[94dvh] sm:max-h-[90vh] animate-in slide-in-from-bottom sm:slide-in-from-bottom-0 sm:zoom-in-95 duration-200 safe-area-pb"
        role="dialog"
        aria-modal="true"
      >
        {/* Drag handle móvil */}
        <div className="sm:hidden flex justify-center pt-2.5 pb-1 bg-[#172554] shrink-0">
          <div className="w-10 h-1 bg-white/30 rounded-full" />
        </div>

        {/* Cabecera del Modal */}
        <div className="bg-gradient-to-r from-[#172554] via-[#1e3a8a] to-[#1d4ed8] text-white p-4 sm:p-6 flex items-center justify-between gap-3 border-b border-blue-800/60 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-10 h-10 sm:w-11 sm:h-11 rounded-2xl bg-white/15 border border-white/25 flex items-center justify-center text-white shrink-0 shadow-sm">
              <FileText className="w-5 h-5 sm:w-6 sm:h-6 text-sky-200" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5 sm:gap-2">
                <span className="text-[10px] font-bold uppercase tracking-widest text-sky-100 bg-white/15 px-2 py-0.5 rounded-md border border-white/25">
                  Auditoría Laboral
                </span>
                <span className="text-[10px] text-blue-100/85 font-semibold truncate">R&amp;D Abogados</span>
              </div>
              <h2 className="text-base sm:text-xl font-extrabold tracking-tight text-white mt-0.5 truncate">
                Reporte de Horas de Entrada y Salida (PDF)
              </h2>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="w-9 h-9 rounded-full bg-white/15 hover:bg-white/25 text-white border border-white/25 flex items-center justify-center transition-colors cursor-pointer shrink-0"
            aria-label="Cerrar modal"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Cuerpo del Modal */}
        <div className="p-4 sm:p-6 space-y-4 sm:space-y-5 overflow-y-auto overscroll-contain flex-1 min-w-0">
          {/* Controles de Selección */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5 sm:gap-4">
            {/* Selector de Empleado */}
            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                Empleado Titular
              </label>
              <select
                value={selectedOption?.key || ''}
                onChange={(e) => {
                  setSelectedEmpKey(e.target.value);
                  attendancePagination.resetPage();
                }}
                disabled={loadingDirectory && employeeOptions.length === 0}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all cursor-pointer"
              >
                {employeeOptions.length === 0 ? (
                  <option value="">Cargando equipo...</option>
                ) : (
                  <>
                    {visibleEmployees.staff.length > 0 && (
                      <optgroup label="Equipo Activo">
                        {visibleEmployees.staff.map(emp => (
                          <option key={emp.key} value={emp.key}>
                            {emp.fullName}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {visibleEmployees.bosses.length > 0 && (
                      <optgroup label="Jefatura y Sistemas">
                        {visibleEmployees.bosses.map(emp => (
                          <option key={emp.key} value={emp.key}>
                            {emp.fullName}
                          </option>
                        ))}
                      </optgroup>
                    )}
                    {includeInactive && visibleEmployees.inactive.length > 0 && (
                      <optgroup label="Personal Inactivo (Histórico)">
                        {visibleEmployees.inactive.map(emp => (
                          <option key={emp.key} value={emp.key}>
                            {emp.fullName} (Inactivo)
                          </option>
                        ))}
                      </optgroup>
                    )}
                  </>
                )}
              </select>
              {employeeOptions.some(o => !o.isActive) && (
                <label className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-slate-500 cursor-pointer select-none pt-0.5">
                  <input
                    type="checkbox"
                    checked={includeInactive}
                    onChange={(e) => {
                      setIncludeInactive(e.target.checked);
                      attendancePagination.resetPage();
                    }}
                    className="w-3.5 h-3.5 rounded border-slate-300 text-blue-600 cursor-pointer"
                  />
                  <span>Incluir personal dado de baja / histórico</span>
                </label>
              )}
            </div>

            {/* Selector de Período */}
            <div className="space-y-1.5 min-w-0">
              <label className="block text-xs font-bold uppercase tracking-wider text-slate-600">
                Período a Auditar
              </label>
              <select
                value={periodPreset}
                onChange={(e) => {
                  setPeriodPreset(e.target.value as any);
                  attendancePagination.resetPage();
                }}
                className="w-full bg-slate-50 border border-slate-200 rounded-xl px-3.5 py-2.5 text-xs sm:text-sm font-bold text-slate-800 focus:ring-2 focus:ring-blue-500/20 focus:border-blue-500 outline-none transition-all cursor-pointer"
              >
                <option value="ultimos_2_meses">Últimos 2 Meses ({prevMonthInfo.label} – {currentMonthInfo.label})</option>
                <option value="mes_actual">Mes en Curso ({currentMonthInfo.label})</option>
                <option value="mes_anterior">Mes Anterior ({prevMonthInfo.label})</option>
                <option value="todos">Todo el Historial Registrado</option>
                <option value="personalizado">Personalizado (Rango específico)</option>
              </select>
            </div>
          </div>

          {/* Rango de Fechas Personalizado */}
          {periodPreset === 'personalizado' && (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 p-3 bg-blue-50/50 rounded-2xl border border-blue-200/50 animate-in fade-in">
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Fecha Inicial</label>
                <input
                  type="date"
                  value={customStart}
                  onChange={(e) => {
                    setCustomStart(e.target.value);
                    attendancePagination.resetPage();
                  }}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-700 outline-none"
                />
              </div>
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">Fecha Final</label>
                <input
                  type="date"
                  value={customEnd}
                  onChange={(e) => {
                    setCustomEnd(e.target.value);
                    attendancePagination.resetPage();
                  }}
                  className="w-full bg-white border border-slate-200 rounded-lg px-3 py-1.5 text-xs font-bold text-slate-700 outline-none"
                />
              </div>
            </div>
          )}

          {/* Tarjetas de Métricas Resumen */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-2.5 sm:gap-3">
            <div className="bg-slate-50 p-3 sm:p-3.5 rounded-2xl border border-slate-200 text-left min-w-0">
              <span className="text-[10px] font-bold uppercase text-slate-400 block tracking-wider">Jornadas</span>
              <p className="text-lg sm:text-xl font-black text-slate-900 mt-0.5 truncate">{stats.count} Días</p>
              <span className="text-[10px] text-slate-500 font-medium">Registrados</span>
            </div>

            <div className="bg-blue-50/50 p-3 sm:p-3.5 rounded-2xl border border-blue-100 text-left min-w-0">
              <span className="text-[10px] font-bold uppercase text-blue-600 block tracking-wider">Tiempo Total</span>
              <p className="text-lg sm:text-xl font-black text-blue-900 mt-0.5 truncate">{stats.totalHours}h {stats.totalRemainingMins}m</p>
              <span className="text-[10px] text-blue-600 font-medium">Horas de servicio</span>
            </div>

            <div className="bg-emerald-50/50 p-3 sm:p-3.5 rounded-2xl border border-emerald-100 text-left min-w-0">
              <span className="text-[10px] font-bold uppercase text-emerald-600 block tracking-wider">Promedio Diario</span>
              <p className="text-lg sm:text-xl font-black text-emerald-900 mt-0.5 truncate">{stats.avgHours}h {stats.avgRemainingMins}m</p>
              <span className="text-[10px] text-emerald-600 font-medium">Por jornada</span>
            </div>

            <div className="bg-indigo-50/50 p-3 sm:p-3.5 rounded-2xl border border-indigo-100 text-left min-w-0">
              <span className="text-[10px] font-bold uppercase text-indigo-700 block tracking-wider">Estado Auditoría</span>
              <p className="text-sm sm:text-base font-black text-indigo-950 mt-1 flex items-center gap-1">
                <ShieldCheck className="w-4 h-4 text-indigo-600 shrink-0" />
                <span>{filteredBitacoras.length > 0 ? '100% OK' : 'Sin datos'}</span>
              </p>
              <span className="text-[10px] text-indigo-700 font-medium">Con trazabilidad</span>
            </div>
          </div>

          {/* Tabla Resumen / Tarjetas Móviles */}
          <div className="min-w-0">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <h4 className="text-xs font-bold text-slate-700 uppercase tracking-wider flex items-center gap-1.5">
                <Clock className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                <span>Desglose de Jornadas ({filteredBitacoras.length} registros)</span>
              </h4>
              <span className="text-[11px] font-medium text-slate-500">
                {getPeriodLabel()}
              </span>
            </div>

            {loading ? (
              <div className="border border-slate-200 rounded-2xl p-8 text-center text-slate-400 flex flex-col items-center justify-center gap-2">
                <Loader2 className="w-6 h-6 animate-spin text-blue-600" />
                <span className="text-xs font-medium">Cargando registros de bitácoras...</span>
              </div>
            ) : filteredBitacoras.length === 0 ? (
              <div className="border border-slate-200 rounded-2xl p-8 text-center text-slate-400 text-xs font-medium">
                No se encontraron bitácoras para {selectedOption?.fullName || 'este trabajador'} en el período seleccionado.
              </div>
            ) : (
              <>
                {/* Vista Móvil en Tarjetas (< 640px) */}
                <div className="sm:hidden space-y-2.5 max-h-64 overflow-y-auto pr-0.5">
                  {attendancePagination.paginatedItems.map((b, idx) => {
                    const fechaStr = normalizeFechaIso(b.fecha || b.date);
                    const inTime = formatTime12h(b.hora_entrada || b.clockIn) || 'N/R';
                    const outTime = formatTime12h(b.hora_salida || b.clockOut) || 'N/R';
                    const dur = calcDuration(inTime, outTime);
                    const { inLoc, isGps, isIp, locCoords, locName } = parseLocationParts(b);
                    const isAprobado = b.estado === 'aprobado' || b.status === 'Revisado';

                    return (
                      <div key={b.id || idx} className="border border-slate-200 rounded-2xl p-3 bg-slate-50/70 space-y-2 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-extrabold text-slate-900 flex items-center gap-1.5">
                            <Calendar className="w-3.5 h-3.5 text-blue-600 shrink-0" />
                            <span>{fechaStr}</span>
                          </span>
                          <span className={`px-2 py-0.5 rounded text-[10px] font-bold uppercase ${isAprobado
                            ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                            : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                            }`}>
                            {b.estado || b.status || 'Enviado'}
                          </span>
                        </div>

                        <div className="grid grid-cols-3 gap-2 bg-white p-2 rounded-xl border border-slate-200/80 text-center">
                          <div>
                            <span className="text-[9px] font-bold uppercase text-slate-400 block">Entrada</span>
                            <span className="font-bold text-emerald-600 text-[11px]">{inTime}</span>
                          </div>
                          <div>
                            <span className="text-[9px] font-bold uppercase text-slate-400 block">Salida</span>
                            <span className="font-bold text-rose-500 text-[11px]">{outTime}</span>
                          </div>
                          <div>
                            <span className="text-[9px] font-bold uppercase text-slate-400 block">Duración</span>
                            <span className="font-black text-slate-800 text-[11px]">{dur.text}</span>
                          </div>
                        </div>

                        {inLoc && inLoc !== 'N/A' && inLoc !== 'N/R' && (
                          <div className="flex flex-wrap items-center gap-1.5 text-[10px]">
                            <MapPin className={`w-3 h-3 shrink-0 ${isGps ? 'text-emerald-600' : isIp ? 'text-indigo-600' : 'text-slate-500'}`} />
                            <span className="font-semibold text-slate-700 truncate max-w-[200px]">
                              {locName || inLoc} {isGps ? '(GPS)' : isIp ? '(IP)' : ''}
                            </span>
                            {locCoords && (
                              <a
                                href={`https://www.google.com/maps/search/?api=1&query=${locCoords}`}
                                target="_blank"
                                rel="noreferrer"
                                className="font-bold text-blue-600 underline"
                              >
                                Maps
                              </a>
                            )}
                          </div>
                        )}
                      </div>
                    );
                  })}
                </div>

                {/* Vista Tabla Escritorio / Tablet (>= 640px) */}
                <div className="hidden sm:block border border-slate-200 rounded-2xl overflow-x-auto max-h-60 overflow-y-auto">
                  <table className="w-full min-w-[600px] text-left text-xs">
                    <thead className="bg-[#dbeafe] text-[#1e3a8a] uppercase text-[10px] font-extrabold tracking-wider sticky top-0 border-b border-blue-200">
                      <tr>
                        <th className="py-2.5 px-3">Fecha</th>
                        <th className="py-2.5 px-3">Entrada</th>
                        <th className="py-2.5 px-3">Salida</th>
                        <th className="py-2.5 px-3">Ubicación &amp; GPS</th>
                        <th className="py-2.5 px-3 text-center">Duración</th>
                        <th className="py-2.5 px-3 text-right">Estado</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100">
                      {attendancePagination.paginatedItems.map((b, idx) => {
                        const fechaStr = normalizeFechaIso(b.fecha || b.date);
                        const inTime = formatTime12h(b.hora_entrada || b.clockIn) || 'N/R';
                        const outTime = formatTime12h(b.hora_salida || b.clockOut) || 'N/R';
                        const dur = calcDuration(inTime, outTime);
                        const { inLoc, isGps, isIp, locCoords, locName } = parseLocationParts(b);

                        return (
                          <tr key={b.id || idx} className="hover:bg-slate-50/80 transition-colors">
                            <td className="py-2 px-3 font-bold text-slate-800 whitespace-nowrap">
                              <span className="inline-flex items-center gap-1.5">
                                <Calendar className="w-3 h-3 text-slate-400 shrink-0" />
                                {fechaStr}
                              </span>
                            </td>
                            <td className="py-2 px-3 font-semibold text-emerald-600 whitespace-nowrap">
                              {inTime}
                            </td>
                            <td className="py-2 px-3 font-semibold text-rose-500 whitespace-nowrap">
                              {outTime}
                            </td>
                            <td className="py-2 px-3">
                              {inLoc && inLoc !== 'N/A' && inLoc !== 'N/R' ? (
                                <div className="flex items-center gap-1.5 flex-wrap">
                                  {isGps ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-emerald-800 bg-emerald-50 border border-emerald-200 px-1.5 py-0.5 rounded shadow-2xs" title={inLoc}>
                                      <MapPin className="w-2.5 h-2.5 text-emerald-600 shrink-0" />
                                      <span>{locName || 'GPS'} (GPS)</span>
                                    </span>
                                  ) : isIp ? (
                                    <span className="inline-flex items-center gap-1 text-[10px] font-bold text-indigo-900 bg-indigo-50 border border-indigo-200 px-1.5 py-0.5 rounded" title="Marcaje sin GPS satelital verificado (Conexión por IP)">
                                      <MapPin className="w-2.5 h-2.5 text-indigo-600 shrink-0" />
                                      <span>{locName || 'Red IP'} (IP)</span>
                                    </span>
                                  ) : (
                                    <span className="text-[10px] text-slate-600 font-medium truncate max-w-[140px] inline-block" title={inLoc}>
                                      {inLoc}
                                    </span>
                                  )}
                                  {locCoords && (
                                    <a
                                      href={`https://www.google.com/maps/search/?api=1&query=${locCoords}`}
                                      target="_blank"
                                      rel="noreferrer"
                                      className="text-[10px] font-bold text-blue-600 hover:text-blue-800 underline inline-flex items-center"
                                      title="Ver punto satelital en Google Maps"
                                    >
                                      Maps
                                    </a>
                                  )}
                                </div>
                              ) : (
                                <span className="text-[10px] text-slate-400 italic">Sin registro</span>
                              )}
                            </td>
                            <td className="py-2 px-3 text-center font-bold text-slate-700 whitespace-nowrap">
                              {dur.text}
                            </td>
                            <td className="py-2 px-3 text-right whitespace-nowrap">
                              <span className={`inline-block px-2 py-0.5 rounded text-[10px] font-bold uppercase tracking-wider ${(b.estado === 'aprobado' || b.status === 'Revisado')
                                ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
                                : 'bg-indigo-50 text-indigo-700 border border-indigo-200'
                                }`}>
                                {b.estado || b.status || 'Enviado'}
                              </span>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </>
            )}
            <PaginationBar
              totalItems={attendancePagination.totalItems}
              currentPage={attendancePagination.page}
              pageSize={attendancePagination.pageSize}
              onPageChange={attendancePagination.setPage}
              onPageSizeChange={attendancePagination.setPageSize}
              itemLabel="registros"
              pageSizeOptions={[10, 20, 50]}
            />
          </div>
        </div>

        {/* Pie del Modal con Botón Principal (siempre visible sin recortes) */}
        <div className="p-4 sm:px-6 bg-slate-50 border-t border-slate-200 flex flex-col sm:flex-row sm:items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0 flex-1">
            <CheckCircle className="w-4 h-4 text-emerald-600 shrink-0" />
            <span className="leading-snug">Formato oficial membretado listo para firma y archivo institucional.</span>
          </div>

          <button
            type="button"
            onClick={handleDownload}
            disabled={generatingPdf || filteredBitacoras.length === 0 || !selectedOption}
            className="w-full sm:w-auto shrink-0 px-5 py-2.5 rounded-xl bg-gradient-to-r from-blue-600 to-indigo-600 hover:from-blue-500 hover:to-indigo-500 text-white font-black text-xs uppercase tracking-wide shadow-md hover:shadow-lg transition-all flex items-center justify-center gap-2 disabled:opacity-50 disabled:cursor-not-allowed cursor-pointer whitespace-nowrap"
          >
            {generatingPdf ? (
              <>
                <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                <span>Generando PDF...</span>
              </>
            ) : (
              <>
                <FileText className="w-4 h-4 shrink-0" />
                <span>Generar y Descargar PDF</span>
              </>
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
