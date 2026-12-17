import { jsPDF } from 'jspdf';
import type { RequisicionPago } from '../types/recibos';
import { checkIsHectorUser } from './supabaseAdapter';
import {
  drawCorporateVoucherHeader,
  EMPRESA_CORPORATE_INFO,
  formatMontoPdf,
  getCorporateLogoBase64,
  getSocioFirmanteAssets,
  numeroALetrasPdf,
  triggerPdfDownload,
} from './pdfCorporateHeader';

export async function generarRequisicionPagoBlob(req: RequisicionPago): Promise<{ blob: Blob; fileName: string }> {
  // Una sola requisición limpia por archivo en formato Media Carta (215.9 x 142 mm), ideal para WhatsApp, correo e impresión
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

  const logoTipo = req.logoTipo || 'empresa';
  const preferredSocio =
    req.firmanteSocio || (checkIsHectorUser(req.emisorNombre) ? 'victor' : undefined);
  const [logoBase64, firmante] = await Promise.all([
    getCorporateLogoBase64(logoTipo),
    getSocioFirmanteAssets(req.emisorNombre, {
      preferredSocio,
      fallbackSocio: 'victor',
    }),
  ]);

  const notaTexto = (req.ajusteCambiario?.activo && req.ajusteCambiario.notaDiferencia)
    ? req.ajusteCambiario.notaDiferencia
    : (req.notaVisible || '').trim();

  const startY = 8;
  const voucherHeight = pageHeight - startY * 2; // 126 mm
  const bottomAreaTop = startY + voucherHeight - 22.5; // 111.5 mm

  doc.setDrawColor(203, 213, 225);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, startY, contentWidth, voucherHeight, 3, 3);

  const isCobroCliente = req.tipoOperacion === 'cobro_cliente';
  const hasFechaLimite = Boolean(req.fechaLimitePago && req.fechaLimitePago.trim());
  const hasDireccion = Boolean(req.beneficiarioDireccion && req.beneficiarioDireccion.trim());

  let currentY = drawCorporateVoucherHeader(doc, {
    marginX,
    startY,
    contentWidth,
    pageWidth,
    logoBase64,
    logoTipo,
    razonSocial: req.empresaRazonSocial || EMPRESA_CORPORATE_INFO.razonSocial,
    rif: req.empresaRif || EMPRESA_CORPORATE_INFO.rif,
    direccion: req.empresaDireccion || EMPRESA_CORPORATE_INFO.direccion,
    rightTitle: `REQUISICIÓN Nº: ${req.numeroRequisicion}`,
    rightSubtitle: hasFechaLimite
      ? `Fecha: ${req.fecha} • Límite: ${req.fechaLimitePago}`
      : `Fecha de Emisión: ${req.fecha}`,
    rightBadge: '[ COMPROBANTE OFICIAL ]',
    accentRgb: [15, 23, 42],
  });

  // Bloque 1: Beneficiario/Cliente, Categoría, Expediente/Ref (sin recortes), Dirección y Fecha Límite
  currentY += 2.3;
  const boxX = marginX + 3;
  const boxW = contentWidth - 6;
  const leftLabelX = marginX + 5;
  const leftValX = marginX + 43;
  const rightLabelX = marginX + 120;
  const rightValX = marginX + 139;
  const boxRightPadX = boxX + boxW - 2.5;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.4);
  const benefLines = doc.splitTextToSize((req.beneficiarioNombre || '').toUpperCase(), Math.max(40, rightLabelX - leftValX - 3)).slice(0, 2);
  const extraBenefH = benefLines.length > 1 ? 3.0 : 0;

  const expText = (req.expedienteRelacionado || 'Administración').trim();
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.1);
  const canInlineExp = doc.getTextWidth(expText) <= (boxRightPadX - rightValX);
  const expFullLines = canInlineExp
    ? []
    : doc.splitTextToSize(expText, Math.max(60, boxRightPadX - leftValX)).slice(0, 3);

  doc.setFontSize(6.4);
  const dirLines = hasDireccion
    ? doc.splitTextToSize(req.beneficiarioDireccion!.trim(), Math.max(60, boxRightPadX - (marginX + 35))).slice(0, 2)
    : [];

  const hasRow3 = hasFechaLimite || Boolean(req.beneficiarioTelefono);

  const row1Y = currentY + 4.3;
  const row2Y = row1Y + 4.7 + extraBenefH;
  let cursorY = row2Y;
  let expRowY: number | null = null;
  let row3Y: number | null = null;
  let dirRowY: number | null = null;

  if (!canInlineExp) {
    cursorY += 4.3;
    expRowY = cursorY;
    cursorY += Math.max(0, expFullLines.length - 1) * 3.1;
  }

  if (hasRow3) {
    cursorY += 4.2;
    row3Y = cursorY;
  }

  if (dirLines.length > 0) {
    cursorY += 4.0;
    dirRowY = cursorY;
    cursorY += Math.max(0, dirLines.length - 1) * 3.0;
  }

  const benefBoxH = Math.max(12.2, cursorY - currentY + 2.6);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.roundedRect(boxX, currentY, boxW, benefBoxH, 1.5, 1.5, 'FD');

  // Fila 1: Beneficiario y C.I./R.I.F.
  doc.setFontSize(7.1);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text(isCobroCliente ? 'CLIENTE / DIRIGIDO A:' : 'BENEFICIARIO / PAGAR A:', leftLabelX, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  doc.setFontSize(7.4);
  doc.text(benefLines, leftValX, row1Y, { lineHeightFactor: 1.15 });

  doc.setFontSize(7.1);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('C.I. / R.I.F.:', rightLabelX, row1Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  const cedFit = doc.splitTextToSize(req.beneficiarioCedulaRif || 'N/A', Math.max(20, boxRightPadX - rightValX))[0] || 'N/A';
  doc.text(cedFit, rightValX, row1Y);

  // Fila 2: Concepto/Partida y Exp./Ref. (inline si cabe)
  doc.setFontSize(7.1);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(30, 41, 59);
  doc.text('CONCEPTO / PARTIDA:', leftLabelX, row2Y);
  doc.setTextColor(15, 23, 42);
  const catMaxW = canInlineExp ? (rightLabelX - leftValX - 3) : (boxRightPadX - leftValX);
  const catFit = doc.splitTextToSize((req.conceptoCategoria || '').toUpperCase(), Math.max(30, catMaxW))[0] || '';
  doc.text(catFit, leftValX, row2Y);

  if (canInlineExp) {
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('EXP. / REF.:', rightLabelX, row2Y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(expText, rightValX, row2Y);
  }

  if (expRowY !== null && expFullLines.length > 0) {
    doc.setFontSize(7.1);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('EXP. / REF.:', leftLabelX, expRowY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(expFullLines, leftValX, expRowY, { lineHeightFactor: 1.15 });
  }

  if (row3Y !== null) {
    if (hasFechaLimite) {
      doc.setFontSize(7.0);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text('DEBE SER PAGADO ANTES DE:', leftLabelX, row3Y);
      doc.text(req.fechaLimitePago!.trim(), marginX + 48, row3Y);
    }
    if (req.beneficiarioTelefono) {
      doc.setFontSize(7.0);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text('TELÉFONO:', rightLabelX, row3Y);
      doc.setFont('helvetica', 'normal');
      const telFit = doc.splitTextToSize(req.beneficiarioTelefono, Math.max(20, boxRightPadX - rightValX))[0] || req.beneficiarioTelefono;
      doc.text(telFit, rightValX, row3Y);
    }
  }

  if (dirRowY !== null && dirLines.length > 0) {
    doc.setFontSize(6.6);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('DIRECCIÓN FISCAL:', leftLabelX, dirRowY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.setFontSize(6.4);
    doc.text(dirLines, marginX + 35, dirRowY, { lineHeightFactor: 1.15 });
  }

  // Si es cobro en USD con equivalente activo en Bs. (Mayor Tasa / BCV), destacar Bolívares arriba para evitar errores de pago
  const showBsAsPrimary = Boolean(req.moneda === 'USD' && req.tasaBcv && req.tasaBcv > 0 && req.tasaModo !== 'ninguna' && !req.incluirIva);
  const equivBsMonto = showBsAsPrimary ? req.monto * (req.tasaBcv || 0) : 0;

  // Calcular reservas inferiores antes de fijar altura del cuadro Descripción + Monto
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.7);
  const montoLetras = showBsAsPrimary
    ? `${numeroALetrasPdf(equivBsMonto, 'VES')} (EQUIV. ${formatMontoPdf(req.monto, 'USD')})`
    : numeroALetrasPdf(req.monto, req.moneda);
  const letrasLines = doc.splitTextToSize(montoLetras, contentWidth - 38).slice(0, 2);
  const hasCanal = Boolean(req.metodoPagoSugerido || req.bancoDestino || req.referenciaPago);

  doc.setFontSize(6.4);
  const notaLines = notaTexto ? doc.splitTextToSize(notaTexto, contentWidth - 11.5).slice(0, 3) : [];
  const reqNotaBoxH = notaLines.length > 0 ? Math.max(9.8, 5.6 + notaLines.length * 3.0) : 0;

  const belowBox2H =
    3.0 +
    (letrasLines.length > 1 ? 2.8 : 0) +
    (hasCanal ? 3.8 : 0) +
    (reqNotaBoxH > 0 ? 2.6 + reqNotaBoxH : 0) +
    1.8;

  currentY += benefBoxH + 2.2;
  const maxAllowedConceptH = Math.max(16.0, bottomAreaTop - currentY - belowBox2H);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  const splitConcepto = doc.splitTextToSize(req.concepto, contentWidth - 73).slice(0, 4);
  const desiredConceptH = Math.max(18.5, 8.0 + splitConcepto.length * 3.3);
  const conceptHeight = Math.min(maxAllowedConceptH, desiredConceptH);
  const fittedConceptLines = conceptHeight < 18.0 ? splitConcepto.slice(0, 3) : splitConcepto;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.25);
  doc.roundedRect(boxX, currentY, contentWidth - 65, conceptHeight, 1.5, 1.5, 'FD');

  doc.setFontSize(6.7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(51, 65, 85);
  doc.text('DESCRIPCIÓN DE LA REQUISICIÓN DE PAGO:', leftLabelX, currentY + 3.9);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.6);
  doc.setTextColor(15, 23, 42);
  doc.text(fittedConceptLines, leftLabelX, currentY + 7.7, { lineHeightFactor: 1.12 });

  const boxMontoX = pageWidth - marginX - 58;
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(0.45);
  doc.roundedRect(boxMontoX, currentY, 55, conceptHeight, 2, 2, 'FD');

  doc.setFontSize(6.5);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(51, 65, 85);
  doc.text(req.incluirIva ? 'TOTAL REQUERIDO (CON IVA)' : 'MONTO REQUERIDO', boxMontoX + 27.5, currentY + 3.7, { align: 'center' });

  if (showBsAsPrimary) {
    const bsPrimaryStr = formatMontoPdf(equivBsMonto, 'VES');
    doc.setFontSize(bsPrimaryStr.length >= 15 ? 9.8 : 11.2);
    doc.setTextColor(15, 23, 42);
    doc.text(bsPrimaryStr, boxMontoX + 27.5, currentY + 8.9, { align: 'center' });

    const rateLabel = req.tasaModo === 'mayor_valor' ? 'Mayor Tasa' : 'BCV';
    doc.setFontSize(6.3);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text(`Equiv: ${formatMontoPdf(req.monto, 'USD')} USD`, boxMontoX + 27.5, currentY + 12.8, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    doc.text(`${rateLabel}: ${(req.tasaBcv || 0).toFixed(2)} Bs./$`, boxMontoX + 27.5, currentY + 15.8, { align: 'center' });
  } else {
    doc.setFontSize(11.6);
    doc.setTextColor(15, 23, 42);
    doc.text(formatMontoPdf(req.monto, req.moneda), boxMontoX + 27.5, currentY + 9.0, { align: 'center' });

    doc.setFontSize(6.1);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(51, 65, 85);
    if (req.incluirIva && req.baseImponible && req.ivaMonto) {
      const unitSuffix = req.moneda === 'USD' ? '$' : 'Bs.';
      doc.text(
        `Base: ${req.baseImponible.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unitSuffix}`,
        boxMontoX + 27.5,
        currentY + 12.4,
        { align: 'center' }
      );
      doc.text(
        `IVA ${req.ivaPorcentaje || 16}%: ${req.ivaMonto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unitSuffix}`,
        boxMontoX + 27.5,
        currentY + 15.2,
        { align: 'center' }
      );
      if (req.tasaBcv && req.tasaModo === 'bcv' && conceptHeight >= 19.5) {
        doc.text(`Tasa BCV: ${req.tasaBcv.toFixed(2)} Bs./$`, boxMontoX + 27.5, currentY + 18.0, { align: 'center' });
      }
    } else if (req.metodoPagoSugerido) {
      doc.text(`Vía: ${req.metodoPagoSugerido}`, boxMontoX + 27.5, currentY + Math.min(14.8, conceptHeight - 2.2), { align: 'center' });
    }
  }

  currentY += conceptHeight + 3.0;
  doc.setFontSize(6.7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(71, 85, 105);
  doc.text('LA CANTIDAD DE:', leftLabelX, currentY);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(15, 23, 42);
  doc.text(letrasLines, marginX + 32, currentY, { lineHeightFactor: 1.12 });
  if (letrasLines.length > 1) {
    currentY += 2.8;
  }

  if (hasCanal) {
    currentY += 3.8;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('CANAL / DATOS DE PAGO:', leftLabelX, currentY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const via = [req.metodoPagoSugerido, req.bancoDestino, req.referenciaPago ? `Ref/Cta: ${req.referenciaPago}` : '']
      .filter(Boolean)
      .join(' • ');
    const viaFit = doc.splitTextToSize(via, Math.max(40, boxRightPadX - leftValX))[0] || via;
    doc.text(viaFit, leftValX, currentY);
  }

  if (notaTexto && reqNotaBoxH > 0) {
    currentY += 2.6;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.35);
    doc.roundedRect(boxX, currentY, boxW, reqNotaBoxH, 1.2, 1.2, 'FD');

    doc.setFillColor(15, 23, 42);
    doc.rect(boxX, currentY, 1.6, reqNotaBoxH, 'F');

    doc.setFontSize(6.3);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('CONDICIÓN / OBSERVACIÓN:', marginX + 6.5, currentY + 3.4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.4);
    doc.setTextColor(30, 41, 59);
    doc.text(notaLines, marginX + 6.5, currentY + 6.6, { lineHeightFactor: 1.15 });
  }

  // Pie formal: Firma Emisor | Recuadro Sello Oficial | Firma Autorizada / Cliente
  const colW = 54;

  // 1. Firma Solicitante / Emisor
  const f1X = marginX + 6;
  const f1CenterX = f1X + colW / 2;
  if (firmante?.firmaBase64) {
    try {
      const sigH = 12.2;
      const sigW = sigH * firmante.firmaRatio;
      doc.addImage(firmante.firmaBase64, 'PNG', f1CenterX - sigW / 2, bottomAreaTop + 13 - 11.4, sigW, sigH);
    } catch {}
  }
  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.line(f1X, bottomAreaTop + 13, f1X + colW, bottomAreaTop + 13);
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text('POR ROMÁN & DELGADO C.A.', f1CenterX, bottomAreaTop + 16.5, { align: 'center' });
  doc.setFontSize(5.7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(71, 85, 105);
  doc.text(
    firmante
      ? `${firmante.nombreCorto} • IPSA ${firmante.ipsa}`
      : `Solicita / Autoriza: ${req.emisorNombre}`,
    f1CenterX,
    bottomAreaTop + 19.8,
    { align: 'center' }
  );

  // 2. Espacio formal de Sello
  const sealW = 42;
  const sealX = marginX + contentWidth / 2 - sealW / 2;
  doc.setDrawColor(100, 116, 139);
  doc.setLineDashPattern([1.2, 1.2], 0);
  doc.roundedRect(sealX, bottomAreaTop + 1, sealW, 19, 1.5, 1.5);
  doc.setLineDashPattern([], 0);
  if (firmante?.selloBase64) {
    try {
      const stampH = 16.4;
      const stampW = stampH * firmante.selloRatio;
      doc.addImage(firmante.selloBase64, 'PNG', sealX + (sealW - stampW) / 2, bottomAreaTop + 2.3, stampW, stampH);
    } catch {}
  } else {
    doc.setFontSize(6.2);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('SELLO OFICIAL', sealX + sealW / 2, bottomAreaTop + 10.5, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.4);
    doc.text('ROMÁN & DELGADO C.A.', sealX + sealW / 2, bottomAreaTop + 13.8, { align: 'center' });
  }

  // 3. Firma Aprobación / Beneficiario o Cliente
  const f2X = pageWidth - marginX - colW - 6;
  doc.setDrawColor(148, 163, 184);
  doc.line(f2X, bottomAreaTop + 13, f2X + colW, bottomAreaTop + 13);
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(15, 23, 42);
  doc.text(isCobroCliente ? 'RECIBIDO / CONFORME CLIENTE' : 'RECIBIDO / APROBADO PAGO', f2X + colW / 2, bottomAreaTop + 16.5, { align: 'center' });
  doc.setFontSize(6);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(100, 116, 139);
  doc.text(`${req.beneficiarioNombre} • Firma y Fecha`, f2X + colW / 2, bottomAreaTop + 19.8, { align: 'center', maxWidth: colW + 4 });

  const cleanTarget = req.beneficiarioNombre.replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `Requisicion_${req.numeroRequisicion}_${cleanTarget}.pdf`;
  const blob = doc.output('blob');
  return { blob, fileName };
}

export async function exportarRequisicionPagoPDF(req: RequisicionPago): Promise<void> {
  const { blob, fileName } = await generarRequisicionPagoBlob(req);
  triggerPdfDownload(blob, fileName);
}
