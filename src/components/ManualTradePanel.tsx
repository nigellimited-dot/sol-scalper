import { useEffect, useState } from 'react';
import { estimateManualPnl, openManualTrade, settleExpiredManualTrades, type ManualBook, type ManualTrade } from '../lib/manual';

interface Props {
  book: ManualBook;
  price: number;
  health: 'connecting' | 'healthy' | 'error';
  running: boolean;
  dayBlocked: boolean;
  maxOpenStakeUsd: number;
  feeBps: number;
  slippageBps: number;
  onChange: (book: ManualBook) => void;
}

function money(value: number): string {
  return (value < 0 ? '−' : '') + '$' + Math.abs(value).toFixed(2);
}
function countdown(ms: number): string {
  const seconds = Math.max(0, Math.ceil(ms / 1000));
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
}
function outcome(trade: ManualTrade): 'WIN' | 'LOSS' | 'EVEN' {
  return (trade.pnlUsd ?? 0) > 0.000001 ? 'WIN' : (trade.pnlUsd ?? 0) < -0.000001 ? 'LOSS' : 'EVEN';
}
function durationLabel(trade: ManualTrade): string {
  const seconds = Math.round((trade.expiresAt - trade.openedAt) / 1000);
  return seconds < 60 ? seconds + ' sec' : (seconds / 60) + ' min';
}

