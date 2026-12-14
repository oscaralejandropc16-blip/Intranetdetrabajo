import { deliverTransactionalEmail, escapeEmailHtml } from './emailSender.mjs';
import { runWithConnection } from './neonHandler.mjs';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_CV_BYTES = Math.floor(4.5 * 1024 * 1024);
const MAX_RAW_BODY_BYTES = 8 * 1024 * 1024;

function errorResult(status, corsOrigin, code, message) {
  return {
    status,
    corsOrigin,
    body: {
      success: false,
      data: { message },
      error: { code, message }
    }
  };
}

function cleanField(val, maxLen = 180) {
  return String(val || '')
    .replace(/[\r\n]+/g, ' ')
    .trim()
    .slice(0, maxLen);
}

function sanitizePathSegment(raw) {
  return String(raw || 'cv')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80) || 'cv';
}

export function resolveCorsOrigin(origin) {
  const o = String(origin || '').trim();
  if (!o) return 'https://kant.romanydelgado.com';
  if (
    /^https?:\/\/([a-z0-9-]+\.)?romanydelgado\.com$/i.test(o) ||
    /^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i.test(o)
  ) {
    return o;
  }
  return 'https://kant.romanydelgado.com';
}

export function buildBolsaAckEmail({ nombre, cargo, telefono }) {
  const safeName = cleanField(nombre, 140) || 'Postulante';
  const safeCargo = cleanField(cargo, 120) || 'Talento General';
  const safePhone = cleanField(telefono, 50);

  const subject = `Confirmación de Postulación Recibida — ${safeCargo} • Román & Delgado C.A.`;

  const text = [
    'ROMÁN & DELGADO C.A. — ASESORES JURÍDICOS',
    'Confirmación Oficial de Recepción de Currículum Vitae',
    '',
    `Estimado(a) ${safeName}:`,
    '',
    `Le confirmamos que hemos recibido satisfactoriamente su postulación y currículum vitae para el área de ${safeCargo} en Román & Delgado C.A.`,
    '',
    'Nuestro equipo de Talento Humano y Jefatura procederá a revisar detalladamente sus credenciales y experiencia profesional. En caso de que su perfil avance a la etapa de entrevistas o evaluación, nos pondremos en contacto con usted oportunamente por esta vía electrónica' +
      (safePhone ? ` o al número telefónico registrado (${safePhone}).` : '.'),
    '',
    'Agradecemos sinceramente su interés en formar parte de nuestra firma.',
    '',
    'Atentamente,',
    'Talento Humano y Jefatura — Román & Delgado C.A.'
  ].join('\n');

  const html = `
    <div style="font-family: Arial, Helvetica, sans-serif; max-width: 600px; margin: 0 auto; color: #111827; border: 1px solid #d1d5db; border-radius: 12px; overflow: hidden; background: #ffffff;">
      <div style="background: #172554; color: #ffffff; padding: 20px 24px; border-bottom: 3px solid #1d4ed8;">
        <div style="font-size: 11px; letter-spacing: 1.2px; text-transform: uppercase; color: #bfdbfe; font-weight: bold;">
          Román &amp; Delgado C.A. • Bolsa de Empleo
        </div>
        <h2 style="margin: 6px 0 0; font-size: 17px; line-height: 1.35; color: #ffffff;">
          Postulación Recibida Exitosamente
        </h2>
      </div>
      <div style="padding: 22px 24px; font-size: 14px; line-height: 1.6; color: #1f2937;">
        <p style="margin-top: 0;">Estimado(a) <strong>${escapeEmailHtml(safeName)}</strong>,</p>
        <p>
          Le confirmamos que hemos recibido satisfactoriamente su currículum vitae y los datos de su postulación para el área de
          <strong>${escapeEmailHtml(safeCargo)}</strong> en <strong>Román &amp; Delgado C.A.</strong>
        </p>
        <div style="background: #f8fafc; border: 1px solid #e2e8f0; border-left: 4px solid #1d4ed8; border-radius: 8px; padding: 14px 16px; margin: 16px 0; font-size: 13px;">
          <strong style="display: block; color: #0f172a; margin-bottom: 4px;">Próximos pasos de evaluación</strong>
          Nuestro equipo de Selección y Jefatura revisará detalladamente su perfil y credenciales. En caso de avanzar en el proceso,
          nos pondremos en contacto con usted oportunamente por este correo${safePhone ? ` o al número <strong>${escapeEmailHtml(safePhone)}</strong>` : ''}.
        </div>
        <p style="margin-bottom: 0; font-size: 13px; color: #475569;">
          Agradecemos su interés y tiempo al postularse con nosotros.
        </p>
        <div style="margin-top: 20px; padding-top: 14px; border-top: 1px solid #e5e7eb; font-size: 12.5px; color: #4b5563;">
          <strong style="color: #111827; display: block;">Atentamente,</strong>
          <span>Talento Humano y Jefatura — Román &amp; Delgado C.A.</span>
        </div>
      </div>
    </div>
  `.trim();

  return { subject, text, html };
}

