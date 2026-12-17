import { useEffect, useMemo, useRef, useState } from 'react';
import { ChevronDown, User, UserCheck, X } from 'lucide-react';
import { normalizeClientSearchText, type KnownClientRecord } from '../../lib/knownClients';

interface ClienteAutocompleteInputProps {
  label: string;
  value: string;
  clients: KnownClientRecord[];
  placeholder?: string;
  required?: boolean;
  onChangeName: (nextName: string) => void;
  onSelectClient: (client: KnownClientRecord) => void;
}

/**
 * Campo con escritura libre y autocompletado instantáneo de clientes registrados.
 * Al elegir un cliente conocido rellena automáticamente su Cédula/RIF y contacto.
 */
export default function ClienteAutocompleteInput({
  label,
  value,
  clients,
  placeholder,
  required = true,
  onChangeName,
  onSelectClient,
}: ClienteAutocompleteInputProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [isOpen, setIsOpen] = useState(false);

  const filteredClients = useMemo(() => {
    const q = normalizeClientSearchText(value);
    if (!q) return clients.slice(0, 20);
    const exactMatch = clients.some(c => normalizeClientSearchText(c.nombre) === q);
    if (exactMatch) return [];
    const tokens = q.split(/\s+/).filter(Boolean);
    return clients.filter(c => {
      const blob = normalizeClientSearchText(`${c.nombre} ${c.cedulaRif || ''}`);
      return tokens.every(tok => blob.includes(tok));
    }).slice(0, 20);
  }, [clients, value]);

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
        <label className="text-[11px] font-bold text-slate-700 block">{label}</label>
        {clients.length > 0 && (
          <span className="text-[10px] font-semibold text-slate-400">
            Autocompleta registrados ({clients.length})
          </span>
        )}
      </div>

      <div className="relative flex items-center">
        <User className="w-3.5 h-3.5 text-slate-400 absolute left-3 pointer-events-none" />
        <input
          ref={inputRef}
          type="text"
          required={required}
          value={value}
          placeholder={placeholder}
          onFocus={() => setIsOpen(true)}
          onChange={(e) => {
            onChangeName(e.target.value);
            if (!isOpen) setIsOpen(true);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              setIsOpen(false);
            } else if (e.key === 'ArrowDown' && !isOpen) {
              setIsOpen(true);
            }
          }}
          className="w-full pl-9 pr-14 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 placeholder:text-slate-400 outline-none focus:border-blue-500 focus:ring-2 focus:ring-blue-500/20 transition-all"
        />

        <div className="absolute right-2 flex items-center gap-0.5">
          {value && (
            <button
              type="button"
              onClick={() => {
                onChangeName('');
                inputRef.current?.focus();
                setIsOpen(true);
              }}
              title="Limpiar nombre"
              aria-label="Limpiar nombre"
              className="p-1 rounded-lg text-slate-400 hover:text-slate-700 hover:bg-slate-100 cursor-pointer"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          {clients.length > 0 && (
            <button
              type="button"
              onClick={() => {
                setIsOpen(prev => !prev);
                inputRef.current?.focus();
              }}
              title="Ver clientes registrados"
              aria-label="Desplegar clientes registrados"
              className="p-1 rounded-lg text-slate-500 hover:text-slate-800 hover:bg-slate-100 cursor-pointer"
            >
              <ChevronDown className={`w-3.5 h-3.5 transition-transform ${isOpen ? 'rotate-180' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {isOpen && filteredClients.length > 0 && (
        <div className="absolute z-40 left-0 right-0 mt-1.5 bg-white rounded-2xl border border-slate-200 shadow-xl shadow-slate-900/12 max-h-60 overflow-y-auto overscroll-contain divide-y divide-slate-100">
          {filteredClients.map((client) => (
            <button
              key={client.key}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onSelectClient(client);
                setIsOpen(false);
              }}
              className="w-full px-3.5 py-2.5 text-left hover:bg-blue-50/85 transition-colors cursor-pointer flex items-center justify-between gap-2.5"
            >
              <div className="flex items-start gap-2 min-w-0">
                <UserCheck className="w-4 h-4 text-blue-600 shrink-0 mt-0.5" />
                <div className="min-w-0">
                  <div className="text-xs font-extrabold text-slate-900 truncate">{client.nombre}</div>
                  {(client.telefono || client.email || client.direccion) && (
                    <div className="text-[10px] font-medium text-slate-500 truncate">
                      {[client.telefono, client.email, client.direccion].filter(Boolean).join(' • ')}
                    </div>
                  )}
                </div>
              </div>

              {client.cedulaRif && (
                <span className="px-2 py-0.5 rounded-lg bg-slate-100 border border-slate-200 font-mono text-[11px] font-bold text-slate-800 shrink-0">
                  {client.cedulaRif}
                </span>
              )}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
