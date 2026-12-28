import { supabase, executeCustomDbAction, executeDbBatch, getAuthHeaders, bumpTableVersion, type DbBatchSubQuery } from './supabase';
import { prepareFileForUpload } from './fileUploadUtils';
import { type ReciboNomina, type PlantillaEmpleadoNomina, EMPLEADOS_NOMINA_DEFAULT, isPagoEspecialRecibo, getReciboNominaTitulo, getReciboPeriodoTexto, reconcileDocumentoPersonalTipo } from '../types/nomina';
import type { ReciboCliente, RequisicionPago } from '../types/recibos';
import type { ClienteFijo } from '../types/clientesFijos';
import { computeNextCorrelativoConstancia, normalizeConstanciaTextData, type ConstanciaLaboral } from '../types/constancias';
import { sortEventosAgendaAsc, type EventoAgenda } from '../types/agenda';
import { formatCedulaRifStandard } from './cedulaRif';
import {
  areTribunalesEquivalentOrCompatible,
  autoConsolidateExactDuplicates,
  dedupeActuacionesList,
  isAutoInternalExpNumber,
  isGenericPartes,
  isGenericTribunal,
  mergeExpedientesGroup,
  normalizeExpKey,
} from './expedientesDedupe';

export interface UserSession {
  token: string;
  user_email: string;
  user_display_name: string;
  user_nicename: string;
  is_admin: boolean;
}

// Caché en memoria con TTL corto y dedupe de peticiones en vuelo para minimizar egress
const memCache = new Map<string, { ts: number; data: any }>();
const inFlightRequests = new Map<string, Promise<any>>();

function getCachedValue<T>(key: string, ttlMs: number): T | null {
  const entry = memCache.get(key);
  if (entry && Date.now() - entry.ts < ttlMs) {
    return entry.data as T;
  }
  return null;
}

function setCachedValue<T>(key: string, data: T): T {
  memCache.set(key, { ts: Date.now(), data });
  return data;
}

function invalidateMemCache(prefix: string) {
  for (const k of Array.from(memCache.keys())) {
    if (k.startsWith(prefix)) memCache.delete(k);
  }
}

async function runDeduplicated<T>(key: string, loader: () => Promise<T>): Promise<T> {
  const existing = inFlightRequests.get(key);
  if (existing) return existing as Promise<T>;
  const promise = loader().finally(() => {
    inFlightRequests.delete(key);
  });
  inFlightRequests.set(key, promise);
  return promise;
}

/**
 * Sube cualquier data URL (base64) a /api/file (archivos_storage) para evitar guardar binarios pesados en tablas JSON.
 */
async function offloadBase64DataUrl(bucket: string, dataUrl?: string, namePrefix = 'comp'): Promise<string> {
  if (!dataUrl || !dataUrl.startsWith('data:')) return '';
  try {
    const mimeMatch = dataUrl.match(/^data:([^;]+);base64,/);
    const contentType = mimeMatch?.[1] || 'image/jpeg';
    const ext = contentType.includes('png') ? 'png' : contentType.includes('pdf') ? 'pdf' : 'jpg';
    const safePrefix = namePrefix.replace(/[^a-zA-Z0-9_-]/g, '_') || 'comp';
    const path = `migrated/${safePrefix}_${Date.now()}.${ext}`;
    const res = await fetch('/api/file', {
      method: 'POST',
      headers: getAuthHeaders(true),
      body: JSON.stringify({ action: 'upload', bucket, path, contentType, base64: dataUrl })
    });
    if (res.ok) {
      return `/api/file?bucket=${encodeURIComponent(bucket)}&path=${encodeURIComponent(path)}`;
    }
  } catch (e) {
    console.warn('No se pudo externalizar comprobante a /api/file:', e);
  }
  return '';
}

// Helper para detectar si es el superadministrador de Sistemas TI (Óscar)
export const checkIsSistemas = (nameOrEmail?: string | null): boolean => {
  if (!nameOrEmail) return false;
  const lower = nameOrEmail.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
  const sistemasList = ['oscarpc', 'oscar', 'oscarpc20', 'sistemas'];
  return sistemasList.some(s => lower === s || lower.startsWith(s) || lower.includes(s));
};

// Normalizador universal de nombres para comparar sin importar acentos, tildes ni mayúsculas
export function normalizeName(str?: string | null): string {
  if (!str) return '';
  return str
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

// Helper para detectar específicamente el usuario autorizado de Héctor Ramos
export const checkIsHectorUser = (nameOrEmail?: string | null): boolean => {
  if (!nameOrEmail) return false;
  const lower = normalizeName(nameOrEmail);
  return (
    lower === 'hector' ||
    lower.startsWith('hector ') ||
    lower.includes('hectorbann') ||
    lower.includes('hector@')
  );
};

// Helper para detectar si es administrador / directivo o superadministrador
export const checkIsJefatura = (nameOrEmail?: string | null, flag?: boolean): boolean => {
  if (!nameOrEmail && flag === true) return true;
  if (!nameOrEmail) return false;
  const lower = normalizeName(nameOrEmail);

  // Empleados que JAMÁS deben ser jefatura / admin
  const employees = ['carmen', 'carmen luisa', 'abgcarmendelgado', 'mariela', 'mariela isabel', 'hector', 'david', 'davidmoya', 'doris', 'dorisrangel', 'castillo', 'castillo l', 'luis castillo', 'luis alejandro castillo', 'lcastillog711'];
  if (employees.some(e => lower === e || lower.startsWith(e) || lower.includes(e))) {
    return false;
  }

  // Óscar / Sistemas TI es Superadministrador y Creador del sistema KANT
  if (checkIsSistemas(lower)) {
    return true;
  }

  if (flag === true) return true;

  // Jefatura confirmada
  const bosses = [
    'victor', 'victor roman', 'victorroman',
    'luis', 'luis delgado', 'luisdelgado',
    'admin', 'jefatura', 'romanydelgado', 'romanydelgado@gmail.com', 'info@romanydelgado.com'
  ];
  return bosses.some(b => lower === b || lower === `${b}@romanydelgado.com` || lower.startsWith(b));
};

export const KNOWN_USERS_DIR: Record<string, { email: string; displayName: string; role: 'jefatura' | 'empleado'; department?: 'Legal' | 'Marketing' | 'Contabilidad' | 'Servicios Generales' | 'Sistemas' | 'Administración' }> = {
  'luis': {
    email: 'luisdelgado@romanydelgado.com',
    displayName: 'Luis Delgado',
    role: 'jefatura',
    department: 'Administración'
  },
  'luis delgado': {
    email: 'luisdelgado@romanydelgado.com',
    displayName: 'Luis Delgado',
    role: 'jefatura',
    department: 'Administración'
  },
  'luisdelgado@romanydelgado.com': {
    email: 'luisdelgado@romanydelgado.com',
    displayName: 'Luis Delgado',
    role: 'jefatura',
    department: 'Administración'
  },
  'info@romanydelgado.com': {
    email: 'info@romanydelgado.com',
    displayName: 'Luis Delgado',
    role: 'jefatura',
    department: 'Administración'
  },
  'victor': {
    email: 'victorroman@romanydelgado.com',
    displayName: 'Victor Román',
    role: 'jefatura',
    department: 'Administración'
  },
  'victor roman': {
    email: 'victorroman@romanydelgado.com',
    displayName: 'Victor Román',
    role: 'jefatura',
    department: 'Administración'
  },
  'victorroman@romanydelgado.com': {
    email: 'victorroman@romanydelgado.com',
    displayName: 'Victor Román',
    role: 'jefatura',
    department: 'Administración'
  },
  'victor@romanydelgado.com': {
    email: 'victorroman@romanydelgado.com',
    displayName: 'Victor Román',
    role: 'jefatura',
    department: 'Administración'
  },
  'carmen': {
    email: 'abgcarmendelgado.990@gmail.com',
    displayName: 'Carmen Luisa',
    role: 'empleado',
    department: 'Legal'
  },
  'carmen luisa': {
    email: 'abgcarmendelgado.990@gmail.com',
    displayName: 'Carmen Luisa',
    role: 'empleado',
    department: 'Legal'
  },
  'abgcarmendelgado.990@gmail.com': {
    email: 'abgcarmendelgado.990@gmail.com',
    displayName: 'Carmen Luisa',
    role: 'empleado',
    department: 'Legal'
  },
  'carmen@romanydelgado.com': {
    email: 'abgcarmendelgado.990@gmail.com',
    displayName: 'Carmen Luisa',
    role: 'empleado',
    department: 'Legal'
  },
  'mariela': {
    email: 'marielaisabel2030@gmail.com',
    displayName: 'Mariela Isabel Cordero Zapata',
    role: 'empleado',
    department: 'Legal'
  },
  'mariela isabel': {
    email: 'marielaisabel2030@gmail.com',
    displayName: 'Mariela Isabel Cordero Zapata',
    role: 'empleado',
    department: 'Legal'
  },
  'mariela isabel cordero zapata': {
    email: 'marielaisabel2030@gmail.com',
    displayName: 'Mariela Isabel Cordero Zapata',
    role: 'empleado',
    department: 'Legal'
  },
  'marielaisabel2030@gmail.com': {
    email: 'marielaisabel2030@gmail.com',
    displayName: 'Mariela Isabel Cordero Zapata',
    role: 'empleado',
    department: 'Legal'
  },
  'mariela@romanydelgado.com': {
    email: 'marielaisabel2030@gmail.com',
    displayName: 'Mariela Isabel Cordero Zapata',
    role: 'empleado',
    department: 'Legal'
  },
  'hector': {
    email: 'hectorbann@gmail.com',
    displayName: 'Héctor Ramos',
    role: 'empleado',
    department: 'Legal'
  },
  'hectorbann@gmail.com': {
    email: 'hectorbann@gmail.com',
    displayName: 'Héctor Ramos',
    role: 'empleado',
    department: 'Legal'
  },
  'hector@romanydelgado.com': {
    email: 'hectorbann@gmail.com',
    displayName: 'Héctor Ramos',
    role: 'empleado',
    department: 'Legal'
  },
  'oscarpc20': {
    email: 'oscarpc20@romanydelgado.com',
    displayName: 'Óscar (Sistemas TI)',
    role: 'jefatura',
    department: 'Sistemas'
  },
  'oscar': {
    email: 'oscarpc20@romanydelgado.com',
    displayName: 'Óscar (Sistemas TI)',
    role: 'jefatura',
    department: 'Sistemas'
  },
  'oscarpc': {
    email: 'oscaralejandropc16@gmail.com',
    displayName: 'Óscar (Sistemas TI)',
    role: 'jefatura',
    department: 'Sistemas'
  },
  'oscaralejandropc16@gmail.com': {
    email: 'oscaralejandropc16@gmail.com',
    displayName: 'Óscar (Sistemas TI)',
    role: 'jefatura',
    department: 'Sistemas'
  },
  'oscarpc@romanydelgado.com': {
    email: 'oscaralejandropc16@gmail.com',
    displayName: 'Óscar (Sistemas TI)',
    role: 'jefatura',
    department: 'Sistemas'
  },
  'oscarpc20@romanydelgado.com': {
    email: 'oscaralejandropc16@gmail.com',
    displayName: 'Óscar (Sistemas TI)',
    role: 'jefatura',
    department: 'Sistemas'
  },
  'david': {
    email: 'davidmoya@romanydelgado.com',
    displayName: 'Anthony David Moya',
    role: 'empleado',
    department: 'Marketing'
  },
  'davidmoya': {
    email: 'davidmoya@romanydelgado.com',
    displayName: 'Anthony David Moya',
    role: 'empleado',
    department: 'Marketing'
  },
  'david moya': {
    email: 'davidmoya@romanydelgado.com',
    displayName: 'Anthony David Moya',
    role: 'empleado',
    department: 'Marketing'
  },
  'anthony david moya': {
    email: 'davidmoya@romanydelgado.com',
    displayName: 'Anthony David Moya',
    role: 'empleado',
    department: 'Marketing'
  },
  'davidmoya@romanydelgado.com': {
    email: 'davidmoya@romanydelgado.com',
    displayName: 'Anthony David Moya',
    role: 'empleado',
    department: 'Marketing'
  },
  'doris': {
    email: 'dorisrangel@romanydelgado.com',
    displayName: 'Doris Rangel',
    role: 'empleado',
    department: 'Servicios Generales'
  },
  'doris rangel': {
    email: 'dorisrangel@romanydelgado.com',
    displayName: 'Doris Rangel',
    role: 'empleado',
    department: 'Servicios Generales'
  },
  'dorisrangel@romanydelgado.com': {
    email: 'dorisrangel@romanydelgado.com',
    displayName: 'Doris Rangel',
    role: 'empleado',
    department: 'Servicios Generales'
  },
  'martindelgado': {
    email: 'martindelgado@romanydelgado.com',
    displayName: 'Martín Delgado',
    role: 'empleado',
    department: 'Contabilidad'
  },
  'martin delgado': {
    email: 'martindelgado@romanydelgado.com',
    displayName: 'Martín Delgado',
    role: 'empleado',
    department: 'Contabilidad'
  },
  'martin': {
    email: 'martindelgado@romanydelgado.com',
    displayName: 'Martín Delgado',
    role: 'empleado',
    department: 'Contabilidad'
  },
  'martindelgado@romanydelgado.com': {
    email: 'martindelgado@romanydelgado.com',
    displayName: 'Martín Delgado',
    role: 'empleado',
    department: 'Contabilidad'
  },
  'finanzas': {
    email: 'martindelgado@romanydelgado.com',
    displayName: 'Martín Delgado',
    role: 'empleado',
    department: 'Contabilidad'
  },
  'contabilidad@romanydelgado.com': {
    email: 'martindelgado@romanydelgado.com',
    displayName: 'Martín Delgado',
    role: 'empleado',
    department: 'Contabilidad'
  },
  'castillo': {
    email: 'lcastillog711@gmail.com',
    displayName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal'
  },
  'castillo l': {
    email: 'lcastillog711@gmail.com',
    displayName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal'
  },
  'castillo@romanydelgado.com': {
    email: 'lcastillog711@gmail.com',
    displayName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal'
  },
  'luis castillo': {
    email: 'lcastillog711@gmail.com',
    displayName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal'
  },
  'luis alejandro castillo': {
    email: 'lcastillog711@gmail.com',
    displayName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal'
  },
  'luis alejandro castillo garcia': {
    email: 'lcastillog711@gmail.com',
    displayName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal'
  },
  'lcastillog711@gmail.com': {
    email: 'lcastillog711@gmail.com',
    displayName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal'
  }
};

export function getUserDepartment(nameOrEmail?: string | null): 'Legal' | 'Marketing' | 'Contabilidad' | 'Servicios Generales' | 'Sistemas' | 'Administración' {
  if (!nameOrEmail) return 'Legal';
  const clean = nameOrEmail.toLowerCase().trim();

  // 1. Revisar directorio dinámico gestionado por Sistemas
  try {
    const cached = localStorage.getItem('rd_system_users_directory');
    if (cached) {
      const list: SystemUser[] = JSON.parse(cached);
      const match = list.find(u =>
        u.username.toLowerCase() === clean ||
        u.email.toLowerCase() === clean ||
        u.fullName.toLowerCase() === clean
      );
      if (match?.department) return match.department;
    }
  } catch (e) { }

  if (KNOWN_USERS_DIR[clean]?.department) {
    return KNOWN_USERS_DIR[clean].department!;
  }

  if (clean.includes('castillo') || clean.includes('lcastillog711')) return 'Legal';
  if (clean.includes('david') || clean.includes('moya') || clean.includes('market')) return 'Marketing';
  if (clean.includes('doris') || clean.includes('rangel') || clean.includes('mantenimiento') || clean.includes('servicio')) return 'Servicios Generales';
  if (clean.includes('martin') || clean.includes('martindelgado') || clean.includes('contab') || clean.includes('finanza')) return 'Contabilidad';
  if (clean.includes('oscar') || clean.includes('sistemas') || clean.includes('tecnolog')) return 'Sistemas';
  if (clean.includes('victor') || (clean.includes('luis') && !clean.includes('carmen')) || clean.includes('jefatura') || clean.includes('admin')) return 'Administración';

  return 'Legal';
}

// -------------------------------------------------------------
// 1. AUTENTICACIÓN Y SESIÓN (CON CONTROL ESTRICTO DE BAJAS Y DIRECTORIO TI)
// -------------------------------------------------------------
export async function supabaseLogin(username: string, password?: string): Promise<any> {
  const cleanUser = username.trim().toLowerCase();
  if (!cleanUser) {
    return {
      success: false,
      error: 'Por favor ingrese su identificador de usuario o correo electrónico.',
      message: 'Por favor ingrese su identificador de usuario o correo electrónico.'
    };
  }

  try {
    const res = await fetch('/api/db', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        action: 'auth_login',
        username: username.trim(),
        password: (password || '').trim()
      })
    });
    const json = await res.json();
    if (res.ok && json?.success && json?.token) {
      invalidateMemCache('');
      return json;
    }
    return {
      success: false,
      error: json?.error || json?.message || 'Credenciales incorrectas.',
      message: json?.message || json?.error || 'Credenciales incorrectas.'
    };
  } catch (err: any) {
    console.error('Error en supabaseLogin:', err);
    return {
      success: false,
      error: err?.message || 'Error de conexión al iniciar sesión.',
      message: err?.message || 'Error de conexión al iniciar sesión.'
    };
  }
}

// =============================================================
// SERVICIO DE HORA OFICIAL DEL SERVIDOR (ANTIFRAUDE) Y FORMATO 12H
// =============================================================
let cachedServerOffsetMs = 0;
let lastServerSyncTimestamp = 0;

/**
 * Sincroniza y obtiene la hora real y autoritativa del servidor (NTP/HTTP Date)
 * Evita que un empleado altere su asistencia modificando la hora de su PC o teléfono.
 */
export async function syncServerTime(): Promise<Date> {
  const start = Date.now();
  try {
    const controller = new AbortController();
    const timeoutId = setTimeout(() => controller.abort(), 3500);
    const res = await fetch('/api/db?health=1', { method: 'HEAD', signal: controller.signal });
    clearTimeout(timeoutId);
    const dateHeader = res.headers.get('date');
    if (dateHeader) {
      const serverMs = new Date(dateHeader).getTime();
      const end = Date.now();
      const latency = Math.round((end - start) / 2);
      cachedServerOffsetMs = (serverMs + latency) - end;
      lastServerSyncTimestamp = end;
      return new Date(Date.now() + cachedServerOffsetMs);
    }
  } catch (err) {
    console.warn('Error o timeout al sincronizar con reloj del servidor:', err);
  }
  return new Date(Date.now() + cachedServerOffsetMs);
}

export async function getServerDate(): Promise<Date> {
  const now = Date.now();
  if (lastServerSyncTimestamp === 0 || now - lastServerSyncTimestamp > 180000) {
    return await syncServerTime();
  }
  return new Date(Date.now() + cachedServerOffsetMs);
}

export function getServerDateSync(): Date {
  return new Date(Date.now() + cachedServerOffsetMs);
}

/**
 * Convierte cualquier hora militar (24h) o timestamp a formato civil de 12 horas con AM / PM
 * Ejemplo: "20:14" -> "08:14 PM", "22:54" -> "10:54 PM", "08:35" -> "08:35 AM"
 */
export function formatTime12h(timeStr?: string | null): string {
  if (!timeStr || timeStr === 'N/A' || timeStr === 'N/A (Jefatura)' || timeStr === '00:00') {
    return timeStr === '00:00' ? 'N/A (Jefatura)' : (timeStr || 'N/A');
  }

  // Si ya contiene AM o PM, devolver estandarizado en mayúsculas
  if (/am|pm/i.test(timeStr)) {
    return timeStr.replace(/([ap]m)/i, (m) => m.toUpperCase()).trim();
  }

  // Extraer horas y minutos
  const match = timeStr.match(/(\d{1,2}):(\d{2})/);
  if (!match) return timeStr;

  let h = parseInt(match[1], 10);
  const m = match[2];
  const ampm = h >= 12 ? 'PM' : 'AM';
  h = h % 12;
  if (h === 0) h = 12;
  const hStr = String(h).padStart(2, '0');
  return `${hStr}:${m} ${ampm}`;
}

/**
 * Parsea con seguridad una combinación de fecha (YYYY-MM-DD) y hora (12h AM/PM o 24h) a un objeto Date válido.
 */
export function parseDateAndTime(dateStr?: string | null, timeStr?: string | null): Date | null {
  if (!dateStr) return null;
  const cleanDate = dateStr.split('T')[0];
  if (!timeStr || timeStr === 'N/A' || timeStr === 'N/A (Jefatura)' || timeStr === '00:00') {
    return new Date(`${cleanDate}T00:00:00`);
  }

  // Si ya es un ISO string válido
  if (timeStr.includes('T')) {
    const d = new Date(timeStr);
    if (!isNaN(d.getTime())) return d;
  }

  // Parsear formato 12h (e.g. "08:14 PM", "8:14 pm")
  const match12 = timeStr.match(/(\d{1,2}):(\d{2})(?::(\d{2}))?\s*([ap]m)?/i);
  if (match12) {
    let h = parseInt(match12[1], 10);
    const m = String(match12[2]).padStart(2, '0');
    const s = String(match12[3] || '00').padStart(2, '0');
    const ampm = match12[4]?.toUpperCase();

    if (ampm === 'PM' && h < 12) h += 12;
    if (ampm === 'AM' && h === 12) h = 0;

    const hStr = String(h).padStart(2, '0');
    const isoLike = `${cleanDate}T${hStr}:${m}:${s}`;
    const d = new Date(isoLike);
    if (!isNaN(d.getTime())) return d;
  }

  const fallback = new Date(cleanDate);
  return isNaN(fallback.getTime()) ? null : fallback;
}

/**
 * Obtiene la fecha y hora oficial del servidor en zona horaria de Venezuela (America/Caracas)
 * en formato 12 Horas (AM / PM).
 */
export function getVenezuelaDateTime(date: Date = getServerDateSync()): { dateStr: string; time12: string; fullDate: Date } {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Caracas',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: true
  });
  const parts = fmt.formatToParts(date);
  const getPart = (type: string) => parts.find(p => p.type === type)?.value || '';

  const year = getPart('year');
  const month = getPart('month');
  const day = getPart('day');
  const hour = getPart('hour');
  const minute = getPart('minute');
  const dayPeriod = (getPart('dayPeriod') || 'AM').toUpperCase();

  const dateStr = `${year}-${month}-${day}`;
  const time12 = `${hour}:${minute} ${dayPeriod}`;

  return { dateStr, time12, fullDate: date };
}

// -------------------------------------------------------------
// 2. CLOCK-IN (MARCAJE OFICIAL BASADO EN EL SERVIDOR)
// -------------------------------------------------------------
export async function supabaseClockIn(data?: any): Promise<any> {
  const serverNow = await getServerDate();
  const venezuela = getVenezuelaDateTime(serverNow);
  const currentUser = localStorage.getItem('rd_user_name') || 'Usuario';

  // Si se suministró ubicación de entrada o datos de jornada, actualizar o crear el borrador en Supabase
  if (data && (data.ubicacionEntrada || data.clockIn)) {
    try {
      const fecha = data.fecha || venezuela.dateStr;
      const draftPayload = {
        user: currentUser,
        user_name: currentUser,
        fecha,
        clockIn: data.clockIn || serverNow.toISOString(),
        ubicacionEntrada: data.ubicacionEntrada,
        actuaciones: data.actuaciones || [],
        ingresos: data.ingresos || [],
        programaciones: data.programaciones || []
      };
      await supabaseSaveDraft(draftPayload);
    } catch (e) {
      console.warn('Error guardando borrador en supabaseClockIn:', e);
    }
  }

  return {
    success: true,
    server_time: venezuela.time12,
    timestamp: serverNow.toISOString(),
    clockIn: serverNow.toISOString(),
    fecha: venezuela.dateStr,
    message: `Entrada registrada a las ${venezuela.time12} (Hora Servidor)`
  };
}

// -------------------------------------------------------------
// 3. BITÁCORAS
// -------------------------------------------------------------
export function normalizeSupervisorName(supervisor?: string, date?: string): string {
  const s = (supervisor || '').trim().toLowerCase();
  if (s.includes('victor') || s.includes('román') || s.includes('roman')) return 'Víctor Román';
  if ((s.includes('luis') || s.includes('delgado')) && !s.includes('castillo') && !s.includes('carmen') && !s.includes('martin')) return 'Luis Delgado';

  // Si dice Jefatura o viene genérico, identificar con precisión por fecha histórica:
  if (date) {
    // 9 de agosto, 2 y 3 de agosto, y 20 de septiembre fueron supervisadas o registradas por Víctor Román
    if (date === '2026-08-09' || date === '2026-08-02' || date === '2026-08-03' || date === '2026-09-20') {
      return 'Víctor Román';
    }
    // Todas las de julio (20, 21, 26, 30, etc.) y agosto (8, 10, 12, 15, 16, 23) fueron Luis Delgado
    if (date.startsWith('2026-07') || date.startsWith('2026-08')) {
      return 'Luis Delgado';
    }
  }

  // Fallback si tiene marca de supervisión
  if (s) return 'Luis Delgado';
  return '';
}

