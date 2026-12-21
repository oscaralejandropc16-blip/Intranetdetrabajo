import { getAuthHeaders } from './supabase';
import { getTipoEventoMeta, type EventoAgenda } from '../types/agenda';
import { buildGoogleCalendarTemplateUrl } from './googleCalendar';
import { generarReciboNominaBlob } from './pdfExportNomina';
import { generarConstanciaLaboralBlob } from './pdfExportConstancia';
import {
  formatFechaConstanciaLarga,
  getTipoConstanciaEtiquetaCorta,
  getTipoConstanciaTitulo,
  type ConstanciaLaboral,
} from '../types/constancias';
import {
  KNOWN_USERS_DIR,
  normalizeName,
  supabaseGetPlantillaNomina,
  supabaseGetSystemUsers,
  type SystemUser
} from './supabaseAdapter';
import {
  getReciboNominaTitulo,
  getReciboPeriodoTexto,
  getResumenDiasNomina,
  isPagoEspecialRecibo,
  NOTA_CANAL_DUDAS_NOMINA,
  NOTA_POLITICA_NOMINA_EXTRAS,
  type PlantillaEmpleadoNomina,
  type ReciboNomina
} from '../types/nomina';
import type { MetodoPagoGasto, RelacionGastos } from '../types/gastos';

const EMAIL_BASIC_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const LEGACY_PLACEHOLDER_EMAILS = new Set(['castillo@romanydelgado.com']);

function isUsableEmail(raw?: string | null): boolean {
  const clean = String(raw || '').trim().toLowerCase();
  return EMAIL_BASIC_RE.test(clean) && !LEGACY_PLACEHOLDER_EMAILS.has(clean);
}

function samePersonNormalized(a?: string | null, b?: string | null): boolean {
  const na = normalizeName(a);
  const nb = normalizeName(b);
  if (!na || !nb) return false;
  if (na === nb) return true;
  if (na.includes('castillo') && nb.includes('castillo')) return true;
  const ta = na.split(/\s+/).filter(w => w.length >= 3);
  const tb = nb.split(/\s+/).filter(w => w.length >= 3);
  if (ta.length === 0 || tb.length === 0) return false;
  const [shortT, longSet] = ta.length <= tb.length ? [ta, new Set(tb)] : [tb, new Set(ta)];
  return shortT.length >= 2 && shortT.every(w => longSet.has(w));
}

export async function resolveEmployeeEmailAddress(params: {
  explicitEmail?: string | null;
  nombre?: string | null;
  cedula?: string | null;
  plantillaPersonal?: PlantillaEmpleadoNomina[];
  systemUsers?: SystemUser[];
}): Promise<string> {
  const direct = String(params.explicitEmail || '').trim();
  if (isUsableEmail(direct)) return direct;

  const targetCedula = String(params.cedula || '').replace(/\D/g, '');
  let plantilla = params.plantillaPersonal;
  if (!plantilla || plantilla.length === 0) {
    try {
      plantilla = await supabaseGetPlantillaNomina();
    } catch {
      plantilla = [];
    }
  }

  const empMatch = (plantilla || []).find(p => {
    const pCed = String(p.cedula || '').replace(/\D/g, '');
    if (targetCedula && pCed && pCed === targetCedula) return true;
    return samePersonNormalized(p.nombre, params.nombre);
  });
  if (isUsableEmail(empMatch?.email)) return String(empMatch?.email).trim();

  let sysUsers = params.systemUsers;
  if (!sysUsers || sysUsers.length === 0) {
    try {
      sysUsers = await supabaseGetSystemUsers();
    } catch {
      sysUsers = [];
    }
  }
  const sysMatch = (sysUsers || []).find(u => samePersonNormalized(u.fullName, params.nombre) || samePersonNormalized(u.username, params.nombre));
  if (isUsableEmail(sysMatch?.email)) return String(sysMatch?.email).trim();

  const knownKey = normalizeName(params.nombre);
  const knownDirect = KNOWN_USERS_DIR[knownKey];
  if (isUsableEmail(knownDirect?.email)) return knownDirect.email;

  return EMAIL_BASIC_RE.test(direct) ? direct : '';
}

export interface EmailAttachmentPayload {
  filename: string;
  contentBase64: string;
  contentType: string;
}

async function sendEmailApiRequest(payload: {
  to: string | string[];
  subject: string;
  text: string;
  html: string;
  attachment?: EmailAttachmentPayload;
  attachments?: EmailAttachmentPayload[];
}): Promise<{ ok: boolean; data?: any; errorCode?: string; errorMessage?: string }> {
  const response = await fetch('/api/send-email', {
    method: 'POST',
    headers: getAuthHeaders(true),
    body: JSON.stringify(payload)
  });

  const json = await response.json().catch(() => ({}));
  if (!response.ok || json?.error) {
    return {
      ok: false,
      errorCode: json?.error?.code || `HTTP_${response.status}`,
      errorMessage: json?.error?.message || `Error HTTP ${response.status} al enviar correo.`
    };
  }
  return { ok: true, data: json?.data };
}