/**
 * Parsea el cuerpo HTTP crudo soportando JSON, FormData (WordPress #rd-fast-career-form)
 * y application/x-www-form-urlencoded.
 */
export async function parseBolsaRawBody({ contentType = '', rawBuffer }) {
  const ct = String(contentType || '').toLowerCase();
  const buf = Buffer.isBuffer(rawBuffer)
    ? rawBuffer
    : Buffer.from(String(rawBuffer || ''), 'utf8');

  if (ct.includes('multipart/form-data')) {
    const formData = await new Response(buf, {
      headers: { 'content-type': String(contentType) }
    }).formData();

    const parsed = {};
    const preferredFileKeys = new Set(['cv_file', 'cvFile', 'archivo', 'cv']);
    let pickedFile = null;
    let pickedPreferred = false;

    for (const [key, value] of formData.entries()) {
      if (typeof value === 'string') {
        parsed[key] = value;
        continue;
      }
      if (value && typeof value === 'object' && typeof value.arrayBuffer === 'function' && value.size > 0) {
        const isPref = preferredFileKeys.has(key);
        if (!pickedFile || (isPref && !pickedPreferred)) {
          if (value.size > MAX_CV_BYTES) {
            const err = new Error('El archivo de CV supera el tamaño máximo permitido (4,5 MB).');
            err.status = 400;
            err.code = 'CV_TOO_LARGE';
            throw err;
          }
          const ab = await value.arrayBuffer();
          pickedFile = {
            filename: cleanField(value.name || 'CV.pdf', 140) || 'CV.pdf',
            contentType: cleanField(value.type || 'application/pdf', 90) || 'application/pdf',
            base64: Buffer.from(ab).toString('base64')
          };
          pickedPreferred = isPref;
        }
      }
    }

    if (pickedFile) {
      parsed.cvFile = pickedFile;
    }
    return parsed;
  }

  const textBody = buf.toString('utf8');
  if (ct.includes('application/x-www-form-urlencoded')) {
    return Object.fromEntries(new URLSearchParams(textBody));
  }

  return textBody;
}

/**
 * Lee y decodifica el request HTTP de Vercel/Node preservando req.body si ya fue pre-parseado.
 */
export async function parseBolsaHttpRequestBody(req, maxBytes = MAX_RAW_BODY_BYTES) {
  const contentType = req?.headers?.['content-type'] || req?.headers?.['Content-Type'] || '';
  if (req?.body !== undefined && req?.body !== null) {
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > maxBytes) {
        const err = new Error('La solicitud supera el tamaño máximo permitido.');
        err.status = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        throw err;
      }
      return await parseBolsaRawBody({ contentType, rawBuffer: req.body });
    }
    if (typeof req.body === 'object') {
      return req.body;
    }
    if (typeof req.body === 'string') {
      const strBuf = Buffer.from(req.body, 'utf8');
      if (strBuf.length > maxBytes) {
        const err = new Error('La solicitud supera el tamaño máximo permitido.');
        err.status = 413;
        err.code = 'PAYLOAD_TOO_LARGE';
        throw err;
      }
      return await parseBolsaRawBody({ contentType, rawBuffer: strBuf });
    }
  }

  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    const part = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += part.length;
    if (total > maxBytes) {
      const err = new Error('El archivo o cuerpo de la postulación supera el límite permitido en servidor (máx. 4,5 MB en envío directo).');
      err.status = 413;
      err.code = 'PAYLOAD_TOO_LARGE';
      throw err;
    }
    chunks.push(part);
  }

  const rawBuffer = Buffer.concat(chunks);
  if (!rawBuffer.length) return {};
  return await parseBolsaRawBody({ contentType, rawBuffer });
}