export function parseLegacyBitacoraResumen(resumen?: string | null): {
  actuaciones: any[];
  programaciones: any[];
} {
  const raw = String(resumen || '').trim();
  if (!raw) return { actuaciones: [], programaciones: [] };

  const progMatch = raw.match(/PROGRAMACI[ÓO]N\s+FUTURA:/i);
  const progIdx = progMatch?.index ?? -1;
  const reportePart = (progIdx >= 0 ? raw.slice(0, progIdx) : raw)
    .replace(/^REPORTE\s+HOY:\s*/i, '')
    .trim();
  const progPart = progIdx >= 0 ? raw.slice(progIdx).replace(/^PROGRAMACI[ÓO]N\s+FUTURA:\s*/i, '').trim() : '';

  const actuaciones: any[] = [];
  if (reportePart && !/^sin actuaciones hoy\.?$/i.test(reportePart) && !reportePart.startsWith('Bitácora Oficial de Gestión')) {
    const actRegex = /\[(\d{1,2}:\d{2}(?:\s*[APap][Mm])?)\]\s*([\s\S]*?)(?=(?:\r?\n|n)?\[\d{1,2}:\d{2}(?:\s*[APap][Mm])?\]|$)/g;
    let match: RegExpExecArray | null;
    let idx = 0;
    while ((match = actRegex.exec(reportePart)) !== null) {
      const hora = match[1].trim();
      const bodyRaw = match[2].replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').replace(/^[\s-]+/, '').trim();
      if (!bodyRaw || /^sin actuaciones hoy\.?$/i.test(bodyRaw)) continue;

      const asMatch = bodyRaw.match(/\(([^()]{2,50})\)\s*$/);
      const numeroAsunto = asMatch ? asMatch[1].trim() : 'General';
      const actuacion = asMatch ? bodyRaw.slice(0, asMatch.index).trim() : bodyRaw;

      actuaciones.push({
        id: `legacy-act-${idx++}`,
        hora,
        numeroAsunto,
        partes: '',
        actuacion,
        observaciones: 'Registro histórico',
        estado: 'Completada',
      });
    }
  }

  const programaciones: any[] = [];
  if (progPart && !/^sin programaci[óo]n futura\.?$/i.test(progPart)) {
    const progRegex = /\[(\d{4}-\d{2}-\d{2})\s+(\d{1,2}:\d{2}(?:\s*[APap][Mm])?)\]\s*([\s\S]*?)(?=\[\d{4}-\d{2}-\d{2}\s+\d{1,2}:\d{2}|$)/g;
    let pMatch: RegExpExecArray | null;
    let pIdx = 0;
    while ((pMatch = progRegex.exec(progPart)) !== null) {
      const fecha = pMatch[1].trim();
      const hora = pMatch[2].trim();
      const body = pMatch[3].replace(/\r?\n/g, ' ').replace(/\s+/g, ' ').trim();
      if (!body || /^sin programaci[óo]n/i.test(body)) continue;

      const dashIdx = body.indexOf(' - ');
      const organismoTribunal = dashIdx > 0 ? body.slice(0, dashIdx).trim() : 'Tribunal / Organismo';
      const tipoActuacion = dashIdx > 0 ? body.slice(dashIdx + 3).trim() : body;

      programaciones.push({
        id: `legacy-prog-${pIdx++}`,
        fecha,
        hora,
        organismoTribunal,
        tipoActuacion,
        observaciones: 'Programación histórica',
      });
    }
  }

  return { actuaciones, programaciones };
}

const hasText = (v: unknown): v is string => typeof v === 'string' && v.trim().length > 0;

/**
 * Normaliza horas ('08:30 AM', '1:30 p. m.', '8:30', '14:00') a 'HH:mm' (24h)
 * para evitar que <input type="time"> muestre '--:-- ----'.
 */
export function normalizeTime24h(raw: unknown): string {
  if (!hasText(raw)) return '';
  const cleaned = raw.trim();
  const m = cleaned.match(/^(\d{1,2}):(\d{2})(?::\d{2})?(?:\s*([ap])\.?\s*m\.?)?$/i);
  if (!m) {
    return /^\d{2}:\d{2}$/.test(cleaned.slice(0, 5)) ? cleaned.slice(0, 5) : '';
  }
  let hh = parseInt(m[1], 10);
  const mmNum = parseInt(m[2], 10);
  if (Number.isNaN(hh) || Number.isNaN(mmNum) || mmNum > 59) return '';
  const meridiem = (m[3] || '').toLowerCase();
  if (meridiem === 'p' && hh < 12) hh += 12;
  if (meridiem === 'a' && hh === 12) hh = 0;
  if (hh > 23) return '';
  return `${String(hh).padStart(2, '0')}:${m[2]}`;
}

const coerceJsonArray = (val: any): any[] => {
  if (Array.isArray(val)) return val;
  if (typeof val === 'string' && val.trim()) {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return [];
};

const normalizeLegacyIngreso = (item: any) => ({
  ...item,
  tipo: item.tipo || 'Judicial',
  numeroExpediente: item.numeroExpediente || item.numeroAsunto || item.expediente || '',
  organismoTribunal: item.organismoTribunal || item.tribunal || '',
  partes: item.partes || item.cliente || '',
  resumen: item.resumen || item.tipoActuacion || item.descripcion || '',
  observaciones: item.observaciones || item.obs || '',
});

const normalizeLegacyProgramacion = (item: any) => ({
  ...item,
  fecha: item.fecha || '',
  hora: normalizeTime24h(item.hora || ''),
  organismoTribunal: item.organismoTribunal || item.tribunal || item.partes || '',
  tipoActuacion: item.tipoActuacion || item.actuacion || item.resumen || '',
  resumen: item.resumen || '',
  numeroAsunto: item.numeroAsunto || item.numeroExpediente || '',
  observaciones: item.observaciones || item.obs || '',
});

const normalizeLegacyActuacion = (item: any) => ({
  ...item,
  hora: normalizeTime24h(item.hora || item.horaIngreso || ''),
  numeroAsunto: item.numeroAsunto || item.numeroExpediente || item.expediente || item.asunto || '',
  partes: item.partes || item.cliente || item.organismoTribunal || '',
  actuacion:
    item.actuacion ||
    item.descripcion ||
    item.actividad ||
    item.detalle ||
    [item.tipoActuacion, item.resumen].filter(hasText).join(' — ') ||
    '',
  observaciones: item.observaciones || item.obs || item.notas || '',
});

const mergeUniqueByIdOrSig = (primary: any[], extra: any[], sigFn: (x: any) => string): any[] => {
  if (extra.length === 0) return primary;
  const seen = new Set(primary.map((x) => (hasText(x?.id) ? `id:${x.id}` : sigFn(x))));
  const out = [...primary];
  for (const item of extra) {
    const key = hasText(item?.id) ? `id:${item.id}` : sigFn(item);
    if (!seen.has(key)) {
      seen.add(key);
      out.push(item);
    }
  }
  return out;
};

/**
 * Reclasifica objetos históricos que quedaron guardados dentro de `actuaciones`
 * (Ingresos con fechaIngreso/numeroExpediente o Programaciones con tipoActuacion/organismoTribunal)
 * hacia sus libros correspondientes, normaliza claves alternativas y extrae datos desde `resumen`.
 */
export function splitAndNormalizeBitacoraBooks(
  rawActuaciones: any,
  rawIngresos: any,
  rawProgramaciones: any,
  resumenText?: string
): { actuaciones: any[]; ingresos: any[]; programaciones: any[] } {
  const arrActs = coerceJsonArray(rawActuaciones);
  const arrIng = coerceJsonArray(rawIngresos).map(normalizeLegacyIngreso);
  const arrProg = coerceJsonArray(rawProgramaciones).map(normalizeLegacyProgramacion);

  const cleanActuaciones: any[] = [];
  const extractedIngresos: any[] = [];
  const extractedProgs: any[] = [];

  for (const item of arrActs) {
    if (!item || typeof item !== 'object') continue;
    const hasCanonicalAct =
      hasText(item.actuacion) ||
      hasText(item.descripcion) ||
      hasText(item.actividad) ||
      hasText(item.detalle);

    if (
      !hasCanonicalAct &&
      (hasText(item.fechaIngreso) ||
        hasText(item.horaIngreso) ||
        hasText(item.numeroExpediente) ||
        (hasText(item.tipo) && hasText(item.organismoTribunal)))
    ) {
      extractedIngresos.push(normalizeLegacyIngreso(item));
    } else if (
      !hasCanonicalAct &&
      (hasText(item.tipoActuacion) || (hasText(item.fecha) && hasText(item.organismoTribunal)))
    ) {
      extractedProgs.push(normalizeLegacyProgramacion(item));
    } else {
      cleanActuaciones.push(normalizeLegacyActuacion(item));
    }
  }

  const mergedIngresos = mergeUniqueByIdOrSig(
    arrIng,
    extractedIngresos,
    (x) => `${x.numeroExpediente}|${x.partes}|${x.resumen}`
  );
  const mergedProgs = mergeUniqueByIdOrSig(
    arrProg,
    extractedProgs,
    (x) => `${x.fecha}|${x.hora}|${x.organismoTribunal}|${x.tipoActuacion}`
  );

  const legacyParsed =
    (cleanActuaciones.length === 0 || mergedProgs.length === 0) && hasText(resumenText)
      ? parseLegacyBitacoraResumen(resumenText)
      : { actuaciones: [], programaciones: [] };

  return {
    actuaciones:
      cleanActuaciones.length > 0
        ? cleanActuaciones
        : legacyParsed.actuaciones.map(normalizeLegacyActuacion),
    ingresos: mergedIngresos,
    programaciones:
      mergedProgs.length > 0
        ? mergedProgs
        : legacyParsed.programaciones.map(normalizeLegacyProgramacion),
  };
}

export function getCanonicalBitacoraUserKey(rawName?: string | null): string {
  const clean = normalizeName(rawName);
  if (!clean) return '';
  if (clean.includes('mariela')) return 'mariela';
  if (clean.includes('carmen')) return 'carmen';
  if (clean.includes('castillo')) return 'castillo';
  if (clean.includes('hector')) return 'hector';
  if (clean.includes('oscar')) return 'oscar';
  if (clean.includes('luis') && !clean.includes('carmen') && !clean.includes('castillo')) return 'luis_delgado';
  if (clean.includes('victor')) return 'victor';
  return clean;
}

function scoreBitacoraCompleteness(item: any): number {
  const rawSt = normalizeName(item?.status || item?.estado || '');
  let score = 0;
  if (rawSt.includes('revis') || rawSt.includes('aprob') || (item?.supervisado_por && String(item.supervisado_por).trim())) {
    score += 100;
  } else if (rawSt.includes('observ') || (item?.comentario_admin && String(item.comentario_admin).trim())) {
    score += 60;
  }
  if (item?.pdf_url || item?.pdfBase64 || item?.pdf_base64) score += 30;
  const evLen = Array.isArray(item?.evidences) ? item.evidences.length : 0;
  score += Math.min(25, evLen * 10);
  const actsLen = Array.isArray(item?.actuaciones) ? item.actuaciones.length : (Array.isArray(item?.tareas) ? item.tareas.length : 0);
  const ingLen = Array.isArray(item?.ingresos) ? item.ingresos.length : 0;
  const progLen = Array.isArray(item?.programaciones) ? item.programaciones.length : 0;
  score += Math.min(40, (actsLen + ingLen + progLen) * 5);
  const locIn = String(item?.ubicacionEntrada || item?.ubicacion_entrada || '');
  if (locIn.includes('GPS Verificado')) score += 5;
  const txt = String(item?.content || item?.resumen || '').trim();
  if (txt && !txt.startsWith('Sin actuaciones')) score += 2;
  return score;
}

/**
 * Colapsa bitácoras duplicadas para el mismo empleado y misma fecha (conservando la más completa/revisada).
 */
export function deduplicateBitacoras<T extends Record<string, any>>(rows: T[]): T[] {
  if (!Array.isArray(rows) || rows.length <= 1) return rows || [];
  const byUserDate = new Map<string, T>();

  rows.forEach((row, idx) => {
    const userKey = getCanonicalBitacoraUserKey(row.user || row.user_name || row.author_name || row.author || '');
    const rawDate = String(row.date || row.fecha || '').trim();
    const isoDate = /^\d{4}-\d{2}-\d{2}/.test(rawDate) ? rawDate.slice(0, 10) : rawDate;

    // Si falta usuario o fecha válidos, preservar la fila sin colapsarla erróneamente
    const dedupKey = userKey && isoDate ? `${userKey}::${isoDate}` : `row::${row.id || idx}`;
    const current = byUserDate.get(dedupKey);
    if (!current) {
      byUserDate.set(dedupKey, row);
      return;
    }

    const scoreNew = scoreBitacoraCompleteness(row);
    const scoreOld = scoreBitacoraCompleteness(current);
    if (scoreNew > scoreOld) {
      byUserDate.set(dedupKey, row);
    }
  });

  return Array.from(byUserDate.values());
}

function mapRawBitacoras(rows: any[]): any[] {
  const mapped = (rows || []).map((b: any) => {
    const rawStatus = (b.estado || '').toLowerCase();
    let displayStatus = 'Enviado';
    if (rawStatus.includes('aprob') || rawStatus.includes('revis') || (b.supervisado_por && b.supervisado_por.trim())) {
      displayStatus = 'Revisado';
    } else if (rawStatus.includes('observ')) {
      displayStatus = 'Con observaciones';
    } else if (rawStatus.includes('curs') || rawStatus.includes('inici')) {
      displayStatus = 'En Curso';
    }

    const rawActsSource = (Array.isArray(b.actuaciones) && b.actuaciones.length > 0)
      ? b.actuaciones
      : (Array.isArray(b.tareas) ? b.tareas : []);
    const books = splitAndNormalizeBitacoraBooks(
      rawActsSource,
      b.ingresos,
      b.programaciones,
      b.resumen
    );

    const supervisor = normalizeSupervisorName(b.supervisado_por, b.fecha);

    return {
      id: b.id,
      author_id: b.author_id || b.user_id,
      user: b.user_name,
      date: b.fecha,
      created_at: b.created_at,
      clockIn: formatTime12h(b.hora_entrada),
      clockOut: formatTime12h(b.hora_salida),
      status: displayStatus,
      comentario_admin: b.comentario_admin || '',
      supervisado_por: supervisor,
      ubicacionEntrada: b.ubicacion_entrada,
      ubicacionSalida: b.ubicacion_salida,
      content: b.resumen || '',
      pdfBase64: b.pdf_url || b.pdf_base64 || '',
      pdf_url: b.pdf_url || '',
      cierreRetrasado: b.cierre_retrasado === true,
      actuaciones: books.actuaciones,
      ingresos: books.ingresos,
      programaciones: books.programaciones,
      evidences: b.evidences || [],
      cambios_realizados: b.cambios_realizados || [],
      respuestas_hilo: b.respuestas_hilo || []
    };
  });

  return deduplicateBitacoras(mapped).sort(sortHistoryDesc);
}

function buildBitacoraUserFilters(cleanFilter: string): any[] {
  if (!cleanFilter) return [];
  if (cleanFilter.includes('mariela')) return [{ type: 'ilike', col: 'user_name', val: '%mariela%' }];
  if (cleanFilter.includes('carmen')) return [{ type: 'ilike', col: 'user_name', val: '%carmen%' }];
  if (cleanFilter.includes('castillo')) return [{ type: 'ilike', col: 'user_name', val: '%castillo%' }];
  if (cleanFilter.includes('hector')) return [{ type: 'ilike', col: 'user_name', val: '%hector%' }];
  if (cleanFilter.includes('oscar')) return [{ type: 'ilike', col: 'user_name', val: '%oscar%' }];
  if (cleanFilter.includes('luis')) {
    return [
      { type: 'ilike', col: 'user_name', val: '%luis%' },
      { type: 'not', col: 'user_name', op: 'ilike', val: '%carmen%' },
      { type: 'not', col: 'user_name', op: 'ilike', val: '%castillo%' },
    ];
  }
  if (cleanFilter.includes('victor') || cleanFilter.includes('víctor')) return [{ type: 'ilike', col: 'user_name', val: '%victor%' }];
  return [{ type: 'ilike', col: 'user_name', val: `%${cleanFilter}%` }];
}

const BITACORA_LIST_COLUMNS = 'id, user_id, author_id, user_name, fecha, hora_entrada, hora_salida, total_horas, resumen, estado, pdf_url, created_at, actuaciones, ingresos, programaciones, evidences, supervisado_por, ubicacion_entrada, ubicacion_salida, cierre_retrasado, comentario_admin, respuestas_hilo, cambios_realizados';

export async function supabaseGetBitacoras(userFilter?: string): Promise<any[]> {
  const cleanFilter = (userFilter || '').trim().toLowerCase();
  const cacheKey = `bitacoras:${cleanFilter || 'all'}`;
  const cached = getCachedValue<any[]>(cacheKey, 20000);
  if (cached) return cached;

  return runDeduplicated(cacheKey, async () => {
    let query = supabase
      .from('bitacoras')
      .select(BITACORA_LIST_COLUMNS)
      .order('fecha', { ascending: false })
      .order('created_at', { ascending: false })
      .limit(150);

    if (cleanFilter) {
      if (cleanFilter.includes('mariela')) {
        query = query.ilike('user_name', '%mariela%');
      } else if (cleanFilter.includes('carmen')) {
        query = query.ilike('user_name', '%carmen%');
      } else if (cleanFilter.includes('castillo')) {
        query = query.ilike('user_name', '%castillo%');
      } else if (cleanFilter.includes('hector')) {
        query = query.ilike('user_name', '%hector%');
      } else if (cleanFilter.includes('oscar')) {
        query = query.ilike('user_name', '%oscar%');
      } else if (cleanFilter.includes('luis')) {
        query = query.ilike('user_name', '%luis%').not('user_name', 'ilike', '%carmen%').not('user_name', 'ilike', '%castillo%');
      } else if (cleanFilter.includes('victor') || cleanFilter.includes('víctor')) {
        query = query.ilike('user_name', '%victor%');
      } else {
        query = query.ilike('user_name', `%${cleanFilter}%`);
      }
    }

    const { data, error } = await query;

    if (error) {
      console.error('Error supabaseGetBitacoras:', error);
      return [];
    }

    const result = mapRawBitacoras(data || []);
    return setCachedValue(cacheKey, result);
  });
}

export function parseDateSafe(dateVal: any): number {
  if (!dateVal) return 0;
  if (typeof dateVal === 'number') return dateVal;
  const s = String(dateVal).trim();
  if (!s) return 0;
  // Si viene en formato DD/MM/YYYY o DD-MM-YYYY
  const dmyMatch = s.match(/^(\d{1,2})[/-](\d{1,2})[/-](\d{4})/);
  if (dmyMatch) {
    const [, d, m, y] = dmyMatch;
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const t = new Date(iso).getTime();
    return isNaN(t) ? 0 : t;
  }
  // Si viene en formato YYYY/MM/DD o YYYY-MM-DD
  const ymdMatch = s.match(/^(\d{4})[/-](\d{1,2})[/-](\d{1,2})/);
  if (ymdMatch) {
    const [, y, m, d] = ymdMatch;
    const iso = `${y}-${m.padStart(2, '0')}-${d.padStart(2, '0')}`;
    const t = new Date(iso).getTime();
    return isNaN(t) ? 0 : t;
  }
  const t = new Date(s).getTime();
  return isNaN(t) ? 0 : t;
}

export function sortHistoryDesc(a: any, b: any): number {
  const timeA = parseDateSafe(a.date || a.fecha || a.created_at);
  const timeB = parseDateSafe(b.date || b.fecha || b.created_at);
  if (timeA !== timeB) return timeB - timeA;

  // Desempate 1: created_at si existe
  const createdA = parseDateSafe(a.created_at);
  const createdB = parseDateSafe(b.created_at);
  if (createdA !== createdB) return createdB - createdA;

  // Desempate 2: ID seguro (compatible con UUID strings y números)
  const idA = String(a.id || '');
  const idB = String(b.id || '');
  return idB.localeCompare(idA);
}

export function getLocalTodayString(): string {
  return getVenezuelaDateTime(getServerDateSync()).dateStr;
}

function extractBitacoraUserKeyword(userName: string): string {
  const clean = String(userName || '').toLowerCase().trim();
  if (clean.includes('mariela')) return 'mariela';
  if (clean.includes('carmen')) return 'carmen';
  if (clean.includes('castillo')) return 'castillo';
  if (clean.includes('hector')) return 'hector';
  if (clean.includes('oscar')) return 'oscar';
  if (clean.includes('luis')) return 'luis';
  if (clean.includes('victor')) return 'victor';
  return clean;
}

function getDraftIsoDate(row: any): string {
  const rawFecha = String(row?.fecha || row?.date || '').trim();
  if (/^\d{4}-\d{2}-\d{2}/.test(rawFecha)) return rawFecha.slice(0, 10);
  const rawClockIn = row?.draft_data?.clockIn || row?.clockIn;
  if (rawClockIn) {
    try {
      const parsed = new Date(rawClockIn);
      if (!isNaN(parsed.getTime())) {
        return getVenezuelaDateTime(parsed).dateStr;
      }
    } catch { /* ignore */ }
  }
  return '';
}

function parseBitacoraJsonArray(val: any): any[] {
  if (!val) return [];
  if (typeof val === 'string') {
    try {
      const parsed = JSON.parse(val);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(val) ? val : [];
}

function sanitizeCleanEvidences(rawEvs: any[]): any[] {
  return (Array.isArray(rawEvs) ? rawEvs : [])
    .filter((ev: any) => ev && (ev.url || ev.name || ev.size))
    .map((e: any) => ({
      name: e.name || 'evidencia.pdf',
      size: e.size || 0,
      type: e.type || 'application/pdf',
      url: e.url || '',
      note: e.note || '',
      uploaded_at: e.uploaded_at || new Date().toISOString()
    }));
}

async function upsertBitacoraIngresosToExpedientes(ingresos: any[], responsable: string): Promise<void> {
  if (!Array.isArray(ingresos) || ingresos.length === 0) return;
  for (const ing of ingresos) {
    if (!ing?.numeroExpediente) continue;
    await supabase.from('expedientes').upsert({
      numero: (ing.numeroExpediente || '').trim(),
      titulo: (ing.partes || ing.titulo || '').trim(),
      cliente: ing.cliente || '',
      materia: ing.materia || ing.tipo || 'Judicial',
      tribunal: (ing.organismoTribunal || ing.tribunal || '').trim(),
      abogado_responsable: responsable,
      estado: 'activo'
    }, { onConflict: 'numero' });
  }
}

async function cleanupMatchingDraftsForDate(
  targetUser: string,
  targetFecha: string,
  specificDraftId?: string
): Promise<void> {
  const userKeyword = extractBitacoraUserKeyword(targetUser);
  if (!userKeyword) return;

  try {
    const { data: userDrafts } = await supabase
      .from('bitacora_drafts')
      .select('id, fecha, draft_data')
      .or(`draft_data->>user.ilike.%${userKeyword}%,draft_data->>user_name.ilike.%${userKeyword}%`);

    const idsToDelete = (userDrafts || [])
      .filter((r: any) => {
        if (specificDraftId && String(r.id) === String(specificDraftId)) return true;
        const dUser = r.draft_data?.user || r.draft_data?.user_name || '';
        if (!matchesBitacoraUserName(dUser, targetUser)) return false;
        return getDraftIsoDate(r) === targetFecha;
      })
      .map((r: any) => r.id);

    if (idsToDelete.length > 0) {
      await supabase
        .from('bitacora_drafts')
        .delete()
        .in('id', idsToDelete);
    }
  } catch (draftCleanErr) {
    console.warn('Advertencia al limpiar borrador tras envío:', draftCleanErr);
  }
}

export async function supabaseSubmitBitacora(params: Record<string, any>): Promise<any> {
  const currentUser = localStorage.getItem('rd_user_name') || 'Usuario';

  const actuaciones = parseBitacoraJsonArray(params.actuaciones);
  const ingresos = parseBitacoraJsonArray(params.ingresos);
  const programaciones = parseBitacoraJsonArray(params.programaciones);
  const evidences = sanitizeCleanEvidences(parseBitacoraJsonArray(params.attachedFiles || params.evidences));

  await upsertBitacoraIngresosToExpedientes(ingresos, currentUser);

  const serverNow = await getServerDate();
  const venezuela = getVenezuelaDateTime(serverNow);
  const fecha = params.fecha_reporte || venezuela.dateStr;

  // Hora de salida sellada de manera inviolable con el reloj del servidor en formato 12 Horas AM/PM
  const horaSalidaOficial = venezuela.time12;
  const horaEntradaOficial = formatTime12h(params.hora_entrada) || venezuela.time12;

  const newBitacora = {
    user_name: currentUser,
    fecha,
    hora_entrada: horaEntradaOficial,
    hora_salida: horaSalidaOficial,
    resumen: params.reporte_hoy || '',
    ubicacion_entrada: params.ubicacion_entrada || '',
    ubicacion_salida: params.ubicacion_salida || '',
    cierre_retrasado: params.cierre_retrasado === true || params.cierre_retrasado === 'true' || params.cierre_retrasado === '1',
    actuaciones,
    ingresos,
    programaciones,
    evidences,
    pdf_base64: '',
    estado: 'pendiente'
  };

  // Evitar duplicados si el usuario pulsa dos veces o reintenta envío el mismo día
  let targetBitacoraId: any = null;
  try {
    const { data: sameDayRows } = await supabase
      .from('bitacoras')
      .select('id, user_name, fecha, hora_entrada, estado, supervisado_por')
      .eq('fecha', fecha)
      .order('created_at', { ascending: false });

    const existingSameDay = (sameDayRows || []).find(b => matchesBitacoraUserName(b.user_name, currentUser));
    if (existingSameDay) {
      targetBitacoraId = existingSameDay.id;
      const yaRevisada =
        (existingSameDay.supervisado_por && String(existingSameDay.supervisado_por).trim() !== '') ||
        String(existingSameDay.estado || '').toLowerCase().includes('aprob');

      if (!yaRevisada) {
        const updateBitacora = {
          ...newBitacora,
          hora_entrada: formatTime12h(existingSameDay.hora_entrada) || newBitacora.hora_entrada,
          updated_at: new Date().toISOString()
        };
        const { error: updErr } = await supabase
          .from('bitacoras')
          .update(updateBitacora)
          .eq('id', existingSameDay.id);
        if (updErr) {
          throw new Error(updErr.message || 'No se pudo actualizar tu bitácora del día en el servidor.');
        }
      }
    }
  } catch (dupCheckErr: any) {
    if (dupCheckErr?.message && targetBitacoraId) {
      throw dupCheckErr;
    }
    console.warn('Advertencia comprobando duplicados de bitácora:', dupCheckErr);
  }

  if (!targetBitacoraId) {
    const { data, error } = await supabase
      .from('bitacoras')
      .insert(newBitacora)
      .select('id')
      .single();

    if (error || !data?.id) {
      console.error('Error insertando bitacora en Supabase:', error);
      throw new Error(error?.message || 'La base de datos no devolvió el ID de la bitácora creada.');
    }
    targetBitacoraId = data.id;
  }

  // Verificación obligatoria post-escritura en PostgreSQL (sin caché HTTP) para garantizar persistencia real
  const verifyRes = await executeCustomDbAction<{ id: string; fecha?: string; user_name?: string }>({
    action: 'select',
    table: 'bitacoras',
    columns: 'id, fecha, user_name',
    filters: [{ type: 'eq', col: 'id', val: targetBitacoraId }],
    maybeSingle: true
  });

  if (verifyRes.error || !verifyRes.data?.id) {
    throw new Error(
      verifyRes.error?.message ||
      'No se pudo verificar que la bitácora quedara grabada en PostgreSQL. Por favor reintenta.'
    );
  }

  // Limpiar solo el borrador correspondiente a la fecha cerrada (sin borrar otros días activos)
  await cleanupMatchingDraftsForDate(currentUser, fecha, params.draft_id);

  invalidateMemCache('bitacoras:');
  invalidateMemCache('all_drafts:');
  invalidateMemCache('expedientes:');
  invalidateMemCache('draft:');

  return {
    success: true,
    verified: true,
    post_id: targetBitacoraId,
    id: targetBitacoraId,
    fecha,
    message: 'Bitácora guardada y verificada en la base de datos.'
  };
}

/**
 * Permite a Jefatura regularizar y cerrar oficialmente una bitácora olvidada de un colaborador
 * (recuperando su borrador si existe o creando el registro del día pasado).
 */
export async function supabaseAdminRegularizarBitacora(params: {
  targetUser: string;
  fecha: string;
  horaEntrada?: string;
  horaSalida?: string;
  actuaciones?: any[];
  ingresos?: any[];
  programaciones?: any[];
  evidences?: any[];
  ubicacionEntrada?: string;
  ubicacionSalida?: string;
  comentarioAdmin?: string;
  supervisadoPor?: string;
  aprobar?: boolean;
  draftId?: string;
}): Promise<{ success: boolean; bitacoraId: string; fecha: string }> {
  const targetUser = String(params.targetUser || '').trim();
  const fecha = String(params.fecha || '').trim().slice(0, 10);
  if (!targetUser || !/^\d{4}-\d{2}-\d{2}$/.test(fecha)) {
    throw new Error('Debes indicar el colaborador y una fecha válida (YYYY-MM-DD).');
  }

  const actuaciones = parseBitacoraJsonArray(params.actuaciones);
  const ingresos = parseBitacoraJsonArray(params.ingresos);
  const programaciones = parseBitacoraJsonArray(params.programaciones);
  const evidences = sanitizeCleanEvidences(parseBitacoraJsonArray(params.evidences));

  await upsertBitacoraIngresosToExpedientes(ingresos, targetUser);

  const horaEntradaOficial = formatTime12h(params.horaEntrada || '08:30 AM') || '08:30 AM';
  const horaSalidaOficial = formatTime12h(params.horaSalida || '05:00 PM') || '05:00 PM';
  const supervisadoPor = params.aprobar !== false
    ? normalizeSupervisorName(params.supervisadoPor || localStorage.getItem('rd_user_name') || 'Jefatura', fecha)
    : '';
  const comentarioAdmin = String(params.comentarioAdmin || '').trim() || 'Cierre regularizado por Jefatura (olvido de cierre del día).';

  const reportText = actuaciones.length > 0
    ? actuaciones.map(a => `[${a.hora || horaEntradaOficial}] ${a.actuacion || ''}${a.numeroAsunto ? ` (${a.numeroAsunto})` : ''}`).join('\n')
    : 'Jornada regularizada por Jefatura.';

  const bitacoraPayload = {
    user_name: targetUser,
    fecha,
    hora_entrada: horaEntradaOficial,
    hora_salida: horaSalidaOficial,
    resumen: reportText,
    ubicacion_entrada: params.ubicacionEntrada || 'Regularizada por Jefatura',
    ubicacion_salida: params.ubicacionSalida || 'Regularizada por Jefatura',
    cierre_retrasado: true,
    actuaciones,
    ingresos,
    programaciones,
    evidences,
    pdf_base64: '',
    comentario_admin: comentarioAdmin,
    supervisado_por: supervisadoPor,
    estado: params.aprobar !== false ? 'aprobado' : 'pendiente',
    updated_at: new Date().toISOString()
  };

  const { data: sameDayRows } = await supabase
    .from('bitacoras')
    .select('id, user_name, fecha')
    .eq('fecha', fecha)
    .order('created_at', { ascending: false });

  const existingSameDay = (sameDayRows || []).find((b: any) =>
    matchesBitacoraUserName(b.user_name, targetUser)
  );

  let targetBitacoraId: string | number | null = null;
  if (existingSameDay?.id) {
    const { error: updErr } = await supabase
      .from('bitacoras')
      .update(bitacoraPayload)
      .eq('id', existingSameDay.id);
    if (updErr) {
      throw new Error(updErr.message || 'No se pudo actualizar la bitácora regularizada.');
    }
    targetBitacoraId = existingSameDay.id;
  } else {
    const { data: insData, error: insErr } = await supabase
      .from('bitacoras')
      .insert(bitacoraPayload)
      .select('id')
      .single();
    if (insErr || !insData?.id) {
      throw new Error(insErr?.message || 'No se pudo registrar la bitácora regularizada.');
    }
    targetBitacoraId = insData.id;
  }

  await cleanupMatchingDraftsForDate(targetUser, fecha, params.draftId);
  invalidateMemCache('bitacoras:');
  invalidateMemCache('all_drafts:');
  invalidateMemCache('expedientes:');
  invalidateMemCache('draft:');

  return {
    success: true,
    bitacoraId: String(targetBitacoraId),
    fecha
  };
}

export async function supabaseDiscardBitacoraDraft(params: {
  draftId?: string;
  fecha?: string;
  userName?: string;
}): Promise<boolean> {
  if (params.draftId) {
    await supabase.from('bitacora_drafts').delete().eq('id', params.draftId);
  } else if (params.userName && params.fecha) {
    await cleanupMatchingDraftsForDate(params.userName, params.fecha);
  }
  invalidateMemCache('all_drafts:');
  invalidateMemCache('draft:');
  return true;
}

export async function supabaseAdminUpdateBitacora(params: Record<string, any>): Promise<any> {
  const { id, post_id, estado, status, comentario_admin, supervisado_por, respuestas_hilo, actuaciones, programaciones, ingresos, cambios_realizados } = params;
  const targetId = id || post_id;

  const updatePayload: Record<string, any> = {
    updated_at: new Date().toISOString()
  };

  const rawSt = (estado || status || '').toLowerCase();
  let normState = 'aprobado';
  if (rawSt.includes('observ')) normState = 'observaciones';
  else if (rawSt.includes('pend')) normState = 'pendiente';
  else if (rawSt.includes('aprob')) normState = 'aprobado';

  updatePayload.estado = normState;
  if (comentario_admin !== undefined) updatePayload.comentario_admin = comentario_admin;
  if (supervisado_por !== undefined) updatePayload.supervisado_por = normalizeSupervisorName(supervisado_por);
  if (respuestas_hilo !== undefined) updatePayload.respuestas_hilo = respuestas_hilo;

  if (actuaciones !== undefined) {
    updatePayload.actuaciones = typeof actuaciones === 'string' ? JSON.parse(actuaciones) : actuaciones;
  }
  if (programaciones !== undefined) {
    updatePayload.programaciones = typeof programaciones === 'string' ? JSON.parse(programaciones) : programaciones;
  }
  if (ingresos !== undefined) {
    updatePayload.ingresos = typeof ingresos === 'string' ? JSON.parse(ingresos) : ingresos;
  }
  if (cambios_realizados !== undefined) {
    updatePayload.cambios_realizados = typeof cambios_realizados === 'string' ? JSON.parse(cambios_realizados) : cambios_realizados;
  }

  if (targetId) {
    const { error } = await supabase
      .from('bitacoras')
      .update(updatePayload)
      .eq('id', targetId);
    if (error) console.warn('Update bitacora warn:', error.message);
  }

  invalidateMemCache('bitacoras:');
  return { success: true, message: 'Bitácora supervisada y actualizada exitosamente.' };
}

export async function supabaseAdminUpdateDraft(params: Record<string, any>): Promise<any> {
  const targetUser = (params.target_user || params.user || params.user_name || '').toLowerCase().trim();
  const today = new Date().toISOString().split('T')[0];

  const { data: rows } = await supabase
    .from('bitacora_drafts')
    .select('id, draft_data')
    .eq('fecha', today);

  const existingDraft = (rows || []).find(r => {
    const u = (r.draft_data?.user || r.draft_data?.user_name || '').toLowerCase().trim();
    return u.includes(targetUser) || targetUser.includes(u);
  });

  if (existingDraft) {
    const updatedDraftData = {
      ...(existingDraft.draft_data || {}),
      comentario_admin: params.comentario_admin || '',
      supervisado_por: normalizeSupervisorName(params.supervisado_por),
      programaciones: params.programaciones || existingDraft.draft_data?.programaciones || [],
      actuaciones: params.actuaciones || existingDraft.draft_data?.actuaciones || [],
      estado: 'Aprobado',
      status: 'Aprobado'
    };

    await supabase
      .from('bitacora_drafts')
      .update({
        draft_data: updatedDraftData,
        updated_at: new Date().toISOString()
      })
      .eq('id', existingDraft.id);
  }

  invalidateMemCache('all_drafts:');
  return { success: true, message: 'Avance del empleado actualizado y supervisado por jefatura.' };
}

// -------------------------------------------------------------
// 4. BORRADORES (DRAFTS - SINCRONIZACIÓN EN TIEMPO REAL NUBE / MÓVIL / PC)
// -------------------------------------------------------------
function matchesBitacoraUserName(candidateName: string | undefined | null, currentUser: string): boolean {
  const keyA = getCanonicalBitacoraUserKey(candidateName);
  const keyB = getCanonicalBitacoraUserKey(currentUser);
  if (!keyA || !keyB) return false;
  return keyA === keyB;
}

export async function supabaseGetDraft(): Promise<any> {
  const currentUser = localStorage.getItem('rd_user_name') || 'Usuario';
  const cleanCur = currentUser.toLowerCase().trim();
  return runDeduplicated(`draft:${cleanCur}`, async () => {
    const localToday = getLocalTodayString();
    const utcToday = new Date().toISOString().split('T')[0];
    const candidateDates = Array.from(new Set([localToday, utcToday]));

    const twoWeeksAgoDate = new Date();
    twoWeeksAgoDate.setDate(twoWeeksAgoDate.getDate() - 14);
    const twoWeeksAgoStr = twoWeeksAgoDate.toISOString().split('T')[0];

    // 1. PRIMERO: Verificar historial reciente y si el empleado ya cerró su bitácora hoy
    const { data: bitacoraRows } = await supabase
      .from('bitacoras')
      .select('id, user_name, fecha, hora_entrada, hora_salida, created_at')
      .gte('fecha', twoWeeksAgoStr)
      .order('created_at', { ascending: false });

    const userBitacoras = (bitacoraRows || []).filter(b => matchesBitacoraUserName(b.user_name, currentUser));
    const submittedDates = Array.from(new Set(userBitacoras.map(b => b.fecha).filter(Boolean)));
    const existingBitacora = userBitacoras.find(b => candidateDates.includes(b.fecha));

    const userKeyword = extractBitacoraUserKeyword(currentUser);

    // 2. Consultar borradores de los últimos 14 días (hoy + posibles jornadas olvidadas sin cerrar)
    const { data: recentRows, error } = await supabase
      .from('bitacora_drafts')
      .select('id, draft_data, updated_at, fecha')
      .gte('fecha', twoWeeksAgoStr)
      .or(`draft_data->>user.ilike.%${userKeyword}%,draft_data->>user_name.ilike.%${userKeyword}%`)
      .order('updated_at', { ascending: false })
      .limit(15);

    const matchingUserRows = !error && Array.isArray(recentRows)
      ? recentRows.filter(r => matchesBitacoraUserName(r.draft_data?.user || r.draft_data?.user_name, currentUser))
      : [];

    const pastOpenRow = matchingUserRows.find(r => {
      const rFecha = getDraftIsoDate(r);
      if (!rFecha || rFecha >= localToday || candidateDates.includes(rFecha)) return false;
      if (submittedDates.includes(rFecha)) return false;
      const d = r.draft_data || {};
      const hasActs = Array.isArray(d.actuaciones) && d.actuaciones.length > 0;
      const hasIngs = Array.isArray(d.ingresos) && d.ingresos.length > 0;
      const hasProgs = Array.isArray(d.programaciones) && d.programaciones.length > 0;
      return Boolean(d.clockIn || hasActs || hasIngs || hasProgs);
    });

    const pendingPreviousDraft = pastOpenRow
      ? {
          id: pastOpenRow.id,
          fecha: getDraftIsoDate(pastOpenRow),
          ...(pastOpenRow.draft_data || {}),
        }
      : null;

    if (existingBitacora) {
      const inDate = parseDateAndTime(existingBitacora.fecha, existingBitacora.hora_entrada);
      const outDate = parseDateAndTime(existingBitacora.fecha, existingBitacora.hora_salida);

      return {
        dayClosed: true,
        clockIn: inDate ? inDate.toISOString() : null,
        clockOut: outDate ? outDate.toISOString() : new Date().toISOString(),
        submittedDates,
        pendingPreviousDraft,
        draft: null
      };
    }

    const userRow = matchingUserRows.find(r => candidateDates.includes(r.fecha));

    if (!userRow || !userRow.draft_data) {
      return { draft: null, submittedDates, pendingPreviousDraft };
    }

    return { draft: userRow.draft_data, ...userRow.draft_data, submittedDates, pendingPreviousDraft };
  });
}

export async function supabaseSaveDraft(draftData: any): Promise<any> {
  const currentUser = localStorage.getItem('rd_user_name') || 'Usuario';
  const cleanCur = currentUser.toLowerCase().trim();
  const localToday = getLocalTodayString();
  const utcToday = new Date().toISOString().split('T')[0];
  const candidateDates = Array.from(new Set([localToday, utcToday]));

  // 1. Si la jornada de hoy ya fue enviada/cerrada, NO sobrescribir ni guardar borrador
  const { data: bitacoraRows } = await supabase
    .from('bitacoras')
    .select('id, user_name, fecha')
    .in('fecha', candidateDates);

  const alreadySubmitted = (bitacoraRows || []).some(b => {
    const u = (b.user_name || '').toLowerCase().trim();
    if (cleanCur.includes('carmen')) return u.includes('carmen');
    if (cleanCur.includes('castillo')) return u.includes('castillo');
    if (cleanCur.includes('mariela')) return u.includes('mariela');
    if (cleanCur.includes('hector')) return u.includes('hector');
    if (cleanCur.includes('oscar')) return u.includes('oscar');
    if (cleanCur.includes('luis')) return u.includes('luis') && !u.includes('carmen') && !u.includes('castillo');
    if (cleanCur.includes('victor')) return u.includes('victor');
    return u === cleanCur;
  });

  if (alreadySubmitted) {
    return { success: true, message: 'Jornada ya cerrada. No se guarda borrador.' };
  }

  // Sanitizar archivos para no enviar dataUrls pesados a la base de datos
  const sanitizedAttachedFiles = Array.isArray(draftData.attachedFiles)
    ? draftData.attachedFiles.map((f: any) => ({
      name: f.name || f.file?.name || 'archivo.pdf',
      size: f.size || f.file?.size || 0,
      type: f.type || f.file?.type || 'application/pdf',
      url: f.url || '',
      note: f.note || '',
      uploaded_at: f.uploaded_at || new Date().toISOString()
    }))
    : [];

  const fullDraftData = {
    ...draftData,
    attachedFiles: sanitizedAttachedFiles,
    user: currentUser,
    user_name: currentUser,
    lastUpdated: draftData.lastUpdated || Date.now()
  };

  const userKeyword = extractBitacoraUserKeyword(currentUser);

  // 2. Buscar si ya existe un borrador de hoy para este empleado (filtrado en el servidor)
  const { data: rows } = await supabase
    .from('bitacora_drafts')
    .select('id, draft_data, fecha')
    .in('fecha', candidateDates)
    .or(`draft_data->>user.ilike.%${userKeyword}%,draft_data->>user_name.ilike.%${userKeyword}%`);

  const existingRow = (rows || []).find(r => matchesBitacoraUserName(r.draft_data?.user || r.draft_data?.user_name, currentUser));

  if (existingRow) {
    // 3. Si ya existe, actualizarlo con los nuevos datos preservando la ubicación si no viene en el nuevo draft
    const isRealLoc = (l?: string | null) => l && typeof l === 'string' && !l.includes('Detectando') && l !== 'N/A' && l.trim() !== '';
    const incomingLoc = fullDraftData.ubicacionEntrada || fullDraftData.ubicacion_entrada;
    const existingLoc = existingRow.draft_data?.ubicacionEntrada || existingRow.draft_data?.ubicacion_entrada;
    const preservedLoc = isRealLoc(incomingLoc) ? incomingLoc : (isRealLoc(existingLoc) ? existingLoc : incomingLoc);

    const mergedDraftData = {
      ...existingRow.draft_data,
      ...fullDraftData,
      ubicacionEntrada: preservedLoc
    };

    const { error: updateError } = await supabase
      .from('bitacora_drafts')
      .update({
        draft_data: mergedDraftData,
        fecha: localToday,
        updated_at: new Date().toISOString()
      })
      .eq('id', existingRow.id);

    if (updateError) {
      console.error('Error actualizando borrador en Supabase:', updateError);
    }
  } else {
    // 4. Si no existe, crear la nueva fila del día
    const { error: insertError } = await supabase
      .from('bitacora_drafts')
      .insert({
        fecha: localToday,
        draft_data: fullDraftData,
        updated_at: new Date().toISOString()
      });

    if (insertError) {
      console.error('Error insertando borrador en Supabase:', insertError);
    }
  }

  invalidateMemCache('all_drafts:');
  return { success: true, message: 'Borrador guardado en la nube' };
}

function mapAllDraftsRows(rows: any[]): any[] {
  return (rows || []).map((d: any) => ({
    draftId: d.id,
    user: d.draft_data?.user || d.draft_data?.user_name || 'Desconocido',
    date: d.fecha,
    updated_at: d.updated_at,
    ...(d.draft_data || {}),
    id: d.id || d.draft_data?.id
  }));
}

export async function supabaseGetAllDrafts(): Promise<any[]> {
  const cached = getCachedValue<any[]>('all_drafts:50', 20000);
  if (cached) return cached;

  return runDeduplicated('all_drafts:50', async () => {
    const { data } = await supabase
      .from('bitacora_drafts')
      .select('id, fecha, draft_data, updated_at')
      .order('updated_at', { ascending: false })
      .limit(50);

    return setCachedValue('all_drafts:50', mapAllDraftsRows(data || []));
  });
}

// -------------------------------------------------------------
// 5. EXPEDIENTES (CON AUTO-FUSIÓN Y PREVENCIÓN DE DUPLICADOS)
// -------------------------------------------------------------
const STORAGE_KEY_EXPEDIENTE_ALIASES = 'rd_expediente_aliases_v1';
const CACHE_KEY_EXPEDIENTE_ALIASES = 'expediente_aliases:map';

function readLocalExpedienteAliases(): Record<string, string> {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EXPEDIENTE_ALIASES);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeLocalExpedienteAliases(map: Record<string, string>) {
  try {
    localStorage.setItem(STORAGE_KEY_EXPEDIENTE_ALIASES, JSON.stringify(map));
  } catch { }
  setCachedValue(CACHE_KEY_EXPEDIENTE_ALIASES, map);
}

function resolveExpedienteAliasTarget(
  aliases: Record<string, string>,
  rawNum?: string | null
): { deleted: boolean; targetNum: string; targetKey: string } {
  let cur = String(rawNum || '').trim();
  let curKey = normalizeExpKey(cur);
  if (!curKey) return { deleted: false, targetNum: cur, targetKey: '' };

  const visited = new Set<string>();
  for (let hop = 0; hop < 6; hop++) {
    if (visited.has(curKey)) break;
    visited.add(curKey);
    const mapped = aliases[curKey];
    if (!mapped) break;
    if (mapped === '__DELETED__') {
      return { deleted: true, targetNum: '', targetKey: '' };
    }
    cur = mapped;
    curKey = normalizeExpKey(mapped);
  }
  return { deleted: false, targetNum: cur, targetKey: curKey };
}

async function supabaseSyncExpedienteAliases(forceRemote = false): Promise<Record<string, string>> {
  const localMap = readLocalExpedienteAliases();
  if (!forceRemote) {
    const cached = getCachedValue<Record<string, string>>(CACHE_KEY_EXPEDIENTE_ALIASES, 60000);
    if (cached) return { ...cached, ...localMap };
  }

  return runDeduplicated(CACHE_KEY_EXPEDIENTE_ALIASES, async () => {
    try {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('contenido')
        .eq('categoria', 'expediente_alias_fusion')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0 && data[0]?.contenido) {
        const parsed = typeof data[0].contenido === 'string'
          ? JSON.parse(data[0].contenido)
          : data[0].contenido;
        if (parsed && typeof parsed === 'object') {
          const merged = { ...parsed, ...localMap };
          writeLocalExpedienteAliases(merged);
          return merged;
        }
      }
    } catch { }
    return localMap;
  });
}

async function supabaseRecordExpedienteAliases(entries: Record<string, string>): Promise<void> {
  const cleanEntries: Record<string, string> = {};
  for (const [k, v] of Object.entries(entries || {})) {
    const nk = normalizeExpKey(k);
    if (!nk || !v) continue;
    cleanEntries[nk] = v;
  }
  if (Object.keys(cleanEntries).length === 0) return;

  const existingMap = await supabaseSyncExpedienteAliases(false).catch(() => readLocalExpedienteAliases());
  const nextMap = { ...existingMap, ...cleanEntries };
  writeLocalExpedienteAliases(nextMap);

  try {
    const { data: rows } = await supabase
      .from('investigaciones_kant')
      .select('id')
      .eq('categoria', 'expediente_alias_fusion')
      .order('created_at', { ascending: false })
      .limit(1);

    if (rows && rows.length > 0) {
      await supabase
        .from('investigaciones_kant')
        .update({
          contenido: JSON.stringify(nextMap),
          titulo: 'REGISTRO-ALIAS-FUSION-EXPEDIENTES',
        })
        .eq('id', rows[0].id);
    } else {
      await supabase.from('investigaciones_kant').insert({
        titulo: 'REGISTRO-ALIAS-FUSION-EXPEDIENTES',
        categoria: 'expediente_alias_fusion',
        autor: localStorage.getItem('rd_user_name') || 'Jefatura',
        contenido: JSON.stringify(nextMap),
        tags: ['expediente_alias_fusion'],
      });
    }
    invalidateMemCache(CACHE_KEY_EXPEDIENTE_ALIASES);
  } catch (err) {
    console.warn('Error sincronizando alias de expedientes:', err);
  }
}

function formatExpedientesFromRaw(expRows: any[], bitList: any[]): { expedientes: any[]; data: any[] } {
  const aliases = readLocalExpedienteAliases();
  const data = (expRows || []).filter((row: any) => {
    const res = resolveExpedienteAliasTarget(aliases, row?.numero);
    return !res.deleted;
  });

  // Salvaguarda proactiva: Si alguna bitácora contiene ingresos de expedientes que no estén en la tabla expedientes, incluirlos
  // Evitar resucitar duplicados absorbidos/eliminados o ingresos cuyo expediente compatible ya existe
  const existingNums = new Set(data.map((e: any) => normalizeExpKey(e.numero)));
  bitList.forEach((b: any) => {
    let bIngs: any[] = [];
    try {
      bIngs = typeof b.ingresos === 'string' ? JSON.parse(b.ingresos) : (b.ingresos || []);
    } catch (err) { bIngs = []; }

    bIngs.forEach((ing: any) => {
      const aliasRes = resolveExpedienteAliasTarget(aliases, ing.numeroExpediente);
      if (aliasRes.deleted) return;
      const targetNumDisplay = aliasRes.targetNum || (ing.numeroExpediente || '').trim();
      const cleanNum = aliasRes.targetKey || normalizeExpKey(targetNumDisplay);
      if (!cleanNum || existingNums.has(cleanNum)) return;

      const ingPartes = (ing.partes || ing.titulo || '').trim();
      const ingTrib = (ing.organismoTribunal || ing.tribunal || '').trim();
      const alreadyHasCompatible =
        !isGenericPartes(ingPartes) &&
        data.some((existing: any) =>
          !isGenericPartes(existing.titulo || existing.cliente) &&
          normalizeExpKey(existing.titulo || existing.cliente) === normalizeExpKey(ingPartes) &&
          areTribunalesEquivalentOrCompatible(existing.tribunal, ingTrib)
        );
      if (alreadyHasCompatible) return;

      existingNums.add(cleanNum);
      data.push({
        id: 'ing-synth-' + (ing.id || Math.random().toString(36).substring(2, 7)),
        numero: targetNumDisplay,
        titulo: ingPartes,
        cliente: ing.cliente || 'Román & Delgado',
        tribunal: ingTrib,
        materia: ing.materia || ing.tipo || 'Judicial',
        abogado_responsable: b.user_name || 'Román & Delgado',
        estado: 'activo',
        created_at: ing.fechaIngreso ? `${ing.fechaIngreso}T08:00:00Z` : (b.fecha ? `${b.fecha}T08:00:00Z` : new Date().toISOString()),
        actuaciones: []
      });
    });
  });

  const initialMockExpedientes = [
    { numero: '57380', fecha: '2026-08-08', act: 'RECIBIDAS COPIAS CERTIFICADAS DE LA HOMOLOGACIÓN', por: 'Dra. Patricia Silva' },
    { numero: '57371', fecha: '2026-08-07', act: 'SOLICITUD DE EMBARGO EJECUTIVO', por: 'Abog. Luis Delgado' },
    { numero: '56748', fecha: '2026-08-06', act: 'SOLICITUD DE SENTENCIA DEFINITIVA', por: 'Dr. Víctor Román' },
    { numero: '12779', fecha: '2026-08-05', act: 'RECIBIDAS COPIAS CERTIFICADAS DE LA SENTENCIA Y EMISIÓN DE OFICIOS AL REGISTRO CIVIL', por: 'Dra. Patricia Silva' },
    { numero: '001113', partes: 'karyl zapata', fecha: '2026-08-09', act: 'SE RETIRARON LOS OFICIOS DIRIGIDOS A SUDEBAN Y AL REGISTRO MERCANTIL', por: 'Abog. Luis Delgado' },
    { numero: '002403', partes: 'nataly feres', fecha: '2026-08-08', act: 'NO HUBO DESPACHO (DESPACHO SUSPENDIDO POR FALTA DE JUEZ APODERADO)', por: 'Asistente Legal' },
    { numero: '001974', partes: 'tulio zambrano', fecha: '2026-08-09', act: 'REALIZADA AUDIENCIA PRELIMINAR DE CONCILIACIÓN', por: 'Dra. Patricia Silva' },
    { numero: '71923', partes: 'laura pompa', fecha: '2026-08-07', act: 'SE RETIRARON LAS COPIAS CERTIFICADAS DE LA SENTENCIA DE SOBRESEIMIENTO', por: 'Dr. Víctor Román' }
  ];

  const normalize = (s: string) => (s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

  const formatted = data.map((e: any) => {
    const numClean = normalize(e.numero);
    const numDigits = (e.numero || '').replace(/\D/g, '');
    const partesClean = normalize(e.titulo || e.cliente || '');

    let acts: any[] = [];
    if (Array.isArray(e.actuaciones) && e.actuaciones.length > 0) {
      acts.push(...e.actuaciones);
    } else if (typeof e.actuaciones === 'string' && e.actuaciones.trim().startsWith('[')) {
      try { acts.push(...JSON.parse(e.actuaciones)); } catch (err) { /* ignore */ }
    }

    // 1. Vincular bitácoras reales (actuaciones e ingresos)
    bitList.forEach((b: any) => {
      let bActs: any[] = [];
      try {
        bActs = typeof b.actuaciones === 'string' ? JSON.parse(b.actuaciones) : (b.actuaciones || []);
      } catch (err) { bActs = []; }

      bActs.forEach((a: any) => {
        const rawActNum = a.numeroAsunto || a.numeroExpediente || '';
        const resolvedAct = resolveExpedienteAliasTarget(aliases, rawActNum);
        if (resolvedAct.deleted) return;
        const aNum = resolvedAct.targetKey || normalize(rawActNum);
        const aDigits = (resolvedAct.targetNum || rawActNum).replace(/\D/g, '');
        const aPartes = normalize(a.partes || a.observaciones || '');

        const isMatch =
          (aNum.length >= 3 && (aNum === numClean || aNum.includes(numClean) || numClean.includes(aNum))) ||
          (aDigits.length >= 3 && (aDigits === numDigits || aDigits.endsWith(numDigits) || numDigits.endsWith(aDigits))) ||
          (partesClean.length >= 6 && aPartes.length >= 6 && (partesClean.includes(aPartes) || aPartes.includes(partesClean)));

        if (isMatch && a.actuacion) {
          acts.push({
            id: 'act-bit-' + (a.id || Math.random().toString(36).substring(2, 7)),
            fecha: b.fecha,
            hora: a.hora || '12:00',
            actuacion: a.actuacion,
            estatusResultante: a.estado || (e.estado || 'EN TRÁMITE').toUpperCase(),
            registradoPor: b.user_name || e.abogado_responsable || 'Empleado'
          });
        }
      });

      let bIngs: any[] = [];
      try {
        bIngs = typeof b.ingresos === 'string' ? JSON.parse(b.ingresos) : (b.ingresos || []);
      } catch (err) { bIngs = []; }

      bIngs.forEach((ing: any) => {
        const rawIngNum = ing.numeroExpediente || '';
        const resolvedIng = resolveExpedienteAliasTarget(aliases, rawIngNum);
        if (resolvedIng.deleted) return;
        const iNum = resolvedIng.targetKey || normalize(rawIngNum);
        const iDigits = (resolvedIng.targetNum || rawIngNum).replace(/\D/g, '');
        const iPartes = normalize(ing.partes || ing.resumen || '');

        const isMatch =
          (iNum.length >= 3 && (iNum === numClean || iNum.includes(numClean) || numClean.includes(iNum))) ||
          (iDigits.length >= 3 && (iDigits === numDigits || iDigits.endsWith(numDigits) || numDigits.endsWith(iDigits))) ||
          (partesClean.length >= 6 && iPartes.length >= 6 && (partesClean.includes(iPartes) || iPartes.includes(partesClean)));

        if (isMatch) {
          acts.push({
            id: 'act-ing-' + (ing.id || Math.random().toString(36).substring(2, 7)),
            fecha: ing.fechaIngreso || b.fecha,
            hora: ing.horaIngreso || '09:00',
            actuacion: 'Ingreso en libro oficial: ' + (ing.resumen || ing.partes || 'Ingreso de expediente'),
            estatusResultante: 'INGRESADO',
            registradoPor: b.user_name || e.abogado_responsable || 'Empleado'
          });
        }
      });
    });

    // 2. Histórico de referencia para expedientes base
    initialMockExpedientes.forEach((m) => {
      const mNum = normalize(m.numero);
      const mPartes = normalize(m.partes || '');
      const isMatch =
        (mNum.length >= 3 && (numClean.includes(mNum) || numDigits.includes(mNum))) ||
        (mPartes.length >= 5 && partesClean.includes(mPartes));

      if (isMatch) {
        acts.push({
          id: 'act-hist-' + Math.random().toString(36).substring(2, 7),
          fecha: m.fecha,
          hora: '10:00',
          actuacion: m.act,
          estatusResultante: (e.estado || 'ACTIVO').toUpperCase(),
          registradoPor: m.por
        });
      }
    });

    // Normalizar etiqueta engañosa en ingresos históricos ya guardados en la base de datos
    acts.forEach((a: any) => {
      if (
        typeof a.actuacion === 'string' &&
        a.actuacion.startsWith('Ingreso en libro oficial:') &&
        (!a.estatusResultante || String(a.estatusResultante).trim().toUpperCase() === 'EN TRÁMITE')
      ) {
        a.estatusResultante = 'INGRESADO';
      }
    });

    // Ordenar actuaciones por fecha descendente (consistente con DetalleExpedienteModal)
    acts.sort(sortHistoryDesc);

    // Eliminar actuaciones duplicadas
    const uniqueActs: any[] = [];
    const seen = new Set<string>();
    acts.forEach((a: any) => {
      const key = `${a.fecha}_${(a.actuacion || '').trim().toLowerCase()}`;
      if (!seen.has(key)) {
        seen.add(key);
        uniqueActs.push(a);
      }
    });

    if (uniqueActs.length === 0) {
      uniqueActs.push({
        id: 'act-' + (e.id || Math.random().toString(36).substring(2, 7)),
        fecha: e.created_at ? e.created_at.split('T')[0] : new Date().toISOString().split('T')[0],
        actuacion: `Registro en sistema: ${e.titulo || e.numero}`,
        estatusResultante: e.estado ? String(e.estado).toUpperCase() : 'INGRESADO',
        registradoPor: e.abogado_responsable || 'Román & Delgado'
      });
    }

    const latestDate = uniqueActs[0]?.fecha || (e.created_at ? e.created_at.split('T')[0] : new Date().toISOString().split('T')[0]);
    const oldestDate = uniqueActs[uniqueActs.length - 1]?.fecha || (e.created_at ? e.created_at.split('T')[0] : new Date().toISOString().split('T')[0]);
    const latestAutor = uniqueActs[0]?.registradoPor || e.abogado_responsable || 'Román & Delgado';

    // Recuperar control procesal desde el registro, caché local o base
    let foundControl = e.controlProcesal || e.control_procesal;
    if (!foundControl) {
      try {
        const cachedRaw = localStorage.getItem('rd_cached_expedientes') || localStorage.getItem('rd_expedientes_list_v1');
        if (cachedRaw) {
          const cachedList = JSON.parse(cachedRaw);
          const cMatch = cachedList.find((c: any) => c.numeroExpediente === e.numero || c.id === e.id);
          if (cMatch?.controlProcesal) foundControl = cMatch.controlProcesal;
        }
      } catch (err) { }
    }

    return {
      id: e.id,
      numeroExpediente: e.numero,
      codigoCorrelativo: e.numero,
      partes: e.titulo || e.cliente || 'Partes no especificadas',
      cliente: e.cliente || 'Román & Delgado',
      juzgado: e.tribunal || 'Tribunal no especificado',
      tribunal: e.tribunal || 'Tribunal no especificado',
      materia: e.materia || 'Civil/Mercantil',
      procedimiento: e.materia || 'General',
      estatusActual: (e.estado || 'EN TRÁMITE').toUpperCase(),
      estado: e.estado || 'activo',
      sede: 'Valencia',
      usuario: latestAutor,
      responsableAsignado: latestAutor,
      fechaRegistro: oldestDate,
      ultimaActualizacion: latestDate,
      actuaciones: uniqueActs,
      controlProcesal: foundControl
    };
  });

  const consolidated = autoConsolidateExactDuplicates(formatted);

  // Orden estricto del más nuevo al más viejo
  consolidated.sort((a: any, b: any) => {
    const dateA = a.actuaciones[0]?.fecha || a.ultimaActualizacion || a.fechaRegistro || '';
    const dateB = b.actuaciones[0]?.fecha || b.ultimaActualizacion || b.fechaRegistro || '';
    const diff = parseDateSafe(dateB) - parseDateSafe(dateA);
    return diff !== 0 ? diff : String(dateB).localeCompare(String(dateA));
  });

  return { expedientes: consolidated, data: consolidated };
}

export async function supabaseGetExpedientes(): Promise<any> {
  const cached = getCachedValue<any>('expedientes:all', 60000);
  if (cached) return cached;

  return runDeduplicated('expedientes:all', async () => {
    const [expRes, bitRes] = await Promise.all([
      supabase
        .from('expedientes')
        .select('*')
        .order('created_at', { ascending: false }),
      supabase
        .from('bitacoras')
        .select('id,fecha,user_name,actuaciones,ingresos')
        .order('fecha', { ascending: false })
        .limit(120),
      supabaseSyncExpedienteAliases().catch(() => ({})),
    ]);

    if (expRes.error) {
      console.error('Error obteniendo expedientes de Supabase:', expRes.error);
      return { expedientes: [], data: [] };
    }

    const result = formatExpedientesFromRaw(expRes.data || [], bitRes.data || []);
    return setCachedValue('expedientes:all', result);
  });
}

export async function supabaseSaveExpedientes(payload: any): Promise<any> {
  const list = payload.expedientes || (Array.isArray(payload) ? payload : [payload]);
  const aliases = await supabaseSyncExpedienteAliases(false).catch(() => readLocalExpedienteAliases());

  for (const exp of list) {
    if (exp.numeroExpediente || exp.numero) {
      const rawNum = (exp.numeroExpediente || exp.numero || '').trim();
      const aliasTarget = resolveExpedienteAliasTarget(aliases, rawNum);
      let num = aliasTarget.deleted ? rawNum : (aliasTarget.targetNum || rawNum);

      const titulo = (exp.partes || exp.titulo || '').trim();
      const tribunal = (exp.organismoTribunal || exp.tribunal || exp.juzgado || '').trim();
      const incomingActs = Array.isArray(exp.actuaciones)
        ? exp.actuaciones
        : (typeof exp.actuaciones === 'string' && exp.actuaciones.trim().startsWith('[')
          ? (() => { try { return JSON.parse(exp.actuaciones); } catch { return []; } })()
          : []);

      let matchedExistingRow: any = null;
      const { data: exactRows } = await supabase
        .from('expedientes')
        .select('id,numero,titulo,cliente,tribunal,materia,abogado_responsable,estado,actuaciones')
        .eq('numero', num)
        .limit(1);

      if (Array.isArray(exactRows) && exactRows.length > 0) {
        matchedExistingRow = exactRows[0];
      } else if (isAutoInternalExpNumber(num) && !isGenericPartes(titulo)) {
        // Evitar crear un nuevo código RD-... duplicado si ya existe un caso exacto para esas partes + tribunal
        const { data: samePartesRows } = await supabase
          .from('expedientes')
          .select('id,numero,titulo,cliente,tribunal,materia,abogado_responsable,estado,actuaciones')
          .ilike('titulo', `%${titulo.slice(0, 60)}%`)
          .limit(15);

        const targetPartesKey = normalizeExpKey(titulo);
        const compatible = (samePartesRows || []).find((r: any) =>
          normalizeExpKey(r.titulo) === targetPartesKey &&
          areTribunalesEquivalentOrCompatible(r.tribunal, tribunal)
        );
        if (compatible?.numero) {
          matchedExistingRow = compatible;
          await supabaseRecordExpedienteAliases({ [normalizeExpKey(rawNum)]: compatible.numero });
          num = compatible.numero;
        }
      }

      const existingActs = Array.isArray(matchedExistingRow?.actuaciones)
        ? matchedExistingRow.actuaciones
        : (typeof matchedExistingRow?.actuaciones === 'string' && matchedExistingRow.actuaciones.trim().startsWith('[')
          ? (() => { try { return JSON.parse(matchedExistingRow.actuaciones); } catch { return []; } })()
          : []);

      const mergedActs = dedupeActuacionesList([...existingActs, ...incomingActs]);
      const resolvedTribunal =
        !isGenericTribunal(matchedExistingRow?.tribunal) && isGenericTribunal(tribunal)
          ? matchedExistingRow.tribunal
          : (tribunal || matchedExistingRow?.tribunal || '');

      const insertData: any = {
        numero: num,
        titulo: titulo || matchedExistingRow?.titulo || '',
        cliente: exp.cliente || matchedExistingRow?.cliente || '',
        tribunal: resolvedTribunal,
        materia: exp.materia || exp.procedimiento || exp.tipo || matchedExistingRow?.materia || 'Judicial',
        abogado_responsable: exp.usuario || exp.abogado_responsable || matchedExistingRow?.abogado_responsable || localStorage.getItem('rd_user_name') || '',
        estado: exp.estado || matchedExistingRow?.estado || 'activo'
      };
      if (mergedActs.length > 0) {
        insertData.actuaciones = JSON.stringify(mergedActs);
      } else if (exp.actuaciones) {
        insertData.actuaciones = typeof exp.actuaciones === 'string' ? exp.actuaciones : JSON.stringify(exp.actuaciones);
      }
      const { error } = await supabase.from('expedientes').upsert(insertData, { onConflict: 'numero' });
      if (error) {
        console.error('Error upserting expediente:', error);
      }
    }
  }

  invalidateMemCache('expedientes:');
  return { success: true, message: 'Expedientes actualizados' };
}

export async function supabaseMergeExpedientes(params: {
  canonical: any;
  sources: any[];
  preferredPrincipalKey?: string;
}): Promise<{ success: boolean; merged?: any; error?: string }> {
  const allGroup = [params.canonical, ...(params.sources || [])].filter(Boolean);
  if (allGroup.length < 2) {
    return { success: false, error: 'Se requieren al menos 2 expedientes para fusionar.' };
  }

  const { canonical, absorbedNumeros, absorbedIds } = mergeExpedientesGroup(
    allGroup,
    params.preferredPrincipalKey || params.canonical?.id || params.canonical?.numeroExpediente
  );
  const canonicalNum = String(canonical.numeroExpediente || canonical.numero || '').trim();
  if (!canonicalNum) {
    return { success: false, error: 'El expediente principal debe tener un número válido.' };
  }

  const insertData: any = {
    numero: canonicalNum,
    titulo: String(canonical.partes || canonical.titulo || '').trim(),
    cliente: canonical.cliente || '',
    tribunal: String(canonical.tribunal || canonical.juzgado || '').trim(),
    materia: canonical.materia || canonical.procedimiento || 'Judicial',
    abogado_responsable: canonical.responsableAsignado || canonical.usuario || localStorage.getItem('rd_user_name') || '',
    estado: canonical.estado || 'activo',
    actuaciones: JSON.stringify(Array.isArray(canonical.actuaciones) ? canonical.actuaciones : []),
  };

  const { error: upsertErr } = await supabase
    .from('expedientes')
    .upsert(insertData, { onConflict: 'numero' });
  if (upsertErr) {
    return { success: false, error: upsertErr.message || 'No se pudo guardar el expediente fusionado.' };
  }

  const aliasUpdates: Record<string, string> = {};
  for (const numAlias of absorbedNumeros) {
    const clean = String(numAlias || '').trim();
    if (!clean || normalizeExpKey(clean) === normalizeExpKey(canonicalNum)) continue;
    aliasUpdates[normalizeExpKey(clean)] = canonicalNum;
    await supabase.from('expedientes').delete().eq('numero', clean);
  }

  for (const srcId of absorbedIds) {
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(srcId)) {
      await supabase.from('expedientes').delete().eq('id', srcId);
    }
  }

  await supabaseRecordExpedienteAliases(aliasUpdates);
  invalidateMemCache('expedientes:');
  return {
    success: true,
    merged: {
      ...canonical,
      mergedPendingSources: [],
    },
  };
}

export async function supabaseDeleteExpediente(targetOrData: any): Promise<any> {
  if (!targetOrData) return { success: false, error: 'No identifier provided' };

  let id: string | undefined;
  let numero: string | undefined;

  if (typeof targetOrData === 'string') {
    const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetOrData);
    if (isUuid) {
      id = targetOrData;
    } else {
      numero = targetOrData;
    }
  } else if (typeof targetOrData === 'object') {
    numero = targetOrData.numero || targetOrData.numeroExpediente || targetOrData.codigoCorrelativo;
    if (targetOrData.id) {
      const isUuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(targetOrData.id);
      if (isUuid) {
        id = targetOrData.id;
      } else if (!numero) {
        numero = targetOrData.id;
      }
    }
  }

  let deletedCount = 0;
  let lastError: any = null;

  // 1. Eliminar por número oficial si está presente
  if (numero) {
    const res = await supabase.from('expedientes').delete().eq('numero', numero);
    if (res.error) {
      lastError = res.error;
    } else {
      deletedCount++;
    }
  }

  // 2. Eliminar por UUID si está presente
  if (id) {
    const res = await supabase.from('expedientes').delete().eq('id', id);
    if (res.error) {
      lastError = res.error;
    } else {
      deletedCount++;
    }
  }

  if (lastError && deletedCount === 0) {
    console.error('Error eliminando expediente en Supabase:', lastError);
    return { success: false, error: lastError };
  }

  if (numero) {
    await supabaseRecordExpedienteAliases({ [normalizeExpKey(numero)]: '__DELETED__' });
  }

  invalidateMemCache('expedientes:');
  return { success: true, message: 'Expediente eliminado con éxito' };
}

// -------------------------------------------------------------
// 6. GASTOS Y REEMBOLSOS
// -------------------------------------------------------------
export async function supabaseGetGastos(): Promise<any[]> {
  const cached = getCachedValue<any[]>('gastos:all', 60000);
  if (cached) return cached;

  return runDeduplicated('gastos:all', async () => {
    const { data, error } = await supabase
      .from('gastos')
      .select('id, empleado_id, empleado_nombre, expediente_numero, concepto, monto, moneda, fecha, comprobante_url, estado, motivo_rechazo, created_at, titulo, periodo, fecha_inicio, fecha_fin, tasa_bcv, items, total_usd, total_ves, comentarios_jefatura')
      .order('created_at', { ascending: false })
      .limit(80);

    if (error) return [];

    const mapped = (data || []).map((g: any) => {
      const rawStatus = (g.estado || 'pendiente').toLowerCase();
      const estatus: 'Pendiente' | 'Pagado' | 'Rechazado' =
        rawStatus.includes('paga') ? 'Pagado' :
          (rawStatus.includes('recha') ? 'Rechazado' : 'Pendiente');

      const totalUsd = Number(g.total_usd || g.monto) || 0;
      const liveTasa = typeof window !== 'undefined' ? (Number(localStorage.getItem('rd_bcv_usd')) || 877.90) : 877.90;
      const tasaBcv = Number(g.tasa_bcv) || liveTasa;
      const totalVes = Number(g.total_ves) || (totalUsd * tasaBcv);
      const items = Array.isArray(g.items) && g.items.length > 0
        ? g.items
        : [{
          id: `item_${g.id}`,
          tramiteExpediente: g.expediente_numero || '',
          categoria: 'Taxis / Traslados',
          descripcion: g.concepto || 'Gasto operativo',
          moneda: g.moneda || 'USD',
          monto: totalUsd,
          montoUsd: totalUsd,
          montoVes: totalVes,
          comprobanteUrl: g.comprobante_url || undefined,
          fechaGasto: g.fecha || new Date().toISOString().split('T')[0]
        }];

      return {
        id: g.id,
        titulo: g.titulo || `Gastos - ${g.fecha || ''} - ${g.empleado_nombre || 'carmen luisa'}`,
        empleado: g.empleado_nombre || 'carmen luisa',
        empleadoEmail: g.empleado_email || 'abgcarmendelgado.990@gmail.com',
        fechaCreacion: g.fecha || new Date().toISOString().split('T')[0],
        periodo: g.periodo || 'Semanal',
        fechaInicio: g.fecha_inicio || g.fecha,
        fechaFin: g.fecha_fin || g.fecha,
        tasaBcv,
        items,
        totalUsd,
        totalVes,
        estatus,
        fechaPago: g.fecha_pago || '',
        metodoPago: g.metodo_pago || 'Pago Móvil',
        referenciaPago: g.referencia_pago || '',
        comentariosJefatura: g.comentarios_jefatura || g.motivo_rechazo || '',
        pagadoPor: g.pagado_por || '',
        createdAt: g.created_at,
        updatedAt: g.updated_at || g.created_at
      };
    })
      .sort((a: any, b: any) => {
        // 1. Fecha del período o comprobante más reciente primero
        const dateA = a.fechaFin || a.fechaInicio || a.fechaCreacion || '';
        const dateB = b.fechaFin || b.fechaInicio || b.fechaCreacion || '';
        if (dateA !== dateB) return dateB.localeCompare(dateA);

        // 2. Si tienen la misma fecha de fin/período, desempatar por fecha de creación ISO
        const createdA = a.createdAt || '';
        const createdB = b.createdAt || '';
        if (createdA !== createdB) return createdB.localeCompare(createdA);

        // 3. Desempate final por ID descendente
        return String(b.id || '').localeCompare(String(a.id || ''));
      });

    return setCachedValue('gastos:all', mapped);
  });
}

export async function supabaseSaveGasto(payload: any): Promise<any> {
  const currentUser = localStorage.getItem('rd_user_name') || 'Usuario';
  const totalUsd = Number(payload.totalUsd ?? payload.total_usd ?? payload.monto) || 0;
  const liveTasa = typeof window !== 'undefined' ? (Number(localStorage.getItem('rd_bcv_usd')) || 877.90) : 877.90;
  const tasaBcv = Number(payload.tasaBcv ?? payload.tasa_bcv) || liveTasa;
  const totalVes = Number(payload.totalVes ?? payload.total_ves) || (totalUsd * tasaBcv);

  // Validación estricta: No permitir guardar relaciones en $0.00
  if (totalUsd <= 0) {
    throw new Error('El monto total de la relación de gastos debe ser mayor a 0$.');
  }

  const rawItems = Array.isArray(payload.items) ? payload.items : [];
  const items = await Promise.all(rawItems.map(async (item: any, idx: number) => {
    let compUrl = item.comprobanteUrl || '';
    let compB64 = item.comprobanteBase64 || '';
    if (compB64 && compB64.startsWith('data:')) {
      const uploadedUrl = await offloadBase64DataUrl('comprobantes', compB64, `gasto_${idx + 1}`);
      if (uploadedUrl) {
        compUrl = uploadedUrl;
        compB64 = '';
      }
    }
    return {
      id: item.id || `item_${idx + 1}`,
      tramiteExpediente: item.tramiteExpediente || '',
      categoria: item.categoria || 'Otro',
      descripcion: item.descripcion || '',
      moneda: item.moneda || 'USD',
      monto: Number(item.monto ?? item.montoUsd) || 0,
      montoUsd: Number(item.montoUsd ?? item.monto) || 0,
      montoVes: Number(item.montoVes) || 0,
      comprobanteUrl: compUrl,
      comprobanteBase64: compB64,
      comprobanteName: item.comprobanteName || '',
      fechaGasto: item.fechaGasto || payload.fechaInicio || new Date().toISOString().split('T')[0]
    };
  }));

  const gastoData = {
    empleado_nombre: payload.empleado || payload.empleado_nombre || currentUser,
    titulo: payload.titulo || `Gastos - ${payload.fechaInicio || ''} - ${payload.empleado || currentUser}`,
    periodo: payload.periodo || 'Semanal',
    fecha_inicio: payload.fechaInicio || payload.fecha_inicio || payload.fecha || new Date().toISOString().split('T')[0],
    fecha_fin: payload.fechaFin || payload.fecha_fin || payload.fecha || new Date().toISOString().split('T')[0],
    tasa_bcv: tasaBcv,
    total_usd: totalUsd,
    total_ves: totalVes,
    monto: totalUsd,
    moneda: 'USD',
    fecha: payload.fechaInicio || payload.fecha || new Date().toISOString().split('T')[0],
    estado: payload.estatus ? payload.estatus.toLowerCase() : 'pendiente',
    items: items,
    concepto: payload.titulo || (items[0]?.descripcion || 'Relación de gastos'),
    comprobante_url: items.find((i: any) => i.comprobanteUrl || i.comprobanteBase64)?.comprobanteUrl || ''
  };

  // Si trae ID existente válido (UUID), actualizar en lugar de duplicar
  if (payload.id && typeof payload.id === 'string' && payload.id.length > 10) {
    const { data, error } = await supabase
      .from('gastos')
      .update(gastoData)
      .eq('id', payload.id)
      .select()
      .single();
    if (error) throw new Error(error.message);
    invalidateMemCache('gastos:');
    return { success: true, gasto: data };
  }

  const { data, error } = await supabase.from('gastos').insert(gastoData).select().single();
  if (error) throw new Error(error.message);
  invalidateMemCache('gastos:');
  return { success: true, gasto: data };
}

export async function supabasePagarGasto(id: string, pagado_por?: string): Promise<any> {
  const user = pagado_por || localStorage.getItem('rd_user_name') || 'Jefatura';
  const { error } = await supabase
    .from('gastos')
    .update({
      estado: 'pagado',
      fecha_pago: new Date().toISOString(),
      pagado_por: user
    })
    .eq('id', id);

  if (error) throw new Error(error.message);
  invalidateMemCache('gastos:');
  return { success: true, message: 'Gasto marcado como pagado' };
}

export async function supabaseRechazarGasto(id: string, motivo: string): Promise<any> {
  const { error } = await supabase
    .from('gastos')
    .update({
      estado: 'rechazado',
      motivo_rechazo: motivo
    })
    .eq('id', id);

  if (error) throw new Error(error.message);
  invalidateMemCache('gastos:');
  return { success: true, message: 'Gasto rechazado' };
}

export async function supabaseEliminarGasto(id: string): Promise<any> {
  const { error } = await supabase.from('gastos').delete().eq('id', id);
  if (error) throw new Error(error.message);
  invalidateMemCache('gastos:');
  return { success: true, message: 'Gasto eliminado' };
}

// -------------------------------------------------------------
// 7. INVESTIGACIONES KANT
// -------------------------------------------------------------
export async function supabaseGetInvestigaciones(): Promise<any[]> {
  const cached = getCachedValue<any[]>('investigaciones:all', 60000);
  if (cached) return cached;

  return runDeduplicated('investigaciones:all', async () => {
    const { data, error } = await supabase
      .from('investigaciones_kant')
      .select('id, titulo, categoria, contenido, autor, tags, created_at, archivos_url')
      .not('categoria', 'in', '("recibo_nomina","notificacion_empleado","recibo_honorario","correlativo_honorario","requisicion_pago","correlativo_requisicion","system_users_directory","system_deleted_users_history","nomina_plantilla","cliente_fijo","constancia_laboral","evento_agenda","expediente_alias_fusion")')
      .order('created_at', { ascending: false })
      .limit(30);

    if (error) return [];
    return setCachedValue('investigaciones:all', data || []);
  });
}

export async function supabaseSaveInvestigacion(payload: any): Promise<any> {
  const currentUser = localStorage.getItem('rd_user_name') || 'Usuario';
  const newInv = {
    titulo: payload.titulo || 'Nueva investigación',
    categoria: payload.categoria || 'General',
    contenido: payload.contenido || '',
    autor: payload.autor || currentUser,
    tags: Array.isArray(payload.tags) ? payload.tags : (payload.tags ? [payload.tags] : []),
    archivos_url: payload.archivos_url || []
  };

  const { data, error } = await supabase.from('investigaciones_kant').insert(newInv).select().single();
  if (error) throw new Error(error.message);
  invalidateMemCache('investigaciones:');
  return { success: true, data };
}

export async function supabaseDeleteInvestigacion(id: string): Promise<any> {
  const { error } = await supabase.from('investigaciones_kant').delete().eq('id', id);
  if (error) throw new Error(error.message);
  invalidateMemCache('investigaciones:');
  return { success: true };
}

// -------------------------------------------------------------
// 8. CHAT EN VIVO Y MENSAJERÍA (DIRECTORIO Y SUPRESIÓN COMPLETA)
// -------------------------------------------------------------
function mapChatRows(data: any[]): any[] {
  return (data || []).slice().reverse().map((m: any) => ({
    id: m.id,
    author: m.sender_name || 'Usuario',
    recipient: m.recipient_name || '',
    mensaje: m.mensaje || '',
    time: formatTime12h(new Date(m.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })),
    created_at: m.created_at,
    fecha: new Date(m.created_at).toISOString().split('T')[0],
    fecha_timestamp: m.created_at ? Math.floor(new Date(m.created_at).getTime() / 1000) : undefined,
    leido: m.leido === true,
    leido_por_jefe: m.leido === true,
    leido_por_empleado: m.leido === true,
    file_url: m.adjunto_url
  }));
}

export async function supabaseGetChatMessages(contact?: string, user?: string): Promise<any[]> {
  const currentUser = normalizeName(user || localStorage.getItem('rd_user_name') || '');
  const targetContact = normalizeName(contact || '');

  let msgs = getCachedValue<any[]>('chat_messages:raw250', 8000);
  if (!msgs) {
    msgs = await runDeduplicated('chat_messages:raw250', async () => {
      const { data, error } = await supabase
        .from('chat_messages')
        .select('id, sender_name, recipient_name, mensaje, adjunto_url, leido, created_at')
        .order('created_at', { ascending: false })
        .limit(250);

      if (error) return [];
      return setCachedValue('chat_messages:raw250', mapChatRows(data || []));
    });
  }

  if (!targetContact) return msgs;

  const isBossCur = checkIsJefatura(currentUser);
  let deletedUsers: DeletedSystemUser[] = [];
  try {
    deletedUsers = await supabaseGetDeletedUsers();
  } catch (e) { }

  const isTargetDeleted =
    targetContact.includes('carmen') ||
    deletedUsers.some(d => {
      const u = normalizeName(d.username || '');
      const f = normalizeName(d.fullName || '');
      return (u && (targetContact.includes(u) || u.includes(targetContact))) ||
        (f && (targetContact.includes(f) || f.includes(targetContact)));
    });

  // Para cuentas dadas de baja vistas por Jefatura, asegurar recuperación de mensajes históricos aunque sean antiguos
  if (isBossCur && isTargetDeleted) {
    const searchToken = targetContact.includes('carmen')
      ? 'carmen'
      : (targetContact.split(/\s+/).find(t => t.length >= 3) || targetContact);
    const archivedKey = `chat_messages:archived:${searchToken}`;
    let archivedMsgs = getCachedValue<any[]>(archivedKey, 15000);
    if (!archivedMsgs) {
      archivedMsgs = await runDeduplicated(archivedKey, async () => {
        const { data, error } = await supabase
          .from('chat_messages')
          .select('id, sender_name, recipient_name, mensaje, adjunto_url, leido, created_at')
          .or(`sender_name.ilike.%${searchToken}%,recipient_name.ilike.%${searchToken}%`)
          .order('created_at', { ascending: false })
          .limit(120);
        if (error) return [];
        return setCachedValue(archivedKey, mapChatRows(data || []));
      });
    }

    const combined = [...(archivedMsgs || []), ...msgs]
      .filter((msg, idx, self) => msg && msg.id && idx === self.findIndex(t => t.id === msg.id));

    return combined.filter((m: any) => {
      const a = normalizeName(m.author);
      const r = normalizeName(m.recipient);
      const matchTargetAuthor = a.includes(searchToken) || a.includes(targetContact) || targetContact.includes(a);
      const matchTargetRecipient = r.includes(searchToken) || r.includes(targetContact) || targetContact.includes(r);
      return matchTargetAuthor || matchTargetRecipient;
    });
  }

  // Filtrar estrictamente para el chat entre currentUser y targetContact con normalización de acentos
  return msgs.filter((m: any) => {
    const a = normalizeName(m.author);
    const r = normalizeName(m.recipient);

    const fromCurrentToTarget =
      (a.includes(currentUser) || currentUser.includes(a)) &&
      (r.includes(targetContact) || targetContact.includes(r) || (checkIsJefatura(targetContact) && r.includes('jefatura')));

    const fromTargetToCurrent =
      (a.includes(targetContact) || targetContact.includes(a)) &&
      (r.includes(currentUser) || currentUser.includes(r) || !r || (checkIsJefatura(currentUser) && r.includes('jefatura')));

    return fromCurrentToTarget || fromTargetToCurrent;
  });
}

export async function supabaseGetChatConversations(paramUser?: string): Promise<any[]> {
  const currentUser = (paramUser || localStorage.getItem('rd_user_name') || 'Usuario').trim();
  const currentLower = normalizeName(currentUser);
  const convCacheKey = `chat_convs:${currentLower}`;
  const cachedConvs = getCachedValue<any[]>(convCacheKey, 30000);
  if (cachedConvs) return cachedConvs;

  return runDeduplicated(convCacheKey, async () => {
    const isBossU = checkIsJefatura(currentUser);

    // 1. Obtener lista de usuarios dados de baja para excluir estrictamente del chat
    let deletedUsers: DeletedSystemUser[] = [];
    try {
      deletedUsers = await supabaseGetDeletedUsers();
    } catch (e) { }

    const isDeletedContact = (name: string) => {
      const n = normalizeName(name);
      return deletedUsers.some(d => {
        const u = normalizeName(d.username || '');
        const f = normalizeName(d.fullName || '');
        const e = normalizeName(d.email || '');
        return (u && (n === u || n.includes(u) || u.includes(n))) ||
          (f && (n === f || n.includes(f) || f.includes(n))) ||
          (e && n.includes(e));
      });
    };

    const canonicalContacts = [
      { full_name: 'Luis Delgado', role: 'jefatura' },
      { full_name: 'Victor Roman', role: 'jefatura' },
      { full_name: 'Mariela Isabel', role: 'empleado' },
      { full_name: 'Hector', role: 'empleado' },
      { full_name: 'Luis Alejandro Castillo García', role: 'empleado' },
      { full_name: 'oscarpc20', role: 'empleado' }
    ];

    // 2. Obtener perfiles de usuarios con caché de 2 minutos
    let profiles = getCachedValue<any[]>('profiles:all', 120000);
    if (!profiles) {
      profiles = await runDeduplicated('profiles:all', async () => {
        const { data } = await supabase.from('profiles').select('id, full_name, role, email');
        return setCachedValue('profiles:all', data || []);
      });
    }

    const contactsMap = new Map<string, { full_name: string; role: string }>();
    canonicalContacts.forEach(c => {
      if (!isDeletedContact(c.full_name)) {
        contactsMap.set(normalizeName(c.full_name), c);
      }
    });

    if (profiles && profiles.length > 0) {
      for (const p of profiles) {
        const name = (p.full_name || p.email || '').trim();
        const nLower = normalizeName(name);
        if (isDeletedContact(name)) continue;

        if (nLower.includes('castillo')) contactsMap.set('luis alejandro castillo garcia', { full_name: 'Luis Alejandro Castillo García', role: 'empleado' });
        else if (nLower.includes('luis') && !nLower.includes('carmen')) contactsMap.set('luis delgado', { full_name: 'Luis Delgado', role: 'jefatura' });
        else if (nLower.includes('victor') || nLower.includes('roman')) contactsMap.set('victor roman', { full_name: 'Victor Roman', role: 'jefatura' });
        else if (nLower.includes('mariela')) contactsMap.set('mariela isabel', { full_name: 'Mariela Isabel', role: 'empleado' });
        else if (nLower.includes('hector')) contactsMap.set('hector', { full_name: 'Hector', role: 'empleado' });
        else if (nLower.includes('oscar')) contactsMap.set('oscarpc20', { full_name: 'oscarpc20', role: 'empleado' });
      }
    }

    const contactsList = Array.from(contactsMap.values()).filter(c => !isDeletedContact(c.full_name));

    // 3. Reutilizar mensajes recientes cacheados o consultar
    let allMsgsRaw = getCachedValue<any[]>('chat_messages:raw250', 10000);
    let allMsgs: any[] = [];
    if (allMsgsRaw) {
      allMsgs = allMsgsRaw
        .map((m: any) => ({
          id: m.id,
          sender_name: m.author,
          recipient_name: m.recipient,
          mensaje: m.mensaje,
          leido: m.leido,
          created_at: m.created_at,
        }))
        .reverse();
    } else {
      const { data: messages } = await supabase
        .from('chat_messages')
        .select('id, sender_name, recipient_name, mensaje, leido, created_at')
        .order('created_at', { ascending: false })
        .limit(250);
      allMsgs = messages || [];
      setCachedValue('chat_messages:raw250', mapChatRows(allMsgs));
    }

    const conversations: any[] = [];

    for (const c of contactsList) {
      const contactName = c.full_name;
      const cLower = normalizeName(contactName);
      const isBossC = c.role === 'jefatura' || checkIsJefatura(contactName);

      if (cLower.includes(currentLower) || currentLower.includes(cLower)) {
        continue;
      }
      if (!isBossU && !isBossC) {
        continue;
      }

      const relMsgs = allMsgs.filter((m: any) => {
        const a = normalizeName(m.sender_name);
        const r = normalizeName(m.recipient_name);
        const toBossAlias = r.includes('jefatura') && (isBossU || isBossC);
        return (
          ((a.includes(currentLower) || currentLower.includes(a)) && (r.includes(cLower) || cLower.includes(r) || (isBossC && toBossAlias))) ||
          ((a.includes(cLower) || cLower.includes(a)) && (r.includes(currentLower) || currentLower.includes(r) || (isBossU && toBossAlias)))
        );
      });

      const lastMsg = relMsgs[0];
      const unreadCount = relMsgs.filter((m: any) => {
        const a = normalizeName(m.sender_name);
        const r = normalizeName(m.recipient_name);
        const forThisBoss = r.includes(currentLower) || currentLower.includes(r) || (isBossU && r.includes('jefatura'));
        return (a.includes(cLower) || cLower.includes(a)) && forThisBoss && !m.leido;
      }).length;

      conversations.push({
        employee: contactName,
        role: isBossC ? 'Socio Director / Jefatura' : 'Abogado / Empleado',
        unreadCountJefe: !isBossC ? unreadCount : 0,
        unreadCountEmpleado: isBossC ? unreadCount : 0,
        lastMessage: lastMsg ? lastMsg.mensaje : 'Sin mensajes aún',
        lastMessageTime: lastMsg ? formatTime12h(new Date(lastMsg.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })) : '',
        lastMessageIsMe: lastMsg ? normalizeName(lastMsg.sender_name).includes(currentLower) : false,
        totalMessages: relMsgs.length
      });
    }

    // 4. Solo para Jefatura: adjuntar conversaciones históricas de personal dado de baja real (p.ej. Carmen Luisa),
    // omitiendo duplicados de usuarios que siguen activos en el directorio (p.ej. Luis Castillo duplicado).
    if (isBossU) {
      const activeNamesNorm = contactsList.map(c => normalizeName(c.full_name));
      const isDuplicateOfActiveUser = (u: string, f: string) => {
        const combined = `${u} ${f}`.trim();
        const words = combined.split(/\s+/).filter(w => w.length >= 5 && w !== 'luis' && w !== 'delgado');
        return activeNamesNorm.some(activeName => {
          if (u && (activeName === u || activeName.includes(u))) return true;
          if (f && (activeName === f || activeName.includes(f))) return true;
          const activeWords = activeName.split(/\s+/).filter(w => w.length >= 6 && w !== 'delgado');
          return words.some(w => activeName.includes(w)) || activeWords.some(w => combined.includes(w));
        });
      };

      const archivedMap = new Map<string, { displayName: string; tokens: string[]; forceShow?: boolean }>();
      archivedMap.set('carmen', { displayName: 'Carmen Luisa', tokens: ['carmen'], forceShow: true });

      for (const d of deletedUsers) {
        if (d.role === 'jefatura') continue;
        const dUser = normalizeName(d.username || '');
        const dFull = normalizeName(d.fullName || '');
        const dEmail = normalizeName(d.email || '');
        if (dUser.includes('carmen') || dFull.includes('carmen') || dEmail.includes('carmen')) {
          continue;
        }
        const key = dUser || dFull;
        if (!key || key === 'contador' || isDuplicateOfActiveUser(dUser, dFull)) continue;
        archivedMap.set(key, {
          displayName: d.fullName || d.username,
          tokens: Array.from(new Set([dUser, dFull].filter(t => t && t !== 'luis')))
        });
      }

      for (const [archKey, archInfo] of archivedMap.entries()) {
        if (archInfo.tokens.length === 0) continue;
        let relMsgs = allMsgs.filter((m: any) => {
          const a = normalizeName(m.sender_name);
          const r = normalizeName(m.recipient_name);
          return archInfo.tokens.some(tok => a.includes(tok) || r.includes(tok));
        });

        if (relMsgs.length === 0) {
          const searchTok = archInfo.tokens[0] || archKey;
          const { data: olderRows } = await supabase
            .from('chat_messages')
            .select('id, sender_name, recipient_name, mensaje, leido, created_at')
            .or(`sender_name.ilike.%${searchTok}%,recipient_name.ilike.%${searchTok}%`)
            .order('created_at', { ascending: false })
            .limit(20);
          if (Array.isArray(olderRows) && olderRows.length > 0) {
            relMsgs = olderRows;
          }
        }

        if (relMsgs.length > 0 || archInfo.forceShow) {
          const lastMsg = relMsgs[0];
          conversations.push({
            employee: archInfo.displayName,
            role: 'Ex-empleado • Historial (Baja)',
            isArchived: true,
            unreadCountJefe: 0,
            unreadCountEmpleado: 0,
            lastMessage: lastMsg ? lastMsg.mensaje : 'Historial de conversaciones',
            lastMessageTime: lastMsg ? formatTime12h(new Date(lastMsg.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })) : '',
            lastMessageIsMe: lastMsg ? normalizeName(lastMsg.sender_name).includes(currentLower) : false,
            totalMessages: relMsgs.length
          });
        }
      }
    }

    return setCachedValue(convCacheKey, conversations);
  });
}

