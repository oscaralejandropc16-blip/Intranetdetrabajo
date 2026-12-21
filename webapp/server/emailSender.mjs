import nodemailer from 'nodemailer';
import { verifySessionToken } from './neonHandler.mjs';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_ATTACHMENT_BYTES = Math.floor(4.2 * 1024 * 1024);
const MAX_RECIPIENTS = 40;

function cleanHeaderText(val, maxLen = 200) {
  return String(val || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizeFilename(rawName) {
  const clean = cleanHeaderText(rawName || 'Comprobante.pdf', 140).replace(/["\\/:*?<>|]/g, '_');
  return clean || 'Comprobante.pdf';
}

const MAX_ATTACHMENTS = 4;

function parseSingleAttachment(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const b64Input = String(raw.contentBase64 || '').trim();
  if (!b64Input) return null;

  const base64Clean = b64Input.replace(/^data:[^;]+;base64,/i, '').replace(/\s+/g, '');
  const buffer = Buffer.from(base64Clean, 'base64');
  if (!buffer.length || buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new Error('Uno de los archivos adjuntos supera el tamaño máximo permitido (4,2 MB).');
  }

  return {
    filename: sanitizeFilename(raw.filename),
    contentType: cleanHeaderText(raw.contentType || 'application/pdf', 80) || 'application/pdf',
    base64: buffer.toString('base64'),
    buffer
  };
}

function parseAttachments(rawSingle, rawList) {
  const list = [];
  if (Array.isArray(rawList) && rawList.length > 0) {
    for (const item of rawList.slice(0, MAX_ATTACHMENTS)) {
      const parsed = parseSingleAttachment(item);
      if (parsed) list.push(parsed);
    }
  } else {
    const parsed = parseSingleAttachment(rawSingle);
    if (parsed) list.push(parsed);
  }

  const totalBytes = list.reduce((sum, item) => sum + item.buffer.length, 0);
  if (totalBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error('Los archivos adjuntos combinados superan el máximo permitido (4,2 MB).');
  }
  return list;
}

function parseRecipients(rawTo) {
  const list = Array.isArray(rawTo)
    ? rawTo
    : String(rawTo || '')
        .split(/[\s,;]+/)
        .filter(Boolean);

  const unique = [];
  const seen = new Set();
  for (const item of list) {
    const clean = cleanHeaderText(item, 160).toLowerCase();
    if (!clean) continue;
    if (!EMAIL_RE.test(clean)) {
      return { valid: false, invalidEmail: clean, recipients: [] };
    }
    if (!seen.has(clean)) {
      seen.add(clean);
      unique.push(clean);
    }
  }

  if (unique.length === 0 || unique.length > MAX_RECIPIENTS) {
    return {
      valid: false,
      invalidEmail: unique.length > MAX_RECIPIENTS ? `Demasiados destinatarios (máximo ${MAX_RECIPIENTS})` : '',
      recipients: []
    };
  }
  return { valid: true, recipients: unique };
}

export function escapeEmailHtml(raw) {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export async function deliverTransactionalEmail({
  recipients,
  subject,
  text,
  html,
  attachment = null,
  attachments = [],
  env = process.env,
  fetchImpl = fetch,
  createTransportImpl = nodemailer.createTransport
}) {
  const finalAttachments = Array.isArray(attachments) && attachments.length > 0
    ? attachments
    : (attachment ? [attachment] : []);
  const resendKey = String(env.RESEND_API_KEY || '').trim();
  const smtpPass = String(env.SMTP_PASS || '').trim();
  const smtpUser = String(env.SMTP_USER || 'asistente@romanydelgado.com').trim();
  const smtpHost = String(env.SMTP_HOST || 'mail.privateemail.com').trim();
  const smtpPort = Math.max(1, Number(env.SMTP_PORT || 465) || 465);
  const fromAddress = cleanHeaderText(
    env.EMAIL_FROM || `Román & Delgado C.A. <${smtpUser || 'asistente@romanydelgado.com'}>`,
    180
  );

  if (!resendKey && !smtpPass) {
    return {
      ok: false,
      status: 503,
      errorCode: 'EMAIL_NOT_CONFIGURED',
      errorMessage:
        'El envío automático aún no tiene credenciales configuradas en Vercel. Configura SMTP_USER + SMTP_PASS de asistente@romanydelgado.com (o RESEND_API_KEY) en Environment Variables.'
    };
  }

  // Modo 1: Resend API
  if (resendKey) {
    const sent = [];
    const failed = [];
    let firstId = null;

    for (const recipient of recipients) {
      try {
        const resendBody = {
          from: fromAddress,
          to: [recipient],
          subject,
          text: text || undefined,
          html,
          ...(finalAttachments.length > 0
            ? {
                attachments: finalAttachments.map((a) => ({
                  filename: a.filename,
                  content: a.base64
                }))
              }
            : {})
        };

        const res = await fetchImpl('https://api.resend.com/emails', {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${resendKey}`,
            'Content-Type': 'application/json'
          },
          body: JSON.stringify(resendBody)
        });
        const resJson = await res.json().catch(() => ({}));
        if (!res.ok) {
          failed.push({
            email: recipient,
            message: resJson?.message || `Error HTTP ${res.status} con Resend.`
          });
        } else {
          if (!firstId && resJson?.id) firstId = resJson.id;
          sent.push(recipient);
        }
      } catch (err) {
        failed.push({
          email: recipient,
          message: err?.message || 'Error de conexión con Resend.'
        });
      }
    }

    if (sent.length === 0) {
      return {
        ok: false,
        status: 502,
        errorCode: 'RESEND_ERROR',
        errorMessage: failed[0]?.message || 'No se pudo enviar el correo vía Resend.'
      };
    }

    return {
      ok: true,
      status: 200,
      data: { id: firstId, provider: 'resend', from: fromAddress, to: sent[0], sent, failed }
    };
  }

  // Modo 2: SMTP directo (PrivateEmail mail.privateemail.com o Google Workspace)
  let transporter = null;
  try {
    transporter = createTransportImpl({
      host: smtpHost,
      port: smtpPort,
      secure: smtpPort === 465,
      pool: recipients.length > 1,
      maxConnections: 2,
      auth: {
        user: smtpUser,
        pass: smtpPass
      },
      connectionTimeout: 10000,
      greetingTimeout: 10000,
      socketTimeout: 12000
    });

    const sent = [];
    const failed = [];
    let firstId = null;

    for (const recipient of recipients) {
      try {
        const info = await transporter.sendMail({
          from: fromAddress,
          to: recipient,
          subject,
          text,
          html,
          ...(finalAttachments.length > 0
            ? {
                attachments: finalAttachments.map((a) => ({
                  filename: a.filename,
                  content: a.buffer,
                  contentType: a.contentType
                }))
              }
            : {})
        });
        if (!firstId && info?.messageId) firstId = info.messageId;
        sent.push(recipient);
      } catch (err) {
        failed.push({
          email: recipient,
          message: err?.message || 'Error enviando al destinatario.'
        });
      }
    }

    if (sent.length === 0) {
      return {
        ok: false,
        status: 502,
        errorCode: 'SMTP_ERROR',
        errorMessage: failed[0]?.message || 'No se pudo autenticar o enviar por el servidor SMTP.'
      };
    }

    return {
      ok: true,
      status: 200,
      data: { id: firstId, provider: 'smtp', from: fromAddress, to: sent[0], sent, failed }
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      errorCode: 'SMTP_ERROR',
      errorMessage: err?.message || 'No se pudo conectar al servidor SMTP.'
    };
  } finally {
    if (transporter && typeof transporter.close === 'function') {
      try { transporter.close(); } catch {}
    }
  }
}

const JEFATURA_NOMINA_EMAILS = {
  victor: 'victorroman@romanydelgado.com',
  luis: 'luisdelgado@romanydelgado.com',
};

function resolveNominaConsultaRecipients(destinatario) {
  const clean = String(destinatario || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (clean.includes('victor') || clean.includes('roman')) {
    return [JEFATURA_NOMINA_EMAILS.victor];
  }
  if (clean.includes('luis') || clean.includes('delgado')) {
    return [JEFATURA_NOMINA_EMAILS.luis];
  }
  return [JEFATURA_NOMINA_EMAILS.victor, JEFATURA_NOMINA_EMAILS.luis];
}

function buildNominaConsultaServerEmail(payload, authUser) {
  const colaborador = cleanHeaderText(payload.empleadoNombre || authUser?.u || 'Colaborador', 120);
  const usuarioSesion = cleanHeaderText(authUser?.u || '', 80);
  const numeroRecibo = cleanHeaderText(payload.numeroRecibo || 'S/N', 80);
  const periodo = cleanHeaderText(payload.periodo || 'Período actual', 120);
  const montoVes = cleanHeaderText(payload.montoVes || '', 50);
  const montoUsd = cleanHeaderText(payload.montoUsd || '', 50);
  const referencia = cleanHeaderText(payload.referenciaPago || '', 60);
  const motivo = cleanHeaderText(payload.motivo || 'Consulta de Nómina', 140);
  const diasReportados = cleanHeaderText(payload.diasReportados || '', 240);
  const detalle = String(payload.detalle || '').trim().slice(0, 2500);

  const recipients = resolveNominaConsultaRecipients(payload.destinatario);
  const subject = cleanHeaderText(
    `[Consulta Nómina] ${colaborador} • ${numeroRecibo} • ${motivo}`,
    200
  );

  const montoDisplay = [montoVes ? `Bs. ${montoVes}` : '', montoUsd ? `Ref. $ ${montoUsd}` : '']
    .filter(Boolean)
    .join(' / ');

  const text = [
    'ROMÁN & DELGADO C.A. — AVISO DE CONSULTA / DÍAS EXTRA DE NÓMINA',
    '',
    `Colaborador: ${colaborador}${usuarioSesion ? ` (@${usuarioSesion})` : ''}`,
    `Recibo: ${numeroRecibo} (${periodo})`,
    montoDisplay ? `Monto emitido: ${montoDisplay}${referencia ? ` • Ref: ${referencia}` : ''}` : '',
    `Motivo: ${motivo}`,
    diasReportados ? `Días / Fechas reportadas: ${diasReportados}` : '',
    '',
    'Detalle / Actividades reportadas:',
    detalle,
    '',
    '—',
    'Este aviso también quedó registrado en el Chat en Vivo de Jefatura dentro de KANT para responder directamente al colaborador y verificar su liquidación en la 2da quincena.'
  ]
    .filter(Boolean)
    .join('\n');

  const detailHtml = escapeEmailHtml(detalle).replace(/\n/g, '<br />');
  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 580px; margin: 0 auto; color: #111827; border: 1px solid #dbeafe; border-radius: 12px; overflow: hidden;">
      <div style="background: #172554; color: #ffffff; padding: 16px 20px;">
        <div style="font-size: 11px; letter-spacing: 0.8px; text-transform: uppercase; color: #bfdbfe;">Román &amp; Delgado C.A. • Buzón de Nómina KANT</div>
        <h2 style="margin: 6px 0 0; font-size: 16px;">${escapeEmailHtml(motivo)}</h2>
      </div>
      <div style="padding: 18px 20px; font-size: 13px; line-height: 1.55;">
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 12.5px;">
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb; background: #f8fafc; color: #475569; width: 34%;">Colaborador</td>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb; font-weight: bold;">${escapeEmailHtml(colaborador)}${usuarioSesion ? ` <span style="color: #64748b; font-weight: normal;">(@${escapeEmailHtml(usuarioSesion)})</span>` : ''}</td>
          </tr>
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb; background: #f8fafc; color: #475569;">Recibo / Período</td>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb;"><strong>${escapeEmailHtml(numeroRecibo)}</strong> • ${escapeEmailHtml(periodo)}</td>
          </tr>
          ${montoDisplay ? `
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb; background: #f8fafc; color: #475569;">Monto Emitido</td>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb;">${escapeEmailHtml(montoDisplay)}${referencia ? ` • Ref: ${escapeEmailHtml(referencia)}` : ''}</td>
          </tr>` : ''}
          ${diasReportados ? `
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb; background: #f8fafc; color: #475569;">Días Reportados</td>
            <td style="padding: 7px 10px; border: 1px solid #e5e7eb; font-weight: bold; color: #1d4ed8;">${escapeEmailHtml(diasReportados)}</td>
          </tr>` : ''}
        </table>
        <div style="padding: 12px 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #1d4ed8; border-radius: 8px; margin-bottom: 14px;">
          <div style="font-size: 11px; font-weight: bold; text-transform: uppercase; color: #475569; margin-bottom: 4px;">Detalle / Actividades Reportadas</div>
          <div style="color: #0f172a;">${detailHtml}</div>
        </div>
        <p style="margin: 0; font-size: 12px; color: #475569;">Este reporte también quedó enviado en tu <strong>Chat en Vivo de Jefatura</strong> en KANT para responderle al colaborador y verificar su cuadre en la <strong>2da quincena</strong>.</p>
      </div>
    </div>
  `.trim();

  return { recipients, subject, text, html, detalle };
}

function escapeIcsServerField(raw) {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

function normalizeServerTime(raw, fallback = '09:00') {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function buildServerAgendaIcsBuffer({ eventId, titulo, tipoLabel, fecha, horaInicio, horaFin, lugar, detailsText, recipients }) {
  const startHm = normalizeServerTime(horaInicio, '09:00');
  let endHm = normalizeServerTime(horaFin, '');
  if (!horaFin || !endHm || endHm <= startHm) {
    const [h, m] = startHm.split(':').map(Number);
    const nextH = Math.min(23, h + 1);
    endHm = nextH === h ? '23:59' : `${String(nextH).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
  }

  const ymd = String(fecha || '').replace(/[^0-9]/g, '').slice(0, 8) || '20260101';
  const dtStart = `${ymd}T${startHm.replace(':', '')}00`;
  const dtEnd = `${ymd}T${endHm.replace(':', '')}00`;
  const stampUtc = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const attendees = recipients.map((email) => `ATTENDEE;CN=${escapeIcsServerField(email)};RSVP=TRUE:mailto:${email}`);

  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//Roman y Delgado//Plataforma KANT//ES',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VTIMEZONE',
    'TZID:America/Caracas',
    'BEGIN:STANDARD',
    'DTSTART:19700101T000000',
    'TZOFFSETFROM:-0400',
    'TZOFFSETTO:-0400',
    'TZNAME:-04',
    'END:STANDARD',
    'END:VTIMEZONE',
    'BEGIN:VEVENT',
    `UID:${cleanHeaderText(eventId || String(Date.now()), 80)}@kant.romanydelgado.com`,
    `DTSTAMP:${stampUtc}`,
    `DTSTART;TZID=America/Caracas:${dtStart}`,
    `DTEND;TZID=America/Caracas:${dtEnd}`,
    `SUMMARY:${escapeIcsServerField(`[${tipoLabel}] ${titulo}`)}`,
    lugar ? `LOCATION:${escapeIcsServerField(lugar)}` : '',
    `DESCRIPTION:${escapeIcsServerField(detailsText)}`,
    'STATUS:CONFIRMED',
    ...attendees,
    'BEGIN:VALARM',
    'TRIGGER:-PT60M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsServerField(`Recordatorio KANT: ${titulo}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR'
  ].filter(Boolean);

  return Buffer.from(lines.join('\r\n'), 'utf8');
}

function buildAgendaInviteServerEmail(payload, authUser) {
  const titulo = cleanHeaderText(payload.titulo, 160);
  const fecha = cleanHeaderText(payload.fecha, 20);
  if (!titulo || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    return { errorStatus: 400, errorCode: 'INVALID_EVENT', errorMessage: 'Falta título o fecha válida del evento.' };
  }

  const parsedTo = parseRecipients(payload.recipients);
  if (!parsedTo.valid) {
    return {
      errorStatus: 400,
      errorCode: 'INVALID_EMAIL',
      errorMessage: parsedTo.invalidEmail
        ? `Correo inválido: ${parsedTo.invalidEmail}`
        : 'Indica al menos un correo destinatario válido.'
    };
  }

  const tipoLabel = cleanHeaderText(payload.tipoLabel || 'Audiencia / Actuación', 60);
  const horaInicio = normalizeServerTime(payload.horaInicio, '09:00');
  const horaFin = payload.horaFin ? normalizeServerTime(payload.horaFin, '') : '';
  const lugar = cleanHeaderText(payload.lugar || '', 180);
  const expediente = cleanHeaderText(payload.expediente || '', 160);
  const descripcion = String(payload.descripcion || '').trim().slice(0, 2000);
  const creatorName = cleanHeaderText(payload.creatorName || authUser?.u || 'Equipo KANT', 120);
  const rawGcal = String(payload.googleCalendarUrl || '').trim();
  const safeGcalUrl = rawGcal.startsWith('https://calendar.google.com/calendar/render?') ? rawGcal : '';

  const detailsText = [
    `Tipo: ${tipoLabel}`,
    expediente ? `Expediente: ${expediente}` : '',
    descripcion ? `Detalle: ${descripcion}` : '',
    `Agendado por: ${creatorName} (Plataforma KANT)`
  ]
    .filter(Boolean)
    .join('\n');

  const icsBuffer = buildServerAgendaIcsBuffer({
    eventId: payload.eventId,
    titulo,
    tipoLabel,
    fecha,
    horaInicio,
    horaFin,
    lugar,
    detailsText,
    recipients: parsedTo.recipients
  });

  const horarioDisplay = horaFin ? `${horaInicio} - ${horaFin}` : horaInicio;
  const subject = cleanHeaderText(`[Agenda KANT] ${tipoLabel}: ${titulo} (${fecha} ${horaInicio})`, 200);
  const text = [
    'ROMÁN & DELGADO C.A. — AGENDA & AUDIENCIAS KANT',
    `${tipoLabel}: ${titulo}`,
    `Fecha: ${fecha} • Hora: ${horarioDisplay} (Venezuela)`,
    lugar ? `Tribunal / Lugar: ${lugar}` : '',
    expediente ? `Expediente: ${expediente}` : '',
    descripcion ? `Notas: ${descripcion}` : '',
    `Agendado por: ${creatorName}`,
    safeGcalUrl ? `Agregar a Google Calendar: ${safeGcalUrl}` : '',
    '',
    'Adjunto encontrarás el archivo calendario (.ics) para añadirlo directo a Google Calendar o tu teléfono.'
  ]
    .filter(Boolean)
    .join('\n');

  const descHtml = escapeEmailHtml(descripcion).replace(/\n/g, '<br />');
  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #0f172a; border: 1px solid #cbd5e1; border-radius: 12px; overflow: hidden;">
      <div style="background: #0f172a; color: #ffffff; padding: 16px 20px; border-bottom: 4px solid #c59b27;">
        <div style="font-size: 11px; letter-spacing: 0.7px; text-transform: uppercase; color: #e5bf43; font-weight: bold;">Román &amp; Delgado C.A. &bull; Agenda KANT</div>
        <h2 style="margin: 6px 0 0; font-size: 17px;">${escapeEmailHtml(tipoLabel)}: ${escapeEmailHtml(titulo)}</h2>
      </div>
      <div style="padding: 18px 20px; font-size: 13px; line-height: 1.55;">
        <table style="width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 12.5px;">
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569; width: 32%;">Fecha y Hora</td>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0; font-weight: bold;">${escapeEmailHtml(fecha)} &bull; ${escapeEmailHtml(horarioDisplay)}</td>
          </tr>
          ${lugar ? `
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569;">Tribunal / Lugar</td>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0;">${escapeEmailHtml(lugar)}</td>
          </tr>` : ''}
          ${expediente ? `
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569;">Expediente</td>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0; font-weight: bold;">${escapeEmailHtml(expediente)}</td>
          </tr>` : ''}
          <tr>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0; background: #f8fafc; color: #475569;">Agendado por</td>
            <td style="padding: 7px 10px; border: 1px solid #e2e8f0;">${escapeEmailHtml(creatorName)}</td>
          </tr>
        </table>
        ${descripcion ? `
        <div style="padding: 10px 14px; background: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #1d4ed8; border-radius: 6px; margin-bottom: 14px;">
          <div style="font-size: 11px; font-weight: bold; text-transform: uppercase; color: #475569; margin-bottom: 4px;">Detalle</div>
          <div>${descHtml}</div>
        </div>` : ''}
        ${safeGcalUrl ? `
        <div style="margin: 14px 0;">
          <a href="${escapeEmailHtml(safeGcalUrl)}" style="display: inline-block; background: #1d4ed8; color: #ffffff; text-decoration: none; font-weight: bold; font-size: 12.5px; padding: 10px 16px; border-radius: 8px;">Agregar a Google Calendar</a>
        </div>` : ''}
        <p style="margin: 0; font-size: 12px; color: #64748b;">También se adjunta el archivo <strong>Agenda_KANT.ics</strong> para añadir la fecha directamente en Gmail, Google Calendar o tu dispositivo.</p>
      </div>
    </div>
  `.trim();

  return {
    recipients: parsedTo.recipients,
    subject,
    text,
    html,
    attachments: [{
      filename: 'Agenda_KANT.ics',
      contentType: 'text/calendar; charset=utf-8',
      buffer: icsBuffer
    }]
  };
}

async function deliverStructuredResponse({ recipients, subject, text, html, attachments = [], env, fetchImpl, createTransportImpl }) {
  const result = await deliverTransactionalEmail({
    recipients,
    subject,
    text,
    html,
    attachments,
    env,
    fetchImpl,
    createTransportImpl
  });

  if (!result.ok) {
    return {
      status: result.status,
      body: {
        data: null,
        error: {
          code: result.errorCode,
          message: result.errorMessage
        }
      }
    };
  }

  return {
    status: 200,
    body: {
      data: result.data,
      error: null
    }
  };
}

/**
 * Envía un correo transaccional o circular oficial (1 o múltiples destinatarios,
 * con PDF adjunto opcional) usando Resend API o SMTP directo (PrivateEmail / Google Workspace).
 */
export async function handleSendEmailRequest({
  method,
  body,
  authHeader,
  env = process.env,
  fetchImpl = fetch,
  createTransportImpl = nodemailer.createTransport
}) {
  const m = String(method || 'GET').toUpperCase();
  if (m !== 'POST') {
    return { status: 405, body: { data: null, error: { code: 'METHOD_NOT_ALLOWED', message: 'Usa POST.' } } };
  }

  const auth = verifySessionToken(authHeader, env.DATABASE_URL);
  if (!auth.valid || !auth.user) {
    return { status: 401, body: { data: null, error: { code: 'UNAUTHORIZED', message: 'Sesión no válida o expirada.' } } };
  }

  let payload = body;
  if (typeof payload === 'string') {
    try {
      payload = JSON.parse(payload || '{}');
    } catch {
      return { status: 400, body: { data: null, error: { code: 'BAD_JSON', message: 'JSON inválido.' } } };
    }
  }
  payload = payload || {};

  // Canal acotado para empleados: notificación de duda o días extra de nómina hacia los buzones oficiales de Jefatura
  if (payload.kind === 'consulta_nomina') {
    const consulta = buildNominaConsultaServerEmail(payload, auth.user);
    if (!consulta.detalle) {
      return {
        status: 400,
        body: { data: null, error: { code: 'EMPTY_BODY', message: 'Debes describir tu consulta antes de enviarla.' } }
      };
    }

    return deliverStructuredResponse({
      recipients: consulta.recipients,
      subject: consulta.subject,
      text: consulta.text,
      html: consulta.html,
      attachments: [],
      env,
      fetchImpl,
      createTransportImpl
    });
  }

  // Canal acotado para equipo autenticado: invitación .ics de evento de Agenda KANT
  if (payload.kind === 'agenda_evento_ics') {
    const invite = buildAgendaInviteServerEmail(payload, auth.user);
    if (invite.errorStatus) {
      return {
        status: invite.errorStatus,
        body: { data: null, error: { code: invite.errorCode, message: invite.errorMessage } }
      };
    }

    return deliverStructuredResponse({
      recipients: invite.recipients,
      subject: invite.subject,
      text: invite.text,
      html: invite.html,
      attachments: invite.attachments,
      env,
      fetchImpl,
      createTransportImpl
    });
  }

  const role = String(auth.user.r || '').toLowerCase();
  if (!auth.user.a && role !== 'jefatura' && role !== 'sistemas') {
    return {
      status: 403,
      body: { data: null, error: { code: 'FORBIDDEN', message: 'Solo Jefatura o Sistemas pueden enviar correos desde KANT.' } }
    };
  }

  const parsedTo = parseRecipients(payload.to);
  if (!parsedTo.valid) {
    return {
      status: 400,
      body: {
        data: null,
        error: {
          code: 'INVALID_EMAIL',
          message: parsedTo.invalidEmail
            ? `Correo electrónico inválido: ${parsedTo.invalidEmail}`
            : 'Debes indicar al menos un destinatario con correo válido.'
        }
      }
    };
  }
  const recipients = parsedTo.recipients;

  const subject = cleanHeaderText(payload.subject, 200);
  if (!subject) {
    return {
      status: 400,
      body: { data: null, error: { code: 'INVALID_SUBJECT', message: 'Falta el asunto del correo.' } }
    };
  }

  const text = String(payload.text || '').trim();
  const html = String(payload.html || '').trim() || undefined;
  if (!text && !html) {
    return {
      status: 400,
      body: { data: null, error: { code: 'EMPTY_BODY', message: 'El correo no puede estar vacío.' } }
    };
  }

  let attachments = [];
  try {
    attachments = parseAttachments(payload.attachment, payload.attachments);
  } catch (attErr) {
    return {
      status: 400,
      body: { data: null, error: { code: 'INVALID_ATTACHMENT', message: attErr.message } }
    };
  }

  const result = await deliverTransactionalEmail({
    recipients,
    subject,
    text,
    html,
    attachments,
    env,
    fetchImpl,
    createTransportImpl
  });

  if (!result.ok) {
    return {
      status: result.status,
      body: {
        data: null,
        error: {
          code: result.errorCode,
          message: result.errorMessage
        }
      }
    };
  }

  return {
    status: 200,
    body: {
      data: result.data,
      error: null
    }
  };
}
