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

    engine.onTick(T0 + 1000, +100.4);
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

/**
 * Grid levels far away, so only the candle signal can trade. Fees are off here,
 * so the test shows the signal rule alone; the fee tests turn them back on.
 */
function momentumConfig(over: Partial<Config> = {}): Config {
  return makeConfig({
    gridLevels: 1,
    gridStepBps: 5000,
    feeBps: 0,
    slippageBps: 0,
    ...over,
  });
}

describe('candle momentum', () => {
  it('buys on a falling candle (dip entry)', () => {
    const engine = new TradingEngine(momentumConfig(), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100); // opens the first candle
    engine.onTick(T0 + 2000, 99.5); // fall inside the candle
    engine.onTick(T0 + 31_000, 99.5); // closes it at -50 bps

    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
    expect(engine.trades[0].reason).toContain('candle');
    expect(engine.scalpTrades).toBe(1);
  });

  it('sells the position on an upward recovery candle', () => {
    const engine = new TradingEngine(momentumConfig(), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100); // opens candle 1
    engine.onTick(T0 + 2000, 99.4); // dip inside the candle
    engine.onTick(T0 + 31_000, 99.4); // closes it: buys
    expect(engine.sol).toBeGreaterThan(0);

    engine.onTick(T0 + 32_000, 100.5); // opens the next candle
    engine.onTick(T0 + 59_000, 101.2); // recovery inside the next candle
    engine.onTick(T0 + 61_000, 101.2); // closes it: sells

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
    engine.onTick(T0 + 60_000, 98.7);
    engine.onTick(T0 + 61_000, 98.7); // second dip: the signal agrees
    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
  });

  it('drops the signal when the next candle disagrees', () => {
    const engine = new TradingEngine(momentumConfig({ confirmCandles: 2 }), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 99.5);
    engine.onTick(T0 + 31_000, 99.5); // dip: one vote to buy
    engine.onTick(T0 + 32_000, 99.8);
    engine.onTick(T0 + 60_000, 100.3);
    engine.onTick(T0 + 61_000, 100.3); // recovery: one vote to sell
    expect(engine.trades).toHaveLength(0);
  });
});

describe('fees in the rules', () => {
  it('does not trade a grid step that cannot pay the round trip', () => {
    // Fee 8 plus slippage 10 per side give a 36 bps round trip, over a 30 bps step.
    const engine = new TradingEngine(makeConfig({ gridStepBps: 30 }), 1000);
    engine.start(T0, 100);
    expect(engine.roundTripBps).toBe(36);
    expect(engine.gridPays).toBe(false);

    engine.onTick(T0 + 1000, 99.6);
    engine.onTick(T0 + 2000, 99.4); // crosses a buy line, but the line loses money
    expect(engine.trades).toHaveLength(0);
    expect(engine.gridTrades).toBe(0);
  });

  it('trades the grid step when it pays the round trip', () => {
    const engine = new TradingEngine(makeConfig({ gridStepBps: 50 }), 1000);
    engine.start(T0, 100);
    expect(engine.gridPays).toBe(true);

    engine.onTick(T0 + 1000, 99.6);
    engine.onTick(T0 + 2000, 99.4);
    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
  });

  it('needs a candle move that clears moveBps plus the fee round trip', () => {
    const engine = new TradingEngine(momentumConfig({ feeBps: 8, slippageBps: 10 }), 1000);
    engine.start(T0, 100);
    // 25 bps of signal plus 36 bps of costs: the candle must move 61 bps.

    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 99.6); // -40 bps: too small to pay for the turn
    engine.onTick(T0 + 31_000, 99.6);
    expect(engine.trades).toHaveLength(0);

    engine.onTick(T0 + 32_000, 99.6);
    engine.onTick(T0 + 60_000, 98.8); // -80 bps inside the next candle
    engine.onTick(T0 + 61_000, 98.8);
    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
  });
});

describe('stale feed guard', () => {
  it('sends no order on a tick that follows a long feed gap', () => {
    const engine = new TradingEngine(makeConfig({ staleFeedMs: 5000 }), 1000);
    engine.start(T0, 100);

    // 30 s with no tick, and the price jumps over the 99.5 buy line.
    engine.onTick(T0 + 30_000, 100.2);
    expect(engine.feedStale).toBe(true);
    expect(engine.trades).toHaveLength(0);

    // The next normal tick clears the flag and trades again.
    engine.onTick(T0 + 31_000, 99.4);
    expect(engine.feedStale).toBe(false);
    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
  });

  it('ignores a tick that is not newer than the last one', () => {
    const engine = new TradingEngine(makeConfig(), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 99.4);
    expect(engine.trades).toHaveLength(1);

    engine.onTick(T0 + 1000, 97); // same time: dropped
    expect(engine.lastPrice).toBe(99.4);
    expect(engine.trades).toHaveLength(1);
  });

  it('keeps the day loss limit moving across a feed gap', () => {
    const engine = new TradingEngine(
      makeConfig({ dailyLossLimitUsd: 0.5, stopLossBps: 120 }),
      100,
    );
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    engine.onTick(T0 + 2000, 98);
    expect(engine.dayBlocked).toBe(true);

    engine.onTick(T0 + DAY + 1000, 97);
    expect(engine.dayBlocked).toBe(false);
  });
});