export async function supabaseSendChatMessage(payload: any): Promise<any> {
  const currentUser = localStorage.getItem('rd_user_name') || 'Usuario';
  const isUuid = payload.id && typeof payload.id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(payload.id);

  const newMsg: Record<string, any> = {
    sender_name: payload.author || currentUser,
    recipient_name: payload.recipient || payload.contact || 'jefatura',
    mensaje: payload.mensaje || '',
    adjunto_url: payload.file_url || null,
    leido: false
  };

  if (isUuid) {
    newMsg.id = payload.id;
  }

  const { data, error } = await supabase.from('chat_messages').insert(newMsg).select().single();
  if (error) {
    console.error('Error enviando mensaje a Supabase:', error);
    throw new Error(error.message);
  }
  invalidateMemCache('chat_messages:');
  invalidateMemCache('chat_convs:');

  return {
    success: true,
    message: 'Mensaje enviado',
    msg: {
      id: data.id,
      author: data.sender_name,
      recipient: data.recipient_name,
      mensaje: data.mensaje,
      time: formatTime12h(new Date(data.created_at).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: true })),
      created_at: data.created_at,
      fecha: new Date(data.created_at).toISOString().split('T')[0],
      fecha_timestamp: Math.floor(new Date(data.created_at).getTime() / 1000),
      leido: false
    }
  };
}

