import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, TradingEngine } from './engine';
import { clearPaperSession, loadPaperSession, savePaperSession } from './session';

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

describe('paper session persistence', () => {
  it('restores balances, strategy inventory, trade history, marks and configuration', () => {
    const storage = memoryStorage();
    const cfg = { ...DEFAULT_CONFIG, momentumEnabled: false, takeProfitBps: 10_000, stopLossBps: 10_000 };
    const engine = new TradingEngine(cfg, 1000);
    engine.start(1_000, 100);
    engine.onTick(2_000, 99.4);
    expect(engine.trades).toHaveLength(1);
    expect(savePaperSession(engine, false, storage)).toBe(true);

    const restored = loadPaperSession(storage);
    expect(restored).not.toBeNull();
    expect(restored?.running).toBe(false);
    expect(restored?.cfg).toEqual(cfg);
    expect(restored?.cfg.takeProfitBps).toBe(10_000);
    expect(restored?.cfg.stopLossBps).toBe(10_000);
    expect(restored?.engine.cashUsd).toBeCloseTo(engine.cashUsd, 10);
    expect(restored?.engine.sol).toBeCloseTo(engine.sol, 10);
    expect(restored?.engine.trades).toEqual(engine.trades);
    expect(restored?.engine.gridTrades).toBe(engine.gridTrades);
    expect(restored?.engine.lastTs).toBe(engine.lastTs);

    // A fresh quote after reload is a rebase, not a trade across the offline gap.
    const before = restored!.engine.trades.length;
    restored!.engine.rebase(90_000, 80);
    expect(restored!.engine.trades).toHaveLength(before);
    expect(restored!.engine.sol).toBeCloseTo(engine.sol, 10);
    expect(restored!.engine.lastPrice).toBe(80);

    // The grid-owned lot and its cost basis also survive the reload.
    restored!.engine.rebase(91_000, 99.4);
    restored!.engine.onTick(92_000, 100.0);
    expect(restored!.engine.trades).toHaveLength(2);
    expect(restored!.engine.trades[0].side).toBe('sell');
    expect(restored!.engine.sol).toBeLessThan(0.01);
  });

  it('rejects corrupt, unsupported and internally inconsistent snapshots', () => {
    const storage = memoryStorage();
    storage.setItem('sol-scalper.paper-session.v1', '{broken');
    expect(loadPaperSession(storage)).toBeNull();

    storage.setItem('sol-scalper.paper-session.v1', JSON.stringify({
      version: 999, cfg: DEFAULT_CONFIG, startUsd: 1000, running: true, engine: {},
    }));
    expect(loadPaperSession(storage)).toBeNull();
  });

  it('rejects out-of-range settings and malformed candle state without rejecting realized losses', () => {
    const storage = memoryStorage();
    const engine = new TradingEngine(DEFAULT_CONFIG, 1000);
    engine.start(1_000, 100);
    expect(savePaperSession(engine, true, storage)).toBe(true);

    const original = JSON.parse(storage.getItem('sol-scalper.paper-session.v1')!);
    original.engine.venue.realizedUsd = -12.5;
    storage.setItem('sol-scalper.paper-session.v1', JSON.stringify(original));
    expect(loadPaperSession(storage)).not.toBeNull();

    original.cfg.gridLevels = 1_000_000;
    original.engine.cfg.gridLevels = 1_000_000;
    storage.setItem('sol-scalper.paper-session.v1', JSON.stringify(original));
    expect(loadPaperSession(storage)).toBeNull();

    original.cfg = { ...DEFAULT_CONFIG };
    original.engine.cfg = { ...DEFAULT_CONFIG };
    original.engine.candles = [{ ts: 1_000, open: 100, high: 90, low: 80, close: 95 }];
    storage.setItem('sol-scalper.paper-session.v1', JSON.stringify(original));
    expect(loadPaperSession(storage)).toBeNull();
  });

  it('clears only the paper session snapshot on explicit ledger reset', () => {
    const storage = memoryStorage();
    const engine = new TradingEngine(DEFAULT_CONFIG, 1000);
    savePaperSession(engine, true, storage);
    expect(loadPaperSession(storage)).not.toBeNull();
    clearPaperSession(storage);
    expect(loadPaperSession(storage)).toBeNull();
  });

  it('fails closed when storage is unavailable', () => {
    const broken = {
      getItem: () => { throw new Error('blocked'); },
      setItem: () => { throw new Error('quota'); },
      removeItem: () => { throw new Error('blocked'); },
    } as unknown as Storage;
    expect(loadPaperSession(broken)).toBeNull();
    expect(savePaperSession(new TradingEngine(DEFAULT_CONFIG), true, broken)).toBe(false);
    expect(() => clearPaperSession(broken)).not.toThrow();
  });
});
