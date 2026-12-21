export type PrefijoCedulaRif = 'V' | 'E' | 'J' | 'G' | 'P';

export const PREFIJOS_CEDULA_RIF: { code: PrefijoCedulaRif; label: string; hint: string }[] = [
  { code: 'V', label: 'V-', hint: 'Cédula (6-8 díg.) / RIF (9 díg.)' },
  { code: 'J', label: 'J-', hint: 'RIF Jurídico (9 dígitos exactos)' },
  { code: 'E', label: 'E-', hint: 'Extranjero (6-8 díg. / 9 RIF)' },
  { code: 'G', label: 'G-', hint: 'Gubernamental (9 dígitos exactos)' },
  { code: 'P', label: 'P-', hint: 'Pasaporte (6-12 caracteres)' },
];

export function parseCedulaRifParts(value: string): { prefix: PrefijoCedulaRif; rawBody: string } {
  const upper = String(value || '').trim().toUpperCase();
  const match = upper.match(/^([VEJGP])[-_\s]*(.*)$/);
  if (match) {
    return {
      prefix: match[1] as PrefijoCedulaRif,
      rawBody: match[2] || '',
    };
  }
  return {
    prefix: 'V',
    rawBody: upper,
  };
}

function formatThousandsDots(digits: string): string {
  return digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

export function formatCedulaRifBody(prefix: PrefijoCedulaRif, rawInput: string): {
  formattedFull: string;
  displayBody: string;
} {
  if (prefix === 'P') {
    const clean = rawInput.replace(/[^A-Z0-9]/gi, '').toUpperCase().slice(0, 12);
    return {
      formattedFull: clean ? `P-${clean}` : '',
      displayBody: clean,
    };
  }

  const maxDigits = 9;
  const digits = rawInput.replace(/[^0-9]/g, '').slice(0, maxDigits);
  if (!digits) {
    return { formattedFull: '', displayBody: '' };
  }

  // RIF (J-, G- o V-/E- de 9 dígitos): formato XXXXXXXX-X
  if (prefix === 'J' || prefix === 'G' || digits.length === 9) {
    const body = digits.length > 8
      ? `${digits.slice(0, 8)}-${digits.slice(8, 9)}`
      : digits;
    return {
      formattedFull: `${prefix}-${body}`,
      displayBody: body,
    };
  }

  // Cédula (6 a 8 dígitos): formato legible con puntos de miles (ej. 16.334.730)
  const dotted = formatThousandsDots(digits);
  return {
    formattedFull: `${prefix}-${dotted}`,
    displayBody: dotted,
  };
}

export function validateCedulaRif(value: string, required = false): {
  valid: boolean;
  error: string | null;
  statusText: string | null;
} {
  const trimmed = String(value || '').trim();
  if (!trimmed) {
    return required
      ? { valid: false, error: 'Ingresa la Cédula o RIF.', statusText: null }
      : { valid: true, error: null, statusText: null };
  }

  const { prefix, rawBody } = parseCedulaRifParts(trimmed);

  if (prefix === 'P') {
    const clean = rawBody.replace(/[^A-Z0-9]/gi, '');
    if (clean.length < 6) {
      return {
        valid: false,
        error: `Pasaporte incompleto (${clean.length}/6 mín.).`,
        statusText: `${clean.length} car. (mín. 6)`,
      };
    }
    return { valid: true, error: null, statusText: `Pasaporte válido (${clean.length} car.)` };
  }

  const digits = rawBody.replace(/[^0-9]/g, '');
  if (prefix === 'J' || prefix === 'G') {
    if (digits.length !== 9) {
      const faltan = 9 - digits.length;
      return {
        valid: false,
        error: `RIF ${prefix}- debe tener exactamente 9 dígitos (faltan ${faltan}).`,
        statusText: `${digits.length}/9 dígitos exactos`,
      };
    }
    return { valid: true, error: null, statusText: 'RIF válido (9 dígitos)' };
  }

  // V- o E-: Cédula 6–8 dígitos o RIF personal 9 dígitos
  if (digits.length < 6) {
    return {
      valid: false,
      error: `Cédula ${prefix}- incompleta (${digits.length} dígitos; lleva 6–8 para cédula o 9 para RIF).`,
      statusText: `${digits.length} díg. (cédula 6–8 / RIF 9)`,
    };
  }

  return {
    valid: true,
    error: null,
    statusText: digits.length === 9 ? 'RIF válido (9 dígitos)' : `Cédula válida (${digits.length} dígitos)`,
  };
}

export function formatCedulaRifStandard(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const parts = parseCedulaRifParts(trimmed);
  if (parts.prefix === 'P') {
    const cleanPass = parts.rawBody.replace(/[^A-Z0-9]/gi, '');
    return cleanPass ? formatCedulaRifBody('P', parts.rawBody).formattedFull : trimmed;
  }
  const digits = parts.rawBody.replace(/[^0-9]/g, '');
  if (!digits) {
    return /^[VEJG][-]?$/i.test(trimmed) ? `${parts.prefix}-` : trimmed;
  }
  return formatCedulaRifBody(parts.prefix, digits).formattedFull || trimmed;
}

export function getCedulaMatchKey(raw?: string | null): string {
  const trimmed = String(raw || '').trim();
  if (!trimmed) return '';
  const parts = parseCedulaRifParts(trimmed);
  if (parts.prefix === 'P') {
    const clean = parts.rawBody.replace(/[^A-Z0-9]/gi, '').toUpperCase();
    return clean.length >= 6 ? `P:${clean}` : '';
  }
  const digits = parts.rawBody.replace(/[^0-9]/g, '').replace(/^0+/, '');
  if (digits.length < 6) return '';
  return `${parts.prefix}:${digits}`;
}

export function isSameCedula(a?: string | null, b?: string | null): boolean {
  const ka = getCedulaMatchKey(a);
  const kb = getCedulaMatchKey(b);
  if (!ka || !kb) return false;
  return ka === kb;
}