export async function supabaseMarkChatRead(contact?: string, currentUser?: string, specificIds?: string | string[]): Promise<any> {
  try {
    const curUser = currentUser || localStorage.getItem('rd_user_name') || '';
    const normCur = normalizeName(curUser);
    const normContact = normalizeName(contact || '');

    // 1. Si se especifican IDs directos, marcarlos de forma inmediata y certera
    if (specificIds) {
      const rawList = Array.isArray(specificIds) ? specificIds : [specificIds];
      const validIds = rawList.map(id => String(id).trim()).filter(Boolean);
      if (validIds.length > 0) {
        await supabase
          .from('chat_messages')
          .update({ leido: true })
          .in('id', validIds);
        invalidateMemCache('chat_messages:');
        invalidateMemCache('chat_convs:');
        return { success: true };
      }
    }

    // 2. Consulta general de mensajes no leídos
    const { data } = await supabase
      .from('chat_messages')
      .select('id, sender_name, recipient_name')
      .eq('leido', false);

    if (data && data.length > 0) {
      const isJefe = (!normCur.includes('castillo') && !normCur.includes('carmen') && !normCur.includes('martin') && (normCur.includes('luis') || normCur.includes('delgado'))) || normCur.includes('roman') || normCur.includes('victor') || localStorage.getItem('rd_is_admin') === 'true';

      const idsToMark = data.filter((m: any) => {
        const sNorm = normalizeName(m.sender_name);
        const rNorm = normalizeName(m.recipient_name);

        if (normContact) {
          const matchSender = sNorm.includes(normContact) || normContact.includes(sNorm);
          // Si es Jefatura quien atiende, tiene autorización para marcar cualquier mensaje de este empleado
          const matchRecipient = isJefe || !normCur || rNorm.includes(normCur) || normCur.includes(rNorm);
          return matchSender && matchRecipient;
        } else if (normCur) {
          return rNorm.includes(normCur) || normCur.includes(rNorm);
        }
        return false;
      }).map((m: any) => m.id);

      if (idsToMark.length > 0) {
        await supabase
          .from('chat_messages')
          .update({ leido: true })
          .in('id', idsToMark);
        invalidateMemCache('chat_messages:');
        invalidateMemCache('chat_convs:');
      }
    }
  } catch (err) {
    console.warn('Error en supabaseMarkChatRead:', err);
  }
  return { success: true };
}

