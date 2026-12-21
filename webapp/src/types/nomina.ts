export interface ConceptoNomina {
  id: string;
  concepto: string;
  dht?: string; // Días / Horas / Tasa (ej. "11 DIAS", "4 DIAS", "2 Lunes", "1.00%")
  devengado?: number;
  deduccion?: number;
}

export interface ReciboNomina {
  id: string;
  numeroRecibo: string; // ej: "RD-2026-0001"
  empleadoNombre: string;
  empleadoEmail?: string;
  empleadoTelefono?: string;
  cedula: string;
  cargo: string;
  codTrabajador?: string;
  banco: string;
  tipoPago: 'Transferencia' | 'Pago Móvil' | 'Efectivo' | 'Zelle' | 'Otro';
  numeroCuenta?: string; // Número de cuenta bancaria (20 dígitos en Venezuela)
  tipoCuenta?: 'Corriente' | 'Ahorro';
  referenciaPago?: string;
  comprobanteUrl?: string;
  comprobanteBase64?: string;
  comprobanteNombre?: string;
  comprobanteHash?: string;

  // Período
  quincena: 1 | 2;
  mes: number; // 1-12
  anio: number;
  periodoInicio: string; // YYYY-MM-DD
  periodoFin: string; // YYYY-MM-DD

  // Moneda y montos
  monedaPrincipal: 'USD' | 'VES';
  tasaCambio: number; // Tasa oficial referencial (ej: 499.61 o BCV)
  sueldoBaseMensual: number;
  sueldoQuincenalBase: number;
  diasLaborados: number; // por defecto 11
  diasDescanso: number; // por defecto 4

  // Desglose
  conceptos: ConceptoNomina[];
  totalDevengado: number;
  totalDeducciones: number;
  netoPagarUsd: number;
  netoPagarVes: number;

  // Estado y emisión
  estado: 'borrador' | 'pagado';
  modalidadLiquidacion?: 'quincenal' | 'mensual_completo' | 'pago_especial';
  categoriaEspecial?: string;       // ej: "Bonificación de Fin de Año", "Utilidades Fraccionadas", "Vacaciones"
  periodoReferenciaTexto?: string;  // ej: "Ejercicio Fiscal 2026" o "Fracción Laborada 2026"
  excolaborador?: boolean;
  fechaPago?: string; // YYYY-MM-DD HH:mm
  emitidoPor?: string;
  observaciones?: string;
  notificacionEnviada?: boolean;
  createdAt: string;
}

export const CATEGORIAS_PAGO_ESPECIAL = [
  'Bonificación de Fin de Año',
  'Utilidades Fraccionadas',
  'Utilidades Anuales',
  'Vacaciones',
  'Liquidación',
  'Otro Pago Especial',
] as const;

export function isPagoEspecialRecibo(r?: Pick<ReciboNomina, 'modalidadLiquidacion'> | null): boolean {
  return r?.modalidadLiquidacion === 'pago_especial';
}

export function getReciboNominaTitulo(r: Pick<ReciboNomina, 'modalidadLiquidacion' | 'categoriaEspecial' | 'quincena' | 'mes' | 'anio'>): string {
  if (r.modalidadLiquidacion === 'pago_especial') {
    return r.categoriaEspecial || 'Pago Especial / Bonificación';
  }
  if (r.modalidadLiquidacion === 'mensual_completo') {
    return `Mes Completo (El Último) • ${r.mes}/${r.anio}`;
  }
  return `Quincena ${r.quincena} • ${r.mes}/${r.anio}`;
}

export function getReciboPeriodoTexto(r: Pick<ReciboNomina, 'modalidadLiquidacion' | 'periodoReferenciaTexto' | 'periodoInicio' | 'periodoFin' | 'anio'>): string {
  if (r.modalidadLiquidacion === 'pago_especial') {
    return r.periodoReferenciaTexto?.trim() || `Ejercicio ${r.anio}`;
  }
  return `${r.periodoInicio} al ${r.periodoFin}`;
}

