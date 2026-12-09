import type { BacktestResult } from '../lib/backtest';
import type { Config } from '../lib/types';

interface Props {
  cfg: Config;
  result: BacktestResult | null;
  onRun: (minutes: number) => void;
}

export function BacktestPanel({ cfg, result, onRun }: Props) {
  return (
    <div>
      <div className="panel-head">
        <h2>Backtest</h2>
        <div className="bt-actions">
          <button className="btn" onClick={() => onRun(120)}>
            Run 2h backtest
          </button>
          <button className="btn ghost" onClick={() => onRun(1440)}>
            Run 24h backtest
          </button>
        </div>
      </div>
      <p className="muted small">
        Same rules, same fees, simulated ticks with candle {cfg.candleSec}s, trigger {cfg.moveBps}{' '}
        bps, {cfg.gridLevels} grid levels each side. Day loss limit ${cfg.dailyLossLimitUsd} stops new
        buys. Start balance $1000. Use the 24 hour run to see the day loss limit act.
      </p>
      {result && <p className="muted small">Window: {result.minutes / 60} h · seed {result.seed}</p>}
      {!result && <p className="muted small">No run yet.</p>}
      {result && (
        <div className="bt-grid">
          <div>
            <span>Final equity</span>
            <strong>${result.stats.equityUsd.toFixed(2)}</strong>
          </div>
          <div>
            <span>Return</span>
            <strong className={result.stats.pnlPct >= 0 ? 'good' : 'bad'}>
              {result.stats.pnlPct >= 0 ? '+' : ''}
              {result.stats.pnlPct.toFixed(2)}%
            </strong>
          </div>
          <div>
            <span>Fills</span>
            <strong>{result.stats.trades}</strong>
          </div>
          <div>
            <span>Win rate</span>
            <strong>{result.stats.winRate.toFixed(0)}%</strong>
          </div>
          <div>
            <span>Max drawdown</span>
            <strong className={result.stats.maxDdPct > 10 ? 'bad' : ''}>
              {result.stats.maxDdPct.toFixed(2)}%
            </strong>
          </div>
          <div>
            <span>Fees paid</span>
            <strong>${result.stats.feesUsd.toFixed(2)}</strong>
          </div>
          <div>
            <span>Grid / signal fills</span>
            <strong>
              {result.stats.gridTrades} / {result.stats.scalpTrades}
            </strong>
          </div>
          <div>
            <span>Day P&amp;L</span>
            <strong className={result.stats.dayPnlUsd >= 0 ? 'good' : 'bad'}>
              ${result.stats.dayPnlUsd.toFixed(2)}
            </strong>
          </div>
          <div>
            <span>Day loss limit</span>
            <strong className={result.stats.dayBlocked ? 'bad' : ''}>
              {result.stats.dayLossLimitUsd > 0
                ? `−$${result.stats.dayLossLimitUsd.toFixed(0)}${result.stats.dayBlocked ? ' · hit' : ' · not hit'}`
                : 'off'}
            </strong>
          </div>
          <div>
            <span>SOL move in window</span>
            <strong>
              ${result.startPrice.toFixed(2)} → ${result.finalPrice.toFixed(2)}
            </strong>
          </div>
        </div>
      )}
    </div>
  );
}
