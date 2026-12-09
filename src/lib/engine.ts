import type { Candle, Config, GridLine, Stats, Trade } from './types';

export const DEFAULT_CONFIG: Config = {
  candleSec: 30,
  moveBps: 25,
  confirmCandles: 1,
  gridLevels: 6,
  gridStepBps: 50,
  orderUsd: 40,
  maxPositionUsd: 300,
  takeProfitBps: 70,
  stopLossBps: 120,
  cooldownCandles: 2,
  dailyLossLimitUsd: 50,
  feeBps: 8,
  slippageBps: 10,
};

const BPS = 10_000;
const EPS = 1e-9;
const MAX_CANDLES = 600;
const DAY_MS = 86_400_000;
const MAX_TRADES = 400;