export const ID_CONCEPTO_INASISTENCIA = 'c_inasistencia';
export const ID_CONCEPTO_DIAS_EXTRA = 'c_dias_extra';

function parseDiasFromDht(dht?: string): number {
  const m = String(dht || '').match(/(\d+)/);
  return m ? Math.max(0, parseInt(m[1], 10) || 0) : 0;
}

export interface ResumenDiasNomina {
  esMensualCompleto: boolean;
  baseDias: number;
  diasFalta: number;
  diasExtra: number;
  diasEfectivos: number;
  etiquetaPdf: string;
  textoPdf: string;
}

/** Calcula días laborados, faltas y extras a partir de los conceptos del recibo para evitar ambigüedades en UI y PDF. */
export function getResumenDiasNomina(
  r: Pick<ReciboNomina, 'modalidadLiquidacion' | 'diasLaborados' | 'conceptos'>
): ResumenDiasNomina {
  const esMensualCompleto = r.modalidadLiquidacion === 'mensual_completo';
  const baseDias = esMensualCompleto ? 30 : 11;
  const conceptos = r.conceptos || [];

  const rowFalta = conceptos.find(
    c =>
      c.id === ID_CONCEPTO_INASISTENCIA ||
      ((c.deduccion || 0) > 0 && /\bno laborad|\binasisten|\bd[ií]as?\s*falt/i.test(c.concepto || ''))
  );
  const rowExtra = conceptos.find(
    c =>
      c.id === ID_CONCEPTO_DIAS_EXTRA ||
      ((c.devengado || 0) > 0 && /\bd[ií]as?\s*extra|\blaboral(?:es)?\s*extra|\bd[ií]as?\s*adicional|\blaboral(?:es)?\s*adicional/i.test(c.concepto || ''))
  );

  const diasFalta = rowFalta ? Math.max(1, parseDiasFromDht(rowFalta.dht) || 1) : 0;
  const diasExtra = rowExtra ? Math.max(1, parseDiasFromDht(rowExtra.dht) || 1) : 0;
  const diasEfectivos =
    diasFalta > 0 || diasExtra > 0
      ? Math.max(0, baseDias - diasFalta + diasExtra)
      : Math.max(0, r.diasLaborados ?? baseDias);

  const partes: string[] = [];
  if (diasFalta > 0) partes.push(`${diasFalta} ${diasFalta === 1 ? 'falta' : 'faltas'}`);
  if (diasExtra > 0) partes.push(`+${diasExtra} ${diasExtra === 1 ? 'extra' : 'extras'}`);

  if (esMensualCompleto) {
    return {
      esMensualCompleto: true,
      baseDias,
      diasFalta,
      diasExtra,
      diasEfectivos,
      etiquetaPdf: 'Liquidación:',
      textoPdf: partes.length > 0 ? `Mes Completo (${partes.join(', ')})` : 'Mes Completo (El Último)'
    };
  }

  return {
    esMensualCompleto: false,
    baseDias,
    diasFalta,
    diasExtra,
    diasEfectivos,
    etiquetaPdf: 'Días Laborados:',
    textoPdf:
      partes.length > 0
        ? `${diasEfectivos} días (${partes.join(', ')})`
        : `${diasEfectivos} días laborales`
  };
}

