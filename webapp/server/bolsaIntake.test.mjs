import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import {
  handleBolsaPostulacionRequest,
  parseBolsaHttpRequestBody,
  parseBolsaRawBody
} from './bolsaIntake.mjs';

function makeMockTransport(sentOut) {
  return () => ({
    async sendMail(mail) {
      sentOut.push(mail);
      return { messageId: 'mock-msg-id' };
    }
  });
}

function makeMockDb(capturedQueries, insertedId = 99, dupRows = []) {
  return async (fn) => {
    const sql = {
      async query(text, params = []) {
        capturedQueries.push({ text, params });
        if (text.includes('SELECT id, cv_url FROM public.candidatos_bolsa')) {
          return dupRows;
        }
        if (text.includes('INSERT INTO public.candidatos_bolsa')) {
          return [{ id: insertedId }];
        }
        return [];
      }
    };
    return await fn(sql);
  };
}

const TEST_ENV = {
  DATABASE_URL: 'postgres://local/test',
  SMTP_USER: 'asistente@romanydelgado.com',
  SMTP_PASS: 'test-pass'
};

test('OPTIONS permite CORS para romanydelgado.com', async () => {
  const res = await handleBolsaPostulacionRequest({
    method: 'OPTIONS',
    origin: 'https://romanydelgado.com'
  });
  assert.equal(res.status, 204);
  assert.equal(res.corsOrigin, 'https://romanydelgado.com');
  assert.equal(res.body, null);
});

test('Parsea multipart/form-data de WordPress (#rd-fast-career-form) e inserta en BD + envia correo', async () => {
  const fd = new FormData();
  fd.append('action', 'rd_enviar_cv');
  fd.append('rd_hp_check', '');
  fd.append('nombre', 'Carlos Martinez');
  fd.append('email', 'carlos@ejemplo.com');
  fd.append('telefono', '+58 412 1234567');
  fd.append('cargo', 'Abogado Penalista');
  fd.append('cv_file', new Blob(['%PDF-1.4 dummy'], { type: 'application/pdf' }), 'CV Carlos.pdf');

  const reqObj = new Request('https://kant.romanydelgado.com/api/bolsa-postulacion', {
    method: 'POST',
    body: fd
  });
  const rawBuf = Buffer.from(await reqObj.arrayBuffer());
  const parsedBody = await parseBolsaRawBody({
    contentType: reqObj.headers.get('content-type'),
    rawBuffer: rawBuf
  });

  const queries = [];
  const sentEmails = [];
  const res = await handleBolsaPostulacionRequest({
    method: 'POST',
    body: parsedBody,
    origin: 'https://romanydelgado.com',
    env: TEST_ENV,
    runDbImpl: makeMockDb(queries, 15),
    createTransportImpl: makeMockTransport(sentEmails)
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.id, 15);
  assert.equal(res.body.data.emailSent, true);
  assert.match(res.body.data.cvUrl, /^\/api\/file\?bucket=cvs&path=/);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].to, 'carlos@ejemplo.com');
  assert.equal(sentEmails[0].bcc, 'asistente@romanydelgado.com');

  const insertFile = queries.find((q) => q.text.includes('INSERT INTO public.archivos_storage'));
  const insertCand = queries.find((q) => q.text.includes('INSERT INTO public.candidatos_bolsa'));
  assert.ok(insertFile, 'Debe guardar el CV en archivos_storage');
  assert.ok(insertCand, 'Debe insertar al candidato en candidatos_bolsa');
  assert.equal(insertCand.params[0], 'Carlos Martinez');
  assert.equal(insertCand.params[1], 'carlos@ejemplo.com');
  assert.equal(insertCand.params[3], 'Abogado Penalista');
});

test('Ignora silenciosamente bots detectados por honeypot rd_hp_check de WordPress', async () => {
  const queries = [];
  const res = await handleBolsaPostulacionRequest({
    method: 'POST',
    body: {
      nombre: 'Bot Spam',
      email: 'bot@spam.com',
      rd_hp_check: 'http://spam.example'
    },
    origin: 'https://romanydelgado.com',
    env: TEST_ENV,
    runDbImpl: makeMockDb(queries)
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.ignored, true);
  assert.equal(queries.length, 0);
});

test('Payload tipo webhook { record } SI inserta en Neon si no trae alreadyInserted', async () => {
  const queries = [];
  const sentEmails = [];
  const res = await handleBolsaPostulacionRequest({
    method: 'POST',
    body: {
      record: {
        nombre: 'Ana Perez',
        email: 'ana@ejemplo.com',
        telefono: '04141112233',
        cargo: 'Pasante Juridico',
        cv_url: 'https://romanydelgado.com/wp-content/uploads/2026/12/cv.pdf'
      }
    },
    origin: 'https://romanydelgado.com',
    env: TEST_ENV,
    runDbImpl: makeMockDb(queries, 42),
    createTransportImpl: makeMockTransport(sentEmails)
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.id, 42);
  const insertCand = queries.find((q) => q.text.includes('INSERT INTO public.candidatos_bolsa'));
  assert.ok(insertCand, 'Debe insertar en candidatos_bolsa aunque venga envuelto en { record }');
  assert.equal(insertCand.params[4], 'https://romanydelgado.com/wp-content/uploads/2026/12/cv.pdf');
});

test('skipEmail=true guarda postulacion con cv_url de WordPress sin duplicar correo', async () => {
  const queries = [];
  const sentEmails = [];
  const res = await handleBolsaPostulacionRequest({
    method: 'POST',
    body: {
      nombre: 'Luis Gomez',
      email: 'luis@ejemplo.com',
      telefono: '04241112233',
      cargo: 'Asistente Legal / Paralegal',
      cv_url: 'https://romanydelgado.com/wp-content/uploads/2026/12/luis.pdf',
      skipEmail: true
    },
    origin: 'https://romanydelgado.com',
    env: TEST_ENV,
    runDbImpl: makeMockDb(queries, 77),
    createTransportImpl: makeMockTransport(sentEmails)
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.success, true);
  assert.equal(res.body.data.skippedEmail, true);
  assert.equal(res.body.data.emailSent, false);
  assert.equal(sentEmails.length, 0);
});

test('Error de validacion devuelve formato compatible con WordPress (success:false y data.message)', async () => {
  const res = await handleBolsaPostulacionRequest({
    method: 'POST',
    body: { nombre: 'Oscar', email: 'correo-invalido' },
    origin: 'https://romanydelgado.com',
    env: TEST_ENV
  });

  assert.equal(res.status, 400);
  assert.equal(res.body.success, false);
  assert.equal(res.body.data.message, 'Indica un correo electrónico válido.');
  assert.equal(res.body.error.code, 'INVALID_EMAIL');
});

test('parseBolsaHttpRequestBody lee streams JSON crudos cuando bodyParser esta desactivado', async () => {
  const stream = Readable.from([Buffer.from('{"nombre":"Elena","email":"elena@test.com"}')]);
  stream.headers = { 'content-type': 'application/json' };
  const parsed = await parseBolsaHttpRequestBody(stream);
  assert.equal(parsed, '{"nombre":"Elena","email":"elena@test.com"}');
});
