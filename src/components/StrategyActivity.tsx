import type { Config, GridLine, Trade } from '../lib/types';

interface Props {
  cfg: Config;
  running: boolean;
  health: 'connecting' | 'healthy' | 'error';
  price: number;
  grid: GridLine[];
  lastCandleMoveBps: number;
  roundTripBps: number;
  dayBlocked: boolean;
  cooldownLeft: number;
  positionUsd: number;
  latestTrade?: Trade;
}

const money = (n: number) => '$' + n.toFixed(3);

export function StrategyActivity(props: Props) {
  const {
    cfg, running, health, price, grid, lastCandleMoveBps, roundTripBps,
    dayBlocked, cooldownLeft, positionUsd, latestTrade,
  } = props;
  const requiredMove = cfg.moveBps + roundTripBps;
  const buyLevels = grid.filter((line) => line.side === 'buy' && line.price < price).sort((a, b) => b.price - a.price);
  const nextBuy = buyLevels[0];
  const buyDistanceBps = nextBuy && price > 0 ? ((price - nextBuy.price) / price) * 10_000 : null;
  const blocked = dayBlocked || cooldownLeft > 0 || positionUsd >= cfg.maxPositionUsd;

  const feedMessage = !running
    ? 'Paper session is paused; no new market ticks are processed.'
    : health === 'error'
      ? 'DEX feed unavailable. The engine is holding orders until fresh data returns.'
      : health !== 'healthy' || price <= 0
        ? 'Waiting for the first valid DEX quote.'
        : null;

  const momentumMessage = !cfg.momentumEnabled
    ? 'Momentum strategy is switched off.'
    : feedMessage
      ? feedMessage
      : dayBlocked
        ? 'New buys blocked by the daily loss limit. Protective exits remain active.'
        : cooldownLeft > 0
          ? `New buys paused for ${cooldownLeft} more candle(s) after a stop loss.`
          : positionUsd >= cfg.maxPositionUsd
            ? 'Position limit reached. No additional buy is allowed.'
            : `Last closed candle: ${lastCandleMoveBps >= 0 ? '+' : ''}${lastCandleMoveBps.toFixed(1)} bps. Dip entry needs ≤−${requiredMove.toFixed(1)} bps; recovery exit needs ≥+${requiredMove.toFixed(1)} bps after estimated costs. Waiting for a qualifying close (${cfg.confirmCandles} confirmation candle(s)).`;

  const gridMessage = !cfg.gridEnabled
    ? 'Grid strategy is switched off.'
    : feedMessage
      ? feedMessage
      : !engineGridCanPay(cfg, roundTripBps)
        ? `Grid is idle: ${cfg.gridStepBps} bps spacing does not exceed estimated ${roundTripBps.toFixed(1)} bps round-trip costs.`
        : cfg.gridLevels <= 0 || !nextBuy
          ? 'No lower buy level is currently available in the active grid.'
          : dayBlocked
            ? 'New grid buys blocked by the daily loss limit.'
            : cooldownLeft > 0
              ? `New buys paused for ${cooldownLeft} more candle(s) after a stop loss.`
              : positionUsd >= cfg.maxPositionUsd
                ? 'Position limit reached; grid cannot add another buy.'
                : `Waiting for a downward crossing of the next grid buy level at ${money(nextBuy.price)} (${buyDistanceBps!.toFixed(1)} bps below the current price). Grid sells only use grid-owned inventory.`;

  return (
    <section className="panel strategy-activity" aria-live="polite" data-testid="strategy-activity">
      <div className="panel-head">
        <div>
          <h2>Strategy activity · why no trade?</h2>
          <p className="muted small">Live explanations from current feed, settings and paper ledger. No thresholds are changed.</p>
        </div>
        <span className={blocked ? 'activity-state blocked' : feedMessage ? 'activity-state waiting' : 'activity-state ready'}>
          {blocked ? 'Risk gate active' : feedMessage ? 'Waiting' : 'Monitoring'}
        </span>
      </div>
      <div className="activity-grid">
        <article className="activity-card">
          <div className="activity-card-head"><strong>Grid</strong><span>{cfg.gridEnabled ? 'ON' : 'OFF'}</span></div>
          <p>{gridMessage}</p>
        </article>
        <article className="activity-card">
          <div className="activity-card-head"><strong>Candle momentum</strong><span>{cfg.momentumEnabled ? 'ON' : 'OFF'}</span></div>
          <p>{momentumMessage}</p>
        </article>
      </div>
      <div className="activity-foot">
        <span>Required momentum move: <b>{requiredMove.toFixed(1)} bps</b></span>
        <span>Round-trip cost estimate: <b>{roundTripBps.toFixed(1)} bps</b></span>
        <span>Current paper position: <b>${positionUsd.toFixed(2)}</b></span>
      </div>
      {latestTrade && <p className="activity-last">Last paper fill: <b>{latestTrade.side.toUpperCase()}</b> · {latestTrade.reason} · {money(latestTrade.price)}</p>}
    </section>
  );
}

function engineGridCanPay(cfg: Config, roundTripBps: number): boolean {
  return cfg.gridStepBps > roundTripBps;
}
