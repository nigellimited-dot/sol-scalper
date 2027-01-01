import { describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, TradingEngine } from './engine';
import { PaperVenue } from './venue';
import type { OrderIntent } from './types';

const buy: OrderIntent = {
  ts: 1, side: 'buy', price: 100, reason: 'test buy', kind: 'grid', limitUsd: 40,
};

describe('paper venue accounting and limits', () => {
  it('keeps marked position value within the configured cap', () => {
    const venue = new PaperVenue({ ...DEFAULT_CONFIG, maxPositionUsd: 40, feeBps: 0, slippageBps: 100 }, 1000);
    venue.markPrice(100);
    expect(venue.submit(buy)).not.toBeNull();
    expect(venue.positionUsd).toBeLessThanOrEqual(40);
  });

  it('does not mutate balances for invalid prices or non-positive order sizes', () => {
    const venue = new PaperVenue(DEFAULT_CONFIG, 1000);
    expect(venue.submit({ ...buy, price: NaN })).toBeNull();
    expect(venue.submit({ ...buy, price: 0 })).toBeNull();
    expect(venue.submit({ ...buy, limitUsd: 0 })).toBeNull();
    expect(venue.cashUsd).toBe(1000);
    expect(venue.sol).toBe(0);
    expect(venue.trades).toHaveLength(0);
  });

  it('rejects fee and slippage settings outside safe bounds', () => {
    const venue = new PaperVenue({ ...DEFAULT_CONFIG, feeBps: 10_000, slippageBps: -10 }, 1000);
    expect(venue.submit(buy)).toBeNull();
    expect(venue.cashUsd).toBe(1000);
    expect(venue.sol).toBe(0);
  });

  it('uses the sold strategy lot cost basis and preserves the remaining blended basis', () => {
    const venue = new PaperVenue({ ...DEFAULT_CONFIG, maxPositionUsd: 1000, feeBps: 0, slippageBps: 0 }, 1000);
    venue.markPrice(100);
    expect(venue.submit({ ...buy, limitUsd: 100, price: 100 })).not.toBeNull(); // grid lot: 1 SOL, $100 basis
    expect(venue.submit({ ...buy, kind: 'scalp', limitUsd: 100, price: 200 })).not.toBeNull(); // momentum lot: 0.5 SOL, $200 basis
    const sold = venue.submit({ ...buy, side: 'sell', price: 200, limitUsd: 50, costBasisUsdPerSol: 100 });
    expect(sold?.sol).toBeCloseTo(0.25, 10);
    expect(sold?.pnlUsd).toBeCloseTo(25, 8);
    expect(venue.realizedUsd).toBeCloseTo(25, 8);
    expect(venue.sol).toBeCloseTo(1.25, 10);
    expect(venue.avgCostUsd).toBeCloseTo(140, 8);
  });

  it('caps full-position sells at the actual SOL balance', () => {
    const venue = new PaperVenue({ ...DEFAULT_CONFIG, feeBps: 0, slippageBps: 0 }, 1000);
    expect(venue.submit(buy)).not.toBeNull();
    const held = venue.sol;
    const sold = venue.submit({ ...buy, side: 'sell', price: 100, limitUsd: Infinity });
    expect(sold?.sol).toBeCloseTo(held, 10);
    expect(venue.sol).toBe(0);
    expect(venue.cashUsd).toBeCloseTo(1000, 8);
  });
});

describe('rejected paper orders', () => {
  it('does not report a rejected order as an emitted intent or fill', () => {
    const cfg = {
      ...DEFAULT_CONFIG,
      gridEnabled: true,
      momentumEnabled: false,
      maxPositionUsd: 10,
      orderUsd: 40,
      feeBps: 0,
      slippageBps: 0,
      takeProfitBps: 10_000,
      stopLossBps: 10_000,
      dailyLossLimitUsd: 0,
    };
    const engine = new TradingEngine(cfg, 100);
    const t0 = Date.UTC(2026, 0, 1);
    engine.start(t0, 100);
    const accepted = engine.onTick(t0 + 1000, 99.4);
    expect(accepted).toHaveLength(1);
    const rejected = engine.onTick(t0 + 2000, 98.8);
    expect(rejected).toHaveLength(0);
    expect(engine.trades).toHaveLength(1);
    expect(engine.gridTrades).toBe(1);
  });
});
