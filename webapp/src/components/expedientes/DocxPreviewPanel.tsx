import { useEffect, useState } from 'react';
import { Download, FileText, Loader2 } from 'lucide-react';

interface DocxPreviewPanelProps {
  url: string;
  fileName: string;
}

const docxHtmlCache = new Map<string, string>();

function dataUrlToArrayBuffer(dataUrl: string): ArrayBuffer {
  const commaIdx = dataUrl.indexOf(',');
  const header = commaIdx >= 0 ? dataUrl.slice(0, commaIdx) : '';
  const body = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;

  if (header.includes(';base64')) {
    const bin = atob(body);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
    return bytes.buffer;
  }

  const decoded = decodeURIComponent(body);
  return new TextEncoder().encode(decoded).buffer;
}

function resolveDocxFetchUrl(url: string): string {
  if (url.startsWith('https://romanydelgado.com/wp-content/uploads/')) {
    return `/api/wp-pdf?url=${encodeURIComponent(url)}`;
  }
  return url;
}

/** Renderiza documentos Word (.docx) 100% en el navegador reutilizando caché HTTP inmutable. */
export default function DocxPreviewPanel({ url, fileName }: DocxPreviewPanelProps) {
  const [html, setHtml] = useState<string>(() => docxHtmlCache.get(url) || '');
  const [loading, setLoading] = useState<boolean>(() => !docxHtmlCache.has(url));
  const [errorMsg, setErrorMsg] = useState<string>('');

  useEffect(() => {
    const cached = docxHtmlCache.get(url);
    if (cached) {
      setHtml(cached);
      setLoading(false);
      setErrorMsg('');
      return;
    }

    let cancelled = false;
    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;

    const loadDocx = async () => {
      setLoading(true);
      setErrorMsg('');
      try {
        let arrayBuffer: ArrayBuffer;
        if (url.startsWith('data:')) {
          arrayBuffer = dataUrlToArrayBuffer(url);
        } else {
          const res = await fetch(resolveDocxFetchUrl(url), {
            cache: 'default',
            signal: controller?.signal,
          });
          if (!res.ok) {
            throw new Error(`HTTP ${res.status}`);
          }
          arrayBuffer = await res.arrayBuffer();
        }

        const [mammothMod, domPurifyMod] = await Promise.all([
          import('mammoth'),
          import('dompurify'),
        ]);

        const convertToHtml = mammothMod.convertToHtml || mammothMod.default?.convertToHtml;
        if (typeof convertToHtml !== 'function') {
          throw new Error('Conversor Word no disponible');
        }

        const { value: rawHtml } = await convertToHtml({ arrayBuffer });
        const DOMPurify = (domPurifyMod as any).default || domPurifyMod;
        const safeHtml =
          DOMPurify && typeof DOMPurify.sanitize === 'function'
            ? DOMPurify.sanitize(rawHtml || '', { USE_PROFILES: { html: true } })
            : '';

        if (!safeHtml.trim()) {
          throw new Error('El documento no contiene texto legible para vista previa.');
        }

        if (docxHtmlCache.size >= 20) {
          const firstKey = docxHtmlCache.keys().next().value;
          if (firstKey) docxHtmlCache.delete(firstKey);
        }
        docxHtmlCache.set(url, safeHtml);

        if (!cancelled) {
          setHtml(safeHtml);
        }
      } catch (err: any) {
        if (cancelled || err?.name === 'AbortError') return;
        setErrorMsg(err?.message || 'No se pudo generar la vista previa de este documento Word.');
      } finally {
        if (!cancelled) {
          setLoading(false);
        }
      }
    };

    void loadDocx();

    return () => {
      cancelled = true;
      controller?.abort();
    };
  }, [url]);

  if (loading) {
    return (
      <div className="w-full h-full flex flex-col items-center justify-center gap-3 text-slate-600 p-6">
        <Loader2 className="w-8 h-8 animate-spin text-blue-600" />
        <p className="text-sm font-semibold">Cargando vista previa de documento Word...</p>
      </div>
    );
  }

  if (errorMsg || !html) {
    return (
      <div className="max-w-md w-full bg-white rounded-3xl border border-slate-200 shadow-lg p-6 sm:p-8 text-center space-y-4">
        <div className="w-14 h-14 rounded-2xl bg-blue-50 border border-blue-200 text-blue-600 flex items-center justify-center mx-auto">
          <FileText className="w-7 h-7" />
        </div>
        <div className="space-y-1.5">
          <h4 className="text-base font-extrabold text-slate-900">Vista previa no disponible</h4>
          <p className="text-xs text-slate-500 leading-relaxed">
            {errorMsg || 'Este archivo Word requiere abrirse localmente.'}
          </p>
        </div>
        <a
          href={url}
          download={fileName}
          className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-700 text-white text-xs font-extrabold transition-colors shadow-sm"
        >
          <Download className="w-4 h-4" />
          Descargar {fileName}
        </a>
      </div>
    );
  }

  return (
    <div className="w-full h-full overflow-y-auto rounded-2xl bg-slate-200/70 p-2 sm:p-6">
      <article
        className="max-w-3xl mx-auto bg-white rounded-2xl border border-slate-200 shadow-sm p-5 sm:p-10 text-slate-800 text-sm leading-relaxed break-words [&_h1]:text-xl [&_h1]:font-extrabold [&_h1]:text-slate-900 [&_h1]:mb-3 [&_h2]:text-lg [&_h2]:font-bold [&_h2]:text-slate-900 [&_h2]:mt-5 [&_h2]:mb-2 [&_h3]:text-base [&_h3]:font-bold [&_h3]:mt-4 [&_h3]:mb-1.5 [&_p]:mb-3 [&_ul]:list-disc [&_ul]:pl-6 [&_ul]:mb-3 [&_ol]:list-decimal [&_ol]:pl-6 [&_ol]:mb-3 [&_li]:mb-1 [&_strong]:font-bold [&_table]:w-full [&_table]:border-collapse [&_table]:my-4 [&_table]:text-xs [&_td]:border [&_td]:border-slate-300 [&_td]:p-2 [&_th]:border [&_th]:border-slate-300 [&_th]:bg-slate-50 [&_th]:p-2 [&_th]:font-bold [&_img]:max-w-full [&_img]:h-auto [&_img]:my-3"
        dangerouslySetInnerHTML={{ __html: html }}
      />
    </div>
  );
}
