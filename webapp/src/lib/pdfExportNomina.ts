import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { type ReciboNomina, isPagoEspecialRecibo, getReciboPeriodoTexto } from '../types/nomina';

// Función para precargar y comprimir logo
let cachedLogoBase64: string | null = null;
async function getLogoBase64(): Promise<string | null> {
  if (cachedLogoBase64) return cachedLogoBase64;
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'Anonymous';
    img.onload = () => {
      try {
        const canvas = document.createElement('canvas');
        canvas.width = 160;
        canvas.height = 110;
        const ctx = canvas.getContext('2d');
        if (ctx) {
          ctx.drawImage(img, 0, 0, 160, 110);
          cachedLogoBase64 = canvas.toDataURL('image/png', 0.85);
          resolve(cachedLogoBase64);
          return;
        }
      } catch (e) {
        console.warn('No se pudo redimensionar logo para recibo de nómina:', e);
      }
      resolve(null);
    };
    img.onerror = () => resolve(null);
    img.src = '/logo.png';
  });
}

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
  const logoBase64 = await getLogoBase64();

  // Función para dibujar un talón individual (Original o Copia)
  const drawVoucher = (startY: number, isCopy: boolean) => {
    let currentY = startY;

    // 1. Encabezado con Logo y Membrete
    if (logoBase64) {
      doc.addImage(logoBase64, 'PNG', marginX, currentY, 18, 12, undefined, 'FAST');
    }

    const headerTextX = logoBase64 ? marginX + 22 : marginX;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42); // slate-900
    doc.text('ROMÁN & DELGADO, C.A', headerTextX, currentY + 4.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139); // slate-500
    doc.text('RIF: J-50808205-2  •  Contribuyente Ordinario del IVA', headerTextX, currentY + 7.8);
    doc.text('CC Multicentro Paseo El Parral, Nivel 8, Of. 8-6-D, Urb. El Parral, Valencia', headerTextX, currentY + 11.4);

    const esEspecial = isPagoEspecialRecibo(recibo);
    const tituloPdfEspecial = esEspecial
      ? `RECIBO: ${(recibo.categoriaEspecial || 'PAGO ESPECIAL / BONIFICACIÓN').toUpperCase()}`
      : 'RECIBO DE PAGO';

    // Número de Recibo y Tipo de Talón en esquina derecha
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(esEspecial ? 7.8 : 8.5);
    doc.setTextColor(30, 41, 59);
    doc.text(`${tituloPdfEspecial} Nº ${recibo.numeroRecibo}`, pageWidth - marginX, currentY + 4.5, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.5);
    doc.setTextColor(71, 85, 105);
    doc.text(
      esEspecial
        ? `Período / Ref.: ${getReciboPeriodoTexto(recibo)}`
        : `Período: ${recibo.periodoInicio} al ${recibo.periodoFin}`,
      pageWidth - marginX,
      currentY + 8.5,
      { align: 'right' }
    );

    // Etiqueta distintiva: ORIGINAL o COPIA
    doc.setFillColor(isCopy ? 241 : 238, isCopy ? 245 : 242, isCopy ? 249 : 255);
    doc.setDrawColor(isCopy ? 148 : 59, isCopy ? 163 : 130, isCopy ? 184 : 246);
    doc.roundedRect(pageWidth - marginX - 32, currentY + 10.5, 32, 5.5, 1, 1, 'FD');
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7);
    doc.setTextColor(isCopy ? 71 : 29, isCopy ? 85 : 78, isCopy ? 105 : 216);
    doc.text(isCopy ? '[ COPIA ARCHIVO ]' : '[ ORIGINAL EMPLEADO ]', pageWidth - marginX - 16, currentY + 14.3, { align: 'center' });

    // Línea separadora
    currentY += 15.5;
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.4);
    doc.line(marginX, currentY, pageWidth - marginX, currentY);

    // 2. Ficha de Datos del Trabajador
    currentY += 2.5;
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(marginX, currentY, contentWidth, 14, 1.2, 1.2, 'FD');

    const c1X = marginX + 3;
    const c2X = marginX + (contentWidth / 3) + 2;
    const c3X = marginX + (contentWidth * 2 / 3) + 2;

    doc.setFontSize(7);
    // Fila 1
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text('Trabajador:', c1X, currentY + 4);
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(recibo.empleadoNombre, c1X + 17, currentY + 4);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text('Cédula:', c2X, currentY + 4);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(recibo.cedula, c2X + 12, currentY + 4);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text('Cargo:', c3X, currentY + 4);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(recibo.cargo, c3X + 11, currentY + 4);

    // Fila 2
    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text(esEspecial ? 'Concepto:' : 'Sueldo Base:', c1X, currentY + 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(
      esEspecial
        ? (recibo.categoriaEspecial || 'Bonificación / Pago Especial').slice(0, 30)
        : `${formatMonto(recibo.sueldoBaseMensual, 'USD')} / mes`,
      c1X + (esEspecial ? 15 : 17),
      currentY + 9.5
    );

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    doc.text('Pago:', c2X, currentY + 9.5);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    const cleanDigits = (recibo.numeroCuenta || '').replace(/\D/g, '');
    const ctaMask = cleanDigits.length >= 4 ? ` • Cta: ••${cleanDigits.slice(-4)}` : (recibo.numeroCuenta ? ` • Cta: ${recibo.numeroCuenta}` : '');
    const bancoConCta = recibo.banco ? `${recibo.banco}${ctaMask}` : (ctaMask ? ctaMask.replace(' • ', '') : '');
    const pagoDetalle = recibo.referenciaPago 
      ? `${recibo.tipoPago}${bancoConCta ? ` (${bancoConCta})` : ''} • Ref: ${recibo.referenciaPago}`
      : `${recibo.tipoPago}${bancoConCta ? ` (${bancoConCta})` : ''}`;
    doc.text(pagoDetalle.slice(0, 38), c2X + 10, currentY + 9.5);

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(100, 116, 139);
    const esMensualCompleto = recibo.modalidadLiquidacion === 'mensual_completo';
    doc.text(
      esEspecial ? 'Naturaleza:' : (esMensualCompleto ? 'Liquidación:' : 'Días Quincena:'),
      c3X,
      currentY + 9.5
    );
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(
      esEspecial
        ? 'Pago Especial (No deducible)'
        : esMensualCompleto
          ? 'Mes Completo (El Último)'
          : `${recibo.diasLaborados} laborados + ${recibo.diasDescanso} descanso`,
      c3X + (esEspecial ? 17 : esMensualCompleto ? 18 : 21),
      currentY + 9.5
    );

    // 3. Tabla de Conceptos (Solo mostrar conceptos que tengan montos reales devengados o deducidos)
    currentY += 16;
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
        cellPadding: 1.5,
        textColor: [30, 41, 59],
        lineColor: [226, 232, 240],
        lineWidth: 0.3
      },
      headStyles: {
        fillColor: [15, 23, 42],
        textColor: [255, 255, 255],
        fontStyle: 'bold',
        fontSize: 7.2,
        halign: 'left'
      },
      columnStyles: {
        0: { cellWidth: contentWidth * 0.50 },
        1: { cellWidth: contentWidth * 0.16, halign: 'center' },
        2: { cellWidth: contentWidth * 0.17, halign: 'right', fontStyle: 'bold', textColor: [16, 185, 129] },
        3: { cellWidth: contentWidth * 0.17, halign: 'right', fontStyle: 'bold', textColor: [225, 29, 72] }
      }
    });

    const finalY = (doc as any).lastAutoTable.finalY || currentY + 25;

    // 4. Fila de Totales y Neto a Pagar
    const totalsY = finalY + 1.5;
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, totalsY, contentWidth, 6.5, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.rect(marginX, totalsY, contentWidth, 6.5, 'D');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(30, 41, 59);
    doc.text('TOTALES:', marginX + (contentWidth * 0.50) - 4, totalsY + 4.3, { align: 'right' });
    doc.setTextColor(16, 185, 129);
    doc.text(
      esMonedaBs ? formatMonto(recibo.netoPagarVes, 'VES') : formatMonto(recibo.totalDevengado, 'USD'),
      marginX + (contentWidth * 0.83) - 2,
      totalsY + 4.3,
      { align: 'right' }
    );
    doc.setTextColor(225, 29, 72);
    doc.text(
      recibo.totalDeducciones > 0 ? formatMonto(recibo.totalDeducciones, 'USD') : '—',
      pageWidth - marginX - 2,
      totalsY + 4.3,
      { align: 'right' }
    );

    // Cuadro de Neto a Pagar Destacado y Caja de Firma
    const netY = totalsY + 8;
    const boxHeight = 14;
    const leftWidth = contentWidth * 0.46; // 46%
    const rightStartX = marginX + (contentWidth * 0.49); // gap de 3% (5.6mm)
    const rightWidth = contentWidth * 0.51; // 51%

    // 5. Pie de Talón (Izquierda): Caja de Firma y Huella
    doc.setFillColor(255, 255, 255);
    doc.setDrawColor(203, 213, 225);
    doc.setLineWidth(0.3);
    doc.roundedRect(marginX, netY, leftWidth, boxHeight, 1.2, 1.2, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(71, 85, 105);
    doc.text('Firma y Huella del Trabajador', marginX + 3, netY + 4);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(100, 116, 139);
    const ciText = `C.I. ${recibo.cedula}${recibo.codTrabajador ? `  •  Cod: ${recibo.codTrabajador}` : ''}`;
    doc.text(ciText, marginX + 3, netY + 7.8);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.2);
    doc.setTextColor(16, 185, 129);
    doc.text(`PAGADO • ${recibo.fechaPago || new Date().toLocaleDateString('es-VE')}`, marginX + 3, netY + 11.5);

    // 6. Pie de Talón (Derecha): Cuadro de Neto a Pagar Destacado (Bolívares Protagonista)
    doc.setFillColor(15, 23, 42); // slate-900
    doc.roundedRect(rightStartX, netY, rightWidth, boxHeight, 1.2, 1.2, 'F');

    // Lado izquierdo del cuadro oscuro
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.5);
    doc.setTextColor(241, 245, 249);
    doc.text('NETO A PAGAR:', rightStartX + 3.5, netY + 5.2);

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.2);
    doc.setTextColor(148, 163, 184);
    const tasaTxt = recibo.tasaCambio ? `Tasa BCV: ${recibo.tasaCambio.toFixed(2)} Bs./$` : 'Tasa Oficial BCV';
    doc.text(tasaTxt, rightStartX + 3.5, netY + 10.8);

    // Lado derecho del cuadro oscuro (Montos)
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(10.5);
    doc.setTextColor(52, 211, 153); // emerald-400
    doc.text(formatMonto(recibo.netoPagarVes, 'VES'), pageWidth - marginX - 3.5, netY + 5.5, { align: 'right' });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(6.5);
    doc.setTextColor(226, 232, 240);
    const refTxt = `Ref. ${formatMonto(recibo.netoPagarUsd, 'USD')}${recibo.referenciaPago ? ` • Ref: ${recibo.referenciaPago}` : ''}`;
    doc.text(refTxt, pageWidth - marginX - 3.5, netY + 10.5, { align: 'right' });
  };

  // Dibujar Talón 1: ORIGINAL (Arriba)
  drawVoucher(10, false);

  // Línea divisoria de corte en el centro
  const cutY = 138;
  doc.setDrawColor(148, 163, 184);
  doc.setLineDashPattern([2, 2], 0);
  doc.line(marginX, cutY, pageWidth - marginX, cutY);
  doc.setLineDashPattern([], 0); // Reset dash

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(6.5);
  doc.setTextColor(148, 163, 184);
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
