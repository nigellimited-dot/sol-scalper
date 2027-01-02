import { useEffect, useRef, useState } from 'react';
import type { Candle, GridLine, Trade } from '../lib/types';
import type { ManualTrade } from '../lib/manual';
import './Chart.css';

interface Props {
  candles: Candle[];
  current: Candle | null;
  grid: GridLine[];
  trades: Trade[];
  manualTrades: ManualTrade[];
  price: number;
  candleSec: number;
  gridLevels: number;
  gridStepBps: number;
}

const W = 1000;
const H = 440;
const PAD = { top: 34, right: 220, bottom: 42, left: 16 };
const MAX_BARS = 72;
const MARKER_ANIMATION_MS = 950;

export function Chart({ candles, current, grid, trades, manualTrades, price, candleSec, gridLevels, gridStepBps }: Props) {
  // Presentation-only interpolation between real DEX quote samples.
  // Strategy signals, fills, telemetry and P&L use the unmodified quote.
  const [visualPrice, setVisualPrice] = useState(price);
  const visualPriceRef = useRef(price);

  useEffect(() => {
    if (!Number.isFinite(price) || price <= 0) return;
    const startPrice = visualPriceRef.current > 0 ? visualPriceRef.current : price;
    const startTime = performance.now();
    let frame = 0;
    const animate = (now: number) => {
      const progress = Math.min((now - startTime) / MARKER_ANIMATION_MS, 1);
      const eased = 1 - Math.pow(1 - progress, 3);
      const nextPrice = startPrice + (price - startPrice) * eased;
      visualPriceRef.current = nextPrice;
      setVisualPrice(nextPrice);
      if (progress < 1) frame = window.requestAnimationFrame(animate);
    };
    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, [price]);

  const displayPrice = visualPrice > 0 ? visualPrice : price;
  const visualCurrent = current && displayPrice > 0
    ? { ...current, high: Math.max(current.high, displayPrice), low: Math.min(current.low, displayPrice), close: displayPrice }
    : current;
  const all = visualCurrent ? [...candles, visualCurrent] : [...candles];
  const view = all.slice(-MAX_BARS);
  const innerW = W - PAD.left - PAD.right;
  const innerH = H - PAD.top - PAD.bottom;
  const step = innerW / Math.max(view.length, 40);
  const usedW = step * Math.max(view.length, 1);
  const offset = innerW - usedW;

  if (view.length === 0) {
    return <div className="chart-empty">Waiting for the first candles. Keep the bot running for {candleSec * 2} seconds.</div>;
  }

  let min = Infinity;
  let max = -Infinity;
  for (const candle of view) {
    min = Math.min(min, candle.low);
    max = Math.max(max, candle.high);
  }
  if (price > 0) {
    min = Math.min(min, price);
    max = Math.max(max, price);
  }
  const padY = (max - min) * 0.1 || Math.max(price * 0.001, 0.05);
  min -= padY;
  max += padY;

  const y = (value: number) => PAD.top + ((max - value) / (max - min)) * innerH;
  const xAt = (index: number) => PAD.left + offset + index * step + step / 2;
  const markerY = y(displayPrice > 0 ? displayPrice : price);
  const t0 = view[0].ts;
  const t1 = view[view.length - 1].ts + candleSec * 1000;
  const xTime = (ts: number) => PAD.left + offset + ((ts - t0) / Math.max(t1 - t0, 1)) * usedW;
  const ticks = [0, 0.25, 0.5, 0.75, 1].map((fraction) => min + (max - min) * fraction);
  const visibleTrades = trades.filter((trade) => trade.ts >= t0).slice(0, 60);
  // Chart reference levels follow the live quote; the engine's anchored execution
  // grid is unchanged and remains separately visible in the execution ladder.
  const movingGrid = displayPrice > 0 ? Array.from({ length: gridLevels * 2 }, (_, index) => {
    const distance = index < gridLevels ? gridLevels - index : index - gridLevels + 1;
    const side = index < gridLevels ? 'sell' as const : 'buy' as const;
    return { side, price: displayPrice * (1 + (side === 'sell' ? 1 : -1) * distance * gridStepBps / 10_000) };
  }) : [];
  const visibleManualTrades = manualTrades.filter((trade) => trade.openedAt >= t0 || (trade.settledAt ?? 0) >= t0).slice(0, 30);

  return (
    <svg className="chart chart-expert" viewBox={`0 0 ${W} ${H}`} role="img"
      aria-label="SOL/USDC live candlestick chart with a smoothly moving price marker">
      <defs>
        <linearGradient id="chart-live-tag" x1="0" x2="1" y1="0" y2="1">
          <stop offset="0%" stopColor="#315d9b" /><stop offset="100%" stopColor="#1b3154" />
        </linearGradient>
        <linearGradient id="candle-up-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#8bffd0" /><stop offset="100%" stopColor="#13b978" /></linearGradient>
        <linearGradient id="candle-down-fill" x1="0" x2="0" y1="0" y2="1"><stop offset="0%" stopColor="#ffb0ba" /><stop offset="100%" stopColor="#dc3655" /></linearGradient>
        <filter id="chart-candle-glow" x="-80%" y="-80%" width="260%" height="260%">
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge><feMergeNode in="blur" /><feMergeNode in="SourceGraphic" /></feMerge>
        </filter>
      </defs>
      <rect className="axis-gutter" x={W - PAD.right + 1} y={PAD.top - 8} width={PAD.right - 1} height={innerH + 16} />
      {ticks.map((value) => (
        <g key={value}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(value)} y2={y(value)} className="gridline" />
          <text x={W - PAD.right + 10} y={y(value) + 5} className="axis" textAnchor="start">{value.toFixed(4)}</text>
        </g>
      ))}
      {movingGrid.filter((level) => level.price > min && level.price < max).map((level) => (
        <g key={`${level.side}-${level.price}`}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(level.price)} y2={y(level.price)} className={`level ${level.side}`} />
          <text x={PAD.left + 7} y={y(level.price) - 5} className={`level-label ${level.side}`}>
            {level.side === 'buy' ? 'BUY' : 'SELL'} {level.price.toFixed(5)}
          </text>
        </g>
      ))}
      {view.map((candle, index) => {
        const up = candle.close >= candle.open;
        const bodyTop = y(Math.max(candle.open, candle.close));
        const bodyHeight = Math.max(Math.abs(y(candle.open) - y(candle.close)), 2.5);
        const bodyWidth = Math.max(Math.min(step * 0.82, 19), 4);
        const live = Boolean(visualCurrent && index === view.length - 1);
        return (
          <g key={candle.ts} className={`candle ${up ? 'up' : 'down'} ${live ? 'live' : ''}`}>
            <line x1={xAt(index)} x2={xAt(index)} y1={y(candle.high)} y2={y(candle.low)} />
            <rect className="candle-body" x={xAt(index) - bodyWidth / 2} y={bodyTop} width={bodyWidth} height={bodyHeight} />
          </g>
        );
      })}
      {visibleManualTrades.map((trade) => {
        const startX = Math.max(PAD.left, xTime(trade.openedAt));
        const endX = trade.status === 'open' ? W - PAD.right : xTime(trade.settledAt ?? trade.expiresAt);
        return (
          <g key={`manual-${trade.id}`} className={`manual-chart-trade ${trade.side}`}>
            <line x1={startX} x2={Math.max(startX + 8, endX)} y1={y(trade.entryPrice)} y2={y(trade.entryPrice)} className="manual-entry-line" />
            <circle cx={startX} cy={y(trade.entryPrice)} r={5.5} className="manual-entry-dot" />
            <text x={Math.min(startX + 9, W - PAD.right - 112)} y={y(trade.entryPrice) - 9} className="manual-entry-label">
              {trade.side.toUpperCase()} ${trade.stakeUsd.toFixed(0)} · ${trade.entryPrice.toFixed(5)}
            </text>
            {trade.status === 'settled' && trade.exitPrice && <circle cx={xTime(trade.settledAt ?? trade.expiresAt)} cy={y(trade.exitPrice)} r={4.5} className="manual-exit-dot" />}
          </g>
        );
      })}
      {visibleTrades.map((trade, index) => {
        const tx = xTime(trade.ts);
        const ty = y(trade.price);
        const buy = trade.side === 'buy';
        const markerY = ty + (buy ? 28 : -28);
        const labelY = markerY + (buy ? 22 : -13);
        const amount = `${trade.usd.toFixed(0)}`;
        return (
          <g key={trade.id} className={`fill trade-marker ${trade.side}`}>
            <line x1={tx} x2={tx} y1={ty} y2={markerY + (buy ? -8 : 8)} className="trade-marker-stem" />
            <path d={buy ? `M ${tx} ${ty + 2} l -7 12 h 14 z` : `M ${tx} ${ty - 2} l -7 -12 h 14 z`} className="trade-marker-arrow" />
            <rect x={Math.max(PAD.left, Math.min(tx - 34, W - PAD.right - 70))} y={labelY - 12} width="68" height="20" rx="5" className="trade-marker-tag" />
            <text x={Math.max(PAD.left + 34, Math.min(tx, W - PAD.right - 36))} y={labelY + 2} textAnchor="middle" className="trade-marker-text">{buy ? 'BUY' : 'SELL'} {amount}</text>
          </g>
        );
      })}
      {displayPrice > 0 && (
        <g className="live-price-marker">
          <line x1={PAD.left} x2={W - PAD.right} y1={markerY} y2={markerY} className="last-price" />
          <circle cx={W - PAD.right - 7} cy={markerY} r={5.5} className="last-pulse" />
          <rect x={W - PAD.right + 3} y={markerY - 15} width={PAD.right - 8} height={30} className="last-tag" />
          <text x={W - PAD.right + 11} y={markerY + 5} className="last-text">{displayPrice.toFixed(5)}</text>
        </g>
      )}
      <text x={PAD.left + 2} y={18} className="chart-live-caption">LIVE SOL / USDC</text>
      <text x={W - PAD.right + 10} y={18} className="chart-axis-caption">PRICE</text>
      {(usedW < 120 ? [1] : usedW < 300 ? [0, 1] : [0, 1 / 3, 2 / 3, 1]).map((fraction) => {
        const timestamp = t0 + (t1 - t0 - candleSec * 1000) * fraction;
        const anchor = fraction === 0 ? 'start' : fraction === 1 ? 'end' : 'middle';
        const tx = fraction === 0 ? PAD.left + offset + 2 : fraction === 1 ? PAD.left + offset + usedW - 2 : xTime(timestamp);
        return <text key={fraction} x={tx} y={H - 12} className="time" textAnchor={anchor}>
          {new Date(timestamp).toLocaleTimeString([], { hour12: false })}
        </text>;
      })}
      <text x={PAD.left + 2} y={H - 12} className="chart-interval">
        {candleSec >= 60 ? `${candleSec / 60}m` : `${candleSec}s`} · {view.length} candles
      </text>
    </svg>
  );
}
