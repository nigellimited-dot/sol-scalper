import { TradingEngine } from './engine';
import type { Config, Stats } from './types';

const API = 'https://api.geckoterminal.com/api/v2';
const WSOL = 'So11111111111111111111111111111111111111112';
const BAR_SECONDS = 60;
const MAX_PAGE = 1000;

export interface HistoricalCandle {
  timestamp: number;
  open: number;
  high: number;
  low: number;
  close: number;
  volume: number;
}

export interface HistoricalBacktestResult {
  stats: Stats;
  startPrice: number;
  finalPrice: number;
  minutes: number;
  requestedMinutes: number;
  coverageMinutes: number;
  missingIntervals: number;
  bars: number;
  poolAddress: string;
  source: 'GeckoTerminal';
  resolutionSeconds: 60;
  executionModel: 'open-close-only';
}

/** Fetch completed one-minute SOL-denominated pool candles from GeckoTerminal. */
export async function fetchHistoricalCandles(
  poolAddress: string,
  minutes: number,
  nowMs = Date.now(),
): Promise<HistoricalCandle[]> {
  const pool = poolAddress.trim();
  if (!pool || !/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(pool)) {
    throw new Error('A valid Solana pool address is required for historical replay');
  }
  if (!Number.isInteger(minutes) || minutes < 30 || minutes > 1440) {
    throw new Error('Historical replay window must be between 30 and 1440 minutes');
  }

  const nowSec = Math.floor(nowMs / 1000);
  const completeBefore = Math.floor(nowSec / BAR_SECONDS) * BAR_SECONDS;
  const collected = new Map<number, HistoricalCandle>();
  let before = nowSec;
  let pages = 0;

  while (collected.size < minutes && pages < 3) {
    const limit = Math.min(MAX_PAGE, minutes - collected.size + 2);
    const url = new URL(`${API}/networks/solana/pools/${encodeURIComponent(pool)}/ohlcv/minute`);
    url.searchParams.set('aggregate', '1');
    url.searchParams.set('limit', String(limit));
    url.searchParams.set('currency', 'usd');
    url.searchParams.set('token', WSOL);
    url.searchParams.set('before_timestamp', String(before));

    let response: Response;
    try {
      response = await fetch(url.toString(), {
        headers: { accept: 'application/json;version=20230203' },
        signal: AbortSignal.timeout(12_000),
      });
    } catch (error) {
      if (error instanceof Error && error.name === 'TimeoutError') {
        throw new Error('Historical DEX request timed out after 12 seconds');
      }
      throw error;
    }
    if (!response.ok) throw new Error(`Historical DEX API returned HTTP ${response.status}`);

    const payload: unknown = await response.json();
    const rows = (payload as { data?: { attributes?: { ohlcv_list?: unknown } } } | null)?.data?.attributes?.ohlcv_list;
    if (!Array.isArray(rows)) throw new Error('Historical DEX API returned an invalid OHLCV list');

    let oldest = before;
    for (const row of rows) {
      if (!Array.isArray(row) || row.length < 6) continue;
      const [timestamp, open, high, low, close, volume] = row.map(Number);
      if (![timestamp, open, high, low, close, volume].every(Number.isFinite)) continue;
      if (timestamp <= 0 || timestamp >= completeBefore || timestamp >= before || open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0) continue;
      if (high < Math.max(open, close, low) || low > Math.min(open, close, high)) continue;
      collected.set(timestamp, { timestamp, open, high, low, close, volume });
      oldest = Math.min(oldest, timestamp);
    }
    pages += 1;
    if (rows.length === 0 || rows.length < limit || oldest >= before) break;
    before = oldest - 1;
  }

  return [...collected.values()].sort((a, b) => a.timestamp - b.timestamp).slice(-minutes);
}

/**
 * Replays only the observed open and close of each completed minute. The paper
 * engine processes both observations in sequence and fills at the observation
 * that triggers an order. Intraminute highs/lows are never used or inferred.
 */
export function runHistoricalBacktest(cfg: Config, candles: HistoricalCandle[], poolAddress: string, requestedMinutes = candles.length): HistoricalBacktestResult {
  if (cfg.candleSec !== 60) {
    throw new Error('Historical OHLCV replay supports 60-second candles only; 30-second candles need tick data');
  }
  if (candles.length < 30) throw new Error('At least 30 completed one-minute candles are required');
  const ordered = [...candles].sort((a, b) => a.timestamp - b.timestamp);
  const engine = new TradingEngine(cfg, 1000);
  const first = ordered[0];
  engine.start(first.timestamp * 1000, first.open);

  for (let i = 0; i < ordered.length; i += 1) {
    const candle = ordered[i];
    let reanchoredAfterGap = false;
    if (i > 0) {
      const previous = ordered[i - 1];
      // Missing minute bars are an unknown price interval. Re-anchor at the
      // next observed open and discard that first post-gap bar for signals.
      if (candle.timestamp - previous.timestamp > BAR_SECONDS) {
        engine.rebase(candle.timestamp * 1000, candle.open);
        reanchoredAfterGap = true;
      } else {
        engine.onTick(candle.timestamp * 1000, candle.open);
      }
    }
    // The first bar after a gap establishes a fresh reference only; it cannot
    // trigger a strategy order. Resume with the next observed close.
    if (!reanchoredAfterGap) engine.onTick(candle.timestamp * 1000 + 59_000, candle.close);
  }

  const missingIntervals = ordered.slice(1).reduce((count, candle, index) =>
    count + Math.max(0, Math.round((candle.timestamp - ordered[index].timestamp) / BAR_SECONDS) - 1), 0);
  const coverageMinutes = ordered.length > 0
    ? Math.round((ordered[ordered.length - 1].timestamp - first.timestamp) / BAR_SECONDS) + 1
    : 0;

  return {
    stats: engine.stats(),
    startPrice: first.open,
    finalPrice: ordered[ordered.length - 1].close,
    minutes: ordered.length,
    requestedMinutes,
    coverageMinutes,
    missingIntervals,
    bars: ordered.length,
    poolAddress,
    source: 'GeckoTerminal',
    resolutionSeconds: 60,
    executionModel: 'open-close-only',
  };
}
