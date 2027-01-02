import { describe, expect, it } from 'vitest';
import {
  emptyManualBook,
  estimateManualPnl,
  loadManualBook,
  openManualTrade,
  saveManualBook,
  settleExpiredManualTrades,
  type ManualBook,
} from './manual';

function memoryStorage(): Storage {
  const values = new Map<string, string>();
  return {
    get length() { return values.size; },
    clear: () => values.clear(),
    getItem: (key: string) => values.get(key) ?? null,
    key: (index: number) => [...values.keys()][index] ?? null,
    removeItem: (key: string) => { values.delete(key); },
    setItem: (key: string, value: string) => { values.set(key, String(value)); },
  } as Storage;
}

describe('timed manual paper trades', () => {
  it('opens an explicit long trade and reserves the stake until expiry', () => {
    const book = emptyManualBook();
    const opened = openManualTrade(book, 'buy', 25, 30, 100, 1_000, 8, 10, 300);
    expect(opened).not.toBe(book);
    expect(opened.balanceUsd).toBe(975);
    expect(opened.trades[0]).toMatchObject({
      side: 'buy', stakeUsd: 25, openedAt: 1_000, expiresAt: 31_000, status: 'open',
    });
    expect(opened.trades[0].entryPrice).toBeCloseTo(100.1, 8);
  });

  it('opens an explicit short trade and calculates directional P&L after costs', () => {
    const opened = openManualTrade(emptyManualBook(), 'sell', 25, 60, 100, 1_000, 8, 10, 300);
    expect(opened.trades[0].entryPrice).toBeCloseTo(99.9, 8);
    expect(estimateManualPnl(opened.trades[0], 98, 8, 10)).toBeGreaterThan(0);
    expect(estimateManualPnl(opened.trades[0], 102, 8, 10)).toBeLessThan(0);
  });

  it('does not settle before expiry and settles at the first supplied fresh mark after expiry', () => {
    const opened = openManualTrade(emptyManualBook(), 'buy', 50, 15, 100, 1_000, 8, 10, 300);
    expect(settleExpiredManualTrades(opened, 101, 15_999, 8, 10)).toBe(opened);
    const settled = settleExpiredManualTrades(opened, 101, 16_000, 8, 10);
    expect(settled.trades[0].status).toBe('settled');
    expect(settled.trades[0].exitPrice).toBe(101);
    expect(settled.trades[0].pnlUsd).toBeGreaterThan(0);
    expect(settled.balanceUsd).toBeGreaterThan(950);
  });

  it('enforces stake, available balance and maximum combined open exposure', () => {
    const book = emptyManualBook();
    expect(openManualTrade(book, 'buy', 4, 30, 100, 1_000, 8, 10, 300)).toBe(book);
    const first = openManualTrade(book, 'buy', 200, 30, 100, 1_000, 8, 10, 300);
    expect(openManualTrade(first, 'sell', 150, 30, 100, 1_001, 8, 10, 300)).toBe(first);
    expect(openManualTrade(first, 'sell', 100, 30, 100, 1_001, 8, 10, 300)).not.toBe(first);
  });

  it('persists and restores the separate manual ledger, including profitable balances', () => {
    const storage = memoryStorage();
    const opened = openManualTrade(emptyManualBook(), 'buy', 50, 15, 100, 1_000, 0, 0, 300);
    const settled = settleExpiredManualTrades(opened, 120, 16_000, 0, 0);
    expect(settled.balanceUsd).toBe(1_010);
    expect(saveManualBook(settled, storage)).toBeUndefined();
    const restored: ManualBook = loadManualBook(storage);
    expect(restored.balanceUsd).toBe(1_010);
    expect(restored.trades).toEqual(settled.trades);
  });
});

describe('manual limit orders', () => {
  it('fills BUY below and SELL above the requested limit only when adjusted fill respects it', async () => {
    const { placeManualLimitOrder, processManualLimitOrders } = await import('./manual');
    const buy = placeManualLimitOrder(emptyManualBook(), 'buy', 20, 30, 100, 1000, 8, 10, 300);
    expect(processManualLimitOrders(buy, 100.05, 2000, 10)).toBe(buy);
    const filledBuy = processManualLimitOrders(buy, 99.8, 3000, 10);
    expect(filledBuy.trades[0]).toMatchObject({ status: 'open', openedAt: 3000, expiresAt: 33000 });
    expect(filledBuy.trades[0].entryPrice).toBeCloseTo(99.8998, 5);
    const sell = placeManualLimitOrder(emptyManualBook(), 'sell', 20, 15, 100, 1000, 8, 10, 300);
    expect(processManualLimitOrders(sell, 99.99, 2000, 10)).toBe(sell);
    expect(processManualLimitOrders(sell, 100.2, 3000, 10).trades[0].status).toBe('open');
  });
  it('cancels pending orders and refunds the reserved stake once', async () => {
    const { placeManualLimitOrder, cancelManualLimitOrder } = await import('./manual');
    const pending = placeManualLimitOrder(emptyManualBook(), 'buy', 35, 30, 100, 1000, 8, 10, 300);
    const cancelled = cancelManualLimitOrder(pending, pending.trades[0].id);
    expect(cancelled.balanceUsd).toBe(1000);
    expect(cancelled.trades[0].status).toBe('cancelled');
    expect(cancelManualLimitOrder(cancelled, pending.trades[0].id)).toBe(cancelled);
  });
  it('counts pending stake against exposure and persists pending orders', async () => {
    const { placeManualLimitOrder } = await import('./manual');
    const storage = memoryStorage();
    const first = placeManualLimitOrder(emptyManualBook(), 'buy', 200, 30, 100, 1000, 8, 10, 300);
    expect(placeManualLimitOrder(first, 'sell', 150, 30, 100, 1001, 8, 10, 300)).toBe(first);
    saveManualBook(first, storage);
    expect(loadManualBook(storage)).toEqual(first);
  });
});
