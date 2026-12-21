export type TipoEventoAgenda = 'audiencia' | 'actuacion' | 'vencimiento' | 'reunion';

export interface EventoAgenda {
  id: string;
  cloudId?: string;
  titulo: string;
  tipo: TipoEventoAgenda;
  fecha: string; // YYYY-MM-DD
  horaInicio: string; // HH:mm
  horaFin?: string; // HH:mm
  lugar?: string;
  expedienteRelacionado?: string;
  descripcion?: string;
  destinatariosMode: 'todos' | 'seleccion';
  destinatariosNombres: string[];
  destinatariosEmails: string[];
  notificarEnKant: boolean;
  enviarCorreoIcs: boolean;
  correoEnviadoCount?: number;
  createdBy: string;
  createdByEmail?: string;
  createdAt: string;
  updatedBy?: string;
  updatedAt?: string;
}

export const TIPO_EVENTO_AGENDA_META: Record<
  TipoEventoAgenda,
  { label: string; shortLabel: string; badgeClass: string; dotClass: string }
> = {
  audiencia: {
    label: 'Audiencia',
    shortLabel: 'Audiencia',
    badgeClass: 'bg-sky-50 text-sky-900 border-sky-300',
    dotClass: 'bg-sky-600',
  },
  actuacion: {
    label: 'Actuación / Diligencia',
    shortLabel: 'Actuación',
    badgeClass: 'bg-indigo-50 text-indigo-900 border-indigo-300',
    dotClass: 'bg-indigo-600',
  },
  vencimiento: {
    label: 'Vencimiento / Lapso',
    shortLabel: 'Vencimiento',
    badgeClass: 'bg-amber-50 text-amber-900 border-amber-300',
    dotClass: 'bg-amber-600',
  },
  reunion: {
    label: 'Reunión / Cita',
    shortLabel: 'Reunión',
    badgeClass: 'bg-emerald-50 text-emerald-900 border-emerald-300',
    dotClass: 'bg-emerald-600',
  },
};

export function getTipoEventoMeta(tipo?: string) {
  if (tipo && tipo in TIPO_EVENTO_AGENDA_META) {
    return TIPO_EVENTO_AGENDA_META[tipo as TipoEventoAgenda];
  }
  return TIPO_EVENTO_AGENDA_META.actuacion;
}

export function sortEventosAgendaAsc(list: EventoAgenda[]): EventoAgenda[] {
  return [...list].sort((a, b) => {
    const ka = `${a.fecha || ''}T${a.horaInicio || '00:00'}`;
    const kb = `${b.fecha || ''}T${b.horaInicio || '00:00'}`;
    return ka.localeCompare(kb);
  });
}

export function getCaracasTodayYmd(): string {
  try {
    return new Intl.DateTimeFormat('en-CA', {
      timeZone: 'America/Caracas',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).format(new Date());
  } catch {
    return new Date().toISOString().split('T')[0];
  }
}
