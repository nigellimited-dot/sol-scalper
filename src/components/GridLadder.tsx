import { Fragment } from 'react';
import type { GridLine } from '../lib/types';

interface Props {
  grid: GridLine[];
  price: number;
  anchor: number;
  gridLevels: number;
  gridStepBps: number;
}

const formatPrice = (value: number) => `$${value.toFixed(5)}`;

export function GridLadder({ grid, price, anchor, gridLevels, gridStepBps }: Props) {
  if (price <= 0) return <p className="muted small">Waiting for a live SOL/USDC quote before drawing the moving reference ladder.</p>;

  // This is a live visual reference ladder. It follows every accepted market
  // quote. The execution grid below remains anchored in TradingEngine and is
  // never silently shifted by this display-only calculation.
  const liveLevels = [];
  for (let i = gridLevels; i >= 1; i -= 1) {
    liveLevels.push({ side: 'sell' as const, price: price * (1 + (i * gridStepBps) / 10_000), distance: i });
  }
  for (let i = 1; i <= gridLevels; i += 1) {
    liveLevels.push({ side: 'buy' as const, price: price * (1 - (i * gridStepBps) / 10_000), distance: i });
  }

  const activeBuys = grid.filter((line) => line.side === 'buy' && line.price < price).sort((a, b) => b.price - a.price);
  const activeSells = grid.filter((line) => line.side === 'sell' && line.price > price).sort((a, b) => a.price - b.price);
  const nextBuy = activeBuys[0];
  const nextSell = activeSells[0];

  return (
    <div className="ladder-wrap">
      <div className="ladder-live-head">
        <span><i className="dot on" /> LIVE REFERENCE LADDER</span>
        <strong>{formatPrice(price)}</strong>
      </div>
      <div className="ladder ladder-moving">
        {liveLevels.map((level, i) => {
          const dist = (level.price / price - 1) * 100;
          return (
            <Fragment key={`${level.side}-${level.distance}`}>
              {i === gridLevels && (
                <div className="ladder-price-mark">
                  <span>LIVE MARKET PRICE</span>
                  <strong>{formatPrice(price)}</strong>
                </div>
              )}
              <div className={`ladder-row ${level.side}`}>
                <span className="ladder-side">{level.side === 'buy' ? 'BUY' : 'SELL'}</span>
                <span className="ladder-price">{formatPrice(level.price)}</span>
                <span className="ladder-dist">{dist >= 0 ? '+' : ''}{dist.toFixed(2)}%</span>
              </div>
            </Fragment>
          );
        })}
      </div>
      <div className="ladder-execution">
        <div className="ladder-execution-head">
          <span>ACTIVE EXECUTION GRID</span>
          <span>Anchor {formatPrice(anchor)}</span>
        </div>
        <div className="ladder-next-levels">
          <div className="buy">
            <span>Next buy trigger</span>
            <strong>{nextBuy ? formatPrice(nextBuy.price) : '—'}</strong>
          </div>
          <div className="sell">
            <span>Next sell trigger</span>
            <strong>{nextSell ? formatPrice(nextSell.price) : '—'}</strong>
          </div>
        </div>
        <p className="muted small">Reference prices show five decimals so small genuine SOL quote changes remain visible. The reference ladder follows each fresh DEX quote. Actual paper orders still trigger at the anchored execution levels above; those levels recenter only when price exits the configured grid range.</p>
      </div>
    </div>
  );
}
