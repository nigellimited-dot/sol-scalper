import type { BacktestResult } from '../lib/backtest';
import type { HistoricalBacktestResult } from '../lib/historical';
import type { Config } from '../lib/types';

interface Props {
  cfg: Config;
  result: BacktestResult | null;
  onRun: (minutes: number) => void;
  historicalResult: HistoricalBacktestResult | null;
  historicalError: string | null;
  historicalLoading: boolean;
  canRunHistorical: boolean;
  onRunHistorical: (minutes: number) => void;
}

export function BacktestPanel({ cfg, result, onRun, historicalResult, historicalError, historicalLoading, canRunHistorical, onRunHistorical }: Props) {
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
          <button className="btn" disabled={!canRunHistorical || historicalLoading} onClick={() => onRunHistorical(120)}>
            Run 2h DEX replay
          </button>
          <button className="btn ghost" disabled={!canRunHistorical || historicalLoading} onClick={() => onRunHistorical(1440)}>
            Run 24h DEX replay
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

      <div className="panel-head"><h3>Historical DEX replay</h3><span className="muted small">GeckoTerminal · selected SOL/USDC pool</span></div>
      <p className="muted small">Uses completed 1-minute pool candles. Select 1m candle length before running. Entries execute at the next candle open; intraminute highs/lows are not simulated, so this is a close-only research replay, not proof of profitability.</p>
      {historicalLoading && <p className="muted small">Loading historical pool candles…</p>}
      {historicalError && <p className="muted small bad">{historicalError}</p>}
      {!historicalResult && !historicalError && !historicalLoading && <p className="muted small">No historical replay yet. A live DEX pool must be selected.</p>}
      {historicalResult && (
        <div className="bt-grid">
          <div><span>Final equity</span><strong>${historicalResult.stats.equityUsd.toFixed(2)}</strong></div>
          <div><span>Return</span><strong className={historicalResult.stats.pnlPct >= 0 ? 'good' : 'bad'}>{historicalResult.stats.pnlPct >= 0 ? '+' : ''}{historicalResult.stats.pnlPct.toFixed(2)}%</strong></div>
          <div><span>Completed bars</span><strong>{historicalResult.bars}</strong></div>
          <div><span>Fills</span><strong>{historicalResult.stats.trades}</strong></div>
          <div><span>Max drawdown</span><strong className={historicalResult.stats.maxDdPct > 10 ? 'bad' : ''}>{historicalResult.stats.maxDdPct.toFixed(2)}%</strong></div>
          <div><span>Fees paid</span><strong>${historicalResult.stats.feesUsd.toFixed(2)}</strong></div>
          <div><span>Grid / momentum fills</span><strong>{historicalResult.stats.gridTrades} / {historicalResult.stats.scalpTrades}</strong></div>
          <div><span>Price window</span><strong>${historicalResult.startPrice.toFixed(3)} → ${historicalResult.finalPrice.toFixed(3)}</strong></div>
          <div><span>Replay model</span><strong>1m close-only</strong></div>
        </div>
      )}
    </div>
  );
}