export interface SendReciboEmailResult {
  ok: boolean;
  provider?: 'resend' | 'smtp';
  from?: string;
  to?: string;
  captureIncluded?: boolean;
  errorCode?: string;
  errorMessage?: string;
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const dataUrl = String(reader.result || '');
      const commaIdx = dataUrl.indexOf(',');
      resolve(commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl);
    };
    reader.onerror = () => reject(new Error('No se pudo codificar el PDF para envío.'));
    reader.readAsDataURL(blob);
  });
}

export async function fileToEmailAttachment(file: File): Promise<EmailAttachmentPayload | null> {
  try {
    if (!file || file.size <= 0 || file.size > 3.1 * 1024 * 1024) return null;
    const contentBase64 = await blobToBase64(file);
    return {
      filename: file.name || 'documento.pdf',
      contentBase64,
      contentType: file.type || 'application/pdf'
    };
  } catch {
    return null;
  }
}

function extFromMime(mime: string): string {
  const m = String(mime || '').toLowerCase();
  if (m.includes('png')) return 'png';
  if (m.includes('webp')) return 'webp';
  if (m.includes('pdf')) return 'pdf';
  return 'jpg';
}

async function resolveCaptureAttachment(recibo: ReciboNomina): Promise<EmailAttachmentPayload | null> {
  try {
    const rawB64 = String(recibo.comprobanteBase64 || '').trim();
    if (rawB64) {
      const mimeMatch = rawB64.match(/^data:([^;]+);base64,/i);
      const contentType = mimeMatch?.[1] || 'image/jpeg';
      const base64Clean = rawB64.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
      if (base64Clean) {
        const ext = extFromMime(contentType);
        const filename = String(recibo.comprobanteNombre || `Capture_Pago_${recibo.numeroRecibo || 'RD'}.${ext}`).trim();
        return { filename, contentBase64: base64Clean, contentType };
      }
    }

    const rawUrl = String(recibo.comprobanteUrl || '').trim();
    if (!rawUrl || rawUrl.startsWith('blob:')) return null;

    const res = await fetch(rawUrl, { headers: getAuthHeaders(false) });
    if (!res.ok) return null;
    const blob = await res.blob();
    if (!blob || blob.size === 0 || blob.size > 3.5 * 1024 * 1024) return null;

    const contentType = blob.type || 'image/jpeg';
    const base64Clean = await blobToBase64(blob);
    const ext = extFromMime(contentType);
    const filename = String(recibo.comprobanteNombre || `Capture_Pago_${recibo.numeroRecibo || 'RD'}.${ext}`).trim();
    return { filename, contentBase64: base64Clean, contentType };
  } catch {
    return null;
  }
}

