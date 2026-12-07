import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Company } from '../types';
import { formatCOP } from './currencyUtils';

export interface PrintableOrderItem {
  name: string;
  unitOfMeasure: string;
  plannedQty: number;
  requiredQty: number;
  unitCost: number;
  subtotal: number;
  category?: string;
}

export interface PrintableProductionOrderData {
  orderNumber: string;
  isDraft?: boolean;
  statusLabel: string;
  startDate: string;
  dueDate: string;
  lotNumber: string;
  responsible: string;
  productName: string;
  productSku?: string;
  productUnit?: string;
  bomVersion?: string;
  quantity: number;
  baseBatchLiters?: number;
  scaleFactor?: number;
  rawWarehouseName: string;
  finishedWarehouseName: string;
  productionHours: number;
  laborHourlyRate: number;
  overheadHourlyRate: number;
  materialsCost: number;
  laborCost: number;
  overheadCost: number;
  totalLotCost: number;
  unitEstimatedCost: number;
  qualityStandard?: {
    param: string;
    target: number;
    tolerance: number;
  };
  items: PrintableOrderItem[];
  company?: Company;
}

export function generateProductionOrderPdf(data: PrintableProductionOrderData): {
  doc: jsPDF;
  filename: string;
  download: () => void;
} {
  const company = data.company || {
    name: 'FinteKia Planta Industrial',
    nit: '901.554.892-1',
    address: 'Planta Central de Producción',
  };

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;

  // --- Header Banner ---
  doc.setFillColor(15, 23, 42); // Slate 900
  doc.rect(0, 0, pageWidth, 26, 'F');

  doc.setFillColor(37, 99, 235); // Blue 600 accent bar
  doc.rect(0, 26, pageWidth, 1.5, 'F');

  doc.setTextColor(255, 255, 255);
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13.5);
  doc.text(data.isDraft ? 'PRE-ORDEN DE PRODUCCIÓN (OP)' : 'ORDEN DE PRODUCCIÓN (OP)', marginX, 11);

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(148, 163, 184);
  doc.text('DOCUMENTO DE DOSIFICACIÓN, CONSUMO DE INSUMOS & TRAZABILIDAD DE PLANTA', marginX, 17);

  // Right side company & OP badge
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(10.5);
  doc.setTextColor(255, 255, 255);
  doc.text(company.name || 'Planta Industrial', pageWidth - marginX, 10, { align: 'right' });

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(226, 232, 240);
  doc.text(`NIT: ${company.nit || 'N/A'} · ${company.address || 'Colombia'}`, pageWidth - marginX, 15, { align: 'right' });
  doc.setFont('helvetica', 'bold');
  doc.setTextColor(96, 165, 250);
  doc.text(`N° ${data.orderNumber} · Lote: ${data.lotNumber}`, pageWidth - marginX, 20.5, { align: 'right' });

  let cursorY = 34;

  // --- Metadata Summary Grid ---
  const scaleLabel =
    data.baseBatchLiters && data.baseBatchLiters > 1
      ? `${(data.scaleFactor ?? data.quantity / data.baseBatchLiters).toFixed(3)} (Base ${data.baseBatchLiters} L)`
      : '1.000 (Unitario)';

  autoTable(doc, {
    startY: cursorY,
    head: [[
      {
        content: 'DATOS GENERALES DE FABRICACIÓN Y RUTEO EN PLANTA',
        colSpan: 4,
        styles: { halign: 'left', fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
      },
    ]],
    body: [
      [
        { content: 'Producto a Fabricar:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        `${data.productName}${data.productSku ? ` (${data.productSku})` : ''}`,
        { content: 'N° Orden / Estado:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        `${data.orderNumber} · ${data.statusLabel.toUpperCase()}`,
      ],
      [
        { content: 'Cantidad a Producir:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: `${data.quantity} ${data.productUnit || 'UND'}`, styles: { fontStyle: 'bold', textColor: [37, 99, 235] } },
        { content: 'Lote Asignado:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        { content: data.lotNumber, styles: { fontStyle: 'bold' } },
      ],
      [
        { content: 'Receta / Versión:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        `${data.bomVersion || 'Estándar'} · Escala ${scaleLabel}`,
        { content: 'Responsable:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        data.responsible || 'WASHINGTON',
      ],
      [
        { content: 'Fecha Emisión / Entrega:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        `${data.startDate} → ${data.dueDate || 'Por definir'}`,
        { content: 'Horas Estimadas:', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        `${data.productionHours} hrs`,
      ],
      [
        { content: 'Bodega Insumos (Origen):', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        data.rawWarehouseName,
        { content: 'Bodega Destino (Terminado):', styles: { fontStyle: 'bold', fillColor: [248, 250, 252] } },
        data.finishedWarehouseName,
      ],
    ],
    theme: 'grid',
    styles: {
      fontSize: 7.8,
      cellPadding: 2,
      lineColor: [203, 213, 225],
      lineWidth: 0.15,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { cellWidth: 38 },
      1: { cellWidth: 55 },
      2: { cellWidth: 40 },
      3: { cellWidth: 49 },
    },
    margin: { left: marginX, right: marginX },
  });

  cursorY = (doc as any).lastAutoTable.finalY + 6;

  // --- Table 1: Required Materials & Dosage Checklist ---
  const itemRows = data.items.map((item, idx) => {
    const isGrams = (item.unitOfMeasure || '').trim().toLowerCase() === 'g';
    const costLabel = `${formatCOP(item.unitCost)}${isGrams ? '/kg' : '/u'}`;
    return [
      `${idx + 1}`,
      item.name,
      item.unitOfMeasure || 'UND',
      item.plannedQty.toLocaleString('es-CO', { maximumFractionDigits: 2 }),
      item.requiredQty.toLocaleString('es-CO', { maximumFractionDigits: 2 }),
      '__________', // Blank manual check column for plant floor operator
      costLabel,
      formatCOP(item.subtotal),
    ];
  });

  autoTable(doc, {
    startY: cursorY,
    head: [
      [
        {
          content: 'FORMULACIÓN & LISTA DE PESAJE DE INSUMOS (VERIFICACIÓN EN PLANTA)',
          colSpan: 8,
          styles: { halign: 'left', fillColor: [15, 23, 42], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.5 },
        },
      ],
      ['#', 'Insumo / Materia Prima', 'U.M.', 'Planif.', 'Req. Lote', 'Pesado Real', 'Costo Unit.', 'Subtotal ($)'],
    ],
    body: itemRows,
    foot: [
      [
        '',
        'TOTAL COSTO DIRECTO DE INSUMOS Y EMPAQUES',
        '',
        '',
        '',
        '',
        '',
        formatCOP(data.materialsCost),
      ],
    ],
    theme: 'striped',
    styles: {
      fontSize: 7.4,
      cellPadding: 1.8,
      lineColor: [226, 232, 240],
      lineWidth: 0.1,
      textColor: [15, 23, 42],
    },
    headStyles: {
      fillColor: [51, 65, 85],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
    },
    footStyles: {
      fillColor: [241, 245, 249],
      textColor: [5, 150, 105],
      fontStyle: 'bold',
    },
    columnStyles: {
      0: { cellWidth: 8, halign: 'center' },
      1: { cellWidth: 56 },
      2: { cellWidth: 12, halign: 'center' },
      3: { cellWidth: 18, halign: 'right' },
      4: { cellWidth: 20, halign: 'right', fontStyle: 'bold' },
      5: { cellWidth: 22, halign: 'center' },
      6: { cellWidth: 24, halign: 'right' },
      7: { cellWidth: 22, halign: 'right', fontStyle: 'bold' },
    },
    margin: { left: marginX, right: marginX },
  });

  cursorY = (doc as any).lastAutoTable.finalY + 6;

  // --- Cost Summary & Quality Control Side-by-Side ---
  if (cursorY > pageHeight - 65) {
    doc.addPage();
    cursorY = 20;
  }

  autoTable(doc, {
    startY: cursorY,
    head: [[
      {
        content: 'RESUMEN DE COSTOS ESTIMADOS DEL LOTE',
        colSpan: 2,
        styles: { halign: 'left', fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.2 },
      },
      {
        content: 'CONTROL DE CALIDAD & ESPECIFICACIONES',
        colSpan: 2,
        styles: { halign: 'left', fillColor: [30, 41, 59], textColor: [255, 255, 255], fontStyle: 'bold', fontSize: 8.2 },
      },
    ]],
    body: [
      [
        'Costo Insumos & Empaque',
        { content: formatCOP(data.materialsCost), styles: { halign: 'right', fontStyle: 'bold' } },
        'Parámetro Crítico',
        data.qualityStandard ? data.qualityStandard.param : 'pH / Viscosidad / Sellado',
      ],
      [
        `Mano de Obra (${data.productionHours}h × ${formatCOP(data.laborHourlyRate)})`,
        { content: formatCOP(data.laborCost), styles: { halign: 'right' } },
        'Objetivo / Tolerancia',
        data.qualityStandard ? `${data.qualityStandard.target} ± ${data.qualityStandard.tolerance}` : 'Estándar de Ficha',
      ],
      [
        `Costos Indirectos CIF (${data.productionHours}h × ${formatCOP(data.overheadHourlyRate)})`,
        { content: formatCOP(data.overheadCost), styles: { halign: 'right' } },
        'Valor Medido en Planta',
        '___________________ (Aprob / Rech)',
      ],
      [
        { content: 'COSTO TOTAL DEL LOTE', styles: { fontStyle: 'bold', fillColor: [239, 246, 255] } },
        { content: formatCOP(data.totalLotCost), styles: { halign: 'right', fontStyle: 'bold', textColor: [37, 99, 235], fillColor: [239, 246, 255] } },
        { content: 'COSTO UNITARIO EST.', styles: { fontStyle: 'bold', fillColor: [236, 253, 245] } },
        { content: `${formatCOP(data.unitEstimatedCost)} / ${data.productUnit || 'u'}`, styles: { halign: 'right', fontStyle: 'bold', textColor: [5, 150, 105], fillColor: [236, 253, 245] } },
      ],
    ],
    theme: 'grid',
    styles: {
      fontSize: 7.8,
      cellPadding: 2,
      lineColor: [203, 213, 225],
      lineWidth: 0.15,
      textColor: [15, 23, 42],
    },
    columnStyles: {
      0: { cellWidth: 52 },
      1: { cellWidth: 38 },
      2: { cellWidth: 42 },
      3: { cellWidth: 50 },
    },
    margin: { left: marginX, right: marginX },
  });

  cursorY = (doc as any).lastAutoTable.finalY + 14;

  if (cursorY > pageHeight - 35) {
    doc.addPage();
    cursorY = 30;
  }

  // --- Signatures Block ---
  const sigWidth = (pageWidth - marginX * 2 - 16) / 3;
  const sigTitles = ['Elaboró / Planificó', 'Pesado & Mezcla (Operario)', 'Control de Calidad / Liberación'];

  doc.setDrawColor(148, 163, 184);
  doc.setLineWidth(0.3);
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);

  sigTitles.forEach((title, idx) => {
    const xStart = marginX + idx * (sigWidth + 8);
    doc.line(xStart, cursorY + 10, xStart + sigWidth, cursorY + 10);
    doc.setFont('helvetica', 'bold');
    doc.text(title, xStart + sigWidth / 2, cursorY + 14.5, { align: 'center' });
    if (idx === 0 && data.responsible) {
      doc.setFont('helvetica', 'normal');
      doc.text(data.responsible, xStart + sigWidth / 2, cursorY + 8, { align: 'center' });
    }
  });

  // --- Footer ---
  const totalPages = doc.getNumberOfPages();
  for (let i = 1; i <= totalPages; i++) {
    doc.setPage(i);
    doc.setDrawColor(226, 232, 240);
    doc.setLineWidth(0.25);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7);
    doc.setTextColor(100, 116, 139);
    doc.text(
      `Orden de Producción ${data.orderNumber} · Lote ${data.lotNumber} · Generado por FinteKia ERP`,
      marginX,
      pageHeight - 8
    );
    doc.text(`Página ${i} de ${totalPages}`, pageWidth - marginX, pageHeight - 8, { align: 'right' });
  }

  const safeOrder = (data.orderNumber || 'OP').replace(/[^a-zA-Z0-9_-]/g, '_');
  const safeLot = (data.lotNumber || 'LOTE').replace(/[^a-zA-Z0-9_-]/g, '_');
  const filename = `Orden_Produccion_${safeOrder}_${safeLot}.pdf`;

  return {
    doc,
    filename,
    download: () => doc.save(filename),
  };
}
