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
  return (n('candleSec') === 30 || n('candleSec') === 60)
    && n('confirmCandles') >= 1 && n('gridLevels') >= 1
    && n('gridStepBps') > 0 && n('orderUsd') > 0 && n('maxPositionUsd') > 0
    && n('feeBps') >= 0 && n('feeBps') < 10_000
    && n('slippageBps') >= 0 && n('slippageBps') < 10_000
    && n('cooldownCandles') >= 0 && n('dailyLossLimitUsd') >= 0 && n('staleFeedMs') >= 0;
}
function isCandle(value: unknown): value is Candle {
  if (!isRecord(value) || !finite(value.ts) || !finite(value.open) || !finite(value.high)
    || !finite(value.low) || !finite(value.close)) return false;
  const open = value.open as number, high = value.high as number;
  const low = value.low as number, close = value.close as number;
  return open > 0 && high > 0 && low > 0 && close > 0 && high >= low;
}
function isTrade(value: unknown): value is Trade {
  if (!isRecord(value) || !Number.isSafeInteger(value.id) || !finite(value.ts)
    || (value.side !== 'buy' && value.side !== 'sell') || !finite(value.price)
    || !nonNegative(value.sol) || !nonNegative(value.usd) || !nonNegative(value.feeUsd)
    || typeof value.reason !== 'string' || (value.pnlUsd !== undefined && !finite(value.pnlUsd))) return false;
  return (value.id as number) > 0 && (value.price as number) > 0;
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
    || !nonNegative(venue.feesUsd) || !Number.isSafeInteger(venue.nextId) || (venue.nextId as number) < 1
    || !['wins', 'losses', 'gridTrades', 'scalpTrades'].every((key) => Number.isSafeInteger(venue[key]) && (venue[key] as number) >= 0)) return false;
  if (!Array.isArray(venue.trades) || venue.trades.length > 400 || !venue.trades.every(isTrade)) return false;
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
