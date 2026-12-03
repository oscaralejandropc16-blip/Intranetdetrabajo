import { useEffect, useState } from 'react';
import {
  formatCedulaRifBody,
  parseCedulaRifParts,
  PREFIJOS_CEDULA_RIF,
  validateCedulaRif,
  type PrefijoCedulaRif,
} from '../../lib/cedulaRif';

interface CedulaRifInputProps {
  label?: string;
  required?: boolean;
  value: string;
  onChange: (nextValue: string) => void;
}

export default function CedulaRifInput({
  label = 'Cédula / R.I.F.',
  required = false,
  value,
  onChange,
}: CedulaRifInputProps) {
  const parsed = parseCedulaRifParts(value);
  const [selectedPrefix, setSelectedPrefix] = useState<PrefijoCedulaRif>(parsed.prefix);

  useEffect(() => {
    if (value.trim()) {
      setSelectedPrefix(parseCedulaRifParts(value).prefix);
    }
  }, [value]);

  const activeBody = value.trim()
    ? formatCedulaRifBody(selectedPrefix, parsed.rawBody).displayBody
    : '';
  const validation = validateCedulaRif(value, false);
  const hasContent = Boolean(value.trim());

  const handlePrefixChange = (nextPrefix: PrefijoCedulaRif) => {
    setSelectedPrefix(nextPrefix);
    if (activeBody) {
      const { formattedFull } = formatCedulaRifBody(nextPrefix, activeBody);
      onChange(formattedFull);
    }
  };

  const handleBodyChange = (raw: string) => {
    const pastedMatch =
      selectedPrefix !== 'P'
        ? raw.trim().toUpperCase().match(/^([VEJGP])[-_\s]*(\d.*)$/)
        : null;
    if (pastedMatch) {
      const pastedPrefix = pastedMatch[1] as PrefijoCedulaRif;
      setSelectedPrefix(pastedPrefix);
      const { formattedFull } = formatCedulaRifBody(pastedPrefix, pastedMatch[2]);
      onChange(formattedFull);
      return;
    }

    const { formattedFull } = formatCedulaRifBody(selectedPrefix, raw);
    onChange(formattedFull);
  };

  const placeholder =
    selectedPrefix === 'J' || selectedPrefix === 'G'
      ? '50808205-2 (9 dígitos)'
      : selectedPrefix === 'P'
        ? 'AB123456'
        : '16.334.730';

  return (
    <div>
      <label className="text-[11px] font-bold text-slate-700 block mb-1.5">
        {label} {required && <span className="text-red-600">*</span>}
      </label>
      <div
        className={`flex items-stretch rounded-xl border bg-white overflow-hidden transition-all ${
          hasContent && !validation.valid
            ? 'border-amber-400 focus-within:border-amber-500 ring-2 ring-amber-500/15'
            : 'border-slate-200 focus-within:border-blue-500 focus-within:ring-2 focus-within:ring-blue-500/20'
        }`}
      >
        <select
          aria-label="Tipo de documento (V, E, J, G, P)"
          value={selectedPrefix}
          onChange={(e) => handlePrefixChange(e.target.value as PrefijoCedulaRif)}
          className="bg-slate-100 hover:bg-slate-200/80 text-slate-900 font-black text-xs px-2.5 py-2.5 border-r border-slate-200 outline-none cursor-pointer shrink-0"
        >
          {PREFIJOS_CEDULA_RIF.map((p) => (
            <option key={p.code} value={p.code} title={p.hint}>
              {p.label}
            </option>
          ))}
        </select>
        <input
          type="text"
          required={required}
          maxLength={16}
          placeholder={placeholder}
          value={activeBody}
          onChange={(e) => handleBodyChange(e.target.value)}
          className="w-full min-w-0 px-3 py-2.5 bg-white text-xs font-bold font-mono text-slate-900 placeholder:text-slate-400 outline-none"
        />
      </div>
      {hasContent ? (
        <p
          className={`text-[10px] font-bold mt-1 ${
            validation.valid ? 'text-emerald-700' : 'text-amber-700'
          }`}
        >
          {validation.valid ? validation.statusText : validation.error}
        </p>
      ) : (
        <p className="text-[10px] text-slate-400 font-medium mt-1">
          {PREFIJOS_CEDULA_RIF.find((p) => p.code === selectedPrefix)?.hint}
        </p>
      )}
    </div>
  );
}