describe('take profit', () => {
  it('closes the whole position', () => {
    const engine = new TradingEngine(makeConfig({ takeProfitBps: 70, momentumEnabled: false }), 1000);
    engine.start(T0, 100);

    engine.onTick(T0 + 1000, 99.4); // grid buy
    const solBefore = engine.sol;
    expect(solBefore).toBeGreaterThan(0);

    engine.onTick(T0 + 2000, 100.6); // about +120 bps: take profit

    const last = engine.trades[0];
    expect(last.side).toBe('sell');
    expect(last.reason).toContain('take profit');
    expect(last.sol).toBeCloseTo(solBefore, 9);
    expect(engine.sol).toBe(0);
    expect(engine.stats().wins).toBe(1);
  });
});


describe('independent strategy switches',()=>{
 it('disables grid orders without disabling candle momentum',()=>{const engine=new TradingEngine(momentumConfig({gridEnabled:false,momentumEnabled:true}),1000);engine.start(T0,100);engine.onTick(T0+1000,100);engine.onTick(T0+2000,99.5);engine.onTick(T0+31_000,99.5);expect(engine.trades).toHaveLength(1);expect(engine.trades[0].reason).toContain('candle');expect(engine.gridTrades).toBe(0);});
 it('disables candle momentum without disabling grid orders',()=>{const engine=new TradingEngine(makeConfig({gridEnabled:true,momentumEnabled:false}),1000);engine.start(T0,100);engine.onTick(T0+1000,99.6);engine.onTick(T0+2000,99.4);expect(engine.trades).toHaveLength(1);expect(engine.trades[0].reason).toContain('grid');expect(engine.scalpTrades).toBe(0);});
});