/** Verifica si el mismo comprobante ya está adjunto a otro recibo para evitar capturas cruzadas. */
export function findDuplicateCaptureRecibo(
  recibos: ReciboNomina[],
  currentRecibo: Partial<Pick<ReciboNomina, 'id' | 'numeroRecibo'>>,
  candidateHash?: string,
  candidateNombre?: string
): ReciboNomina | null {
  const hashClean = (candidateHash || '').trim();
  const nameClean = (candidateNombre || '').trim();
  const isUuidStyleName = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-/i.test(nameClean);

  return (
    recibos.find(r => {
      if (currentRecibo.id && r.id === currentRecibo.id) return false;
      if (currentRecibo.numeroRecibo && r.numeroRecibo === currentRecibo.numeroRecibo) return false;
      if (!r.comprobanteUrl && !r.comprobanteBase64) return false;
      if (hashClean && r.comprobanteHash && r.comprobanteHash === hashClean) return true;
      if (isUuidStyleName && !r.comprobanteHash && r.comprobanteNombre?.trim() === nameClean) return true;
      return false;
    }) || null
  );
}

/** Mensaje uniforme para alertar cuando se selecciona una imagen ya usada en otro recibo. */
export function formatDuplicateCaptureWarning(dup: ReciboNomina): string {
  const refTxt = dup.referenciaPago ? ` • Ref: ${dup.referenciaPago}` : '';
  const bsTxt = (dup.netoPagarVes || 0).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  return `${dup.empleadoNombre} (${dup.numeroRecibo}${refTxt} • Bs. ${bsTxt})`;
}

export const NOTA_POLITICA_NOMINA_EXTRAS =
  'Nota sobre días adicionales: Todo día extra o tiempo extraordinario laborado se verifica con asistencia/bitácoras y se liquida en la 2da quincena.';

export const NOTA_CANAL_DUDAS_NOMINA =
  'Dudas o inconformidades: Reporta qué día asististe, qué actividades realizaste o cualquier observación directamente desde KANT (Mis Recibos -> Duda / Días Extra), dirigido al Chat en Vivo con Jefatura (evitar escribir al WhatsApp personal).';

export const NOTA_COMPLETA_NOMINA = `${NOTA_POLITICA_NOMINA_EXTRAS} ${NOTA_CANAL_DUDAS_NOMINA}`;

export const CONSULTA_NOMINA_MOTIVOS = [
  'Días adicionales / extra trabajados (para 2da quincena)',
  'Duda sobre descuento o cálculo de quincena',
  'Inconformidad con monto, referencia o capture',
  'Otro comentario sobre este recibo'
] as const;

export function buildMensajeConsultaNominaChat(params: {
  recibo: ReciboNomina;
  motivo: string;
  diasReportados?: string;
  detalle: string;
}): string {
  const { recibo, motivo, diasReportados, detalle } = params;
  const esEsp = isPagoEspecialRecibo(recibo);
  const periodo = getReciboPeriodoTexto(recibo);
  const titulo = getReciboNominaTitulo(recibo);
  const netoBs = (recibo.netoPagarVes || 0).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const netoUsd = (recibo.netoPagarUsd || 0).toFixed(2);
  const lines = [
    `[NÓMINA • ${motivo.trim()}]`,
    `Recibo: ${recibo.numeroRecibo} (${esEsp ? titulo : `Q${recibo.quincena} • ${periodo}`})`,
    `Monto emitido: Bs. ${netoBs} (Ref. $ ${netoUsd})${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''}`,
    diasReportados?.trim() ? `Días / Fechas reportadas: ${diasReportados.trim()}` : '',
    `Detalle / Actividad: ${detalle.trim()}`,
    'Canal: Buzón de Nómina (Portal KANT -> Mis Recibos)'
  ].filter(Boolean);
  return lines.join('\n');
}

export interface DocumentoPersonal {
  id: string;
  tipo:
  | 'cedula'
  | 'rif'
  | 'residencia'
  | 'contrato'
  | 'cv'
  | 'titulo'
  | 'renuncia'
  | 'finiquito'
  | 'pago_firmado'
  | 'otro';
  nombre: string;
  url?: string;
  base64?: string;
  formato?: string;
  tamanio?: string;
  fechaDocumento?: string;
  notas?: string;
  uploadedAt: string;
}

