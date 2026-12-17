import { useEffect, useMemo, useRef, useState } from 'react';
import { ArrowRightLeft, Calculator, CheckCircle2, ExternalLink, RefreshCw, X } from 'lucide-react';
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
  isOpen?: boolean;
  onClose?: () => void;
  defaultDate?: string;
  defaultMoneda?: 'USD' | 'VES';
  defaultMonto?: string;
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
  isOpen = true,
  onClose,
  defaultDate,
  defaultMoneda,
  defaultMonto,
  onChange,
  onValidationErrorChange,
  onApplyToDocument,
}: AjusteTasaCambiariaCardProps) {
  const [manualFechaPago, setManualFechaPago] = useState(defaultDate || new Date().toISOString().split('T')[0]);
  const [manualMontoBsStr, setManualMontoBsStr] = useState('');
  const [tasaBcvReferencia, setTasaBcvReferencia] = useState(0);
  const [montoPactadoUsdStr, setMontoPactadoUsdStr] = useState('');
  const [tasaAltaStr, setTasaAltaStr] = useState('');
  const [loadingMercado, setLoadingMercado] = useState(false);
  const [mercadoStatusMsg, setMercadoStatusMsg] = useState('');
  const [appliedNotice, setAppliedNotice] = useState('');
  const userEditedRateRef = useRef(false);
  const lastAutoRateDateRef = useRef('');

  const fechaPago = defaultDate || manualFechaPago;
  const parentBsValue = defaultMoneda === 'VES' ? parseNumericInput(defaultMonto) : 0;
  const usingParentBs = parentBsValue > 0;
  const montoBolivaresPagado = usingParentBs ? parentBsValue : parseNumericInput(manualMontoBsStr);
  const montoPactadoManual = parseNumericInput(montoPactadoUsdStr);
  const tasaMercadoAlta = parseNumericInput(tasaAltaStr);

  // Consultar tasa de mercado y referencia BCV en segundo plano al abrir o cambiar la fecha
  useEffect(() => {
    if (!isOpen) return;
    if (!/^\d{4}-\d{2}-\d{2}$/.test(fechaPago)) return;
    const year = Number(fechaPago.slice(0, 4));
    if (year < 2020 || year > 2035) return;

    let cancelled = false;
    const timer = setTimeout(async () => {
      try {
        const bcvRes = await fetchOfficialBcvByDate(fechaPago, false);
        if (!cancelled && bcvRes?.rate) {
          setTasaBcvReferencia(bcvRes.rate);
        }
      } catch {
        // BCV es solo referencia secundaria
      }

      if (userEditedRateRef.current && lastAutoRateDateRef.current === fechaPago) {
        return;
      }

      setLoadingMercado(true);
      try {
        const res = await fetchMarketParallelRate(fechaPago, false);
        if (cancelled) return;
        if (res && res.rate > 0 && !userEditedRateRef.current) {
          lastAutoRateDateRef.current = fechaPago;
          setTasaAltaStr(res.rate.toFixed(2));
          setMercadoStatusMsg(
            `Tasa paralela del ${res.effectiveDate}: ${formatMoneyEs(res.rate)} Bs./$`
          );
        }
      } finally {
        if (!cancelled) setLoadingMercado(false);
      }
    }, 180);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [isOpen, fechaPago]);

  const handleLookupLiveMarket = async () => {
    setLoadingMercado(true);
    setMercadoStatusMsg('');
    userEditedRateRef.current = false;
    try {
      const targetDate = /^\d{4}-\d{2}-\d{2}$/.test(fechaPago) ? fechaPago : undefined;
      const res = await fetchMarketParallelRate(targetDate, true);
      if (res && res.rate > 0) {
        lastAutoRateDateRef.current = fechaPago;
        setTasaAltaStr(res.rate.toFixed(2));
        setMercadoStatusMsg(
          `Tasa del ${res.effectiveDate}: ${formatMoneyEs(res.rate)} Bs./$`
        );
      } else {
        setMercadoStatusMsg('No se pudo consultar; escribe la tasa manualmente.');
      }
    } finally {
      setLoadingMercado(false);
    }
  };

  const calculo = useMemo(() => {
    return calcularDiferencialCambiario({
      montoBolivaresPagado,
      tasaBcvReferencia,
      tasaMercadoAlta,
      montoPactadoUsdManual: montoPactadoManual > 0 ? montoPactadoManual : undefined,
      etiquetaTasaAlta: 'tasa más alta del mercado',
      fechaPago,
    });
  }, [montoBolivaresPagado, tasaBcvReferencia, tasaMercadoAlta, montoPactadoManual, fechaPago]);

  const ajusteObjeto: AjusteTasaCambiaria | undefined = useMemo(() => {
    if (!isOpen || montoBolivaresPagado <= 0 || tasaMercadoAlta <= 0 || montoPactadoManual <= 0) {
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
      etiquetaTasaAlta: 'tasa más alta del mercado',
      notaDiferencia: calculo.notaSugerida,
    };
  }, [isOpen, fechaPago, montoBolivaresPagado, tasaBcvReferencia, tasaMercadoAlta, montoPactadoManual, calculo]);

  const hasUserInputs = Boolean(
    montoPactadoUsdStr.trim() || (!usingParentBs && manualMontoBsStr.trim())
  );

  const validationError = useMemo(() => {
    if (!isOpen || !hasUserInputs) return null;
    if (montoBolivaresPagado <= 0) {
      return 'Ingresa cuántos Bolívares pagó el cliente (o cierra la calculadora de diferencia).';
    }
    if (montoPactadoManual <= 0) {
      return 'Indica cuánto debía pagar en $ USD (ej: 500) para calcular la diferencia.';
    }
    if (tasaMercadoAlta <= 0) {
      return 'Ingresa la tasa de cambio (Bs./$) para calcular la diferencia.';
    }
    return null;
  }, [isOpen, hasUserInputs, montoBolivaresPagado, montoPactadoManual, tasaMercadoAlta]);

  useEffect(() => {
    onChange(ajusteObjeto);
  }, [ajusteObjeto, onChange]);

  useEffect(() => {
    onValidationErrorChange?.(validationError);
  }, [validationError, onValidationErrorChange]);

  // Limpiar si el componente se desmonta al cerrarse
  useEffect(() => {
    return () => {
      onChange(undefined);
      onValidationErrorChange?.(null);
    };
  }, [onChange, onValidationErrorChange]);

  const handleApplyToDoc = (targetAmount: number, targetMoneda: 'USD' | 'VES', msg: string) => {
    if (!ajusteObjeto || targetAmount <= 0) return;
    onApplyToDocument({
      montoUsd: targetAmount,
      moneda: targetMoneda,
      tasaBcvReferencia: tasaBcvReferencia > 0 ? tasaBcvReferencia : undefined,
      notaTexto: calculo.notaSugerida,
      fechaPago,
      ajuste: ajusteObjeto,
    });
    setAppliedNotice(msg);
    setTimeout(() => setAppliedNotice(''), 3500);
  };

  if (!isOpen) return null;

  return (
    <div className="rounded-2xl border border-amber-300/90 bg-amber-50/50 overflow-hidden">
      {/* Encabezado simple */}
      <div className="px-4 py-3 flex items-center justify-between gap-2 bg-amber-50 border-b border-amber-200/80">
        <div className="flex items-center gap-2.5 min-w-0">
          <span className="w-7 h-7 rounded-xl bg-amber-100 border border-amber-300 text-amber-800 flex items-center justify-center shrink-0">
            <Calculator className="w-4 h-4" />
          </span>
          <div className="min-w-0">
            <p className="text-xs font-black text-slate-900">
              ¿Faltó una diferencia por la tasa?
            </p>
            <p className="text-[11px] text-slate-600 font-medium truncate">
              {usingParentBs
                ? `Calculando con los Bs. ${formatMoneyEs(montoBolivaresPagado)} recibidos el ${fechaPago}`
                : 'Compara lo que pagó en Bs. contra el monto en $ que debía pagar.'}
            </p>
          </div>
        </div>

        {onClose && (
          <button
            type="button"
            onClick={onClose}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-white hover:bg-rose-50 text-slate-600 hover:text-rose-700 border border-slate-200 text-[11px] font-bold cursor-pointer shrink-0"
            title="Quitar cálculo de diferencia"
          >
            <X className="w-3.5 h-3.5" />
            <span>Quitar</span>
          </button>
        )}
      </div>

      {/* Solo los campos necesarios */}
      <div className="p-4 bg-white/90 space-y-3.5">
        <div className={`grid grid-cols-1 gap-3.5 ${usingParentBs ? 'sm:grid-cols-2' : 'sm:grid-cols-3'}`}>
          {!usingParentBs && (
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">
                ¿Cuántos Bs. pagó? *
              </label>
              <input
                type="text"
                placeholder="ej: 502520"
                value={manualMontoBsStr}
                onChange={(e) => setManualMontoBsStr(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-bold font-mono text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>
          )}

          {!defaultDate && (
            <div>
              <label className="text-[11px] font-bold text-slate-700 block mb-1">Fecha del pago *</label>
              <input
                type="date"
                value={manualFechaPago}
                onChange={(e) => setManualFechaPago(e.target.value)}
                className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-semibold text-slate-900 outline-none focus:border-amber-500"
              />
            </div>
          )}

          <div>
            <label className="text-[11px] font-bold text-slate-700 block mb-1">
              ¿Cuánto debía pagar en $? <span className="text-red-600">*</span>
            </label>
            <div className="relative">
              <span className="absolute left-3.5 top-1/2 -translate-y-1/2 text-xs font-black text-slate-500">$</span>
              <input
                type="text"
                placeholder="ej: 500"
                value={montoPactadoUsdStr}
                onChange={(e) => setMontoPactadoUsdStr(e.target.value)}
                className="w-full pl-8 pr-3.5 py-2.5 bg-white rounded-xl border border-slate-200 text-xs font-black font-mono text-slate-900 outline-none focus:border-amber-500 focus:ring-2 focus:ring-amber-500/20"
              />
            </div>
          </div>

          <div>
            <div className="flex items-center justify-between gap-2 mb-1 flex-wrap">
              <label className="text-[11px] font-bold text-slate-700">Tasa acordada (Bs./$) *</label>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleLookupLiveMarket}
                  disabled={loadingMercado}
                  className="inline-flex items-center gap-1 text-[10px] font-bold text-blue-700 hover:text-blue-900 cursor-pointer whitespace-nowrap"
                >
                  <RefreshCw className={`w-2.5 h-2.5 ${loadingMercado ? 'animate-spin' : ''}`} />
                  <span>{loadingMercado ? 'Buscando...' : 'Actualizar tasa'}</span>
                </button>
                <a
                  href="https://p2p.binance.com/es/trade/all-payments/USDT?fiat=VES"
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-0.5 text-[10px] font-bold text-amber-800 hover:underline whitespace-nowrap"
                >
                  <span>P2P</span>
                  <ExternalLink className="w-2.5 h-2.5" />
                </a>
              </div>
            </div>
            <input
              type="text"
              placeholder="ej: 1061.36"
              value={tasaAltaStr}
              onChange={(e) => {
                userEditedRateRef.current = true;
                setTasaAltaStr(e.target.value);
              }}
              className="w-full px-3.5 py-2.5 bg-white rounded-xl border border-amber-300 text-xs font-bold font-mono text-slate-900 outline-none focus:border-amber-600 focus:ring-2 focus:ring-amber-500/20"
            />
            {mercadoStatusMsg && (
              <p className="text-[10px] text-amber-800 font-semibold mt-1">{mercadoStatusMsg}</p>
            )}
          </div>
        </div>

        {montoBolivaresPagado > 0 && tasaMercadoAlta > 0 && montoPactadoManual > 0 && (
          <div className="space-y-3 pt-1">
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <div className="p-2.5 rounded-xl bg-slate-50 border border-slate-200">
                <span className="text-[10px] font-bold uppercase text-slate-500 block">Debía Pagar</span>
                <span className="text-sm font-black text-slate-900 tabular-nums">$ {formatMoneyEs(calculo.montoPactadoUsd)}</span>
              </div>
              <div className="p-2.5 rounded-xl bg-blue-50 border border-blue-200">
                <span className="text-[10px] font-bold uppercase text-blue-700 block">Acredita en Reales</span>
                <span className="text-sm font-black text-blue-900 tabular-nums">$ {formatMoneyEs(calculo.montoRealUsd)} USD</span>
              </div>
              <div className={`p-2.5 rounded-xl border ${calculo.diferenciaPendienteUsd > 0 ? 'bg-amber-100/75 border-amber-300' : 'bg-emerald-50 border-emerald-200'}`}>
                <span className={`text-[10px] font-bold uppercase block ${calculo.diferenciaPendienteUsd > 0 ? 'text-amber-900' : 'text-emerald-800'}`}>
                  {calculo.diferenciaPendienteUsd > 0 ? 'Faltó por Pagar' : 'Saldo Pendiente'}
                </span>
                <span className={`text-sm font-black tabular-nums ${calculo.diferenciaPendienteUsd > 0 ? 'text-amber-950' : 'text-emerald-900'}`}>
                  $ {formatMoneyEs(calculo.diferenciaPendienteUsd)} USD
                </span>
              </div>
            </div>

            {mode === 'recibo' ? (
              <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-emerald-50/80 border border-emerald-200 text-xs text-emerald-950">
                <span className="inline-flex items-center gap-1.5 font-semibold">
                  <CheckCircle2 className="w-4 h-4 text-emerald-700 shrink-0" />
                  <span>
                    {calculo.diferenciaPendienteUsd > 0
                      ? `Listo: se incluirá automáticamente el saldo pendiente de $ ${formatMoneyEs(calculo.diferenciaPendienteUsd)} USD en el PDF.`
                      : 'Listo: el pago cubre el monto acordado a esa tasa.'}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() =>
                    handleApplyToDoc(
                      montoBolivaresPagado,
                      'VES',
                      'Nota copiada para editar abajo.'
                    )
                  }
                  className="text-[11px] font-bold text-blue-700 hover:underline cursor-pointer shrink-0"
                >
                  Editar nota en Paso 3
                </button>
              </div>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                {calculo.diferenciaPendienteUsd > 0 && (
                  <button
                    type="button"
                    onClick={() =>
                      handleApplyToDoc(
                        calculo.diferenciaPendienteUsd,
                        'USD',
                        `Aplicada diferencia de $ ${formatMoneyEs(calculo.diferenciaPendienteUsd)} USD.`
                      )
                    }
                    className="px-4 py-2 rounded-xl bg-amber-600 hover:bg-amber-700 text-white text-xs font-extrabold inline-flex items-center gap-1.5 cursor-pointer transition-colors shadow-sm"
                  >
                    <ArrowRightLeft className="w-3.5 h-3.5" />
                    <span>Cobrar estos $ {formatMoneyEs(calculo.diferenciaPendienteUsd)} en esta requisición</span>
                  </button>
                )}
              </div>
            )}

            {appliedNotice && (
              <span className="inline-flex items-center gap-1 text-xs font-bold text-emerald-700">
                <CheckCircle2 className="w-4 h-4" />
                <span>{appliedNotice}</span>
              </span>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