export function buildReciboEmailPayload(recibo: ReciboNomina, hasCapture = false) {
  const esEspecial = isPagoEspecialRecibo(recibo);
  const titulo = esEspecial
    ? getReciboNominaTitulo(recibo)
    : recibo.modalidadLiquidacion === 'mensual_completo'
      ? 'Sueldo Mensual Completo'
      : `Nómina Quincenal (${recibo.quincena === 1 ? '1ra Quincena' : '2da Quincena'})`;
  const periodo = esEspecial
    ? getReciboPeriodoTexto(recibo)
    : `${recibo.periodoInicio} al ${recibo.periodoFin}`;

  const netoBs = (recibo.netoPagarVes || 0).toLocaleString('es-VE', {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2
  });
  const netoUsd = (recibo.netoPagarUsd || 0).toFixed(2);
  const tasaTxt = recibo.tasaCambio
    ? `${recibo.tasaCambio.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} Bs./$`
    : 'Oficial BCV';

  const subject = esEspecial
    ? `Comprobante de ${titulo} (${recibo.numeroRecibo}) • ${periodo} • Román & Delgado`
    : `Recibo de Nómina ${recibo.numeroRecibo} (${periodo}) • Román & Delgado`;

  const resumenDias = !esEspecial ? getResumenDiasNomina(recibo) : null;
  const ajustesConceptos = !esEspecial
    ? (recibo.conceptos || []).filter((c, idx) => idx > 0 && ((c.devengado || 0) > 0 || (c.deduccion || 0) > 0))
    : [];
  const ajustesTextoList = ajustesConceptos.map(c => {
    const valStr = (c.deduccion || 0) > 0 ? `-$ ${(c.deduccion || 0).toFixed(2)}` : `+$ ${(c.devengado || 0).toFixed(2)}`;
    return `${c.concepto}: ${valStr}`;
  });

  const text = [
    'ROMÁN & DELGADO C.A. — ASESORES JURÍDICOS',
    `${titulo} (${recibo.numeroRecibo})`,
    '',
    `Estimado(a) ${recibo.empleadoNombre}:`,
    hasCapture
      ? 'Adjuntos encontrará su recibo oficial de pago en formato PDF y el capture/comprobante bancario correspondiente a:'
      : 'Adjunto encontrará su comprobante oficial de pago en formato PDF correspondiente a:',
    `- Concepto: ${titulo}`,
    `- Período / Ref.: ${periodo}`,
    ...(resumenDias ? [`- Días Laborados: ${resumenDias.textoPdf}`] : []),
    ...(ajustesTextoList.length > 0 ? [`- Ajustes / Detalles: ${ajustesTextoList.join(' | ')}`] : []),
    `- Monto Neto: Bs. ${netoBs} (Ref. $ ${netoUsd})`,
    `- Tasa BCV Referencial: ${tasaTxt}`,
    `- Banco / Canal: ${recibo.banco} (${recibo.tipoPago})${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''}`,
    '',
    'Aclaratoria de Días Adicionales y Consultas:',
    `- ${NOTA_POLITICA_NOMINA_EXTRAS}`,
    `- ${NOTA_CANAL_DUDAS_NOMINA}`,
    '',
    'Atentamente,',
    'Administración y Jefatura — Román & Delgado C.A.'
  ].join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 580px; margin: 0 auto; color: #111827; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
      <div style="background: #111827; color: #ffffff; padding: 18px 22px;">
        <div style="font-size: 11px; letter-spacing: 1px; text-transform: uppercase; color: #cbd5e1;">Román &amp; Delgado C.A. • Comprobante Oficial</div>
        <h2 style="margin: 6px 0 0; font-size: 17px;">${escapeHtml(titulo)} — Nº ${escapeHtml(recibo.numeroRecibo)}</h2>
      </div>
      <div style="padding: 20px 22px; font-size: 13px; line-height: 1.55;">
        <p style="margin-top: 0;">Estimado(a) <strong>${escapeHtml(recibo.empleadoNombre)}</strong>,</p>
        <p>${hasCapture
      ? 'Le informamos que se ha emitido su pago. Van <strong>adjuntos su recibo oficial en PDF y el capture bancario del pago</strong> en este correo.'
      : 'Le informamos que se ha emitido su comprobante oficial de pago. El recibo firmado y sellado va <strong>adjunto en formato PDF</strong> en este correo.'}</p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 12.5px;">
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563; width: 38%;">Concepto / Modalidad</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; font-weight: bold;">${escapeHtml(titulo)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Período / Referencia</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(periodo)}</td>
          </tr>
          ${resumenDias ? `
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">${escapeHtml(resumenDias.etiquetaPdf.replace(/:$/, ''))}</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(resumenDias.textoPdf)}</td>
          </tr>` : ''}
          ${ajustesTextoList.length > 0 ? `
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Ajustes Aplicados</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${ajustesTextoList.map(t => escapeHtml(t)).join('<br/>')}</td>
          </tr>` : ''}
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Monto Liquidado</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; font-weight: bold;">Bs. ${escapeHtml(netoBs)} <span style="color: #6b7280; font-weight: normal;">(Ref. $ ${escapeHtml(netoUsd)})</span></td>
          </tr>
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Tasa BCV Referencial</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(tasaTxt)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Forma de Pago</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(recibo.banco)} • ${escapeHtml(recibo.tipoPago)}${recibo.referenciaPago ? ` • Ref: ${escapeHtml(recibo.referenciaPago)}` : ''}</td>
          </tr>
        </table>
        <div style="margin: 14px 0; padding: 12px 14px; background: #eff6ff; border: 1px solid #bfdbfe; border-left: 4px solid #1d4ed8; border-radius: 8px; font-size: 12px; color: #1e3a8a; line-height: 1.55;">
          <div style="font-weight: bold; margin-bottom: 4px;">Política de Días Adicionales y Consultas</div>
          <p style="margin: 0 0 6px 0;">${escapeHtml(NOTA_POLITICA_NOMINA_EXTRAS)}</p>
          <p style="margin: 0;">${escapeHtml(NOTA_CANAL_DUDAS_NOMINA)}</p>
        </div>
        <p style="margin-bottom: 0; color: #4b5563; font-size: 12px;">También puede consultar y descargar este documento en cualquier momento ingresando al portal KANT (sección <strong>Mis Recibos</strong>).</p>
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function enviarReciboPorCorreo(recibo: ReciboNomina, destinoEmail: string): Promise<SendReciboEmailResult> {
  try {
    const [{ blob, fileName }, captureAttachment] = await Promise.all([
      generarReciboNominaBlob(recibo),
      resolveCaptureAttachment(recibo)
    ]);
    const pdfBase64 = await blobToBase64(blob);
    const hasCapture = Boolean(captureAttachment);
    const { subject, text, html } = buildReciboEmailPayload(recibo, hasCapture);

    const attachments: EmailAttachmentPayload[] = [
      {
        filename: fileName,
        contentBase64: pdfBase64,
        contentType: 'application/pdf'
      },
      ...(captureAttachment ? [captureAttachment] : [])
    ];

    const apiRes = await sendEmailApiRequest({
      to: destinoEmail.trim(),
      subject,
      text,
      html,
      attachments
    });

    if (!apiRes.ok) {
      return {
        ok: false,
        errorCode: apiRes.errorCode,
        errorMessage: apiRes.errorMessage
      };
    }

    return {
      ok: true,
      provider: apiRes.data?.provider,
      from: apiRes.data?.from,
      to: apiRes.data?.to || destinoEmail.trim(),
      captureIncluded: hasCapture
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'NETWORK_OR_PDF_ERROR',
      errorMessage: err?.message || 'No se pudo conectar con el servidor de correo.'
    };
  }
}

