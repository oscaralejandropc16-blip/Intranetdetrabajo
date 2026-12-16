import { jsPDF } from 'jspdf';
import type { ReciboCliente } from '../types/recibos';
import { checkIsHectorUser } from './supabaseAdapter';
import {
  drawCorporateVoucherHeader,
  formatMontoPdf,
  getCorporateLogoBase64,
  getSocioFirmanteAssets,
  numeroALetrasPdf,
  triggerPdfDownload,
} from './pdfCorporateHeader';

export async function generarReciboClienteBlob(recibo: ReciboCliente): Promise<{ blob: Blob; fileName: string }> {
  // Un solo recibo limpio por documento en formato Media Carta (215.9 x 142 mm), ideal para WhatsApp, correo e impresión
  const doc = new jsPDF({
    orientation: 'landscape',
    format: [142, 215.9],
    unit: 'mm',
    compress: true,
  });
  const pageWidth = doc.internal.pageSize.getWidth(); // 215.9 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 142 mm
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2; // 187.9 mm

  const preferredSocio =
    recibo.firmanteSocio || (checkIsHectorUser(recibo.abogadoReceptor) ? 'victor' : undefined);
  const [logoBase64, firmante] = await Promise.all([
    getCorporateLogoBase64('empresa'),
    getSocioFirmanteAssets(recibo.abogadoReceptor, {
      preferredSocio,
      fallbackSocio: 'victor',
    }),
  ]);

  const notaTexto = (recibo.ajusteCambiario?.activo && recibo.ajusteCambiario.notaDiferencia)
    ? recibo.ajusteCambiario.notaDiferencia
    : (recibo.notasInternas || '').trim();

  const startY = 8;
  const voucherHeight = pageHeight - startY * 2; // 126 mm

  // Borde exterior único tipo comprobante oficial
  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, startY, contentWidth, voucherHeight, 3, 3);

  let currentY = drawCorporateVoucherHeader(doc, {
    marginX,
    startY,
    contentWidth,
    pageWidth,
    logoBase64,
    logoTipo: 'empresa',
    rightTitle: `RECIBO Nº: ${recibo.numeroRecibo}`,
    rightSubtitle: `Fecha: ${recibo.fecha}${recibo.hora ? ` • ${recibo.hora}` : ''}`,
    rightBadge: '[ COMPROBANTE OFICIAL ]',
    accentRgb: [15, 23, 42],
  });

  // Sección 1: Datos del Cliente y Expediente / Caso (altura dinámica sin recortes de texto)
  currentY += 2.5;
  const boxX = marginX + 3;
  const boxW = contentWidth - 6;
  const leftLabelX = marginX + 5;
  const leftValX = marginX + 38;
  const rightLabelX = marginX + 120;
  const rightCedX = marginX + 140;
  const rightExpX = marginX + 152;
  const boxRightPadX = boxX + boxW - 2.5;

  const clientUpper = (recibo.clienteNombre || '').toUpperCase();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.0);
  const clientLines = doc.splitTextToSize(clientUpper, Math.max(40, rightLabelX - leftValX - 3)).slice(0, 2);
  const extraClientH = clientLines.length > 1 ? 3.2 : 0;

  const contactoTxt = [recibo.clienteTelefono, recibo.clienteEmail].filter(Boolean).join(' • ');
  const expTexto = (recibo.expedienteRelacionado || 'Asesoría General').trim();

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.5);
  const maxShortExpW = boxRightPadX - rightExpX;
  const canInlineExp = doc.getTextWidth(expTexto) <= maxShortExpW;

  const expFullLines = canInlineExp
    ? []
    : doc.splitTextToSize(expTexto, Math.max(60, boxRightPadX - leftValX)).slice(0, 3);

  // Calcular filas dinámicas de la ficha sin riesgo de superposición
  const row1Y = currentY + 4.4;
  const row2Y = row1Y + 4.8 + extraClientH;

  let cursorY = row2Y;
  let expRowY: number | null = null;
  let contactRowY: number | null = null;

  if (!canInlineExp) {
    cursorY += 4.6;
    expRowY = cursorY;
    cursorY += Math.max(0, expFullLines.length - 1) * 3.3;
  }

  if (contactoTxt) {
    cursorY += 4.4;
    contactRowY = cursorY;
  }

  const infoBoxH = Math.max(15.5, cursorY - currentY + 2.8);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.roundedRect(boxX, currentY, boxW, infoBoxH, 1.5, 1.5, 'FD');

  // Fila 1: Cliente y C.I. / R.I.F.
  doc.setFontSize(7.4);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('HEMOS RECIBIDO DE:', leftLabelX, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(8.0);
  doc.text(clientLines, leftValX, row1Y, { lineHeightFactor: 1.15 });

  doc.setFontSize(7.4);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('C.I. / R.I.F.:', rightLabelX, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  const cedFit = doc.splitTextToSize(recibo.clienteCedula || '—', Math.max(20, boxRightPadX - rightCedX))[0] || '—';
  doc.text(cedFit, rightCedX, row1Y);

  // Fila 2: Tipo de ingreso y Expediente corto (si cabe en una línea)
  doc.setFontSize(7.4);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('TIPO DE INGRESO:', leftLabelX, row2Y);
  doc.setTextColor(15, 23, 42);
  doc.text(recibo.tipoRecibo.toUpperCase(), leftValX, row2Y);

  if (canInlineExp) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('EXPEDIENTE / CASO:', rightLabelX, row2Y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(expTexto, rightExpX, row2Y);
  }

  if (expRowY !== null && expFullLines.length > 0) {
    doc.setFontSize(7.4);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('EXPEDIENTE / CASO:', leftLabelX, expRowY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(expFullLines, leftValX, expRowY, { lineHeightFactor: 1.2 });
  }

  if (contactRowY !== null && contactoTxt) {
    doc.setFontSize(7.4);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text('CONTACTO:', leftLabelX, contactRowY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(71, 85, 105);
    const contactFit = doc.splitTextToSize(contactoTxt, boxRightPadX - leftValX)[0] || contactoTxt;
    doc.text(contactFit, leftValX, contactRowY);
  }

  // Sección 2: Cuadro de Concepto Detallado y Total Recibido
  currentY += infoBoxH + 2.5;
  const extraBoxH = Math.max(0, infoBoxH - 16);
  const conceptHeight = notaTexto
    ? Math.max(15.5, 18.5 - extraBoxH * 0.45)
    : Math.max(19.0, 22.0 - extraBoxH * 0.35);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.roundedRect(boxX, currentY, contentWidth - 65, conceptHeight, 1.5, 1.5, 'FD');

  doc.setFontSize(6.8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(51, 65, 85);
  doc.text('POR CONCEPTO DE:', leftLabelX, currentY + 4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(15, 23, 42);
  const maxConceptLines = conceptHeight >= 18.5 ? 4 : 3;
  const splitConcepto = doc.splitTextToSize(recibo.concepto, contentWidth - 75).slice(0, maxConceptLines);
  doc.text(splitConcepto, leftLabelX, currentY + 8.0, { lineHeightFactor: 1.15 });

  const boxMontoX = pageWidth - marginX - 58;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.45);
  doc.roundedRect(boxMontoX, currentY, 55, conceptHeight, 2, 2, 'FD');

  doc.setFontSize(6.8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(51, 65, 85);
  doc.text('TOTAL RECIBIDO', boxMontoX + 27.5, currentY + 4, { align: 'center' });

  doc.setFontSize(12.5);
  doc.setTextColor(15, 23, 42);
  doc.text(formatMontoPdf(recibo.monto, recibo.moneda), boxMontoX + 27.5, currentY + 10.3, { align: 'center' });

  doc.setFontSize(6.2);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(30, 41, 59);
  if (recibo.ajusteCambiario?.activo) {
    doc.text(
      recibo.moneda === 'VES'
        ? `Valor Real: $ ${recibo.ajusteCambiario.montoRealUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`
        : `Pagado Bs. ${formatMontoPdf(recibo.ajusteCambiario.montoBolivaresPagado, 'VES').replace('Bs. ', '')}`,
      boxMontoX + 27.5,
      currentY + Math.min(13.8, conceptHeight - 4.2),
      { align: 'center' }
    );
    if (recibo.ajusteCambiario.diferenciaPendienteUsd > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(
        `ADEUDA / SALDO: $ ${recibo.ajusteCambiario.diferenciaPendienteUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        boxMontoX + 27.5,
        currentY + Math.min(17.1, conceptHeight - 1.5),
        { align: 'center' }
      );
    }
  } else if (recibo.tasaBcv && recibo.moneda === 'USD') {
    const equivBs = recibo.monto * recibo.tasaBcv;
    doc.text(`Tasa BCV: ${recibo.tasaBcv.toFixed(2)} Bs./$`, boxMontoX + 27.5, currentY + 13.8, { align: 'center' });
    doc.text(`Equiv: ${formatMontoPdf(equivBs, 'VES')}`, boxMontoX + 27.5, currentY + 16.9, { align: 'center' });
  } else {
    doc.text(`Método: ${recibo.metodoPago}`, boxMontoX + 27.5, currentY + Math.min(16.2, conceptHeight - 2.0), { align: 'center' });
  }

  // Monto en letras y Modalidad de pago
  currentY += conceptHeight + 3.4;
  doc.setFontSize(6.8);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(71, 85, 105);
  doc.text('LA CANTIDAD DE:', leftLabelX, currentY);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  const montoLetras = numeroALetrasPdf(recibo.monto, recibo.moneda);
  const letrasLines = doc.splitTextToSize(montoLetras, contentWidth - 38).slice(0, 2);
  doc.text(letrasLines, marginX + 32, currentY, { lineHeightFactor: 1.15 });
  if (letrasLines.length > 1) {
    currentY += 3.0;
  }

  currentY += 4.2;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(71, 85, 105);
  doc.text('MODALIDAD DE PAGO:', leftLabelX, currentY);

  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  let detallePago = recibo.metodoPago;
  if (recibo.bancoDestino) detallePago += ` (${recibo.bancoDestino})`;
  if (recibo.referenciaPago) detallePago += ` • Ref: ${recibo.referenciaPago}`;
  doc.text(detallePago.slice(0, 95), marginX + 37, currentY);

  // Nota de diferencial cambiario / constancia de saldo pendiente
  if (notaTexto) {
    currentY += 2.8;
    const tieneSaldoPendiente = Boolean(
      recibo.ajusteCambiario?.activo && recibo.ajusteCambiario.diferenciaPendienteUsd > 0
    );
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.1);
    const notaLines = doc.splitTextToSize(notaTexto, contentWidth - 11.5).slice(0, 3);
    const notaBoxH = notaLines.length >= 3 ? 13.5 : 11.0;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.35);
    doc.roundedRect(boxX, currentY, boxW, notaBoxH, 1.2, 1.2, 'FD');

    doc.setFillColor(15, 23, 42);
    doc.rect(boxX, currentY, 1.6, notaBoxH, 'F');

    doc.setFontSize(6.2);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(
      tieneSaldoPendiente
        ? 'CONSTANCIA DE PAGO PARCIAL Y SALDO PENDIENTE:'
        : 'NOTA / REFERENCIA DE PAGO:',
      marginX + 6.5,
      currentY + 3.5
    );

    if (tieneSaldoPendiente && recibo.ajusteCambiario) {
      doc.setTextColor(15, 23, 42);
      doc.text(
        `QUEDA DEBIENDO: $ ${recibo.ajusteCambiario.diferenciaPendienteUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`,
        pageWidth - marginX - 5,
        currentY + 3.5,
        { align: 'right' }
      );
    }

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.1);
    doc.setTextColor(30, 41, 59);
    doc.text(notaLines, marginX + 6.5, currentY + 7.0);
    currentY += notaBoxH + 3.6;
  } else {
    currentY += 4.5;
  }

  doc.setFontSize(6);
  doc.setTextColor(71, 85, 105);
  doc.text(
    'Constancia oficial de recepción económica sujeta a la Ley de Abogados y normas de ética profesional.',
    leftLabelX,
    currentY
  );

  // Firmas oficiales y Sello del Despacho
  const signY = startY + voucherHeight - 11.5;
  const signColWidth = (contentWidth - 30) / 2;

  const sign1X = marginX + 10;
  const signCenterX = sign1X + signColWidth / 2;

  if (firmante) {
    try {
      if (firmante.firmaBase64) {
        const sigH = 11.8;
        const sigW = sigH * firmante.firmaRatio;
        doc.addImage(firmante.firmaBase64, 'PNG', signCenterX - sigW / 2 - 7, signY - 11.5, sigW, sigH);
      }
      if (firmante.selloBase64) {
        const sealH = 14.5;
        const sealW = sealH * firmante.selloRatio;
        doc.addImage(firmante.selloBase64, 'PNG', signCenterX + 5.5, signY - 13.8, sealW, sealH);
      }
    } catch { }
  }

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(sign1X, signY, sign1X + signColWidth, signY);

  doc.setFontSize(7.3);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('POR ROMÁN & DELGADO C.A.', signCenterX, signY + 3.6, { align: 'center' });

  doc.setFontSize(6.2);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    firmante
      ? `${firmante.nombreCompleto} • I.P.S.A. N° ${firmante.ipsa}`
      : `Abg. Receptor: ${recibo.abogadoReceptor}`,
    signCenterX,
    signY + 7.0,
    { align: 'center' }
  );

  const sign2X = pageWidth - marginX - signColWidth - 10;
  doc.line(sign2X, signY, sign2X + signColWidth, signY);

  doc.setFontSize(7.3);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('CONFORME CLIENTE', sign2X + signColWidth / 2, signY + 3.6, { align: 'center' });

  doc.setFontSize(6.3);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(recibo.clienteNombre, sign2X + signColWidth / 2, signY + 7.0, { align: 'center', maxWidth: signColWidth });
  doc.text(`C.I. ${recibo.clienteCedula}`, sign2X + signColWidth / 2, signY + 10.0, { align: 'center' });

  const cleanClient = recibo.clienteNombre.replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `Recibo_${recibo.numeroRecibo}_${cleanClient}.pdf`;
  const blob = doc.output('blob');

  return { blob, fileName };
}

export async function exportarReciboClientePDF(recibo: ReciboCliente): Promise<void> {
  const { blob, fileName } = await generarReciboClienteBlob(recibo);
  triggerPdfDownload(blob, fileName);
}
