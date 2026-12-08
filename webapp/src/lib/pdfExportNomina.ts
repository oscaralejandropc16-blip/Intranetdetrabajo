import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { type ReciboNomina, isPagoEspecialRecibo, getReciboPeriodoTexto } from '../types/nomina';
import { getCorporateLogoBase64 } from './pdfCorporateHeader';

function formatMonto(monto?: number, moneda: string = 'USD'): string {
  if (monto === undefined || monto === null) return '—';
  const formatted = monto.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return moneda === 'USD' ? `$ ${formatted}` : `Bs. ${formatted}`;
}

export async function generarReciboNominaBlob(recibo: ReciboNomina): Promise<{ blob: Blob; fileName: string }> {
  const doc = new jsPDF({ format: 'letter', unit: 'mm', compress: true });
  const pageWidth = doc.internal.pageSize.getWidth(); // 215.9 mm
  const marginX = 14;
  const contentWidth = pageWidth - (marginX * 2);
  const logoBase64 = await getCorporateLogoBase64('empresa');

  // Función para dibujar un talón individual en blanco y negro nítido (Original o Copia)
  const drawVoucher = (startY: number, isCopy: boolean) => {
    let currentY = startY;

    // 1. Encabezado con Logo sobre placa oscura 1:1 (nítido en impresión B/N) y Membrete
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
      : 'RECIBO DE PAGO';

    // Número de Recibo y Tipo de Talón en esquina derecha
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(esEspecial ? 7.6 : 8.5);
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

    // Etiqueta distintiva en B/N: ORIGINAL o COPIA
    doc.setFillColor(isCopy ? 242 : 255, isCopy ? 242 : 255, isCopy ? 242 : 255);
    doc.setDrawColor(isCopy ? 110 : 20, isCopy ? 110 : 20, isCopy ? 110 : 20);
    doc.setLineWidth(isCopy ? 0.3 : 0.4);
    doc.roundedRect(pageWidth - marginX - 33, currentY + 9.6, 33, 5.1, 0.9, 0.9, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(isCopy ? 60 : 17, isCopy ? 60 : 17, isCopy ? 60 : 17);
    doc.text(isCopy ? '[ COPIA ARCHIVO ]' : '[ ORIGINAL EMPLEADO ]', pageWidth - marginX - 16.5, currentY + 13.1, { align: 'center' });

    // Línea separadora negra sólida
    currentY += 16;
    doc.setDrawColor(40, 40, 40);
    doc.setLineWidth(0.45);
    doc.line(marginX, currentY, pageWidth - marginX, currentY);

    // 2. Ficha de Datos del Trabajador (con ajuste automático de texto para evitar desbordes)
    currentY += 2;
    const infoBoxH = 17;
    doc.setFillColor(250, 250, 250);
    doc.setDrawColor(175, 175, 175);
    doc.setLineWidth(0.35);
    doc.roundedRect(marginX, currentY, contentWidth, infoBoxH, 1.2, 1.2, 'FD');

    const c1X = marginX + 2.5;
    const c2X = marginX + 61;
    const c3X = marginX + 125;
    const c1End = c2X - 2;
    const c2End = c3X - 2;
    const c3End = marginX + contentWidth - 2.5;

    doc.setFontSize(6.6);
    // Fila 1
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(75, 75, 75);
    doc.text('Trabajador:', c1X, currentY + 4);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(17, 17, 17);
    const trabLines = doc.splitTextToSize(recibo.empleadoNombre, Math.max(25, c1End - (c1X + 16))).slice(0, 2);
    doc.text(trabLines, c1X + 16, currentY + 4, { lineHeightFactor: 1.1 });

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(75, 75, 75);
    doc.text('Cédula:', c2X, currentY + 4);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(17, 17, 17);
    doc.text(recibo.cedula || '—', c2X + 11, currentY + 4);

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

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(75, 75, 75);
    const esMensualCompleto = recibo.modalidadLiquidacion === 'mensual_completo';
    doc.text(
      esEspecial ? 'Naturaleza:' : (esMensualCompleto ? 'Liquidación:' : 'Días Quincena:'),
      c3X,
      row2Y
    );
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(17, 17, 17);
    const natVal = esEspecial
      ? 'Pago Especial (No deducible)'
      : esMensualCompleto
        ? 'Mes Completo (El Último)'
        : `${recibo.diasLaborados} lab. + ${recibo.diasDescanso} desc.`;
    const natX = c3X + (esEspecial ? 16 : esMensualCompleto ? 16.5 : 20);
    const natLines = doc.splitTextToSize(natVal, Math.max(24, c3End - natX)).slice(0, 2);
    doc.text(natLines, natX, row2Y, { lineHeightFactor: 1.1 });

    // 3. Tabla de Conceptos en Blanco y Negro
    currentY += infoBoxH + 2;
    const conceptosValidos = (recibo.conceptos || []).filter(c =>
      (c.devengado !== undefined && c.devengado > 0) ||
      (c.deduccion !== undefined && c.deduccion > 0)
    );
    const conceptosParaTabla = conceptosValidos.length > 0
      ? conceptosValidos
      : (recibo.conceptos && recibo.conceptos.length > 0 ? [recibo.conceptos[0]] : []);

    const esMonedaBs = esEspecial && recibo.monedaPrincipal === 'VES' && recibo.netoPagarVes > 0;
    const tableData = conceptosParaTabla.map((c, idx) => [
      idx === 0 && recibo.observaciones && esEspecial
        ? `${c.concepto} — ${recibo.observaciones}`
        : c.concepto,
      c.dht || '—',
      c.devengado !== undefined && c.devengado > 0
        ? (esMonedaBs && idx === 0 && conceptosParaTabla.length === 1
          ? formatMonto(recibo.netoPagarVes, 'VES')
          : formatMonto(c.devengado, 'USD'))
        : '',
      c.deduccion !== undefined && c.deduccion > 0 ? formatMonto(c.deduccion, 'USD') : ''
    ]);

    autoTable(doc, {
      startY: currentY,
      margin: { left: marginX, right: marginX },
      head: [['CONCEPTO', 'D/H/T', 'DEVENGADO', 'DEDUCCIÓN']],
      body: tableData,
      theme: 'grid',
      styles: {
        font: 'helvetica',
        fontSize: 7,
        cellPadding: 1.6,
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

    // 4. Fila de Totales en Blanco y Negro
    const totalsY = finalY + 1.5;
    doc.setFillColor(242, 242, 242);
    doc.rect(marginX, totalsY, contentWidth, 6.5, 'F');
    doc.setDrawColor(150, 150, 150);
    doc.setLineWidth(0.3);
    doc.rect(marginX, totalsY, contentWidth, 6.5, 'D');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(17, 17, 17);
    doc.text('TOTALES:', marginX + (contentWidth * 0.50) - 4, totalsY + 4.3, { align: 'right' });
    doc.text(
      esMonedaBs ? formatMonto(recibo.netoPagarVes, 'VES') : formatMonto(recibo.totalDevengado, 'USD'),
      marginX + (contentWidth * 0.83) - 2,
      totalsY + 4.3,
      { align: 'right' }
    );
    doc.text(
      recibo.totalDeducciones > 0 ? formatMonto(recibo.totalDeducciones, 'USD') : '—',
      pageWidth - marginX - 2,
      totalsY + 4.3,
      { align: 'right' }
    );

    // Cuadro de Neto a Pagar Destacado y Caja de Firma (Blanco y Negro de Alto Contraste)
    const netY = totalsY + 8;
    const boxHeight = 14;
    const leftWidth = contentWidth * 0.46; // 46%
    const rightStartX = marginX + (contentWidth * 0.49); // gap de 3% (5.6mm)
    const rightWidth = contentWidth * 0.51; // 51%

    // 5. Pie de Talón (Izquierda): Caja de Firma y Huella
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(150, 150, 150);
    doc.setLineWidth(0.35);
    doc.roundedRect(marginX, netY, leftWidth, boxHeight, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(30, 30, 30);
    doc.text('Firma y Huella del Trabajador', marginX + 3, netY + 4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(75, 75, 75);
    const ciText = `C.I. ${recibo.cedula}${recibo.codTrabajador ? `  •  Cod: ${recibo.codTrabajador}` : ''}`;
    doc.text(ciText, marginX + 3, netY + 7.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(17, 17, 17);
    doc.text(`PAGADO • ${recibo.fechaPago || new Date().toLocaleDateString('es-VE')}`, marginX + 3, netY + 11.5);

    // 6. Pie de Talón (Derecha): Cuadro de Neto a Pagar en Blanco y Negro (borde negro nítido)
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(17, 17, 17);
    doc.setLineWidth(0.6);
    doc.roundedRect(rightStartX, netY, rightWidth, boxHeight, 1.2, 1.2, 'FD');

    // Acento izquierdo negro sólido
    doc.setFillColor(17, 17, 17);
    doc.rect(rightStartX, netY, 1.8, boxHeight, 'F');

    // Lado izquierdo del cuadro
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(17, 17, 17);
    doc.text('NETO A PAGAR:', rightStartX + 4.5, netY + 5.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(70, 70, 70);
    const tasaTxt = recibo.tasaCambio ? `Tasa BCV: ${recibo.tasaCambio.toFixed(2)} Bs./$` : 'Tasa Oficial BCV';
    doc.text(tasaTxt, rightStartX + 4.5, netY + 10.8);

    // Lado derecho del cuadro (Montos en negro puro)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(11);
    doc.setTextColor(0, 0, 0);
    doc.text(formatMonto(recibo.netoPagarVes, 'VES'), pageWidth - marginX - 3.5, netY + 5.6, { align: 'right' });

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.5);
    doc.setTextColor(55, 55, 55);
    const refTxt = `Ref. ${formatMonto(recibo.netoPagarUsd, 'USD')}${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''}`;
    doc.text(refTxt, pageWidth - marginX - 3.5, netY + 10.7, { align: 'right' });
  };

  // Dibujar Talón 1: ORIGINAL (Arriba)
  drawVoucher(10, false);

  // Línea divisoria de corte en el centro
  const cutY = 138;
  doc.setDrawColor(120, 120, 120);
  doc.setLineDashPattern([2, 2], 0);
  doc.line(marginX, cutY, pageWidth - marginX, cutY);
  doc.setLineDashPattern([], 0); // Reset dash

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(110, 110, 110);
  doc.text('------------------------------------------------ - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - -  LÍNEA DE CORTE OFICIAL  - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - - ------------------------------------------------', pageWidth / 2, cutY - 1, { align: 'center' });

  // Dibujar Talón 2: COPIA (Abajo)
  drawVoucher(144, true);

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
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}