const SPECIFIC_PERSONAL_DOC_TYPES: ReadonlySet<DocumentoPersonal['tipo']> = new Set([
  'cedula',
  'rif',
  'residencia',
  'cv',
  'titulo',
  'contrato',
  'renuncia',
  'finiquito',
]);

export function inferDocumentoPersonalTipoFromFilename(fileName: string): DocumentoPersonal['tipo'] {
  const n = String(fileName || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

  if (/renuncia|egreso|retiro/.test(n)) return 'renuncia';
  if (/finiquito|liquidac|prestacion/.test(n)) return 'finiquito';
  if (/cedula|\bci\b|c\.i|identidad|pasaporte/.test(n)) return 'cedula';
  if (/\brif\b/.test(n)) return 'rif';
  if (/residencia|domicilio/.test(n)) return 'residencia';
  if (/\bcv\b|curriculum|curriculo|hoja de vida|resumen curricular/.test(n)) return 'cv';
  if (/titulo|diploma|certificado|inpre/.test(n)) return 'titulo';
  if (/contrato|convenio|adendum|adenda/.test(n)) return 'contrato';
  if (/recibo|pago|nomina|quincena|utilidad|bono|firmad|transferencia|comprobante/.test(n)) return 'pago_firmado';
  return 'otro';
}

export function reconcileDocumentoPersonalTipo(doc: DocumentoPersonal): {
  doc: DocumentoPersonal;
  changed: boolean;
} {
  if (!doc || doc.tipo !== 'pago_firmado') {
    return { doc, changed: false };
  }
  const inferred = inferDocumentoPersonalTipoFromFilename(doc.nombre);
  if (SPECIFIC_PERSONAL_DOC_TYPES.has(inferred)) {
    return { doc: { ...doc, tipo: inferred }, changed: true };
  }
  return { doc, changed: false };
}

export interface NovedadPersonal {
  id: string;
  fecha: string;
  tipo: 'aumento' | 'permiso' | 'reposo' | 'observacion' | 'felicitacion' | 'acuerdo' | 'egreso';
  titulo: string;
  descripcion: string;
  registradoPor: string;
}

export type DepartamentoPersonal = 'Legal' | 'Marketing' | 'Contabilidad' | 'Servicios Generales' | 'Sistemas' | 'Administración';
export type TipoContratacion = 'Nomina Interna' | 'Honorarios Profesionales' | 'Servicios Externos';

export interface PlantillaEmpleadoNomina {
  id: string;
  nombre: string;
  cedula: string;
  rif?: string;
  cargo: string;
  departamento?: DepartamentoPersonal;
  tipoContratacion?: TipoContratacion;
  fechaIngreso?: string;
  estadoLaboral?: 'activo' | 'retirado';
  fechaEgreso?: string;
  motivoEgreso?: string;
  sueldoMensual: number;
  banco: string;
  tipoPago: 'Transferencia' | 'Pago Móvil' | 'Efectivo' | 'Zelle' | 'Otro';
  frecuenciaPago?: 'quincenal' | 'mensual_ultimo'; // 'quincenal' (15 y último) o 'mensual_ultimo' (un solo pago a fin de mes)
  numeroCuenta?: string; // Número de cuenta bancaria (20 dígitos)
  tipoCuenta?: 'Corriente' | 'Ahorro';
  telefono?: string;
  telefonoEmergencia?: string;
  email?: string;
  direccionHabitacion?: string;
  resumenPerfil?: string;
  documentos?: DocumentoPersonal[];
  novedades?: NovedadPersonal[];
}

const IGNORE_NAME_CONNECTORS = new Set(['de', 'del', 'la', 'las', 'los', 'y', 'e']);

export function normalizeNominaPersonKey(val?: string): string {
  return (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]/g, '');
}

function extractSignificantTokens(val?: string): string[] {
  return (val || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2 && !IGNORE_NAME_CONNECTORS.has(w));
}

