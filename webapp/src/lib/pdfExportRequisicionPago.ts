import { jsPDF } from 'jspdf';
import type { RequisicionPago } from '../types/recibos';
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
  const doc = new jsPDF({ format: 'letter', unit: 'mm', compress: true });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const logoTipo = req.logoTipo || 'empresa';
  const [logoBase64, firmante] = await Promise.all([
    getCorporateLogoBase64(logoTipo),
    getSocioFirmanteAssets(req.emisorNombre),
  ]);

  const notaTexto = (req.ajusteCambiario?.activo && req.ajusteCambiario.notaDiferencia)
    ? req.ajusteCambiario.notaDiferencia
    : (req.notaVisible || '').trim();

  const drawVoucher = (startY: number, isCopy: boolean) => {
    const voucherHeight = 124;

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, startY, contentWidth, voucherHeight, 3, 3);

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
      rightSubtitle: `Fecha: ${req.fecha} • Límite: ${req.fechaLimitePago}`,
      rightBadge: isCopy ? '[ COPIA ARCHIVO / SOLICITANTE ]' : '[ ORIGINAL ADMINISTRACIÓN ]',
      accentRgb: [15, 23, 42],
    });

    // Bloque formal de Beneficiario / Categoría / Fecha Límite (nítido en B/N)
    currentY += 3;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    const benefLines = doc.splitTextToSize(req.beneficiarioNombre.toUpperCase(), 77).slice(0, 2);
    const extraBenefH = benefLines.length > 1 ? 3.2 : 0;
    const benefBoxH = 16 + extraBenefH;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX + 3, currentY, contentWidth - 6, benefBoxH, 1.5, 1.5, 'FD');

    doc.setFontSize(7.2);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('BENEFICIARIO / PAGAR A:', marginX + 5, currentY + 4.4);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(7.6);
    doc.text(benefLines, marginX + 43, currentY + 4.4);

    doc.setFontSize(7.2);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('C.I. / R.I.F.:', marginX + 122, currentY + 4.4);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text((req.beneficiarioCedulaRif || 'N/A').slice(0, 22), marginX + 142, currentY + 4.4);

    const row2Y = currentY + 9.4 + extraBenefH;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('CONCEPTO / PARTIDA:', marginX + 5, row2Y);
    doc.setTextColor(15, 23, 42);
    doc.text(req.conceptoCategoria.toUpperCase().slice(0, 35), marginX + 43, row2Y);

    doc.setTextColor(30, 41, 59);
    doc.text('EXPEDIENTE / REF.:', marginX + 122, row2Y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text((req.expedienteRelacionado || 'Administración').slice(0, 24), marginX + 153, row2Y);

    const row3Y = currentY + 13.8 + extraBenefH;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('DEBE SER PAGADO ANTES DE:', marginX + 5, row3Y);
    doc.text(req.fechaLimitePago, marginX + 48, row3Y);

    if (req.beneficiarioTelefono) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text('TELÉFONO:', marginX + 122, row3Y);
      doc.setFont('helvetica', 'normal');
      doc.text(req.beneficiarioTelefono.slice(0, 22), marginX + 142, row3Y);
    }

    // Concepto detallado + Monto solicitado
    currentY += benefBoxH + 2.5;
    const conceptHeight = notaTexto ? 18.5 : 21.5;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX + 3, currentY, contentWidth - 65, conceptHeight, 1.5, 1.5, 'FD');

    doc.setFontSize(6.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text('DESCRIPCIÓN DE LA REQUISICIÓN DE PAGO:', marginX + 5, currentY + 4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    const splitConcepto = doc.splitTextToSize(req.concepto, contentWidth - 75).slice(0, 3);
    doc.text(splitConcepto, marginX + 5, currentY + 8);

    const boxMontoX = pageWidth - marginX - 58;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.45);
    doc.roundedRect(boxMontoX, currentY, 55, conceptHeight, 2, 2, 'FD');

    doc.setFontSize(6.6);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text('MONTO REQUERIDO', boxMontoX + 27.5, currentY + 3.8, { align: 'center' });

    doc.setFontSize(12);
    doc.setTextColor(15, 23, 42);
    doc.text(formatMontoPdf(req.monto, req.moneda), boxMontoX + 27.5, currentY + 9.4, { align: 'center' });

    doc.setFontSize(6.1);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    if (req.ajusteCambiario?.activo && req.ajusteCambiario.diferenciaPendienteUsd > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(
        `ADEUDA / DIF.: $ ${req.ajusteCambiario.diferenciaPendienteUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        boxMontoX + 27.5,
        currentY + 14.8,
        { align: 'center' }
      );
    } else if (req.tasaBcv && req.moneda === 'USD' && req.tasaModo !== 'ninguna') {
      const equivBs = req.monto * req.tasaBcv;
      const rateLabel = req.tasaModo === 'mayor_valor' ? 'Ref. Mayor Tasa' : 'Tasa BCV';
      doc.text(`${rateLabel}: ${req.tasaBcv.toFixed(2)} Bs./$`, boxMontoX + 27.5, currentY + 13.0, { align: 'center' });
      doc.text(`Equiv: ${formatMontoPdf(equivBs, 'VES')}`, boxMontoX + 27.5, currentY + 16.0, { align: 'center' });
    } else if (req.metodoPagoSugerido) {
      doc.text(`Vía: ${req.metodoPagoSugerido}`, boxMontoX + 27.5, currentY + 15.0, { align: 'center' });
    }

    currentY += conceptHeight + 3.2;
    doc.setFontSize(6.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('LA CANTIDAD DE:', marginX + 5, currentY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(doc.splitTextToSize(numeroALetrasPdf(req.monto, req.moneda), contentWidth - 38).slice(0, 1), marginX + 32, currentY);

    if (req.metodoPagoSugerido || req.bancoDestino || req.referenciaPago) {
      currentY += 4;
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(71, 85, 105);
      doc.text('CANAL / DATOS DE PAGO:', marginX + 5, currentY);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(15, 23, 42);
      const via = [req.metodoPagoSugerido, req.bancoDestino, req.referenciaPago ? `Ref/Cta: ${req.referenciaPago}` : '']
        .filter(Boolean)
        .join(' • ');
      doc.text(via.slice(0, 92), marginX + 43, currentY);
    }

    if (notaTexto) {
      currentY += 3;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.0);
      const notaLines = doc.splitTextToSize(notaTexto, contentWidth - 11.5).slice(0, 3);
      const reqNotaBoxH = notaLines.length >= 3 ? 14.5 : 11.5;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.35);
      doc.roundedRect(marginX + 3, currentY, contentWidth - 6, reqNotaBoxH, 1.2, 1.2, 'FD');

      doc.setFillColor(15, 23, 42);
      doc.rect(marginX + 3, currentY, 1.6, reqNotaBoxH, 'F');

      doc.setFontSize(6.2);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text('NOTA / CONSTANCIA DE CÁLCULO:', marginX + 6.5, currentY + 3.4);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.0);
      doc.setTextColor(30, 41, 59);
      doc.text(notaLines, marginX + 6.5, currentY + 6.7);
    }

    // Pie formal: Firma Emisor | Recuadro Sello Oficial | Firma Autorizada / Recibido
    const bottomAreaTop = startY + voucherHeight - 23;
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

    // 3. Firma Aprobación / Beneficiario
    const f2X = pageWidth - marginX - colW - 6;
    doc.setDrawColor(148, 163, 184);
    doc.line(f2X, bottomAreaTop + 13, f2X + colW, bottomAreaTop + 13);
    doc.setFontSize(7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text('RECIBIDO / APROBADO PAGO', f2X + colW / 2, bottomAreaTop + 16.5, { align: 'center' });
    doc.setFontSize(6);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100, 116, 139);
    doc.text(`${req.beneficiarioNombre.slice(0, 26)} • Firma y Fecha`, f2X + colW / 2, bottomAreaTop + 19.8, { align: 'center' });
  };

  drawVoucher(10, false);

  const midY = 138;
  doc.setDrawColor(203, 213, 225);
  doc.setLineDashPattern([2, 2], 0);
  doc.line(marginX, midY, pageWidth - marginX, midY);
  doc.setFontSize(6);
  doc.setTextColor(148, 163, 184);
  doc.text('- - - - - - - - - - - - - - - - - - - - - -  CORTE POR AQUÍ  - - - - - - - - - - - - - - - - - - - - - -', pageWidth / 2, midY + 1.5, { align: 'center' });
  doc.setLineDashPattern([], 0);

  drawVoucher(144, true);

  const cleanTarget = req.beneficiarioNombre.replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `Requisicion_${req.numeroRequisicion}_${cleanTarget}.pdf`;
  const blob = doc.output('blob');
  return { blob, fileName };
}

export async function exportarRequisicionPagoPDF(req: RequisicionPago): Promise<void> {
  const { blob, fileName } = await generarRequisicionPagoBlob(req);
  triggerPdfDownload(blob, fileName);
}
