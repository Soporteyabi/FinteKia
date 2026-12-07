import React from 'react';
import { X, Printer, Download, FlaskConical, CheckSquare } from 'lucide-react';
import { formatCOP } from '../../utils/currencyUtils';
import {
  PrintableProductionOrderData,
  generateProductionOrderPdf,
} from '../../utils/productionOrderPdf';
import { toast } from '../../context/ToastContext';

interface ProductionOrderPrintModalProps {
  data: PrintableProductionOrderData;
  onClose: () => void;
}

export const ProductionOrderPrintModal: React.FC<ProductionOrderPrintModalProps> = ({
  data,
  onClose,
}) => {
  const handlePrintSheet = () => {
    window.print();
  };

  const handleDownloadPdf = () => {
    const pdf = generateProductionOrderPdf(data);
    pdf.download();
    toast.success(`PDF "${pdf.filename}" descargado correctamente.`, 'Orden de Producción PDF');
  };

  const scaleLabel =
    data.baseBatchLiters && data.baseBatchLiters > 1
      ? `${(data.scaleFactor ?? data.quantity / data.baseBatchLiters).toFixed(3)} (Base ${data.baseBatchLiters} L)`
      : '1.000';

  return (
    <div className="fixed inset-0 z-[60] flex items-center justify-center p-2 sm:p-4 bg-slate-950/80 backdrop-blur-sm overflow-y-auto print:p-0 print:bg-white print:static">
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 w-full max-w-4xl rounded-3xl shadow-2xl flex flex-col max-h-[95vh] overflow-hidden print:border-none print:shadow-none print:w-full print:max-w-none print:rounded-none print:max-h-none print:bg-white">
        
        {/* Toolbar Header (hidden on print) */}
        <div className="no-print px-5 py-3.5 bg-slate-900 text-white border-b border-slate-800 flex flex-wrap items-center justify-between gap-3 shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-blue-600/20 border border-blue-500/40 flex items-center justify-center text-blue-400">
              <Printer className="w-4 h-4" />
            </div>
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <span>Vista de Impresión — Orden de Producción</span>
                <span className="font-mono text-[11px] px-2 py-0.5 rounded bg-blue-500/20 text-blue-300 border border-blue-500/30">
                  {data.orderNumber}
                </span>
              </h3>
              <p className="text-[11px] text-slate-400">
                Documento listo para planta de producción (dosificación, pesaje y firmas)
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={handleDownloadPdf}
              className="px-3.5 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-sm transition-all"
            >
              <Download className="w-4 h-4" />
              <span>Descargar PDF</span>
            </button>

            <button
              type="button"
              onClick={handlePrintSheet}
              className="px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs flex items-center gap-1.5 cursor-pointer shadow-sm transition-all"
            >
              <Printer className="w-4 h-4" />
              <span>Imprimir Hoja</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              className="p-2 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition-all cursor-pointer"
              title="Cerrar vista previa"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Scrollable Sheet Container */}
        <div className="flex-1 overflow-y-auto p-4 sm:p-6 bg-slate-100 dark:bg-slate-950/60 print:p-0 print:bg-white print:overflow-visible">
          <div className="printable-area max-w-3xl mx-auto bg-white text-slate-900 p-6 sm:p-8 rounded-2xl border border-slate-200 shadow-lg space-y-5 print:shadow-none print:border-none print:rounded-none print:p-0 print:max-w-none">
            
            {/* Formal Plant Document Header */}
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4 border-b-2 border-slate-900 pb-4">
              <div className="space-y-1">
                <div className="flex items-center gap-2">
                  <FlaskConical className="w-5 h-5 text-blue-600 shrink-0" />
                  <span className="text-xs font-extrabold uppercase tracking-widest text-blue-700">
                    {data.company?.name || 'FinteKia Planta Industrial'}
                  </span>
                </div>
                <h1 className="text-xl font-black tracking-tight text-slate-900">
                  {data.isDraft ? 'PRE-ORDEN DE PRODUCCIÓN (OP)' : 'ORDEN DE PRODUCCIÓN (OP)'}
                </h1>
                <p className="text-[11px] text-slate-600">
                  NIT: {data.company?.nit || '901.554.892-1'} · {data.company?.address || 'Planta Central de Producción'}
                </p>
              </div>

              <div className="text-left sm:text-right bg-slate-900 text-white px-4 py-2.5 rounded-xl shrink-0">
                <span className="text-[10px] uppercase tracking-wider text-slate-300 block font-semibold">
                  Documento de Planta
                </span>
                <span className="text-lg font-mono font-black text-white block leading-tight">
                  {data.orderNumber}
                </span>
                <span className="text-[11px] font-mono text-amber-300 font-bold">
                  LOTE: {data.lotNumber}
                </span>
              </div>
            </div>

            {/* Metadata Box */}
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 bg-slate-50 border border-slate-200 rounded-xl p-3.5 text-xs">
              <div className="col-span-2">
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Producto a Fabricar</span>
                <span className="font-bold text-slate-900 text-sm">{data.productName}</span>
                {data.productSku && (
                  <span className="block text-[10px] font-mono text-slate-500">SKU: {data.productSku}</span>
                )}
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Cantidad Lote</span>
                <span className="font-mono font-black text-blue-700 text-sm">
                  {data.quantity} {data.productUnit || 'UND'}
                </span>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Estado</span>
                <span className="font-bold uppercase text-slate-900">{data.statusLabel}</span>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Receta / Escala</span>
                <span className="font-mono font-semibold text-slate-800">
                  {data.bomVersion || 'Estándar'} · {scaleLabel}
                </span>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Fecha / Entrega</span>
                <span className="font-mono text-slate-800">
                  {data.startDate} → {data.dueDate || 'Por definir'}
                </span>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Bodega Insumos</span>
                <span className="font-semibold text-slate-800">{data.rawWarehouseName}</span>
              </div>

              <div>
                <span className="text-[10px] uppercase font-bold text-slate-500 block">Bodega Terminado</span>
                <span className="font-semibold text-slate-800">{data.finishedWarehouseName}</span>
              </div>
            </div>

            {/* Materials Table */}
            <div className="space-y-2">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-extrabold uppercase tracking-wider text-slate-800 flex items-center gap-1.5">
                  <CheckSquare className="w-4 h-4 text-blue-600" />
                  1. Formulación Química, Insumos & Verificación de Pesaje
                </h2>
                <span className="text-[10px] font-mono text-slate-500">
                  Responsable: <strong className="text-slate-900 uppercase">{data.responsible || 'WASHINGTON'}</strong>
                </span>
              </div>

              <div className="overflow-hidden rounded-xl border border-slate-300">
                <table className="w-full text-left text-xs border-collapse">
                  <thead>
                    <tr className="bg-slate-800 text-white text-[10px] uppercase font-bold">
                      <th className="py-2 px-2.5 text-center w-8">#</th>
                      <th className="py-2 px-2.5">Insumo / Materia Prima</th>
                      <th className="py-2 px-2 text-center">U.M.</th>
                      <th className="py-2 px-2.5 text-right">Planif.</th>
                      <th className="py-2 px-2.5 text-right">Cant. Requerida</th>
                      <th className="py-2 px-2.5 text-center">Pesado Real</th>
                      <th className="py-2 px-2.5 text-right">Costo Unit.</th>
                      <th className="py-2 px-2.5 text-right">Subtotal ($)</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 font-mono text-[11px]">
                    {data.items.map((item, idx) => {
                      const isGrams = (item.unitOfMeasure || '').trim().toLowerCase() === 'g';
                      return (
                        <tr key={idx} className={idx % 2 === 0 ? 'bg-white' : 'bg-slate-50'}>
                          <td className="py-1.5 px-2.5 text-center text-slate-500">{idx + 1}</td>
                          <td className="py-1.5 px-2.5 font-sans font-semibold text-slate-900">{item.name}</td>
                          <td className="py-1.5 px-2 text-center text-slate-600">{item.unitOfMeasure || 'UND'}</td>
                          <td className="py-1.5 px-2.5 text-right text-slate-600">
                            {item.plannedQty.toLocaleString('es-CO', { maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold text-slate-900">
                            {item.requiredQty.toLocaleString('es-CO', { maximumFractionDigits: 2 })}
                          </td>
                          <td className="py-1.5 px-2.5 text-center text-slate-400">__________</td>
                          <td className="py-1.5 px-2.5 text-right text-slate-600">
                            {formatCOP(item.unitCost)}
                            {isGrams ? '/kg' : '/u'}
                          </td>
                          <td className="py-1.5 px-2.5 text-right font-bold text-slate-900">
                            {formatCOP(item.subtotal)}
                          </td>
                        </tr>
                      );
                    })}
                    <tr className="bg-slate-100 font-bold text-slate-900 border-t-2 border-slate-300">
                      <td colSpan={7} className="py-2 px-3 font-sans uppercase text-right text-[11px]">
                        Total Costo Directo de Insumos & Empaques:
                      </td>
                      <td className="py-2 px-2.5 text-right font-mono text-emerald-700 text-xs">
                        {formatCOP(data.materialsCost)}
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </div>

            {/* Cost Summary & Quality Specs */}
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 text-xs">
              <div className="border border-slate-300 rounded-xl p-3.5 space-y-2 bg-slate-50">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1.5">
                  2. Resumen Financiero del Lote
                </h3>
                <div className="space-y-1 font-mono text-[11px]">
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-600">Insumos y Empaques:</span>
                    <span className="font-bold text-slate-900">{formatCOP(data.materialsCost)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-600">Mano de Obra ({data.productionHours} hrs):</span>
                    <span className="text-slate-900">{formatCOP(data.laborCost)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="font-sans text-slate-600">CIF / Energía ({data.productionHours} hrs):</span>
                    <span className="text-slate-900">{formatCOP(data.overheadCost)}</span>
                  </div>
                  <div className="flex justify-between pt-1.5 border-t border-slate-300 font-bold text-xs">
                    <span className="font-sans text-blue-800">COSTO TOTAL DEL LOTE:</span>
                    <span className="text-blue-700">{formatCOP(data.totalLotCost)}</span>
                  </div>
                  <div className="flex justify-between font-bold text-xs">
                    <span className="font-sans text-emerald-800">COSTO UNITARIO ESTIMADO:</span>
                    <span className="text-emerald-700">
                      {formatCOP(data.unitEstimatedCost)} / {data.productUnit || 'u'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="border border-slate-300 rounded-xl p-3.5 space-y-2 bg-slate-50">
                <h3 className="text-[10px] font-extrabold uppercase tracking-wider text-slate-700 border-b border-slate-200 pb-1.5">
                  3. Control de Calidad & Cierre de Lote
                </h3>
                <div className="space-y-1.5 text-[11px]">
                  <div className="flex justify-between">
                    <span className="text-slate-600">Parámetro Objetivo:</span>
                    <span className="font-bold text-slate-900">
                      {data.qualityStandard
                        ? `${data.qualityStandard.param} (${data.qualityStandard.target} ± ${data.qualityStandard.tolerance})`
                        : 'pH / Viscosidad / Sellado'}
                    </span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Medición Real:</span>
                    <span className="font-mono text-slate-500">_____________________</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-slate-600">Cantidad Real Obtenida:</span>
                    <span className="font-mono text-slate-500">___________ {data.productUnit || 'UND'}</span>
                  </div>
                  <div className="flex justify-between pt-1">
                    <span className="text-slate-600">Dictamen de Calidad:</span>
                    <span className="font-mono text-slate-700 font-semibold">[ ] Aprobado   [ ] Rechazado</span>
                  </div>
                </div>
              </div>
            </div>

            {/* Signatures */}
            <div className="grid grid-cols-3 gap-6 pt-8 text-center text-[11px]">
              <div>
                <div className="border-b border-slate-400 pb-1 mb-1 font-bold text-slate-800 uppercase min-h-[20px]">
                  {data.responsible || 'WASHINGTON'}
                </div>
                <span className="text-slate-500 font-semibold">Elaboró / Planificó</span>
              </div>
              <div>
                <div className="border-b border-slate-400 pb-1 mb-1 min-h-[20px]"></div>
                <span className="text-slate-500 font-semibold">Pesado & Mezcla (Operario)</span>
              </div>
              <div>
                <div className="border-b border-slate-400 pb-1 mb-1 min-h-[20px]"></div>
                <span className="text-slate-500 font-semibold">Control de Calidad / Liberación</span>
              </div>
            </div>

          </div>
        </div>
      </div>
    </div>
  );
};
