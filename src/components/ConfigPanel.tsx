import type { Config } from '../lib/types';

interface Props {
  cfg: Config;
  onChange: (cfg: Config) => void;
}

interface RowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  suffix?: string;
  hint?: string;
  onChange: (v: number) => void;
}

function Row({ label, value, min, max, step = 1, suffix, hint, onChange }: RowProps) {
  return (
    <label className="row">
      <span className="row-label">
        {label}
        {hint && <em>{hint}</em>}
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      <span className="row-value">
        {value}
        {suffix ? ` ${suffix}` : ''}
      </span>
    </label>
  );
}

export function ConfigPanel({ cfg, onChange }: Props) {
  const set = (patch: Partial<Config>) => onChange({ ...cfg, ...patch });

  return (
    <div className="config">
      <div className="group-title">Strategy engines</div>
      <div className="row">
        <span className="row-label">Grid strategy<em>range entries and exits</em></span>
        <div className="seg grow">
          <button className={cfg.gridEnabled ? 'active' : ''} onClick={() => set({ gridEnabled: true })}>On</button>
          <button className={!cfg.gridEnabled ? 'active' : ''} onClick={() => set({ gridEnabled: false })}>Off</button>
        </div>
      </div>
      <div className="row">
        <span className="row-label">Momentum strategy<em>closed-candle signals</em></span>
        <div className="seg grow">
          <button className={cfg.momentumEnabled ? 'active' : ''} onClick={() => set({ momentumEnabled: true })}>On</button>
          <button className={!cfg.momentumEnabled ? 'active' : ''} onClick={() => set({ momentumEnabled: false })}>Off</button>
        </div>
      </div>
      <div className="group-title">Candle signal</div>
      <div className="row">
        <span className="row-label">Candle length<em>signal window</em></span>
        <div className="seg grow">
          {[30, 60].map((s) => (
            <button
              key={s}
              className={cfg.candleSec === s ? 'active' : ''}
              onClick={() => set({ candleSec: s })}
            >
              {s >= 60 ? '1m' : `${s}s`}
            </button>
          ))}
        </div>
        <span className="row-value">{cfg.candleSec >= 60 ? '60 s' : `${cfg.candleSec} s`}</span>
      </div>
      <Row
        label="Move trigger"
        hint="trade on this candle move"
        value={cfg.moveBps}
        min={5}
        max={120}
        suffix="bps"
        onChange={(v) => set({ moveBps: v })}
      />
      <Row
        label="Confirm candles"
        hint="candles that must agree"
        value={cfg.confirmCandles}
        min={1}
        max={3}
        suffix="bars"
        onChange={(v) => set({ confirmCandles: v })}
      />

      <div className="group-title">Grid</div>
      <Row label="Levels per side" value={cfg.gridLevels} min={0} max={12} onChange={(v) => set({ gridLevels: v })} />
      <Row
        label="Level gap"
        hint="distance between levels"
        value={cfg.gridStepBps}
        min={10}
        max={120}
        step={5}
        suffix="bps"
        onChange={(v) => set({ gridStepBps: v })}
      />

      <div className="group-title">Size and risk</div>
      <Row label="Order size" value={cfg.orderUsd} min={5} max={200} step={5} suffix="USD" onChange={(v) => set({ orderUsd: v })} />
      <Row
        label="Max position"
        value={cfg.maxPositionUsd}
        min={10}
        max={1000}
        step={10}
        suffix="USD"
        onChange={(v) => set({ maxPositionUsd: Math.max(v, cfg.orderUsd) })}
      />
      <Row label="Take profit" value={cfg.takeProfitBps} min={10} max={300} step={5} suffix="bps" onChange={(v) => set({ takeProfitBps: v })} />
      <Row label="Stop loss" value={cfg.stopLossBps} min={20} max={500} step={10} suffix="bps" onChange={(v) => set({ stopLossBps: v })} />
      <Row
        label="Pause after stop loss"
        hint="no new buys for this many candles"
        value={cfg.cooldownCandles}
        min={0}
        max={3}
        suffix="candles"
        onChange={(v) => set({ cooldownCandles: v })}
      />
      <Row
        label="Daily loss limit"
        hint="stop new buys for the day · 0 is off"
        value={cfg.dailyLossLimitUsd}
        min={0}
        max={500}
        step={10}
        suffix="USD"
        onChange={(v) => set({ dailyLossLimitUsd: v })}
      />
      <Row label="Fee per side" value={cfg.feeBps} min={0} max={100} step={5} suffix="bps" onChange={(v) => set({ feeBps: v })} />
      <Row label="Slippage per side" value={cfg.slippageBps} min={0} max={100} step={5} suffix="bps" onChange={(v) => set({ slippageBps: v })} />
    </div>
  );
}