function resolveIncomingCvFile(src, nombre) {
  if (src?.cvFile && typeof src.cvFile === 'object' && src.cvFile.base64) {
    return src.cvFile;
  }
  const flatB64 = src?.cv_base64 || src?.cvBase64 || '';
  if (typeof flatB64 === 'string' && flatB64.trim()) {
    return {
      filename: src.cv_filename || src.cvFilename || `${nombre}_CV.pdf`,
      contentType: src.cv_content_type || src.cvContentType || 'application/pdf',
      base64: flatB64
    };
  }
  return null;
}

export async function handleBolsaPostulacionRequest({
  method,
  body,
  origin,
  env = process.env,
  fetchImpl = fetch,
  createTransportImpl,
  runDbImpl
}) {
  const corsOrigin = resolveCorsOrigin(origin);
  const m = String(method || 'GET').toUpperCase();

  if (m === 'OPTIONS') {
    return { status: 204, corsOrigin, body: null };
  }

  if (m !== 'POST') {
    return errorResult(405, corsOrigin, 'METHOD_NOT_ALLOWED', 'Usa POST.');
  }

  let raw = body;
  if (typeof raw === 'string') {
    try {
      raw = JSON.parse(raw || '{}');
    } catch {
      return errorResult(400, corsOrigin, 'BAD_JSON', 'JSON inválido.');
    }
  }
  raw = raw || {};

  // Soportar formulario directo, FormData WordPress o webhook { record: {...} }
  const src = raw.record && typeof raw.record === 'object' ? raw.record : raw;

  // Protección silenciosa anti-spam honeypot (KANT y WordPress rd_hp_check)
  if (cleanField(src._gotcha || src.website || src.rd_hp_check || '', 60)) {
    return { status: 200, corsOrigin, body: { success: true, data: { ok: true, ignored: true }, error: null } };
  }

  const nombre = cleanField(src.nombre || src.name || src.fullName || src.full_name, 140);
  const email = cleanField(src.email || src.correo, 160).toLowerCase();
  const telefono = cleanField(src.telefono || src.phone || src.whatsapp || src.celular || 'No indicado', 50) || 'No indicado';
  const cargo = cleanField(src.cargo || src.area || src.puesto || src.especialidad || 'Pasante Jurídico / General', 120) || 'Pasante Jurídico / General';
  let cvUrl = cleanField(src.cv_url || src.cvUrl || src.file_url || src.url_cv || '', 1000);
  const alreadyInserted = raw.alreadyInserted === true || raw.mode === 'notify';
  const skipEmail = raw.skipEmail === true || raw.skip_email === true || src.skipEmail === true || src.skip_email === true;

  if (!nombre || nombre.length < 2) {
    return errorResult(400, corsOrigin, 'INVALID_NAME', 'Indica tu nombre completo.');
  }

  if (!EMAIL_RE.test(email)) {
    return errorResult(400, corsOrigin, 'INVALID_EMAIL', 'Indica un correo electrónico válido.');
  }

  const dbUrl = String(env.DATABASE_URL || '').trim();
  const execDb = runDbImpl || (dbUrl ? (fn) => runWithConnection(dbUrl, fn) : null);
  if (!execDb) {
    return errorResult(500, corsOrigin, 'DB_NOT_CONFIGURED', 'Base de datos no configurada.');
  }

  let candidateId = src.id || null;
  let wasDuplicate = false;

  try {
    await execDb(async (sql) => {
      // Guardar archivo adjunto de CV en archivos_storage si viene en base64
      const cvFile = resolveIncomingCvFile(src, nombre);
      if (cvFile && typeof cvFile === 'object' && cvFile.base64) {
        const cleanB64 = String(cvFile.base64 || '')
          .replace(/^data:[^;]+;base64,/i, '')
          .replace(/\s+/g, '');
        const buffer = Buffer.from(cleanB64, 'base64');
        if (!buffer.length || buffer.length > MAX_CV_BYTES) {
          throw new Error('El archivo de CV supera el tamaño máximo permitido (4,5 MB).');
        }
        const safeName = sanitizePathSegment(cvFile.filename || `${nombre}_CV.pdf`);
        const contentType = cleanField(cvFile.contentType || 'application/pdf', 90) || 'application/pdf';
        const storagePath = `postulaciones/${Date.now()}_${sanitizePathSegment(nombre)}_${safeName}`;

        await sql.query(
          `INSERT INTO public.archivos_storage (bucket, path, content_type, size_bytes, data)
           VALUES ($1, $2, $3, $4, decode($5, 'base64'))
           ON CONFLICT (bucket, path)
           DO UPDATE SET content_type = EXCLUDED.content_type,
                         size_bytes = EXCLUDED.size_bytes,
                         data = EXCLUDED.data,
                         created_at = now()`,
          ['cvs', storagePath, contentType, buffer.length, cleanB64]
        );
        cvUrl = `/api/file?bucket=cvs&path=${encodeURIComponent(storagePath)}`;
      }

      if (!alreadyInserted) {
        const dupRows = await sql.query(
          `SELECT id, cv_url FROM public.candidatos_bolsa
           WHERE LOWER(email) = $1 AND LOWER(cargo) = $2
             AND created_at > now() - interval '15 minutes'
           LIMIT 1`,
          [email, cargo.toLowerCase()]
        );

        if (dupRows && dupRows.length > 0) {
          candidateId = dupRows[0].id;
          if (!cvUrl && dupRows[0].cv_url) {
            cvUrl = dupRows[0].cv_url;
          }
          wasDuplicate = true;
          return;
        }

        const initialNotes = skipEmail
          ? 'Recibido desde sitio web romanydelgado.com (acuse gestionado por web)'
          : 'Acuse automático pendiente de envío';

        const inserted = await sql.query(
          `INSERT INTO public.candidatos_bolsa (nombre, email, telefono, cargo, cv_url, estado, notas)
           VALUES ($1, $2, $3, $4, $5, 'nuevo', $6)
           RETURNING id`,
          [nombre, email, telefono, cargo, cvUrl || '', initialNotes]
        );
        if (inserted && inserted[0]?.id) {
          candidateId = inserted[0].id;
        }
      }
    });
  } catch (err) {
    return errorResult(
      err?.message?.includes('4,5 MB') ? 400 : 500,
      corsOrigin,
      'INTAKE_ERROR',
      err?.message || 'No se pudo registrar la postulación.'
    );
  }

  if (wasDuplicate) {
    return {
      status: 200,
      corsOrigin,
      body: {
        success: true,
        data: {
          id: candidateId,
          cvUrl,
          emailSent: false,
          duplicate: true,
          message: 'Tu postulación reciente ya fue registrada.'
        },
        error: null
      }
    };
  }

  if (skipEmail) {
    return {
      status: 200,
      corsOrigin,
      body: {
        success: true,
        data: {
          id: candidateId,
          cvUrl,
          emailSent: false,
          skippedEmail: true,
          from: 'web',
          emailError: null
        },
        error: null
      }
    };
  }

  const mailContent = buildBolsaAckEmail({ nombre, cargo, telefono });
  const mailResult = await deliverTransactionalEmail({
    recipients: [email],
    subject: mailContent.subject,
    text: mailContent.text,
    html: mailContent.html,
    env,
    fetchImpl,
    ...(createTransportImpl ? { createTransportImpl } : {})
  });

  if (mailResult.ok && candidateId) {
    try {
      await execDb(async (sql) => {
        await sql.query(
          `UPDATE public.candidatos_bolsa
           SET notas = CASE
             WHEN notas IS NULL OR notas = '' OR notas = 'Acuse automático pendiente de envío'
               THEN 'Acuse de recibo formal enviado automáticamente desde asistente@romanydelgado.com'
             ELSE notas
           END
           WHERE id = $1`,
          [candidateId]
        );
      });
    } catch {}
  }

  return {
    status: 200,
    corsOrigin,
    body: {
      success: true,
      data: {
        id: candidateId,
        cvUrl,
        emailSent: Boolean(mailResult.ok),
        from: mailResult.data?.from || 'asistente@romanydelgado.com',
        emailError: mailResult.ok ? null : mailResult.errorMessage || null
      },
      error: null
    }
  };
}
