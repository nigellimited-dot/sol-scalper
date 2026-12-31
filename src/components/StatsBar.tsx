import type { Stats } from '../lib/types';

const usd = (v: number) => `$${v.toFixed(2)}`;

export function StatsBar({ stats }: { stats: Stats }) {
  const cards = [
    { label: 'Equity', value: usd(stats.equityUsd), tone: '' },
    { label: 'Available cash', value: usd(stats.cashUsd), tone: '' },
    { label: 'SOL holdings', value: `${stats.sol.toFixed(5)} SOL`, tone: '' },
    { label: 'Avg. entry', value: stats.avgCostUsd > 0 ? usd(stats.avgCostUsd) : '—', tone: '' },
    { label: 'Profit / loss', value: `${stats.pnlUsd >= 0 ? '+' : ''}${usd(stats.pnlUsd)}`, tone: stats.pnlUsd >= 0 ? 'good' : 'bad' },
    { label: 'Return', value: `${stats.pnlPct >= 0 ? '+' : ''}${stats.pnlPct.toFixed(2)}%`, tone: stats.pnlPct >= 0 ? 'good' : 'bad' },
    { label: 'Position', value: usd(stats.positionUsd), tone: '' },
    { label: 'Trades', value: `${stats.trades}`, tone: '' },
    { label: 'Win rate', value: `${stats.winRate.toFixed(0)}%`, tone: stats.winRate >= 50 ? 'good' : 'bad' },
    { label: 'Max drawdown', value: `${stats.maxDdPct.toFixed(2)}%`, tone: stats.maxDdPct > 10 ? 'bad' : '' },
    { label: 'Last candle', value: `${stats.lastCandleMoveBps >= 0 ? '+' : ''}${stats.lastCandleMoveBps.toFixed(0)} bps`, tone: '' },
  ];
  return (
    <div className="stats">
      {cards.map((c) => (
        <div key={c.label} className={`stat ${c.tone}`}>
          <span className="stat-label">{c.label}</span>
          <strong className="stat-value">{c.value}</strong>
        </div>
      ))}
    </div>
  );
}
