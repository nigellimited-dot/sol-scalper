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

interface OpenCandle {
  bucket: number;
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * Paper broker plus strategy. The same class runs the live paper session and the
 * backtest, so both use identical rules.
 *
 * Rules:
 *  1. Grid. Buy one lot when the price falls through a grid level, sell one lot
 *     when it rises through a level. This earns the range.
 *  2. Candle momentum. When a closed candle falls by moveBps, buy. When it rises
 *     by moveBps, sell the position. This follows a fast move. Candle length is
 *     30 or 60 seconds.
 *  3. Risk. Take profit and stop loss close the whole position.
 */
export class TradingEngine {
  cfg: Config;
  readonly startUsd: number;
  cashUsd: number;
  sol = 0;
  avgCostUsd = 0;
  lastPrice = 0;
  prevPrice = 0;
  candles: Candle[] = [];
  trades: Trade[] = [];
  realizedUsd = 0;
  feesUsd = 0;
  wins = 0;
  losses = 0;
  maxDdPct = 0;
  peakEquity: number;
  lastCandleMoveBps = 0;
  gridTrades = 0;
  scalpTrades = 0;
  anchor = 0;
  grid: GridLine[] = [];
  /** Candle closes left in the pause that follows a stop loss. */
  cooldownLeft = 0;
  /** UTC day number (ms / 1 day) that the day loss is measured from. */
  dayStartKey = 0;
  dayStartEquity: number;
  /** Gain or loss since the start of the day, in USD. */
  dayPnlUsd = 0;
  /** True when the day loss hit the limit. Buys stay off until the next day. */
  dayBlocked = false;

  private cur: OpenCandle | null = null;
  private nextId = 1;
  private agree = 0;
  private agreeSide: 'buy' | 'sell' | null = null;

  constructor(cfg: Config, startUsd = 1000) {
    this.cfg = { ...cfg };
    this.startUsd = startUsd;
    this.cashUsd = startUsd;
    this.peakEquity = startUsd;
    this.dayStartEquity = startUsd;
  }

  get positionUsd(): number {
    return this.sol * (this.lastPrice || this.avgCostUsd);
  }

  get equityUsd(): number {
    return this.cashUsd + this.positionUsd;
  }

  get liveCandle(): Candle | null {
    const c = this.cur;
    if (!c) return null;
    return { ts: c.ts, open: c.open, high: c.high, low: c.low, close: c.close };
  }

  start(ts: number, price: number): void {
    this.lastPrice = price;
    this.prevPrice = price;
    this.anchor = price;
    this.dayStartKey = Math.floor(ts / DAY_MS);
    this.dayStartEquity = this.equityUsd;
    this.buildGrid();
    this.touchEquity(ts);
  }

  onTick(ts: number, price: number): void {
    if (!Number.isFinite(price) || price <= 0) return;
    if (this.lastPrice === 0) {
      this.start(ts, price);
      return;
    }
    this.prevPrice = this.lastPrice;
    this.lastPrice = price;
    this.rollDay(ts);
    this.pushTick(ts, price);
    this.checkRisk(ts, price);
    this.checkGrid(ts, price);
    this.touchEquity(ts);
  }

  setConfig(cfg: Config): void {
    const gridChanged =
      cfg.gridLevels !== this.cfg.gridLevels || cfg.gridStepBps !== this.cfg.gridStepBps;
    this.cfg = { ...cfg };
    if (gridChanged) this.buildGrid();
    if (this.cfg.dailyLossLimitUsd <= 0) this.dayBlocked = false;
  }

