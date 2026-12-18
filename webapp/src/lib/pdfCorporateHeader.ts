import type { jsPDF } from 'jspdf';
import type { AjusteTasaCambiaria, TipoLogoDocumento } from '../types/recibos';
import firmaVictorUrl from '../assets/firmas/firma_victor.png';
import firmaLuisUrl from '../assets/firmas/firma_luis.png';
import selloRdUrl from '../assets/firmas/sello_rd.png';

export const EMPRESA_CORPORATE_INFO = {
  razonSocial: 'ROMÁN & DELGADO C.A.',
  rif: 'J-508082052',
  direccion: 'Centro Comercial Multicentro Paseo El Parral, 4 Avenidas de Prebo, piso 8, oficina 86D, Valencia.',
  contacto: 'contacto@romanydelgado.com',
};

export type SocioFirmanteId = 'victor' | 'luis';

export interface SocioFirmanteAssets {
  id: SocioFirmanteId;
  nombreCompleto: string;
  nombreCorto: string;
  ipsa: string;
  firmaBase64: string | null;
  selloBase64: string | null;
  firmaRatio: number; // width / height
  selloRatio: number; // width / height
}

const SOCIOS_CONFIG: Record<SocioFirmanteId, { nombreCompleto: string; nombreCorto: string; ipsa: string; firmaUrl: string }> = {
  victor: {
    nombreCompleto: 'Dr. Víctor Alfonso Román Acosta',
    nombreCorto: 'Dr. Víctor A. Román A.',
    ipsa: '141.841',
    firmaUrl: firmaVictorUrl,
  },
  luis: {
    nombreCompleto: 'Dr. Luis Martin Delgado Niño',
    nombreCorto: 'Dr. Luis M. Delgado N.',
    ipsa: '297.554',
    firmaUrl: firmaLuisUrl,
  },
};

export function getSocioStaticAssets(socioId: SocioFirmanteId) {
  const cfg = SOCIOS_CONFIG[socioId];
  return {
    id: socioId,
    nombreCompleto: cfg.nombreCompleto,
    nombreCorto: cfg.nombreCorto,
    ipsa: cfg.ipsa,
    firmaUrl: cfg.firmaUrl,
    selloUrl: selloRdUrl,
  };
}

export function detectSocioFirmante(nameOrEmail?: string | null): SocioFirmanteId | null {
  if (!nameOrEmail) return null;
  const norm = String(nameOrEmail)
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
  if (!norm) return null;

  // Nunca confundir empleadas (p. ej. Carmen Luisa o Carmen Delgado) con los socios directores
  const employeeMarkers = ['carmen', 'mariela', 'hector', 'david', 'doris', 'castillo'];
  if (employeeMarkers.some(m => norm.includes(m))) {
    return null;
  }

  if (norm.includes('victor') || /\broman\b/.test(norm)) {
    return 'victor';
  }
  if (norm === 'info@romanydelgado.com' || /\bluis\b/.test(norm) || norm.startsWith('luis') || /\bdelgado\b/.test(norm)) {
    return 'luis';
  }
  return null;
}

const cachedPngAssets = new Map<string, { dataUrl: string; ratio: number }>();

async function loadRawPngAsDataUrl(srcPath: string): Promise<{ dataUrl: string; ratio: number } | null> {
  const existing = cachedPngAssets.get(srcPath);
  if (existing) return existing;

  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1500);
    try {
      const img = new Image();
      img.onload = () => {
        clearTimeout(timer);
        try {
          const w = img.naturalWidth || img.width || 200;
          const h = img.naturalHeight || img.height || 100;
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, w, h);
            const entry = { dataUrl: canvas.toDataURL('image/png'), ratio: w / Math.max(1, h) };
            cachedPngAssets.set(srcPath, entry);
            resolve(entry);
            return;
          }
        } catch (e) {
          console.warn('No se pudo cargar PNG de firma/sello:', e);
        }
        resolve(null);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = srcPath;
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

export interface SocioFirmanteResolveOptions {
  preferredSocio?: SocioFirmanteId | null;
  fallbackSocio?: SocioFirmanteId | null;
}