export function isSameNominaPerson(aName?: string, bName?: string, aEmail?: string, bEmail?: string): boolean {
  const emailA = (aEmail || '').toLowerCase().trim();
  const emailB = (bEmail || '').toLowerCase().trim();
  if (emailA && emailB && emailA === emailB) return true;

  const keyA = normalizeNominaPersonKey(aName);
  const keyB = normalizeNominaPersonKey(bName);
  if (!keyA || !keyB) return false;
  if (keyA === keyB) return true;

  const tokensA = extractSignificantTokens(aName);
  const tokensB = extractSignificantTokens(bName);
  if (tokensA.length === 0 || tokensB.length === 0) return false;

  const [shorter, longer] = tokensA.length <= tokensB.length ? [tokensA, tokensB] : [tokensB, tokensA];
  if (shorter.length < 2) return false;

  const longerSet = new Set(longer);
  return shorter.every((tok) => longerSet.has(tok));
}

export function isTechnicalDeletedAccount(delUser: { id?: string; username?: string; motivo?: string }): boolean {
  if (delUser.id === 'del_contador_legacy' || delUser.username === 'contador') return true;
  const motivo = (delUser.motivo || '').toLowerCase();
  return /reemplaz|duplicad|migraci|prueba|test|anterior|obsolet/.test(motivo);
}

// Plantilla oficial del Despacho Román & Delgado (Personal Empleado y Asociados)
export const EMPLEADOS_NOMINA_DEFAULT: PlantillaEmpleadoNomina[] = [
  {
    id: 'emp_oscar',
    nombre: 'Oscar Alejandro Pérez Calzadilla',
    cedula: 'V-26.946.187',
    cargo: 'Sistemas & Tecnología',
    departamento: 'Sistemas',
    tipoContratacion: 'Honorarios Profesionales',
    sueldoMensual: 100,
    banco: 'Banesco',
    tipoPago: 'Pago Móvil',
    telefono: '0414-1234567',
    email: 'oscarpc20@romanydelgado.com'
  },
  {
    id: 'emp_carmen',
    nombre: 'Carmen Luisa Delgado',
    cedula: 'V-20.444.081',
    cargo: 'Abogada / Gestión de Despacho',
    departamento: 'Legal',
    tipoContratacion: 'Nomina Interna',
    sueldoMensual: 440,
    banco: 'Venezuela',
    tipoPago: 'Pago Móvil',
    telefono: '0414-9876543',
    email: 'abgcarmendelgado.990@gmail.com'
  },
  {
    id: 'emp_mariela',
    nombre: 'Mariela Isabel Cordero Zapata',
    cedula: 'V-15.421.890',
    cargo: 'Asistente',
    departamento: 'Legal',
    tipoContratacion: 'Nomina Interna',
    sueldoMensual: 80,
    banco: 'Banesco',
    tipoPago: 'Pago Móvil',
    telefono: '0412-5556677',
    email: 'marielaisabel2030@gmail.com'
  },
  {
    id: 'emp_hector',
    nombre: 'Héctor Ramos',
    cedula: 'V-22.189.543',
    cargo: 'Asistente Legal / Procurador',
    departamento: 'Legal',
    tipoContratacion: 'Nomina Interna',
    sueldoMensual: 64,
    banco: 'Venezuela',
    tipoPago: 'Pago Móvil',
    telefono: '0416-1112233',
    email: 'hectorbann@gmail.com'
  },
  {
    id: 'emp_doris',
    nombre: 'Doris Rangel',
    cedula: 'V-13.988.872',
    cargo: 'Coordinador de Servicio & Mantenimiento',
    departamento: 'Servicios Generales',
    tipoContratacion: 'Nomina Interna',
    sueldoMensual: 350,
    banco: 'Tesoro',
    tipoPago: 'Pago Móvil',
    telefono: '0414-0000000',
    email: 'dorisrangel@romanydelgado.com'
  },
  {
    id: 'emp_david',
    nombre: 'Anthony David Moya',
    cedula: 'V-27.123.456',
    cargo: 'Asesor de Marketing & Redes Sociales',
    departamento: 'Marketing',
    tipoContratacion: 'Honorarios Profesionales',
    sueldoMensual: 140,
    banco: 'Tesoro',
    tipoPago: 'Pago Móvil',
    telefono: '0412-5415895',
    email: 'davidmoya@romanydelgado.com'
  },
  {
    id: 'emp_martin',
    nombre: 'Martín Delgado',
    cedula: 'V-10.555.777',
    cargo: 'Contador Público / Finanzas',
    departamento: 'Contabilidad',
    tipoContratacion: 'Honorarios Profesionales',
    sueldoMensual: 200,
    banco: 'Banesco',
    tipoPago: 'Transferencia',
    telefono: '0414-7778899',
    email: 'martindelgado@romanydelgado.com'
  }
];

