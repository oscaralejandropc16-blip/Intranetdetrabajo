import { useEffect, useMemo, useState } from 'react';
import { ArrowRightLeft, Calculator, ExternalLink, RefreshCw, ChevronDown, ChevronUp, CheckCircle2 } from 'lucide-react';
import type { AjusteTasaCambiaria } from '../../types/recibos';
import {
  calcularDiferencialCambiario,
  fetchMarketParallelRate,
  fetchOfficialBcvByDate,
  formatMoneyEs,
  parseNumericInput,
} from '../../lib/exchangeRates';

interface AjusteTasaCambiariaCardProps {
  mode: 'recibo' | 'requisicion';
  defaultDate?: string;
  onChange: (ajuste: AjusteTasaCambiaria | undefined) => void;
  onApplyToDocument: (params: {
    montoUsd: number;
    tasaBcvReferencia?: number;
    notaTexto: string;
    fechaPago?: string;
    ajuste: AjusteTasaCambiaria;
  }) => void;
}

export default function AjusteTasaCambiariaCard({
  mode,
  defaultDate,
  onChange,
  onApplyToDocument,
}: AjusteTasaCambiariaCardProps) {
  const [activo, setActivo] = useState(false);
  const [fechaPago, setFechaPago] = useState(defaultDate || new Date().toISOString().split('T')[0]);
  const [montoBsStr, setMontoBsStr] = useState('');
  const [tasaBcvStr, setTasaBcvStr] = useState('');
  const [montoPactadoUsdStr, setMontoPactadoUsdStr] = useState('');
  const [tasaAltaStr, setTasaAltaStr] = useState('');
  const [etiquetaTasaAlta, setEtiquetaTasaAlta] = useState('Binance P2P');

  const [loadingBcvFecha, setLoadingBcvFecha] = useState(false);
  const [loadingParalelo, setLoadingParalelo] = useState(false);
  const [bcvStatusMsg, setBcvStatusMsg] = useState('');
  const [paraleloStatusMsg, setParaleloStatusMsg] = useState('');
  const [appliedNotice, setAppliedNotice] = useState('');

  useEffect(() => {
    if (defaultDate && !montoBsStr) {
      setFechaPago(defaultDate);
    }
  }, [defaultDate, montoBsStr]);

  const montoBolivaresPagado = parseNumericInput(montoBsStr);
  const tasaBcvReferencia = parseNumericInput(tasaBcvStr);
  const montoPactadoManual = parseNumericInput(montoPactadoUsdStr);
  const tasaMercadoAlta = parseNumericInput(tasaAltaStr);

  const calculo = useMemo(() => {
    return calcularDiferencialCambiario({
      montoBolivaresPagado,
      tasaBcvReferencia,
      tasaMercadoAlta,
      montoPactadoUsdManual: montoPactadoManual > 0 ? montoPactadoManual : undefined,
      etiquetaTasaAlta,
      fechaPago,
    });
  }, [montoBolivaresPagado, tasaBcvReferencia, tasaMercadoAlta, montoPactadoManual, etiquetaTasaAlta, fechaPago]);

  const ajusteObjeto: AjusteTasaCambiaria | undefined = useMemo(() => {
    if (!activo || montoBolivaresPagado <= 0 || tasaMercadoAlta <= 0) return undefined;
    return {
      activo: true,
      fechaPago,
      montoBolivaresPagado,
      tasaBcvReferencia,
      tasaMercadoAlta,
      montoPactadoUsd: calculo.montoPactadoUsd,
      montoRealUsd: calculo.montoRealUsd,
      diferenciaPendienteUsd: calculo.diferenciaPendienteUsd,
      diferenciaPendienteBs: calculo.diferenciaPendienteBs,
      etiquetaTasaAlta,
      notaDiferencia: calculo.notaSugerida,
    };
  }, [activo, fechaPago, montoBolivaresPagado, tasaBcvReferencia, tasaMercadoAlta, calculo, etiquetaTasaAlta]);

  useEffect(() => {
    onChange(ajusteObjeto);
  }, [ajusteObjeto, onChange]);

  const handleLookupBcvDate = async () => {
    setLoadingBcvFecha(true);
    setBcvStatusMsg('');
    try {
      const res = await fetchOfficialBcvByDate(fechaPago, true);
      if (res && res.rate > 0) {
        setTasaBcvStr(res.rate.toFixed(4));
        setBcvStatusMsg(
          res.exactMatch
            ? `BCV oficial (${res.effectiveDate}): ${res.rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} Bs./$`
            : `Último día hábil BCV (${res.effectiveDate}): ${res.rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} Bs./$`
        );
      } else {
        setBcvStatusMsg('No se pudo consultar histórico automático; ingresa la tasa BCV manualmente.');
      }
    } finally {
      setLoadingBcvFecha(false);
    }
  };

  const handleLookupLiveParallel = async () => {
    setLoadingParalelo(true);
    setParaleloStatusMsg('');
    try {
      const res = await fetchMarketParallelRate(undefined, true);
      if (res && res.rate > 0) {
        setTasaAltaStr(res.rate.toFixed(2));
        setEtiquetaTasaAlta('Paralelo / Mercado');
        setParaleloStatusMsg(`Referencia en vivo: ${res.rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs./$ (editable por Binance P2P)`);
      } else {
        setParaleloStatusMsg('No se pudo consultar en línea; ingresa la tasa Binance P2P manualmente.');
      }
    } finally {
      setLoadingParalelo(false);
    }
  };

  const handleApplyAmount = (targetAmount: number, label: string) => {
    if (!ajusteObjeto || targetAmount <= 0) return;
    onApplyToDocument({
      montoUsd: targetAmount,
      tasaBcvReferencia: tasaBcvReferencia > 0 ? tasaBcvReferencia : undefined,
      notaTexto: calculo.notaSugerida,
      fechaPago,
      ajuste: ajusteObjeto,
    });
    setAppliedNotice(`Aplicado (${label}): $ ${formatMoneyEs(targetAmount)} USD + nota al documento.`);
    setTimeout(() => setAppliedNotice(''), 4000);
  };

  return (
    <div className="rounded-2xl border border-amber-200/90 bg-amber-50/50 overflow-hidden transition-all">
      <button
        type="button"
        onClick={() => setActivo(prev => !prev)}
        className="w-full px-4 py-3 flex items-center justify-between gap-3 text-left hover:bg-amber-50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-amber-100 border border-amber-200 text-amber-800 flex items-center justify-center shrink-0">
            <Calculator className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-black text-slate-900 uppercase tracking-wide flex items-center gap-2 flex-wrap">
              <span>Ajuste por Diferencial Cambiario (BCV vs. Binance / Mercado)</span>
              {activo && ajusteObjeto && (
                <span className="px-2 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-200 text-amber-950">
                  Real: $ {formatMoneyEs(calculo.montoRealUsd)} • Dif: $ {formatMoneyEs(calculo.diferenciaPendienteUsd)}
                </span>
              )}
            </p>
            <p className="text-[11px] text-slate-600 font-medium truncate">
              Calcula el valor real en USD de un pago en Bolívares y genera la nota de saldo pendiente.
            </p>
          </div>
        </div>
        {activo ? <ChevronUp className="w-4 h-4 text-slate-500 shrink-0" /> : <ChevronDown className="w-4 h-4 text-slate-500 shrink-0" />}
      </button>

      {activo && (
        <div className="p-4 pt-3 border-t border-amber-200/80 bg-white/85 space-y-3.5">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5">
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">
                Fecha real del pago en Bs.
              </label>
              <input
                type="date"
                value={fechaPago}
                onChange={(e) => setFechaPago(e.target.value)}
                className="w-full min-w-[170px] px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1">
                <label className="text-[11px] font-bold text-slate-700">Tasa BCV de esa fecha (Bs./$)</label>
                <button
                  type="button"
                  onClick={handleLookupBcvDate}
                  disabled={loadingBcvFecha}
                  title="Consultar tasa oficial BCV de esa fecha"
                  className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-lg bg-slate-900 hover:bg-slate-800 text-white text-[10px] font-bold cursor-pointer disabled:opacity-60 shrink-0"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${loadingBcvFecha ? 'animate-spin' : ''}`} />
                  <span>{loadingBcvFecha ? 'Buscando...' : 'Buscar BCV fecha'}</span>
                </button>
              </div>
              <input
                type="text"
                placeholder="ej: 928.54"
                value={tasaBcvStr}
                onChange={(e) => setTasaBcvStr(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-bold font-mono text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
              />
              {bcvStatusMsg && <p className="text-[10px] text-blue-700 font-semibold mt-1">{bcvStatusMsg}</p>}
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Bolívares recibidos (Bs.) *</label>
              <input
                type="text"
                placeholder="ej: 464270"
                value={montoBsStr}
                onChange={(e) => setMontoBsStr(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-bold font-mono text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">
                Monto pactado en $ USD <span className="text-slate-400 font-normal">(auto Bs÷BCV si vacío)</span>
              </label>
              <input
                type="text"
                placeholder={tasaBcvReferencia > 0 && montoBolivaresPagado > 0 ? formatMoneyEs(montoBolivaresPagado / tasaBcvReferencia) : 'ej: 500.00'}
                value={montoPactadoUsdStr}
                onChange={(e) => setMontoPactadoUsdStr(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-bold font-mono text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                <label className="text-[11px] font-bold text-slate-700">Tasa alta / Binance (Bs./$) *</label>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleLookupLiveParallel}
                    disabled={loadingParalelo}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-2.5 h-2.5 ${loadingParalelo ? 'animate-spin' : ''}`} />
                    <span>Paralelo vivo</span>
                  </button>
                  <a
                    href="https://p2p.binance.com/es/trade/all-payments/USDT?fiat=VES"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-800 hover:underline whitespace-nowrap"
                    title="Abrir cotización en vivo de Binance P2P"
                  >
                    <span>Binance</span>
                    <ExternalLink className="w-2.5 h-2.5" />
                  </a>
                </div>
              </div>
              <input
                type="text"
                placeholder="ej: 1082.80"
                value={tasaAltaStr}
                onChange={(e) => setTasaAltaStr(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-amber-300 text-xs font-bold font-mono text-slate-900 outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-500/20"
              />
              {paraleloStatusMsg && <p className="text-[10px] text-amber-800 font-semibold mt-1">{paraleloStatusMsg}</p>}
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Referencia usada en nota</label>
              <input
                type="text"
                placeholder="Binance P2P"
                value={etiquetaTasaAlta}
                onChange={(e) => setEtiquetaTasaAlta(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 outline-none focus:border-amber-500"
              />
            </div>
          </div>

          {montoBolivaresPagado > 0 && tasaMercadoAlta > 0 && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Pactado / BCV</span>
                  <span className="text-sm font-black text-slate-900 tabular-nums">$ {formatMoneyEs(calculo.montoPactadoUsd)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
                  <span className="text-[10px] font-bold uppercase text-blue-700 block">Valor Real (Tasa Alta)</span>
                  <span className="text-sm font-black text-blue-900 tabular-nums">$ {formatMoneyEs(calculo.montoRealUsd)} USD</span>
                </div>
                <div className="p-2.5 rounded-xl bg-amber-100/70 border border-amber-300">
                  <span className="text-[10px] font-bold uppercase text-amber-900 block">Diferencia Pendiente</span>
                  <span className="text-sm font-black text-amber-950 tabular-nums">$ {formatMoneyEs(calculo.diferenciaPendienteUsd)} USD</span>
                  {calculo.diferenciaPendienteBs > 0 && (
                    <span className="text-[10px] font-semibold text-amber-800 block">
                      ≈ Bs. {formatMoneyEs(calculo.diferenciaPendienteBs)}
                    </span>
                  )}
                </div>
              </div>

              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-[11px] text-slate-700 leading-relaxed">
                <strong className="text-slate-900 block mb-0.5">Vista previa de nota para el documento:</strong>
                {calculo.notaSugerida}
              </div>

              <div className="flex flex-wrap items-center gap-2">
                {mode === 'recibo' ? (
                  <button
                    type="button"
                    onClick={() => handleApplyAmount(calculo.montoRealUsd, 'Valor Real')}
                    className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Aplicar Valor Real ($ {formatMoneyEs(calculo.montoRealUsd)}) y Nota al Recibo</span>
                  </button>
                ) : (
                  <>
                    <button
                      type="button"
                      onClick={() => handleApplyAmount(calculo.diferenciaPendienteUsd > 0 ? calculo.diferenciaPendienteUsd : calculo.montoRealUsd, 'Diferencial Pendiente')}
                      disabled={calculo.diferenciaPendienteUsd <= 0}
                      className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>Cobrar / Requerir Diferencial ($ {formatMoneyEs(calculo.diferenciaPendienteUsd)})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyAmount(calculo.montoRealUsd, 'Valor Real Recibido')}
                      className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>Aplicar Valor Real ($ {formatMoneyEs(calculo.montoRealUsd)}) y Nota</span>
                    </button>
                  </>
                )}

                {appliedNotice && (
                  <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                    <CheckCircle2 className="w-4 h-4" />
                    {appliedNotice}
                  </span>
                )}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
