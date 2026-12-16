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

function extractBareEmail(raw) {
  const str = String(raw || '').trim();
  const angleMatch = str.match(/<([^<>]+)>/);
  const candidate = (angleMatch ? angleMatch[1] : str).trim().toLowerCase();
  return EMAIL_RE.test(candidate) ? candidate : '';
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
  const disableBcc = String(env.DISABLE_EMAIL_BCC || '').toLowerCase() === 'true';
  const copyAddress = disableBcc
    ? ''
    : (extractBareEmail(env.EMAIL_BCC_COPY) || extractBareEmail(smtpUser) || extractBareEmail(fromAddress));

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
        const includeBcc = Boolean(copyAddress && recipient.toLowerCase() !== copyAddress);
        const resendBody = {
          from: fromAddress,
          to: [recipient],
          ...(includeBcc ? { bcc: [copyAddress] } : {}),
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
        const includeBcc = Boolean(copyAddress && recipient.toLowerCase() !== copyAddress);
        const info = await transporter.sendMail({
          from: fromAddress,
          to: recipient,
          ...(includeBcc ? { bcc: copyAddress } : {}),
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

  const role = String(auth.user.r || '').toLowerCase();
  if (!auth.user.a && role !== 'jefatura' && role !== 'sistemas') {
    return {
      status: 403,
      body: { data: null, error: { code: 'FORBIDDEN', message: 'Solo Jefatura o Sistemas pueden enviar correos desde KANT.' } }
    };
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
