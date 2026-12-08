import React from 'react';
import { Eye, Loader2, Upload } from 'lucide-react';
import type { ReciboNomina } from '../../types/nomina';

export interface CapturePreviewPayload {
  url: string;
  title: string;
  recibo?: ReciboNomina;
  justUploaded?: boolean;
}

interface ReciboCaptureActionProps {
  recibo: ReciboNomina;
  uploadingId?: string | null;
  onPreview: (payload: CapturePreviewPayload) => void;
  onAttachCapture?: (recibo: ReciboNomina, file: File) => void | Promise<void>;
  /**
   * 'compact': ideal para filas de tabla en escritorio.
   * 'labeled': botón con texto visible, ideal para tarjetas móviles.
   */
  variant?: 'compact' | 'labeled';
}

export default function ReciboCaptureAction({
  recibo,
  uploadingId,
  onPreview,
  onAttachCapture,
  variant = 'compact'
}: ReciboCaptureActionProps) {
  const captureSrc = recibo.comprobanteUrl || recibo.comprobanteBase64;
  const isUploading = uploadingId === recibo.id;

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onAttachCapture) return;
    void onAttachCapture(recibo, file);
  };

  if (captureSrc) {
    return (
      <button
        type="button"
        onClick={() =>
          onPreview({
            url: captureSrc,
            title: `Comprobante Bancario • ${recibo.empleadoNombre} (${recibo.numeroRecibo})`,
            recibo
          })
        }
        className={
          variant === 'labeled'
            ? 'min-h-[38px] px-3 py-2 rounded-xl bg-white border border-slate-200 hover:bg-slate-100 text-slate-700 text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer active:scale-95'
            : 'p-2 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 transition-all cursor-pointer active:scale-95'
        }
        title="Ver capture bancario adjunto"
      >
        <Eye className="w-3.5 h-3.5 text-emerald-600" />
        {variant === 'labeled' && <span>Capture</span>}
      </button>
    );
  }

  if (!onAttachCapture) return null;

  return (
    <label
      className={
        variant === 'labeled'
          ? `min-h-[38px] px-3 py-2 rounded-xl bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-800 text-xs font-bold inline-flex items-center gap-1.5 transition-all cursor-pointer select-none active:scale-95 ${
              isUploading ? 'opacity-60 pointer-events-none' : ''
            }`
          : `px-2 py-1.5 rounded-xl bg-amber-50 border border-amber-300 hover:bg-amber-100 text-amber-800 text-[11px] font-bold inline-flex items-center gap-1 transition-all cursor-pointer select-none whitespace-nowrap shrink-0 active:scale-95 ${
              isUploading ? 'opacity-60 pointer-events-none' : ''
            }`
      }
      title="Adjuntar capture bancario a este recibo"
    >
      {isUploading ? (
        <Loader2 className="w-3.5 h-3.5 animate-spin text-amber-700" />
      ) : (
        <Upload className="w-3.5 h-3.5 text-amber-700" />
      )}
      <span>{isUploading ? 'Subiendo...' : '+ Capture'}</span>
      <input
        type="file"
        accept="image/*"
        onChange={handleFileChange}
        disabled={isUploading}
        className="hidden"
      />
    </label>
  );
}
