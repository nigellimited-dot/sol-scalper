import { PaperVenue } from './venue';
import type { Candle, Config, GridLine, OrderIntent, Side, Stats, Trade } from './types';

export const DEFAULT_CONFIG: Config = {
  gridEnabled: true,
  momentumEnabled: true,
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
  staleFeedMs: 60_000,
};

const BPS = 10_000;
const EPS = 1e-9;
const MAX_CANDLES = 600;
const DAY_MS = 86_400_000;

interface OpenCandle {
  bucket: number;
  ts: number;
  open: number;
  high: number;
  low: number;
  close: number;
}

/**
 * Strategy. It takes ticks, builds candles and sends orders. It never changes
 * the wallet: the venue does that. The same class runs the live paper session
 * and the backtest, so both use identical rules.
 *
 * Rules:
 *  1. Grid. Buy one lot when the price falls through a grid level, sell one lot
 *     when it rises through a level. This earns the range.
 *  2. Candle momentum. Buy after a sufficiently large downward candle (dip entry);
 *     sell the held position after a sufficiently large upward recovery candle.
 *     Candle length is 30 or 60 seconds.
 *  3. Risk. Take profit and stop loss close the whole position.
 *
 * Both trading rules pay the costs. A grid line trades only when its step
 * beats the fee plus slippage of a buy and a sell. A candle must move by
 * `moveBps` after that round trip. So paper profit is not better than live.
 *
 * `onTick` returns the orders it sent this tick. A paper venue fills them.
 */
export class TradingEngine {
  cfg: Config;
  readonly venue: PaperVenue;
  lastPrice = 0;
  prevPrice = 0;
  candles: Candle[] = [];
  maxDdPct = 0;
  peakEquity: number;
  lastCandleMoveBps = 0;
  /** Time of the last accepted tick. Older or equal ticks are dropped. */
  lastTs = 0;
  /** True when the last tick came after a gap longer than `staleFeedMs`. */
  feedStale = false;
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
  private agree = 0;
  private agreeSide: Side | null = null;
  /** SOL bought by grid orders; grid exits may only consume this inventory. */
  private gridLotsSol = 0;
  /** USD cost basis (including entry fees) for grid-owned SOL only. */
  private gridLotsCostUsd = 0;
  /** Keep the pause active for the whole candle-close tick that consumes its final count. */
  private cooldownGateThisTick = false;

  constructor(cfg: Config, startUsd = 1000) {
    this.cfg = { ...cfg };
    this.venue = new PaperVenue(cfg, startUsd);
    this.peakEquity = startUsd;
    this.dayStartEquity = startUsd;
  }

  // --- wallet, read through to the venue -----------------------------------

  get startUsd(): number {
    return this.venue.startUsd;
  }

  get cashUsd(): number {
    return this.venue.cashUsd;
  }

  get sol(): number {
    return this.venue.sol;
  }

  get avgCostUsd(): number {
    return this.venue.avgCostUsd;
  }

  get trades(): Trade[] {
    return this.venue.trades;
  }

  get feesUsd(): number {
    return this.venue.feesUsd;
  }

  get realizedUsd(): number {
    return this.venue.realizedUsd;
  }

  get wins(): number {
    return this.venue.wins;
  }

  get losses(): number {
    return this.venue.losses;
  }

  get gridTrades(): number {
    return this.venue.gridTrades;
  }

  get scalpTrades(): number {
    return this.venue.scalpTrades;
  }

  get positionUsd(): number {
    return this.venue.positionUsd;
  }

  get equityUsd(): number {
    return this.venue.equityUsd;
  }

  /** Cost of one buy and one sell, in bps: fee and slippage on both sides. */
  get roundTripBps(): number {
    return 2 * (this.cfg.feeBps + this.cfg.slippageBps);
  }

  /** A grid step must earn more than the round trip, or each turn loses money. */
  get gridPays(): boolean {
    return this.cfg.gridStepBps > this.roundTripBps;
  }

  get liveCandle(): Candle | null {
    const c = this.cur;
    if (!c) return null;
    return { ts: c.ts, open: c.open, high: c.high, low: c.low, close: c.close };
  }

  // --- lifecycle -----------------------------------------------------------

  start(ts: number, price: number): void {
    this.lastPrice = price;
    this.prevPrice = price;
    this.lastTs = ts;
    this.feedStale = false;
    this.anchor = price;
    this.venue.markPrice(price);
    this.dayStartKey = Math.floor(ts / DAY_MS);
    this.dayStartEquity = this.equityUsd;
    this.buildGrid();
    this.touchEquity(ts);
  }

  /**
   * Re-anchor after a feed outage. Preserve the paper wallet and ledger while
   * clearing candle and confirmation state so an unseen gap cannot signal.
   */
  rebase(ts: number, price: number): void {
    if (!Number.isFinite(price) || price <= 0 || !Number.isFinite(ts)) return;
    this.lastPrice = price;
    this.prevPrice = price;
    this.lastTs = ts;
    this.feedStale = false;
    // The first recovered mark is the opening observation for a fresh candle.
    // Preserve it as the new candle's seed without carrying any pre-gap state.
    this.cur = {
      bucket: Math.floor(ts / (this.cfg.candleSec * 1000)),
      ts,
      open: price,
      high: price,
      low: price,
      close: price,
    };
    this.agree = 0;
    this.agreeSide = null;
    this.anchor = price;
    this.venue.markPrice(price);
    // Recovery may occur after UTC midnight; reset the daily risk window first.
    this.rollDay(ts);
    this.buildGrid();
    this.touchEquity(ts);
  }

