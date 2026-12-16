/**
 * Utilidades compartidas de preparación, compresión de imágenes y validación de tamaño
 * antes de enviar archivos a /api/file (límite HTTP de Vercel Serverless: ~4,5 MB en Base64).
 */

// Límite binario máximo (~3,1 MB -> ~4,2 MB en JSON Base64, seguro debajo del tope de 4,5 MB de Vercel)
export const MAX_SERVERLESS_UPLOAD_BYTES = Math.floor(3.1 * 1024 * 1024);

export function formatReadableFileSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) {
    return `${(bytes / (1024 * 1024)).toFixed(2).replace('.', ',')} MB`;
  }
  return `${(bytes / 1024).toFixed(1).replace('.', ',')} KB`;
}

function isCompressibleRasterImage(file: File): boolean {
  const mime = (file.type || '').toLowerCase();
  const name = (file.name || '').toLowerCase();
  if (mime.includes('svg') || mime.includes('gif') || name.endsWith('.svg') || name.endsWith('.gif')) {
    return false;
  }
  if (mime.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|bmp)$/i.test(name);
}

function renderCompressedJpeg(img: HTMLImageElement, maxDim: number, quality: number, baseName: string): Promise<File | null> {
  return new Promise((resolve) => {
    try {
      let width = img.naturalWidth || img.width;
      let height = img.naturalHeight || img.height;
      if (!width || !height) {
        resolve(null);
        return;
      }
      if (width > maxDim || height > maxDim) {
        if (width > height) {
          height = Math.max(1, Math.round((height * maxDim) / width));
          width = maxDim;
        } else {
          width = Math.max(1, Math.round((width * maxDim) / height));
          height = maxDim;
        }
      }
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        resolve(null);
        return;
      }
      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, width, height);
      ctx.drawImage(img, 0, 0, width, height);

      canvas.toBlob(
        (blob) => {
          if (!blob) {
            resolve(null);
            return;
          }
          const cleanBase = (baseName || 'imagen').replace(/\.[^/.]+$/, '');
          resolve(new File([blob], `${cleanBase}.jpg`, { type: 'image/jpeg', lastModified: Date.now() }));
        },
        'image/jpeg',
        quality
      );
    } catch {
      resolve(null);
    }
  });
}

function loadImageElement(file: File): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    if (typeof document === 'undefined' || typeof Image === 'undefined') {
      resolve(null);
      return;
    }
    const objectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function'
      ? URL.createObjectURL(file)
      : '';

    const cleanup = () => {
      if (objectUrl) {
        try { URL.revokeObjectURL(objectUrl); } catch { /* ignore */ }
      }
    };

    const img = new Image();
    img.onload = () => {
      cleanup();
      resolve(img);
    };
    img.onerror = () => {
      cleanup();
      resolve(null);
    };

    if (objectUrl) {
      img.src = objectUrl;
      return;
    }

    const reader = new FileReader();
    reader.onload = () => {
      img.src = String(reader.result || '');
    };
    reader.onerror = () => resolve(null);
    reader.readAsDataURL(file);
  });
}

/**
 * Comprime fotografías/imágenes pesadas de cámaras o capturas antes de enviarlas a /api/file
 * para reducir de ~4-12 MB a ~150-350 KB sin perder legibilidad en documentos o actas.
 */
export async function compressImageForUpload(file: File): Promise<File> {
  if (!isCompressibleRasterImage(file) || file.size <= 350 * 1024) {
    return file;
  }

  const img = await loadImageElement(file);
  if (!img) return file;

  let candidate = await renderCompressedJpeg(img, 1600, 0.80, file.name);
  if (candidate && candidate.size > 2 * 1024 * 1024) {
    const smaller = await renderCompressedJpeg(img, 1280, 0.68, file.name);
    if (smaller && smaller.size < candidate.size) {
      candidate = smaller;
    }
  }

  if (candidate && (candidate.size < file.size || file.size > 1.5 * 1024 * 1024)) {
    return candidate;
  }
  return file;
}

/**
 * Prepara cualquier archivo para subida: comprime si es imagen y verifica el límite de servidor.
 * Lanza un error descriptivo si sigue superando el tamaño máximo permitido.
 */
export async function prepareFileForUpload(file: File): Promise<File> {
  const prepared = await compressImageForUpload(file);
  if (prepared.size > MAX_SERVERLESS_UPLOAD_BYTES) {
    throw new Error(
      `El archivo "${file.name}" (${formatReadableFileSize(prepared.size)}) supera el límite máximo permitido de ${formatReadableFileSize(MAX_SERVERLESS_UPLOAD_BYTES)} por archivo. Por favor comprímelo o divídelo antes de subirlo.`
    );
  }
  return prepared;
}