export interface SendComunicadoEmailResult {
  ok: boolean;
  provider?: 'resend' | 'smtp';
  from?: string;
  sent: string[];
  failed: Array<{ email: string; message: string }>;
  errorCode?: string;
  errorMessage?: string;
}

export function buildComunicadoEmailPayload(params: {
  subject: string;
  bodyText: string;
  senderName?: string;
  kind?: 'comunicado' | 'llamado_atencion';
  attachmentName?: string;
  attachmentUrl?: string;
}) {
  const cleanSubject = String(params.subject || '').trim();
  const rawBody = String(params.bodyText || '').trim();
  const firmaSender = String(params.senderName || 'Jefatura y Administración').trim();
  const isLlamado = params.kind === 'llamado_atencion';
  const rawAttUrl = String(params.attachmentUrl || '').trim();
  const publicAttachmentUrl =
    rawAttUrl.startsWith('/') && typeof window !== 'undefined'
      ? `${window.location.origin}${rawAttUrl}`
      : rawAttUrl;
  const cleanAttachmentName =
    String(params.attachmentName || '').trim() || (publicAttachmentUrl ? 'Documento Adjunto (PDF)' : '');
  const hasAttachmentInfo = Boolean(cleanAttachmentName || publicAttachmentUrl);

  const paragraphsHtml = rawBody
    .split(/\n{2,}/)
    .map((block) => {
      const escapedLines = escapeHtml(block.trim()).replace(/\n/g, '<br />');
      return `<p style="margin: 0 0 12px 0; color: #1f2937;">${escapedLines}</p>`;
    })
    .join('');

  const text = [
    'ROMÁN & DELGADO C.A. — ASESORES JURÍDICOS',
    `${isLlamado ? 'LLAMADO DE ATENCIÓN OFICIAL' : 'COMUNICADO OFICIAL'}: ${cleanSubject}`,
    '',
    rawBody,
    ...(hasAttachmentInfo
      ? [
        '',
        `Documento adjunto: ${cleanAttachmentName}${publicAttachmentUrl ? ` (${publicAttachmentUrl})` : ''}`
      ]
      : []),
    '',
    'Atentamente,',
    `${firmaSender} • Román & Delgado C.A.`
  ].join('\n');

  const headerBg = isLlamado ? '#991b1b' : '#172554';
  const headerBorder = isLlamado ? '#dc2626' : '#1d4ed8';
  const headerSubColor = isLlamado ? '#fecaca' : '#bfdbfe';
  const headerEyebrow = isLlamado
    ? 'Román & Delgado C.A. • LLAMADO DE ATENCIÓN OFICIAL'
    : 'Román & Delgado C.A. • Asesores Jurídicos';

  const attachmentBlockHtml = hasAttachmentInfo
    ? `
        <div style="margin: 16px 0 0; padding: 12px 14px; background: #f8fafc; border: 1px solid #cbd5e1; border-radius: 10px; font-size: 13px; color: #0f172a;">
          <div style="font-weight: bold; margin-bottom: ${publicAttachmentUrl ? '8px' : '0'};">
            Documento adjunto: ${escapeHtml(cleanAttachmentName)}
          </div>
          ${publicAttachmentUrl
            ? `<a href="${escapeHtml(publicAttachmentUrl)}" target="_blank" rel="noopener noreferrer" style="display: inline-block; padding: 8px 14px; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: bold; font-size: 12px; border-radius: 8px;">Abrir / Descargar Documento</a>`
            : ''}
        </div>`
    : '';

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 620px; margin: 0 auto; color: #111827; border: 1px solid ${isLlamado ? '#fca5a5' : '#d1d5db'}; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: ${headerBg}; color: #ffffff; padding: 20px 24px; border-bottom: 3px solid ${headerBorder};">
        <div style="font-size: 11px; letter-spacing: 1.2px; text-transform: uppercase; color: ${headerSubColor}; font-weight: bold;">
          ${headerEyebrow}
        </div>
        <h2 style="margin: 6px 0 0; font-size: 17px; line-height: 1.35; color: #ffffff;">
          ${escapeHtml(cleanSubject)}
        </h2>
      </div>
      <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6;">
        ${paragraphsHtml}
        ${attachmentBlockHtml}
        <div style="margin-top: 20px; padding-top: 14px; border-top: 1px solid #e5e7eb; font-size: 12.5px; color: #4b5563;">
          <strong style="color: #111827; display: block;">Atentamente,</strong>
          <span>${escapeHtml(firmaSender)} — Román &amp; Delgado C.A.</span>
        </div>
      </div>
    </div>
  `.trim();

  return { subject: cleanSubject, text, html };
}

export async function enviarComunicadoPorCorreo(params: {
  recipients: string[];
  subject: string;
  bodyText: string;
  senderName?: string;
  kind?: 'comunicado' | 'llamado_atencion';
  attachment?: EmailAttachmentPayload | null;
  attachmentName?: string;
  attachmentUrl?: string;
}): Promise<SendComunicadoEmailResult> {
  try {
    const { subject, text, html } = buildComunicadoEmailPayload({
      subject: params.subject,
      bodyText: params.bodyText,
      senderName: params.senderName,
      kind: params.kind,
      attachmentName: params.attachmentName || params.attachment?.filename,
      attachmentUrl: params.attachmentUrl
    });
    const apiRes = await sendEmailApiRequest({
      to: params.recipients,
      subject,
      text,
      html,
      attachments: params.attachment ? [params.attachment] : undefined
    });

    if (!apiRes.ok) {
      return {
        ok: false,
        sent: [],
        failed: [],
        errorCode: apiRes.errorCode,
        errorMessage: apiRes.errorMessage
      };
    }

    return {
      ok: true,
      provider: apiRes.data?.provider,
      from: apiRes.data?.from,
      sent: Array.isArray(apiRes.data?.sent) ? apiRes.data.sent : [],
      failed: Array.isArray(apiRes.data?.failed) ? apiRes.data.failed : []
    };
  } catch (err: any) {
    return {
      ok: false,
      sent: [],
      failed: [],
      errorCode: 'NETWORK_ERROR',
      errorMessage: err?.message || 'No se pudo conectar con el servidor de correo.'
    };
  }
}

export async function enviarConfirmacionGastoPorCorreo(params: {
  relacion: RelacionGastos;
  metodoPago: MetodoPagoGasto;
  referenciaPago?: string;
  fechaPago?: string;
  comentario?: string;
  destinoEmail: string;
}): Promise<SendReciboEmailResult> {
  try {
    const { relacion, metodoPago, referenciaPago, fechaPago, comentario, destinoEmail } = params;
    const totalUsd = Number(relacion.totalUsd || 0).toFixed(2);
    const totalBs = Number(relacion.totalVes || 0).toLocaleString('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    const titulo = String(relacion.titulo || `Relación de Gastos (${relacion.periodo})`).trim();
    const fechaTxt = String(fechaPago || new Date().toISOString().split('T')[0]).trim();
    const refTxt = String(referenciaPago || '').trim();
    const obsTxt = String(comentario || '').trim();

    const subject = `Reembolso Pagado: ${titulo} • Román & Delgado`;
    const text = [
      'ROMÁN & DELGADO C.A. — ADMINISTRACIÓN',
      `CONFIRMACIÓN DE PAGO / REEMBOLSO DE GASTOS`,
      '',
      `Estimado(a) ${relacion.empleado}:`,
      `Le confirmamos que su relación de gastos "${titulo}" ha sido liquidada y pagada:`,
      `- Monto Total: Bs. ${totalBs} (Ref. $ ${totalUsd} USD)`,
      `- Vía de Pago: ${metodoPago}${refTxt ? ` • Ref: ${refTxt}` : ''}`,
      `- Fecha de Liquidación: ${fechaTxt}`,
      ...(obsTxt ? [`- Nota de Administración: ${obsTxt}`] : []),
      '',
      'Puede consultar el detalle completo ingresando al módulo Gastos & Reembolsos en KANT.',
      'Atentamente, Administración — Román & Delgado C.A.'
    ].join('\n');

    const html = `
      <div style="font-family: Arial, Helvetica, sans-serif; max-width: 580px; margin: 0 auto; color: #111827; border: 1px solid #e5e7eb; border-radius: 12px; overflow: hidden;">
        <div style="background: #111827; color: #ffffff; padding: 18px 22px;">
          <div style="font-size: 11px; letter-spacing: 1px; text-transform: uppercase; color: #cbd5e1;">Román &amp; Delgado C.A. • Confirmación de Pago</div>
          <h2 style="margin: 6px 0 0; font-size: 17px;">Reembolso de Gastos Liquidado</h2>
        </div>
        <div style="padding: 20px 22px; font-size: 13px; line-height: 1.55;">
          <p style="margin-top: 0;">Estimado(a) <strong>${escapeHtml(relacion.empleado)}</strong>,</p>
          <p>Le informamos que se ha procesado el pago de su relación de gastos <strong>${escapeHtml(titulo)}</strong>:</p>
          <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 12.5px;">
            <tr>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563; width: 38%;">Concepto</td>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb; font-weight: bold;">${escapeHtml(titulo)}</td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Monto Liquidado</td>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb; font-weight: bold;">Bs. ${escapeHtml(totalBs)} <span style="color: #6b7280; font-weight: normal;">(Ref. $ ${escapeHtml(totalUsd)} USD)</span></td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Forma de Pago</td>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(metodoPago)}${refTxt ? ` • Ref: ${escapeHtml(refTxt)}` : ''}</td>
            </tr>
            <tr>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Fecha de Pago</td>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(fechaTxt)}</td>
            </tr>
            ${obsTxt ? `
            <tr>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Observación</td>
              <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(obsTxt)}</td>
            </tr>` : ''}
          </table>
          <p style="margin-bottom: 0; color: #4b5563; font-size: 12px;">El comprobante y detalle permanecen disponibles en el módulo Gastos &amp; Reembolsos de KANT.</p>
        </div>
      </div>
    `.trim();

    const apiRes = await sendEmailApiRequest({
      to: destinoEmail.trim(),
      subject,
      text,
      html
    });
    if (!apiRes.ok) {
      return {
        ok: false,
        errorCode: apiRes.errorCode,
        errorMessage: apiRes.errorMessage
      };
    }

    return {
      ok: true,
      provider: apiRes.data?.provider,
      from: apiRes.data?.from,
      to: apiRes.data?.to || destinoEmail.trim()
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      errorMessage: err?.message || 'No se pudo conectar con el servidor de correo.'
    };
  }
}

export function buildBolsaCandidatoEmailPayload(params: {
  nombre: string;
  cargo: string;
  subject: string;
  bodyText: string;
}) {
  const cleanSubject = String(params.subject || '').trim();
  const cleanBody = String(params.bodyText || '').trim();
  const safeCargo = String(params.cargo || 'Talento General').trim();

  const paragraphsHtml = cleanBody
    .split(/\n{2,}/)
    .map((block) => {
      const escapedLines = escapeHtml(block.trim()).replace(/\n/g, '<br />');
      return `<p style="margin: 0 0 12px 0; color: #1f2937;">${escapedLines}</p>`;
    })
    .join('');

  const text = [
    `ROMÁN & DELGADO C.A. — TALENTO HUMANO (${safeCargo})`,
    cleanSubject,
    '',
    cleanBody,
    '',
    'Atentamente,',
    'Talento Humano y Jefatura — Román & Delgado C.A.'
  ].join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #111827; border: 1px solid #d1d5db; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: #172554; color: #ffffff; padding: 20px 24px; border-bottom: 3px solid #1d4ed8;">
        <div style="font-size: 11px; letter-spacing: 1.2px; text-transform: uppercase; color: #bfdbfe; font-weight: bold;">
          Román &amp; Delgado C.A. • Bolsa de Empleo (${escapeHtml(safeCargo)})
        </div>
        <h2 style="margin: 6px 0 0; font-size: 17px; line-height: 1.35; color: #ffffff;">
          ${escapeHtml(cleanSubject)}
        </h2>
      </div>
      <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6;">
        ${paragraphsHtml}
        <div style="margin-top: 20px; padding-top: 14px; border-top: 1px solid #e5e7eb; font-size: 12.5px; color: #4b5563;">
          <strong style="color: #111827; display: block;">Atentamente,</strong>
          <span>Talento Humano y Jefatura — Román &amp; Delgado C.A.</span>
        </div>
      </div>
    </div>
  `.trim();

  return { subject: cleanSubject, text, html };
}