export async function supabaseMarkAllChatRead(currentUser?: string): Promise<any> {
  try {
    const curUser = currentUser || localStorage.getItem('rd_user_name') || '';
    const normCur = normalizeName(curUser);
    if (!normCur) return { success: true };

    const { data } = await supabase
      .from('chat_messages')
      .select('id, recipient_name')
      .eq('leido', false);

    if (data && data.length > 0) {
      const idsToMark = data.filter((m: any) => {
        const rNorm = normalizeName(m.recipient_name);
        return rNorm.includes(normCur) || normCur.includes(rNorm);
      }).map((m: any) => m.id);

      if (idsToMark.length > 0) {
        await supabase
          .from('chat_messages')
          .update({ leido: true })
          .in('id', idsToMark);
        invalidateMemCache('chat_messages:');
        invalidateMemCache('chat_convs:');
      }
    }
  } catch (err) {
    console.warn('Error en supabaseMarkAllChatRead:', err);
  }
  return { success: true };
}

export async function supabaseDeleteChatMessage(id?: string | number, mensaje?: string): Promise<any> {
  try {
    const isUuid = id && typeof id === 'string' && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(id);
    if (isUuid) {
      const { error } = await supabase.from('chat_messages').delete().eq('id', id);
      if (error) console.error('Error eliminando mensaje por UUID:', error);
    } else if (mensaje && typeof mensaje === 'string' && mensaje.trim().length > 0) {
      const { error } = await supabase.from('chat_messages').delete().eq('mensaje', mensaje.trim());
      if (error) console.error('Error eliminando mensaje por texto:', error);
    }
    invalidateMemCache('chat_messages:');
    invalidateMemCache('chat_convs:');
    return { success: true, message: 'Mensaje eliminado correctamente de la base de datos' };
  } catch (err: any) {
    console.error('Error eliminando mensaje de chat:', err);
    return { success: true };
  }
}

// -------------------------------------------------------------
// 9. SUBIDA DIRECTA DE ARCHIVOS (SUPABASE STORAGE)
// -------------------------------------------------------------
export async function supabaseUploadFile(bucket: string, file: File, folder = '', customName?: string): Promise<string> {
  const preparedFile = await prepareFileForUpload(file);
  const fileExt = preparedFile.name.split('.').pop() || 'pdf';
  let baseName = customName || preparedFile.name.replace(/\.[^/.]+$/, '');
  // Sanitizar caracteres especiales para una URL limpia y amigable
  baseName = baseName.replace(/[^a-zA-Z0-9_-]/g, '_').replace(/_+/g, '_');
  const uniqueSuffix = customName ? '' : `_${Date.now().toString(36)}`;
  const fileName = `${folder ? folder + '/' : ''}${baseName}${uniqueSuffix}.${fileExt}`;

  const { data, error } = await supabase.storage.from(bucket).upload(fileName, preparedFile, {
    contentType: preparedFile.type || 'application/octet-stream',
    cacheControl: '3600',
    upsert: true
  });

  if (error) {
    console.error('Error subiendo archivo al servidor:', error);
    throw new Error(error.message);
  }

  const { data: urlData } = supabase.storage.from(bucket).getPublicUrl(data.path);
  return urlData.publicUrl;
}

// -------------------------------------------------------------
// 10. REAPERTURA Y ELIMINACIÓN DE JORNADAS / BITÁCORAS
// -------------------------------------------------------------
export async function supabaseResetUserDay(data: { post_id?: string | number; date?: string; user?: string; user_id?: string }): Promise<{ success: boolean; message: string }> {
  try {
    const postId = data.post_id;
    const date = data.date;
    const user = data.user;

    // 1. Eliminar por post_id si existe
    if (postId) {
      const { error: delErr } = await supabase
        .from('bitacoras')
        .delete()
        .eq('id', postId);
      if (delErr) {
        console.error('Error eliminando bitacora por ID:', delErr);
      }
    }

    // 2. Si se suministró fecha y usuario, asegurar borrado completo de bitácora
    if (date && user) {
      await supabase
        .from('bitacoras')
        .delete()
        .eq('user_name', user)
        .eq('fecha', date);
    }

    // 3. Eliminar borradores asociados para que el usuario pueda empezar limpio
    if (date) {
      const { data: drafts } = await supabase
        .from('bitacora_drafts')
        .select('*')
        .eq('fecha', date);

      if (drafts && drafts.length > 0) {
        for (const d of drafts) {
          const dData = d.draft_data;
          if (user && dData && (dData.user === user || dData.user_name === user)) {
            await supabase.from('bitacora_drafts').delete().eq('id', d.id);
          } else if (!user) {
            await supabase.from('bitacora_drafts').delete().eq('id', d.id);
          }
        }
      }
    }

    invalidateMemCache('bitacoras:');
    invalidateMemCache('expedientes:');
    invalidateMemCache('all_drafts:');
    return { success: true, message: 'Jornada eliminada y reabierta exitosamente en la base de datos.' };
  } catch (err: any) {
    console.error('Error en supabaseResetUserDay:', err);
    return { success: false, message: err.message || 'Error al eliminar jornada' };
  }
}

export async function supabaseResetTestData(): Promise<{ success: boolean; message: string }> {
  try {
    // Eliminar bitácoras de usuarios de prueba
    await supabase
      .from('bitacoras')
      .delete()
      .or('user_name.ilike.%oscarpc%,user_name.ilike.%test%,user_name.ilike.%prueba%');

    invalidateMemCache('bitacoras:');
    return { success: true, message: 'Datos de prueba eliminados correctamente de la base de datos.' };
  } catch (err: any) {
    console.error('Error en supabaseResetTestData:', err);
    return { success: false, message: err.message };
  }
}

// -------------------------------------------------------------
// 9. NÓMINA Y RECIBOS DE PAGO (ROMÁN & DELGADO)
// -------------------------------------------------------------
export async function supabaseGetRecibosNomina(empleadoFilter?: string): Promise<ReciboNomina[]> {
  let list = getCachedValue<ReciboNomina[]>('recibos_nomina:all', 60000);

  if (!list) {
    list = await runDeduplicated('recibos_nomina:all', async () => {
      const recibosMap = new Map<string, ReciboNomina>();
      let cloudFetchSuccess = false;

      // 1. Consultar en investigaciones_kant (categoría recibo_nomina) - solo columna necesaria
      try {
        const { data, error } = await supabase
          .from('investigaciones_kant')
          .select('id, contenido, created_at')
          .eq('categoria', 'recibo_nomina')
          .order('created_at', { ascending: false });

        if (!error && Array.isArray(data)) {
          cloudFetchSuccess = true;
          data.forEach((inv: any) => {
            if (inv.contenido) {
              try {
                const parsed = typeof inv.contenido === 'string' ? JSON.parse(inv.contenido) : inv.contenido;
                if (parsed && (parsed.id || parsed.numeroRecibo)) {
                  const key = String(parsed.id || parsed.numeroRecibo);
                  const current = recibosMap.get(key);
                  if (!current) {
                    recibosMap.set(key, parsed);
                  } else {
                    if (parsed.estado === 'pagado' && current.estado !== 'pagado') {
                      recibosMap.set(key, parsed);
                    }
                  }
                }
              } catch (err) { }
            }
          });
        }
      } catch (e) { }

      // 2.5. Reconciliación con notificaciones formales de pago emitidas por Jefatura (máx 40 recientes)
      try {
        const { data: notifs, error: notifsErr } = await supabase
          .from('investigaciones_kant')
          .select('contenido')
          .eq('categoria', 'notificacion_empleado')
          .order('created_at', { ascending: false })
          .limit(40);

        if (!notifsErr && Array.isArray(notifs)) {
          notifs.forEach((n: any) => {
            if (!n.contenido) return;
            try {
              const item = typeof n.contenido === 'string' ? JSON.parse(n.contenido) : n.contenido;
              if (item && item.type === 'pago' && item.target_user) {
                const empName = item.target_user.trim();
                // Ignorar pruebas
                if (empName.toLowerCase().includes('juan prueba')) return;

                const existingPaid = Array.from(recibosMap.values()).find(r => {
                  const sameName = (r.empleadoNombre || '').toLowerCase().trim() === empName.toLowerCase().trim();
                  return sameName && r.estado === 'pagado';
                });

                if (!existingPaid && item.recibo_id) {
                  let pIni = '2026-10-01';
                  let pFin = '2026-10-15';
                  let qNum: 1 | 2 = 1;
                  let mNum = 10;
                  let yNum = 2026;

                  const titleMatch = (item.title || '').match(/(\d{4})-(\d{2})-(\d{2})\s+al\s+(\d{4})-(\d{2})-(\d{2})/);
                  if (titleMatch) {
                    pIni = `${titleMatch[1]}-${titleMatch[2]}-${titleMatch[3]}`;
                    pFin = `${titleMatch[4]}-${titleMatch[5]}-${titleMatch[6]}`;
                    yNum = parseInt(titleMatch[1]);
                    mNum = parseInt(titleMatch[2]);
                    qNum = parseInt(titleMatch[3]) <= 15 ? 1 : 2;
                  }

                  const recoveredRecibo: ReciboNomina = {
                    id: item.recibo_id,
                    numeroRecibo: `RD-${yNum}-Q${qNum}${String(mNum).padStart(2, '0')}-${empName.toLowerCase().replace(/\s+/g, '')}`,
                    empleadoNombre: empName,
                    cedula: '',
                    cargo: '',
                    banco: item.banco || '',
                    tipoPago: 'Pago Móvil',
                    referenciaPago: item.referenciaPago || '',
                    quincena: qNum,
                    mes: mNum,
                    anio: yNum,
                    periodoInicio: pIni,
                    periodoFin: pFin,
                    monedaPrincipal: 'USD',
                    tasaCambio: item.montoUsd && item.montoVes ? Math.round((item.montoVes / item.montoUsd) * 100) / 100 : 0,
                    sueldoBaseMensual: (item.montoUsd || 0) * 2,
                    sueldoQuincenalBase: item.montoUsd || 0,
                    diasLaborados: 11,
                    diasDescanso: 4,
                    conceptos: [
                      {
                        id: 'c1',
                        concepto: 'Sueldo Quincenal',
                        dht: '11 DIAS',
                        devengado: item.montoUsd || 0
                      }
                    ],
                    totalDevengado: item.montoUsd || 0,
                    totalDeducciones: 0,
                    netoPagarUsd: item.montoUsd || 0,
                    netoPagarVes: item.montoVes || 0,
                    estado: 'pagado',
                    fechaPago: item.date || new Date().toISOString(),
                    emitidoPor: item.sender || 'Jefatura',
                    comprobanteBase64: item.comprobanteBase64,
                    comprobanteUrl: item.comprobanteUrl,
                    notificacionEnviada: true,
                    createdAt: item.date || new Date().toISOString()
                  };

                  recibosMap.set(String(recoveredRecibo.id), recoveredRecibo);
                }
              }
            } catch (e) { }
          });
        }
      } catch (e) { }

      // 3. Sincronización resiliente con caché local:
      // Si la nube respondió con éxito, la nube manda (no revivimos recibos anulados del caché)
      if (!cloudFetchSuccess) {
        try {
          const rawLocal = localStorage.getItem('rd_local_recibos_nomina');
          if (rawLocal) {
            const localList: ReciboNomina[] = JSON.parse(rawLocal);
            if (Array.isArray(localList)) {
              localList.forEach(item => {
                if (!item) return;
                const key = String(item.id || item.numeroRecibo);
                if (!recibosMap.has(key)) {
                  recibosMap.set(key, item);
                }
              });
            }
          }
        } catch (e) { }
      }

      // Excluir cualquier registro de prueba de 'Juan Prueba'
      const consolidated = Array.from(recibosMap.values()).filter(r => !(r.empleadoNombre || '').toLowerCase().includes('juan prueba'));

      // Guardar la lista consolidada en caché local para acceso offline instantáneo
      try {
        localStorage.setItem('rd_local_recibos_nomina', JSON.stringify(consolidated));
      } catch (e) { }

      return setCachedValue('recibos_nomina:all', consolidated);
    });
  }

  let resultList = [...list];

  // 4. Filtrar por empleado si se solicita
  if (empleadoFilter && empleadoFilter.trim()) {
    const filterClean = empleadoFilter.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    resultList = resultList.filter(r => {
      const nLower = (r.empleadoNombre || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      const emailLower = (r.empleadoEmail || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
      if (nLower === filterClean || nLower.includes(filterClean) || filterClean.includes(nLower)) return true;
      if (emailLower && (emailLower.includes(filterClean) || filterClean.includes(emailLower))) return true;
      if (filterClean.includes('oscar') && (nLower.includes('oscar') || emailLower.includes('oscar'))) return true;
      if (filterClean.includes('carmen') && (nLower.includes('carmen') || emailLower.includes('carmen'))) return true;
      if (filterClean.includes('mariela') && (nLower.includes('mariela') || emailLower.includes('mariela'))) return true;
      if (filterClean.includes('hector') && (nLower.includes('hector') || emailLower.includes('hector'))) return true;
      if (filterClean.includes('doris') && (nLower.includes('doris') || emailLower.includes('doris'))) return true;
      if (filterClean.includes('david') && (nLower.includes('david') || emailLower.includes('david'))) return true;
      if (filterClean.includes('castillo') && (nLower.includes('castillo') || emailLower.includes('castillo'))) return true;
      return false;
    });
  }

  return resultList.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());
}

export async function supabaseSaveReciboNomina(reciboInput: ReciboNomina): Promise<{ success: boolean; data: ReciboNomina }> {
  let recibo = { ...reciboInput };
  if (recibo.comprobanteBase64 && recibo.comprobanteBase64.startsWith('data:')) {
    const uploadedUrl = await offloadBase64DataUrl('comprobantes', recibo.comprobanteBase64, `nomina_${recibo.numeroRecibo || recibo.id}`);
    if (uploadedUrl) {
      recibo = { ...recibo, comprobanteUrl: uploadedUrl, comprobanteBase64: undefined };
    }
  }
  invalidateMemCache('recibos_nomina:');
  // 1. Actualizar caché local de inmediato (optimista)
  try {
    const raw = localStorage.getItem('rd_local_recibos_nomina');
    const list: ReciboNomina[] = raw ? JSON.parse(raw) : [];
    const idx = list.findIndex(r => r.id === recibo.id || r.numeroRecibo === recibo.numeroRecibo);
    if (idx >= 0) {
      list[idx] = recibo;
    } else {
      list.unshift(recibo);
    }
    localStorage.setItem('rd_local_recibos_nomina', JSON.stringify(list));
  } catch (e) { }

  // 2. Si el estado es 'pagado', registrar la notificación formal para el trabajador
  if (recibo.estado === 'pagado') {
    const esEspecial = isPagoEspecialRecibo(recibo);
    const etiquetaTitulo = getReciboNominaTitulo(recibo);
    const periodoLabel = getReciboPeriodoTexto(recibo);
    const notifItem = {
      id: `notif_pago_${recibo.id}`,
      type: 'pago',
      target_user: recibo.empleadoNombre,
      title: esEspecial
        ? `¡${etiquetaTitulo} Procesado! (${periodoLabel})`
        : `¡Pago de Nómina Realizado! (${recibo.periodoInicio} al ${recibo.periodoFin})`,
      message: esEspecial
        ? `Jefatura ha registrado tu pago por concepto de ${etiquetaTitulo} (${periodoLabel}) por un monto de Bs. ${recibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} (Ref. $ ${recibo.netoPagarUsd.toFixed(2)}). Banco: ${recibo.banco}${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''}. Ya puedes descargar tu comprobante oficial. Si tienes alguna duda, usa el botón "Duda / Días Extra" en Mis Recibos para escribirnos por el Chat en Vivo.`
        : `Jefatura ha procesado tu nómina por un monto neto de Bs. ${recibo.netoPagarVes.toLocaleString('es-VE', { minimumFractionDigits: 2 })} (Ref. $ ${recibo.netoPagarUsd.toFixed(2)}). Banco: ${recibo.banco}${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''}. Ya puedes consultar y descargar tu recibo oficial y capture. Nota: Cualquier día adicional laborado se verifica y paga en la 2da quincena; si tienes dudas o días por reportar, usa "Duda / Días Extra" en Mis Recibos (Chat en Vivo).`,
      sender: recibo.emitidoPor || 'Jefatura (Román & Delgado)',
      read: false,
      date: recibo.fechaPago ? recibo.fechaPago.split(' ')[0] : new Date().toISOString().split('T')[0],
      recibo_id: recibo.id,
      montoVes: recibo.netoPagarVes,
      montoUsd: recibo.netoPagarUsd,
      referenciaPago: recibo.referenciaPago,
      banco: recibo.banco,
      comprobanteBase64: recibo.comprobanteBase64,
      comprobanteUrl: recibo.comprobanteUrl
    };

    try {
      const notifsRaw = localStorage.getItem('rd_local_employee_notifications') || '[]';
      const notifs: any[] = JSON.parse(notifsRaw);
      const existingIdx = notifs.findIndex(n => n.id === notifItem.id);
      if (existingIdx >= 0) {
        notifs[existingIdx] = notifItem;
      } else {
        notifs.unshift(notifItem);
      }
      localStorage.setItem('rd_local_employee_notifications', JSON.stringify(notifs));
    } catch (e) { }

    // Respaldo de notificación en la nube (Supabase) para sincronización multidispositivo
    try {
      const notifTitulo = `NOTIF-PAGO-${recibo.id}-${recibo.empleadoNombre}`;
      const cloudNotifPayload = { ...notifItem, comprobanteBase64: undefined };
      const { data: existingNotifs } = await supabase
        .from('investigaciones_kant')
        .select('id')
        .eq('categoria', 'notificacion_empleado')
        .eq('titulo', notifTitulo)
        .limit(1);

      if (existingNotifs && existingNotifs.length > 0) {
        await supabase
          .from('investigaciones_kant')
          .update({
            contenido: JSON.stringify(cloudNotifPayload),
            created_at: new Date().toISOString()
          })
          .eq('id', existingNotifs[0].id);
      } else {
        await supabase.from('investigaciones_kant').insert({
          titulo: notifTitulo,
          categoria: 'notificacion_empleado',
          autor: recibo.emitidoPor || 'Jefatura',
          contenido: JSON.stringify(cloudNotifPayload),
          tags: [recibo.empleadoNombre.toLowerCase(), 'pago_nomina', recibo.id]
        });
      }
    } catch (e) { }
  }

  // 3. Guardar en Supabase (investigaciones_kant como almacenamiento permanente y recibos_nomina)
  try {
    const tituloRecibo = `RECIBO-${recibo.numeroRecibo}-${recibo.empleadoNombre}`;
    const { data: existingInv } = await supabase
      .from('investigaciones_kant')
      .select('id')
      .eq('categoria', 'recibo_nomina')
      .eq('titulo', tituloRecibo)
      .limit(1);

    if (existingInv && existingInv.length > 0) {
      await supabase
        .from('investigaciones_kant')
        .update({
          contenido: JSON.stringify(recibo),
          autor: recibo.empleadoNombre,
          tags: [recibo.empleadoNombre.toLowerCase(), `q${recibo.quincena}`, `${recibo.mes}-${recibo.anio}`, recibo.estado],
          created_at: new Date().toISOString()
        })
        .eq('id', existingInv[0].id);
    } else {
      await supabase.from('investigaciones_kant').insert({
        titulo: tituloRecibo,
        categoria: 'recibo_nomina',
        autor: recibo.empleadoNombre,
        contenido: JSON.stringify(recibo),
        tags: [recibo.empleadoNombre.toLowerCase(), `q${recibo.quincena}`, `${recibo.mes}-${recibo.anio}`, recibo.estado]
      });
    }
  } catch (err) {
    console.warn('Nota: guardado en Supabase completado con respaldo local resiliente.');
  }

  return { success: true, data: recibo };
}

export async function supabaseEliminarReciboNomina(idOrRecibo: string | ReciboNomina): Promise<{ success: boolean }> {
  invalidateMemCache('recibos_nomina:');
  const id = typeof idOrRecibo === 'string' ? idOrRecibo : idOrRecibo.id;
  const numeroRecibo = typeof idOrRecibo === 'object' ? idOrRecibo.numeroRecibo : '';
  const empleadoNombre = typeof idOrRecibo === 'object' ? idOrRecibo.empleadoNombre : '';
  const quincena = typeof idOrRecibo === 'object' ? idOrRecibo.quincena : undefined;
  const mes = typeof idOrRecibo === 'object' ? idOrRecibo.mes : undefined;
  const anio = typeof idOrRecibo === 'object' ? idOrRecibo.anio : undefined;

  // 1. Limpiar de localStorage local SOLO el recibo específico
  try {
    const raw = localStorage.getItem('rd_local_recibos_nomina');
    if (raw) {
      const list: ReciboNomina[] = JSON.parse(raw);
      const filtered = list.filter(r => {
        if (id && String(r.id) === String(id)) return false;
        if (numeroRecibo && r.numeroRecibo === numeroRecibo) return false;
        if (empleadoNombre && r.empleadoNombre && r.empleadoNombre.toLowerCase().trim() === empleadoNombre.toLowerCase().trim()) {
          if (quincena !== undefined && mes !== undefined && anio !== undefined) {
            if (Number(r.quincena) === Number(quincena) && Number(r.mes) === Number(mes) && Number(r.anio) === Number(anio)) return false;
          } else {
            return false;
          }
        }
        return true;
      });
      localStorage.setItem('rd_local_recibos_nomina', JSON.stringify(filtered));
    }
  } catch (e) { }

  // 1.5. Limpiar de localStorage las notificaciones de pago del empleado
  try {
    const rawNotifs = localStorage.getItem('rd_local_employee_notifications');
    if (rawNotifs) {
      const notifs: any[] = JSON.parse(rawNotifs);
      const filteredNotifs = notifs.filter((n: any) => {
        if (id && (n.id === `notif_pago_${id}` || n.recibo_id === id)) return false;
        if (empleadoNombre && (n.target_user || '').toLowerCase().trim() === empleadoNombre.toLowerCase().trim()) {
          if (n.type === 'pago') return false;
        }
        return true;
      });
      localStorage.setItem('rd_local_employee_notifications', JSON.stringify(filteredNotifs));
    }
  } catch (e) { }

  // 2. Borrar de investigaciones_kant por categoria recibo_nomina (SOLO ese recibo específico)
  try {
    if (numeroRecibo) {
      await supabase.from('investigaciones_kant').delete().eq('categoria', 'recibo_nomina').ilike('titulo', `%${numeroRecibo}%`);
    } else if (id) {
      await supabase.from('investigaciones_kant').delete().eq('categoria', 'recibo_nomina').ilike('titulo', `%${id}%`);
    } else if (empleadoNombre) {
      await supabase.from('investigaciones_kant').delete().eq('categoria', 'recibo_nomina').ilike('titulo', `%${empleadoNombre}%`);
    }

    // 4. Borrar cualquier notificación de pago en Supabase asociada a este recibo
    if (id) {
      await supabase.from('investigaciones_kant').delete().eq('categoria', 'notificacion_empleado').ilike('titulo', `%${id}%`);
    }
    if (empleadoNombre) {
      await supabase.from('investigaciones_kant').delete().eq('categoria', 'notificacion_empleado').ilike('titulo', `%${empleadoNombre}%`);
    }
  } catch (e) { }

  // IMPORTANTE: Jamás se toca la plantilla de empleados aquí. El empleado permanece intacto en la nómina.
  return { success: true };
}

export async function supabaseGetPlantillaNomina(): Promise<PlantillaEmpleadoNomina[]> {
  const cached = getCachedValue<PlantillaEmpleadoNomina[]>('nomina_plantilla:all', 60000);
  if (cached) return cached;

  return runDeduplicated('nomina_plantilla:all', async () => {
    try {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('contenido')
        .eq('categoria', 'nomina_plantilla')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0) {
        const raw = data[0].contenido;
        const parsed = typeof raw === 'string' ? JSON.parse(raw) : raw;
        if (Array.isArray(parsed) && parsed.length > 0) {
          const seen = new Set<string>();
          const deduped: PlantillaEmpleadoNomina[] = [];
          let mutated = false;
          for (const rawEmp of parsed) {
            const w = { ...rawEmp };
            const nNorm = normalizeName(w.nombre);
            const eNorm = String(w.email || '').toLowerCase().trim();
            if (!nNorm || nNorm.includes('juan prueba')) {
              mutated = true;
              continue;
            }
            if (nNorm.includes('castillo') || eNorm === 'castillo@romanydelgado.com' || eNorm === 'lcastillog711@gmail.com') {
              const targetEmail = eNorm && eNorm !== 'castillo@romanydelgado.com' ? String(w.email).trim() : 'lcastillog711@gmail.com';
              if (w.nombre !== 'Luis Alejandro Castillo García' || w.email !== targetEmail || !w.departamento) {
                mutated = true;
              }
              w.nombre = 'Luis Alejandro Castillo García';
              w.email = targetEmail;
              w.departamento = w.departamento || 'Legal';
              w.cargo = w.cargo || 'Abogado adjunto';
            } else if (nNorm.includes('mariela') || eNorm === 'marielaisabel2030@gmail.com') {
              if (w.nombre !== 'Mariela Isabel Cordero Zapata' || !w.departamento) {
                mutated = true;
              }
              w.nombre = 'Mariela Isabel Cordero Zapata';
              w.departamento = w.departamento || 'Legal';
            } else if (nNorm.includes('hector') || eNorm === 'hectorbann@gmail.com') {
              if (w.nombre !== 'Héctor Ramos' || !w.departamento) {
                mutated = true;
              }
              w.nombre = 'Héctor Ramos';
              w.departamento = w.departamento || 'Legal';
            }
            if (Array.isArray(w.documentos) && w.documentos.length > 0) {
              w.documentos = w.documentos.map((doc: any) => {
                const res = reconcileDocumentoPersonalTipo(doc);
                if (res.changed) mutated = true;
                return res.doc;
              });
            }
            if (w.cedula && w.cedula !== 'V-') {
              const fmtCed = formatCedulaRifStandard(w.cedula);
              if (fmtCed && fmtCed !== w.cedula) {
                w.cedula = fmtCed;
                mutated = true;
              }
            }
            if (w.rif) {
              const fmtRif = formatCedulaRifStandard(w.rif);
              if (fmtRif && fmtRif !== w.rif) {
                w.rif = fmtRif;
                mutated = true;
              }
            }
            const k = w.nombre.toLowerCase().trim();
            if (k && !seen.has(k)) {
              seen.add(k);
              deduped.push(w);
            } else if (k && seen.has(k)) {
              // Fusionar email real si una segunda entrada duplicada lo traía
              const existingIdx = deduped.findIndex(item => item.nombre.toLowerCase().trim() === k);
              if (existingIdx >= 0 && (!deduped[existingIdx].email || deduped[existingIdx].email === 'castillo@romanydelgado.com') && w.email) {
                deduped[existingIdx] = { ...deduped[existingIdx], ...w, nombre: deduped[existingIdx].nombre, email: w.email };
              }
              mutated = true;
            }
          }
          localStorage.setItem('rd_nomina_plantilla_personal', JSON.stringify(deduped));
          if (mutated) {
            void supabaseSavePlantillaNomina(deduped);
          }
          return setCachedValue('nomina_plantilla:all', deduped);
        }
      }
    } catch (err) { }

    try {
      const rawLocal = localStorage.getItem('rd_nomina_plantilla_personal');
      if (rawLocal) {
        const parsed = JSON.parse(rawLocal);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const cleaned = parsed
            .filter((w: any) => !(w.nombre || '').toLowerCase().includes('juan prueba'))
            .map((rawEmp: any) => {
              const w = { ...rawEmp };
              const nNorm = normalizeName(w.nombre);
              const eNorm = String(w.email || '').toLowerCase().trim();
              if (nNorm.includes('mariela') || eNorm === 'marielaisabel2030@gmail.com') {
                w.nombre = 'Mariela Isabel Cordero Zapata';
              } else if (nNorm.includes('hector') || eNorm === 'hectorbann@gmail.com') {
                w.nombre = 'Héctor Ramos';
              }
              if (Array.isArray(w.documentos) && w.documentos.length > 0) {
                w.documentos = w.documentos.map((doc: any) => reconcileDocumentoPersonalTipo(doc).doc);
              }
              if (w.cedula && w.cedula !== 'V-') {
                w.cedula = formatCedulaRifStandard(w.cedula) || w.cedula;
              }
              if (w.rif) {
                w.rif = formatCedulaRifStandard(w.rif) || w.rif;
              }
              return w;
            });
          localStorage.setItem('rd_nomina_plantilla_personal', JSON.stringify(cleaned));
          return setCachedValue('nomina_plantilla:all', cleaned);
        }
      }
    } catch (e) { }

    return EMPLEADOS_NOMINA_DEFAULT;
  });
}

