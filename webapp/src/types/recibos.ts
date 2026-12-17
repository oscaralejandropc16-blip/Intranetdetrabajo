/**
 * Tipos de datos para el Módulo de Recibos de Honorarios y Facturación de Clientes
 * Román & Delgado — Sistema KANT
 */

export type TipoReciboCliente = 'Honorarios Profesionales' | 'Provisión de Gastos' | 'Consulta Legal';

export type MetodoPagoCliente = 
  | 'Efectivo Divisas ($)' 
  | 'Efectivo Bolívares (Bs.)' 
  | 'Transferencia Bancaria' 
  | 'Pago Móvil' 
  | 'Zelle' 
  | 'USDT (Binance)'
  | 'Otro';

export type TipoLogoDocumento = 'empresa' | 'kant';

export interface AjusteTasaCambiaria {
  activo: boolean;
  fechaPago?: string;            // YYYY-MM-DD fecha en que pagó el cliente
  montoBolivaresPagado: number;  // Monto pagado en Bs. (ej. 464270)
  tasaBcvReferencia: number;     // Tasa BCV usada para el equivalente pactado
  tasaMercadoAlta: number;       // Tasa alta de mercado / Binance P2P usada
  montoPactadoUsd: number;       // Monto pactado o equivalente en BCV ($500)
  montoRealUsd: number;          // Valor real a tasa alta (Bs / tasaMercadoAlta)
  diferenciaPendienteUsd: number;// Diferencia pendiente en USD (montoPactadoUsd - montoRealUsd)
  diferenciaPendienteBs?: number;// Diferencia equivalente en Bs. a la tasa alta
  etiquetaTasaAlta?: string;     // ej. "Binance P2P", "Paralelo Mercado"
  notaDiferencia?: string;       // Nota legible generada/editable para imprimir en documento
}

export interface ReciboCliente {
  id: string;
  cloudId?: string;              // UUID del registro en la base de datos (investigaciones_kant.id)
  numeroRecibo: string;          // ej: "RD-REC-2026-001"
  tipoRecibo: TipoReciboCliente;  // Honorarios o Gastos
  clienteNombre: string;         // ej: "Aquiles..."
  clienteCedula: string;         // ej: "V-12.345.678"
  clienteTelefono?: string;
  clienteEmail?: string;
  clienteDireccion?: string;
  expedienteRelacionado?: string;// Nro o Asunto del caso
  concepto: string;              // Descripción del servicio legal o trámite
  monto: number;                 // Cantidad recibida
  moneda: 'USD' | 'VES';         // Dólares o Bolívares
  tasaBcv?: number;              // Tasa oficial en Bs/$ si aplica
  montoEquivalente?: number;     // Equivalente calculado
  metodoPago: MetodoPagoCliente; // Efectivo, Cuenta, Pago Móvil, Zelle
  bancoDestino?: string;         // Banesco, Mercantil, etc.
  referenciaPago?: string;       // Nro de referencia bancaria o comprobante
  fecha: string;                 // YYYY-MM-DD
  hora?: string;                 // HH:MM AM/PM
  abogadoReceptor: string;       // Abogado que atendió y recibió el dinero
  firmanteSocio?: 'victor' | 'luis'; // Socio director cuyo sello y firma aparecen en el PDF
  estado: 'Emitido' | 'Anulado';
  notasInternas?: string;
  ajusteCambiario?: AjusteTasaCambiaria;
  created_at: string;
}

export interface RequisicionPago {
  id: string;
  cloudId?: string;              // UUID en investigaciones_kant
  numeroRequisicion: string;     // ej: "RD-REQ-2026-001"
  tipoOperacion?: 'egreso' | 'cobro_cliente'; // "egreso" (pago/viático) o "cobro_cliente" (solicitud de pago a cliente)
  conceptoCategoria: string;     // ej: "Viáticos", "Gastos de Tribunal", "Diferencial Cambiario", "Honorarios", "Otro"
  beneficiarioNombre: string;    // Persona/entidad a pagar o cliente a cobrar
  beneficiarioCedulaRif?: string;
  beneficiarioTelefono?: string;
  beneficiarioDireccion?: string;// Domicilio fiscal del cliente / beneficiario
  expedienteRelacionado?: string;
  concepto: string;              // Detalle formal de la requisición
  monto: number;
  moneda: 'USD' | 'VES';
  incluirIva?: boolean;
  baseImponible?: number;
  ivaPorcentaje?: number;
  ivaMonto?: number;
  tasaModo?: 'ninguna' | 'mayor_valor' | 'bcv';
  tasaBcv?: number;
  montoEquivalente?: number;
  fecha: string;                 // Fecha de emisión YYYY-MM-DD
  fechaLimitePago?: string;      // Opcional: Fecha "Debe ser pagado antes de" YYYY-MM-DD
  metodoPagoSugerido?: MetodoPagoCliente;
  bancoDestino?: string;
  referenciaPago?: string;
  notaVisible?: string;          // Nota impresa en la requisición (diferencial/observaciones)
  ajusteCambiario?: AjusteTasaCambiaria;
  logoTipo?: TipoLogoDocumento;
  emisorNombre: string;
  firmanteSocio?: 'victor' | 'luis'; // Socio director cuyo sello y firma aparecen en el PDF
  empresaRazonSocial?: string;
  empresaRif?: string;
  empresaDireccion?: string;
  estado: 'Emitida' | 'Pagada' | 'Anulada';
  created_at: string;
}

export interface ResumenRecibos {
  totalUsd: number;
  totalVes: number;
  totalEmitidos: number;
  totalHonorarios: number;
  totalGastos: number;
}
