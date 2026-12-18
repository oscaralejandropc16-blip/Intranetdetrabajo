import { jsPDF } from 'jspdf';
import {
  buildCierreConstancia,
  formatFechaConstanciaLarga,
  getTipoConstanciaTitulo,
  type ConstanciaLaboral,
} from '../types/constancias';
import {
  EMPRESA_CORPORATE_INFO,
  getCorporateLogoBase64,
  getSocioFirmanteAssets,
  triggerPdfDownload,
} from './pdfCorporateHeader';

export async function generarConstanciaLaboralBlob(
  constancia: ConstanciaLaboral
): Promise<{ blob: Blob; fileName: string }> {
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

  const [logoBase64, firmante] = await Promise.all([
    getCorporateLogoBase64('empresa'),
    getSocioFirmanteAssets(constancia.emitidoPor, {
      preferredSocio: constancia.firmanteSocio,
      fallbackSocio: 'victor',
    }),
  ]);

  // Bandas institucionales superiores discretas
  doc.setFillColor(15, 23, 42);
  doc.rect(0, 0, pageWidth, 3.2, 'F');
  doc.setFillColor(197, 155, 39);
  doc.rect(0, 3.2, pageWidth, 0.9, 'F');

  // Membrete superior
  const headerTopY = 14;
  if (logoBase64) {
    try {
      doc.addImage(logoBase64, 'PNG', marginX, headerTopY, 17, 17);
    } catch { }
  }
  const textX = logoBase64 ? marginX + 21 : marginX;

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

  // Referencia y lugar/fecha arriba a la derecha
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

  // Destinatario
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

  // Título centrado
  cursorY += 15;
  const tituloDoc = getTipoConstanciaTitulo(constancia.tipo);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.setTextColor(15, 23, 42);
  doc.text(tituloDoc, pageWidth / 2, cursorY, { align: 'center' });
  const titleW = Math.min(contentWidth, doc.getTextWidth(tituloDoc) + 12);
  doc.setDrawColor(197, 155, 39);
  doc.setLineWidth(0.55);
  doc.line(pageWidth / 2 - titleW / 2, cursorY + 2.5, pageWidth / 2 + titleW / 2, cursorY + 2.5);

  // Cuerpo de la constancia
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

  // Bloque inferior de firma y sello oficial
  const signatureTopY = Math.max(cursorY + 8, 198);
  const centerX = pageWidth / 2;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(10.5);
  doc.setTextColor(51, 65, 85);
  doc.text('Atentamente,', centerX, signatureTopY, { align: 'center' });

  const sigBaselineY = signatureTopY + 30;
  if (firmante?.firmaBase64) {
    try {
      const sigH = 19;
      const sigW = sigH * firmante.firmaRatio;
      doc.addImage(firmante.firmaBase64, 'PNG', centerX - sigW / 2 - 4, sigBaselineY - sigH + 2, sigW, sigH);
    } catch { }
  }

  if (firmante?.selloBase64) {
    try {
      const stampH = 24;
      const stampW = stampH * firmante.selloRatio;
      doc.addImage(firmante.selloBase64, 'PNG', centerX + 18, sigBaselineY - stampH + 5, stampW, stampH);
    } catch { }
  }

  doc.setDrawColor(100, 116, 139);
  doc.setLineWidth(0.35);
  doc.line(centerX - 42, sigBaselineY, centerX + 42, sigBaselineY);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10);
  doc.setTextColor(15, 23, 42);
  doc.text(
    firmante ? firmante.nombreCompleto : 'Dr. Víctor Alfonso Román Acosta',
    centerX,
    sigBaselineY + 5.5,
    { align: 'center' }
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(
    firmante ? `Abogado • INPREABOGADO N° ${firmante.ipsa}` : 'Socio Director',
    centerX,
    sigBaselineY + 10.2,
    { align: 'center' }
  );
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(15, 23, 42);
  doc.text(EMPRESA_CORPORATE_INFO.razonSocial, centerX, sigBaselineY + 14.5, { align: 'center' });

  // Pie institucional
  const footerY = pageHeight - 13;
  doc.setDrawColor(226, 232, 240);
  doc.setLineWidth(0.25);
  doc.line(marginX, footerY - 4, pageWidth - marginX, footerY - 4);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  doc.setTextColor(100, 116, 139);
  doc.text(EMPRESA_CORPORATE_INFO.direccion, centerX, footerY, { align: 'center', maxWidth: contentWidth });

  const cleanWorker = (constancia.trabajadorNombre || 'Trabajador').replace(/[^a-zA-Z0-9]/g, '_');
  const tipoSlug = constancia.tipo === 'desempeno' ? 'Desempeno' : 'Trabajo';
  const fileName = `Constancia_${tipoSlug}_${constancia.numeroCorrelativo}_${cleanWorker}.pdf`;
  return { blob: doc.output('blob'), fileName };
}

export async function exportarConstanciaLaboralPDF(constancia: ConstanciaLaboral): Promise<void> {
  const { blob, fileName } = await generarConstanciaLaboralBlob(constancia);
  triggerPdfDownload(blob, fileName);
}