export async function supabaseSavePlantillaNomina(plantilla: PlantillaEmpleadoNomina[]): Promise<boolean> {
  // Deduplicar antes de persistir
  const seen = new Set<string>();
  const cleanList: PlantillaEmpleadoNomina[] = [];
  for (const w of plantilla) {
    const k = (w.nombre || '').toLowerCase().trim();
    if (k && !seen.has(k)) {
      seen.add(k);
      cleanList.push(w);
    }
  }

  try {
    localStorage.setItem('rd_nomina_plantilla_personal', JSON.stringify(cleanList));
  } catch (e) { }
  setCachedValue('nomina_plantilla:all', cleanList);

  try {
    const { data: existing } = await supabase
      .from('investigaciones_kant')
      .select('id')
      .eq('categoria', 'nomina_plantilla')
      .limit(1);

    if (existing && existing.length > 0) {
      await supabase
        .from('investigaciones_kant')
        .update({
          contenido: JSON.stringify(cleanList),
          created_at: new Date().toISOString()
        })
        .eq('id', existing[0].id);
    } else {
      await supabase.from('investigaciones_kant').insert({
        titulo: 'PLANTILLA_PERSONAL_NOMINA',
        categoria: 'nomina_plantilla',
        autor: 'Jefatura',
        contenido: JSON.stringify(cleanList),
        tags: ['plantilla', 'nomina', 'personal']
      });
    }
    return true;
  } catch (err) {
    console.warn('Nota: plantilla guardada en local.');
    return true;
  }
}

export async function supabaseGetExcolaboradoresNomina(): Promise<PlantillaEmpleadoNomina[]> {
  const cached = getCachedValue<PlantillaEmpleadoNomina[]>('nomina_excolaboradores:all', 60000);
  if (cached) return cached;

  return runDeduplicated('nomina_excolaboradores:all', async () => {
    try {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('contenido')
        .eq('categoria', 'nomina_excolaboradores')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && data && data.length > 0 && data[0].contenido) {
        const parsed = typeof data[0].contenido === 'string' ? JSON.parse(data[0].contenido) : data[0].contenido;
        if (Array.isArray(parsed)) {
          const cleaned = parsed
            .filter((w: any) => !(w?.nombre || '').toLowerCase().includes('juan prueba'))
            .map((w: any) => ({
              ...w,
              cedula: w?.cedula && w.cedula !== 'V-' ? (formatCedulaRifStandard(w.cedula) || w.cedula) : w?.cedula,
              estadoLaboral: 'retirado' as const,
            }));
          try {
            localStorage.setItem('rd_nomina_excolaboradores', JSON.stringify(cleaned));
          } catch { }
          return setCachedValue('nomina_excolaboradores:all', cleaned);
        }
      }
    } catch { }

    try {
      const rawLocal = localStorage.getItem('rd_nomina_excolaboradores');
      if (rawLocal) {
        const parsed = JSON.parse(rawLocal);
        if (Array.isArray(parsed)) {
          const cleaned = parsed
            .filter((w: any) => !(w?.nombre || '').toLowerCase().includes('juan prueba'))
            .map((w: any) => ({
              ...w,
              cedula: w?.cedula && w.cedula !== 'V-' ? (formatCedulaRifStandard(w.cedula) || w.cedula) : w?.cedula,
              estadoLaboral: 'retirado' as const,
            }));
          return setCachedValue('nomina_excolaboradores:all', cleaned);
        }
      }
    } catch { }

    return [];
  });
}

export async function supabaseSaveExcolaboradoresNomina(excolaboradores: PlantillaEmpleadoNomina[]): Promise<boolean> {
  const seen = new Set<string>();
  const cleanList: PlantillaEmpleadoNomina[] = [];
  for (const w of excolaboradores) {
    const k = (w.nombre || '').toLowerCase().trim();
    if (k && !k.includes('juan prueba') && !seen.has(k)) {
      seen.add(k);
      cleanList.push({ ...w, estadoLaboral: 'retirado' });
    }
  }

  try {
    localStorage.setItem('rd_nomina_excolaboradores', JSON.stringify(cleanList));
  } catch { }
  setCachedValue('nomina_excolaboradores:all', cleanList);

  try {
    const { data: existing } = await supabase
      .from('investigaciones_kant')
      .select('id')
      .eq('categoria', 'nomina_excolaboradores')
      .limit(1);

    if (existing && existing.length > 0) {
      await supabase
        .from('investigaciones_kant')
        .update({
          contenido: JSON.stringify(cleanList),
          created_at: new Date().toISOString()
        })
        .eq('id', existing[0].id);
    } else {
      await supabase.from('investigaciones_kant').insert({
        titulo: 'EXPEDIENTES_EXCOLABORADORES_NOMINA',
        categoria: 'nomina_excolaboradores',
        autor: 'Jefatura',
        contenido: JSON.stringify(cleanList),
        tags: ['expedientes', 'excolaboradores', 'rrhh', 'retirados']
      });
    }
    return true;
  } catch {
    console.warn('Nota: expedientes de excolaboradores guardados en local.');
    return true;
  }
}

export async function supabaseLimpiarTodosRecibosNomina(): Promise<{ success: boolean }> {
  invalidateMemCache('recibos_nomina:');
  try {
    localStorage.removeItem('rd_local_recibos_nomina');
  } catch (e) { }

  try {
    await supabase.from('investigaciones_kant').delete().eq('categoria', 'recibo_nomina');
  } catch (e) { }

  return { success: true };
}

// =============================================================
// GESTIÓN Y CONTROL DE USUARIOS, ROLES Y ACCESOS (SISTEMAS TI)
// =============================================================

export interface SystemUser {
  id: string;
  username: string;
  email: string;
  fullName: string;
  role: 'jefatura' | 'empleado' | 'sistemas';
  department: 'Legal' | 'Marketing' | 'Contabilidad' | 'Servicios Generales' | 'Sistemas' | 'Administración';
  passwordHash?: string;
  active: boolean;
  createdAt: string;
  updatedAt?: string;
}

export const DEFAULT_SYSTEM_USERS: SystemUser[] = [
  {
    id: 'usr_victor',
    username: 'victor',
    email: 'victor@romanydelgado.com',
    fullName: 'Víctor Román',
    role: 'jefatura',
    department: 'Administración',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-09-25T15:18:42.000Z'
  },
  {
    id: 'usr_luis',
    username: 'luis',
    email: 'luisdelgado@romanydelgado.com',
    fullName: 'Luis Delgado',
    role: 'jefatura',
    department: 'Administración',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-09-25T15:24:57.000Z'
  },
  {
    id: 'usr_oscar',
    username: 'oscarpc',
    email: 'oscaralejandropc16@gmail.com',
    fullName: 'Óscar (Sistemas TI)',
    role: 'sistemas',
    department: 'Sistemas',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-10-06T18:40:00.000Z'
  },
  {
    id: 'usr_carmen',
    username: 'carmen',
    email: 'abgcarmendelgado.990@gmail.com',
    fullName: 'Carmen Luisa Delgado',
    role: 'empleado',
    department: 'Legal',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-09-25T15:24:57.000Z'
  },
  {
    id: 'usr_mariela',
    username: 'mariela',
    email: 'marielaisabel2030@gmail.com',
    fullName: 'Mariela Isabel Cordero Zapata',
    role: 'empleado',
    department: 'Legal',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-09-25T15:24:57.000Z'
  },
  {
    id: 'usr_hector',
    username: 'hector',
    email: 'hectorbann@gmail.com',
    fullName: 'Héctor Ramos',
    role: 'empleado',
    department: 'Legal',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-09-25T15:24:57.000Z'
  },
  {
    id: 'usr_david',
    username: 'davidmoya',
    email: 'davidmoya@romanydelgado.com',
    fullName: 'Anthony David Moya',
    role: 'empleado',
    department: 'Marketing',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-10-14T10:00:00.000Z'
  },
  {
    id: 'usr_doris',
    username: 'dorisrangel',
    email: 'dorisrangel@romanydelgado.com',
    fullName: 'Doris Rangel',
    role: 'empleado',
    department: 'Servicios Generales',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-10-14T10:00:00.000Z'
  },
  {
    id: 'usr_martindelgado',
    username: 'martindelgado',
    email: 'martindelgado@romanydelgado.com',
    fullName: 'Martín Delgado',
    role: 'empleado',
    department: 'Contabilidad',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-10-14T10:00:00.000Z'
  },
  {
    id: 'usr_castillo',
    username: 'castillo',
    email: 'lcastillog711@gmail.com',
    fullName: 'Luis Alejandro Castillo García',
    role: 'empleado',
    department: 'Legal',
    passwordHash: '123456',
    active: true,
    createdAt: '2026-11-09T08:00:00.000Z'
  }
];

function isAccidentalCastilloDuplicate(d: Partial<DeletedSystemUser>): boolean {
  const dfull = normalizeName(d?.fullName);
  const duname = String(d?.username || '').toLowerCase().trim();
  return (
    dfull === 'luis castillo' ||
    dfull === 'castillo' ||
    dfull === 'castillo l' ||
    (duname === 'luiscastillo' && dfull !== 'luis alejandro castillo garcia')
  );
}

function cleanDeletedUsersList(list: DeletedSystemUser[]): { cleaned: DeletedSystemUser[]; changed: boolean } {
  const cleaned = (list || []).filter((d) => d && !isAccidentalCastilloDuplicate(d));
  return { cleaned, changed: cleaned.length !== (list || []).length };
}

function isUserInDeletedList(u: Partial<SystemUser>, deletedList: DeletedSystemUser[]): boolean {
  const uname = String(u?.username || '').toLowerCase().trim();
  const uemail = String(u?.email || '').toLowerCase().trim();
  const ufull = normalizeName(u?.fullName);
  if (!uname || uname === 'contador') return true;
  return deletedList.some((d) => {
    if (isAccidentalCastilloDuplicate(d)) return false;
    return (
      (d.username && d.username.toLowerCase().trim() === uname) ||
      (d.email && uemail && d.email.toLowerCase().trim() === uemail) ||
      (d.fullName && ufull && normalizeName(d.fullName) === ufull)
    );
  });
}

function filterActiveUsersAgainstDeleted(list: SystemUser[], deletedList: DeletedSystemUser[]): SystemUser[] {
  return list.filter((u: any) => !isUserInDeletedList(u, deletedList));
}

function isCastilloAccountRecord(u: Partial<SystemUser>): boolean {
  const uname = String(u?.username || '').toLowerCase().trim();
  const uemail = String(u?.email || '').toLowerCase().trim();
  const ufull = normalizeName(u?.fullName);
  return (
    uname === 'castillo' ||
    uemail === 'castillo@romanydelgado.com' ||
    uemail === 'lcastillog711@gmail.com' ||
    ufull.includes('castillo')
  );
}

function reconcileSystemUsers(list: SystemUser[], deletedList: DeletedSystemUser[]): SystemUser[] {
  const filtered = filterActiveUsersAgainstDeleted(list, deletedList);

  // Fusionar cualquier duplicado o alias legado de Castillo ("Castillo L" + "Luis Alejandro Castillo García") en un solo usuario
  const castilloRecords = filtered.filter(isCastilloAccountRecord);
  const nonCastillo = filtered.filter(u => !isCastilloAccountRecord(u));

  const cleaned: SystemUser[] = [...nonCastillo];
  if (castilloRecords.length > 0) {
    const primary = castilloRecords.find(u => u.username.toLowerCase().trim() === 'castillo') || castilloRecords[0];
    const gmailRecord = castilloRecords.find(
      u => u.email && !u.email.toLowerCase().includes('castillo@romanydelgado.com')
    );
    const resolvedEmail = (gmailRecord?.email || (primary.email && !primary.email.toLowerCase().includes('castillo@romanydelgado.com') ? primary.email : '') || 'lcastillog711@gmail.com').trim();
    cleaned.push({
      ...primary,
      id: primary.id || 'usr_castillo',
      username: 'castillo',
      fullName: 'Luis Alejandro Castillo García',
      email: resolvedEmail,
      department: 'Legal',
      role: 'empleado'
    });
  }

  for (const requiredUsername of ['martindelgado', 'castillo']) {
    const def = DEFAULT_SYSTEM_USERS.find(u => u.username === requiredUsername);
    if (!def || isUserInDeletedList(def, deletedList)) continue;
    const alreadyPresent = cleaned.some(u =>
      u.username.toLowerCase().trim() === def.username ||
      normalizeName(u.fullName) === normalizeName(def.fullName) ||
      (def.username === 'castillo' && isCastilloAccountRecord(u))
    );
    if (!alreadyPresent) {
      cleaned.push(def);
    }
  }

  return cleaned.map(u => {
    const uname = (u.username || '').toLowerCase().trim();
    const uemail = (u.email || '').toLowerCase().trim();
    const unorm = normalizeName(u.fullName || '');
    if (uname === 'mariela' || uemail === 'marielaisabel2030@gmail.com' || unorm === 'mariela isabel') {
      return { ...u, fullName: 'Mariela Isabel Cordero Zapata' };
    }
    if (uname === 'hector' || uemail === 'hectorbann@gmail.com' || /^hector\s+ramos$/i.test(unorm)) {
      return { ...u, fullName: 'Héctor Ramos' };
    }
    return u;
  });
}

function hasSystemUsersChanged(prev: SystemUser[], next: SystemUser[]): boolean {
  if (prev.length !== next.length) return true;
  return next.some(
    (u, i) =>
      prev[i]?.id !== u.id ||
      prev[i]?.username !== u.username ||
      prev[i]?.fullName !== u.fullName ||
      prev[i]?.email !== u.email ||
      prev[i]?.department !== u.department
  );
}

export async function supabaseGetSystemUsers(forceRemote = false): Promise<SystemUser[]> {
  if (!forceRemote) {
    const mem = getCachedValue<SystemUser[]>('system_users:all', 45000);
    if (mem) return mem;
  }

  return runDeduplicated(`system_users:${forceRemote ? 'remote' : 'cached'}`, async () => {
    try {
      const deletedList = await supabaseGetDeletedUsers();
      if (!forceRemote) {
        const cached = localStorage.getItem('rd_system_users_directory');
        if (cached) {
          try {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              const reconciled = reconcileSystemUsers(parsed, deletedList);
              if (hasSystemUsersChanged(parsed, reconciled)) {
                localStorage.setItem('rd_system_users_directory', JSON.stringify(reconciled));
                void supabaseSaveSystemUsers(reconciled);
              }
              fetchRemoteSystemUsers(deletedList);
              return setCachedValue('system_users:all', reconciled);
            }
          } catch (e) { }
        }
      }

      const { data: existing, error } = await supabase
        .from('investigaciones_kant')
        .select('contenido')
        .eq('categoria', 'system_users_directory')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && existing && existing.length > 0 && existing[0].contenido) {
        const parsed = JSON.parse(existing[0].contenido);
        if (Array.isArray(parsed) && parsed.length > 0) {
          const reconciled = reconcileSystemUsers(parsed, deletedList);
          localStorage.setItem('rd_system_users_directory', JSON.stringify(reconciled));
          lastRemoteSystemUsersFetchAt = Date.now();
          if (hasSystemUsersChanged(parsed, reconciled)) {
            supabaseSaveSystemUsers(reconciled);
          }
          return setCachedValue('system_users:all', reconciled);
        }
      }

      if (forceRemote) {
        try {
          const cached = localStorage.getItem('rd_system_users_directory');
          if (cached) {
            const parsed = JSON.parse(cached);
            if (Array.isArray(parsed) && parsed.length > 0) {
              return setCachedValue('system_users:all', reconcileSystemUsers(parsed, deletedList));
            }
          }
        } catch (e) { }
      }

      const cleanDefault = reconcileSystemUsers(DEFAULT_SYSTEM_USERS, deletedList);
      if (!error) {
        await supabaseSaveSystemUsers(cleanDefault);
      }
      return setCachedValue('system_users:all', cleanDefault);
    } catch (err) {
      console.warn('Error leyendo directorio de usuarios, usando predeterminado:', err);
      return filterActiveUsersAgainstDeleted(DEFAULT_SYSTEM_USERS, INITIAL_DELETED_USERS);
    }
  });
}

let lastRemoteSystemUsersFetchAt = 0;

async function fetchRemoteSystemUsers(deletedList?: DeletedSystemUser[]) {
  if (Date.now() - lastRemoteSystemUsersFetchAt < 180000) return;
  lastRemoteSystemUsersFetchAt = Date.now();
  try {
    const del = deletedList || await supabaseGetDeletedUsers();
    const { data, error } = await supabase
      .from('investigaciones_kant')
      .select('contenido')
      .eq('categoria', 'system_users_directory')
      .order('created_at', { ascending: false })
      .limit(1);
    if (!error && data && data.length > 0 && data[0].contenido) {
      const parsed = JSON.parse(data[0].contenido);
      if (Array.isArray(parsed) && parsed.length > 0) {
        const reconciled = reconcileSystemUsers(parsed, del);
        localStorage.setItem('rd_system_users_directory', JSON.stringify(reconciled));
        setCachedValue('system_users:all', reconciled);
        if (hasSystemUsersChanged(parsed, reconciled)) {
          supabaseSaveSystemUsers(reconciled);
        }
      }
    }
  } catch (e) { }
}

export async function supabaseSaveSystemUsers(users: SystemUser[]): Promise<boolean> {
  setCachedValue('system_users:all', users);
  lastRemoteSystemUsersFetchAt = Date.now();
  try {
    localStorage.setItem('rd_system_users_directory', JSON.stringify(users));
  } catch (e) { }

  try {
    const { data: existing, error: fetchError } = await supabase
      .from('investigaciones_kant')
      .select('id')
      .eq('categoria', 'system_users_directory')
      .order('created_at', { ascending: false })
      .limit(1);

    if (fetchError) {
      console.warn('Error consultando directorio de usuarios antes de guardar:', fetchError);
      return false;
    }

    if (existing && existing.length > 0) {
      const { error: updateError } = await supabase
        .from('investigaciones_kant')
        .update({
          contenido: JSON.stringify(users),
          created_at: new Date().toISOString()
        })
        .eq('id', existing[0].id);
      if (updateError) {
        console.warn('Error actualizando directorio de usuarios:', updateError);
        return false;
      }
    } else {
      const { error: insertError } = await supabase.from('investigaciones_kant').insert({
        titulo: 'DIRECTORIO_USUARIOS_KANT',
        categoria: 'system_users_directory',
        autor: 'Sistemas',
        contenido: JSON.stringify(users),
        tags: ['usuarios', 'roles', 'sistemas', 'credenciales']
      });
      if (insertError) {
        console.warn('Error insertando directorio de usuarios:', insertError);
        return false;
      }
    }
    return true;
  } catch (err) {
    console.warn('Error guardando directorio de usuarios en Supabase:', err);
    return false;
  }
}

export async function supabaseUpdateUserPassword(userId: string, newPassword: string): Promise<boolean> {
  try {
    const users = await supabaseGetSystemUsers();
    const updated = users.map(u => {
      if (u.id === userId) {
        return { ...u, passwordHash: newPassword.trim(), updatedAt: new Date().toISOString() };
      }
      return u;
    });
    return await supabaseSaveSystemUsers(updated);
  } catch (err) {
    console.error('Error al actualizar contraseña de usuario:', err);
    return false;
  }
}

// -------------------------------------------------------------
// HISTORIAL DE USUARIOS ELIMINADOS / DADOS DE BAJA (AUDITORÍA & SEGURIDAD TI)
// -------------------------------------------------------------
export interface DeletedSystemUser {
  id: string;
  originalId?: string;
  username: string;
  fullName: string;
  email: string;
  role: 'jefatura' | 'empleado' | 'sistemas';
  department: 'Legal' | 'Marketing' | 'Contabilidad' | 'Servicios Generales' | 'Sistemas' | 'Administración';
  deletedAt: string;
  deletedBy: string;
  motivo?: string;
  passwordHash?: string;
}

export const INITIAL_DELETED_USERS: DeletedSystemUser[] = [
  {
    id: 'del_contador_legacy',
    originalId: 'usr_contador_legacy',
    username: 'contador',
    fullName: 'Contador (Cuenta Legada Reemplazada)',
    email: 'contador@romanydelgado.com',
    role: 'empleado',
    department: 'Contabilidad',
    deletedAt: '2026-10-16T14:00:00.000Z',
    deletedBy: 'Óscar (Sistemas TI)',
    motivo: 'Baja del sistema por reemplazo con la cuenta oficial @martindelgado (Martín Delgado).'
  }
];

export async function supabaseGetDeletedUsers(): Promise<DeletedSystemUser[]> {
  const mem = getCachedValue<DeletedSystemUser[]>('deleted_users:all', 45000);
  if (mem) return mem;

  return runDeduplicated('deleted_users:all', async () => {
    try {
      const cached = localStorage.getItem('rd_system_deleted_users_history');
      if (cached) {
        try {
          const parsed = JSON.parse(cached);
          if (Array.isArray(parsed)) {
            const { cleaned, changed } = cleanDeletedUsersList(parsed);
            if (changed) {
              localStorage.setItem('rd_system_deleted_users_history', JSON.stringify(cleaned));
              void supabaseSaveDeletedUsers(cleaned);
            }
            fetchRemoteDeletedUsers();
            return setCachedValue('deleted_users:all', cleaned);
          }
        } catch (e) { }
      }

      const { data: existing, error } = await supabase
        .from('investigaciones_kant')
        .select('contenido')
        .eq('categoria', 'system_deleted_users_history')
        .order('created_at', { ascending: false })
        .limit(1);

      if (!error && existing && existing.length > 0 && existing[0].contenido) {
        const parsed = JSON.parse(existing[0].contenido);
        if (Array.isArray(parsed)) {
          const { cleaned, changed } = cleanDeletedUsersList(parsed);
          localStorage.setItem('rd_system_deleted_users_history', JSON.stringify(cleaned));
          if (changed) {
            void supabaseSaveDeletedUsers(cleaned);
          }
          lastRemoteDeletedUsersFetchAt = Date.now();
          return setCachedValue('deleted_users:all', cleaned);
        }
      }

      if (!error) {
        localStorage.setItem('rd_system_deleted_users_history', JSON.stringify(INITIAL_DELETED_USERS));
        await supabaseSaveDeletedUsers(INITIAL_DELETED_USERS);
      }
      return setCachedValue('deleted_users:all', INITIAL_DELETED_USERS);
    } catch (err) {
      console.warn('Error leyendo historial de usuarios eliminados de Supabase:', err);
      return INITIAL_DELETED_USERS;
    }
  });
}

let lastRemoteDeletedUsersFetchAt = 0;

async function fetchRemoteDeletedUsers() {
  if (Date.now() - lastRemoteDeletedUsersFetchAt < 180000) return;
  lastRemoteDeletedUsersFetchAt = Date.now();
  try {
    const { data, error } = await supabase
      .from('investigaciones_kant')
      .select('contenido')
      .eq('categoria', 'system_deleted_users_history')
      .order('created_at', { ascending: false })
      .limit(1);
    if (!error && data && data.length > 0 && data[0].contenido) {
      const parsed = JSON.parse(data[0].contenido);
      if (Array.isArray(parsed)) {
        const { cleaned, changed } = cleanDeletedUsersList(parsed);
        localStorage.setItem('rd_system_deleted_users_history', JSON.stringify(cleaned));
        setCachedValue('deleted_users:all', cleaned);
        if (changed) {
          void supabaseSaveDeletedUsers(cleaned);
        }
      }
    }
  } catch (e) { }
}

export async function supabaseSaveDeletedUsers(deletedList: DeletedSystemUser[]): Promise<boolean> {
  setCachedValue('deleted_users:all', deletedList);
  lastRemoteDeletedUsersFetchAt = Date.now();
  try {
    localStorage.setItem('rd_system_deleted_users_history', JSON.stringify(deletedList));
  } catch (e) { }

  try {
    const { data: existing, error: fetchError } = await supabase
      .from('investigaciones_kant')
      .select('id')
      .eq('categoria', 'system_deleted_users_history')
      .order('created_at', { ascending: false })
      .limit(1);

    if (fetchError) {
      console.warn('Error consultando historial de bajas antes de guardar:', fetchError);
      return false;
    }

    if (existing && existing.length > 0) {
      const { error: updateError } = await supabase
        .from('investigaciones_kant')
        .update({
          contenido: JSON.stringify(deletedList),
          created_at: new Date().toISOString()
        })
        .eq('id', existing[0].id);
      if (updateError) {
        console.warn('Error actualizando historial de bajas:', updateError);
        return false;
      }
    } else {
      const { error: insertError } = await supabase.from('investigaciones_kant').insert({
        titulo: 'HISTORIAL_USUARIOS_ELIMINADOS_KANT',
        categoria: 'system_deleted_users_history',
        autor: 'Sistemas',
        contenido: JSON.stringify(deletedList),
        tags: ['usuarios', 'eliminados', 'auditoria', 'bajas', 'seguridad']
      });
      if (insertError) {
        console.warn('Error insertando historial de bajas:', insertError);
        return false;
      }
    }
    return true;
  } catch (err) {
    console.warn('Error guardando historial de usuarios eliminados en Supabase:', err);
    return false;
  }
}

export async function supabaseEliminarUsuarioConHistorial(
  user: SystemUser,
  deletedBy: string = 'Sistemas TI',
  motivo: string = 'Baja de personal solicitada por administración'
): Promise<boolean> {
  try {
    // 1. Remover de activos leyendo estado fresco
    const activeUsers = await supabaseGetSystemUsers(true);
    const updatedActive = activeUsers.filter(
      u => u.id !== user.id && u.username.toLowerCase().trim() !== user.username.toLowerCase().trim()
    );

    // 2. Registrar primero en historial de eliminados para impedir re-ingreso si algo falla
    const deletedList = await supabaseGetDeletedUsers();
    const newEntry: DeletedSystemUser = {
      id: `del_${Date.now()}_${user.username}`,
      originalId: user.id,
      username: user.username,
      fullName: user.fullName,
      email: user.email,
      role: user.role,
      department: user.department,
      deletedAt: new Date().toISOString(),
      deletedBy: deletedBy || 'Óscar (Sistemas TI)',
      motivo,
      passwordHash: user.passwordHash
    };

    const filteredDeleted = deletedList.filter(
      d => d.username.toLowerCase().trim() !== user.username.toLowerCase().trim()
    );
    filteredDeleted.unshift(newEntry);

    const savedDeleted = await supabaseSaveDeletedUsers(filteredDeleted);
    const savedActive = await supabaseSaveSystemUsers(updatedActive);
    invalidateMemCache('system_users');
    invalidateMemCache('deleted_users');
    return savedDeleted && savedActive;
  } catch (err) {
    console.error('Error al dar de baja usuario con historial:', err);
    return false;
  }
}

