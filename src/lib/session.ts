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
  return booleans.every((key) => typeof value[key] === 'boolean')
    && numbers.every((key) => finite(value[key]))
    && (value.candleSec === 30 || value.candleSec === 60)
    && value.confirmCandles >= 1 && value.gridLevels >= 1
    && value.gridStepBps > 0 && value.orderUsd > 0 && value.maxPositionUsd > 0
    && value.feeBps >= 0 && value.feeBps < 10_000
    && value.slippageBps >= 0 && value.slippageBps < 10_000
    && value.cooldownCandles >= 0 && value.dailyLossLimitUsd >= 0 && value.staleFeedMs >= 0;
}
function isCandle(value: unknown): value is Candle {
  return isRecord(value) && finite(value.ts) && finite(value.open) && value.open > 0
    && finite(value.high) && value.high > 0 && finite(value.low) && value.low > 0
    && finite(value.close) && value.close > 0 && value.high >= value.low;
}
function isTrade(value: unknown): value is Trade {
  return isRecord(value) && Number.isSafeInteger(value.id) && value.id > 0
    && finite(value.ts) && (value.side === 'buy' || value.side === 'sell')
    && finite(value.price) && value.price > 0 && nonNegative(value.sol)
    && nonNegative(value.usd) && nonNegative(value.feeUsd)
    && typeof value.reason === 'string'
    && (value.pnlUsd === undefined || finite(value.pnlUsd));
}
function isGridLine(value: unknown): value is GridLine {
  return isRecord(value) && finite(value.price) && value.price > 0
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
    || !nonNegative(venue.feesUsd) || !Number.isSafeInteger(venue.nextId) || venue.nextId < 1
    || !['wins', 'losses', 'gridTrades', 'scalpTrades'].every((key) => Number.isSafeInteger(venue[key]) && (venue[key] as number) >= 0)) return false;
  if (!Array.isArray(venue.trades) || venue.trades.length > 400 || !venue.trades.every(isTrade)) return false;
  if (!finite(venue.startUsd) || venue.startUsd !== startUsd || startUsd <= 0) return false;
  if (value.gridLotsSol < 0 || value.gridLotsCostUsd < 0 || value.gridLotsSol > venue.sol + 1e-7) return false;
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

    const engine = new TradingEngine(parsed.cfg, parsed.startUsd);
    const savedEngine = parsed.engine;
    const savedVenue = savedEngine.venue as RecordValue;
    const engineFields = { ...savedEngine };
    delete engineFields.venue;
    Object.assign(engine, engineFields);
    Object.assign(engine.venue, savedVenue);
    // The config is authoritative at the session boundary.
    engine.setConfig(parsed.cfg);
    return { engine, cfg: parsed.cfg, running: parsed.running };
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