  stats(): Stats {
    const pnlUsd = this.equityUsd - this.startUsd;
    const rounds = this.wins + this.losses;
    return {
      equityUsd: this.equityUsd,
      cashUsd: this.cashUsd,
      sol: this.sol,
      positionUsd: this.positionUsd,
      avgCostUsd: this.avgCostUsd,
      realizedUsd: this.realizedUsd,
      feesUsd: this.feesUsd,
      pnlUsd,
      pnlPct: (pnlUsd / this.startUsd) * 100,
      trades: this.trades.length,
      wins: this.wins,
      losses: this.losses,
      winRate: rounds === 0 ? 0 : (this.wins / rounds) * 100,
      maxDdPct: this.maxDdPct,
      lastCandleMoveBps: this.lastCandleMoveBps,
      gridTrades: this.gridTrades,
      scalpTrades: this.scalpTrades,
      cooldownLeft: this.cooldownLeft,
      dayPnlUsd: this.dayPnlUsd,
      dayLossLimitUsd: this.cfg.dailyLossLimitUsd,
      dayBlocked: this.dayBlocked,
    };
  }

  // --- day loss limit ------------------------------------------------------

  /** Start a new day at UTC midnight. Reset the day loss and turn buys back on. */
  private rollDay(ts: number): void {
    const key = Math.floor(ts / DAY_MS);
    if (key !== this.dayStartKey) {
      this.dayStartKey = key;
      this.dayStartEquity = this.equityUsd;
      this.dayBlocked = false;
    }
    this.dayPnlUsd = this.equityUsd - this.dayStartEquity;
    const limit = this.cfg.dailyLossLimitUsd;
    if (limit <= 0) return;
    if (this.dayPnlUsd <= -limit) this.dayBlocked = true;
  }

  // --- candles and signals -------------------------------------------------

  private pushTick(ts: number, price: number): void {
    const { candleSec } = this.cfg;
    const bucket = Math.floor(ts / (candleSec * 1000));
    if (!this.cur) {
      this.cur = { bucket, ts, open: price, high: price, low: price, close: price };
      return;
    }
    if (bucket === this.cur.bucket) {
      this.cur.high = Math.max(this.cur.high, price);
      this.cur.low = Math.min(this.cur.low, price);
      this.cur.close = price;
      return;
    }
    this.closeCandle(ts);
    this.cur = { bucket, ts, open: price, high: price, low: price, close: price };
  }

  private closeCandle(ts: number): void {
    const c = this.cur;
    if (!c) return;
    const closed: Candle = { ts: c.ts, open: c.open, high: c.high, low: c.low, close: c.close };
    this.candles.push(closed);
    if (this.candles.length > MAX_CANDLES) this.candles.shift();
    this.cur = null;

    // One candle of the pause is used up at each close.
    if (this.cooldownLeft > 0) this.cooldownLeft -= 1;

    const { moveBps, confirmCandles } = this.cfg;
    const move = ((closed.close - closed.open) / closed.open) * BPS;
    this.lastCandleMoveBps = move;
    const side: 'buy' | 'sell' | null = move <= -moveBps ? 'buy' : move >= moveBps ? 'sell' : null;

    if (!side) {
      this.agree = 0;
      this.agreeSide = null;
      return;
    }
    if (this.agreeSide === side) this.agree += 1;
    else {
      this.agreeSide = side;
      this.agree = 1;
    }
    if (this.agree < Math.max(1, confirmCandles)) return;

    if (side === 'buy') this.buy(ts, this.lastPrice, `candle ${move.toFixed(1)} bps`, 'scalp');
    else this.sell(ts, this.lastPrice, `candle +${move.toFixed(1)} bps`, 'scalp', Infinity);
  }

  // --- grid ----------------------------------------------------------------

  private buildGrid(): void {
    const base = this.anchor || this.lastPrice;
    if (!base) return;
    const { gridLevels, gridStepBps } = this.cfg;
    const lines: GridLine[] = [];
    for (let i = -gridLevels; i <= gridLevels; i += 1) {
      if (i === 0) continue;
      const price = base * (1 + (i * gridStepBps) / BPS);
      lines.push({ price, side: i < 0 ? 'buy' : 'sell' });
    }
    this.grid = lines.sort((a, b) => a.price - b.price);
  }

