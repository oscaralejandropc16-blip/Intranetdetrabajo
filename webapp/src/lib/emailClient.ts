import { getAuthHeaders } from './supabase';
import { generarReciboNominaBlob } from './pdfExportNomina';
import {
  getReciboNominaTitulo,
  getReciboPeriodoTexto,
  isPagoEspecialRecibo,
  type ReciboNomina
} from '../types/nomina';

export interface SendReciboEmailResult {
  ok: boolean;
  provider?: 'resend' | 'smtp';
  from?: string;
  to?: string;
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

export function buildReciboEmailPayload(recibo: ReciboNomina) {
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

  const text = [
    'ROMÁN & DELGADO C.A. — ASESORES JURÍDICOS',
    `${titulo} (${recibo.numeroRecibo})`,
    '',
    `Estimado(a) ${recibo.empleadoNombre}:`,
    'Adjunto encontrará su comprobante oficial de pago en formato PDF correspondiente a:',
    `- Concepto: ${titulo}`,
    `- Período / Ref.: ${periodo}`,
    `- Monto Neto: Bs. ${netoBs} (Ref. $ ${netoUsd})`,
    `- Tasa BCV Referencial: ${tasaTxt}`,
    `- Banco / Canal: ${recibo.banco} (${recibo.tipoPago})${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''}`,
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
        <p>Le informamos que se ha emitido su comprobante oficial de pago. El recibo firmado y sellado va <strong>adjunto en formato PDF</strong> en este correo.</p>
        <table style="width: 100%; border-collapse: collapse; margin: 16px 0; font-size: 12.5px;">
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563; width: 38%;">Concepto / Modalidad</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; font-weight: bold;">${escapeHtml(titulo)}</td>
          </tr>
          <tr>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb; background: #f9fafb; color: #4b5563;">Período / Referencia</td>
            <td style="padding: 8px 10px; border: 1px solid #e5e7eb;">${escapeHtml(periodo)}</td>
          </tr>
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
        <p style="margin-bottom: 0; color: #4b5563; font-size: 12px;">También puede consultar y descargar este documento en cualquier momento ingresando al portal KANT.</p>
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

export async function enviarReciboPorCorreo(recibo: ReciboNomina, destinoEmail: string): Promise<SendReciboEmailResult> {
  try {
    const { blob, fileName } = await generarReciboNominaBlob(recibo);
    const pdfBase64 = await blobToBase64(blob);
    const { subject, text, html } = buildReciboEmailPayload(recibo);

    const response = await fetch('/api/send-email', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        to: destinoEmail.trim(),
        subject,
        text,
        html,
        attachment: {
          filename: fileName,
          contentBase64: pdfBase64,
          contentType: 'application/pdf'
        }
      })
    });

    const json = await response.json().catch(() => ({}));
    if (!response.ok || json?.error) {
      return {
        ok: false,
        errorCode: json?.error?.code || `HTTP_${response.status}`,
        errorMessage: json?.error?.message || `Error HTTP ${response.status} al enviar correo.`
      };
    }

    return {
      ok: true,
      provider: json?.data?.provider,
      from: json?.data?.from,
      to: json?.data?.to || destinoEmail.trim()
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
}) {
  const cleanSubject = String(params.subject || '').trim();
  const rawBody = String(params.bodyText || '').trim();
  const firmaSender = String(params.senderName || 'Jefatura y Administración').trim();

  const paragraphsHtml = rawBody
    .split(/\n{2,}/)
    .map((block) => {
      const escapedLines = escapeHtml(block.trim()).replace(/\n/g, '<br />');
      return `<p style="margin: 0 0 12px 0; color: #1f2937;">${escapedLines}</p>`;
    })
    .join('');

  const text = [
    'ROMÁN & DELGADO C.A. — ASESORES JURÍDICOS',
    `COMUNICADO OFICIAL: ${cleanSubject}`,
    '',
    rawBody,
    '',
    'Atentamente,',
    `${firmaSender} • Román & Delgado C.A.`
  ].join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 620px; margin: 0 auto; color: #111827; border: 1px solid #d1d5db; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: #172554; color: #ffffff; padding: 20px 24px; border-bottom: 3px solid #1d4ed8;">
        <div style="font-size: 11px; letter-spacing: 1.2px; text-transform: uppercase; color: #bfdbfe; font-weight: bold;">
          Román &amp; Delgado C.A. • Asesores Jurídicos
        </div>
        <h2 style="margin: 6px 0 0; font-size: 17px; line-height: 1.35; color: #ffffff;">
          ${escapeHtml(cleanSubject)}
        </h2>
      </div>
      <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6;">
        ${paragraphsHtml}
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
}): Promise<SendComunicadoEmailResult> {
  try {
    const { subject, text, html } = buildComunicadoEmailPayload(params);
    const response = await fetch('/api/send-email', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({
        to: params.recipients,
        subject,
        text,
        html
      })
    });

    const json = await response.json().catch(() => ({}));
    if (!response.ok || json?.error) {
      return {
        ok: false,
        sent: [],
        failed: [],
        errorCode: json?.error?.code || `HTTP_${response.status}`,
        errorMessage: json?.error?.message || `Error HTTP ${response.status} al enviar comunicado.`
      };
    }

    return {
      ok: true,
      provider: json?.data?.provider,
      from: json?.data?.from,
      sent: Array.isArray(json?.data?.sent) ? json.data.sent : [],
      failed: Array.isArray(json?.data?.failed) ? json.data.failed : []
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