export async function enviarCorreoCandidatoBolsa(params: {
  destinoEmail: string;
  nombre: string;
  cargo: string;
  subject: string;
  bodyText: string;
}): Promise<SendReciboEmailResult> {
  try {
    const { subject, text, html } = buildBolsaCandidatoEmailPayload(params);
    const apiRes = await sendEmailApiRequest({
      to: params.destinoEmail.trim(),
      subject,
      text,
      html
    });
    if (!apiRes.ok) {
      return {
        ok: false,
        errorCode: apiRes.errorCode,
        errorMessage: apiRes.errorMessage
      };
    }
    return {
      ok: true,
      provider: apiRes.data?.provider,
      from: apiRes.data?.from,
      to: apiRes.data?.to || params.destinoEmail.trim()
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'NETWORK_ERROR',
      errorMessage: err?.message || 'No se pudo conectar con el servidor de correo.'
    };
  }
}

export async function enviarAlertaCorreoConsultaNomina(params: {
  recibo: ReciboNomina;
  destinatario: 'Jefatura' | 'Victor Roman' | 'Luis Delgado';
  motivo: string;
  diasReportados?: string;
  detalle: string;
  empleadoNombre: string;
}): Promise<{ ok: boolean; sent: string[]; errorMessage?: string }> {
  try {
    const periodo = getReciboPeriodoTexto(params.recibo);
    const montoVes = (params.recibo.netoPagarVes || 0).toLocaleString('es-VE', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2
    });
    const montoUsd = (params.recibo.netoPagarUsd || 0).toFixed(2);
    const response = await fetch('/api/send-email', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        kind: 'consulta_nomina',
        destinatario: params.destinatario,
        empleadoNombre: params.empleadoNombre,
        numeroRecibo: params.recibo.numeroRecibo,
        periodo: isPagoEspecialRecibo(params.recibo)
          ? `${getReciboNominaTitulo(params.recibo)} • ${periodo}`
          : `Q${params.recibo.quincena} • ${periodo}`,
        montoVes,
        montoUsd,
        referenciaPago: params.recibo.referenciaPago || '',
        motivo: params.motivo,
        diasReportados: params.diasReportados || '',
        detalle: params.detalle
      })
    });
    const json = await response.json().catch(() => ({}));
    if (!response.ok || json?.error) {
      return {
        ok: false,
        sent: [],
        errorMessage: json?.error?.message || `Error HTTP ${response.status}`
      };
    }
    const sent = Array.isArray(json?.data?.sent)
      ? json.data.sent
      : (json?.data?.to ? [json.data.to] : []);
    return { ok: true, sent };
  } catch (err: any) {
    return {
      ok: false,
      sent: [],
      errorMessage: err?.message || 'No se pudo enviar el aviso por correo.'
    };
  }
}

