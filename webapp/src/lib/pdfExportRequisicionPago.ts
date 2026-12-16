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
  const doc = new jsPDF({ format: 'letter', unit: 'mm', compress: true });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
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

  const drawVoucher = (startY: number, isCopy: boolean) => {
    const voucherHeight = 124;

    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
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
      rightBadge: isCopy ? '[ COPIA ARCHIVO / SOLICITANTE ]' : '[ ORIGINAL ADMINISTRACIÓN ]',
      accentRgb: [15, 23, 42],
    });

    // Bloque formal de Beneficiario/Cliente, Categoría, Dirección y Fecha Límite opcional (nítido en B/N)
    currentY += 2.5;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.4);
    const benefLines = doc.splitTextToSize(req.beneficiarioNombre.toUpperCase(), 75).slice(0, 2);
    const extraBenefH = benefLines.length > 1 ? 3.0 : 0;

    doc.setFontSize(6.5);
    const dirLines = hasDireccion
      ? doc.splitTextToSize(req.beneficiarioDireccion!.trim(), contentWidth - 46).slice(0, 2)
      : [];
    const hasRow3 = hasFechaLimite || Boolean(req.beneficiarioTelefono);
    const extraDirH = dirLines.length > 0 ? (dirLines.length * 3.1 + 1.4) : 0;
    const benefBoxH = (hasRow3 ? 15.2 : 11.4) + extraBenefH + extraDirH;

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX + 3, currentY, contentWidth - 6, benefBoxH, 1.5, 1.5, 'FD');

    doc.setFontSize(7.1);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text(isCobroCliente ? 'CLIENTE / DIRIGIDO A:' : 'BENEFICIARIO / PAGAR A:', marginX + 5, currentY + 4.3);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(7.4);
    doc.text(benefLines, marginX + 43, currentY + 4.3);

    doc.setFontSize(7.1);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('C.I. / R.I.F.:', marginX + 120, currentY + 4.3);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text((req.beneficiarioCedulaRif || 'N/A').slice(0, 22), marginX + 139, currentY + 4.3);

    const row2Y = currentY + 9.0 + extraBenefH;
    doc.setFontSize(7.1);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('CONCEPTO / PARTIDA:', marginX + 5, row2Y);
    doc.setTextColor(15, 23, 42);
    doc.text(req.conceptoCategoria.toUpperCase().slice(0, 34), marginX + 43, row2Y);

    doc.setTextColor(30, 41, 59);
    doc.text('EXP. / REF.:', marginX + 120, row2Y);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const expText = (req.expedienteRelacionado || 'Administración').trim();
    const expFitted = doc.splitTextToSize(expText, 44)[0] || expText;
    doc.text(expFitted, marginX + 139, row2Y);

    let nextInnerY = row2Y;
    if (hasRow3) {
      nextInnerY += 4.3;
      if (hasFechaLimite) {
        doc.setFontSize(7.0);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text('DEBE SER PAGADO ANTES DE:', marginX + 5, nextInnerY);
        doc.text(req.fechaLimitePago!.trim(), marginX + 48, nextInnerY);
      }
      if (req.beneficiarioTelefono) {
        doc.setFontSize(7.0);
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(30, 41, 59);
        doc.text('TELÉFONO:', marginX + 120, nextInnerY);
        doc.setFont('helvetica', 'normal');
        doc.text(req.beneficiarioTelefono.slice(0, 22), marginX + 139, nextInnerY);
      }
    }

    if (dirLines.length > 0) {
      nextInnerY += 4.1;
      doc.setFontSize(6.6);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(30, 41, 59);
      doc.text('DIRECCIÓN FISCAL:', marginX + 5, nextInnerY);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(51, 65, 85);
      doc.setFontSize(6.4);
      doc.text(dirLines, marginX + 35, nextInnerY);
    }

    // Concepto detallado + Monto solicitado
    currentY += benefBoxH + 2.2;
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    const splitConcepto = doc.splitTextToSize(req.concepto, contentWidth - 73).slice(0, 4);
    const conceptHeight = Math.max(18.5, 8.2 + splitConcepto.length * 3.4);

    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX + 3, currentY, contentWidth - 65, conceptHeight, 1.5, 1.5, 'FD');

    doc.setFontSize(6.7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text('DESCRIPCIÓN DE LA REQUISICIÓN DE PAGO:', marginX + 5, currentY + 3.9);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.6);
    doc.setTextColor(15, 23, 42);
    doc.text(splitConcepto, marginX + 5, currentY + 7.7);

    const boxMontoX = pageWidth - marginX - 58;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(15, 23, 42);
    doc.setLineWidth(0.45);
    doc.roundedRect(boxMontoX, currentY, 55, conceptHeight, 2, 2, 'FD');

    doc.setFontSize(6.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text(req.incluirIva ? 'TOTAL REQUERIDO (CON IVA)' : 'MONTO REQUERIDO', boxMontoX + 27.5, currentY + 3.7, { align: 'center' });

    doc.setFontSize(11.6);
    doc.setTextColor(15, 23, 42);
    doc.text(formatMontoPdf(req.monto, req.moneda), boxMontoX + 27.5, currentY + 9.0, { align: 'center' });

    doc.setFontSize(5.7);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    if (req.ajusteCambiario?.activo && req.ajusteCambiario.diferenciaPendienteUsd > 0) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(
        `ADEUDA / DIF.: $ ${req.ajusteCambiario.diferenciaPendienteUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
        boxMontoX + 27.5,
        currentY + 14.2,
        { align: 'center' }
      );
    } else if (req.incluirIva && req.baseImponible && req.ivaMonto) {
      const unitSuffix = req.moneda === 'USD' ? '$' : 'Bs.';
      doc.text(
        `Base: ${req.baseImponible.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unitSuffix}`,
        boxMontoX + 27.5,
        currentY + 12.6,
        { align: 'center' }
      );
      doc.text(
        `IVA ${req.ivaPorcentaje || 16}%: ${req.ivaMonto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} ${unitSuffix}`,
        boxMontoX + 27.5,
        currentY + 15.6,
        { align: 'center' }
      );
      if (req.tasaBcv && req.tasaModo === 'bcv') {
        doc.text(`Tasa BCV: ${req.tasaBcv.toFixed(2)} Bs./$`, boxMontoX + 27.5, currentY + 18.6, { align: 'center' });
      }
    } else if (req.tasaBcv && req.moneda === 'USD' && req.tasaModo !== 'ninguna') {
      const equivBs = req.monto * req.tasaBcv;
      const rateLabel = req.tasaModo === 'mayor_valor' ? 'Ref. Mayor Tasa' : 'Tasa BCV';
      doc.text(`${rateLabel}: ${req.tasaBcv.toFixed(2)} Bs./$`, boxMontoX + 27.5, currentY + 13.0, { align: 'center' });
      doc.text(`Equiv: ${formatMontoPdf(equivBs, 'VES')}`, boxMontoX + 27.5, currentY + 16.0, { align: 'center' });
    } else if (req.metodoPagoSugerido) {
      doc.text(`Vía: ${req.metodoPagoSugerido}`, boxMontoX + 27.5, currentY + 14.8, { align: 'center' });
    }

    currentY += conceptHeight + 3.0;
    doc.setFontSize(6.7);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('LA CANTIDAD DE:', marginX + 5, currentY);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(doc.splitTextToSize(numeroALetrasPdf(req.monto, req.moneda), contentWidth - 38).slice(0, 1), marginX + 32, currentY);

    if (req.metodoPagoSugerido || req.bancoDestino || req.referenciaPago) {
      currentY += 3.8;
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
      currentY += 2.6;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.9);
      const notaLines = doc.splitTextToSize(notaTexto, contentWidth - 11.5).slice(0, 4);
      const reqNotaBoxH = Math.max(10.5, 5.8 + notaLines.length * 2.8);
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.35);
      doc.roundedRect(marginX + 3, currentY, contentWidth - 6, reqNotaBoxH, 1.2, 1.2, 'FD');

      doc.setFillColor(15, 23, 42);
      doc.rect(marginX + 3, currentY, 1.6, reqNotaBoxH, 'F');

      doc.setFontSize(6.1);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text('NOTA / CONSTANCIA DE CÁLCULO:', marginX + 6.5, currentY + 3.3);

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(5.9);
      doc.setTextColor(30, 41, 59);
      doc.text(notaLines, marginX + 6.5, currentY + 6.4);
    }

    // Pie formal: Firma Emisor | Recuadro Sello Oficial | Firma Autorizada / Cliente
    const bottomAreaTop = startY + voucherHeight - 22.5;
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