export async function getSocioFirmanteAssets(
  docAuthorName?: string | null,
  opts?: SocioFirmanteResolveOptions | SocioFirmanteId | null
): Promise<SocioFirmanteAssets | null> {
  const resolvedOpts: SocioFirmanteResolveOptions =
    typeof opts === 'string' ? { fallbackSocio: opts } : (opts || {});

  let activeName = '';
  let activeEmail = '';
  try {
    activeName = localStorage.getItem('rd_user_name') || '';
    activeEmail = localStorage.getItem('rd_user_email') || '';
  } catch { }

  const activeSocio = detectSocioFirmante(activeName) || detectSocioFirmante(activeEmail);
  const docSocio = detectSocioFirmante(docAuthorName);
  const socioId = resolvedOpts.preferredSocio || activeSocio || docSocio || resolvedOpts.fallbackSocio || null;
  if (!socioId) return null;

  const cfg = SOCIOS_CONFIG[socioId];
  const [firmaLoaded, selloLoaded] = await Promise.all([
    loadRawPngAsDataUrl(cfg.firmaUrl),
    loadRawPngAsDataUrl(selloRdUrl),
  ]);

  return {
    id: socioId,
    nombreCompleto: cfg.nombreCompleto,
    nombreCorto: cfg.nombreCorto,
    ipsa: cfg.ipsa,
    firmaBase64: firmaLoaded?.dataUrl || null,
    selloBase64: selloLoaded?.dataUrl || null,
    firmaRatio: firmaLoaded?.ratio || 1.6,
    selloRatio: selloLoaded?.ratio || 0.89,
  };
}

const cachedLogos: Partial<Record<TipoLogoDocumento, string>> = {};

export async function getCorporateLogoBase64(logoTipo: TipoLogoDocumento = 'empresa'): Promise<string | null> {
  if (cachedLogos[logoTipo]) return cachedLogos[logoTipo] || null;
  const srcPath = logoTipo === 'kant' ? '/dog_logo.png' : '/logo.png';

  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1500);
    try {
      const img = new Image();
      img.onload = () => {
        clearTimeout(timer);
        try {
          const natW = img.naturalWidth || img.width || 256;
          const natH = img.naturalHeight || img.height || 256;

          // Analizar en lienzo auxiliar para recortar márgenes transparentes excesivos sin deformar proporción
          const probeSize = 256;
          const probeScale = Math.min(probeSize / natW, probeSize / natH);
          const pw = Math.max(1, Math.round(natW * probeScale));
          const ph = Math.max(1, Math.round(natH * probeScale));
          const probeCanvas = document.createElement('canvas');
          probeCanvas.width = pw;
          probeCanvas.height = ph;
          const probeCtx = probeCanvas.getContext('2d');

          let sx = 0;
          let sy = 0;
          let sw = natW;
          let sh = natH;

          if (probeCtx) {
            probeCtx.drawImage(img, 0, 0, pw, ph);
            const pixels = probeCtx.getImageData(0, 0, pw, ph).data;
            let minX = pw;
            let minY = ph;
            let maxX = -1;
            let maxY = -1;
            for (let y = 0; y < ph; y++) {
              for (let x = 0; x < pw; x++) {
                if (pixels[(y * pw + x) * 4 + 3] > 12) {
                  if (x < minX) minX = x;
                  if (y < minY) minY = y;
                  if (x > maxX) maxX = x;
                  if (y > maxY) maxY = y;
                }
              }
            }
            if (maxX >= minX && maxY >= minY) {
              sx = Math.floor(minX / probeScale);
              sy = Math.floor(minY / probeScale);
              sw = Math.max(1, Math.ceil((maxX - minX + 1) / probeScale));
              sh = Math.max(1, Math.ceil((maxY - minY + 1) / probeScale));
            }
          }

          // Lienzo final cuadrado de alta nitidez preservando 100% la relación de aspecto original
          const targetSize = 320;
          const padding = 20;
          const avail = targetSize - padding * 2;
          const fitScale = Math.min(avail / sw, avail / sh);
          const drawW = sw * fitScale;
          const drawH = sh * fitScale;
          const dx = (targetSize - drawW) / 2;
          const dy = (targetSize - drawH) / 2;

          const canvas = document.createElement('canvas');
          canvas.width = targetSize;
          canvas.height = targetSize;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.imageSmoothingEnabled = true;
            ctx.imageSmoothingQuality = 'high';
            ctx.drawImage(img, sx, sy, sw, sh, dx, dy, drawW, drawH);
            const dataUrl = canvas.toDataURL('image/png', 0.92);
            cachedLogos[logoTipo] = dataUrl;
            resolve(dataUrl);
            return;
          }
        } catch (e) {
          console.warn('No se pudo procesar el logo para el PDF:', e);
        }
        resolve(null);
      };
      img.onerror = () => {
        clearTimeout(timer);
        resolve(null);
      };
      img.src = srcPath;
    } catch {
      clearTimeout(timer);
      resolve(null);
    }
  });
}

