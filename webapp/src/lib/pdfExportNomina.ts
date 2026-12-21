import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import {
  type ReciboNomina,
  isPagoEspecialRecibo,
  getReciboPeriodoTexto,
  getResumenDiasNomina,
  NOTA_COMPLETA_NOMINA
} from '../types/nomina';
import {
  getCorporateLogoBase64,
  getSocioFirmanteAssets,
  triggerPdfDownload
} from './pdfCorporateHeader';
import { formatCedulaRifStandard } from './cedulaRif';

function formatMonto(monto?: number, moneda: string = 'USD'): string {
  if (monto === undefined || monto === null) return '—';
  const formatted = monto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return moneda === 'USD' ? `$ ${formatted}` : `Bs. ${formatted}`;
}

export async function generarReciboNominaBlob(recibo: ReciboNomina): Promise<{ blob: Blob; fileName: string }> {
  // Un solo recibo limpio por archivo en formato Media Carta (215.9 x 142 mm), ideal para WhatsApp, correo e impresión B/N
  const doc = new jsPDF({
    orientation: 'landscape',
    format: [142, 215.9],
    unit: 'mm',
    compress: true
  });
  const pageWidth = doc.internal.pageSize.getWidth(); // 215.9 mm
  const pageHeight = doc.internal.pageSize.getHeight(); // 142 mm
  const marginX = 13;
  const contentWidth = pageWidth - (marginX * 2);

  const [logoBase64, firmante] = await Promise.all([
    getCorporateLogoBase64('empresa'),
    getSocioFirmanteAssets(recibo.emitidoPor, { fallbackSocio: 'victor' })
  ]);

  const startY = 8;
  let currentY = startY;

  // 1. Encabezado con Logo sobre placa oscura 1:1 y Membrete
  if (logoBase64) {
    doc.setFillColor(17, 17, 17);
    doc.roundedRect(marginX, currentY, 14.5, 14.5, 1.5, 1.5, 'F');
    doc.addImage(logoBase64, 'PNG', marginX + 0.6, currentY + 0.6, 13.3, 13.3, undefined, 'FAST');
  }

  const headerTextX = logoBase64 ? marginX + 18 : marginX;
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(17, 17, 17);
  doc.text('ROMÁN & DELGADO, C.A', headerTextX, currentY + 4.4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.8);
  doc.setTextColor(65, 65, 65);
  doc.text('RIF: J-50808205-2  •  Contribuyente Ordinario del IVA', headerTextX, currentY + 8.3);
  doc.text('CC Multicentro Paseo El Parral, Nivel 8, Of. 8-6-D, Urb. El Parral, Valencia', headerTextX, currentY + 11.9);

  const esEspecial = isPagoEspecialRecibo(recibo);
  const tituloPdfEspecial = esEspecial
    ? `RECIBO: ${(recibo.categoriaEspecial || 'PAGO ESPECIAL / BONIFICACIÓN').toUpperCase()}`
    : 'RECIBO DE PAGO DE NÓMINA';

  // Número de Recibo y Período en esquina derecha
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(esEspecial ? 7.6 : 8.4);
  doc.setTextColor(17, 17, 17);
  doc.text(`${tituloPdfEspecial} Nº ${recibo.numeroRecibo}`, pageWidth - marginX, currentY + 4.2, {
    align: 'right',
    maxWidth: 96
  });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.2);
  doc.setTextColor(70, 70, 70);
  doc.text(
    esEspecial
      ? `Período / Ref.: ${getReciboPeriodoTexto(recibo)}`
      : `Período: ${recibo.periodoInicio} al ${recibo.periodoFin}`,
    pageWidth - marginX,
    currentY + 8.1,
    { align: 'right' }
  );

  // Sello distintivo único en B/N
  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(20, 20, 20);
  doc.setLineWidth(0.35);
  doc.roundedRect(pageWidth - marginX - 36, currentY + 9.6, 36, 5.1, 0.9, 0.9, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(17, 17, 17);
  doc.text('[ COMPROBANTE OFICIAL ]', pageWidth - marginX - 18, currentY + 13.1, { align: 'center' });

  // Línea separadora negra sólida
  currentY += 16;
  doc.setDrawColor(40, 40, 40);
  doc.setLineWidth(0.45);
  doc.line(marginX, currentY, pageWidth - marginX, currentY);

  // 2. Ficha de Datos del Trabajador (con ajuste automático de texto)
  currentY += 2.2;
  const infoBoxH = 17;
  doc.setFillColor(250, 250, 250);
  doc.setDrawColor(175, 175, 175);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, currentY, contentWidth, infoBoxH, 1.2, 1.2, 'FD');

  const c1X = marginX + 2.5;
  const c2X = marginX + 62;
  const c3X = marginX + 127;
  const c1End = c2X - 2;
  const c2End = c3X - 2;
  const c3End = marginX + contentWidth - 2.5;

  doc.setFontSize(6.6);
  // Fila 1
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(75, 75, 75);
  doc.text('Beneficiario:', c1X, currentY + 4);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(17, 17, 17);
  const trabLines = doc.splitTextToSize(recibo.empleadoNombre, Math.max(25, c1End - (c1X + 17))).slice(0, 2);
  doc.text(trabLines, c1X + 17, currentY + 4, { lineHeightFactor: 1.1 });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(75, 75, 75);
  doc.text('C.I. / RIF:', c2X, currentY + 4);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(17, 17, 17);
  doc.text(formatCedulaRifStandard(recibo.cedula) || recibo.cedula || '—', c2X + 13.5, currentY + 4);

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(75, 75, 75);
  doc.text('Cargo:', c3X, currentY + 4);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(17, 17, 17);
  const cargoLines = doc.splitTextToSize(recibo.cargo || '—', Math.max(28, c3End - (c3X + 10.5))).slice(0, 2);
  doc.text(cargoLines, c3X + 10.5, currentY + 4, { lineHeightFactor: 1.1 });

  // Fila 2
  const row2Y = currentY + 10.8;
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(75, 75, 75);
  doc.text(esEspecial ? 'Concepto:' : 'Sueldo Base:', c1X, row2Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(17, 17, 17);
  const c1ValX = c1X + (esEspecial ? 14 : 17.5);
  const conceptVal = esEspecial
    ? (recibo.categoriaEspecial || 'Bonificación / Pago Especial')
    : `${formatMonto(recibo.sueldoBaseMensual, 'USD')} / mes`;
  const conceptLines = doc.splitTextToSize(conceptVal, Math.max(24, c1End - c1ValX)).slice(0, 2);
  doc.text(conceptLines, c1ValX, row2Y, { lineHeightFactor: 1.1 });

  doc.setFont('helvetica', 'bold');
  doc.setTextColor(75, 75, 75);
  doc.text('Pago:', c2X, row2Y);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(17, 17, 17);
  const cleanDigits = (recibo.numeroCuenta || '').replace(/\D/g, '');
  const ctaMask = cleanDigits.length >= 4 ? ` • Cta: ••${cleanDigits.slice(-4)}` : (recibo.numeroCuenta ? ` • Cta: ${recibo.numeroCuenta}` : '');
  const bancoConCta = recibo.banco ? `${recibo.banco}${ctaMask}` : (ctaMask ? ctaMask.replace(' • ', '') : '');
  const pagoDetalle = recibo.referenciaPago
    ? `${recibo.tipoPago}${bancoConCta ? ` (${bancoConCta})` : ''} • Ref: ${recibo.referenciaPago}`
    : `${recibo.tipoPago}${bancoConCta ? ` (${bancoConCta})` : ''}`;
  const pagoLines = doc.splitTextToSize(pagoDetalle, Math.max(28, c2End - (c2X + 9.5))).slice(0, 2);
  doc.text(pagoLines, c2X + 9.5, row2Y, { lineHeightFactor: 1.1 });

  const resumenDias = getResumenDiasNomina(recibo);
  const natLabel = esEspecial ? 'Naturaleza:' : resumenDias.etiquetaPdf;
  const natVal = esEspecial ? 'Pago Especial (No deducible)' : resumenDias.textoPdf;

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.6);
  doc.setTextColor(75, 75, 75);
  doc.text(natLabel, c3X, row2Y);
  const natX = c3X + doc.getTextWidth(natLabel) + 1.5;
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(17, 17, 17);
  const natLines = doc.splitTextToSize(natVal, Math.max(22, c3End - natX)).slice(0, 2);
  doc.text(natLines, natX, row2Y, { lineHeightFactor: 1.1 });

  // 3. Tabla de Conceptos en Blanco y Negro
  currentY += infoBoxH + 2.5;
  const conceptosValidos = (recibo.conceptos || []).filter(c =>
    (c.devengado !== undefined && c.devengado > 0) ||
    (c.deduccion !== undefined && c.deduccion > 0)
  );
  const conceptosParaTabla = conceptosValidos.length > 0
    ? conceptosValidos
    : (recibo.conceptos && recibo.conceptos.length > 0 ? [recibo.conceptos[0]] : []);

  const esMonedaBs = esEspecial && recibo.monedaPrincipal === 'VES' && recibo.netoPagarVes > 0;
  const tableData = conceptosParaTabla.map((c, idx) => {
    const conceptoLabel =
      idx === 0 && recibo.observaciones && esEspecial
        ? `${c.concepto} — ${recibo.observaciones}`
        : idx === 0 && !esEspecial && (resumenDias.diasFalta > 0 || resumenDias.diasExtra > 0) && /^sueldo\s+(quincenal|mensual|base)\s*$/i.test((c.concepto || '').trim())
          ? `${c.concepto.trim()} (Base ${resumenDias.baseDias} días)`
          : c.concepto;

    const dhtDisplay =
      idx === 0 &&
      !esEspecial &&
      (resumenDias.diasFalta > 0 || resumenDias.diasExtra > 0) &&
      (c.devengado || 0) > 0 &&
      /^\d+\s*DIAS?$/i.test((c.dht || '').trim())
        ? `${resumenDias.baseDias} DIAS`
        : (c.dht || '—');

    return [
      conceptoLabel,
      dhtDisplay,
      c.devengado !== undefined && c.devengado > 0
        ? (esMonedaBs && idx === 0 && conceptosParaTabla.length === 1
          ? formatMonto(recibo.netoPagarVes, 'VES')
          : formatMonto(c.devengado, 'USD'))
        : '',
      c.deduccion !== undefined && c.deduccion > 0 ? formatMonto(c.deduccion, 'USD') : ''
    ];
  });

  autoTable(doc, {
    startY: currentY,
    margin: { left: marginX, right: marginX },
    head: [['CONCEPTO', 'DÍAS / REF.', 'DEVENGADO', 'DEDUCCIÓN']],
    body: tableData,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: 1.8,
      textColor: [17, 17, 17],
      lineColor: [175, 175, 175],
      lineWidth: 0.3
    },
    headStyles: {
      fillColor: [24, 24, 24],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.2,
      halign: 'left'
    },
    columnStyles: {
      0: { cellWidth: contentWidth * 0.50 },
      1: { cellWidth: contentWidth * 0.16, halign: 'center' },
      2: { cellWidth: contentWidth * 0.17, halign: 'right', fontStyle: 'bold', textColor: [17, 17, 17] },
      3: { cellWidth: contentWidth * 0.17, halign: 'right', fontStyle: 'bold', textColor: [17, 17, 17] }
    }
  });

  const finalY = (doc as any).lastAutoTable.finalY || currentY + 25;

  // 4. Fila de Subtotales y Total Neto en Divisas (Blanco y Negro)
  const subY = finalY + 1.5;
  const subH = 6.0;
  doc.setFillColor(246, 246, 246);
  doc.rect(marginX, subY, contentWidth, subH, 'F');
  doc.setDrawColor(165, 165, 165);
  doc.setLineWidth(0.3);
  doc.rect(marginX, subY, contentWidth, subH, 'D');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.1);
  doc.setTextColor(55, 55, 55);
  doc.text('SUBTOTALES:', marginX + (contentWidth * 0.50) - 4, subY + 4.1, { align: 'right' });
  doc.text(
    esMonedaBs ? formatMonto(recibo.netoPagarVes, 'VES') : formatMonto(recibo.totalDevengado, 'USD'),
    marginX + (contentWidth * 0.83) - 2,
    subY + 4.1,
    { align: 'right' }
  );
  doc.text(
    recibo.totalDeducciones > 0 ? `-${formatMonto(recibo.totalDeducciones, 'USD')}` : '—',
    pageWidth - marginX - 2,
    subY + 4.1,
    { align: 'right' }
  );

  // Fila destacada de Total Divisas (Neto tras restar deducciones)
  const netRowY = subY + subH;
  const netRowH = 6.4;
  doc.setFillColor(235, 235, 235);
  doc.rect(marginX, netRowY, contentWidth, netRowH, 'F');
  doc.setDrawColor(120, 120, 120);
  doc.setLineWidth(0.35);
  doc.rect(marginX, netRowY, contentWidth, netRowH, 'D');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.3);
  doc.setTextColor(17, 17, 17);
  const diasNetosLabel =
    !esEspecial && (resumenDias.diasFalta > 0 || resumenDias.diasExtra > 0)
      ? ` ${resumenDias.diasEfectivos} DÍAS`
      : '';
  const netFormulaNote =
    !esMonedaBs && recibo.totalDeducciones > 0
      ? `  (${formatMonto(recibo.totalDevengado, 'USD')} - ${formatMonto(recibo.totalDeducciones, 'USD')})`
      : '';
  doc.text(
    `${esMonedaBs ? 'TOTAL DIVISAS (REF. USD)' : `TOTAL DIVISAS (NETO${diasNetosLabel} USD)`}${netFormulaNote}:`,
    marginX + (contentWidth * 0.83) - 2,
    netRowY + 4.4,
    { align: 'right' }
  );
  doc.setFontSize(8.2);
  doc.text(
    formatMonto(recibo.netoPagarUsd, 'USD'),
    pageWidth - marginX - 2,
    netRowY + 4.5,
    { align: 'right' }
  );

  // 5. Constancia de Pago (Izquierda) y Neto a Pagar (Derecha)
  const netY = netRowY + netRowH + 2.2;
  const boxHeight = 14.5;
  const leftWidth = contentWidth * 0.46;
  const rightStartX = marginX + (contentWidth * 0.49);
  const rightWidth = contentWidth * 0.51;

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(150, 150, 150);
  doc.setLineWidth(0.35);
  doc.roundedRect(marginX, netY, leftWidth, boxHeight, 1.2, 1.2, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.9);
  doc.setTextColor(30, 30, 30);
  doc.text('Constancia de Pago Digital', marginX + 3, netY + 4.2);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(75, 75, 75);
  const cedulaFmtHeader = formatCedulaRifStandard(recibo.cedula) || recibo.cedula;
  const ciText = `C.I. / RIF: ${cedulaFmtHeader}${recibo.codTrabajador ? `  •  Cod: ${recibo.codTrabajador}` : ''}`;
  doc.text(ciText, marginX + 3, netY + 8.1);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.4);
  doc.setTextColor(17, 17, 17);
  doc.text(`PAGADO • ${recibo.fechaPago || new Date().toLocaleDateString('es-VE')}`, marginX + 3, netY + 12);

  doc.setFillColor(255, 255, 255);
  doc.setDrawColor(17, 17, 17);
  doc.setLineWidth(0.6);
  doc.roundedRect(rightStartX, netY, rightWidth, boxHeight, 1.2, 1.2, 'FD');

  doc.setFillColor(17, 17, 17);
  doc.rect(rightStartX, netY, 1.8, boxHeight, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.6);
  doc.setTextColor(17, 17, 17);
  doc.text('NETO A PAGAR:', rightStartX + 4.5, netY + 5.4);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.2);
  doc.setTextColor(70, 70, 70);
  const tasaNum = Number(recibo.tasaCambio) || 0;
  const tasaStr = tasaNum > 0
    ? (Math.abs(tasaNum * 100 - Math.round(tasaNum * 100)) >= 1e-6 ? tasaNum.toFixed(4) : tasaNum.toFixed(2))
    : '';
  const tasaTxt = tasaStr ? `Tasa BCV: ${tasaStr} Bs./$` : 'Tasa Oficial BCV';
  doc.text(tasaTxt, rightStartX + 4.5, netY + 11);

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(11);
  doc.setTextColor(0, 0, 0);
  doc.text(formatMonto(recibo.netoPagarVes, 'VES'), pageWidth - marginX - 3.5, netY + 5.8, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(6.5);
  doc.setTextColor(55, 55, 55);
  const refTxt = `${esMonedaBs ? 'Ref. Divisas:' : 'Total Divisas:'} ${formatMonto(recibo.netoPagarUsd, 'USD')}${recibo.referenciaPago ? ` • Ref. Pago: ${recibo.referenciaPago}` : ''}`;
  doc.text(refTxt, pageWidth - marginX - 3.5, netY + 11, { align: 'right' });

  // 5.5 Aclaratoria de días adicionales (2da quincena) y canal oficial de consultas (Chat KANT)
  const noteY = netY + boxHeight + 1.8;
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(5.45);
  const noteLines = doc.splitTextToSize(NOTA_COMPLETA_NOMINA, contentWidth - 4.5).slice(0, 3);
  const noteH = noteLines.length * 2.4 + 2.2;
  doc.setFillColor(248, 248, 248);
  doc.setDrawColor(190, 190, 190);
  doc.setLineWidth(0.25);
  doc.roundedRect(marginX, noteY, contentWidth, noteH, 1, 1, 'FD');
  doc.setTextColor(45, 45, 45);
  doc.text(noteLines, marginX + 2.3, noteY + 2.9, { lineHeightFactor: 1.12 });

  // 6. Pie Ejecutivo Único: Firma Román & Delgado | Sello Oficial | Recibido / Trabajador
  let bottomAreaTop = Math.max(noteY + noteH + 2.2, pageHeight - 25.5);
  if (bottomAreaTop + 20.5 > pageHeight - 1.5) {
    doc.addPage();
    bottomAreaTop = 14;
  }
  const sigColW = 54;

  // Firma autorizada del despacho
  const f1X = marginX + 2;
  const f1CenterX = f1X + sigColW / 2;
  if (firmante?.firmaBase64) {
    try {
      const sigH = 12;
      const sigW = sigH * firmante.firmaRatio;
      doc.addImage(firmante.firmaBase64, 'PNG', f1CenterX - sigW / 2, bottomAreaTop + 13 - 11.2, sigW, sigH);
    } catch {}
  }
  doc.setDrawColor(120, 120, 120);
  doc.setLineWidth(0.35);
  doc.line(f1X, bottomAreaTop + 13, f1X + sigColW, bottomAreaTop + 13);
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(17, 17, 17);
  doc.text('POR ROMÁN & DELGADO C.A.', f1CenterX, bottomAreaTop + 16.5, { align: 'center' });
  doc.setFontSize(5.7);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(75, 75, 75);
  doc.text(
    firmante
      ? `${firmante.nombreCorto} • IPSA ${firmante.ipsa}`
      : `Emitido por: ${recibo.emitidoPor || 'Jefatura'}`,
    f1CenterX,
    bottomAreaTop + 19.8,
    { align: 'center' }
  );

  // Sello Oficial en el centro
  const sealW = 42;
  const sealX = marginX + contentWidth / 2 - sealW / 2;
  doc.setDrawColor(110, 110, 110);
  doc.setLineDashPattern([1.2, 1.2], 0);
  doc.roundedRect(sealX, bottomAreaTop + 1, sealW, 19, 1.5, 1.5);
  doc.setLineDashPattern([], 0);
  if (firmante?.selloBase64) {
    try {
      const stampH = 16;
      const stampW = stampH * firmante.selloRatio;
      doc.addImage(firmante.selloBase64, 'PNG', sealX + (sealW - stampW) / 2, bottomAreaTop + 2.5, stampW, stampH);
    } catch {}
  } else {
    doc.setFontSize(6.2);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(65, 65, 65);
    doc.text('SELLO OFICIAL', sealX + sealW / 2, bottomAreaTop + 10.5, { align: 'center' });
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(5.4);
    doc.text('ROMÁN & DELGADO C.A.', sealX + sealW / 2, bottomAreaTop + 13.8, { align: 'center' });
  }

  // Firma / Conformidad del beneficiario
  const f2X = pageWidth - marginX - sigColW - 2;
  doc.setDrawColor(120, 120, 120);
  doc.setLineWidth(0.35);
  doc.line(f2X, bottomAreaTop + 13, f2X + sigColW, bottomAreaTop + 13);
  doc.setFontSize(7);
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(17, 17, 17);
  doc.text('RECIBIDO CONFORME', f2X + sigColW / 2, bottomAreaTop + 16.5, { align: 'center' });
  doc.setFontSize(5.8);
  doc.setFont('helvetica', 'normal');
  doc.setTextColor(75, 75, 75);
  doc.text(`${recibo.empleadoNombre.slice(0, 28)} • C.I. ${formatCedulaRifStandard(recibo.cedula) || recibo.cedula}`, f2X + sigColW / 2, bottomAreaTop + 19.8, { align: 'center' });

  const sanitizeSlug = (val: string) =>
    val
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
  const cleanName = sanitizeSlug(recibo.empleadoNombre);
  const fileName = isPagoEspecialRecibo(recibo)
    ? `Recibo_${sanitizeSlug(recibo.categoriaEspecial || 'Pago_Especial')}_${cleanName}_${recibo.anio}.pdf`
    : `Recibo_Nomina_${cleanName}_Q${recibo.quincena}_${recibo.mes}_${recibo.anio}.pdf`;
  const blob = doc.output('blob');

  return { blob, fileName };
}

export async function exportarReciboNominaPDF(recibo: ReciboNomina): Promise<void> {
  const { blob, fileName } = await generarReciboNominaBlob(recibo);
  triggerPdfDownload(blob, fileName);
}
