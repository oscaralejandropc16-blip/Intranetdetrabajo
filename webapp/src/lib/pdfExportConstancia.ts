import { jsPDF } from 'jspdf';
import {
  buildCierreConstancia,
  formatFechaConstanciaLarga,
  getTipoConstanciaTitulo,
  normalizeConstanciaTextData,
  type ConstanciaLaboral,
} from '../types/constancias';
import {
  EMPRESA_CORPORATE_INFO,
  getCorporateLogoBase64,
  getSocioFirmanteAssets,
  triggerPdfDownload,
  type SocioFirmanteAssets,
} from './pdfCorporateHeader';

function drawEmpresaLogoBadge(doc: jsPDF, logoBase64: string | null, x: number, y: number, size: number) {
  if (!logoBase64) return;
  try {
    doc.setFillColor(15, 23, 42);
    doc.roundedRect(x, y, size, size, 2, 2, 'F');
    const pad = size * 0.06;
    doc.addImage(logoBase64, 'PNG', x + pad, y + pad, size - pad * 2, size - pad * 2);
  } catch { }
}

function drawSocioSignatureBlock(
  doc: jsPDF,
  firmante: SocioFirmanteAssets | null,
  fallbackName: string,
  centerX: number,
  sigBaselineY: number,
  lineWidth: number,
  showFirmNameBelow: boolean
) {
  if (firmante?.firmaBase64) {
    try {
      const sigH = showFirmNameBelow ? 19 : 16.5;
      const sigW = sigH * firmante.firmaRatio;
      doc.addImage(firmante.firmaBase64, 'PNG', centerX - sigW / 2, sigBaselineY - sigH + 2, sigW, sigH);
    } catch { }
  }

  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.35);
  doc.line(centerX - lineWidth / 2, sigBaselineY, centerX + lineWidth / 2, sigBaselineY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(showFirmNameBelow ? 10 : 9.4);
  doc.setTextColor(15, 23, 42);
  doc.text(firmante ? firmante.nombreCompleto : fallbackName, centerX, sigBaselineY + 5.2, { align: 'center' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(showFirmNameBelow ? 8.5 : 8);
  doc.setTextColor(71, 85, 105);
  doc.text(
    firmante ? `Abogado • INPREABOGADO N° ${firmante.ipsa}` : 'Socio Director',
    centerX,
    sigBaselineY + 9.6,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(showFirmNameBelow ? 8 : 7.6);
  doc.setTextColor(15, 23, 42);
  doc.text(
    showFirmNameBelow ? EMPRESA_CORPORATE_INFO.razonSocial : 'Socio Director',
    centerX,
    sigBaselineY + 13.8,
    { align: 'center' }
  );
}

function drawFooterSignatures(
  doc: jsPDF,
  params: {
    firmanteSocio: ConstanciaLaboral['firmanteSocio'];
    victorAssets: SocioFirmanteAssets | null;
    luisAssets: SocioFirmanteAssets | null;
    pageWidth: number;
    leftCenterX: number;
    rightCenterX: number;
    sigBaselineY: number;
    lineWidth: number;
  }
) {
  const { firmanteSocio, victorAssets, luisAssets, pageWidth, leftCenterX, rightCenterX, sigBaselineY, lineWidth } = params;
  const centerX = pageWidth / 2;
  const selloData = victorAssets?.selloBase64 || luisAssets?.selloBase64 || null;
  const selloRatio = victorAssets?.selloRatio || luisAssets?.selloRatio || 0.89;

  if (firmanteSocio === 'ambos') {
    drawSocioSignatureBlock(
      doc,
      victorAssets,
      'Dr. Víctor Alfonso Román Acosta',
      leftCenterX,
      sigBaselineY,
      lineWidth,
      false
    );
    drawSocioSignatureBlock(
      doc,
      luisAssets,
      'Dr. Luis Martin Delgado Niño',
      rightCenterX,
      sigBaselineY,
      lineWidth,
      false
    );

    if (selloData) {
      try {
        const stampH = 23;
        const stampW = stampH * selloRatio;
        doc.addImage(selloData, 'PNG', centerX - stampW / 2, sigBaselineY - stampH + 5, stampW, stampH);
      } catch { }
    }
    return;
  }

  const single = firmanteSocio === 'luis' ? luisAssets : victorAssets;
  if (single?.firmaBase64) {
    try {
      const sigH = 19;
      const sigW = sigH * single.firmaRatio;
      doc.addImage(single.firmaBase64, 'PNG', centerX - sigW / 2 - 6, sigBaselineY - sigH + 2, sigW, sigH);
    } catch { }
  }
  if (selloData) {
    try {
      const stampH = 24;
      const stampW = stampH * selloRatio;
      doc.addImage(selloData, 'PNG', centerX + 18, sigBaselineY - stampH + 5, stampW, stampH);
    } catch { }
  }
  drawSocioSignatureBlock(
    doc,
    single,
    firmanteSocio === 'luis' ? 'Dr. Luis Martin Delgado Niño' : 'Dr. Víctor Alfonso Román Acosta',
    centerX,
    sigBaselineY,
    84,
    true
  );
}

function renderCertificadoDesempenoPdf(
  constancia: ConstanciaLaboral,
  assets: {
    logoEmpresa: string | null;
    logoKant: string | null;
    victorAssets: SocioFirmanteAssets | null;
    luisAssets: SocioFirmanteAssets | null;
  }
): Blob {
  // Certificado / Diploma horizontal tamaño Carta (279.4 x 215.9 mm) listo para imprimir
  const doc = new jsPDF({
    orientation: 'landscape',
    format: 'letter',
    unit: 'mm',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 279.4 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 215.9 mm
  const centerX = pageWidth / 2;

  // Fondo crema sutil y doble marco institucional (Azul Marino + Dorado)
  doc.setFillColor(253, 253, 251);
  doc.rect(0, 0, pageWidth, pageHeight, 'F');

  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(1.9);
  doc.rect(9, 9, pageWidth - 18, pageHeight - 18);

  doc.setDrawColor(197, 155, 39);
  doc.setLineWidth(0.65);
  doc.rect(12.2, 12.2, pageWidth - 24.4, pageHeight - 24.4);

  // Encabezado dual: Logo de Oficina + RIF a la izquierda | Logo de KANT a la derecha
  drawEmpresaLogoBadge(doc, assets.logoEmpresa, 19, 17, 19);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(12);
  doc.setTextColor(15, 23, 42);
  doc.text(EMPRESA_CORPORATE_INFO.razonSocial, 41, 23.5);
  doc.setFontSize(7.6);
  doc.setTextColor(148, 114, 24);
  doc.text('ESCRITORIO JURÍDICO & ASESORÍA CORPORATIVA', 41, 28);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8.2);
  doc.setTextColor(51, 65, 85);
  doc.text(`R.I.F.: ${EMPRESA_CORPORATE_INFO.rif}`, 41, 32.5);

  if (assets.logoKant) {
    try {
      doc.addImage(assets.logoKant, 'PNG', pageWidth - 38, 17, 19, 19);
    } catch { }
  }
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  doc.text('PLATAFORMA KANT', pageWidth - 41, 24.5, { align: 'right' });
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  doc.setTextColor(71, 85, 105);
  doc.text('Control de Gestión & Talento', pageWidth - 41, 29, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.3);
  doc.setTextColor(100, 116, 139);
  doc.text(`Ref.: ${constancia.numeroCorrelativo}`, pageWidth - 41, 33.2, { align: 'right' });

  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.35);
  doc.line(19, 40.5, pageWidth - 19, 40.5);

  // Subtítulo formal del año / período (sin cápsula ni borde artificial)
  const periodoTxt = `RECONOCIMIENTO AL MÉRITO LABORAL  —  ${(constancia.periodoTexto || 'AÑO 2026').toUpperCase()}`;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(148, 114, 24);
  doc.text(periodoTxt, centerX, 51, { align: 'center' });

  // Título principal
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(22);
  doc.setTextColor(15, 23, 42);
  doc.text(getTipoConstanciaTitulo('desempeno'), centerX, 62.5, { align: 'center' });
  doc.setDrawColor(197, 155, 39);
  doc.setLineWidth(0.8);
  doc.line(centerX - 48, 65.5, centerX + 48, 65.5);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(71, 85, 105);
  doc.text('El Despacho de Abogados ROMÁN & DELGADO C.A. otorga el presente reconocimiento a:', centerX, 77, { align: 'center' });

  // Nombre del colaborador destacado
  const workerUpper = (constancia.trabajadorNombre || 'COLABORADOR').trim().toUpperCase();
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(workerUpper.length > 32 ? 17 : 20);
  doc.setTextColor(23, 37, 84);
  doc.text(workerUpper, centerX, 90, { align: 'center', maxWidth: 230 });

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(centerX - 75, 93.5, centerX + 75, 93.5);

  // Datos (Cédula y Cargo)
  const metaParts = [
    constancia.trabajadorCedula?.trim() ? `C.I. ${constancia.trabajadorCedula.trim()}` : '',
    constancia.trabajadorCargo?.trim() || '',
  ].filter(Boolean);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.8);
  doc.setTextColor(51, 65, 85);
  doc.text(metaParts.join('   •   '), centerX, 101, { align: 'center' });

  // Texto de reconocimiento positivo
  const bodyLines = doc.splitTextToSize((constancia.cuerpoTexto || '').trim(), 215).slice(0, 6);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11.4);
  doc.setTextColor(30, 41, 59);
  doc.text(bodyLines, centerX, 114, { align: 'center', lineHeightFactor: 1.5 });

  // Lugar y fecha de expedición
  const ciudadCorta = (constancia.ciudadEmision || 'Valencia, Estado Carabobo').trim();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(9.5);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `Expedido en ${ciudadCorta}, el ${formatFechaConstanciaLarga(constancia.fechaEmision)}.`,
    centerX,
    144,
    { align: 'center' }
  );

  // Bloque inferior de Firmas de ambos socios y Sello Oficial
  drawFooterSignatures(doc, {
    firmanteSocio: constancia.firmanteSocio,
    victorAssets: assets.victorAssets,
    luisAssets: assets.luisAssets,
    pageWidth,
    leftCenterX: 66,
    rightCenterX: pageWidth - 66,
    sigBaselineY: 179,
    lineWidth: 66,
  });

  // Pie de dirección
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(100, 116, 139);
  doc.text(
    `${EMPRESA_CORPORATE_INFO.direccion} • ${EMPRESA_CORPORATE_INFO.contacto}`,
    centerX,
    pageHeight - 15.5,
    { align: 'center' }
  );

  return doc.output('blob');
}