export async function supabaseToggleSystemUserActive(
  userId: string,
  active: boolean
): Promise<boolean> {
  try {
    const users = await supabaseGetSystemUsers(true);
    const updated = users.map(u => {
      if (u.id === userId) {
        return { ...u, active, updatedAt: new Date().toISOString() };
      }
      return u;
    });
    const ok = await supabaseSaveSystemUsers(updated);
    invalidateMemCache('system_users');
    return ok;
  } catch (err) {
    console.error('Error cambiando estado activo/inactivo de usuario:', err);
    return false;
  }
}

export async function supabaseRestaurarUsuario(deletedUser: DeletedSystemUser): Promise<boolean> {
  try {
    // 1. Remover de eliminados
    const deletedList = await supabaseGetDeletedUsers();
    const updatedDeleted = deletedList.filter(
      d => d.id !== deletedUser.id && d.username.toLowerCase().trim() !== deletedUser.username.toLowerCase().trim()
    );
    const savedDeleted = await supabaseSaveDeletedUsers(updatedDeleted);

    // 2. Reactivar en activos
    const activeUsers = await supabaseGetSystemUsers(true);
    const restoredUser: SystemUser = {
      id: deletedUser.originalId || `usr_${Date.now()}_${deletedUser.username}`,
      username: deletedUser.username,
      fullName: deletedUser.fullName,
      email: deletedUser.email,
      department: deletedUser.department,
      role: deletedUser.role,
      passwordHash: deletedUser.passwordHash || '123456',
      active: true,
      createdAt: deletedUser.deletedAt || new Date().toISOString(),
      updatedAt: new Date().toISOString()
    };

    const filteredActive = activeUsers.filter(
      u => u.username.toLowerCase().trim() !== restoredUser.username.toLowerCase().trim()
    );
    filteredActive.push(restoredUser);
    const savedActive = await supabaseSaveSystemUsers(filteredActive);
    invalidateMemCache('system_users');
    invalidateMemCache('deleted_users');

    return savedDeleted && savedActive;
  } catch (err) {
    console.error('Error al restaurar usuario:', err);
    return false;
  }
}

export async function supabasePurgarUsuarioDefinitivo(deletedId: string): Promise<boolean> {
  try {
    const deletedList = await supabaseGetDeletedUsers();
    const updated = deletedList.filter(d => d.id !== deletedId);
    const ok = await supabaseSaveDeletedUsers(updated);
    invalidateMemCache('deleted_users');
    return ok;
  } catch (err) {
    console.error('Error al purgar usuario definitivamente:', err);
    return false;
  }
}

// -------------------------------------------------------------
// 14. RECIBOS DE HONORARIOS Y CLIENTES (ROMÁN & DELGADO)
// -------------------------------------------------------------
const STORAGE_KEY_RECIBOS_CLIENTES = 'rd_recibos_clientes_v1';
const STORAGE_KEY_CORRELATIVO_HONORARIOS = 'rd_correlativo_honorario_v1';

export interface HonorariosSyncData {
  recibos: ReciboCliente[];
  nextCorrelativo: string;
  cloudSynced: boolean;
  error?: string;
}

export interface EmitirReciboResult {
  recibo: ReciboCliente;
  correlativoAsignado: string;
  nextCorrelativo: string;
  seq: number;
}

function readLocalRecibosClientes(): ReciboCliente[] {
  try {
    const localRaw = localStorage.getItem(STORAGE_KEY_RECIBOS_CLIENTES);
    if (localRaw) {
      const parsed: ReciboCliente[] = JSON.parse(localRaw);
      if (Array.isArray(parsed)) {
        return parsed.filter(r => Boolean(r && (r.id || r.numeroRecibo)));
      }
    }
  } catch { }
  return [];
}

function computeNextCorrelativoFromList(recibos: ReciboCliente[], year: number): string {
  const prefix = `RD-REC-${year}-`;
  let maxNum = 0;
  recibos.forEach(r => {
    const numStr = r.numeroRecibo || '';
    if (numStr.startsWith(prefix)) {
      const tail = numStr.slice(prefix.length).split('-')[0];
      const num = parseInt(tail, 10);
      if (!isNaN(num) && num > maxNum) {
        maxNum = num;
      }
    }
  });
  return `${prefix}${(maxNum + 1).toString().padStart(3, '0')}`;
}

function parseCorrelativoSortKey(rawNumber?: string): { year: number; seq: number; raw: string } {
  const raw = String(rawNumber || '').trim().toUpperCase();
  const match = raw.match(/(\d{4})-(\d+)/);
  if (match) {
    return {
      year: parseInt(match[1], 10) || 0,
      seq: parseInt(match[2], 10) || 0,
      raw,
    };
  }
  const trailing = raw.match(/(\d+)$/);
  return {
    year: 0,
    seq: trailing ? parseInt(trailing[1], 10) || 0 : 0,
    raw,
  };
}

export function compareCorrelativoNumbersDesc(
  numA?: string,
  numB?: string,
  fallbackTimeA?: string,
  fallbackTimeB?: string
): number {
  const kA = parseCorrelativoSortKey(numA);
  const kB = parseCorrelativoSortKey(numB);
  if (kA.year !== kB.year) return kB.year - kA.year;
  if (kA.seq !== kB.seq) return kB.seq - kA.seq;
  if (kA.raw !== kB.raw) return kB.raw.localeCompare(kA.raw);

  const tA = new Date(fallbackTimeA || '').getTime() || 0;
  const tB = new Date(fallbackTimeB || '').getTime() || 0;
  return tB - tA;
}

export function sortRecibosClientesDesc(list: ReciboCliente[]): ReciboCliente[] {
  return [...list].sort((a, b) =>
    compareCorrelativoNumbersDesc(
      a.numeroRecibo,
      b.numeroRecibo,
      a.created_at || a.fecha,
      b.created_at || b.fecha
    )
  );
}

export async function supabaseLoadHonorariosData(targetYear?: number, forceRefresh = false): Promise<HonorariosSyncData> {
  const year = targetYear || new Date().getFullYear();
  const cacheKey = `honorarios:load:${year}`;
  if (forceRefresh === true) invalidateMemCache('honorarios:');
  const cached = getCachedValue<HonorariosSyncData>(cacheKey, 60000);
  if (cached) return cached;

  return runDeduplicated(cacheKey, async () => {
    const loadRes = await executeCustomDbAction<{
      recibos: Array<{ id: string; contenido: string }>;
      year: number;
      lastSeq: number;
      nextSeq: number;
      nextCorrelativo: string;
    }>({
      table: 'investigaciones_kant',
      action: 'load_honorarios_data',
      year,
    });

    if (loadRes.error) {
      console.error('Error cargando Honorarios desde Postgres:', loadRes.error.message);
      const localList = sortRecibosClientesDesc(readLocalRecibosClientes());
      const fallbackCorr = computeNextCorrelativoFromList(localList, year);
      return {
        recibos: localList,
        nextCorrelativo: fallbackCorr,
        cloudSynced: false,
        error: loadRes.error.message,
      };
    }

    const cloudMap = new Map<string, ReciboCliente>();
    const rows = Array.isArray(loadRes.data?.recibos) ? loadRes.data.recibos : [];
    rows.forEach((item: any) => {
      try {
        if (!item?.contenido) return;
        const parsed = typeof item.contenido === 'string' ? JSON.parse(item.contenido) : item.contenido;
        if (parsed && (parsed.id || parsed.numeroRecibo)) {
          const key = String(parsed.id || parsed.numeroRecibo);
          cloudMap.set(key, { ...parsed, cloudId: item.id || parsed.cloudId });
        }
      } catch { }
    });

    const lista = sortRecibosClientesDesc(Array.from(cloudMap.values()));
    const nextCorrelativo = loadRes.data?.nextCorrelativo || computeNextCorrelativoFromList(lista, year);

    try {
      localStorage.setItem(STORAGE_KEY_RECIBOS_CLIENTES, JSON.stringify(lista));
      localStorage.setItem(STORAGE_KEY_CORRELATIVO_HONORARIOS, nextCorrelativo);
    } catch { }

    return setCachedValue(cacheKey, {
      recibos: lista,
      nextCorrelativo,
      cloudSynced: true,
    });
  });
}

export async function supabaseGetRecibosClientes(): Promise<ReciboCliente[]> {
  const res = await supabaseLoadHonorariosData();
  return res.recibos;
}

export async function supabaseEmitirReciboCliente(
  recibo: ReciboCliente,
  targetYear?: number
): Promise<EmitirReciboResult> {
  const res = await executeCustomDbAction<EmitirReciboResult>(
    {
      table: 'investigaciones_kant',
      action: 'emit_recibo_honorario',
      recibo,
      year: targetYear,
    },
    25000
  );

  if (res.error || !res.data?.recibo) {
    const errMsg = res.error?.message || 'La base de datos no confirmó el guardado del recibo ni del correlativo.';
    console.error('Error emitiendo recibo de honorarios en Postgres:', res.error || res);
    throw new Error(errMsg);
  }

  invalidateMemCache('honorarios:');
  bumpTableVersion('investigaciones_kant');

  const savedRecibo = res.data.recibo;
  const nextCorrelativo = res.data.nextCorrelativo;

  // Actualizar respaldo local solo después de confirmar persistencia real en la nube
  try {
    const current = readLocalRecibosClientes();
    const filtered = current.filter(
      r => r.id !== savedRecibo.id && r.numeroRecibo !== savedRecibo.numeroRecibo
    );
    const updatedList = sortRecibosClientesDesc([savedRecibo, ...filtered]);
    localStorage.setItem(STORAGE_KEY_RECIBOS_CLIENTES, JSON.stringify(updatedList));
    if (nextCorrelativo) {
      localStorage.setItem(STORAGE_KEY_CORRELATIVO_HONORARIOS, nextCorrelativo);
    }
  } catch { }

  return res.data;
}

export async function supabaseSaveReciboCliente(recibo: ReciboCliente): Promise<boolean> {
  await supabaseEmitirReciboCliente(recibo);
  return true;
}

export interface AnularReciboResult {
  deleted: boolean;
  deletedCount: number;
  year: number;
  lastSeq: number;
  nextSeq: number;
  nextCorrelativo: string;
}

export async function supabaseAnularReciboCliente(
  reciboId: string,
  numeroRecibo?: string,
  cloudId?: string,
  autor?: string
): Promise<AnularReciboResult> {
  let targetYear = new Date().getFullYear();
  if (numeroRecibo) {
    const m = String(numeroRecibo).match(/^RD-REC-(\d{4})-/i);
    if (m) targetYear = parseInt(m[1], 10);
  }

  const res = await executeCustomDbAction<{
    deletedCount: number;
    year: number;
    lastSeq: number;
    nextSeq: number;
    nextCorrelativo: string;
  }>(
    {
      table: 'investigaciones_kant',
      action: 'delete_recibo_honorario',
      reciboId,
      numeroRecibo,
      cloudId,
      year: targetYear,
      autor,
    },
    25000
  );

  if (res.error || !res.data?.nextCorrelativo) {
    const errMsg = res.error?.message || 'La base de datos no confirmó la anulación del recibo.';
    console.error('Error eliminando recibo de honorarios en Postgres:', res.error || res);
    throw new Error(errMsg);
  }

  invalidateMemCache('honorarios:');
  bumpTableVersion('investigaciones_kant');

  try {
    const current = readLocalRecibosClientes();
    const filtered = current.filter(
      r => r.id !== reciboId && (!numeroRecibo || r.numeroRecibo !== numeroRecibo)
    );
    localStorage.setItem(STORAGE_KEY_RECIBOS_CLIENTES, JSON.stringify(filtered));
    localStorage.setItem(STORAGE_KEY_CORRELATIVO_HONORARIOS, res.data.nextCorrelativo);
  } catch { }

  return {
    deleted: true,
    deletedCount: Number(res.data.deletedCount) || 0,
    year: res.data.year || targetYear,
    lastSeq: Number(res.data.lastSeq) || 0,
    nextSeq: Number(res.data.nextSeq) || 1,
    nextCorrelativo: res.data.nextCorrelativo,
  };
}

export async function supabaseDeleteReciboCliente(
  reciboId: string,
  numeroRecibo?: string,
  cloudId?: string
): Promise<boolean> {
  await supabaseAnularReciboCliente(reciboId, numeroRecibo, cloudId);
  return true;
}

export function computeNextCorrelativoRecibo(recibos: ReciboCliente[], targetYear?: number): string {
  return computeNextCorrelativoFromList(recibos || [], targetYear || new Date().getFullYear());
}

export async function supabaseGetNextCorrelativoRecibo(targetYear?: number): Promise<string> {
  const year = targetYear || new Date().getFullYear();
  const res = await executeCustomDbAction<{ nextCorrelativo: string }>({
    table: 'investigaciones_kant',
    action: 'get_honorarios_correlativo',
    year,
  });

  if (!res.error && res.data?.nextCorrelativo) {
    try {
      localStorage.setItem(STORAGE_KEY_CORRELATIVO_HONORARIOS, res.data.nextCorrelativo);
    } catch { }
    return res.data.nextCorrelativo;
  }

  if (res.error) {
    console.error('Error consultando correlativo de honorarios:', res.error.message);
  }

  return computeNextCorrelativoFromList(readLocalRecibosClientes(), year);
}

// -------------------------------------------------------------
// 14B. REQUISICIONES DE PAGO (JEFATURA - RD-REQ-YYYY-NNN)
// -------------------------------------------------------------
const STORAGE_KEY_REQUISICIONES_PAGO = 'rd_requisiciones_pago_v1';
const STORAGE_KEY_CORRELATIVO_REQUISICIONES = 'rd_correlativo_requisiciones_v1';

export interface RequisicionesSyncData {
  requisiciones: RequisicionPago[];
  nextCorrelativo: string;
  cloudSynced: boolean;
  error?: string;
}

export interface EmitirRequisicionResult {
  requisicion: RequisicionPago;
  correlativoAsignado: string;
  nextCorrelativo: string;
  seq: number;
}

function readLocalRequisiciones(): RequisicionPago[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_REQUISICIONES_PAGO);
    if (raw) {
      const parsed: RequisicionPago[] = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter(r => Boolean(r && (r.id || r.numeroRequisicion)));
      }
    }
  } catch { }
  return [];
}

function computeNextRequisicionFromList(list: RequisicionPago[], year: number): string {
  const prefix = `RD-REQ-${year}-`;
  let maxNum = 0;
  list.forEach(r => {
    const numStr = r.numeroRequisicion || '';
    if (numStr.startsWith(prefix)) {
      const tail = numStr.slice(prefix.length).split('-')[0];
      const num = parseInt(tail, 10);
      if (!isNaN(num) && num > maxNum) maxNum = num;
    }
  });
  return `${prefix}${(maxNum + 1).toString().padStart(3, '0')}`;
}

export function sortRequisicionesDesc(list: RequisicionPago[]): RequisicionPago[] {
  return [...list].sort((a, b) =>
    compareCorrelativoNumbersDesc(
      a.numeroRequisicion,
      b.numeroRequisicion,
      a.created_at || a.fecha,
      b.created_at || b.fecha
    )
  );
}

export async function supabaseLoadRequisicionesData(targetYear?: number, forceRefresh = false): Promise<RequisicionesSyncData> {
  const year = targetYear || new Date().getFullYear();
  const cacheKey = `requisiciones:load:${year}`;
  if (forceRefresh === true) invalidateMemCache('requisiciones:');
  const cached = getCachedValue<RequisicionesSyncData>(cacheKey, 60000);
  if (cached) return cached;

  return runDeduplicated(cacheKey, async () => {
    const loadRes = await executeCustomDbAction<{
      requisiciones: Array<{ id: string; contenido: string }>;
      year: number;
      lastSeq: number;
      nextSeq: number;
      nextCorrelativo: string;
    }>({
      table: 'investigaciones_kant',
      action: 'load_requisiciones_data',
      year,
    });

    if (loadRes.error) {
      console.error('Error cargando Requisiciones desde Postgres:', loadRes.error.message);
      const localList = sortRequisicionesDesc(readLocalRequisiciones());
      return {
        requisiciones: localList,
        nextCorrelativo: computeNextRequisicionFromList(localList, year),
        cloudSynced: false,
        error: loadRes.error.message,
      };
    }

    const cloudMap = new Map<string, RequisicionPago>();
    const rows = Array.isArray(loadRes.data?.requisiciones) ? loadRes.data.requisiciones : [];
    rows.forEach((item: any) => {
      try {
        if (!item?.contenido) return;
        const parsed = typeof item.contenido === 'string' ? JSON.parse(item.contenido) : item.contenido;
        if (parsed && (parsed.id || parsed.numeroRequisicion)) {
          const key = String(parsed.id || parsed.numeroRequisicion);
          cloudMap.set(key, { ...parsed, cloudId: item.id || parsed.cloudId });
        }
      } catch { }
    });

    const lista = sortRequisicionesDesc(Array.from(cloudMap.values()));
    const nextCorrelativo = loadRes.data?.nextCorrelativo || computeNextRequisicionFromList(lista, year);

    try {
      localStorage.setItem(STORAGE_KEY_REQUISICIONES_PAGO, JSON.stringify(lista));
      localStorage.setItem(STORAGE_KEY_CORRELATIVO_REQUISICIONES, nextCorrelativo);
    } catch { }

    return setCachedValue(cacheKey, {
      requisiciones: lista,
      nextCorrelativo,
      cloudSynced: true,
    });
  });
}

export async function supabaseEmitirRequisicionPago(
  requisicion: RequisicionPago,
  targetYear?: number
): Promise<EmitirRequisicionResult> {
  const res = await executeCustomDbAction<EmitirRequisicionResult>(
    {
      table: 'investigaciones_kant',
      action: 'emit_requisicion_pago',
      requisicion,
      year: targetYear,
    },
    25000
  );

  if (res.error || !res.data?.requisicion) {
    throw new Error(res.error?.message || 'La base de datos no confirmó la emisión de la requisición.');
  }

  invalidateMemCache('requisiciones:');
  bumpTableVersion('investigaciones_kant');

  const saved = res.data.requisicion;
  const nextCorrelativo = res.data.nextCorrelativo;

  try {
    const current = readLocalRequisiciones().filter(
      r => r.id !== saved.id && r.numeroRequisicion !== saved.numeroRequisicion
    );
    const updatedList = sortRequisicionesDesc([saved, ...current]);
    localStorage.setItem(STORAGE_KEY_REQUISICIONES_PAGO, JSON.stringify(updatedList));
    if (nextCorrelativo) {
      localStorage.setItem(STORAGE_KEY_CORRELATIVO_REQUISICIONES, nextCorrelativo);
    }
  } catch { }

  return res.data;
}

export async function supabaseUpdateRequisicionEstado(
  cloudId: string,
  estado: 'Emitida' | 'Pagada'
): Promise<RequisicionPago> {
  const res = await executeCustomDbAction<{ requisicion: RequisicionPago }>(
    {
      table: 'investigaciones_kant',
      action: 'update_requisicion_estado',
      cloudId,
      estado,
    },
    15000
  );

  if (res.error || !res.data?.requisicion) {
    throw new Error(res.error?.message || 'No se pudo actualizar el estado de la requisición.');
  }

  invalidateMemCache('requisiciones:');
  bumpTableVersion('investigaciones_kant');
  return res.data.requisicion;
}

export async function supabaseAnularRequisicionPago(
  requisicionId: string,
  numeroRequisicion?: string,
  cloudId?: string,
  autor?: string
): Promise<AnularReciboResult> {
  let targetYear = new Date().getFullYear();
  if (numeroRequisicion) {
    const m = String(numeroRequisicion).match(/^RD-REQ-(\d{4})-/i);
    if (m) targetYear = parseInt(m[1], 10);
  }

  const res = await executeCustomDbAction<{
    deletedCount: number;
    year: number;
    lastSeq: number;
    nextSeq: number;
    nextCorrelativo: string;
  }>(
    {
      table: 'investigaciones_kant',
      action: 'delete_requisicion_pago',
      requisicionId,
      numeroRequisicion,
      cloudId,
      year: targetYear,
      autor,
    },
    25000
  );

  if (res.error || !res.data?.nextCorrelativo) {
    throw new Error(res.error?.message || 'La base de datos no confirmó la anulación de la requisición.');
  }

  invalidateMemCache('requisiciones:');
  bumpTableVersion('investigaciones_kant');

  try {
    const filtered = readLocalRequisiciones().filter(
      r => r.id !== requisicionId && (!numeroRequisicion || r.numeroRequisicion !== numeroRequisicion)
    );
    localStorage.setItem(STORAGE_KEY_REQUISICIONES_PAGO, JSON.stringify(filtered));
    localStorage.setItem(STORAGE_KEY_CORRELATIVO_REQUISICIONES, res.data.nextCorrelativo);
  } catch { }

  return {
    deleted: true,
    deletedCount: Number(res.data.deletedCount) || 0,
    year: res.data.year || targetYear,
    lastSeq: Number(res.data.lastSeq) || 0,
    nextSeq: Number(res.data.nextSeq) || 1,
    nextCorrelativo: res.data.nextCorrelativo,
  };
}

// -------------------------------------------------------------
// 15. TAREAS ASIGNADAS, CANDIDATOS, BIBLIOTECA Y CARGA AGRUPADA (BATCH)
// -------------------------------------------------------------
export function invalidateTareasCache() {
  invalidateMemCache('tareas:');
  bumpTableVersion('tareas_asignadas');
}

export async function supabaseGetTareasAsignadas(forceRefresh = false): Promise<any[]> {
  if (forceRefresh) invalidateTareasCache();
  const cached = getCachedValue<any[]>('tareas:all', 45000);
  if (cached) return cached;

  return runDeduplicated('tareas:all', async () => {
    const { data, error } = await supabase
      .from('tareas_asignadas')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error || !Array.isArray(data)) return [];
    return setCachedValue('tareas:all', data);
  });
}

export function invalidateCandidatosCache() {
  invalidateMemCache('candidatos:');
  bumpTableVersion('candidatos_bolsa');
}

export async function supabaseGetCandidatosBolsa(forceRefresh = false): Promise<any[]> {
  if (forceRefresh) invalidateCandidatosCache();
  const cached = getCachedValue<any[]>('candidatos:all', 60000);
  if (cached) return cached;

  return runDeduplicated('candidatos:all', async () => {
    const { data, error } = await supabase
      .from('candidatos_bolsa')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(100);
    if (error || !Array.isArray(data)) return [];
    return setCachedValue('candidatos:all', data);
  });
}

export function invalidateBibliotecaCache() {
  invalidateMemCache('biblioteca_bitacoras:');
  bumpTableVersion('bitacoras');
}

export async function supabaseGetBitacorasBiblioteca(forceRefresh = false): Promise<any[]> {
  if (forceRefresh) invalidateBibliotecaCache();
  const cached = getCachedValue<any[]>('biblioteca_bitacoras:all', 60000);
  if (cached) return cached;

  return runDeduplicated('biblioteca_bitacoras:all', async () => {
    const { data, error } = await supabase
      .from('bitacoras')
      .select('id, user_name, fecha, pdf_url, actuaciones, evidences, created_at')
      .order('fecha', { ascending: false })
      .limit(120);
    if (error || !Array.isArray(data)) return [];
    return setCachedValue('biblioteca_bitacoras:all', data);
  });
}

export async function supabaseBootstrapAdmin(isSistemas = false, includeStatic = true): Promise<{
  bitacoras: any[];
  allDrafts: any[];
  expedientes: any[];
  investigaciones: any[];
  unreadChatRows: any[];
  pendingGastosCount: number;
  nuevosCandidatosCount: number;
  notifRows: any[];
}> {
  const queries: DbBatchSubQuery[] = [
    {
      key: 'bitacoras',
      table: 'bitacoras',
      columns: BITACORA_LIST_COLUMNS,
      order: [{ col: 'fecha', ascending: false }, { col: 'created_at', ascending: false }],
      limit: 150,
    },
    {
      key: 'all_drafts',
      table: 'bitacora_drafts',
      columns: 'id, fecha, draft_data, updated_at',
      order: [{ col: 'updated_at', ascending: false }],
      limit: 50,
      noStore: true,
    },
    ...(includeStatic
      ? ([
        {
          key: 'expedientes',
          table: 'expedientes',
          columns: '*',
          order: [{ col: 'created_at', ascending: false }],
        },
        {
          key: 'investigaciones',
          table: 'investigaciones_kant',
          columns: 'id, titulo, categoria, contenido, autor, tags, created_at, archivos_url',
          filters: [{
            type: 'not',
            col: 'categoria',
            op: 'in',
            val: '("recibo_nomina","notificacion_empleado","recibo_honorario","correlativo_honorario","requisicion_pago","correlativo_requisicion","system_users_directory","system_deleted_users_history","nomina_plantilla","cliente_fijo","constancia_laboral","evento_agenda","expediente_alias_fusion")'
          }],
          order: [{ col: 'created_at', ascending: false }],
          limit: 30,
        },
        {
          key: 'exp_aliases',
          table: 'investigaciones_kant',
          columns: 'contenido',
          filters: [{ type: 'eq', col: 'categoria', val: 'expediente_alias_fusion' }],
          order: [{ col: 'created_at', ascending: false }],
          limit: 1,
        },
      ] as DbBatchSubQuery[])
      : []),
    {
      key: 'unread_chat',
      table: 'chat_messages',
      columns: 'id, sender_name, recipient_name, mensaje, created_at, leido',
      filters: [{ type: 'eq', col: 'leido', val: false }],
      order: [{ col: 'created_at', ascending: false }],
    },
    {
      key: 'candidatos_count',
      table: 'candidatos_bolsa',
      columns: 'id',
      head: true,
      count: 'exact',
      filters: [{ type: 'eq', col: 'estado', val: 'nuevo' }],
    },
  ];

  if (isSistemas) {
    queries.push({
      key: 'notifs',
      table: 'investigaciones_kant',
      columns: 'id, titulo, categoria, contenido, created_at',
      filters: [{ type: 'eq', col: 'categoria', val: 'notificacion_empleado' }],
      order: [{ col: 'created_at', ascending: false }],
      limit: 40,
    });
  }

  const batchRes = await executeDbBatch(queries);
  const res = batchRes.data || {};

  const rawBitacoras = Array.isArray(res.bitacoras?.data) ? res.bitacoras.data : [];
  const bitacoras = mapRawBitacoras(rawBitacoras);
  setCachedValue('bitacoras:all', bitacoras);

  const rawDrafts = Array.isArray(res.all_drafts?.data) ? res.all_drafts.data : [];
  const allDrafts = mapAllDraftsRows(rawDrafts);
  setCachedValue('all_drafts:50', allDrafts);

  let expedientes: any[] = [];
  if (includeStatic) {
    const aliasRow = Array.isArray(res.exp_aliases?.data) ? res.exp_aliases.data[0] : null;
    if (aliasRow?.contenido) {
      try {
        const parsedAliases = typeof aliasRow.contenido === 'string' ? JSON.parse(aliasRow.contenido) : aliasRow.contenido;
        if (parsedAliases && typeof parsedAliases === 'object') {
          writeLocalExpedienteAliases({ ...parsedAliases, ...readLocalExpedienteAliases() });
        }
      } catch { }
    }
    const rawExp = Array.isArray(res.expedientes?.data) ? res.expedientes.data : [];
    const expFormatted = formatExpedientesFromRaw(rawExp, rawBitacoras.slice(0, 120));
    setCachedValue('expedientes:all', expFormatted);
    expedientes = expFormatted.expedientes;
  }

  const investigaciones = includeStatic && Array.isArray(res.investigaciones?.data)
    ? res.investigaciones.data
    : [];
  if (includeStatic) {
    setCachedValue('investigaciones:all', investigaciones);
  }

  return {
    bitacoras,
    allDrafts,
    expedientes,
    investigaciones,
    unreadChatRows: Array.isArray(res.unread_chat?.data) ? res.unread_chat.data : [],
    pendingGastosCount: 0,
    nuevosCandidatosCount: typeof res.candidatos_count?.count === 'number' ? res.candidatos_count.count : 0,
    notifRows: Array.isArray(res.notifs?.data) ? res.notifs.data : [],
  };
}

export async function supabaseBootstrapEmployee(userName: string): Promise<{
  myBitacoras: any[];
  expedientes: any[];
  unreadChatRows: any[];
  notifRows: any[];
  tareasRows: any[];
}> {
  const cleanUser = (userName || '').trim().toLowerCase();
  const userFilters = buildBitacoraUserFilters(cleanUser);

  const queries: DbBatchSubQuery[] = [
    {
      key: 'my_bitacoras',
      table: 'bitacoras',
      columns: BITACORA_LIST_COLUMNS,
      filters: userFilters,
      order: [{ col: 'fecha', ascending: false }, { col: 'created_at', ascending: false }],
      limit: 150,
    },
    {
      key: 'expedientes',
      table: 'expedientes',
      columns: '*',
      order: [{ col: 'created_at', ascending: false }],
    },
    {
      key: 'aux_bitacoras',
      table: 'bitacoras',
      columns: 'id,fecha,user_name,actuaciones,ingresos',
      order: [{ col: 'fecha', ascending: false }],
      limit: 120,
    },
    {
      key: 'unread_chat',
      table: 'chat_messages',
      columns: 'id, sender_name, recipient_name, mensaje, created_at, leido',
      filters: [{ type: 'eq', col: 'leido', val: false }],
      order: [{ col: 'created_at', ascending: false }],
    },
    {
      key: 'notifs',
      table: 'investigaciones_kant',
      columns: 'id, titulo, categoria, contenido, created_at',
      filters: [{ type: 'eq', col: 'categoria', val: 'notificacion_empleado' }],
      order: [{ col: 'created_at', ascending: false }],
      limit: 40,
    },
    {
      key: 'tareas',
      table: 'tareas_asignadas',
      columns: '*',
      order: [{ col: 'created_at', ascending: false }],
      limit: 100,
    },
    {
      key: 'exp_aliases',
      table: 'investigaciones_kant',
      columns: 'contenido',
      filters: [{ type: 'eq', col: 'categoria', val: 'expediente_alias_fusion' }],
      order: [{ col: 'created_at', ascending: false }],
      limit: 1,
    },
  ];

  const batchRes = await executeDbBatch(queries);
  const res = batchRes.data || {};

  const myBitacoras = mapRawBitacoras(Array.isArray(res.my_bitacoras?.data) ? res.my_bitacoras.data : []);
  if (cleanUser) setCachedValue(`bitacoras:${cleanUser}`, myBitacoras);

  const aliasRowEmp = Array.isArray(res.exp_aliases?.data) ? res.exp_aliases.data[0] : null;
  if (aliasRowEmp?.contenido) {
    try {
      const parsedAliases = typeof aliasRowEmp.contenido === 'string' ? JSON.parse(aliasRowEmp.contenido) : aliasRowEmp.contenido;
      if (parsedAliases && typeof parsedAliases === 'object') {
        writeLocalExpedienteAliases({ ...parsedAliases, ...readLocalExpedienteAliases() });
      }
    } catch { }
  }

  const rawExp = Array.isArray(res.expedientes?.data) ? res.expedientes.data : [];
  const rawAuxBits = Array.isArray(res.aux_bitacoras?.data) ? res.aux_bitacoras.data : [];
  const expFormatted = formatExpedientesFromRaw(rawExp, rawAuxBits);
  setCachedValue('expedientes:all', expFormatted);

  const tareasRows = Array.isArray(res.tareas?.data) ? res.tareas.data : [];
  setCachedValue('tareas:all', tareasRows);

  return {
    myBitacoras,
    expedientes: expFormatted.expedientes,
    unreadChatRows: Array.isArray(res.unread_chat?.data) ? res.unread_chat.data : [],
    notifRows: Array.isArray(res.notifs?.data) ? res.notifs.data : [],
    tareasRows,
  };
}

