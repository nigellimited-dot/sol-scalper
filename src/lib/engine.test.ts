import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, TradingEngine } from './engine';
import type { Config } from './types';

const DAY = 86_400_000;
const T0 = Date.UTC(2026, 0, 1);

/** Defaults with risk rules off, so each test turns on only the rule it checks. */
function makeConfig(over: Partial<Config> = {}): Config {
  return {
    ...DEFAULT_CONFIG,
    takeProfitBps: 10_000,
    stopLossBps: 10_000,
    cooldownCandles: 0,
    dailyLossLimitUsd: 0,
    ...over,
  };
}

describe('grid rules', () => {
  it('buys one lot when the price falls through a buy level', () => {
    const engine = new TradingEngine(makeConfig(), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 99.6);
    expect(engine.trades).toHaveLength(0);

    engine.onTick(T0 + 2000, 99.4);
    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
    expect(engine.trades[0].reason).toContain('grid');
    expect(engine.gridTrades).toBe(1);
    expect(engine.sol).toBeGreaterThan(0);
  });

  it('sells one lot when the price rises through a sell level', () => {
    const engine = new TradingEngine(makeConfig(), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 99.4); // grid buy
    engine.onTick(T0 + 2000, 100.6); // grid sell

    const last = engine.trades[0];
    expect(last.side).toBe('sell');
    expect(last.reason).toContain('grid');
    expect(engine.gridTrades).toBe(2);
    // The grid order size is 40 USD, so a little dust stays open.
    expect(last.usd).toBeCloseTo(40, 1);
    expect(engine.sol).toBeLessThan(0.01);
  });
});

describe('stop-loss pause', () => {
  it('closes the position on stop loss and blocks buys for the set candles', () => {
    const engine = new TradingEngine(
      makeConfig({ stopLossBps: 100, cooldownCandles: 2, candleSec: 30 }),
      1000,
    );
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    expect(engine.trades).toHaveLength(1);

    // About -150 bps against the average cost, so the stop loss fires.
    engine.onTick(T0 + 2000, 98);
    expect(engine.trades[0].side).toBe('sell');
    expect(engine.trades[0].reason).toContain('stop loss');
    expect(engine.cooldownLeft).toBe(2);
    expect(engine.sol).toBe(0);

    // The pause blocks new buys, even through grid levels.
    engine.onTick(T0 + 3000, 97.5);
    expect(engine.trades.filter((t) => t.side === 'buy')).toHaveLength(1);

    // One candle close uses one candle of the pause.
    engine.onTick(T0 + 31_000, 97.5);
    expect(engine.cooldownLeft).toBe(1);
    engine.onTick(T0 + 61_000, 97.5);
    expect(engine.cooldownLeft).toBe(0);

    // With the pause over, a buy level fires again.
    engine.onTick(T0 + 62_000, 97);
    expect(engine.trades.filter((t) => t.side === 'buy')).toHaveLength(2);
  });
});

describe('daily loss limit', () => {
  it('stops new buys after the day loss hits the limit', () => {
    const engine = new TradingEngine(
      makeConfig({ stopLossBps: 120, dailyLossLimitUsd: 0.5 }),
      100,
    );
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    expect(engine.trades).toHaveLength(1);

    // Stop loss sells at about -150 bps, so the day loss passes 0.50 USD.
    engine.onTick(T0 + 2000, 98);
    expect(engine.dayBlocked).toBe(true);
    expect(engine.dayPnlUsd).toBeLessThanOrEqual(-0.5);

    const before = engine.trades.length;
    engine.onTick(T0 + 3000, 97.5);
    expect(engine.trades.length).toBe(before);
  });

  it('turns buys back on at the next UTC day', () => {
    const engine = new TradingEngine(
      makeConfig({ stopLossBps: 120, dailyLossLimitUsd: 0.5 }),
      100,
    );
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    engine.onTick(T0 + 2000, 98);
    expect(engine.dayBlocked).toBe(true);

    engine.onTick(T0 + DAY + 1000, 97);
    expect(engine.dayBlocked).toBe(false);
    expect(engine.dayPnlUsd).toBe(0);
  });

  it('still lets the position sell while buys are blocked', () => {
    const engine = new TradingEngine(
      makeConfig({ dailyLossLimitUsd: 0.2 }),
      100,
    );
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    expect(engine.sol).toBeGreaterThan(0);

    engine.onTick(T0 + 2000, 99);
    expect(engine.dayBlocked).toBe(true);
    expect(engine.sol).toBeGreaterThan(0);

    engine.onTick(T0 + 3000, 100.6);
    expect(engine.trades[0].side).toBe('sell');
    expect(engine.sol).toBeLessThan(0.01);
  });
});

/** Grid levels far away, so only the candle signal can trade. */
function momentumConfig(over: Partial<Config> = {}): Config {
  return makeConfig({ gridLevels: 1, gridStepBps: 5000, ...over });
}

describe('candle momentum', () => {
  it('buys on a dip candle', () => {
    const engine = new TradingEngine(momentumConfig(), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100); // opens the first candle
    engine.onTick(T0 + 2000, 99.5); // dip inside the candle
    engine.onTick(T0 + 31_000, 99.5); // closes it at -50 bps

    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
    expect(engine.trades[0].reason).toContain('candle');
    expect(engine.scalpTrades).toBe(1);
  });

  it('sells the position on a rise candle', () => {
    const engine = new TradingEngine(momentumConfig(), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100); // opens candle 1
    engine.onTick(T0 + 2000, 99.4); // dip inside the candle
    engine.onTick(T0 + 31_000, 99.4); // closes it: buys
    expect(engine.sol).toBeGreaterThan(0);

    engine.onTick(T0 + 32_000, 100.5); // rise inside the next candle
    engine.onTick(T0 + 61_000, 100.6); // closes it: sells

    expect(engine.trades[0].side).toBe('sell');
    expect(engine.trades[0].reason).toContain('candle');
    expect(engine.sol).toBeLessThan(0.01);
  });

  it('waits for the confirm-candles count before it trades', () => {
    const engine = new TradingEngine(momentumConfig({ confirmCandles: 2 }), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 99.5);
    engine.onTick(T0 + 31_000, 99.5); // first dip: no trade yet
    expect(engine.trades).toHaveLength(0);

    engine.onTick(T0 + 32_000, 99.2);
    engine.onTick(T0 + 61_000, 99.2); // second dip: the signal agrees
    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
  });

  it('drops the signal when the next candle disagrees', () => {
    const engine = new TradingEngine(momentumConfig({ confirmCandles: 2 }), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 99.5);
    engine.onTick(T0 + 31_000, 99.5); // dip: one vote to buy
    engine.onTick(T0 + 32_000, 100.2);
    engine.onTick(T0 + 61_000, 100.2); // rise: one vote to sell
    expect(engine.trades).toHaveLength(0);
  });
});

describe('take profit', () => {
  it('closes the whole position', () => {
    const engine = new TradingEngine(momentumConfig({ takeProfitBps: 70 }), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 99.4);
    engine.onTick(T0 + 31_000, 99.4); // dip candle: buys
    const solBefore = engine.sol;
    expect(solBefore).toBeGreaterThan(0);

    engine.onTick(T0 + 32_000, 100.6); // about +110 bps: take profit

    const last = engine.trades[0];
    expect(last.side).toBe('sell');
    expect(last.reason).toContain('take profit');
    expect(last.sol).toBeCloseTo(solBefore, 9);
    expect(engine.sol).toBe(0);
    expect(engine.stats().wins).toBe(1);
  });
});