  private checkGrid(ts: number, price: number): void {
    const { gridLevels, gridStepBps } = this.cfg;
    const edge = this.anchor * (1 + (gridLevels * gridStepBps) / BPS);
    const lowEdge = this.anchor * (1 - (gridLevels * gridStepBps) / BPS);
    if (price > edge || price < lowEdge) {
      this.anchor = price;
      this.buildGrid();
      return;
    }
    for (const line of this.grid) {
      const crossedDown = this.prevPrice > line.price && price <= line.price;
      const crossedUp = this.prevPrice < line.price && price >= line.price;
      if (crossedDown && line.side === 'buy') {
        this.buy(ts, price, `grid ${line.price.toFixed(3)}`, 'grid');
      } else if (crossedUp && line.side === 'sell') {
        this.sell(ts, price, `grid ${line.price.toFixed(3)}`, 'grid', this.cfg.orderUsd);
      }
    }
  }

  // --- risk ----------------------------------------------------------------

  private checkRisk(ts: number, price: number): void {
    if (this.sol <= EPS || this.avgCostUsd <= 0) return;
    const pnlBps = (price / this.avgCostUsd - 1) * BPS;
    if (pnlBps >= this.cfg.takeProfitBps) {
      this.sell(ts, price, `take profit +${pnlBps.toFixed(0)} bps`, 'scalp', Infinity);
    } else if (pnlBps <= -this.cfg.stopLossBps) {
      this.sell(ts, price, `stop loss ${pnlBps.toFixed(0)} bps`, 'scalp', Infinity);
      // Do not buy straight back into the same drop.
      this.cooldownLeft = this.cfg.cooldownCandles;
    }
  }

  // --- fills ---------------------------------------------------------------

  private buy(ts: number, price: number, reason: string, kind: 'grid' | 'scalp'): void {
    if (this.cooldownLeft > 0 || this.dayBlocked) return;
    const { orderUsd, maxPositionUsd, feeBps, slippageBps } = this.cfg;
    const usd = Math.min(orderUsd, this.cashUsd, maxPositionUsd - this.positionUsd);
    if (usd < 1) return;
    const fill = price * (1 + slippageBps / BPS);
    const fee = (usd * feeBps) / BPS;
    const net = usd - fee;
    const amount = net / fill;
    const cost = this.avgCostUsd * this.sol + usd;
    this.cashUsd -= usd;
    this.sol += amount;
    this.avgCostUsd = this.sol > EPS ? cost / this.sol : 0;
    this.feesUsd += fee;
    if (kind === 'grid') this.gridTrades += 1;
    else this.scalpTrades += 1;
    this.record({ ts, side: 'buy', price: fill, sol: amount, usd, feeUsd: fee, reason });
  }

  private sell(
    ts: number,
    price: number,
    reason: string,
    kind: 'grid' | 'scalp',
    usdWant: number,
  ): void {
    if (this.sol <= EPS) return;
    const { feeBps, slippageBps } = this.cfg;
    const fill = price * (1 - slippageBps / BPS);
    const amount = Math.min(this.sol, usdWant / fill);
    const gross = amount * fill;
    const fee = (gross * feeBps) / BPS;
    const net = gross - fee;
    const pnl = (fill - this.avgCostUsd) * amount - fee;
    this.cashUsd += net;
    this.sol -= amount;
    this.feesUsd += fee;
    this.realizedUsd += pnl;
    if (pnl > 0) this.wins += 1;
    else if (pnl < 0) this.losses += 1;
    if (this.sol <= EPS) {
      this.sol = 0;
      this.avgCostUsd = 0;
    }
    if (kind === 'grid') this.gridTrades += 1;
    else this.scalpTrades += 1;
    this.record({
      ts,
      side: 'sell',
      price: fill,
      sol: amount,
      usd: net,
      feeUsd: fee,
      reason,
      pnlUsd: pnl,
    });
  }

  private record(trade: Omit<Trade, 'id'>): void {
    this.trades.unshift({ id: this.nextId++, ...trade });
    if (this.trades.length > MAX_TRADES) this.trades.pop();
  }

  private touchEquity(ts: number): void {
    const e = this.equityUsd;
    if (e > this.peakEquity) this.peakEquity = e;
    const dd = ((this.peakEquity - e) / this.peakEquity) * 100;
    if (dd > this.maxDdPct) this.maxDdPct = dd;
    void ts;
  }
}