describe('grid strategy switch regression', () => {
  it('blocks grid orders when grid is disabled even when price crosses multiple levels', () => {
    const engine = new TradingEngine(makeConfig({ gridEnabled: false, momentumEnabled: false }), 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    engine.onTick(T0 + 2000, 99.0);
    expect(engine.gridTrades).toBe(0);
    expect(engine.trades).toHaveLength(0);
  });
});


describe('feed recovery rebase', () => {
  it('preserves the paper position and clears signal state when the feed recovers', () => {
    const engine = new TradingEngine(makeConfig(), 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    expect(engine.sol).toBeGreaterThan(0);
    const solBefore = engine.sol;
    const tradesBefore = engine.trades.length;

    engine.rebase(T0 + 5000, 80);

    expect(engine.sol).toBe(solBefore);
    expect(engine.trades).toHaveLength(tradesBefore);
    expect(engine.lastPrice).toBe(80);
    expect(engine.liveCandle).toMatchObject({ open: 80, high: 80, low: 80, close: 80 });
    expect(engine.feedStale).toBe(false);
  });
});


describe('feed recovery day rollover', () => {
  it('resets the daily loss window when the first recovered mark is on a new UTC day', () => {
    const engine = new TradingEngine(
      makeConfig({ dailyLossLimitUsd: 0.5, stopLossBps: 120 }),
      100,
    );
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    engine.onTick(T0 + 2000, 98);
    expect(engine.dayBlocked).toBe(true);
    expect(engine.dayPnlUsd).toBeLessThanOrEqual(-0.5);

    engine.rebase(T0 + DAY + 1000, 97);

    expect(engine.dayBlocked).toBe(false);
    expect(engine.dayPnlUsd).toBe(0);
    expect(engine.dayStartEquity).toBeCloseTo(engine.equityUsd, 8);
  });
});

describe('strategy arbitration and inventory ownership', () => {
  it('executes at most one strategy order when momentum and grid trigger together', () => {
    const cfg = makeConfig({
      gridEnabled: true, momentumEnabled: true, moveBps: 10,
      feeBps: 0, slippageBps: 0, takeProfitBps: 10_000, stopLossBps: 10_000,
    });
    const engine = new TradingEngine(cfg, 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4); // grid buy
    engine.onTick(T0 + 2000, 100.4); // open rising candle
    const orders = engine.onTick(T0 + 31_000, 101.2); // momentum buy and grid sell level crossed
    expect(orders).toHaveLength(1);
    expect(engine.trades).toHaveLength(2);
    expect(engine.trades[0].reason).toContain('candle');
    expect(engine.gridTrades).toBe(1);
    expect(engine.scalpTrades).toBe(1);
  });

  it('executes only the first grid level after a multi-level price jump', () => {
    const engine = new TradingEngine(makeConfig({ momentumEnabled: false }), 1000);
    engine.start(T0, 100);
    const orders = engine.onTick(T0 + 1000, 98.7);
    expect(orders).toHaveLength(1);
    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].reason).toContain('grid buy 99.500');
  });

  it('does not let grid sells consume SOL bought by candle momentum', () => {
    const cfg = makeConfig({
      gridEnabled: false, momentumEnabled: true, moveBps: 10,
      feeBps: 0, slippageBps: 0, takeProfitBps: 10_000, stopLossBps: 10_000,
    });
    const engine = new TradingEngine(cfg, 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 99.4);
    engine.onTick(T0 + 31_000, 99.4); // closed falling candle buys
    expect(engine.sol).toBeGreaterThan(0);
    engine.setConfig({ ...cfg, gridEnabled: true, momentumEnabled: false });
    engine.onTick(T0 + 32_000, 104); // re-anchor grid beyond outer band
    engine.onTick(T0 + 33_000, 104.6); // cross new sell level, but no grid-owned SOL
    expect(engine.trades).toHaveLength(1);
    expect(engine.sol).toBeGreaterThan(0);
  });

  it('gives take-profit priority over a grid buy on the same tick', () => {
    const base = makeConfig({ momentumEnabled: false, takeProfitBps: 10_000, feeBps: 0, slippageBps: 0 });
    const engine = new TradingEngine(base, 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4); // grid position
    engine.onTick(T0 + 2000, 103.2); // re-anchor without taking profit
    engine.setConfig({ ...base, takeProfitBps: 70 });
    const orders = engine.onTick(T0 + 3000, 102.4); // profitable exit and lower grid level crossed
    expect(orders).toHaveLength(1);
    expect(engine.trades).toHaveLength(2);
    expect(engine.trades[0].reason).toContain('take profit');
    expect(engine.sol).toBe(0);
  });

  it('updates daily P&L immediately after a fresh mark', () => {
    const engine = new TradingEngine(makeConfig({ momentumEnabled: false, dailyLossLimitUsd: 0 }), 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4);
    engine.onTick(T0 + 2000, 98.5);
    expect(engine.dayPnlUsd).toBeCloseTo(engine.equityUsd - engine.dayStartEquity, 8);
  });
});


describe('cooldown signal boundary', () => {
  it('does not buy on the candle close that consumes the final cooldown count', () => {
    const cfg = makeConfig({
      gridEnabled: false, momentumEnabled: true, moveBps: 10,
      feeBps: 0, slippageBps: 0, takeProfitBps: 10_000,
      stopLossBps: 100, cooldownCandles: 2,
    });
    const engine = new TradingEngine(cfg, 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 100.5);
    engine.onTick(T0 + 31_000, 100.5); // momentum buy
    expect(engine.sol).toBeGreaterThan(0);
    engine.onTick(T0 + 32_000, 99); // stop loss; two full candles paused
    expect(engine.cooldownLeft).toBe(2);
    engine.onTick(T0 + 60_000, 101.2);
    engine.onTick(T0 + 61_000, 101.2); // first paused candle closes
    expect(engine.cooldownLeft).toBe(1);
    expect(engine.trades).toHaveLength(2);
    engine.onTick(T0 + 90_000, 102.5);
    engine.onTick(T0 + 91_000, 102.5); // final paused candle closes
    expect(engine.cooldownLeft).toBe(0);
    expect(engine.trades).toHaveLength(2);
    engine.onTick(T0 + 120_000, 103.5); // opens the next candle
    engine.onTick(T0 + 121_000, 103.5);
    expect(engine.trades).toHaveLength(2);
    engine.onTick(T0 + 150_000, 103.5); // closes a flat candle and opens another
    engine.onTick(T0 + 160_000, 104.5); // rise inside the new candle
    engine.onTick(T0 + 180_000, 104.5); // closes it; cooldown has ended
    expect(engine.trades).toHaveLength(3);
    expect(engine.trades[0].side).toBe('buy');
  });
});


