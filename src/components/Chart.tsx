import { useRef } from 'react';
import type { Candle, GridLine, Trade } from '../lib/types';
import type { ManualTrade } from '../lib/manual';

interface Props {
  candles: Candle[];
  current: Candle | null;
  grid: GridLine[];
  trades: Trade[];
  manualTrades: ManualTrade[];
  price: number;
  candleSec: number;
}

const W = 1000;
const H = 400;
const PAD = { top: 26, right: 66, bottom: 32, left: 12 };
const MAX_BARS = 80;

export function Chart({ candles, current, grid, trades, manualTrades, price, candleSec }: Props) {
  const previousPriceRef = useRef(price);
  const all = current ? [...candles, current] : [...candles];
  const view = all.slice(-MAX_BARS);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  // Keep the bars slim when only a few candles exist yet, and put the block in the middle.
  const step = innerW / Math.max(view.length, 40);
  const usedW = step * Math.max(view.length, 1);
  const offset = innerW - usedW;

  if (view.length === 0) {
    previousPriceRef.current = price;
    return (
      <div className="chart-empty">
        Waiting for the first candles. Keep the bot running for {candleSec * 2} seconds.
      </div>
    );
  }

  // Fit the price axis to the candles. Far grid levels stay out of the scale,
  // so the candles keep a useful height.
  let min = Infinity;
  let max = -Infinity;
  for (const c of view) {
    min = Math.min(min, c.low);
    max = Math.max(max, c.high);
  }
  if (price > 0) {
    min = Math.min(min, price);
    max = Math.max(max, price);
  }
  const padY = (max - min) * 0.08 || 0.5;
  min -= padY;
  max += padY;

  const y = (p: number) => PAD.top + ((max - p) / (max - min)) * innerH;
  const previousY = y(previousPriceRef.current > 0 ? previousPriceRef.current : price);
  const targetY = y(price > 0 ? price : previousPriceRef.current);
  const markerDeltaY = targetY - previousY;
  previousPriceRef.current = price > 0 ? price : previousPriceRef.current;
  const xAt = (i: number) => PAD.left + offset + i * step + step / 2;

  const t0 = view[0].ts;
  const t1 = view[view.length - 1].ts + candleSec * 1000;
  const xTime = (ts: number) => PAD.left + offset + ((ts - t0) / Math.max(t1 - t0, 1)) * usedW;

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((f) => min + (max - min) * f);
  const visibleTrades = trades.filter((t) => t.ts >= t0).slice(0, 60);
  const visibleManualTrades = manualTrades.filter((t) => t.openedAt >= t0 || (t.settledAt ?? 0) >= t0).slice(0, 30);

  return (
    <svg className="chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="SOL price chart">
      {ticks.map((p) => (
        <g key={p}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(p)} y2={y(p)} className="gridline" />
          <text x={W - PAD.right + 6} y={y(p) + 4} className="axis">
            {p.toFixed(2)}
          </text>
        </g>
      ))}

      {grid.filter((g) => g.price > min && g.price < max).map((g) => (
        <g key={`${g.side}-${g.price}`}>
          <line
            x1={PAD.left}
            x2={W - PAD.right}
            y1={y(g.price)}
            y2={y(g.price)}
            className={`level ${g.side}`}
          />
          <text x={PAD.left + 4} y={y(g.price) - 3} className={`level-label ${g.side}`}>
            {g.side === 'buy' ? 'B' : 'S'} {g.price.toFixed(3)}
          </text>
        </g>
      ))}

      {view.map((c, i) => {
        const up = c.close >= c.open;
        const bodyTop = y(Math.max(c.open, c.close));
        const bodyH = Math.max(Math.abs(y(c.open) - y(c.close)), 1.5);
        const w = Math.max(step * 0.58, 2);
        return (
          <g key={c.ts} className={up ? 'candle up' : 'candle down'}>
            <line x1={xAt(i)} x2={xAt(i)} y1={y(c.high)} y2={y(c.low)} />
            <rect x={xAt(i) - w / 2} y={bodyTop} width={w} height={bodyH} />
          </g>
        );
      })}

      {visibleManualTrades.map((t) => {
        const startX = Math.max(PAD.left, xTime(t.openedAt));
        const endX = t.status === 'open' ? W - PAD.right : xTime(t.settledAt ?? t.expiresAt);
        return (
          <g key={'manual-' + t.id} className={'manual-chart-trade ' + t.side}>
            <line x1={startX} x2={Math.max(startX + 8, endX)} y1={y(t.entryPrice)} y2={y(t.entryPrice)} className="manual-entry-line" />
            <circle cx={startX} cy={y(t.entryPrice)} r={5} className="manual-entry-dot" />
            <text x={Math.min(startX + 8, W - PAD.right - 90)} y={y(t.entryPrice) - 7} className="manual-entry-label">{t.side.toUpperCase()} · ${t.entryPrice.toFixed(2)}</text>
            {t.status === 'settled' && t.exitPrice && <circle cx={xTime(t.settledAt ?? t.expiresAt)} cy={y(t.exitPrice)} r={4} className="manual-exit-dot" />}
          </g>
        );
      })}

      {visibleTrades.map((t) => (
        <g key={t.id} className={`fill ${t.side}`}>
          <circle cx={xTime(t.ts)} cy={y(t.price)} r={3.6} />
        </g>
      ))}

      {price > 0 && (
        <g className="live-price-marker" style={{ transform: 'translateY(' + markerDeltaY + 'px)', transition: 'transform 2.25s linear' }}>
          <line x1={PAD.left} x2={W - PAD.right} y1={previousY} y2={previousY} className="last-price" />
          <circle cx={W - PAD.right - 8} cy={previousY} r={4} className="last-pulse" />
          <rect x={W - PAD.right + 2} y={previousY - 9} width={60} height={18} className="last-tag" />
          <text x={W - PAD.right + 8} y={previousY + 4} className="last-text">
            {price.toFixed(2)}
          </text>
        </g>
      )}

      {(usedW < 120 ? [1] : usedW < 300 ? [0, 1] : [0, 1 / 3, 2 / 3, 1]).map((f) => {
        const ts = t0 + (t1 - t0 - candleSec * 1000) * f;
        const anchor = f === 0 ? 'start' : f === 1 ? 'end' : 'middle';
        const tx = f === 0 ? PAD.left + offset + 2 : f === 1 ? PAD.left + offset + usedW - 2 : xTime(ts);
        return (
          <text
            key={f}
            x={tx}
            y={H - 10}
            className="time"
            textAnchor={anchor}
          >
            {new Date(ts).toLocaleTimeString([], { hour12: false })}
          </text>
        );
      })}

      <text x={PAD.left + 2} y={PAD.top - 10} className="axis">
        {candleSec >= 60 ? `${candleSec / 60}m` : `${candleSec}s`} candles · {view.length} bars
      </text>
    </svg>
  );
}
