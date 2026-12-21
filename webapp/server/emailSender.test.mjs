import test from 'node:test';
import assert from 'node:assert/strict';
import { handleSendEmailRequest } from './emailSender.mjs';
import { signSessionToken } from './neonHandler.mjs';

const TEST_ENV = {
  DATABASE_URL: 'postgres://local/test-secret',
  SMTP_USER: 'asistente@romanydelgado.com',
  SMTP_PASS: 'test-pass'
};

function makeMockTransport(sentOut) {
  return () => ({
    async sendMail(mail) {
      sentOut.push(mail);
      return { messageId: `msg-${sentOut.length}` };
    }
  });
}

test('Bloquea correos generales cuando el usuario es empleado (403 FORBIDDEN)', async () => {
  const token = signSessionToken({ username: 'mariela', role: 'empleado', isAdmin: false }, TEST_ENV.DATABASE_URL);
  const res = await handleSendEmailRequest({
    method: 'POST',
    authHeader: `Bearer ${token}`,
    body: {
      to: 'externo@ejemplo.com',
      subject: 'Prueba no autorizada',
      text: 'Texto'
    },
    env: TEST_ENV
  });

  assert.equal(res.status, 403);
  assert.equal(res.body.error.code, 'FORBIDDEN');
});

test('consulta_nomina de empleado envia solo a correos oficiales de Victor y Luis ignorando to/attachments manipulados', async () => {
  const token = signSessionToken({ username: 'mariela', role: 'empleado', isAdmin: false }, TEST_ENV.DATABASE_URL);
  const sent = [];
  const res = await handleSendEmailRequest({
    method: 'POST',
    authHeader: `Bearer ${token}`,
    body: {
      kind: 'consulta_nomina',
      destinatario: 'Jefatura',
      to: 'atacante@evil.com',
      attachments: [{ filename: 'virus.exe', contentBase64: 'AAAA' }],
      empleadoNombre: 'Mariela Isabel',
      numeroRecibo: 'RD-2026-Q112-mariela',
      periodo: 'Q1 • 2026-12-01 al 2026-12-15',
      montoVes: '37.590,22',
      montoUsd: '40.00',
      referenciaPago: '37885532',
      motivo: 'Días adicionales / extra trabajados (para 2da quincena)',
      diasReportados: 'Sábado 12/12',
      detalle: 'Asistí el sábado 12/12 a organizar expedientes <script>alert(1)</script>.'
    },
    env: TEST_ENV,
    createTransportImpl: makeMockTransport(sent)
  });

  assert.equal(res.status, 200);
  assert.equal(res.body.error, null);
  assert.equal(sent.length, 2);
  assert.deepEqual(
    sent.map((m) => m.to),
    ['victorroman@romanydelgado.com', 'luisdelgado@romanydelgado.com']
  );
  assert.equal(sent[0].attachments, undefined);
  assert.equal(sent[0].bcc, undefined);
  assert.ok(sent[0].html.includes('&lt;script&gt;alert(1)&lt;/script&gt;'));
  assert.ok(sent[0].html.includes('(@mariela)'));
});

test('consulta_nomina dirigida a Victor Roman solo envia a victorroman@romanydelgado.com', async () => {
  const token = signSessionToken({ username: 'hector', role: 'empleado', isAdmin: false }, TEST_ENV.DATABASE_URL);
  const sent = [];
  const res = await handleSendEmailRequest({
    method: 'POST',
    authHeader: `Bearer ${token}`,
    body: {
      kind: 'consulta_nomina',
      destinatario: 'Victor Roman',
      empleadoNombre: 'Héctor Ramos',
      numeroRecibo: 'RD-2026-Q112-hector',
      detalle: 'Consulta sobre día extra en tribunal.'
    },
    env: TEST_ENV,
    createTransportImpl: makeMockTransport(sent)
  });

  assert.equal(res.status, 200);
  assert.deepEqual(sent.map((m) => m.to), ['victorroman@romanydelgado.com']);
});

test('agenda_evento_ics envia invitacion .ics generada en servidor e ignora adjuntos/URLs arbitrarios', async () => {
  const token = signSessionToken({ username: 'mariela', role: 'empleado', isAdmin: false }, TEST_ENV.DATABASE_URL);
  const sent = [];
  const res = await handleSendEmailRequest({
    method: 'POST',
    authHeader: `Bearer ${token}`,
    body: {
      kind: 'agenda_evento_ics',
      eventId: 'ev_123',
      titulo: 'Audiencia Preliminar',
      tipoLabel: 'Audiencia',
      fecha: '2026-12-23',
      horaInicio: '09:30',
      lugar: 'Tribunal Segundo',
      expediente: 'RD-2026-001',
      creatorName: 'Mariela',
      googleCalendarUrl: 'https://evil.example/phish',
      attachment: { filename: 'malicious.exe', contentBase64: 'AAAA' },
      recipients: ['victorroman@romanydelgado.com', 'lcastillog711@gmail.com']
    },
    env: TEST_ENV,
    createTransportImpl: makeMockTransport(sent)
  });

  assert.equal(res.status, 200);
  assert.equal(sent.length, 2);
  assert.equal(sent[0].attachments.length, 1);
  assert.equal(sent[0].attachments[0].filename, 'Agenda_KANT.ics');
  assert.equal(sent[0].attachments[0].contentType, 'text/calendar; charset=utf-8');
  const icsStr = sent[0].attachments[0].content.toString('utf8');
  assert.ok(icsStr.includes('BEGIN:VCALENDAR'));
  assert.ok(icsStr.includes('DTSTART;TZID=America/Caracas:20261223T093000'));
  assert.ok(!sent[0].html.includes('evil.example'));
});