// Plantilla de Ejemplo Solcargo (Modelo de referencia opcional)
export const PLANTILLA_EJEMPLO_SOLCARGO: PlantillaEmpleadoNomina[] = [
  { id: 'emp_1', nombre: 'Victor Roman', cedula: 'V-18.531.909', cargo: 'Socio Director', sueldoMensual: 500, banco: 'Banesco', tipoPago: 'Transferencia' },
  { id: 'emp_2', nombre: 'Luis Delgado', cedula: 'V-25.451.018', cargo: 'Socio Director', sueldoMensual: 500, banco: 'Mercantil', tipoPago: 'Transferencia' },
  { id: 'emp_3', nombre: 'Carlos Almeida', cedula: 'V-9.820.585', cargo: 'Abogado Asociado', sueldoMensual: 700, banco: 'Banesco', tipoPago: 'Transferencia' },
  { id: 'emp_4', nombre: 'Olberlys Hernandez', cedula: 'V-17.458.419', cargo: 'Asistente Legal', sueldoMensual: 400, banco: 'Banesco', tipoPago: 'Pago Móvil' },
  { id: 'emp_5', nombre: 'Elizabeth Brea', cedula: 'V-9.901.781', cargo: 'Asistente Legal', sueldoMensual: 400, banco: 'Mercantil', tipoPago: 'Pago Móvil' },
  { id: 'emp_6', nombre: 'Yudith Alejandra Romero', cedula: 'V-20.665.919', cargo: 'Abogado Senior', sueldoMensual: 500, banco: 'Banesco', tipoPago: 'Transferencia' },
  { id: 'emp_7', nombre: 'Susana Brazon', cedula: 'V-4.626.273', cargo: 'Asistente Administrativo', sueldoMensual: 300, banco: 'Venezuela', tipoPago: 'Pago Móvil' },
  { id: 'emp_8', nombre: 'Carmen Luisa', cedula: 'V-12.338.408', cargo: 'Asistente Legal', sueldoMensual: 200, banco: 'Banesco', tipoPago: 'Pago Móvil' },
  { id: 'emp_9', nombre: 'German Goite', cedula: 'V-11.420.086', cargo: 'Procurador / Asistente', sueldoMensual: 240, banco: 'Banesco', tipoPago: 'Pago Móvil' },
  { id: 'emp_10', nombre: 'Yolly Gonzalez', cedula: 'V-12.668.575', cargo: 'Asistente', sueldoMensual: 200, banco: 'Venezuela', tipoPago: 'Pago Móvil' },
  { id: 'emp_11', nombre: 'Simon Linares Espinoza', cedula: 'V-17.555.818', cargo: 'Asistente', sueldoMensual: 250, banco: 'Banesco', tipoPago: 'Pago Móvil' },
  { id: 'emp_12', nombre: 'Robin Perez', cedula: 'V-8.634.386', cargo: 'Consultor Jurídico', sueldoMensual: 1000, banco: 'Banesco', tipoPago: 'Transferencia' },
];
