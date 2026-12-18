import type { ReciboCliente, RequisicionPago } from '../types/recibos';
import type { ClienteFijo } from '../types/clientesFijos';
import { formatCedulaRifBody, parseCedulaRifParts } from './cedulaRif';

export interface KnownClientRecord {
  key: string;
  nombre: string;
  cedulaRif?: string;
  telefono?: string;
  email?: string;
  direccion?: string;
  expedienteRelacionado?: string;
  sourceLabel?: string;
}

export function normalizeClientSearchText(raw: unknown): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[.,]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Reúne clientes fijos activos y contactos desde recibos, requisiciones y expedientes. */
export function buildKnownClientsDirectory(
  recibos: ReciboCliente[] = [],
  requisiciones: RequisicionPago[] = [],
  expedientesList: any[] = [],
  clientesFijos: ClienteFijo[] = []
): KnownClientRecord[] {
  const byName = new Map<string, KnownClientRecord>();

  const upsert = (entry: Omit<KnownClientRecord, 'key'>) => {
    const cleanName = entry.nombre.trim();
    if (!cleanName || cleanName.toLowerCase() === 'román & delgado' || cleanName.toLowerCase() === 'roman & delgado') {
      return;
    }
    const norm = normalizeClientSearchText(cleanName);
    if (!norm) return;

    const normalizedCedula = (() => {
      const rawCed = (entry.cedulaRif || '').trim();
      if (!rawCed) return undefined;
      const parts = parseCedulaRifParts(rawCed);
      return formatCedulaRifBody(parts.prefix, parts.rawBody).formattedFull || rawCed;
    })();

    const existing = byName.get(norm);
    if (!existing) {
      byName.set(norm, {
        key: norm,
        ...entry,
        nombre: cleanName,
        cedulaRif: normalizedCedula,
      });
      return;
    }

    byName.set(norm, {
      key: norm,
      nombre: existing.nombre.length >= cleanName.length ? existing.nombre : cleanName,
      cedulaRif: existing.cedulaRif || normalizedCedula,
      telefono: existing.telefono || entry.telefono,
      email: existing.email || entry.email,
      direccion: existing.direccion || entry.direccion,
      expedienteRelacionado: existing.expedienteRelacionado || entry.expedienteRelacionado,
      sourceLabel: existing.sourceLabel || entry.sourceLabel,
    });
  };

  for (const cf of clientesFijos || []) {
    if (!cf || cf.estado !== 'activo' || !cf.nombre) continue;
    upsert({
      nombre: cf.nombre,
      cedulaRif: cf.cedulaRif || undefined,
      telefono: cf.telefonoPrincipal || cf.telefonoAlterno || undefined,
      email: cf.email || undefined,
      direccion: cf.direccion || undefined,
      sourceLabel: 'Cliente Fijo',
    });
  }

  for (const r of recibos) {
    if (!r?.clienteNombre) continue;
    upsert({
      nombre: r.clienteNombre,
      cedulaRif: r.clienteCedula || undefined,
      telefono: r.clienteTelefono || undefined,
      email: r.clienteEmail || undefined,
      direccion: r.clienteDireccion || undefined,
      expedienteRelacionado: r.expedienteRelacionado || undefined,
      sourceLabel: 'Recibos',
    });
  }

  for (const q of requisiciones) {
    if (!q?.beneficiarioNombre) continue;
    upsert({
      nombre: q.beneficiarioNombre,
      cedulaRif: q.beneficiarioCedulaRif || undefined,
      telefono: q.beneficiarioTelefono || undefined,
      direccion: q.beneficiarioDireccion || undefined,
      expedienteRelacionado: q.expedienteRelacionado || undefined,
      sourceLabel: 'Requisiciones',
    });
  }

  for (const exp of expedientesList || []) {
    const cliente = String(exp?.cliente || '').trim();
    if (!cliente) continue;
    const num = String(exp?.numeroExpediente || exp?.numero || '').trim();
    const tit = String(exp?.partes || exp?.titulo || '').trim();
    const expLabel = num && tit ? `${num} • ${tit}` : (num || tit || undefined);
    upsert({
      nombre: cliente,
      expedienteRelacionado: expLabel,
      sourceLabel: 'Expediente',
    });
  }

  return Array.from(byName.values());
}
