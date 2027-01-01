import { TradingEngine } from './engine';
import type { Config, Candle, GridLine, Trade } from './types';

const STORAGE_KEY = 'sol-scalper.paper-session.v1';
const VERSION = 1;

type RecordValue = Record<string, unknown>;
export interface RestoredPaperSession {
  engine: TradingEngine;
  cfg: Config;
  running: boolean;
}

function isRecord(value: unknown): value is RecordValue {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}
function finite(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}
function nonNegative(value: unknown): value is number {
  return finite(value) && value >= 0;
}
function isConfig(value: unknown): value is Config {
  if (!isRecord(value)) return false;
  const booleans = ['gridEnabled', 'momentumEnabled'];
  const numbers = ['candleSec', 'moveBps', 'confirmCandles', 'gridLevels', 'gridStepBps',
    'orderUsd', 'maxPositionUsd', 'takeProfitBps', 'stopLossBps', 'cooldownCandles',
    'dailyLossLimitUsd', 'feeBps', 'slippageBps', 'staleFeedMs'];
  if (!booleans.every((key) => typeof value[key] === 'boolean')
    || !numbers.every((key) => finite(value[key]))) return false;
  const n = (key: string) => value[key] as number;
  const integers = ['confirmCandles', 'gridLevels', 'cooldownCandles'];
  return integers.every((key) => Number.isSafeInteger(value[key]))
    && (n('candleSec') === 30 || n('candleSec') === 60)
    && n('moveBps') >= 5 && n('moveBps') <= 120
    && n('confirmCandles') >= 1 && n('confirmCandles') <= 3
    && n('gridLevels') >= 0 && n('gridLevels') <= 12
    && n('gridStepBps') >= 10 && n('gridStepBps') <= 120
    && n('orderUsd') >= 5 && n('orderUsd') <= 200
    && n('maxPositionUsd') >= n('orderUsd') && n('maxPositionUsd') <= 1000
    && n('takeProfitBps') >= 10 && n('takeProfitBps') <= 300
    && n('stopLossBps') >= 20 && n('stopLossBps') <= 500
    && n('feeBps') >= 0 && n('feeBps') <= 100
    && n('slippageBps') >= 0 && n('slippageBps') <= 100
    && n('cooldownCandles') >= 0 && n('cooldownCandles') <= 3
    && n('dailyLossLimitUsd') >= 0 && n('dailyLossLimitUsd') <= 500
    && n('staleFeedMs') >= 0 && n('staleFeedMs') <= 300_000;
}
function isCandle(value: unknown): value is Candle {
  if (!isRecord(value) || !nonNegative(value.ts) || !finite(value.open) || !finite(value.high)
    || !finite(value.low) || !finite(value.close)) return false;
  if (value.bucket !== undefined && (!Number.isSafeInteger(value.bucket) || (value.bucket as number) < 0)) return false;
  const open = value.open as number, high = value.high as number;
  const low = value.low as number, close = value.close as number;
  return open > 0 && high >= Math.max(open, close) && low > 0
    && low <= Math.min(open, close) && close > 0;
}
function isTrade(value: unknown): value is Trade {
  if (!isRecord(value) || !Number.isSafeInteger(value.id) || !nonNegative(value.ts)
    || (value.side !== 'buy' && value.side !== 'sell') || !finite(value.price)
    || !finite(value.sol) || !finite(value.usd) || !nonNegative(value.feeUsd)
    || typeof value.reason !== 'string' || (value.pnlUsd !== undefined && !finite(value.pnlUsd))) return false;
  return (value.id as number) > 0 && (value.price as number) > 0
    && (value.sol as number) > 0 && (value.usd as number) > 0;
}
function isGridLine(value: unknown): value is GridLine {
  return isRecord(value) && finite(value.price) && (value.price as number) > 0
    && (value.side === 'buy' || value.side === 'sell');
}
function validEngineState(value: unknown, cfg: Config, startUsd: number): value is RecordValue {
  if (!isRecord(value) || !isRecord(value.venue)) return false;
  const numeric = ['lastPrice', 'prevPrice', 'maxDdPct', 'peakEquity', 'lastCandleMoveBps',
    'lastTs', 'anchor', 'cooldownLeft', 'dayStartKey', 'dayStartEquity', 'dayPnlUsd',
    'agree', 'gridLotsSol', 'gridLotsCostUsd'];
  if (!numeric.every((key) => finite(value[key]))) return false;
  if (!nonNegative(value.lastPrice) || !nonNegative(value.prevPrice) || !nonNegative(value.maxDdPct)
    || !nonNegative(value.peakEquity) || value.peakEquity === 0 || !nonNegative(value.lastTs)
    || !nonNegative(value.anchor) || !Number.isSafeInteger(value.cooldownLeft)
    || (value.cooldownLeft as number) < 0 || !Number.isSafeInteger(value.dayStartKey)
    || (value.dayStartKey as number) < 0 || !nonNegative(value.dayStartEquity)
    || !Number.isSafeInteger(value.agree) || (value.agree as number) < 0
    || !nonNegative(value.gridLotsSol) || !nonNegative(value.gridLotsCostUsd)) return false;
  if (!['feedStale', 'dayBlocked'].every((key) => typeof value[key] === 'boolean')) return false;
  if (!(value.agreeSide === null || value.agreeSide === 'buy' || value.agreeSide === 'sell')) return false;
  if (!(value.cur === null || isCandle(value.cur))) return false;
  if (!Array.isArray(value.candles) || value.candles.length > 600 || !value.candles.every(isCandle)) return false;
  if (!Array.isArray(value.grid) || value.grid.length > 100 || !value.grid.every(isGridLine)) return false;
  const venue = value.venue;
  const venueNumbers = ['cashUsd', 'sol', 'avgCostUsd', 'feesUsd', 'realizedUsd', 'wins',
    'losses', 'gridTrades', 'scalpTrades', 'mark', 'nextId'];
  if (!venueNumbers.every((key) => finite(venue[key]))) return false;
  if (!nonNegative(venue.cashUsd) || !nonNegative(venue.sol) || !nonNegative(venue.avgCostUsd)
    || !nonNegative(venue.feesUsd) || !nonNegative(venue.realizedUsd) || !nonNegative(venue.mark)
    || !Number.isSafeInteger(venue.nextId) || (venue.nextId as number) < 1
    || !['wins', 'losses', 'gridTrades', 'scalpTrades'].every((key) => Number.isSafeInteger(venue[key]) && (venue[key] as number) >= 0)) return false;
  if (!Array.isArray(venue.trades) || venue.trades.length > 400 || !venue.trades.every(isTrade)) return false;
  const tradeIds = venue.trades.map((trade) => (trade as Trade).id);
  if (new Set(tradeIds).size !== tradeIds.length
    || tradeIds.some((tradeId) => tradeId >= (venue.nextId as number))) return false;
  if (!finite(venue.startUsd) || venue.startUsd !== startUsd || startUsd <= 0) return false;
  if ((value.gridLotsSol as number) < 0 || (value.gridLotsCostUsd as number) < 0
    || (value.gridLotsSol as number) > (venue.sol as number) + 1e-7) return false;
  if (value.cfg && JSON.stringify(value.cfg) !== JSON.stringify(cfg)) return false;
  return true;
}

