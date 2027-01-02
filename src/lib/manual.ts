import type { Side } from './types';

export type ManualStatus = 'open' | 'settled';
export interface ManualTrade {
  id: number;
  side: Side;
  stakeUsd: number;
  entryPrice: number;
  exitPrice?: number;
  openedAt: number;
  expiresAt: number;
  settledAt?: number;
  pnlUsd?: number;
  status: ManualStatus;
}
export interface ManualBook {
  balanceUsd: number;
  nextId: number;
  trades: ManualTrade[];
}
export const MANUAL_START_BALANCE_USD = 1000;
const STORAGE_KEY = 'sol-scalper.manual-book.v1';
const BPS = 10_000;
const DURATIONS = [15, 30, 60, 180, 300];

export function emptyManualBook(): ManualBook {
  return { balanceUsd: MANUAL_START_BALANCE_USD, nextId: 1, trades: [] };
}

function validTrade(value: unknown): value is ManualTrade {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  return Number.isSafeInteger(t.id) && Number(t.id) > 0
    && (t.side === 'buy' || t.side === 'sell')
    && typeof t.stakeUsd === 'number' && Number.isFinite(t.stakeUsd) && t.stakeUsd > 0
    && typeof t.entryPrice === 'number' && Number.isFinite(t.entryPrice) && t.entryPrice > 0
    && typeof t.openedAt === 'number' && Number.isFinite(t.openedAt) && t.openedAt >= 0
    && typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt) && t.expiresAt > t.openedAt
    && (t.status === 'open' || t.status === 'settled')
    && (t.exitPrice === undefined || (typeof t.exitPrice === 'number' && Number.isFinite(t.exitPrice) && t.exitPrice > 0))
    && (t.settledAt === undefined || (typeof t.settledAt === 'number' && Number.isFinite(t.settledAt)))
    && (t.pnlUsd === undefined || (typeof t.pnlUsd === 'number' && Number.isFinite(t.pnlUsd)));
}

export function loadManualBook(storage?: Storage): ManualBook {
  try {
    const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
    const raw = target?.getItem(STORAGE_KEY);
    if (!raw) return emptyManualBook();
    const value: unknown = JSON.parse(raw);
    if (!value || typeof value !== 'object') return emptyManualBook();
    const b = value as Record<string, unknown>;
    if (typeof b.balanceUsd !== 'number' || !Number.isFinite(b.balanceUsd) || b.balanceUsd < 0
      || !Number.isSafeInteger(b.nextId) || Number(b.nextId) < 1
      || !Array.isArray(b.trades) || b.trades.length > 400 || !b.trades.every(validTrade)) return emptyManualBook();
    const trades = b.trades as ManualTrade[];
    if (new Set(trades.map(t => t.id)).size !== trades.length
      || trades.some(t => t.id >= Number(b.nextId))) return emptyManualBook();
    const reserved = trades.filter(t => t.status === 'open').reduce((sum, t) => sum + t.stakeUsd, 0);
    if (reserved + Number(b.balanceUsd) > MANUAL_START_BALANCE_USD + 1e-6) return emptyManualBook();
    return { balanceUsd: Number(b.balanceUsd), nextId: Number(b.nextId), trades };
  } catch {
    return emptyManualBook();
  }
}

export function saveManualBook(book: ManualBook, storage?: Storage): void {
  try {
    const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
    target?.setItem(STORAGE_KEY, JSON.stringify(book));
  } catch {
    // Browser storage failure must not interrupt the market feed.
  }
}

export function clearManualBook(storage?: Storage): void {
  try {
    const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
    target?.removeItem(STORAGE_KEY);
  } catch {
    // Reset remains available if browser storage is blocked.
  }
}

export function openManualTrade(
  book: ManualBook,
  side: Side,
  stakeUsd: number,
  durationSec: number,
  price: number,
  now: number,
  feeBps: number,
  slippageBps: number,
  maxOpenStakeUsd: number,
): ManualBook {
  if (!DURATIONS.includes(durationSec) || !Number.isFinite(stakeUsd) || stakeUsd < 5 || stakeUsd > 200
    || !Number.isFinite(price) || price <= 0 || !Number.isFinite(now) || now < 0
    || !Number.isFinite(feeBps) || feeBps < 0 || feeBps >= BPS
    || !Number.isFinite(slippageBps) || slippageBps < 0 || slippageBps >= BPS
    || !Number.isFinite(maxOpenStakeUsd) || maxOpenStakeUsd <= 0
    || stakeUsd > book.balanceUsd) return book;
  const openStake = book.trades.filter(t => t.status === 'open').reduce((sum, t) => sum + t.stakeUsd, 0);
  if (openStake + stakeUsd > maxOpenStakeUsd) return book;
  const entryPrice = price * (side === 'buy' ? 1 + slippageBps / BPS : 1 - slippageBps / BPS);
  if (!Number.isFinite(entryPrice) || entryPrice <= 0) return book;
  const trade: ManualTrade = {
    id: book.nextId,
    side,
    stakeUsd,
    entryPrice,
    openedAt: now,
    expiresAt: now + durationSec * 1000,
    status: 'open',
  };
  return { balanceUsd: book.balanceUsd - stakeUsd, nextId: book.nextId + 1, trades: [trade, ...book.trades].slice(0, 400) };
}

export function estimateManualPnl(
  trade: ManualTrade,
  price: number,
  feeBps: number,
  slippageBps: number,
): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const exitPrice = price * (trade.side === 'buy' ? 1 - slippageBps / BPS : 1 + slippageBps / BPS);
  const move = trade.side === 'buy'
    ? (exitPrice - trade.entryPrice) / trade.entryPrice
    : (trade.entryPrice - exitPrice) / trade.entryPrice;
  const costs = (2 * feeBps) / BPS;
  return Math.max(-trade.stakeUsd, trade.stakeUsd * (move - costs));
}

export function settleExpiredManualTrades(
  book: ManualBook,
  price: number,
  now: number,
  feeBps: number,
  slippageBps: number,
): ManualBook {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(now)) return book;
  let balanceUsd = book.balanceUsd;
  let changed = false;
  const trades = book.trades.map(trade => {
    if (trade.status !== 'open' || now < trade.expiresAt) return trade;
    const pnlUsd = estimateManualPnl(trade, price, feeBps, slippageBps);
    balanceUsd += trade.stakeUsd + pnlUsd;
    changed = true;
    return { ...trade, status: 'settled' as const, exitPrice: price, settledAt: now, pnlUsd };
  });
  return changed ? { ...book, balanceUsd, trades } : book;
}
