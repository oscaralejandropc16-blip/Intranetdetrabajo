import { getTipoEventoMeta, type EventoAgenda } from '../types/agenda';

function normalizeTimeHHmm(raw?: string, fallback = '09:00'): string {
  const m = String(raw || '').trim().match(/^(\d{1,2}):(\d{2})$/);
  if (!m) return fallback;
  const hh = Math.min(23, Math.max(0, Number(m[1])));
  const mm = Math.min(59, Math.max(0, Number(m[2])));
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

export function computeEndTimeHHmm(horaInicio?: string, horaFin?: string): string {
  const start = normalizeTimeHHmm(horaInicio, '09:00');
  if (horaFin && horaFin.trim()) {
    const explicit = normalizeTimeHHmm(horaFin, '');
    if (explicit && explicit > start) return explicit;
  }
  const [hh, mm] = start.split(':').map(Number);
  const nextHh = Math.min(23, hh + 1);
  if (nextHh === hh) return '23:59';
  return `${String(nextHh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}

function toCompactCalendarStamp(fechaYmd: string, timeHHmm: string): string {
  const ymd = String(fechaYmd || '').replace(/[^0-9]/g, '').slice(0, 8) || '20260101';
  const hm = normalizeTimeHHmm(timeHHmm, '09:00').replace(':', '');
  return `${ymd}T${hm}00`;
}

function buildEventDetailsText(evento: Pick<EventoAgenda, 'tipo' | 'expedienteRelacionado' | 'descripcion' | 'createdBy'>): string {
  const meta = getTipoEventoMeta(evento.tipo);
  return [
    `Tipo: ${meta.label}`,
    evento.expedienteRelacionado ? `Expediente: ${evento.expedienteRelacionado}` : '',
    evento.descripcion ? `Detalle: ${evento.descripcion}` : '',
    evento.createdBy ? `Agendado por: ${evento.createdBy} (Plataforma KANT)` : '',
  ]
    .filter(Boolean)
    .join('\n');
}

export function buildGoogleCalendarTemplateUrl(
  evento: Pick<
    EventoAgenda,
    'titulo' | 'tipo' | 'fecha' | 'horaInicio' | 'horaFin' | 'lugar' | 'expedienteRelacionado' | 'descripcion' | 'createdBy' | 'destinatariosEmails'
  >
): string {
  const start = normalizeTimeHHmm(evento.horaInicio, '09:00');
  const end = computeEndTimeHHmm(start, evento.horaFin);
  const dates = `${toCompactCalendarStamp(evento.fecha, start)}/${toCompactCalendarStamp(evento.fecha, end)}`;
  const meta = getTipoEventoMeta(evento.tipo);

  const params = new URLSearchParams({
    action: 'TEMPLATE',
    text: `[${meta.shortLabel}] ${evento.titulo || 'Actuación Jurídica'}`,
    dates,
    ctz: 'America/Caracas',
    details: buildEventDetailsText(evento),
  });

  if (evento.lugar?.trim()) {
    params.set('location', evento.lugar.trim());
  }

  const emails = (evento.destinatariosEmails || [])
    .map(e => String(e || '').trim())
    .filter(Boolean)
    .slice(0, 20);
  if (emails.length > 0) {
    params.set('add', emails.join(','));
  }

  return `https://calendar.google.com/calendar/render?${params.toString()}`;
}

function escapeIcsText(raw?: string): string {
  return String(raw || '')
    .replace(/\\/g, '\\\\')
    .replace(/\r?\n/g, '\\n')
    .replace(/,/g, '\\,')
    .replace(/;/g, '\\;');
}

export function buildEventoIcsContent(evento: EventoAgenda): string {
  const start = normalizeTimeHHmm(evento.horaInicio, '09:00');
  const end = computeEndTimeHHmm(start, evento.horaFin);
  const dtStart = toCompactCalendarStamp(evento.fecha, start);
  const dtEnd = toCompactCalendarStamp(evento.fecha, end);
  const stampUtc = new Date().toISOString().replace(/[-:]/g, '').split('.')[0] + 'Z';
  const meta = getTipoEventoMeta(evento.tipo);
  const uid = `${evento.id || Date.now()}@kant.romanydelgado.com`;

  const attendeeLines = (evento.destinatariosEmails || [])
    .map(e => String(e || '').trim())
    .filter(e => /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(e))
    .slice(0, 35)
    .map(email => `ATTENDEE;CN=${escapeIcsText(email)};RSVP=TRUE:mailto:${email}`);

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
    `UID:${uid}`,
    `DTSTAMP:${stampUtc}`,
    `DTSTART;TZID=America/Caracas:${dtStart}`,
    `DTEND;TZID=America/Caracas:${dtEnd}`,
    `SUMMARY:${escapeIcsText(`[${meta.shortLabel}] ${evento.titulo}`)}`,
    evento.lugar?.trim() ? `LOCATION:${escapeIcsText(evento.lugar.trim())}` : '',
    `DESCRIPTION:${escapeIcsText(buildEventDetailsText(evento))}`,
    'STATUS:CONFIRMED',
    ...attendeeLines,
    'BEGIN:VALARM',
    'TRIGGER:-PT60M',
    'ACTION:DISPLAY',
    `DESCRIPTION:${escapeIcsText(`Recordatorio KANT: ${evento.titulo}`)}`,
    'END:VALARM',
    'END:VEVENT',
    'END:VCALENDAR',
  ].filter(Boolean);

  return lines.join('\r\n');
}

export function encodeIcsToBase64(icsContent: string): string {
  const bytes = new TextEncoder().encode(icsContent);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) {
    bin += String.fromCharCode(bytes[i]);
  }
  return btoa(bin);
}

export function downloadEventoIcsFile(evento: EventoAgenda): void {
  const content = buildEventoIcsContent(evento);
  const blob = new Blob([content], { type: 'text/calendar;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const slug = (evento.titulo || 'evento').replace(/[^a-zA-Z0-9]/g, '_').slice(0, 40);
  const a = document.createElement('a');
  a.href = url;
  a.download = `KANT_${evento.fecha || 'Agenda'}_${slug}.ics`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
