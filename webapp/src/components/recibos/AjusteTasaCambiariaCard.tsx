import { useEffect, useMemo, useRef, useState } from 'react';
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
  onValidationErrorChange?: (errorMsg: string | null) => void;
  onApplyToDocument: (params: {
    montoUsd: number;
    moneda?: 'USD' | 'VES';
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
  onValidationErrorChange,
  onApplyToDocument,
}: AjusteTasaCambiariaCardProps) {
  const [activo, setActivo] = useState(false);
  const [fechaPago, setFechaPago] = useState(defaultDate || new Date().toISOString().split('T')[0]);
  const [montoBsStr, setMontoBsStr] = useState('');
  const [tasaBcvStr, setTasaBcvStr] = useState('');
  const [montoPactadoUsdStr, setMontoPactadoUsdStr] = useState('');
  const [tasaAltaStr, setTasaAltaStr] = useState('');
  const [etiquetaTasaAlta, setEtiquetaTasaAlta] = useState('tasa más alta del mercado');

  const [loadingBcvFecha, setLoadingBcvFecha] = useState(false);
  const [loadingMercado, setLoadingMercado] = useState(false);
  const [bcvStatusMsg, setBcvStatusMsg] = useState('');
  const [mercadoStatusMsg, setMercadoStatusMsg] = useState('');
  const [appliedNotice, setAppliedNotice] = useState('');
  const lastAutoBcvDateRef = useRef<string>('');

  useEffect(() => {
    if (defaultDate && !montoBsStr) {
      setFechaPago(defaultDate);
    }
  }, [defaultDate, montoBsStr]);

  const montoBolivaresPagado = parseNumericInput(montoBsStr);
  const tasaBcvReferencia = parseNumericInput(tasaBcvStr);
  const montoPactadoManual = parseNumericInput(montoPactadoUsdStr);
  const tasaMercadoAlta = parseNumericInput(tasaAltaStr);
  // No considerar tasaBcvStr auto-cargada como entrada del usuario al calcular validación
  const hasAnyInput = Boolean(
    montoBsStr.trim() || tasaAltaStr.trim() || montoPactadoUsdStr.trim()
  );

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
    if (!activo || montoBolivaresPagado <= 0 || tasaMercadoAlta <= 0 || montoPactadoManual <= 0) {
      return undefined;
    }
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
  }, [activo, fechaPago, montoBolivaresPagado, tasaBcvReferencia, tasaMercadoAlta, montoPactadoManual, calculo, etiquetaTasaAlta]);

  const validationError = useMemo(() => {
    if (!activo || !hasAnyInput) return null;
    if (montoBolivaresPagado <= 0) {
      return 'Ingresa los "Bolívares recibidos (Bs.)" en el Ajuste Cambiario (o cierra la sección si no aplica).';
    }
    if (montoPactadoManual <= 0) {
      return 'Debes ingresar el "Monto pactado en $ USD" en el Ajuste Cambiario para calcular el diferencial y poder continuar.';
    }
    if (tasaMercadoAlta <= 0) {
      return 'Ingresa la "Tasa más alta del mercado (Bs./$)" en el Ajuste Cambiario (o cierra la sección si no aplica).';
    }
    return null;
  }, [activo, hasAnyInput, montoBolivaresPagado, montoPactadoManual, tasaMercadoAlta]);

  useEffect(() => {
    onChange(ajusteObjeto);
  }, [ajusteObjeto, onChange]);

  useEffect(() => {
    onValidationErrorChange?.(validationError);
  }, [validationError, onValidationErrorChange]);

  const applyBcvResult = (res: Awaited<ReturnType<typeof fetchOfficialBcvByDate>>, targetDate: string) => {
    if (res && res.rate > 0) {
      lastAutoBcvDateRef.current = targetDate;
      setTasaBcvStr(res.rate.toFixed(4));
      setBcvStatusMsg(
        res.exactMatch
          ? `BCV oficial (${res.effectiveDate}): ${res.rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} Bs./$`
          : `Último día hábil BCV (${res.effectiveDate}): ${res.rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 4 })} Bs./$`
      );
    } else {
      setBcvStatusMsg('No se pudo consultar histórico automático; ingresa la tasa BCV manualmente.');
    }
  };

  const handleLookupBcvDate = async () => {
    setLoadingBcvFecha(true);
    setBcvStatusMsg('');
    try {
      const res = await fetchOfficialBcvByDate(fechaPago, true);
      applyBcvResult(res, fechaPago);
    } finally {
      setLoadingBcvFecha(false);
    }
  };

  useEffect(() => {
    if (!activo) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaPago)) return;
    const year = Number(fechaPago.slice(0, 4));
    if (year < 2020 || year > 2035) return;
    if (lastAutoBcvDateRef.current === fechaPago) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      setLoadingBcvFecha(true);
      try {
        const res = await fetchOfficialBcvByDate(fechaPago, false);
        if (cancelled) return;
        applyBcvResult(res, fechaPago);
      } finally {
        if (!cancelled) setLoadingBcvFecha(false);
      }
    }, 220);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [activo, fechaPago]);

  const handleLookupLiveMarket = async () => {
    setLoadingMercado(true);
    setMercadoStatusMsg('');
    try {
      const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(fechaPago) ? fechaPago : undefined;
      const res = await fetchMarketParallelRate(targetDate, true);
      if (res && res.rate > 0) {
        setTasaAltaStr(res.rate.toFixed(2));
        if (!etiquetaTasaAlta.trim()) {
          setEtiquetaTasaAlta('tasa más alta del mercado');
        }
        setMercadoStatusMsg(
          `Referencia de mercado (${res.effectiveDate}): ${res.rate.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} Bs./$ (editable)`
        );
      } else {
        setMercadoStatusMsg('No se pudo consultar en línea; ingresa la tasa de mayor valor manualmente.');
      }
    } finally {
      setLoadingMercado(false);
    }
  };

  const handleApplyAmount = (targetAmount: number, label: string, targetMoneda: 'USD' | 'VES' = 'USD') => {
    if (!ajusteObjeto || targetAmount <= 0) return;
    onApplyToDocument({
      montoUsd: targetAmount,
      moneda: targetMoneda,
      tasaBcvReferencia: tasaBcvReferencia > 0 ? tasaBcvReferencia : undefined,
      notaTexto: calculo.notaSugerida,
      fechaPago,
      ajuste: ajusteObjeto,
    });
    const amountTxt = targetMoneda === 'VES'
      ? `Bs. ${formatMoneyEs(targetAmount)}`
      : `$ ${formatMoneyEs(targetAmount)} USD`;
    setAppliedNotice(`Aplicado (${label}): ${amountTxt} + nota al documento.`);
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
              <span>Ajuste por Diferencial Cambiario (BCV vs. Tasa de Mayor Valor)</span>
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
                  title="Volver a consultar tasa oficial BCV de esa fecha"
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer disabled:opacity-60 shrink-0"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${loadingBcvFecha ? 'animate-spin' : ''}`} />
                  <span>{loadingBcvFecha ? 'Consultando BCV...' : 'Actualizar BCV'}</span>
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
                Monto pactado en $ USD <span className="text-red-600">*</span>
              </label>
              <input
                type="text"
                placeholder="ej: 500.00"
                value={montoPactadoUsdStr}
                onChange={(e) => setMontoPactadoUsdStr(e.target.value)}
                className={`w-full px-3.5 py-2.5 bg-white rounded-xl border text-xs font-bold font-mono text-slate-900 outline-none transition-all ${
                  hasAnyInput && montoPactadoManual <= 0
                    ? 'border-red-400 focus:border-red-500 ring-2 ring-red-500/15'
                    : 'border-slate-200 focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20'
                }`}
              />
              {hasAnyInput && montoPactadoManual <= 0 && (
                <p className="text-[10px] text-red-700 font-bold mt-1">
                  Obligatorio: indica el monto acordado en $ para continuar.
                </p>
              )}
            </div>

            <div>
              <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
                <label className="text-[11px] font-bold text-slate-700">Tasa más alta del mercado (Bs./$) *</label>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={handleLookupLiveMarket}
                    disabled={loadingMercado}
                    className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap"
                  >
                    <RefreshCw className={`w-2.5 h-2.5 ${loadingMercado ? 'animate-spin' : ''}`} />
                    <span>Ref. mercado</span>
                  </button>
                  <a
                    href="https://p2p.binance.com/es/trade/all-payments/USDT?fiat=VES"
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-800 hover:underline whitespace-nowrap"
                    title="Abrir referencia de cotización de mercado en vivo"
                  >
                    <span>Cotización P2P</span>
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
              {mercadoStatusMsg && <p className="text-[10px] text-amber-800 font-semibold mt-1">{mercadoStatusMsg}</p>}
            </div>

            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Referencia usada en nota</label>
              <input
                type="text"
                placeholder="tasa más alta del mercado"
                value={etiquetaTasaAlta}
                onChange={(e) => setEtiquetaTasaAlta(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-800 outline-none focus:border-amber-500"
              />
              <p className="text-[10px] text-slate-500 mt-1">
                Ej: &ldquo;tasa de mayor valor&rdquo; o &ldquo;tasa más alta del mercado&rdquo;.
              </p>
            </div>
          </div>

          {activo && hasAnyInput && montoPactadoManual <= 0 && (
            <div className="p-3 rounded-xl bg-red-50 border border-red-200 text-xs font-semibold text-red-800">
              Obligatorio: ingresa el <strong>Monto pactado en $ USD</strong> (ej: 500) para calcular el valor real y poder aplicar o emitir el documento.
            </div>
          )}

          {montoBolivaresPagado > 0 && tasaMercadoAlta > 0 && montoPactadoManual > 0 && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                  <span className="text-[10px] font-bold uppercase text-slate-500 block">Monto Pactado</span>
                  <span className="text-sm font-black text-slate-900 tabular-nums">$ {formatMoneyEs(calculo.montoPactadoUsd)}</span>
                </div>
                <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
                  <span className="text-[10px] font-bold uppercase text-blue-700 block">Valor Real (Mayor Valor)</span>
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
                  <>
                    <button
                      type="button"
                      onClick={() => handleApplyAmount(calculo.montoRealUsd, 'Valor Real USD', 'USD')}
                      className="px-4 py-2 rounded-xl bg-slate-900 hover:bg-slate-800 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>Aplicar Valor Real en USD ($ {formatMoneyEs(calculo.montoRealUsd)})</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleApplyAmount(montoBolivaresPagado, 'Pago en Bs.', 'VES')}
                      className="px-3.5 py-2 rounded-xl bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-900 text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors"
                    >
                      <ArrowRightLeft className="w-3.5 h-3.5" />
                      <span>O dejar Recibo en Bs. (Bs. {formatMoneyEs(montoBolivaresPagado)})</span>
                    </button>
                  </>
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