/** Save only the local paper ledger. Storage failures never interrupt the market loop. */
export function savePaperSession(engine: TradingEngine, running: boolean, storage?: Storage): boolean {
  try {
    const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
    if (!target) return false;
    const rawEngine = engine as unknown as RecordValue;
    const rawVenue = engine.venue as unknown as RecordValue;
    const snapshot = {
      version: VERSION,
      savedAt: Date.now(),
      running,
      cfg: engine.cfg,
      startUsd: engine.startUsd,
      engine: { ...rawEngine, venue: { ...rawVenue } },
    };
    target.setItem(STORAGE_KEY, JSON.stringify(snapshot));
    return true;
  } catch {
    return false;
  }
}

/** Restore a validated session; a bad or old snapshot is ignored without partial mutation. */
export function loadPaperSession(storage?: Storage): RestoredPaperSession | null {
  try {
    const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
    if (!target) return null;
    const raw = target.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed: unknown = JSON.parse(raw);
    if (!isRecord(parsed) || parsed.version !== VERSION || !isConfig(parsed.cfg)
      || !finite(parsed.startUsd) || parsed.startUsd <= 0
      || typeof parsed.running !== 'boolean'
      || !validEngineState(parsed.engine, parsed.cfg, parsed.startUsd)) return null;

    const cfg = parsed.cfg as Config;
    const startUsd = parsed.startUsd as number;
    const engine = new TradingEngine(cfg, startUsd);
    const savedEngine = parsed.engine as RecordValue;
    const savedVenue = savedEngine.venue as RecordValue;
    const engineFields = { ...savedEngine };
    delete engineFields.venue;
    Object.assign(engine, engineFields);
    Object.assign(engine.venue, savedVenue);
    // The config is authoritative at the session boundary.
    engine.setConfig(cfg);
    return { engine, cfg, running: parsed.running as boolean };
  } catch {
    return null;
  }
}

export function clearPaperSession(storage?: Storage): void {
  try {
    const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
    target?.removeItem(STORAGE_KEY);
  } catch {
    // A storage failure must not interrupt a paper reset.
  }
}