export function doesKantNotificationMatchUser(
  targetUser?: string | null,
  targetEmail?: string | null,
  loggedName?: string | null,
  loggedEmail?: string | null
): boolean {
  const cleanTargetRaw = String(targetUser || '').trim();
  const cleanTargetEmail = String(targetEmail || '').toLowerCase().trim();
  const cleanLoggedEmail = String(loggedEmail || '').toLowerCase().trim();

  if (!cleanTargetRaw && !cleanTargetEmail) return true;
  if (cleanTargetEmail && cleanLoggedEmail && cleanTargetEmail === cleanLoggedEmail) {
    return true;
  }

  const norm = (s: string) =>
    String(s || '')
      .replace(/\([^)]*\)/g, ' ')
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-z0-9\s]/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();

  const tNorm = norm(cleanTargetRaw);
  const uNorm = norm(String(loggedName || ''));
  if (!tNorm || !uNorm) return false;
  if (tNorm === uNorm) return true;
  if (uNorm.includes('oscar') && tNorm.includes('oscar')) return true;

  const uTokens = uNorm.split(' ').filter((w) => w.length >= 2);
  const tTokens = tNorm.split(' ').filter((w) => w.length >= 2);
  if (uTokens.length === 0 || tTokens.length === 0) return false;

  const uSet = new Set(uTokens);
  const tSet = new Set(tTokens);

  if (uTokens.length >= 2 && uTokens.every((w) => tSet.has(w))) return true;
  if (tTokens.length >= 2 && tTokens.every((w) => uSet.has(w))) return true;

  if (uTokens.length === 1 && uTokens[0].length >= 4 && tSet.has(uTokens[0])) return true;
  if (tTokens.length === 1 && tTokens[0].length >= 4 && uSet.has(tTokens[0])) return true;

  return false;
}

export async function supabaseConfirmNotifRead(
  cloudRowId: string | number | undefined,
  notifId: string | number,
  confirmedBy: string
): Promise<{ confirmedAt: string }> {
  const fallbackIso = new Date().toISOString();
  const notifIdStr = String(notifId || '').trim();
  try {
    localStorage.setItem(`rd_notif_read_${notifIdStr}`, 'true');
    localStorage.setItem(`rd_notif_confirmed_${notifIdStr}`, fallbackIso);
    const localRaw = localStorage.getItem('rd_local_employee_notifications');
    if (localRaw) {
      const list = JSON.parse(localRaw);
      if (Array.isArray(list)) {
        const updatedList = list.map((item: any) =>
          item && String(item.id) === notifIdStr
            ? { ...item, read: true, confirmedAt: item.confirmedAt || fallbackIso }
            : item
        );
        localStorage.setItem('rd_local_employee_notifications', JSON.stringify(updatedList));
      }
    }
  } catch { }

  try {
    let rows: any[] = [];
    if (cloudRowId) {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('id, contenido')
        .eq('id', cloudRowId)
        .limit(1);
      if (!error && Array.isArray(data) && data.length > 0) {
        rows = data;
      }
    }

    if (rows.length === 0 && notifIdStr) {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('id, contenido')
        .eq('categoria', 'notificacion_empleado')
        .ilike('contenido', `%${notifIdStr}%`)
        .limit(5);
      if (!error && Array.isArray(data)) {
        rows = data;
      }
    }

    let finalConfirmedAt = fallbackIso;
    for (const row of rows) {
      try {
        const parsed = typeof row.contenido === 'string'
          ? JSON.parse(row.contenido || '{}')
          : (row.contenido || {});
        if (notifIdStr && parsed?.id && String(parsed.id) !== notifIdStr) continue;
        const confirmedAt = parsed.confirmedAt || fallbackIso;
        finalConfirmedAt = confirmedAt;
        const updated = {
          ...parsed,
          read: true,
          confirmedBy: parsed.confirmedBy || confirmedBy || parsed.target_user || 'Personal',
          confirmedAt
        };
        await supabase
          .from('investigaciones_kant')
          .update({ contenido: JSON.stringify(updated) })
          .eq('id', row.id);
      } catch { }
    }

    if (rows.length > 0) {
      try {
        localStorage.setItem(`rd_notif_confirmed_${notifIdStr}`, finalConfirmedAt);
      } catch { }
      return { confirmedAt: finalConfirmedAt };
    }
  } catch { }

  return { confirmedAt: fallbackIso };
}

// -------------------------------------------------------------
// DIRECTORIO DE CLIENTES FIJOS (TELÉFONOS & PAPELERA AUDITABLE)
// -------------------------------------------------------------
const STORAGE_KEY_CLIENTES_FIJOS = 'rd_clientes_fijos_v1';
const CACHE_KEY_CLIENTES_FIJOS = 'clientes_fijos:all';

function sortClientesFijosList(list: ClienteFijo[]): ClienteFijo[] {
  return [...list].sort((a, b) => {
    if (a.estado !== b.estado) return a.estado === 'activo' ? -1 : 1;
    return (a.nombre || '').localeCompare(b.nombre || '', 'es', { sensitivity: 'base' });
  });
}

function readLocalClientesFijos(): ClienteFijo[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CLIENTES_FIJOS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? sortClientesFijosList(parsed) : [];
  } catch {
    return [];
  }
}

function writeLocalClientesFijos(list: ClienteFijo[]): ClienteFijo[] {
  const sorted = sortClientesFijosList(list);
  try {
    localStorage.setItem(STORAGE_KEY_CLIENTES_FIJOS, JSON.stringify(sorted));
  } catch { }
  setCachedValue(CACHE_KEY_CLIENTES_FIJOS, sorted);
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent('rd_clientes_fijos_updated'));
  }
  return sorted;
}

function parseClienteFijoRow(row: any): ClienteFijo | null {
  try {
    if (!row?.contenido) return null;
    const parsed = typeof row.contenido === 'string' ? JSON.parse(row.contenido) : row.contenido;
    if (!parsed?.id || !parsed?.nombre) return null;
    return {
      ...parsed,
      cloudId: row.id ? String(row.id) : parsed.cloudId,
      estado: parsed.estado === 'archivado' ? 'archivado' : 'activo',
      createdAt: parsed.createdAt || row.created_at || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function supabaseGetClientesFijos(forceRefresh = false): Promise<ClienteFijo[]> {
  if (forceRefresh) invalidateMemCache('clientes_fijos:');
  const cached = getCachedValue<ClienteFijo[]>(CACHE_KEY_CLIENTES_FIJOS, 60000);
  if (cached) return cached;

  return runDeduplicated(CACHE_KEY_CLIENTES_FIJOS, async () => {
    try {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('id, contenido, created_at')
        .eq('categoria', 'cliente_fijo')
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('Error cargando Clientes Fijos desde Supabase:', error.message);
        return readLocalClientesFijos();
      }

      const byId = new Map<string, ClienteFijo>();
      for (const row of data || []) {
        const parsed = parseClienteFijoRow(row);
        if (!parsed) continue;
        const existing = byId.get(parsed.id);
        const existingTs = existing?.updatedAt || existing?.createdAt || '';
        const incomingTs = parsed.updatedAt || parsed.createdAt || '';
        if (!existing || incomingTs >= existingTs) {
          byId.set(parsed.id, parsed);
        }
      }

      const sorted = sortClientesFijosList(Array.from(byId.values()));
      try {
        localStorage.setItem(STORAGE_KEY_CLIENTES_FIJOS, JSON.stringify(sorted));
      } catch { }
      return setCachedValue(CACHE_KEY_CLIENTES_FIJOS, sorted);
    } catch (err) {
      console.warn('Error de red cargando Clientes Fijos:', err);
      return readLocalClientesFijos();
    }
  });
}

async function resolveClienteFijoCloudId(cliente: ClienteFijo): Promise<string | undefined> {
  if (cliente.cloudId) return cliente.cloudId;
  const { data } = await supabase
    .from('investigaciones_kant')
    .select('id, contenido')
    .eq('categoria', 'cliente_fijo')
    .ilike('contenido', `%${cliente.id}%`)
    .limit(5);

  const match = (data || []).find((row: any) => parseClienteFijoRow(row)?.id === cliente.id);
  return match?.id ? String(match.id) : undefined;
}

export async function supabaseSaveClienteFijo(cliente: ClienteFijo): Promise<ClienteFijo> {
  const nowIso = new Date().toISOString();
  const payload: ClienteFijo = {
    ...cliente,
    nombre: cliente.nombre.trim(),
    contactoNombre: cliente.contactoNombre?.trim() || undefined,
    telefonoPrincipal: cliente.telefonoPrincipal.trim(),
    telefonoAlterno: cliente.telefonoAlterno?.trim() || undefined,
    email: cliente.email?.trim() || undefined,
    cedulaRif: cliente.cedulaRif?.trim() || undefined,
    direccion: cliente.direccion?.trim() || undefined,
    nota: cliente.nota?.trim() || undefined,
    estado: cliente.estado === 'archivado' ? 'archivado' : 'activo',
    createdAt: cliente.createdAt || nowIso,
    updatedAt: cliente.updatedAt || nowIso,
  };

  const cloudId = await resolveClienteFijoCloudId(payload);
  const titulo = payload.cedulaRif ? `${payload.nombre} (${payload.cedulaRif})` : payload.nombre;
  const serialized = JSON.stringify({ ...payload, cloudId });

  if (cloudId) {
    const { error } = await supabase
      .from('investigaciones_kant')
      .update({
        titulo,
        autor: payload.updatedBy || payload.createdBy || 'Equipo',
        contenido: serialized,
        tags: ['cliente_fijo', payload.estado],
      })
      .eq('id', cloudId);

    if (error) {
      throw new Error(error.message || 'No se pudo actualizar el cliente fijo en la nube.');
    }
    payload.cloudId = cloudId;
  } else {
    const { data, error } = await supabase
      .from('investigaciones_kant')
      .insert({
        titulo,
        categoria: 'cliente_fijo',
        autor: payload.createdBy || 'Equipo',
        contenido: JSON.stringify(payload),
        tags: ['cliente_fijo', payload.estado],
      })
      .select('id');

    if (error) {
      throw new Error(error.message || 'No se pudo guardar el cliente fijo en la nube.');
    }
    const insertedId = Array.isArray(data) && data[0]?.id ? String(data[0].id) : undefined;
    if (insertedId) payload.cloudId = insertedId;
  }

  invalidateMemCache('clientes_fijos:');
  bumpTableVersion('investigaciones_kant');

  const localCurrent = readLocalClientesFijos().filter(c => c.id !== payload.id);
  writeLocalClientesFijos([payload, ...localCurrent]);
  return payload;
}

export async function supabaseArchiveClienteFijo(
  cliente: ClienteFijo,
  archivedBy: string
): Promise<ClienteFijo> {
  const nowIso = new Date().toISOString();
  return supabaseSaveClienteFijo({
    ...cliente,
    estado: 'archivado',
    archivedBy: archivedBy || 'Usuario',
    archivedAt: nowIso,
    updatedBy: archivedBy || 'Usuario',
    updatedAt: nowIso,
  });
}

export async function supabaseRestoreClienteFijo(
  cliente: ClienteFijo,
  restoredBy: string
): Promise<ClienteFijo> {
  const nowIso = new Date().toISOString();
  const next: ClienteFijo = {
    ...cliente,
    estado: 'activo',
    archivedBy: undefined,
    archivedAt: undefined,
    restoredBy: restoredBy || 'Jefatura',
    restoredAt: nowIso,
    updatedBy: restoredBy || 'Jefatura',
    updatedAt: nowIso,
  };
  return supabaseSaveClienteFijo(next);
}

export async function supabaseDeleteClienteFijoPermanent(cliente: ClienteFijo): Promise<void> {
  const cloudId = await resolveClienteFijoCloudId(cliente);
  if (cloudId) {
    const { error } = await supabase
      .from('investigaciones_kant')
      .delete()
      .eq('id', cloudId);

    if (error) {
      throw new Error(error.message || 'No se pudo eliminar definitivamente el registro en la nube.');
    }
  }

  invalidateMemCache('clientes_fijos:');
  bumpTableVersion('investigaciones_kant');

  const localFiltered = readLocalClientesFijos().filter(c => c.id !== cliente.id);
  writeLocalClientesFijos(localFiltered);
}

// -------------------------------------------------------------
// CONSTANCIAS Y CARTAS LABORALES (SOLO JEFATURA)
// -------------------------------------------------------------
const STORAGE_KEY_CONSTANCIAS = 'rd_constancias_laborales_v1';
const CACHE_KEY_CONSTANCIAS = 'constancias_laborales:all';

function sortConstanciasDesc(list: ConstanciaLaboral[]): ConstanciaLaboral[] {
  return [...list].sort((a, b) => (b.createdAt || b.fechaEmision || '').localeCompare(a.createdAt || a.fechaEmision || ''));
}

function readLocalConstancias(): ConstanciaLaboral[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_CONSTANCIAS);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed)
      ? sortConstanciasDesc(parsed.map((item: ConstanciaLaboral) => normalizeConstanciaTextData(item).next))
      : [];
  } catch {
    return [];
  }
}

function writeLocalConstancias(list: ConstanciaLaboral[]): ConstanciaLaboral[] {
  const sorted = sortConstanciasDesc(list);
  try {
    localStorage.setItem(STORAGE_KEY_CONSTANCIAS, JSON.stringify(sorted));
  } catch { }
  setCachedValue(CACHE_KEY_CONSTANCIAS, sorted);
  return sorted;
}

function parseConstanciaRow(row: any): ConstanciaLaboral | null {
  try {
    if (!row?.contenido) return null;
    const parsed = typeof row.contenido === 'string' ? JSON.parse(row.contenido) : row.contenido;
    if (!parsed?.id || !parsed?.trabajadorNombre) return null;
    return {
      ...parsed,
      cloudId: row.id ? String(row.id) : parsed.cloudId,
      createdAt: parsed.createdAt || row.created_at || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function supabaseGetConstanciasLaborales(forceRefresh = false): Promise<ConstanciaLaboral[]> {
  if (forceRefresh) invalidateMemCache('constancias_laborales:');
  const cached = getCachedValue<ConstanciaLaboral[]>(CACHE_KEY_CONSTANCIAS, 60000);
  if (cached) return cached;

  return runDeduplicated(CACHE_KEY_CONSTANCIAS, async () => {
    try {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('id, contenido, created_at')
        .eq('categoria', 'constancia_laboral')
        .order('created_at', { ascending: false });

      if (error) {
        console.warn('Error cargando constancias laborales:', error.message);
        return readLocalConstancias();
      }

      const byId = new Map<string, ConstanciaLaboral>();
      const rowsToNormalize: ConstanciaLaboral[] = [];
      for (const row of data || []) {
        const parsed = parseConstanciaRow(row);
        if (parsed && !byId.has(parsed.id)) {
          const { next: normalized, changed } = normalizeConstanciaTextData(parsed);
          byId.set(normalized.id, normalized);
          if (changed && normalized.cloudId) {
            rowsToNormalize.push(normalized);
          }
        }
      }

      if (rowsToNormalize.length > 0) {
        void Promise.allSettled(
          rowsToNormalize.map(item =>
            supabase
              .from('investigaciones_kant')
              .update({
                titulo: `${item.numeroCorrelativo} - ${item.trabajadorNombre}`,
                contenido: JSON.stringify(item),
              })
              .eq('id', item.cloudId!)
          )
        );
      }

      const sorted = sortConstanciasDesc(Array.from(byId.values()));
      try {
        localStorage.setItem(STORAGE_KEY_CONSTANCIAS, JSON.stringify(sorted));
      } catch { }
      return setCachedValue(CACHE_KEY_CONSTANCIAS, sorted);
    } catch {
      return readLocalConstancias();
    }
  });
}

export async function supabaseSaveConstanciaLaboral(constancia: ConstanciaLaboral): Promise<ConstanciaLaboral> {
  const existingList = await supabaseGetConstanciasLaborales(false);
  const year = Number((constancia.fechaEmision || '').slice(0, 4)) || new Date().getFullYear();
  const payload: ConstanciaLaboral = {
    ...constancia,
    numeroCorrelativo: constancia.numeroCorrelativo || computeNextCorrelativoConstancia(existingList, year),
    createdAt: constancia.createdAt || new Date().toISOString(),
  };

  let cloudId = payload.cloudId;
  if (!cloudId) {
    const { data: found } = await supabase
      .from('investigaciones_kant')
      .select('id, contenido')
      .eq('categoria', 'constancia_laboral')
      .ilike('contenido', `%${payload.id}%`)
      .limit(3);
    const match = (found || []).find((r: any) => parseConstanciaRow(r)?.id === payload.id);
    if (match?.id) cloudId = String(match.id);
  }

  const titulo = `${payload.numeroCorrelativo} - ${payload.trabajadorNombre}`;
  if (cloudId) {
    const { error } = await supabase
      .from('investigaciones_kant')
      .update({
        titulo,
        autor: payload.emitidoPor || 'Jefatura',
        contenido: JSON.stringify({ ...payload, cloudId }),
        tags: ['constancia_laboral', payload.tipo, payload.firmanteSocio],
      })
      .eq('id', cloudId);

    if (error) {
      throw new Error(error.message || 'No se pudo actualizar la constancia en la nube.');
    }
    payload.cloudId = cloudId;
  } else {
    const { data, error } = await supabase
      .from('investigaciones_kant')
      .insert({
        titulo,
        categoria: 'constancia_laboral',
        autor: payload.emitidoPor || 'Jefatura',
        contenido: JSON.stringify(payload),
        tags: ['constancia_laboral', payload.tipo, payload.firmanteSocio],
      })
      .select('id');

    if (error) {
      throw new Error(error.message || 'No se pudo guardar la constancia en la nube.');
    }
    const insertedId = Array.isArray(data) && data[0]?.id ? String(data[0].id) : undefined;
    if (insertedId) payload.cloudId = insertedId;
  }

  invalidateMemCache('constancias_laborales:');
  bumpTableVersion('investigaciones_kant');

  const localRest = readLocalConstancias().filter(c => c.id !== payload.id);
  writeLocalConstancias([payload, ...localRest]);
  return payload;
}

export async function supabaseAnularConstanciaLaboral(constancia: ConstanciaLaboral): Promise<void> {
  let cloudId = constancia.cloudId;
  if (!cloudId) {
    const { data } = await supabase
      .from('investigaciones_kant')
      .select('id, contenido')
      .eq('categoria', 'constancia_laboral')
      .ilike('contenido', `%${constancia.id}%`)
      .limit(3);
    const match = (data || []).find((r: any) => parseConstanciaRow(r)?.id === constancia.id);
    if (match?.id) cloudId = String(match.id);
  }

  if (cloudId) {
    const { error } = await supabase
      .from('investigaciones_kant')
      .delete()
      .eq('id', cloudId);

    if (error) {
      throw new Error(error.message || 'No se pudo anular la constancia en la nube.');
    }
  }

  invalidateMemCache('constancias_laborales:');
  bumpTableVersion('investigaciones_kant');
  writeLocalConstancias(readLocalConstancias().filter(c => c.id !== constancia.id));
}

// =============================================================
// 19. AGENDA & AUDIENCIAS COMPARTIDA (CATEGORÍA 'evento_agenda')
// =============================================================
const STORAGE_KEY_EVENTOS_AGENDA = 'rd_agenda_audiencias_v1';
const CACHE_KEY_EVENTOS_AGENDA = 'agenda_audiencias:all';

function readLocalEventosAgenda(): EventoAgenda[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY_EVENTOS_AGENDA);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? sortEventosAgendaAsc(parsed) : [];
  } catch {
    return [];
  }
}

function writeLocalEventosAgenda(list: EventoAgenda[]): EventoAgenda[] {
  const sorted = sortEventosAgendaAsc(list);
  try {
    localStorage.setItem(STORAGE_KEY_EVENTOS_AGENDA, JSON.stringify(sorted));
  } catch { }
  setCachedValue(CACHE_KEY_EVENTOS_AGENDA, sorted);
  return sorted;
}

function parseEventoAgendaRow(row: any): EventoAgenda | null {
  try {
    if (!row?.contenido) return null;
    const parsed = typeof row.contenido === 'string' ? JSON.parse(row.contenido) : row.contenido;
    if (!parsed?.id || !parsed?.titulo || !parsed?.fecha) return null;
    return {
      ...parsed,
      cloudId: row.id ? String(row.id) : parsed.cloudId,
      createdAt: parsed.createdAt || row.created_at || new Date().toISOString(),
    };
  } catch {
    return null;
  }
}

export async function supabaseGetEventosAgenda(forceRefresh = false): Promise<EventoAgenda[]> {
  if (forceRefresh) invalidateMemCache('agenda_audiencias:');
  const cached = getCachedValue<EventoAgenda[]>(CACHE_KEY_EVENTOS_AGENDA, 45000);
  if (cached) return cached;

  return runDeduplicated(CACHE_KEY_EVENTOS_AGENDA, async () => {
    try {
      const { data, error } = await supabase
        .from('investigaciones_kant')
        .select('id, contenido, created_at')
        .eq('categoria', 'evento_agenda')
        .order('created_at', { ascending: false })
        .limit(250);

      if (error) {
        console.warn('Error cargando agenda de audiencias:', error.message);
        return readLocalEventosAgenda();
      }

      const byId = new Map<string, EventoAgenda>();
      for (const row of data || []) {
        const parsed = parseEventoAgendaRow(row);
        if (parsed && !byId.has(parsed.id)) {
          byId.set(parsed.id, parsed);
        }
      }

      const sorted = sortEventosAgendaAsc(Array.from(byId.values()));
      try {
        localStorage.setItem(STORAGE_KEY_EVENTOS_AGENDA, JSON.stringify(sorted));
      } catch { }
      return setCachedValue(CACHE_KEY_EVENTOS_AGENDA, sorted);
    } catch {
      return readLocalEventosAgenda();
    }
  });
}

export async function supabaseSaveEventoAgenda(evento: EventoAgenda): Promise<EventoAgenda> {
  const payload: EventoAgenda = {
    ...evento,
    titulo: String(evento.titulo || '').trim(),
    fecha: String(evento.fecha || '').trim(),
    horaInicio: String(evento.horaInicio || '09:00').trim(),
    createdAt: evento.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  let cloudId = payload.cloudId;
  if (!cloudId) {
    const { data: found } = await supabase
      .from('investigaciones_kant')
      .select('id, contenido')
      .eq('categoria', 'evento_agenda')
      .ilike('contenido', `%${payload.id}%`)
      .limit(3);
    const match = (found || []).find((r: any) => parseEventoAgendaRow(r)?.id === payload.id);
    if (match?.id) cloudId = String(match.id);
  }

  const tituloRow = `AGENDA-${payload.fecha}-${payload.titulo}`.slice(0, 140);
  if (cloudId) {
    const { error } = await supabase
      .from('investigaciones_kant')
      .update({
        titulo: tituloRow,
        autor: payload.createdBy || 'Equipo KANT',
        contenido: JSON.stringify({ ...payload, cloudId }),
        tags: ['evento_agenda', payload.tipo, payload.fecha],
      })
      .eq('id', cloudId);

    if (error) {
      throw new Error(error.message || 'No se pudo actualizar el evento en la nube.');
    }
    payload.cloudId = cloudId;
  } else {
    const { data, error } = await supabase
      .from('investigaciones_kant')
      .insert({
        titulo: tituloRow,
        categoria: 'evento_agenda',
        autor: payload.createdBy || 'Equipo KANT',
        contenido: JSON.stringify(payload),
        tags: ['evento_agenda', payload.tipo, payload.fecha],
      })
      .select('id');

    if (error) {
      throw new Error(error.message || 'No se pudo guardar el evento en la nube.');
    }
    const insertedId = Array.isArray(data) && data[0]?.id ? String(data[0].id) : undefined;
    if (insertedId) payload.cloudId = insertedId;
  }

  invalidateMemCache('agenda_audiencias:');
  bumpTableVersion('investigaciones_kant');

  const localRest = readLocalEventosAgenda().filter(e => e.id !== payload.id);
  writeLocalEventosAgenda([...localRest, payload]);
  return payload;
}

export async function supabaseDeleteEventoAgenda(evento: EventoAgenda): Promise<void> {
  let cloudId = evento.cloudId;
  if (!cloudId) {
    const { data } = await supabase
      .from('investigaciones_kant')
      .select('id, contenido')
      .eq('categoria', 'evento_agenda')
      .ilike('contenido', `%${evento.id}%`)
      .limit(3);
    const match = (data || []).find((r: any) => parseEventoAgendaRow(r)?.id === evento.id);
    if (match?.id) cloudId = String(match.id);
  }

  if (cloudId) {
    const { error } = await supabase
      .from('investigaciones_kant')
      .delete()
      .eq('id', cloudId);

    if (error) {
      throw new Error(error.message || 'No se pudo eliminar el evento de la agenda.');
    }
  }

  invalidateMemCache('agenda_audiencias:');
  bumpTableVersion('investigaciones_kant');
  writeLocalEventosAgenda(readLocalEventosAgenda().filter(e => e.id !== evento.id));
}

export async function supabaseNotifyAgendaEvento(params: {
  evento: EventoAgenda;
  googleCalendarUrl?: string;
  isUpdate?: boolean;
}): Promise<{ inserted: number }> {
  const { evento, googleCalendarUrl, isUpdate } = params;
  if (evento.notificarEnKant === false) return { inserted: 0 };
  const nowIso = new Date().toISOString();
  const stamp = Date.now();
  const dateDisplay = new Intl.DateTimeFormat('es-VE', {
    timeZone: 'America/Caracas',
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date());

  const [yyyy, mm, dd] = (evento.fecha || '').split('-');
  const fechaBonita = yyyy && mm && dd ? `${dd}/${mm}/${yyyy}` : evento.fecha;
  const horario = evento.horaFin ? `${evento.horaInicio} a ${evento.horaFin}` : evento.horaInicio;
  const prefijo = isUpdate ? 'Evento actualizado en Agenda' : 'Nuevo evento en Agenda';

  const messageLines = [
    `${prefijo}: ${evento.titulo}`,
    `Fecha y hora: ${fechaBonita} • ${horario} (Hora Venezuela)`,
    evento.lugar ? `Lugar / Tribunal: ${evento.lugar}` : '',
    evento.expedienteRelacionado ? `Expediente: ${evento.expedienteRelacionado}` : '',
    evento.descripcion ? `Detalle: ${evento.descripcion}` : '',
    `Programado por: ${evento.createdBy || 'Equipo KANT'}`,
  ].filter(Boolean);

  let targets: Array<{ targetUser: string; targetEmail: string }> = [];
  if (evento.destinatariosMode === 'todos') {
    targets = [{ targetUser: '', targetEmail: '' }];
  } else {
    targets = Array.from(
      { length: Math.max(evento.destinatariosNombres.length, evento.destinatariosEmails.length) },
      (_, idx) => ({
        targetUser: evento.destinatariosNombres[idx] || '',
        targetEmail: evento.destinatariosEmails[idx] || '',
      })
    ).filter(t => t.targetUser || t.targetEmail);
  }

  if (targets.length === 0) return { inserted: 0 };

  const rowsToInsert = targets.map((t, idx) => {
    const notifId = `agenda_${evento.id}_${stamp}_${idx}`;
    const payload = {
      id: notifId,
      type: 'agenda',
      title: `Agenda: ${evento.titulo} (${fechaBonita})`,
      message: messageLines.join('\n'),
      sender: evento.createdBy || 'Equipo KANT',
      date: dateDisplay,
      createdAt: nowIso,
      read: false,
      target_user: t.targetUser,
      target_email: t.targetEmail,
      attachmentUrl: googleCalendarUrl || undefined,
      attachmentName: googleCalendarUrl ? 'Agregar a Google Calendar' : undefined,
      eventoId: evento.id,
      eventoFecha: evento.fecha,
    };
    return {
      titulo: `NOTIF-AGENDA-${evento.id}-${idx}`,
      categoria: 'notificacion_empleado',
      autor: evento.createdBy || 'Equipo KANT',
      contenido: JSON.stringify(payload),
      tags: ['agenda', 'notificacion_empleado', evento.fecha, evento.tipo],
    };
  });

  if (rowsToInsert.length === 0) return { inserted: 0 };

  const { error } = await supabase
    .from('investigaciones_kant')
    .insert(rowsToInsert);

  if (error) {
    console.warn('Error creando notificación interna de agenda:', error.message);
    return { inserted: 0 };
  }
  return { inserted: rowsToInsert.length };
}