export function formatMontoPdf(monto?: number, moneda: string = 'USD'): string {
  if (monto === undefined || monto === null || !Number.isFinite(monto)) return moneda === 'USD' ? '$ 0,00' : 'Bs. 0,00';
  const formatted = monto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return moneda === 'USD' ? `$ ${formatted}` : `Bs. ${formatted}`;
}

function enteroHasta999(n: number, apocope = true): string {
  const uno = apocope ? 'UN' : 'UNO';
  const unidades = ['', uno, 'DOS', 'TRES', 'CUATRO', 'CINCO', 'SEIS', 'SIETE', 'OCHO', 'NUEVE'];
  const especiales = ['DIEZ', 'ONCE', 'DOCE', 'TRECE', 'CATORCE', 'QUINCE', 'DIECISÉIS', 'DIECISIETE', 'DIECIOCHO', 'DIECINUEVE'];
  const decenas = ['', 'DIEZ', 'VEINTE', 'TREINTA', 'CUARENTA', 'CINCUENTA', 'SESENTA', 'SETENTA', 'OCHENTA', 'NOVENTA'];
  const centenas = ['', 'CIENTO', 'DOSCIENTOS', 'TRESCIENTOS', 'CUATROCIENTOS', 'QUINIENTOS', 'SEISCIENTOS', 'SETECIENTOS', 'OCHOCIENTOS', 'NOVECIENTOS'];

  const v = Math.floor(n);
  if (v === 0) return '';
  if (v === 100) return 'CIEN';
  const c = Math.floor(v / 100);
  const resto = v % 100;
  let tail = '';
  if (resto > 0 && resto < 10) {
    tail = unidades[resto];
  } else if (resto >= 10 && resto < 20) {
    tail = especiales[resto - 10];
  } else if (resto >= 20 && resto < 30) {
    if (resto === 20) {
      tail = 'VEINTE';
    } else if (resto === 21) {
      tail = apocope ? 'VEINTIÚN' : 'VEINTIUNO';
    } else {
      tail = `VEINTI${unidades[resto - 20]}`;
    }
  } else if (resto >= 30) {
    const d = Math.floor(resto / 10);
    const u = resto % 10;
    tail = u === 0 ? decenas[d] : `${decenas[d]} Y ${unidades[u]}`;
  }
  return [c > 0 ? centenas[c] : '', tail].filter(Boolean).join(' ');
}

export function numeroALetrasPdf(monto: number, moneda: 'USD' | 'VES'): string {
  const totalCentavos = Math.round(Math.max(0, Number(monto) || 0) * 100);
  const entero = Math.floor(totalCentavos / 100);
  const centavos = totalCentavos % 100;

  let textoEntero = '';
  if (entero === 0) {
    textoEntero = 'CERO';
  } else if (entero < 1000) {
    textoEntero = enteroHasta999(entero, false);
  } else if (entero < 1_000_000) {
    const miles = Math.floor(entero / 1000);
    const resto = entero % 1000;
    const milesTxt = miles === 1 ? 'MIL' : `${enteroHasta999(miles, true)} MIL`;
    textoEntero = [milesTxt, enteroHasta999(resto, false)].filter(Boolean).join(' ');
  } else {
    textoEntero = entero.toLocaleString('es-VE');
  }

  const sufijoMoneda = moneda === 'USD'
    ? 'DÓLARES DE LOS ESTADOS UNIDOS DE AMÉRICA'
    : 'BOLÍVARES';
  const centavosTexto = centavos > 0 ? ` CON ${String(centavos).padStart(2, '0')}/100` : ' CON 00/100';

  return `${textoEntero}${centavosTexto} ${sufijoMoneda}`;
}