describe('risk thresholds after execution costs', () => {
  it('does not trigger take profit until net exit proceeds clear the threshold', () => {
    const cfg = makeConfig({
      momentumEnabled: false, takeProfitBps: 70,
      feeBps: 8, slippageBps: 10, gridStepBps: 50,
    });
    const engine = new TradingEngine(cfg, 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4); // grid buy
    expect(engine.sol).toBeGreaterThan(0);
    engine.onTick(T0 + 2000, 100.4); // gross mark looks profitable, net exit is below +70 bps
    expect(engine.sol).toBeGreaterThan(0);
    expect(engine.trades[0].reason).toContain('grid');
    engine.onTick(T0 + 3000, 100.6); // net proceeds now clear the take-profit threshold
    expect(engine.trades[0].reason).toContain('take profit');
    expect(engine.sol).toBe(0);
  });
});


describe('grid cost-basis protection', () => {
  it('holds grid inventory after a downward re-anchor until net proceeds exceed its cost', () => {
    const cfg = makeConfig({
      momentumEnabled: false, feeBps: 0, slippageBps: 0,
      stopLossBps: 10_000, takeProfitBps: 10_000,
    });
    const engine = new TradingEngine(cfg, 1000);
    engine.start(T0, 100);
    engine.onTick(T0 + 1000, 99.4); // grid buy at 99.4
    expect(engine.sol).toBeGreaterThan(0);
    engine.onTick(T0 + 2000, 96.8); // price leaves lower band; grid re-anchors
    engine.onTick(T0 + 3000, 97.4); // new sell level crossed below grid cost basis
    expect(engine.trades).toHaveLength(1);
    expect(engine.sol).toBeGreaterThan(0);
    engine.onTick(T0 + 4000, 99.5); // recovery crosses a sell level above grid cost
    expect(engine.trades).toHaveLength(2);
    expect(engine.trades[0].side).toBe('sell');
    expect(engine.trades[0].reason).toContain('grid sell');
  });
});


describe('dashboard paper portfolio figures', () => {
  it('updates cash, SOL, position, trade count and P&L after a grid fill and exit', () => {
    const engine = new TradingEngine(
      makeConfig({ momentumEnabled: false, takeProfitBps: 70 }),
      1000,
    );
    engine.start(T0, 100);

    const before = engine.stats();
    expect(before).toMatchObject({
      equityUsd: 1000,
      cashUsd: 1000,
      sol: 0,
      positionUsd: 0,
      trades: 0,
      pnlUsd: 0,
    });

    engine.onTick(T0 + 1000, 99.4);
    const afterBuy = engine.stats();
    expect(afterBuy.trades).toBe(1);
    expect(afterBuy.cashUsd).toBeLessThan(1000);
    expect(afterBuy.sol).toBeGreaterThan(0);
    expect(afterBuy.positionUsd).toBeGreaterThan(0);
    expect(afterBuy.feesUsd).toBeGreaterThan(0);
    expect(afterBuy.equityUsd).toBeLessThan(1000);
    expect(afterBuy.pnlUsd).toBeCloseTo(afterBuy.equityUsd - 1000, 8);

    engine.onTick(T0 + 2000, 100.6);
    const afterExit = engine.stats();
    expect(afterExit.trades).toBe(2);
    expect(afterExit.sol).toBe(0);
    expect(afterExit.positionUsd).toBe(0);
    expect(afterExit.cashUsd).toBeGreaterThan(1000);
    expect(afterExit.realizedUsd).toBeGreaterThan(0);
    expect(afterExit.wins).toBe(1);
    expect(afterExit.pnlUsd).toBeGreaterThan(0);
  });
});

describe('dashboard-visible momentum thresholds', () => {
  it('waits for three qualifying 30-second candles at the displayed 25 bps trigger and default costs', () => {
    const engine = new TradingEngine(
      makeConfig({
        gridEnabled: false,
        momentumEnabled: true,
        candleSec: 30,
        moveBps: 25,
        confirmCandles: 3,
        feeBps: 8,
        slippageBps: 10,
      }),
      1000,
    );
    engine.start(T0, 100);

    // Each closed candle rises 70 bps, clearing the 61 bps net-cost threshold.
    engine.onTick(T0 + 1000, 100);
    engine.onTick(T0 + 2000, 100.7);
    engine.onTick(T0 + 31_000, 100.7);
    expect(engine.trades).toHaveLength(0);

    engine.onTick(T0 + 32_000, 101.4);
    engine.onTick(T0 + 61_000, 101.4);
    expect(engine.trades).toHaveLength(0);

    engine.onTick(T0 + 62_000, 102.1);
    engine.onTick(T0 + 91_000, 102.1);

    expect(engine.trades).toHaveLength(1);
    expect(engine.trades[0].side).toBe('buy');
    expect(engine.trades[0].reason).toContain('candle');
    expect(engine.stats().trades).toBe(1);
    expect(engine.stats().sol).toBeGreaterThan(0);
    expect(engine.stats().cashUsd).toBeLessThan(1000);
  });
});
