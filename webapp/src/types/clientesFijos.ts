export type ClienteFijoEstado = 'activo' | 'archivado';

export interface ClienteFijo {
  id: string;
  cloudId?: string;
  nombre: string;
  contactoNombre?: string;
  telefonoPrincipal: string;
  telefonoAlterno?: string;
  email?: string;
  cedulaRif?: string;
  direccion?: string;
  nota?: string;
  estado: ClienteFijoEstado;
  createdBy: string;
  createdAt: string;
  updatedBy?: string;
  updatedAt?: string;
  archivedBy?: string;
  archivedAt?: string;
  restoredBy?: string;
  restoredAt?: string;
}

/** Formatea teléfonos locales y conserva códigos internacionales al escribir. */
export function formatTelefonoClienteInput(raw: string, prev = ''): string {
  if (!raw) return '';
  if (raw.length < prev.length) return raw;

  let digits = raw.replace(/[^0-9]/g, '');
  if (!digits) return '';

  if (/^[42][1246]/.test(digits) && digits.length >= 3) {
    digits = '0' + digits;
  }

  if (digits.startsWith('0') && digits.length <= 11) {
    if (digits.length > 7) {
      return `${digits.slice(0, 4)}-${digits.slice(4, 7)}-${digits.slice(7, 11)}`;
    }
    if (digits.length > 4) {
      return `${digits.slice(0, 4)}-${digits.slice(4)}`;
    }
    return digits;
  }

  if (raw.trim().startsWith('+') || digits.startsWith('58')) {
    const clean = digits.slice(0, 15);
    if (clean.startsWith('58') && clean.length > 5) {
      const rest = clean.slice(2);
      if (rest.length > 6) {
        return `+58 ${rest.slice(0, 3)}-${rest.slice(3, 6)}-${rest.slice(6, 10)}`;
      }
      if (rest.length > 3) {
        return `+58 ${rest.slice(0, 3)}-${rest.slice(3)}`;
      }
      return `+58 ${rest}`;
    }
    return `+${clean}`;
  }

  return raw.slice(0, 22);
}

/** Convierte un teléfono venezolano o internacional en dígitos listos para wa.me. */
export function buildWhatsAppPhoneDigits(rawPhone?: string): string {
  let digits = String(rawPhone || '').replace(/\D/g, '');
  if (!digits) return '';
  if (digits.startsWith('00')) {
    digits = digits.slice(2);
  }
  if (digits.startsWith('0') && digits.length === 11) {
    return `58${digits.slice(1)}`;
  }
  if (!digits.startsWith('58') && /^[42][1246]\d{8}$/.test(digits)) {
    return `58${digits}`;
  }
  return digits.length >= 7 ? digits : '';
}

export function buildWhatsAppClienteUrl(rawPhone?: string, greeting?: string): string {
  const digits = buildWhatsAppPhoneDigits(rawPhone);
  if (!digits) return '';
  return `https://wa.me/${digits}${greeting ? `?text=${encodeURIComponent(greeting)}` : ''}`;
}

export function buildTelClienteHref(rawPhone?: string): string {
  const cleaned = String(rawPhone || '').trim().replace(/[^\d+]/g, '');
  return cleaned.replace(/\D/g, '').length >= 7 ? `tel:${cleaned}` : '';
}