export async function enviarConstanciaPorCorreo(params: {
  constancia: ConstanciaLaboral;
  destinoEmail: string;
}): Promise<SendReciboEmailResult> {
  const cleanEmail = String(params.destinoEmail || '').trim();
  if (!isUsableEmail(cleanEmail)) {
    return {
      ok: false,
      errorCode: 'INVALID_EMAIL',
      errorMessage: 'Ingresa un correo electrónico válido para el trabajador.'
    };
  }

  try {
    const { constancia } = params;
    const { blob, fileName } = await generarConstanciaLaboralBlob(constancia);
    const contentBase64 = await blobToBase64(blob);
    const tituloCorto = getTipoConstanciaEtiquetaCorta(constancia.tipo);
    const tituloLargo = getTipoConstanciaTitulo(constancia.tipo);
    const fechaTxt = formatFechaConstanciaLarga(constancia.fechaEmision);
    const firmanteTxt =
      constancia.firmanteSocio === 'ambos'
        ? 'los Dres. Víctor Alfonso Román Acosta y Luis Martin Delgado Niño'
        : constancia.firmanteSocio === 'luis'
          ? 'Dr. Luis Martin Delgado Niño'
          : 'Dr. Víctor Alfonso Román Acosta';

    const subject = `${tituloCorto} (${constancia.numeroCorrelativo}) • Román & Delgado`;
    const text = [
      'ROMÁN & DELGADO C.A. — ESCRITORIO JURÍDICO',
      `${tituloLargo} (${constancia.numeroCorrelativo})`,
      '',
      `Estimado(a) ${constancia.trabajadorNombre}:`,
      `Adjunto enviamos su ${tituloCorto.toLowerCase()} emitida el ${fechaTxt} y debidamente firmada y sellada por ${firmanteTxt}.`,
      '',
      `Cargo indicado: ${constancia.trabajadorCargo}`,
      `Destinatario: ${constancia.dirigidoA || 'A QUIEN PUEDA INTERESAR'}`,
      '',
      'Atentamente,',
      'Dirección — Román & Delgado C.A.',
    ].join('\n');

    const html = `
      <div style="font-family:Segoe UI,Arial,sans-serif;max-width:620px;margin:0 auto;background:#ffffff;border:1px solid #e2e8f0;border-radius:14px;overflow:hidden;color:#0f172a;">
        <div style="background:#0f172a;padding:18px 24px;border-bottom:4px solid #c59b27;">
          <div style="color:#ffffff;font-weight:800;font-size:16px;letter-spacing:0.4px;">ROMÁN &amp; DELGADO C.A.</div>
          <div style="color:#e5bf43;font-size:11px;font-weight:700;margin-top:3px;text-transform:uppercase;">${escapeHtml(tituloLargo)} &bull; ${escapeHtml(constancia.numeroCorrelativo)}</div>
        </div>
        <div style="padding:22px 24px;font-size:14px;line-height:1.6;">
          <p style="margin:0 0 12px 0;">Estimado(a) <strong>${escapeHtml(constancia.trabajadorNombre)}</strong>,</p>
          <p style="margin:0 0 14px 0;">Adjunto encontrará en formato PDF su <strong>${escapeHtml(tituloCorto)}</strong> emitida en fecha <strong>${escapeHtml(fechaTxt)}</strong>, debidamente firmada y sellada por <strong>${escapeHtml(firmanteTxt)}</strong>.</p>
          <div style="background:#f8fafc;border:1px solid #e2e8f0;border-left:4px solid #1d4ed8;border-radius:8px;padding:12px 14px;font-size:13px;color:#334155;">
            <div><strong>Referencia:</strong> ${escapeHtml(constancia.numeroCorrelativo)}</div>
            <div><strong>Cargo:</strong> ${escapeHtml(constancia.trabajadorCargo)}</div>
            <div><strong>Dirigida a:</strong> ${escapeHtml(constancia.dirigidoA || 'A QUIEN PUEDA INTERESAR')}</div>
          </div>
          <p style="margin:18px 0 0 0;font-size:12px;color:#64748b;">Documento emitido a través de la Plataforma KANT &mdash; Román &amp; Delgado C.A.</p>
        </div>
      </div>
    `;

    const apiRes = await sendEmailApiRequest({
      to: cleanEmail,
      subject,
      text,
      html,
      attachment: {
        filename: fileName,
        contentBase64,
        contentType: 'application/pdf'
      }
    });

    if (!apiRes.ok) {
      return {
        ok: false,
        errorCode: apiRes.errorCode,
        errorMessage: apiRes.errorMessage
      };
    }

    return {
      ok: true,
      provider: apiRes.data?.provider,
      from: apiRes.data?.from,
      to: apiRes.data?.to || cleanEmail
    };
  } catch (err: any) {
    return {
      ok: false,
      errorCode: 'CONSTANCIA_EMAIL_ERROR',
      errorMessage: err?.message || 'No se pudo enviar la constancia por correo.'
    };
  }
}

