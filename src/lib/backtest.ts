import { makeSimFeed } from './feed';
import { TradingEngine } from './engine';
import type { Config, Stats } from './types';

export interface BacktestResult {
  stats: Stats;
  minutes: number;
  finalPrice: number;
  startPrice: number;
  seed: number;
}

/** Replays simulated 1 second ticks through a fresh engine with the same rules. */
export function runBacktest(cfg: Config, minutes = 120, seed = 7, startPrice = 198.4): BacktestResult {
  const feed = makeSimFeed(startPrice, seed);
  const engine = new TradingEngine(cfg, 1000);
  const t0 = 1_700_000_000_000;
  for (let i = 0; i < minutes * 60; i += 1) {
    engine.onTick(t0 + i * 1000, feed.next());
  }
  return {
    stats: engine.stats(),
    minutes,
    finalPrice: feed.price(),
    startPrice,
    seed,
  };
}