  /** Take one price tick. Returns the orders that the venue should fill. */
  onTick(ts: number, price: number): OrderIntent[] {
    const orders: OrderIntent[] = [];
    if (!Number.isFinite(ts) || !Number.isFinite(price) || price <= 0) return orders;
    if (this.lastPrice === 0) {
      this.start(ts, price);
      return orders;
    }
    // A repeated or older timestamp is not fresh data.
    if (ts <= this.lastTs) return orders;
    const gapMs = ts - this.lastTs;
    this.prevPrice = this.lastPrice;
    this.lastPrice = price;
    this.lastTs = ts;
    this.venue.markPrice(price);
    // The day limit still moves with the clock, even across a feed gap.
    this.rollDay(ts);

    // A hole in the feed: the move inside the hole is unknown. Take the new
    // price as the mark, but send no order on this tick.
    if (this.cfg.staleFeedMs > 0 && gapMs > this.cfg.staleFeedMs) {
      this.feedStale = true;
      this.cur = null;
      this.agree = 0;
      this.agreeSide = null;
      this.touchEquity(ts);
      return orders;
    }
    this.feedStale = false;
    this.cooldownGateThisTick = this.cooldownLeft > 0;
    const momentumSignal = this.pushTick(ts, price);
    // Protective exits have absolute priority. Never reopen on the same tick.
    if (this.checkRisk(ts, price, orders)) {
      this.cooldownGateThisTick = false;
      this.touchEquity(ts);
      return orders;
    }
    // At most one strategy order per tick. Momentum wins arbitration over grid.
    if (momentumSignal && this.cfg.momentumEnabled) {
      const filled = this.send(orders, ts, momentumSignal.side, price, momentumSignal.reason, 'scalp', momentumSignal.side === 'sell' ? Infinity : this.cfg.orderUsd);
      if (filled) { this.cooldownGateThisTick = false; this.touchEquity(ts); return orders; }
    }
    if (this.cfg.gridEnabled) this.checkGrid(ts, price, orders);
    this.cooldownGateThisTick = false;
    this.touchEquity(ts);
    return orders;
  }