export async function enviarInvitacionAgendaPorCorreo(params: {
  evento: EventoAgenda;
  recipients: string[];
}): Promise<{ ok: boolean; sent: string[]; failedCount?: number; errorMessage?: string }> {
  const validRecipients = Array.from(
    new Set(
      (params.recipients || [])
        .map(e => String(e || '').trim().toLowerCase())
        .filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e))
    )
  ).slice(0, 40);

  if (validRecipients.length === 0) {
    return {
      ok: false,
      sent: [],
      errorMessage: 'No hay correos válidos seleccionados para enviar la invitación.'
    };
  }

  try {
    const meta = getTipoEventoMeta(params.evento.tipo);
    const googleCalendarUrl = buildGoogleCalendarTemplateUrl({
      ...params.evento,
      destinatariosEmails: validRecipients,
    });

    const response = await fetch('/api/send-email', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        kind: 'agenda_evento_ics',
        eventId: params.evento.id,
        titulo: params.evento.titulo,
        tipoLabel: meta.shortLabel,
        fecha: params.evento.fecha,
        horaInicio: params.evento.horaInicio,
        horaFin: params.evento.horaFin || '',
        lugar: params.evento.lugar || '',
        expediente: params.evento.expedienteRelacionado || '',
        descripcion: params.evento.descripcion || '',
        creatorName: params.evento.createdBy || 'Equipo KANT',
        googleCalendarUrl,
        recipients: validRecipients,
      })
    });

    const json = await response.json().catch(() => ({}));
    if (!response.ok || json?.error) {
      return {
        ok: false,
        sent: [],
        errorMessage: json?.error?.message || `Error HTTP ${response.status}`
      };
    }

    const sent = Array.isArray(json?.data?.sent) ? json.data.sent : validRecipients;
    const failedCount = typeof json?.data?.failedCount === 'number' ? json.data.failedCount : 0;
    return { ok: true, sent, failedCount };
  } catch (err: any) {
    return {
      ok: false,
      sent: [],
      errorMessage: err?.message || 'No se pudo enviar la invitación de calendario por correo.'
    };
  }
}
