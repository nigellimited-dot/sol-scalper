import type { Trade } from '../lib/types';

export function TradeLog({ trades }: { trades: Trade[] }) {
  if (trades.length === 0) return <p className="muted small">No fills yet.</p>;
  return (
    <div className="log">
      <div className="log-row head">
        <span>time</span>
        <span>side</span>
        <span>price</span>
        <span>usd</span>
        <span>reason</span>
      </div>
      {trades.slice(0, 14).map((t) => (
        <div key={t.id} className={`log-row ${t.side}`}>
          <span>{new Date(t.ts).toLocaleTimeString([], { hour12: false })}</span>
          <span className="side">{t.side.toUpperCase()}</span>
          <span>{t.price.toFixed(3)}</span>
          <span className="usd">{t.usd.toFixed(2)}</span>
          <span className="reason">
            {t.reason}
            {t.pnlUsd !== undefined && (
              <em className={t.pnlUsd >= 0 ? 'good' : 'bad'}>
                {' '}
                {t.pnlUsd >= 0 ? '+' : ''}
                {t.pnlUsd.toFixed(2)}
              </em>
            )}
          </span>
        </div>
      ))}
    </div>
  );
}
