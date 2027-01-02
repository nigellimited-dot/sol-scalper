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
