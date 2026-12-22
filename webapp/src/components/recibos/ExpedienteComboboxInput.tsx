import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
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
  const inputWrapperRef = useRef<HTMLDivElement | null>(null);
  const dropdownRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);
  const [dropdownRect, setDropdownRect] = useState<{
    top: number;
    bottom: number;
    left: number;
    width: number;
    maxHeight: number;
    openAbove: boolean;
  } | null>(null);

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

  const updateDropdownPosition = useCallback(() => {
    if (!inputWrapperRef.current || typeof window === 'undefined') return;
    const rect = inputWrapperRef.current.getBoundingClientRect();
    const spaceBelow = Math.max(0, window.innerHeight - rect.bottom - 10);
    const spaceAbove = Math.max(0, rect.top - 10);
    const openAbove = spaceBelow < 220 && spaceAbove > spaceBelow;
    const availableSpace = openAbove ? spaceAbove : spaceBelow;
    const maxHeight = Math.max(120, Math.min(288, availableSpace));
    const width = Math.min(window.innerWidth - 20, Math.max(rect.width, 320));
    const left = Math.max(10, Math.min(rect.left, window.innerWidth - width - 10));
    const top = rect.bottom + 6;
    const bottom = Math.max(10, window.innerHeight - rect.top + 6);
    setDropdownRect({ top, bottom, left, width, maxHeight, openAbove });
  }, []);

  useLayoutEffect(() => {
    if (!isOpen) return;
    updateDropdownPosition();
  }, [isOpen, filteredEntries.length, updateDropdownPosition]);

  useEffect(() => {
    if (!isOpen) return;
    const onResize = () => updateDropdownPosition();
    const onScroll = (e: Event) => {
      if (dropdownRef.current && e.target instanceof Node && dropdownRef.current.contains(e.target)) {
        return;
      }
      updateDropdownPosition();
    };
    window.addEventListener('resize', onResize);
    window.addEventListener('scroll', onScroll, true);
    return () => {
      window.removeEventListener('resize', onResize);
      window.removeEventListener('scroll', onScroll, true);
    };
  }, [isOpen, updateDropdownPosition]);

  useEffect(() => {
    const handleOutside = (e: MouseEvent) => {
      const target = e.target as Node;
      if (
        (containerRef.current && containerRef.current.contains(target)) ||
        (dropdownRef.current && dropdownRef.current.contains(target))
      ) {
        return;
      }
      setIsOpen(false);
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const dropdownContent = (
    <div
      ref={dropdownRef}
      data-modal-allow-scroll="true"
      style={
        dropdownRect
          ? {
              position: 'fixed',
              top: dropdownRect.openAbove ? undefined : `${dropdownRect.top}px`,
              bottom: dropdownRect.openAbove ? `${dropdownRect.bottom}px` : undefined,
              left: `${dropdownRect.left}px`,
              width: `${dropdownRect.width}px`,
              maxHeight: `${dropdownRect.maxHeight}px`,
            }
          : undefined
      }
      className="z-[120] bg-white rounded-xl border-2 border-slate-300 shadow-2xl shadow-slate-900/20 overflow-y-auto overscroll-contain divide-y divide-slate-100"
    >
      {filteredEntries.length === 0 ? (
        <div className="px-3.5 py-3 text-xs text-slate-700 flex items-center justify-between gap-2">
          <span className="truncate">
            Se usará texto manual:{' '}
            <strong className="text-slate-900">{value.trim() || 'Sin asunto'}</strong>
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
          <div className="px-3.5 py-1.5 bg-slate-50 border-b border-slate-200 flex items-center justify-between text-[11px] font-semibold text-slate-600 sticky top-0 z-10">
            <span>{filteredEntries.length} expediente(s) disponible(s)</span>
            <span className="text-slate-500">Haz clic para seleccionar</span>
          </div>
          {value.trim() && !filteredEntries.some(e => normalizeSearchText(e.label) === normalizeSearchText(value)) && (
            <button
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                setIsOpen(false);
              }}
              className="w-full px-3.5 py-2 text-left text-xs bg-blue-50/80 hover:bg-blue-100/80 text-blue-900 font-semibold flex items-center justify-between gap-2 cursor-pointer"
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
              className="w-full px-3.5 py-2.5 text-left hover:bg-blue-50 transition-colors cursor-pointer flex items-start gap-2.5"
            >
              <Briefcase className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
              <div className="min-w-0 flex-1">
                <div className="text-xs sm:text-sm font-bold text-slate-900 truncate">{entry.label}</div>
                {entry.meta && (
                  <div className="text-[11px] font-medium text-slate-600 truncate">{entry.meta}</div>
                )}
              </div>
            </button>
          ))}
        </>
      )}
    </div>
  );

  return (
    <div ref={containerRef} className="relative">
      <div className="flex items-center justify-between gap-2 mb-1">
        <label className={labelClassName || 'text-[11px] font-bold text-slate-700 block truncate'}>{label}</label>
        {!hideHint && (
          <span className="text-[10px] font-semibold text-slate-500 shrink-0 whitespace-nowrap">
            Escribe directo o elige ({normalizedEntries.length})
          </span>
        )}
      </div>

      <div ref={inputWrapperRef} className="relative flex items-center">
        <Search className="w-4 h-4 text-slate-600 absolute left-3 pointer-events-none" />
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
            'w-full pl-9 pr-14 py-2.5 bg-white rounded-xl border border-slate-300 text-xs sm:text-sm font-semibold text-slate-900 placeholder:text-slate-500 placeholder:font-normal outline-none focus:border-blue-600 focus:ring-2 focus:ring-blue-500/20 transition-all'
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
              className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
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
            className="p-1 rounded-lg text-slate-600 hover:text-slate-900 hover:bg-slate-100 cursor-pointer"
          >
            <ChevronDown className={`w-4 h-4 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
          </button>
        </div>
      </div>

      {isOpen && typeof document !== 'undefined' && createPortal(dropdownContent, document.body)}
    </div>
  );
}
