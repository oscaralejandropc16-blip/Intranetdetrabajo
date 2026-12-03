/**
 * Servicio directo en navegador (sin consumir funciones Vercel ni Postgres)
 * para consultar tasa BCV oficial (actual e histórica por fecha), tasa paralelo
 * de referencia y calcular diferencias cambiarias BCV vs. mercado/Binance P2P.
 */

export interface RateLookupResult {
  rate: number;
  effectiveDate: string;
  exactMatch: boolean;
  source: string;
}

export interface CalculoDiferencialInput {
  montoBolivaresPagado: number;
  tasaBcvReferencia: number;
  tasaMercadoAlta: number;
  montoPactadoUsdManual?: number;
  etiquetaTasaAlta?: string;
  fechaPago?: string;
}

export interface CalculoDiferencialResult {
  montoPactadoUsd: number;
  montoRealUsd: number;
  diferenciaPendienteUsd: number;
  diferenciaPendienteBs: number;
  notaSugerida: string;
}

interface HistoricalRateEntry {
  fecha?: string;
  promedio?: number;
}

const memRatesCache = new Map<string, { ts: number; data: any }>();

function getCachedRate<T>(key: string, ttlMs: number): T | null {
  const entry = memRatesCache.get(key);
  if (entry && Date.now() - entry.ts < ttlMs) {
    return entry.data as T;
  }
  return null;
}

function setCachedRate<T>(key: string, data: T): T {
  memRatesCache.set(key, { ts: Date.now(), data });
  return data;
}

function round2(n: number): number {
  if (!Number.isFinite(n)) return 0;
  return Math.round(n * 100) / 100;
}

