import type { jsPDF } from 'jspdf';
import type { TipoLogoDocumento } from '../types/recibos';

export const EMPRESA_CORPORATE_INFO = {
  razonSocial: 'ROMÁN & DELGADO C.A.',
  rif: 'J-508082052',
  direccion: 'Centro Comercial Multicentro Paseo El Parral, 4 Avenidas de Prebo, piso 8, oficina 86D, Valencia.',
  contacto: 'contacto@romanydelgado.com',
};

const cachedLogos: Partial<Record<TipoLogoDocumento, string>> = {};

export async function getCorporateLogoBase64(logoTipo: TipoLogoDocumento = 'empresa'): Promise<string | null> {
  if (cachedLogos[logoTipo]) return cachedLogos[logoTipo] || null;
  const srcPath = logoTipo === 'kant' ? '/dog_logo.png' : '/logo.png';

  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1000);
    try {
      const img = new Image();
      img.onload = () => {
        clearTimeout(timer);
        try {
          const canvas = document.createElement('canvas');
          const targetW = logoTipo === 'kant' ? 140 : 180;
          const targetH = logoTipo === 'kant' ? 140 : 120;
          canvas.width = targetW;
          canvas.height = targetH;
          const ctx = canvas.getContext('2d');
          if (ctx) {
            ctx.drawImage(img, 0, 0, targetW, targetH);
            const dataUrl = canvas.toDataURL('image/png', 0.9);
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
        doc.setFillColor(239, 246, 255);
        doc.setDrawColor(191, 219, 254);
        doc.roundedRect(marginX + 3, currentY, 16, 16, 2, 2, 'FD');
        doc.addImage(logoBase64, 'PNG', marginX + 4, currentY + 1, 14, 14);
      } else {
        // Placa oscura para que /logo.png (mitad izquierda blanca + mitad dorada) sea 100% nítido
        doc.setFillColor(15, 23, 42);
        doc.roundedRect(marginX + 3, currentY, 22, 15.5, 1.8, 1.8, 'F');
        doc.addImage(logoBase64, 'PNG', marginX + 4, currentY + 1.2, 20, 13);
      }
    } catch {}
  }

  const textHeaderX = logoBase64 ? (isKantLogo ? marginX + 21.5 : marginX + 27.5) : marginX + 3.5;
  const maxHeaderTextW = pageWidth - marginX - 66 - textHeaderX;

  doc.setTextColor(15, 23, 42);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.text(razonSocial, textHeaderX, currentY + 3.8);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.2);
  doc.setTextColor(71, 85, 105);
  doc.text(`R.I.F.: ${rif}`, textHeaderX, currentY + 7.6);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(100, 116, 139);
  const addrLines = doc.splitTextToSize(direccion, Math.max(50, maxHeaderTextW)).slice(0, 2);
  doc.text(addrLines, textHeaderX, currentY + 11.2);

  // Caja derecha de correlativo y fecha
  const boxWidth = 60;
  const boxReciboX = pageWidth - marginX - boxWidth - 3;
  doc.setFillColor(248, 250, 252);
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.25);
  doc.roundedRect(boxReciboX, currentY, boxWidth, 15.5, 1.5, 1.5, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(180, 83, 9);
  doc.text(rightTitle, boxReciboX + boxWidth / 2, currentY + 4.8, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(71, 85, 105);
  doc.text(rightSubtitle, boxReciboX + boxWidth / 2, currentY + 9.2, { align: 'center' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.3);
  doc.setTextColor(100, 116, 139);
  doc.text(rightBadge, boxReciboX + boxWidth / 2, currentY + 13.3, { align: 'center' });

  currentY += 17.5;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.2);
  doc.line(marginX + 3, currentY, pageWidth - marginX - 3, currentY);

  return currentY;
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
