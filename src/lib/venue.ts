import type { Config, OrderIntent, Trade } from './types';

const BPS = 10_000;
const EPS = 1e-9;
const MAX_TRADES = 400;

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
  private mark = 0;
  private nextId = 1;

  constructor(cfg: Config, startUsd = 1000) {
    this.cfg = { ...cfg };
    this.startUsd = Number.isFinite(startUsd) && startUsd > 0 ? startUsd : 0;
    this.cashUsd = this.startUsd;
  }

  setConfig(cfg: Config): void { this.cfg = { ...cfg }; }

  markPrice(price: number): void {
    if (Number.isFinite(price) && price > 0) this.mark = price;
  }

  get positionUsd(): number { return this.sol * (this.mark || this.avgCostUsd); }
  get equityUsd(): number { return this.cashUsd + this.positionUsd; }

  submit(order: OrderIntent): Trade | null {
    if (!Number.isFinite(order.price) || order.price <= 0
      || !Number.isFinite(this.cfg.feeBps) || this.cfg.feeBps < 0 || this.cfg.feeBps >= BPS
      || !Number.isFinite(this.cfg.slippageBps) || this.cfg.slippageBps < 0 || this.cfg.slippageBps >= BPS) return null;
    return order.side === 'buy' ? this.buy(order) : this.sell(order);
  }

  private buy(order: OrderIntent): Trade | null {
    const { maxPositionUsd, feeBps, slippageBps } = this.cfg;
    if (!Number.isFinite(order.limitUsd) || order.limitUsd <= 0
      || !Number.isFinite(maxPositionUsd) || maxPositionUsd <= 0) return null;
    const remaining = maxPositionUsd - this.positionUsd;
    const usd = Math.min(order.limitUsd, this.cashUsd, remaining);
    if (!Number.isFinite(usd) || usd < 1) return null;
    const fill = order.price * (1 + slippageBps / BPS);
    const fee = (usd * feeBps) / BPS;
    const amount = (usd - fee) / fill;
    if (!Number.isFinite(fill) || fill <= 0 || !Number.isFinite(amount) || amount <= 0) return null;
    const cost = this.avgCostUsd * this.sol + usd;
    this.cashUsd -= usd;
    this.sol += amount;
    this.avgCostUsd = this.sol > EPS ? cost / this.sol : 0;
    this.feesUsd += fee;
    this.count(order.kind);
    return this.record({ ts: order.ts, side: 'buy', price: fill, sol: amount, usd, feeUsd: fee, reason: order.reason });
  }

  private sell(order: OrderIntent): Trade | null {
    if (this.sol <= EPS || Number.isNaN(order.limitUsd) || order.limitUsd <= 0) return null;
    const { feeBps, slippageBps } = this.cfg;
    const fill = order.price * (1 - slippageBps / BPS);
    if (!Number.isFinite(fill) || fill <= 0) return null;
    const amount = Math.min(this.sol, order.limitUsd / fill);
    const gross = amount * fill;
    const fee = (gross * feeBps) / BPS;
    const net = gross - fee;
    const totalCostBasis = this.avgCostUsd * this.sol;
    const costBasisPerSol = Number.isFinite(order.costBasisUsdPerSol) && (order.costBasisUsdPerSol ?? -1) >= 0
      ? order.costBasisUsdPerSol as number
      : this.avgCostUsd;
    const allocatedCostBasis = costBasisPerSol * amount;
    const pnl = (fill - costBasisPerSol) * amount - fee;
    if (!Number.isFinite(amount) || amount <= 0 || !Number.isFinite(net) || net < 0
      || !Number.isFinite(allocatedCostBasis) || allocatedCostBasis > totalCostBasis + EPS) return null;
    this.cashUsd += net;
    this.sol -= amount;
    this.feesUsd += fee;
    this.realizedUsd += pnl;
    if (pnl > 0) this.wins += 1;
    else if (pnl < 0) this.losses += 1;
    if (this.sol <= EPS) { this.sol = 0; this.avgCostUsd = 0; }
    else this.avgCostUsd = Math.max(0, totalCostBasis - allocatedCostBasis) / this.sol;
    this.count(order.kind);
    return this.record({ ts: order.ts, side: 'sell', price: fill, sol: amount, usd: net, feeUsd: fee, reason: order.reason, pnlUsd: pnl });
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