export function formatMoneyEs(n: number): string {
  return n.toLocaleString('es-VE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function parseNumericInput(raw: string | number | undefined): number {
  if (typeof raw === 'number') return Number.isFinite(raw) ? raw : 0;
  const s = String(raw || '').trim();
  if (!s) return 0;
  // Soportar tanto formato "464.270,50" como "464270.50" o "1,082.80"
  const hasComma = s.includes(',');
  const hasDot = s.includes('.');
  let normalized = s.replace(/\s+/g, '');
  if (hasComma && hasDot) {
    const lastComma = normalized.lastIndexOf(',');
    const lastDot = normalized.lastIndexOf('.');
    if (lastComma > lastDot) {
      normalized = normalized.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = normalized.replace(/,/g, '');
    }
  } else if (hasComma) {
    const parts = normalized.split(',');
    normalized = parts[parts.length - 1].length === 3 && parts.length > 2
      ? normalized.replace(/,/g, '')
      : normalized.replace(',', '.');
  } else if (hasDot) {
    const dotCount = (normalized.match(/\./g) || []).length;
    if (dotCount > 1) {
      normalized = normalized.replace(/\./g, '');
    }
  }
  const num = parseFloat(normalized);
  return Number.isFinite(num) ? num : 0;
}

async function fetchJsonWithTimeout<T>(url: string, timeoutMs = 4500): Promise<T | null> {
  const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
  const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { signal: controller?.signal });
    if (!res.ok) return null;
    return (await res.json()) as T;
  } catch {
    return null;
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function lookupDolarApiSeriesByDate(
  series: 'oficial' | 'paralelo',
  targetDate?: string,
  forceRefresh = false
): Promise<RateLookupResult | null> {
  const cleanDate = (targetDate || '').trim();
  const todayStr = new Date().toISOString().split('T')[0];

  if (!cleanDate || cleanDate >= todayStr) {
    const liveKey = `live:${series}`;
    if (!forceRefresh) {
      const cached = getCachedRate<RateLookupResult>(liveKey, 180000);
      if (cached) return cached;
    }
    const live = await fetchJsonWithTimeout<{ promedio?: number; fechaActualizacion?: string }>(
      `https://ve.dolarapi.com/v1/dolares/${series}`
    );
    const rate = Number(live?.promedio);
    if (Number.isFinite(rate) && rate > 0) {
      const effectiveDate = live?.fechaActualizacion
        ? String(live.fechaActualizacion).slice(0, 10)
        : todayStr;
      return setCachedRate(liveKey, {
        rate,
        effectiveDate,
        exactMatch: true,
        source: `ve.dolarapi.com (${series})`,
      });
    }
    return null;
  }

  const dayKey = `hist:${series}:${cleanDate}`;
  if (!forceRefresh) {
    const cachedDay = getCachedRate<RateLookupResult>(dayKey, 1800000);
    if (cachedDay) return cachedDay;
  }

  const slashDate = cleanDate.replace(/-/g, '/');
  const exactData = await fetchJsonWithTimeout<HistoricalRateEntry>(
    `https://ve.dolarapi.com/v1/historicos/dolares/${series}/${slashDate}`
  );
  const exactRate = Number(exactData?.promedio);
  if (Number.isFinite(exactRate) && exactRate > 0) {
    return setCachedRate(dayKey, {
      rate: exactRate,
      effectiveDate: exactData?.fecha || cleanDate,
      exactMatch: true,
      source: `ve.dolarapi.com (${series} ${cleanDate})`,
    });
  }

  // Fin de semana o feriado: buscar el último día hábil previo en el histórico
  const listKey = `histList:${series}`;
  let histList = !forceRefresh ? getCachedRate<HistoricalRateEntry[]>(listKey, 1800000) : null;
  if (!histList) {
    const fetched = await fetchJsonWithTimeout<HistoricalRateEntry[]>(
      `https://ve.dolarapi.com/v1/historicos/dolares/${series}`,
      6500
    );
    if (Array.isArray(fetched)) {
      histList = setCachedRate(listKey, fetched);
    }
  }

  if (Array.isArray(histList) && histList.length > 0) {
    let best: HistoricalRateEntry | null = null;
    for (const item of histList) {
      if (!item?.fecha || !Number.isFinite(Number(item.promedio)) || Number(item.promedio) <= 0) continue;
      if (item.fecha <= cleanDate && (!best || item.fecha > (best.fecha || ''))) {
        best = item;
      }
    }
    if (best && Number(best.promedio) > 0) {
      return setCachedRate(dayKey, {
        rate: Number(best.promedio),
        effectiveDate: best.fecha || cleanDate,
        exactMatch: best.fecha === cleanDate,
        source: `ve.dolarapi.com (${series} hábil previo)`,
      });
    }
  }

  return null;
}

export async function fetchOfficialBcvByDate(
  targetDate?: string,
  forceRefresh = false
): Promise<RateLookupResult | null> {
  return lookupDolarApiSeriesByDate('oficial', targetDate, forceRefresh);
}

export async function fetchMarketParallelRate(
  targetDate?: string,
  forceRefresh = false
): Promise<RateLookupResult | null> {
  return lookupDolarApiSeriesByDate('paralelo', targetDate, forceRefresh);
}

export function calcularDiferencialCambiario(input: CalculoDiferencialInput): CalculoDiferencialResult {
  const montoBs = Math.max(0, Number(input.montoBolivaresPagado) || 0);
  const tasaBcv = Math.max(0, Number(input.tasaBcvReferencia) || 0);
  const tasaAlta = Math.max(0, Number(input.tasaMercadoAlta) || 0);
  const etiqueta = (input.etiquetaTasaAlta || 'tasa más alta del mercado').trim();
  const referenciaPhrase = /^(la\s+)?tasa\b/i.test(etiqueta) ? etiqueta : `tasa ${etiqueta}`;

  const montoPactadoUsd =
    input.montoPactadoUsdManual && input.montoPactadoUsdManual > 0
      ? round2(input.montoPactadoUsdManual)
      : 0;

  const montoRealUsd = tasaAlta > 0 ? round2(montoBs / tasaAlta) : 0;
  const diferenciaPendienteUsd =
    montoPactadoUsd > 0 ? round2(Math.max(0, montoPactadoUsd - montoRealUsd)) : 0;
  const diferenciaPendienteBs =
    tasaAlta > 0 && diferenciaPendienteUsd > 0 ? round2(diferenciaPendienteUsd * tasaAlta) : 0;

  let notaSugerida = '';
  if (montoBs > 0 && tasaAlta > 0 && montoRealUsd > 0 && montoPactadoUsd > 0) {
    const fechaTxt = input.fechaPago ? ` el ${input.fechaPago.split('-').reverse().join('/')}` : '';
    const bcvNote = tasaBcv > 0 ? `; ref. BCV: ${formatMoneyEs(tasaBcv)} Bs./$` : '';
    const creditoTxt =
      `valor real acreditado según ${referenciaPhrase} de ${formatMoneyEs(tasaAlta)} Bs./$: ` +
      `$${formatMoneyEs(montoRealUsd)} USD sobre $${formatMoneyEs(montoPactadoUsd)} USD pactados${bcvNote}`;

    if (diferenciaPendienteUsd > 0) {
      notaSugerida =
        `Abono recibido en Bs.${fechaTxt}: Bs. ${formatMoneyEs(montoBs)} (${creditoTxt}). ` +
        `El cliente queda adeudando un saldo pendiente por pagar de $${formatMoneyEs(diferenciaPendienteUsd)} USD ` +
        `(aprox. Bs. ${formatMoneyEs(diferenciaPendienteBs)}).`;
    } else {
      notaSugerida =
        `Pago recibido en Bs.${fechaTxt}: Bs. ${formatMoneyEs(montoBs)} (${creditoTxt}). ` +
        `Monto pactado cubierto en su totalidad sin saldo pendiente.`;
    }
  }

  return {
    montoPactadoUsd,
    montoRealUsd,
    diferenciaPendienteUsd,
    diferenciaPendienteBs,
    notaSugerida,
  };
}