  setConfig(cfg: Config): void {
    const gridChanged = cfg.gridLevels !== this.cfg.gridLevels || cfg.gridStepBps !== this.cfg.gridStepBps;
    const signalChanged = cfg.candleSec !== this.cfg.candleSec || cfg.moveBps !== this.cfg.moveBps
      || cfg.confirmCandles !== this.cfg.confirmCandles || cfg.momentumEnabled !== this.cfg.momentumEnabled;
    this.cfg = { ...cfg };
    this.venue.setConfig(cfg);
    if (signalChanged) { this.cur = null; this.agree = 0; this.agreeSide = null; }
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
      feedStale: this.feedStale,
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

  private pushTick(ts: number, price: number): { side: Side; reason: string } | null {
    const { candleSec } = this.cfg;
    const bucket = Math.floor(ts / (candleSec * 1000));
    if (!this.cur) {
      this.cur = { bucket, ts, open: price, high: price, low: price, close: price };
      return null;
    }
    if (bucket === this.cur.bucket) {
      this.cur.high = Math.max(this.cur.high, price);
      this.cur.low = Math.min(this.cur.low, price);
      this.cur.close = price;
      return null;
    }
    const signal = this.closeCandle();
    this.cur = { bucket, ts, open: price, high: price, low: price, close: price };
    return signal;
  }

  private closeCandle(): { side: Side; reason: string } | null {
    const c = this.cur;
    if (!c) return null;
    const closed: Candle = { ts: c.ts, open: c.open, high: c.high, low: c.low, close: c.close };
    this.candles.push(closed);
    if (this.candles.length > MAX_CANDLES) this.candles.shift();
    this.cur = null;

    // One candle of the pause is used up at each close.
    if (this.cooldownLeft > 0) this.cooldownLeft -= 1;

    if (!this.cfg.momentumEnabled) { this.agree = 0; this.agreeSide = null; return null; }
    const { moveBps, confirmCandles } = this.cfg;
    const move = ((closed.close - closed.open) / closed.open) * BPS;
    this.lastCandleMoveBps = move;
    // The move must clear moveBps after the fee round trip.
    const need = moveBps + this.roundTripBps;
    const side: Side | null = move <= -need ? 'buy' : move >= need ? 'sell' : null;

    if (!side) {
      this.agree = 0;
      this.agreeSide = null;
      return null;
    }
    if (this.agreeSide === side) this.agree += 1;
    else {
      this.agreeSide = side;
      this.agree = 1;
    }
    if (this.agree < Math.max(1, confirmCandles)) return null;
    return { side, reason: 'candle ' + move.toFixed(1) + ' bps' };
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

  private checkGrid(ts: number, price: number, orders: OrderIntent[]): void {
    if (!this.cfg.gridEnabled || !this.gridPays) return;
    const { gridLevels, gridStepBps, orderUsd } = this.cfg;
    const edge = this.anchor * (1 + (gridLevels * gridStepBps) / BPS);
    const lowEdge = this.anchor * (1 - (gridLevels * gridStepBps) / BPS);
    if (price > edge || price < lowEdge) { this.anchor = price; this.buildGrid(); return; }
    // Execute only the first level crossed in the direction of travel.
    const crossedDown = this.grid.filter((line) => line.side === 'buy' && this.prevPrice > line.price && price <= line.price).sort((a,b) => b.price-a.price)[0];
    const crossedUp = this.grid.filter((line) => line.side === 'sell' && this.prevPrice < line.price && price >= line.price).sort((a,b) => a.price-b.price)[0];
    if (crossedDown) {
      this.send(orders, ts, 'buy', price, 'grid buy ' + crossedDown.price.toFixed(3), 'grid', orderUsd);
    } else if (crossedUp && this.gridLotsSol > EPS) {
      const expectedFill = price * (1 - this.cfg.slippageBps / BPS);
      const expectedNetPerSol = expectedFill * (1 - this.cfg.feeBps / BPS);
      const gridCostPerSol = this.gridLotsCostUsd / this.gridLotsSol;
      // Re-anchoring must never turn a grid exit into a loss-making dump.
      if (expectedNetPerSol <= gridCostPerSol) return;
      const sellUsd = Math.min(orderUsd, this.gridLotsSol * expectedFill);
      this.send(orders, ts, 'sell', price, 'grid sell ' + crossedUp.price.toFixed(3), 'grid', sellUsd);
    }
  }

  // --- risk ----------------------------------------------------------------

  private checkRisk(ts: number, price: number, orders: OrderIntent[]): boolean {
    if (this.sol <= EPS || this.avgCostUsd <= 0) return false;
    const exitFill = price * (1 - this.cfg.slippageBps / BPS);
    const netExitPerSol = exitFill * (1 - this.cfg.feeBps / BPS);
    const pnlBps = (netExitPerSol / this.avgCostUsd - 1) * BPS;
    if (pnlBps >= this.cfg.takeProfitBps) {
      this.send(orders, ts, 'sell', price, 'take profit +' + pnlBps.toFixed(0) + ' bps', 'scalp', Infinity);
      return true;
    }
    if (pnlBps <= -this.cfg.stopLossBps) {
      const fill = this.send(orders, ts, 'sell', price, 'stop loss ' + pnlBps.toFixed(0) + ' bps', 'scalp', Infinity);
      if (fill) this.cooldownLeft = this.cfg.cooldownCandles;
      return true;
    }
    return false;
  }

  // --- orders --------------------------------------------------------------

  /**
   * Check the strategy gates, then hand the order to the venue. A buy stays off
   * during the stop-loss pause and after the day loss limit.
   */
  private send(
    orders: OrderIntent[],
    ts: number,
    side: Side,
    price: number,
    reason: string,
    kind: 'grid' | 'scalp',
    limitUsd = this.cfg.orderUsd,
  ): Trade | null {
    if (side === 'buy' && (this.cooldownGateThisTick || this.cooldownLeft > 0 || this.dayBlocked)) return null;
    const order: OrderIntent = {
      ts, side, price, reason, kind, limitUsd,
      ...(kind === 'grid' && side === 'sell' && this.gridLotsSol > EPS
        ? { costBasisUsdPerSol: this.gridLotsCostUsd / this.gridLotsSol }
        : {}),
    };
    const fill = this.venue.submit(order);
    if (!fill) return null;
    orders.push(order);
    if (kind === 'grid' && side === 'buy') {
      this.gridLotsSol += fill.sol;
      this.gridLotsCostUsd += fill.usd;
    }
    if (kind === 'grid' && side === 'sell' && this.gridLotsSol > EPS) {
      const allocatedCost = (this.gridLotsCostUsd / this.gridLotsSol) * fill.sol;
      this.gridLotsSol = Math.max(0, this.gridLotsSol - fill.sol);
      this.gridLotsCostUsd = Math.max(0, this.gridLotsCostUsd - allocatedCost);
    }
    if (kind === 'scalp' && side === 'sell') {
      this.gridLotsSol = 0;
      this.gridLotsCostUsd = 0;
    }
    return fill;
  }

  private touchEquity(ts: number): void {
    const e = this.equityUsd;
    if (e > this.peakEquity) this.peakEquity = e;
    const dd = ((this.peakEquity - e) / this.peakEquity) * 100;
    if (dd > this.maxDdPct) this.maxDdPct = dd;
    this.dayPnlUsd = e - this.dayStartEquity;
    if (this.cfg.dailyLossLimitUsd > 0 && this.dayPnlUsd <= -this.cfg.dailyLossLimitUsd) this.dayBlocked = true;
    void ts;
  }
}
