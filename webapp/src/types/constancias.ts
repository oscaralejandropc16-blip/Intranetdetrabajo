import type { SocioFirmanteId } from '../lib/pdfCorporateHeader';

export type TipoConstancia = 'trabajo' | 'desempeno';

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
  fechaIngreso: string;
  fechaEgreso?: string;
  incluirSueldo: boolean;
  sueldoTexto?: string;
  dirigidoA: string;
  cuerpoTexto: string;
  firmanteSocio: SocioFirmanteId;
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
  if (!p) return isoDate?.trim() || 'fecha por definir';
  return `${p.day} de ${MESES_LARGO[p.month - 1]} de ${p.year}`;
}

export function getTipoConstanciaTitulo(tipo: TipoConstancia): string {
  return tipo === 'desempeno' ? 'CONSTANCIA DE DESEMPEÑO LABORAL' : 'CONSTANCIA DE TRABAJO';
}

export function getTipoConstanciaEtiquetaCorta(tipo: TipoConstancia): string {
  return tipo === 'desempeno' ? 'Constancia de Desempeño' : 'Carta / Constancia de Trabajo';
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
  fechaIngreso: string;
  fechaEgreso?: string;
  incluirSueldo?: boolean;
  sueldoTexto?: string;
}): string {
  const nombre = (params.trabajadorNombre || '[Nombre completo]').trim().toUpperCase();
  const cedula = (params.trabajadorCedula || '[Cédula de Identidad]').trim();
  const cargo = (params.trabajadorCargo || '[Cargo desempeñado]').trim();
  const fechaDesde = formatFechaConstanciaLarga(params.fechaIngreso);
  const hasFechaHasta = Boolean(params.fechaEgreso && params.fechaEgreso.trim());
  const fechaHastaTxt = hasFechaHasta ? `el ${formatFechaConstanciaLarga(params.fechaEgreso)}` : 'la actualidad';

  const sueldoLimpiar = (params.sueldoTexto || '').trim();
  const sueldoFragment =
    params.incluirSueldo && sueldoLimpiar ? `, devengando una remuneración mensual de ${sueldoLimpiar}` : '';

  if (params.tipo === 'desempeno') {
    const verboPeriodo = params.estadoLaboral === 'retirado' || hasFechaHasta ? 'laboró' : 'labora';
    return (
      `Quien suscribe, en representación del Despacho Jurídico ROMÁN & DELGADO C.A., hace constar por medio de la presente que el(la) ciudadano(a) ${nombre}, titular de la Cédula de Identidad N° ${cedula}, ${verboPeriodo} en nuestra firma desde el ${fechaDesde} hasta ${fechaHastaTxt}, ejerciendo el cargo de ${cargo}.\n\n` +
      `Durante todo el referido período, demostró un desempeño cabal, responsable, honesto y diligente en el ejercicio de sus funciones, cumpliendo a satisfacción con las responsabilidades asignadas y manteniendo en todo momento una conducta ética y trato respetuoso hacia socios, compañeros y clientes, por lo que recomendamos ampliamente sus servicios profesionales.`
    );
  }

  if (hasFechaHasta) {
    return (
      `Quien suscribe, en representación del Despacho Jurídico ROMÁN & DELGADO C.A., hace constar por medio de la presente que el(la) ciudadano(a) ${nombre}, titular de la Cédula de Identidad N° ${cedula}, prestó sus servicios profesionales en nuestra firma desde el ${fechaDesde} hasta el ${formatFechaConstanciaLarga(params.fechaEgreso)}, desempeñando el cargo de ${cargo}${sueldoFragment}.`
    );
  }

  return (
    `Quien suscribe, en representación del Despacho Jurídico ROMÁN & DELGADO C.A., hace constar por medio de la presente que el(la) ciudadano(a) ${nombre}, titular de la Cédula de Identidad N° ${cedula}, presta sus servicios profesionales en nuestra firma de forma ininterrumpida desde el ${fechaDesde} hasta la actualidad, desempeñando el cargo de ${cargo}${sueldoFragment}, cumpliendo sus funciones con total responsabilidad y ética profesional.`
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