function renderCartaTrabajoPdf(
  constancia: ConstanciaLaboral,
  assets: {
    logoEmpresa: string | null;
    victorAssets: SocioFirmanteAssets | null;
    luisAssets: SocioFirmanteAssets | null;
  }
): Blob {
  const doc = new jsPDF({
    orientation: 'portrait',
    format: 'letter',
    unit: 'mm',
    compress: true,
  });

  const pageWidth = doc.internal.pageSize.getWidth(); // 215.9 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 279.4 mm
  const marginX = 24;
  const contentWidth = pageWidth - marginX * 2; // 167.9 mm

  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 3.2, 'F');
  doc.setFillColor(197, 155, 39);
  doc.rect(0, 3.2, pageWidth, 0.9, 'F');

  const headerTopY = 14;
  drawEmpresaLogoBadge(doc, assets.logoEmpresa, marginX, headerTopY, 17);
  const textX = assets.logoEmpresa ? marginX + 21 : marginX;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(EMPRESA_CORPORATE_INFO.razonSocial, textX, headerTopY + 5.5);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.8);
  doc.setTextColor(148, 114, 24);
  doc.text('ESCRITORIO JURÍDICO & ASESORÍA CORPORATIVA', textX, headerTopY + 10.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(71, 85, 105);
  doc.text(
    `R.I.F.: ${EMPRESA_CORPORATE_INFO.rif} • ${EMPRESA_CORPORATE_INFO.contacto}`,
    textX,
    headerTopY + 14.8
  );

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.line(marginX, headerTopY + 20.5, pageWidth - marginX, headerTopY + 20.5);

  let cursorY = 43;
  if (constancia.numeroCorrelativo) {
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.2);
    doc.setTextColor(100, 116, 139);
    doc.text(`Ref.: ${constancia.numeroCorrelativo}`, pageWidth - marginX, cursorY, { align: 'right' });
    cursorY += 5;
  }

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.setTextColor(30, 41, 59);
  const ciudadCorta = (constancia.ciudadEmision || 'Valencia').split(',')[0].trim() || 'Valencia';
  doc.text(
    `${ciudadCorta}, ${formatFechaConstanciaLarga(constancia.fechaEmision)}`,
    pageWidth - marginX,
    cursorY,
    { align: 'right' }
  );

  cursorY = 60;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(15, 23, 42);
  const destLines = doc.splitTextToSize((constancia.dirigidoA || 'A QUIEN PUEDA INTERESAR').toUpperCase(), contentWidth);
  doc.text(destLines, marginX, cursorY);
  cursorY += destLines.length * 5.2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10);
  doc.text('Presente.-', marginX, cursorY + 0.5);

  cursorY += 15;
  const tituloDoc = getTipoConstanciaTitulo('trabajo');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(tituloDoc, pageWidth / 2, cursorY, { align: 'center' });
  const titleW = Math.min(contentWidth, doc.getTextWidth(tituloDoc) + 12);
  doc.setDrawColor(197, 155, 39);
  doc.setLineWidth(0.55);
  doc.line(pageWidth / 2 - titleW / 2, cursorY + 2.5, pageWidth / 2 + titleW / 2, cursorY + 2.5);

  cursorY += 14;
  const rawBody = (constancia.cuerpoTexto || '').trim();
  const closingText = buildCierreConstancia(constancia.ciudadEmision, constancia.fechaEmision);
  const paragraphs = [...rawBody.split(/\n\s*\n/).map(p => p.trim()).filter(Boolean), closingText];

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(11);
  doc.setTextColor(30, 41, 59);
  const lineSpacing = 6.1;

  for (const para of paragraphs) {
    const wrapped = doc.splitTextToSize(para, contentWidth);
    for (const line of wrapped) {
      if (cursorY > pageHeight - 78) {
        doc.addPage();
        cursorY = 26;
      }
      doc.text(line, marginX, cursorY);
      cursorY += lineSpacing;
    }
    cursorY += 4.5;
  }

  const signatureTopY = Math.max(cursorY + 8, 198);
  const centerX = pageWidth / 2;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Atentamente,', centerX, signatureTopY, { align: 'center' });

  drawFooterSignatures(doc, {
    firmanteSocio: constancia.firmanteSocio,
    victorAssets: assets.victorAssets,
    luisAssets: assets.luisAssets,
    pageWidth,
    leftCenterX: marginX + 32,
    rightCenterX: pageWidth - marginX - 32,
    sigBaselineY: signatureTopY + 30,
    lineWidth: 58,
  });

  const footerY = pageHeight - 13;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(marginX, footerY - 4, pageWidth - marginX, footerY - 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(100, 116, 139);
  doc.text(EMPRESA_CORPORATE_INFO.direccion, centerX, footerY, { align: 'center', maxWidth: contentWidth });

  return doc.output('blob');
}