export function ManualTradePanel(props: Props) {
  const { book, price, health, running, dayBlocked, maxOpenStakeUsd, feeBps, slippageBps, onChange } = props;
  const [now, setNow] = useState(() => Date.now());
  const [stake, setStake] = useState(10);
  const [duration, setDuration] = useState(30);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 250);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (health !== 'healthy' || price <= 0) return;
    const next = settleExpiredManualTrades(book, price, now, feeBps, slippageBps);
    if (next !== book) onChange(next);
  }, [now, health, price, book, feeBps, slippageBps, onChange]);

  const openTrades = book.trades.filter(trade => trade.status === 'open');
  const settledTrades = book.trades.filter(trade => trade.status === 'settled').slice(0, 6);
  const latestSettled = settledTrades[0];
  const openStake = openTrades.reduce((sum, trade) => sum + trade.stakeUsd, 0);
  const openPnl = health === 'healthy' ? openTrades.reduce((sum, trade) => sum + estimateManualPnl(trade, price, feeBps, slippageBps), 0) : null;
  const realizedPnl = book.trades.filter(trade => trade.status === 'settled').reduce((sum, trade) => sum + (trade.pnlUsd ?? 0), 0);
  const ready = health === 'healthy' && running && price > 0 && !dayBlocked
    && stake >= 5 && stake <= 200 && stake <= book.balanceUsd
    && openStake + stake <= maxOpenStakeUsd;
  const blockReason = !running ? 'Resume the market feed to place a timed paper trade.'
    : health !== 'healthy' || price <= 0 ? 'Waiting for a fresh SOL/USDC DEX quote.'
    : dayBlocked ? 'Daily loss guard is active; new entries are blocked.'
    : stake > book.balanceUsd ? 'Manual paper balance is too low for this stake.'
    : openStake + stake > maxOpenStakeUsd ? 'Manual open-position limit reached.'
    : null;

  const enter = (side: 'buy' | 'sell') => {
    if (!ready) return;
    const next = openManualTrade(book, side, stake, duration, price, now, feeBps, slippageBps, maxOpenStakeUsd);
    if (next !== book) onChange(next);
  };

  return (
    <section className="panel manual-panel" aria-label="Manual timed paper trading">
      <div className="panel-head">
        <div><h2>Manual trading</h2><p className="muted small">Timed long / short · separate paper ledger</p></div>
        <span className="manual-mode">MANUAL</span>
      </div>
      <div className="manual-balance-grid">
        <div><span>Available balance</span><strong>{money(book.balanceUsd)}</strong></div>
        <div><span>Open P&amp;L</span><strong className={openPnl === null ? '' : openPnl >= 0 ? 'good' : 'bad'}>{openPnl === null ? '—' : money(openPnl)}</strong></div>
        <div><span>Realized P&amp;L</span><strong className={realizedPnl >= 0 ? 'good' : 'bad'}>{money(realizedPnl)}</strong></div>
      </div>
      <div className="manual-market-row">
        <span>SOL / USDC</span><strong>{price > 0 && health === 'healthy' ? '$' + price.toFixed(3) : '—'}</strong>
        <span className={health === 'healthy' && running ? 'good' : 'bad'}>{health === 'healthy' && running ? 'LIVE FEED' : 'FEED HELD'}</span>
      </div>
      <div className="manual-controls">
        <label>Stake (USD)
          <input aria-label="Manual stake in USD" type="number" min="5" max="200" step="5" value={stake}
            onChange={event => setStake(Number(event.target.value))} />
        </label>
        <label>Trade duration
          <select aria-label="Manual trade duration" value={duration} onChange={event => setDuration(Number(event.target.value))}>
            <option value={15}>15 seconds</option>
            <option value={30}>30 seconds</option>
            <option value={60}>1 minute</option>
            <option value={180}>3 minutes</option>
            <option value={300}>5 minutes</option>
          </select>
        </label>
      </div>
      <div className="manual-preview">
        <span>Entry price <b>{price > 0 && health === 'healthy' ? '$' + price.toFixed(3) : 'Waiting for feed'}</b></span>
        <span>Expiry <b>{duration < 60 ? duration + ' sec' : (duration / 60) + ' min'}</b></span>
        <span>Risk reserved <b>{money(stake)}</b></span>
      </div>
      <div className="manual-actions">
        <button type="button" className="manual-buy" disabled={!ready} onClick={() => enter('buy')}>
          <strong>BUY</strong><span>Long · price rises</span>
        </button>
        <button type="button" className="manual-sell" disabled={!ready} onClick={() => enter('sell')}>
          <strong>SELL</strong><span>Short · price falls</span>
        </button>
      </div>
      <p className="manual-note">{blockReason ?? 'Choose stake and expiry, then BUY or SELL. The on-screen timer counts down and the trade settles automatically at expiry on the next fresh DEX quote.'}</p>
      <div className="manual-positions">
        <div className="manual-list-head"><strong>Open positions</strong><span>{openTrades.length} active · {money(openStake)} reserved</span></div>
        {openTrades.length === 0 ? <p className="muted small">No manual positions open.</p> : openTrades.map(trade => {
          const pnl = health === 'healthy' ? estimateManualPnl(trade, price, feeBps, slippageBps) : null;
          const remaining = trade.expiresAt - now;
          return (
            <div className="manual-trade-row" key={trade.id}>
              <div><b className={trade.side}>{trade.side.toUpperCase()}</b><span>{money(trade.stakeUsd)} stake · {durationLabel(trade)}</span></div>
              <div><span>Entry price</span><b>{'
              <div className="manual-countdown-cell"><span>{remaining > 0 ? 'TIME LEFT' : 'EXPIRED · WAITING FOR FRESH QUOTE'}</span><b className="manual-countdown">{remaining > 0 ? countdown(remaining) : '00:00'}</b></div>
              <div><span>Estimated P&amp;L</span><b className={pnl === null ? '' : pnl >= 0 ? 'good' : 'bad'}>{pnl === null ? '—' : money(pnl)}</b></div>
            </div>
          );
        })}
      </div>
      {latestSettled && <div className={'manual-result-card ' + outcome(latestSettled).toLowerCase()} role="status" aria-live="polite">
        <div className="manual-result-top">
          <span>{outcome(latestSettled) === 'WIN' ? 'TRADE WON' : outcome(latestSettled) === 'LOSS' ? 'TRADE LOST' : 'TRADE BREAK-EVEN'}</span>
          <strong>{outcome(latestSettled)}</strong>
        </div>
        <div className="manual-result-amount">
          <span>{(latestSettled.pnlUsd ?? 0) >= 0 ? 'PROFIT' : 'LOSS'}</span>
          <b>{money(latestSettled.pnlUsd ?? 0)}</b>
        </div>
        <div className="manual-result-details">
          <span>{latestSettled.side.toUpperCase()} · {durationLabel(latestSettled)}</span>
          <span>Entry ${latestSettled.entryPrice.toFixed(3)}</span>
          <span>Exit {'$' + (latestSettled.exitPrice ?? 0).toFixed(3)}</span>
        </div>
      </div>}
      {settledTrades.length > 0 && <div className="manual-history">
        <div className="manual-list-head"><strong>Recent settled trades</strong><span>latest 6 · net P&amp;L after estimated costs</span></div>
        {settledTrades.map(trade => {
          const result = outcome(trade);
          return (
            <div className="manual-history-row" key={trade.id}>
              <b className={'manual-outcome ' + result.toLowerCase()}>{result}</b>
              <span>{trade.side.toUpperCase()} · {durationLabel(trade)}</span>
              <span>${trade.entryPrice.toFixed(3)} → {'$' + (trade.exitPrice ?? 0).toFixed(3)}</span>
              <b className={(trade.pnlUsd ?? 0) >= 0 ? 'good' : 'bad'}>{(trade.pnlUsd ?? 0) >= 0 ? 'PROFIT ' : 'LOSS '}{money(trade.pnlUsd ?? 0)}</b>
            </div>
          );
        })}
      </div>}
      <p className="manual-disclaimer">Paper simulation only. 1× directional exposure; fees and slippage are deducted. Results use the first fresh DEX quote at or after expiry, not a guaranteed fixed payout.</p>
    </section>
  );
}
 + trade.entryPrice.toFixed(3)}</b></div>
              <div><span>{remaining > 0 ? 'Expires in' : 'Awaiting quote'}</span><b>{remaining > 0 ? countdown(remaining) : '—'}</b></div>
              <div><span>Open P&amp;L</span><b className={pnl === null ? '' : pnl >= 0 ? 'good' : 'bad'}>{pnl === null ? '—' : money(pnl)}</b></div>
            </div>
          );
        })}
      </div>
      {settledTrades.length > 0 && <div className="manual-history">
        <div className="manual-list-head"><strong>Recent settled</strong><span>latest 6</span></div>
        {settledTrades.map(trade => (
          <div className="manual-history-row" key={trade.id}>
            <span className={trade.side}>{trade.side.toUpperCase()}</span>
            <span>{countdown(trade.expiresAt - trade.openedAt)}</span>
            <span>{money(trade.stakeUsd)}</span>
            <b className={(trade.pnlUsd ?? 0) >= 0 ? 'good' : 'bad'}>{money(trade.pnlUsd ?? 0)}</b>
          </div>
        ))}
      </div>}
      <p className="manual-disclaimer">Paper simulation only. 1× directional exposure; fees and slippage are deducted. This is not a fixed-payout binary option.</p>
    </section>
  );
}
