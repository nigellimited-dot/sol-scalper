export type Side = 'buy' | 'sell';

export interface Config {
  /** Enable the independent grid strategy. */
  gridEnabled: boolean;
  /** Enable the independent candle-momentum strategy. */
  momentumEnabled: boolean;
  /** Candle length in seconds. The signal looks at one closed candle. */
  candleSec: number;
  /** Minimum move inside one candle that fires a trade, in basis points. */
  moveBps: number;
  /** Number of candles that must agree before a signal fires. */
  confirmCandles: number;
  /** Grid levels on each side of the anchor price. */
  gridLevels: number;
  /** Distance between grid levels, in basis points. */
  gridStepBps: number;
  /** Size of one order, in USD. */
  orderUsd: number;
  /** Maximum open position value, in USD. */
  maxPositionUsd: number;
  /** Take profit on the open position, in basis points. */
  takeProfitBps: number;
  /** Stop loss on the open position, in basis points. */
  stopLossBps: number;
  /** Candle closes to wait after a stop loss before new buys. 0 turns the pause off. */
  cooldownCandles: number;
  /** Loss in USD for one day that stops all new buys until the next day. 0 turns it off. */
  dailyLossLimitUsd: number;
  /** Fee per side, in basis points (DEX fee plus priority fee). */
  feeBps: number;
  /** Slippage per side, in basis points. */
  slippageBps: number;
  /** Longest silence between two ticks, in ms, before the feed counts as stale. 0 turns it off. */
  staleFeedMs: number;
}

export interface Candle {
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

export interface Trade {
  id: number;
  ts: number;
  side: Side;
  price: number;
  sol: number;
  usd: number;
  feeUsd: number;
  reason: string;
  pnlUsd?: number;
}

/**
 * What the strategy asks for. The venue decides the real size, price and fee.
 * `limitUsd` is the most USD to spend, or the most USD of SOL to sell.
 */
export interface OrderIntent {
  ts: number;
  side: Side;
  /** Price that the strategy saw. The venue adds slippage on top of it. */
  price: number;
  reason: string;
  kind: 'grid' | 'scalp';
  limitUsd: number;
}

export interface GridLine {
  price: number;
  side: Side;
}

export interface Stats {
  equityUsd: number;
  cashUsd: number;
  sol: number;
  positionUsd: number;
  avgCostUsd: number;
  realizedUsd: number;
  feesUsd: number;
  pnlUsd: number;
  pnlPct: number;
  trades: number;
  wins: number;
  losses: number;
  winRate: number;
  maxDdPct: number;
  lastCandleMoveBps: number;
  gridTrades: number;
  scalpTrades: number;
  cooldownLeft: number;
  /** Gain or loss since the start of the day, in USD. */
  dayPnlUsd: number;
  /** The daily loss limit in USD. 0 means off. */
  dayLossLimitUsd: number;
  /** True when the day loss hit the limit and buys are stopped. */
  dayBlocked: boolean;
  /** True when the last tick came after a long feed gap. No order was sent on it. */
  feedStale: boolean;
}