export async function generarConstanciaLaboralBlob(
  constanciaInput: ConstanciaLaboral
): Promise<{ blob: Blob; fileName: string }> {
  const constancia = normalizeConstanciaTextData(constanciaInput).next;
  const [logoEmpresa, logoKant, victorAssets, luisAssets] = await Promise.all([
    getCorporateLogoBase64('empresa'),
    constancia.tipo === 'desempeno' ? getCorporateLogoBase64('kant') : Promise.resolve(null),
    getSocioFirmanteAssets(null, { preferredSocio: 'victor', fallbackSocio: 'victor' }),
    getSocioFirmanteAssets(null, { preferredSocio: 'luis', fallbackSocio: 'luis' }),
  ]);

  const blob =
    constancia.tipo === 'desempeno'
      ? renderCertificadoDesempenoPdf(constancia, { logoEmpresa, logoKant, victorAssets, luisAssets })
      : renderCartaTrabajoPdf(constancia, { logoEmpresa, victorAssets, luisAssets });

  const cleanWorker = (constancia.trabajadorNombre || 'Trabajador').replace(/[^a-zA-Z0-9]/g, '_');
  const tipoSlug = constancia.tipo === 'desempeno' ? 'Certificado_Desempeno' : 'Constancia_Trabajo';
  const fileName = `${tipoSlug}_${constancia.numeroCorrelativo}_${cleanWorker}.pdf`;
  return { blob, fileName };
}

export async function exportarConstanciaLaboralPDF(constancia: ConstanciaLaboral): Promise<void> {
  const { blob, fileName } = await generarConstanciaLaboralBlob(constancia);
  triggerPdfDownload(blob, fileName);
}
