import { Fragment } from 'react';
import type { GridLine } from '../lib/types';

export function GridLadder({ grid, price }: { grid: GridLine[]; price: number }) {
  if (grid.length === 0) return <p className="muted small">No grid levels. Set levels above 0.</p>;
  const levels = [...grid].sort((a, b) => b.price - a.price);
  const nearest = grid.reduce(
    (best, g) => (Math.abs(g.price - price) < Math.abs(best - price) ? g.price : best),
    grid[0].price,
  );

  // Put the live price in its place between the levels.
  const found = price > 0 ? levels.findIndex((g) => g.price < price) : -1;
  const markerAt = price > 0 ? (found === -1 ? levels.length : found) : -1;

  const marker = (
    <div className="ladder-price-mark">
      <span>LIVE</span>
      <span>${price.toFixed(3)}</span>
    </div>
  );

  return (
    <div className="ladder">
      {levels.map((g, i) => {
        const dist = (g.price / price - 1) * 100;
        return (
          <Fragment key={`${g.side}-${g.price}-${i}`}>
            {i === markerAt && marker}
            <div className={`ladder-row ${g.side} ${g.price === nearest ? 'near' : ''}`}>
              <span className="ladder-side">{g.side === 'buy' ? 'BUY' : 'SELL'}</span>
              <span className="ladder-price">{g.price.toFixed(3)}</span>
              <span className="ladder-dist">
                {dist >= 0 ? '+' : ''}
                {dist.toFixed(2)}%
              </span>
            </div>
          </Fragment>
        );
      })}
      {markerAt === levels.length && marker}
    </div>
  );
}