/**
 * Verifica que todos los adjuntos pendientes tengan URL válida en la nube antes de cerrar jornada.
 * Intenta subir los que aún solo tengan binario/dataUrl local; si alguno falla, devuelve su nombre y motivo.
 */
export async function ensureAttachedFilesUploaded(
  files: any[],
  uploadFn: (file: File) => Promise<string>,
  dataUrlToFileFn: (dataUrl: string, name: string, type?: string) => File
): Promise<{ updatedFiles: any[]; failed: Array<{ name: string; reason: string }> }> {
  const updatedFiles: any[] = [];
  const failed: Array<{ name: string; reason: string }> = [];

  for (const item of files || []) {
    const itemName = item?.name || item?.file?.name || 'evidencia.pdf';
    const currentUrl = String(item?.url || '');

    if (currentUrl && !currentUrl.includes('supabase.co/storage')) {
      updatedFiles.push(item);
      continue;
    }

    if (currentUrl.includes('supabase.co/storage') && !(item?.file instanceof File) && !item?.dataUrl) {
      // Adjunto histórico de otro servidor sin copia local: descartar del envío nuevo si llegó aquí o preservar advertencia
      failed.push({
        name: itemName,
        reason: 'Pertenece al servidor anterior fuera de línea y no tiene copia local. Elimínalo y vuelve a adjuntarlo.'
      });
      updatedFiles.push(item);
      continue;
    }

    let rawFile: File | null = item?.file instanceof File ? item.file : null;
    if (!rawFile && item?.dataUrl) {
      try {
        rawFile = dataUrlToFileFn(item.dataUrl, itemName, item.type);
      } catch {
        rawFile = null;
      }
    }

    if (!rawFile) {
      failed.push({
        name: itemName,
        reason: 'No completó la subida al servidor ni conserva respaldo local en este dispositivo. Elimínalo y vuelve a cargarlo.'
      });
      updatedFiles.push(item);
      continue;
    }

    try {
      const prepared = await prepareFileForUpload(rawFile);
      const uploadedUrl = await uploadFn(prepared);
      updatedFiles.push({
        ...item,
        file: prepared,
        name: prepared.name,
        type: prepared.type,
        size: prepared.size,
        url: uploadedUrl,
        dataUrl: '',
        uploadFailed: false,
        uploadError: ''
      });
    } catch (err: any) {
      failed.push({
        name: itemName,
        reason: err?.message || 'Error de conexión al intentar subir el archivo.'
      });
      updatedFiles.push(item);
    }
  }

  return { updatedFiles, failed };
}

/**
 * Calcula un hash SHA-256 hexadecimal a partir del contenido binario de un Data URL (o texto).
 * Sirve para detectar comprobantes bancarios duplicados entre distintos recibos de nómina.
 */
export async function computeDataUrlSha256(dataUrl: string): Promise<string> {
  const raw = String(dataUrl || '').trim();
  if (!raw) return '';
  const commaIdx = raw.indexOf(',');
  const b64 = commaIdx >= 0 ? raw.slice(commaIdx + 1) : raw;

  let bytes: Uint8Array;
  try {
    const bin = atob(b64);
    bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) {
      bytes[i] = bin.charCodeAt(i);
    }
  } catch {
    bytes = new TextEncoder().encode(raw);
  }

  try {
    if (typeof crypto !== 'undefined' && crypto.subtle?.digest) {
      const digest = await crypto.subtle.digest('SHA-256', bytes as BufferSource);
      return Array.from(new Uint8Array(digest))
        .map(b => b.toString(16).padStart(2, '0'))
        .join('');
    }
  } catch {
    // fallback determinista si Web Crypto no está disponible
  }

  let h1 = 0x811c9dc5;
  let h2 = 0x9e3779b9;
  for (let i = 0; i < bytes.length; i++) {
    h1 ^= bytes[i];
    h1 = Math.imul(h1, 0x01000193);
    h2 ^= bytes[i] + ((i * 31) & 0xff);
    h2 = Math.imul(h2, 0x85ebca6b);
  }
  return `fnv_${bytes.length}_${(h1 >>> 0).toString(16).padStart(8, '0')}${(h2 >>> 0).toString(16).padStart(8, '0')}`;
}
