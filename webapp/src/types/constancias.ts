import type { SocioFirmanteId } from '../lib/pdfCorporateHeader';

export type TipoConstancia = 'trabajo' | 'desempeno';
export type FirmanteConstancia = SocioFirmanteId | 'ambos';

export interface ConstanciaLaboral {
  id: string;
  cloudId?: string;
  numeroCorrelativo: string;
  tipo: TipoConstancia;
  trabajadorNombre: string;
  trabajadorCedula: string;
  trabajadorCargo: string;
  trabajadorEmail?: string;
  estadoLaboral: 'activo' | 'retirado';
  periodoTexto?: string;
  fechaIngreso?: string;
  fechaEgreso?: string;
  incluirSueldo: boolean;
  sueldoTexto?: string;
  dirigidoA: string;
  cuerpoTexto: string;
  firmanteSocio: FirmanteConstancia;
  ciudadEmision: string;
  fechaEmision: string;
  emitidoPor: string;
  enviadoCorreoAt?: string;
  enviadoCorreoPara?: string;
  createdAt: string;
}

const MESES_LARGO = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];

function parseIsoParts(isoDate?: string): { year: number; month: number; day: number } | null {
  const m = String(isoDate || '').trim().match(/^(\d{4})-(\d{2})-(\d{2})$/);
  if (!m) return null;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  if (!year || month < 1 || month > 12 || day < 1 || day > 31) return null;
  return { year, month, day };
}

export function formatFechaConstanciaLarga(isoDate?: string): string {
  const p = parseIsoParts(isoDate);
  if (!p) return isoDate?.trim() || '';
  return `${p.day} de ${MESES_LARGO[p.month - 1]} de ${p.year}`;
}

export function getTipoConstanciaTitulo(tipo: TipoConstancia): string {
  return tipo === 'desempeno' ? 'CERTIFICADO DE DESEMPEÑO' : 'CONSTANCIA DE TRABAJO';
}

export function getTipoConstanciaEtiquetaCorta(tipo: TipoConstancia): string {
  return tipo === 'desempeno' ? 'Certificado de Desempeño' : 'Carta / Constancia de Trabajo';
}

export function getFirmanteConstanciaEtiqueta(firmante: FirmanteConstancia): string {
  if (firmante === 'ambos') return 'Dr. Víctor Román y Dr. Luis Delgado';
  return firmante === 'luis' ? 'Dr. Luis M. Delgado N.' : 'Dr. Víctor A. Román A.';
}

export function formatSueldoMensualDefecto(sueldoMensual?: number): string {
  if (!sueldoMensual || !Number.isFinite(sueldoMensual) || sueldoMensual <= 0) return '';
  const formatted = sueldoMensual.toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  return `$ ${formatted} USD mensuales`;
}

export function buildCuerpoConstanciaDefecto(params: {
  tipo: TipoConstancia;
  trabajadorNombre: string;
  trabajadorCedula: string;
  trabajadorCargo: string;
  estadoLaboral: 'activo' | 'retirado';
  periodoTexto?: string;
  fechaIngreso?: string;
  fechaEgreso?: string;
  incluirSueldo?: boolean;
  sueldoTexto?: string;
  firmanteSocio?: FirmanteConstancia;
}): string {
  const nombre = (params.trabajadorNombre || '[Nombre completo]').trim().toUpperCase();
  const cedulaClean = (params.trabajadorCedula || '').trim();
  const cargo = (params.trabajadorCargo || '[Cargo desempeñado]').trim();
  const periodo = (params.periodoTexto || 'Año 2026').trim();

  if (params.tipo === 'desempeno') {
    const periodoFrase = /^(año|gesti|per[ií])/i.test(periodo) ? periodo : `Año ${periodo}`;
    return (
      `Por su valioso desempeño y aporte como ${cargo} durante el ${periodoFrase} en nuestro Despacho Jurídico ROMÁN & DELGADO C.A., ` +
      `demostrando en todo momento responsabilidad, excelencia profesional, honestidad y cabal cumplimiento de sus funciones en beneficio de nuestra firma y la Plataforma KANT.`
    );
  }

  const esPlural = params.firmanteSocio === 'ambos';
  const apertura = esPlural
    ? 'Quienes suscriben, en representación del Despacho Jurídico ROMÁN & DELGADO C.A., hacen constar'
    : 'Quien suscribe, en representación del Despacho Jurídico ROMÁN & DELGADO C.A., hace constar';
  const cedulaFragment = cedulaClean ? `, titular de la Cédula de Identidad N° ${cedulaClean},` : ',';
  const sueldoLimpiar = (params.sueldoTexto || '').trim();
  const sueldoFragment =
    params.incluirSueldo && sueldoLimpiar ? `, devengando una remuneración mensual de ${sueldoLimpiar}` : '';

  const fechaDesde = params.fechaIngreso?.trim() ? formatFechaConstanciaLarga(params.fechaIngreso) : '';
  const fechaHasta = params.fechaEgreso?.trim() ? formatFechaConstanciaLarga(params.fechaEgreso) : '';

  if (fechaDesde && fechaHasta) {
    return (
      `${apertura} por medio de la presente que el(la) ciudadano(a) ${nombre}${cedulaFragment} prestó sus servicios profesionales en nuestra firma desde el ${fechaDesde} hasta el ${fechaHasta}, desempeñando el cargo de ${cargo}${sueldoFragment}.`
    );
  }

  if (fechaDesde) {
    return (
      `${apertura} por medio de la presente que el(la) ciudadano(a) ${nombre}${cedulaFragment} presta sus servicios profesionales en nuestra firma desde el ${fechaDesde} hasta la actualidad, desempeñando el cargo de ${cargo}${sueldoFragment}, cumpliendo sus funciones con total responsabilidad y ética profesional.`
    );
  }

  return (
    `${apertura} por medio de la presente que el(la) ciudadano(a) ${nombre}${cedulaFragment} forma parte del equipo de nuestra firma jurídica desempeñando el cargo de ${cargo}${sueldoFragment}, cumpliendo sus funciones con total responsabilidad y ética profesional.`
  );
}

export function buildCierreConstancia(ciudadEmision: string, fechaEmision: string): string {
  const ciudad = (ciudadEmision || 'Valencia, Estado Carabobo').trim();
  const p = parseIsoParts(fechaEmision);
  if (!p) {
    return `Constancia que se expide a solicitud de la parte interesada en ${ciudad}, en fecha ${fechaEmision || 'vigente'}.`;
  }
  const diaTexto = p.day === 1 ? 'al primer (1°) día' : `a los ${p.day} días`;
  return `Constancia que se expide a solicitud de la parte interesada en ${ciudad}, ${diaTexto} del mes de ${MESES_LARGO[p.month - 1]} de ${p.year}.`;
}

export function computeNextCorrelativoConstancia(list: Pick<ConstanciaLaboral, 'numeroCorrelativo'>[], targetYear?: number): string {
  const year = targetYear || new Date().getFullYear();
  const prefix = `RD-CON-${year}-`;
  let maxSeq = 0;
  for (const item of list || []) {
    const corr = String(item?.numeroCorrelativo || '');
    if (!corr.startsWith(prefix)) continue;
    const seq = parseInt(corr.slice(prefix.length), 10);
    if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
  }
  return `${prefix}${String(maxSeq + 1).padStart(3, '0')}`;
}
