import type { Side } from './types';
export type ManualStatus = 'pending' | 'open' | 'settled' | 'cancelled';
export interface ManualTrade {
  id: number; side: Side; stakeUsd: number; entryPrice: number; limitPrice?: number; durationSec?: number;
  createdAt?: number; exitPrice?: number; openedAt: number; expiresAt: number; settledAt?: number; pnlUsd?: number; status: ManualStatus;
}
export interface ManualBook { balanceUsd: number; nextId: number; trades: ManualTrade[]; }
export const MANUAL_START_BALANCE_USD = 1000;
const STORAGE_KEY = 'sol-scalper.manual-book.v1';
const BPS = 10_000;
const DURATIONS = [15, 30, 60, 180, 300];
export function emptyManualBook(): ManualBook { return { balanceUsd: MANUAL_START_BALANCE_USD, nextId: 1, trades: [] }; }
function validTrade(value: unknown): value is ManualTrade {
  if (!value || typeof value !== 'object') return false;
  const t = value as Record<string, unknown>;
  const statusOk = t.status === 'pending' || t.status === 'open' || t.status === 'settled' || t.status === 'cancelled';
  const durationOk = t.durationSec === undefined || (Number.isInteger(t.durationSec) && DURATIONS.includes(Number(t.durationSec)));
  const timeOk = t.createdAt === undefined || (typeof t.createdAt === 'number' && Number.isFinite(t.createdAt) && t.createdAt >= 0);
  const limitOk = t.limitPrice === undefined || (typeof t.limitPrice === 'number' && Number.isFinite(t.limitPrice) && t.limitPrice > 0);
  return Number.isSafeInteger(t.id) && Number(t.id) > 0 && (t.side === 'buy' || t.side === 'sell')
    && typeof t.stakeUsd === 'number' && Number.isFinite(t.stakeUsd) && t.stakeUsd > 0
    && typeof t.entryPrice === 'number' && Number.isFinite(t.entryPrice) && t.entryPrice >= 0
    && typeof t.openedAt === 'number' && Number.isFinite(t.openedAt) && t.openedAt >= 0
    && typeof t.expiresAt === 'number' && Number.isFinite(t.expiresAt) && t.expiresAt >= 0
    && (t.status === 'pending' ? limitOk && durationOk && timeOk && t.expiresAt === 0
      : t.status === 'open' || t.status === 'settled' ? t.entryPrice > 0 && t.expiresAt > t.openedAt : true)
    && statusOk
    && (t.exitPrice === undefined || (typeof t.exitPrice === 'number' && Number.isFinite(t.exitPrice) && t.exitPrice > 0))
    && (t.settledAt === undefined || (typeof t.settledAt === 'number' && Number.isFinite(t.settledAt)))
    && (t.pnlUsd === undefined || (typeof t.pnlUsd === 'number' && Number.isFinite(t.pnlUsd)));
}
export function loadManualBook(storage?: Storage): ManualBook {
  try {
    const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage);
    const raw = target?.getItem(STORAGE_KEY); if (!raw) return emptyManualBook();
    const value: unknown = JSON.parse(raw); if (!value || typeof value !== 'object') return emptyManualBook();
    const b = value as Record<string, unknown>;
    if (typeof b.balanceUsd !== 'number' || !Number.isFinite(b.balanceUsd) || b.balanceUsd < 0
      || !Number.isSafeInteger(b.nextId) || Number(b.nextId) < 1 || !Array.isArray(b.trades)
      || b.trades.length > 400 || !b.trades.every(validTrade)) return emptyManualBook();
    const trades = b.trades as ManualTrade[];
    if (new Set(trades.map(t => t.id)).size !== trades.length || trades.some(t => t.id >= Number(b.nextId))) return emptyManualBook();
    const reserved = trades.filter(t => t.status === 'open' || t.status === 'pending').reduce((s,t) => s+t.stakeUsd,0);
    if (reserved + Number(b.balanceUsd) > 1_000_000_000) return emptyManualBook();
    return { balanceUsd: Number(b.balanceUsd), nextId: Number(b.nextId), trades };
  } catch { return emptyManualBook(); }
}
export function saveManualBook(book: ManualBook, storage?: Storage): void {
  try { const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage); target?.setItem(STORAGE_KEY, JSON.stringify(book)); } catch { /* storage must not interrupt feed */ }
}
export function clearManualBook(storage?: Storage): void {
  try { const target = storage ?? (typeof window === 'undefined' ? undefined : window.localStorage); target?.removeItem(STORAGE_KEY); } catch { /* reset remains available */ }
}
function validInputs(book: ManualBook, stake: number, duration: number, price: number, now: number, fee: number, slip: number, cap: number): boolean {
  if (!DURATIONS.includes(duration) || !Number.isFinite(stake) || stake < 5 || stake > 200 || !Number.isFinite(price) || price <= 0
    || !Number.isFinite(now) || now < 0 || !Number.isFinite(fee) || fee < 0 || fee >= BPS
    || !Number.isFinite(slip) || slip < 0 || slip >= BPS || !Number.isFinite(cap) || cap <= 0 || stake > book.balanceUsd) return false;
  const reserved = book.trades.filter(t => t.status === 'open' || t.status === 'pending').reduce((s,t) => s+t.stakeUsd,0);
  return reserved + stake <= cap;
}
export function placeManualLimitOrder(book: ManualBook, side: Side, stake: number, duration: number, limit: number, now: number, fee: number, slip: number, cap: number): ManualBook {
  if (!validInputs(book,stake,duration,limit,now,fee,slip,cap)) return book;
  const trade: ManualTrade = { id: book.nextId, side, stakeUsd: stake, entryPrice: 0, limitPrice: limit, durationSec: duration, createdAt: now, openedAt: 0, expiresAt: 0, status: 'pending' };
  return { balanceUsd: book.balanceUsd-stake, nextId: book.nextId+1, trades: [trade,...book.trades].slice(0,400) };
}
export function processManualLimitOrders(book: ManualBook, price: number, now: number, slip: number): ManualBook {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(now) || !Number.isFinite(slip) || slip < 0 || slip >= BPS) return book;
  let changed = false;
  const trades = book.trades.map(t => {
    if (t.status !== 'pending' || !t.limitPrice || !t.durationSec) return t;
    const fill = price * (t.side === 'buy' ? 1+slip/BPS : 1-slip/BPS);
    const ok = t.side === 'buy' ? price <= t.limitPrice && fill <= t.limitPrice : price >= t.limitPrice && fill >= t.limitPrice;
    if (!ok || !Number.isFinite(fill) || fill <= 0) return t;
    changed = true; return { ...t, entryPrice: fill, openedAt: now, expiresAt: now+t.durationSec*1000, status: 'open' as const };
  });
  return changed ? { ...book, trades } : book;
}
export function cancelManualLimitOrder(book: ManualBook, id: number): ManualBook {
  const target = book.trades.find(t => t.id === id && t.status === 'pending'); if (!target) return book;
  return { ...book, balanceUsd: book.balanceUsd+target.stakeUsd, trades: book.trades.map(t => t.id === id ? { ...t, status: 'cancelled' as const } : t) };
}
export function openManualTrade(book: ManualBook, side: Side, stake: number, duration: number, price: number, now: number, fee: number, slip: number, cap: number): ManualBook {
  if (!validInputs(book,stake,duration,price,now,fee,slip,cap)) return book;
  const entry = price*(side === 'buy' ? 1+slip/BPS : 1-slip/BPS); if (!Number.isFinite(entry) || entry <= 0) return book;
  const trade: ManualTrade = { id: book.nextId, side, stakeUsd: stake, entryPrice: entry, openedAt: now, expiresAt: now+duration*1000, durationSec: duration, createdAt: now, status: 'open' };
  return { balanceUsd: book.balanceUsd-stake, nextId: book.nextId+1, trades: [trade,...book.trades].slice(0,400) };
}
export function estimateManualPnl(t: ManualTrade, price: number, fee: number, slip: number): number {
  if (!Number.isFinite(price) || price <= 0) return 0;
  const exit = price*(t.side === 'buy' ? 1-slip/BPS : 1+slip/BPS);
  const move = t.side === 'buy' ? (exit-t.entryPrice)/t.entryPrice : (t.entryPrice-exit)/t.entryPrice;
  return Math.max(-t.stakeUsd,t.stakeUsd*(move-(2*fee)/BPS));
}
export function settleExpiredManualTrades(book: ManualBook, price: number, now: number, fee: number, slip: number): ManualBook {
  if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(now)) return book;
  let balance = book.balanceUsd, changed = false;
  const trades = book.trades.map(t => {
    if (t.status !== 'open' || now < t.expiresAt) return t;
    const pnl = estimateManualPnl(t,price,fee,slip); balance += t.stakeUsd+pnl; changed = true;
    return { ...t, status: 'settled' as const, exitPrice: price, settledAt: now, pnlUsd: pnl };
  });
  return changed ? { ...book, balanceUsd: balance, trades } : book;
}
