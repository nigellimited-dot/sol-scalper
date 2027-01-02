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
function resultLabel(trade: ManualTrade): 'WIN' | 'LOSS' | 'BREAK EVEN' {
  return (trade.pnlUsd ?? 0) > 0.005 ? 'WIN' : (trade.pnlUsd ?? 0) < -0.005 ? 'LOSS' : 'BREAK EVEN';
}

export function ManualTradePanel(props: Props) {
  const { book, price, health, running, dayBlocked, maxOpenStakeUsd, feeBps, slippageBps, onChange } = props;
  const [now, setNow] = useState(() => Date.now());
  const [stake, setStake] = useState(10);
  const [duration, setDuration] = useState(30);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 200);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    if (health !== 'healthy' || price <= 0) return;
    const next = settleExpiredManualTrades(book, price, now, feeBps, slippageBps);
    if (next !== book) onChange(next);
  }, [now, health, price, book, feeBps, slippageBps, onChange]);

  const openTrades = book.trades.filter(trade => trade.status === 'open');
  const settledTrades = book.trades.filter(trade => trade.status === 'settled').slice(0, 8);
  const latestSettled = settledTrades[0];
  const openStake = openTrades.reduce((sum, trade) => sum + trade.stakeUsd, 0);
  const openPnl = health === 'healthy' ? openTrades.reduce((sum, trade) => sum + estimateManualPnl(trade, price, feeBps, slippageBps), 0) : null;
  const realizedPnl = book.trades.filter(trade => trade.status === 'settled').reduce((sum, trade) => sum + (trade.pnlUsd ?? 0), 0);
  const ready = health === 'healthy' && running && price > 0 && !dayBlocked
    && Number.isFinite(stake) && stake >= 5 && stake <= 200 && stake <= book.balanceUsd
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
        <span className="manual-mode">PAPER ONLY</span>
      </div>
      <div className="manual-balance-grid">
        <div><span>Available balance</span><strong>{money(book.balanceUsd)}</strong></div>
        <div><span>Open P&amp;L</span><strong className={openPnl === null ? '' : openPnl >= 0 ? 'good' : 'bad'}>{openPnl === null ? '—' : money(openPnl)}</strong></div>
        <div><span>Realized P&amp;L</span><strong className={realizedPnl >= 0 ? 'good' : 'bad'}>{money(realizedPnl)}</strong></div>
      </div>
      <div className="manual-market-row">
        <span>SOL / USD</span><strong>{price > 0 && health === 'healthy' ? '$' + price.toFixed(3) : '—'}</strong>
        <span className={health === 'healthy' && running ? 'good' : 'bad'}>{health === 'healthy' && running ? 'LIVE DEX' : 'FEED HELD'}</span>
      </div>
      <p className="manual-price-note">Live market price is read-only and comes from the SOL/USDC DEX quote. Edit your stake and trade duration below.</p>
      <div className="manual-controls">
        <label>Trade amount (USD)
          <input aria-label="Manual stake in USD" type="number" min="5" max="200" step="1" value={stake}
            onChange={event => setStake(event.target.value === '' ? 0 : Number(event.target.value))} />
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
        <span>Amount at risk <b>{money(stake)}</b></span>
      </div>
      <div className="manual-actions">
        <button type="button" className="manual-buy" disabled={!ready} onClick={() => enter('buy')}>
          <strong>BUY</strong><span>Profit if price rises</span>
        </button>
        <button type="button" className="manual-sell" disabled={!ready} onClick={() => enter('sell')}>
          <strong>SELL</strong><span>Profit if price falls</span>
        </button>
      </div>
      <p className="manual-note">{blockReason ?? 'Select your amount and duration. The countdown starts as soon as you open BUY or SELL.'}</p>

      {openTrades.length > 0 && <div className="manual-active-timer" aria-live="polite">
        <div className="manual-active-head"><span><i className="dot on" /> TRADE TIMER ACTIVE</span><b>{openTrades.length} OPEN</b></div>
        {openTrades.map(trade => {
          const remaining = trade.expiresAt - now;
          const total = trade.expiresAt - trade.openedAt;
          const progress = Math.max(0, Math.min(100, (Math.max(0, remaining) / total) * 100));
          const pnl = health === 'healthy' ? estimateManualPnl(trade, price, feeBps, slippageBps) : null;
          return (
            <div className="manual-countdown-card" key={trade.id}>
              <div className="manual-countdown-top">
                <div><b className={trade.side}>{trade.side.toUpperCase()}</b><span>{money(trade.stakeUsd)} trade</span></div>
                <strong className={remaining > 0 ? 'counting' : 'awaiting'}>{remaining > 0 ? countdown(remaining) : '00:00'}</strong>
              </div>
              <div className="manual-countdown-track"><span style={{ width: (100 - progress) + '%' }} /></div>
              <div className="manual-countdown-bottom">
                <span>{remaining > 0 ? 'TIME REMAINING' : health === 'healthy' ? 'SETTLING' : 'EXPIRED · WAITING FOR LIVE QUOTE'}</span>
                <b className={pnl === null ? '' : pnl >= 0 ? 'good' : 'bad'}>{pnl === null ? 'P&L —' : 'P&L ' + money(pnl)}</b>
              </div>
            </div>
          );
        })}
        <p className="manual-timer-foot">At zero, settlement waits for the next fresh DEX quote. The result is never calculated from a stale or manually edited price.</p>
      </div>}

      {latestSettled && <div className={'manual-result ' + (resultLabel(latestSettled) === 'WIN' ? 'win' : resultLabel(latestSettled) === 'LOSS' ? 'loss' : 'even')} role="status" aria-live="polite">
        <div><span>LAST TRADE RESULT</span><strong>{resultLabel(latestSettled)}</strong></div>
        <div><span>{latestSettled.side.toUpperCase()} · {money(latestSettled.stakeUsd)} stake</span><b>{(latestSettled.pnlUsd ?? 0) > 0 ? '+' : ''}{money(latestSettled.pnlUsd ?? 0)}</b></div>
        <p>{(latestSettled.pnlUsd ?? 0) > 0 ? 'Profit added to your available paper balance.' : (latestSettled.pnlUsd ?? 0) < 0 ? 'Loss deducted from your paper balance.' : 'Trade closed at break-even after estimated costs.'}</p>
      </div>}

      <div className="manual-positions">
        <div className="manual-list-head"><strong>Open positions</strong><span>{openTrades.length} active · {money(openStake)} reserved</span></div>
        {openTrades.length === 0 ? <p className="muted small">No manual positions open.</p> : openTrades.map(trade => {
          const pnl = health === 'healthy' ? estimateManualPnl(trade, price, feeBps, slippageBps) : null;
          const remaining = trade.expiresAt - now;
          return (
            <div className="manual-trade-row" key={trade.id}>
              <div><b className={trade.side}>{trade.side.toUpperCase()}</b><span>{money(trade.stakeUsd)} stake</span></div>
              <div><span>Entry</span><b>{'$' + trade.entryPrice.toFixed(3)}</b></div>
              <div><span>{remaining > 0 ? 'Expires in' : 'Awaiting quote'}</span><b>{remaining > 0 ? countdown(remaining) : '—'}</b></div>
              <div><span>Open P&amp;L</span><b className={pnl === null ? '' : pnl >= 0 ? 'good' : 'bad'}>{pnl === null ? '—' : money(pnl)}</b></div>
            </div>
          );
        })}
      </div>
      {settledTrades.length > 0 && <div className="manual-history">
        <div className="manual-list-head"><strong>Trade results</strong><span>latest {settledTrades.length}</span></div>
        {settledTrades.map(trade => {
          const outcome = resultLabel(trade);
          return (
            <div className="manual-history-row" key={trade.id}>
              <span className={trade.side}>{trade.side.toUpperCase()}</span>
              <span>{countdown(trade.expiresAt - trade.openedAt)}</span>
              <span className={outcome === 'WIN' ? 'good' : outcome === 'LOSS' ? 'bad' : ''}>{outcome}</span>
              <b className={(trade.pnlUsd ?? 0) >= 0 ? 'good' : 'bad'}>{(trade.pnlUsd ?? 0) > 0 ? '+' : ''}{money(trade.pnlUsd ?? 0)}</b>
            </div>
          );
        })}
      </div>}
      <p className="manual-disclaimer">Paper simulation only. Directional exposure is 1×; estimated fees and slippage are deducted. This is not a fixed-payout binary option or a real DEX order.</p>
    </section>
  );
}
