import type { Config, OrderIntent, Trade } from './types';

const BPS = 10_000;
const EPS = 1e-9;
const MAX_TRADES = 400;

/**
 * Paper venue. It is the only place that holds money and fills orders.
 *
 * The strategy sends an order with a side, a price and a USD limit. The venue
 * adds slippage, takes the fee, checks the cash and the position limit, changes
 * the wallet and records the trade. No network and no key: the fill is a
 * simulation, priced from the order.
 *
 * To trade for real, write a second venue with the same `submit` method. The
 * strategy does not change.
 */
export class PaperVenue {
  cfg: Config;
  readonly startUsd: number;
  cashUsd: number;
  sol = 0;
  avgCostUsd = 0;
  feesUsd = 0;
  realizedUsd = 0;
  wins = 0;
  losses = 0;
  gridTrades = 0;
  scalpTrades = 0;
  trades: Trade[] = [];

  /** Last price the strategy saw. Used to value the open position. */
  private mark = 0;
  private nextId = 1;

  constructor(cfg: Config, startUsd = 1000) {
    this.cfg = { ...cfg };
    this.startUsd = startUsd;
    this.cashUsd = startUsd;
  }

  setConfig(cfg: Config): void {
    this.cfg = { ...cfg };
  }

  markPrice(price: number): void {
    if (Number.isFinite(price) && price > 0) this.mark = price;
  }

  get positionUsd(): number {
    return this.sol * (this.mark || this.avgCostUsd);
  }

  get equityUsd(): number {
    return this.cashUsd + this.positionUsd;
  }

  /** Fill one order, or return null when the wallet cannot take it. */
  submit(order: OrderIntent): Trade | null {
    return order.side === 'buy' ? this.buy(order) : this.sell(order);
  }

  private buy(order: OrderIntent): Trade | null {
    const { maxPositionUsd, feeBps, slippageBps } = this.cfg;
    const usd = Math.min(order.limitUsd, this.cashUsd, maxPositionUsd - this.positionUsd);
    if (usd < 1) return null;
    const fill = order.price * (1 + slippageBps / BPS);
    const fee = (usd * feeBps) / BPS;
    const amount = (usd - fee) / fill;
    const cost = this.avgCostUsd * this.sol + usd;
    this.cashUsd -= usd;
    this.sol += amount;
    this.avgCostUsd = this.sol > EPS ? cost / this.sol : 0;
    this.feesUsd += fee;
    this.count(order.kind);
    return this.record({
      ts: order.ts,
      side: 'buy',
      price: fill,
      sol: amount,
      usd,
      feeUsd: fee,
      reason: order.reason,
    });
  }

  private sell(order: OrderIntent): Trade | null {
    if (this.sol <= EPS) return null;
    const { feeBps, slippageBps } = this.cfg;
    const fill = order.price * (1 - slippageBps / BPS);
    const amount = Math.min(this.sol, order.limitUsd / fill);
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
    this.count(order.kind);
    return this.record({
      ts: order.ts,
      side: 'sell',
      price: fill,
      sol: amount,
      usd: net,
      feeUsd: fee,
      reason: order.reason,
      pnlUsd: pnl,
    });
  }

  private count(kind: 'grid' | 'scalp'): void {
    if (kind === 'grid') this.gridTrades += 1;
    else this.scalpTrades += 1;
  }

  private record(trade: Omit<Trade, 'id'>): Trade {
    const full: Trade = { id: this.nextId++, ...trade };
    this.trades.unshift(full);
    if (this.trades.length > MAX_TRADES) this.trades.pop();
    return full;
  }
}
