import type { Stats } from '../lib/types';

const usd = (v: number) => `$${v.toFixed(2)}`;

export function StatsBar({ stats }: { stats: Stats }) {
  const cards = [
    { label: 'Equity', value: usd(stats.equityUsd), tone: '' },
    { label: 'Available cash', value: usd(stats.cashUsd), tone: '' },
    { label: 'SOL holdings', value: `${stats.sol.toFixed(5)} SOL`, tone: '', token: true },
    { label: 'Open position', value: usd(stats.positionUsd), tone: '' },
    { label: 'Net P&L', value: `${stats.pnlUsd >= 0 ? '+' : '−'}${usd(Math.abs(stats.pnlUsd))}`, tone: stats.pnlUsd >= 0 ? 'good' : 'bad' },
    { label: 'Daily P&L', value: `${stats.dayPnlUsd >= 0 ? '+' : '−'}${usd(Math.abs(stats.dayPnlUsd))}`, tone: stats.dayPnlUsd >= 0 ? 'good' : 'bad' },
  ];
  return (
    <section className="stats terminal-stats" aria-label="Paper portfolio summary">
      {cards.map((card) => (
        <div key={card.label} className={`stat ${card.tone}`}>
          <span className="stat-label">{card.token && <i className="token-logo sol" aria-hidden="true" />} {card.label}</span>
          <strong className="stat-value">{card.value}</strong>
        </div>
      ))}
    </section>
  );
}
