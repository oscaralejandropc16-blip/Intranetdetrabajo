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
  const doc = new jsPDF({ format: 'letter', unit: 'mm', compress: true });
  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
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

  const drawVoucher = (startY: number, isCopy: boolean) => {
    const voucherHeight = 124;

    // Borde exterior tipo talonario bancario/legal
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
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
      rightBadge: isCopy ? '[ COPIA CLIENTE ]' : '[ ORIGINAL ESCRITORIO ]',
      accentRgb: [15, 23, 42],
    });

    // Sección: Datos del Cliente y Expediente (fondo blanco con borde limpio para impresión B/N)
    currentY += 3;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX + 3, currentY, contentWidth - 6, 16, 1.5, 1.5, 'FD');

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('HEMOS RECIBIDO DE:', marginX + 5, currentY + 4.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.setFontSize(8.2);
    doc.text(recibo.clienteNombre.toUpperCase(), marginX + 38, currentY + 4.5);

    doc.setFontSize(7.5);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('C.I. / R.I.F.:', marginX + 120, currentY + 4.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(recibo.clienteCedula, marginX + 140, currentY + 4.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(30, 41, 59);
    doc.text('TIPO DE INGRESO:', marginX + 5, currentY + 9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(recibo.tipoRecibo.toUpperCase(), marginX + 38, currentY + 9.5);

    doc.setTextColor(30, 41, 59);
    doc.text('EXPEDIENTE / CASO:', marginX + 120, currentY + 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text((recibo.expedienteRelacionado || 'Asesoría General').slice(0, 26), marginX + 152, currentY + 9.5);

    if (recibo.clienteTelefono || recibo.clienteEmail) {
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(51, 65, 85);
      doc.text('CONTACTO:', marginX + 5, currentY + 14);
      doc.setFont('helvetica', 'normal');
      doc.setTextColor(71, 85, 105);
      const contactoTxt = [recibo.clienteTelefono, recibo.clienteEmail].filter(Boolean).join(' • ');
      doc.text(contactoTxt, marginX + 38, currentY + 14);
    }

    // Sección: Cuadro de Monto y Concepto Detallado
    currentY += 18.5;
    const conceptHeight = notaTexto ? 17.5 : 22;
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(148, 163, 184);
    doc.setLineWidth(0.25);
    doc.roundedRect(marginX + 3, currentY, contentWidth - 65, conceptHeight, 1.5, 1.5, 'FD');

    doc.setFontSize(6.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(51, 65, 85);
    doc.text('POR CONCEPTO DE:', marginX + 5, currentY + 4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    const splitConcepto = doc.splitTextToSize(recibo.concepto, contentWidth - 75).slice(0, 3);
    doc.text(splitConcepto, marginX + 5, currentY + 8.2);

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
    doc.text(formatMontoPdf(recibo.monto, recibo.moneda), boxMontoX + 27.5, currentY + 10.5, { align: 'center' });

    doc.setFontSize(6.2);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(30, 41, 59);
    if (recibo.ajusteCambiario?.activo) {
      doc.text(
        recibo.moneda === 'VES'
          ? `Valor Real: $ ${recibo.ajusteCambiario.montoRealUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`
          : `Pagado Bs. ${formatMontoPdf(recibo.ajusteCambiario.montoBolivaresPagado, 'VES').replace('Bs. ', '')}`,
        boxMontoX + 27.5,
        currentY + 14.3,
        { align: 'center' }
      );
      if (recibo.ajusteCambiario.diferenciaPendienteUsd > 0) {
        doc.setFont('helvetica', 'bold');
        doc.setTextColor(15, 23, 42);
        doc.text(
          `ADEUDA / SALDO: $ ${recibo.ajusteCambiario.diferenciaPendienteUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`,
          boxMontoX + 27.5,
          currentY + 17.6,
          { align: 'center' }
        );
      }
    } else if (recibo.tasaBcv && recibo.moneda === 'USD') {
      const equivBs = recibo.monto * recibo.tasaBcv;
      doc.text(`Tasa BCV: ${recibo.tasaBcv.toFixed(2)} Bs./$`, boxMontoX + 27.5, currentY + 14.3, { align: 'center' });
      doc.text(`Equiv: ${formatMontoPdf(equivBs, 'VES')}`, boxMontoX + 27.5, currentY + 17.4, { align: 'center' });
    } else {
      doc.text(`Método: ${recibo.metodoPago}`, boxMontoX + 27.5, currentY + 16.5, { align: 'center' });
    }

    // Monto en letras y Método de pago
    currentY += conceptHeight + 3.5;
    doc.setFontSize(6.8);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('LA CANTIDAD DE:', marginX + 5, currentY);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const montoLetras = numeroALetrasPdf(recibo.monto, recibo.moneda);
    doc.text(doc.splitTextToSize(montoLetras, contentWidth - 38).slice(0, 1), marginX + 32, currentY);

    currentY += 4.2;
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(71, 85, 105);
    doc.text('MODALIDAD DE PAGO:', marginX + 5, currentY);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    let detallePago = recibo.metodoPago;
    if (recibo.bancoDestino) detallePago += ` (${recibo.bancoDestino})`;
    if (recibo.referenciaPago) detallePago += ` • Ref: ${recibo.referenciaPago}`;
    doc.text(detallePago.slice(0, 95), marginX + 37, currentY);

    // Nota de diferencial cambiario / constancia de saldo pendiente (nítida en B/N)
    if (notaTexto) {
      currentY += 3;
      const tieneSaldoPendiente = Boolean(
        recibo.ajusteCambiario?.activo && recibo.ajusteCambiario.diferenciaPendienteUsd > 0
      );
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.1);
      const notaLines = doc.splitTextToSize(notaTexto, contentWidth - 11.5).slice(0, 3);
      const notaBoxH = notaLines.length >= 3 ? 14 : 11.5;
      doc.setFillColor(255, 255, 255);
      doc.setDrawColor(15, 23, 42);
      doc.setLineWidth(0.35);
      doc.roundedRect(marginX + 3, currentY, contentWidth - 6, notaBoxH, 1.2, 1.2, 'FD');

      // Barra lateral oscura para resaltar la constancia sin fondos amarillos/naranjas
      doc.setFillColor(15, 23, 42);
      doc.rect(marginX + 3, currentY, 1.6, notaBoxH, 'F');

      doc.setFontSize(6.2);
      doc.setFont('helvetica', 'bold');
      doc.setTextColor(15, 23, 42);
      doc.text(
        tieneSaldoPendiente
          ? 'CONSTANCIA DE PAGO PARCIAL Y SALDO PENDIENTE:'
          : 'NOTA / REFERENCIA DE PAGO:',
        marginX + 6.5,
        currentY + 3.6
      );

      if (tieneSaldoPendiente && recibo.ajusteCambiario) {
        doc.setTextColor(15, 23, 42);
        doc.text(
          `QUEDA DEBIENDO: $ ${recibo.ajusteCambiario.diferenciaPendienteUsd.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} USD`,
          pageWidth - marginX - 5,
          currentY + 3.6,
          { align: 'right' }
        );
      }

      doc.setFont('helvetica', 'normal');
      doc.setFontSize(6.1);
      doc.setTextColor(30, 41, 59);
      doc.text(notaLines, marginX + 6.5, currentY + 7.2);
      // +3.8mm porque en jsPDF text() usa la línea base del texto
      currentY += notaBoxH + 3.8;
    } else {
      currentY += 4.5;
    }

    doc.setFontSize(6);
    doc.setTextColor(71, 85, 105);
    doc.text(
      'Constancia oficial de recepción económica sujeta a la Ley de Abogados y normas de ética profesional.',
      marginX + 5,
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
      } catch {}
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
    doc.text(recibo.clienteNombre, sign2X + signColWidth / 2, signY + 7.0, { align: 'center' });
    doc.text(`C.I. ${recibo.clienteCedula}`, sign2X + signColWidth / 2, signY + 10.0, { align: 'center' });
  };

  drawVoucher(8, false);

  const midY = 138;
  doc.setDrawColor(203, 213, 225);
  doc.setLineDashPattern([2, 2], 0);
  doc.line(marginX, midY, pageWidth - marginX, midY);
  doc.setFontSize(6);
  doc.setTextColor(148, 163, 184);
  doc.text('- - - - - - - - - - - - - - - - - - - - - -  CORTE POR AQUÍ  - - - - - - - - - - - - - - - - - - - - - -', pageWidth / 2, midY + 1.5, { align: 'center' });
  doc.setLineDashPattern([], 0);

  drawVoucher(144, true);

  const cleanClient = recibo.clienteNombre.replace(/[^a-zA-Z0-9]/g, '_');
  const fileName = `Recibo_${recibo.numeroRecibo}_${cleanClient}.pdf`;
  const blob = doc.output('blob');

  return { blob, fileName };
}

export async function exportarReciboClientePDF(recibo: ReciboCliente): Promise<void> {
  const { blob, fileName } = await generarReciboClienteBlob(recibo);
  triggerPdfDownload(blob, fileName);
}