export interface CorporateHeaderOptions {
  marginX: number;
  startY: number;
  contentWidth: number;
  pageWidth: number;
  logoBase64: string | null;
  logoTipo?: TipoLogoDocumento;
  razonSocial?: string;
  rif?: string;
  direccion?: string;
  rightTitle: string;
  rightSubtitle: string;
  rightBadge: string;
  accentRgb?: [number, number, number];
}

export function drawCorporateVoucherHeader(doc: jsPDF, opts: CorporateHeaderOptions): number {
  const {
    marginX,
    startY,
    contentWidth,
    pageWidth,
    logoBase64,
    razonSocial = EMPRESA_CORPORATE_INFO.razonSocial,
    rif = EMPRESA_CORPORATE_INFO.rif,
    direccion = EMPRESA_CORPORATE_INFO.direccion,
    rightTitle,
    rightSubtitle,
    rightBadge,
    accentRgb = [15, 23, 42],
  } = opts;

  let currentY = startY;

  // Barra superior decorativa
  doc.setFillColor(accentRgb[0], accentRgb[1], accentRgb[2]);
  doc.rect(marginX, currentY, contentWidth, 2.5, 'F');

  currentY += 5;

  const isKantLogo = opts.logoTipo === 'kant';
  if (logoBase64) {
    try {
      if (isKantLogo) {
        doc.setFillColor(255, 255, 255);
        doc.setDrawColor(71, 85, 105);
        doc.setLineWidth(0.3);
        doc.roundedRect(marginX + 3, currentY, 16, 16, 1.8, 1.8, 'FD');
        doc.addImage(logoBase64, 'PNG', marginX + 3.8, currentY + 0.8, 14.4, 14.4);
      } else {
        // Placa oscura cuadrada (1:1) sin estiramiento para nitidez tanto en color como en blanco y negro
        doc.setFillColor(15, 23, 42);
        doc.roundedRect(marginX + 3, currentY, 16, 16, 1.8, 1.8, 'F');
        doc.addImage(logoBase64, 'PNG', marginX + 3.6, currentY + 0.6, 14.8, 14.8);
      }
    } catch { }
  }

  const textHeaderX = logoBase64 ? marginX + 21.5 : marginX + 3.5;
  const maxHeaderTextW = pageWidth - marginX - 66 - textHeaderX;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(razonSocial, textHeaderX, currentY + 3.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(30, 41, 59);
  doc.text(`R.I.F.: ${rif}`, textHeaderX, currentY + 7.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(51, 65, 85);
  const addrLines = doc.splitTextToSize(direccion, Math.max(50, maxHeaderTextW)).slice(0, 2);
  doc.text(addrLines, textHeaderX, currentY + 11.2);

  // Caja derecha de correlativo y fecha (tinta oscura nítida apta para impresión B/N)
  const boxWidth = 60;
  const boxReciboX = pageWidth - marginX - boxWidth - 3;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(71, 85, 105);
  doc.setLineWidth(0.35);
  doc.roundedRect(boxReciboX, currentY, boxWidth, 16, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(rightTitle, boxReciboX + boxWidth / 2, currentY + 4.8, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(51, 65, 85);
  doc.text(rightSubtitle, boxReciboX + boxWidth / 2, currentY + 9.4, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(30, 41, 59);
  doc.text(rightBadge, boxReciboX + boxWidth / 2, currentY + 13.6, { align: 'center' });

  currentY += 18;
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.line(marginX + 3, currentY, pageWidth - marginX - 3, currentY);

  return currentY;
}

export interface ObservacionBoxMetrics {
  notaLines: string[];
  boxH: number;
  hasSaldo: boolean;
  saldoUsd: number;
  saldoBs: number;
}

/** Calcula líneas y dimensiones del recuadro inferior de observación / saldo pendiente. */
export function measureObservacionBoxMetrics(
  doc: jsPDF,
  notaTexto: string,
  contentWidth: number,
  ajusteCambiario?: AjusteTasaCambiaria
): ObservacionBoxMetrics {
  if (!notaTexto) {
    return { notaLines: [], boxH: 0, hasSaldo: false, saldoUsd: 0, saldoBs: 0 };
  }
  const hasSaldo = Boolean(ajusteCambiario?.activo && ajusteCambiario.diferenciaPendienteUsd > 0);
  const saldoUsd = hasSaldo ? Number(ajusteCambiario?.diferenciaPendienteUsd || 0) : 0;
  const rawBs = hasSaldo ? Number(ajusteCambiario?.diferenciaPendienteBs || 0) : 0;
  const fallbackRate = Number(ajusteCambiario?.tasaMercadoAlta || 0);
  const saldoBs =
    rawBs > 0 ? rawBs : (hasSaldo && fallbackRate > 0 ? Math.round(saldoUsd * fallbackRate * 100) / 100 : 0);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  const textMaxW = hasSaldo ? Math.max(60, contentWidth - 71) : contentWidth - 11.5;
  const notaLines = doc.splitTextToSize(notaTexto, textMaxW).slice(0, 3);
  const minH = hasSaldo ? 14.4 : 9.8;
  const boxH = Math.max(minH, 5.8 + notaLines.length * 3.0);
  return { notaLines, boxH, hasSaldo, saldoUsd, saldoBs };
}

/** Dibuja el recuadro inferior con observación a la izquierda y saldo pendiente destacado en Bs. y USD a la derecha. */
export function drawObservacionSaldoPendienteBox(
  doc: jsPDF,
  params: {
    boxX: number;
    boxW: number;
    marginX: number;
    pageWidth: number;
    currentY: number;
    defaultTitle: string;
    metrics: ObservacionBoxMetrics;
  }
): void {
  const { boxX, boxW, marginX, pageWidth, currentY, defaultTitle, metrics } = params;
  const { notaLines, boxH, hasSaldo, saldoUsd, saldoBs } = metrics;
  if (!notaLines.length || boxH <= 0) return;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.35);
  doc.roundedRect(boxX, currentY, boxW, boxH, 1.2, 1.2, 'FD');

  doc.setFillColor(15, 23, 42);
  doc.rect(boxX, currentY, 1.6, boxH, 'F');

  doc.setFontSize(6.4);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(hasSaldo ? 'OBSERVACIÓN / SALDO PENDIENTE:' : defaultTitle, marginX + 6.5, currentY + 3.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.4);
  doc.setTextColor(30, 41, 59);
  doc.text(notaLines, marginX + 6.5, currentY + 7.1, { lineHeightFactor: 1.14 });

  if (hasSaldo && saldoUsd > 0) {
    const saldoBoxX = pageWidth - marginX - 58;
    const saldoBoxW = 55;
    const saldoCenterX = saldoBoxX + saldoBoxW / 2;

    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.42);
    doc.roundedRect(saldoBoxX, currentY + 0.9, saldoBoxW, boxH - 1.8, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(5.8);
    doc.setTextColor(51, 65, 85);
    doc.text('SALDO PENDIENTE', saldoCenterX, currentY + 3.6, { align: 'center' });

    if (saldoBs > 0) {
      const bsStr = formatMontoPdf(saldoBs, 'VES');
      doc.setFontSize(bsStr.length >= 15 ? 9.2 : 10.6);
      doc.setTextColor(15, 23, 42);
      doc.text(bsStr, saldoCenterX, currentY + 8.3, { align: 'center' });

      doc.setFontSize(8.2);
      doc.setTextColor(30, 41, 59);
      doc.text(`${formatMontoPdf(saldoUsd, 'USD')} USD`, saldoCenterX, currentY + 12.2, { align: 'center' });
    } else {
      doc.setFontSize(10.6);
      doc.setTextColor(15, 23, 42);
      doc.text(`${formatMontoPdf(saldoUsd, 'USD')} USD`, saldoCenterX, currentY + 9.4, { align: 'center' });
    }
  }
}

export function triggerPdfDownload(blob: Blob, fileName: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
