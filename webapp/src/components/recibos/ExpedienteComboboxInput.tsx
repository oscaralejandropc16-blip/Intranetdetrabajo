import { useEffect, useMemo, useRef, useState } from 'react';
import { Briefcase, ChevronDown, Search, X } from 'lucide-react';

interface ExpedienteComboboxInputProps {
  label?: string;
  value: string;
  expedientesList: any[];
  placeholder?: string;
  hideHint?: boolean;
  labelClassName?: string;
  inputClassName?: string;
  onChange: (nextValue: string, matchedExpediente?: any) => void;
}

function normalizeSearchText(raw: unknown): string {
  return String(raw || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function buildExpedienteEntry(exp: any, idx: number) {
  const num = String(exp?.numeroExpediente || exp?.numero || '').trim();
  const tit = String(exp?.partes || exp?.titulo || exp?.cliente || '').trim();
  const label = num && tit ? `${num} • ${tit}` : (num || tit || `EXP-${idx + 1}`);
  const meta = [exp?.tribunal, exp?.cliente && exp.cliente !== 'Román & Delgado' ? exp.cliente : '', exp?.materia]
    .filter(Boolean)
    .join(' • ');
  const searchBlob = normalizeSearchText([num, tit, exp?.cliente, exp?.tribunal, exp?.materia].filter(Boolean).join(' '));
  return {
    key: String(exp?.id || label || idx),
    exp,
    num,
    tit,
    label,
    meta,
    searchBlob,
  };
}

/**
 * Input combobox con escritura libre y búsqueda instantánea de expedientes.
 * Permite tipear cualquier asunto manualmente o elegir un expediente coincidente.
 */
export default function ExpedienteComboboxInput({
  label = 'Expediente / Asunto Relacionado',
  value,
  expedientesList,
  placeholder = 'Escribe asunto o busca expediente (ej: Vinagro, OX 1109, RD-AD-2026-046)...',
  hideHint = false,
  labelClassName,
  inputClassName,
  onChange,
}: ExpedienteComboboxInputProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const normalizedEntries = useMemo(
    () => (Array.isArray(expedientesList) ? expedientesList.map(buildExpedienteEntry) : []),
    [expedientesList]
  );

  const filteredEntries = useMemo(() => {
    const q = normalizeSearchText(value);
    if (!q) return normalizedEntries;
    const exactMatch = normalizedEntries.some(e => normalizeSearchText(e.label) === q);
    if (exactMatch) return normalizedEntries;
    const tokens = q.split(/\s+/).filter(Boolean);
    return normalizedEntries.filter(entry =>
      tokens.every(tok => entry.searchBlob.includes(tok))
    );
  }, [normalizedEntries, value]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1">
        <label className={labelClassName || 'text-[11px] font-bold text-slate-700 block truncate'}>{label}</label>
        {!hideHint && (
          <span className="text-[10px] font-semibold text-slate-400 shrink-0 whitespace-nowrap">
            Escribe directo o elige ({normalizedEntries.length})
          </span>
        )}
      </div>

      <div className="relative flex items-center">
        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          value={value}
          placeholder={placeholder}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            onChange(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setIsOpen(false);
            } else if (e.key === 'ArrowDown' && !isOpen) {
              setIsOpen(true);
            }
          }}
          className={
            inputClassName ||
            'w-full pl-9 pr-14 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all'
          }
        />

        <div className="absolute right-2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                onChange('');
                inputRef.current?.focus();
              }}
              title="Limpiar campo"
              aria-label="Limpiar expediente"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={() => {
              setIsOpen(prev => !prev);
              inputRef.current?.focus();
            }}
            title={isOpen ? 'Ocultar sugerencias' : 'Ver expedientes'}
            aria-label="Desplegar expedientes"
            className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
          >
            <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {isOpen && (
        <div className="absolute z-40 left-0 right-0 mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-xl shadow-slate-900/12 max-h-60 overflow-y-auto overscroll-contain divide-y divide-slate-100">
          {filteredEntries.length === 0 ? (
            <div className="px-3.5 py-3 text-xs text-slate-600 flex items-center justify-between gap-2">
              <span className="truncate">
                Se usará texto manual: <strong className="text-slate-900">{value.trim() || 'Sin asunto'}</strong>
              </span>
              <button
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  setIsOpen(false);
                }}
                className="px-2.5 py-1 rounded-lg bg-blue-600 text-white text-[11px] font-bold shrink-0 cursor-pointer"
              >
                Listo
              </button>
            </div>
          ) : (
            <>
              {value.trim() && !filteredEntries.some(e => normalizeSearchText(e.label) === normalizeSearchText(value)) && (
                <button
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    setIsOpen(false);
                  }}
                  className="w-full px-3.5 py-2 text-left text-xs bg-blue-50/70 hover:bg-blue-100/70 text-blue-900 font-semibold flex items-center justify-between gap-2 cursor-pointer"
                >
                  <span className="truncate">Usar texto escrito: &ldquo;{value.trim()}&rdquo;</span>
                  <span className="text-[10px] font-bold uppercase text-blue-700 shrink-0">Manual</span>
                </button>
              )}
              {filteredEntries.map((entry) => (
                <button
                  key={entry.key}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    onChange(entry.label, entry.exp);
                    setIsOpen(false);
                  }}
                  className="w-full px-3.5 py-2 text-left hover:bg-blue-50/80 transition-colors cursor-pointer flex items-start gap-2"
                >
                  <Briefcase className="w-3.5 h-3.5 text-blue-600 shrink-0 mt-0.5" />
                  <div className="min-w-0 flex-1">
                    <div className="text-xs font-bold text-slate-900 truncate">{entry.label}</div>
                    {entry.meta && (
                      <div className="text-[10px] font-medium text-slate-500 truncate">{entry.meta}</div>
                    )}
                  </div>
                </button>
              ))}
            </>
          )}
        </div>
      )}
    </div>
  );
}
