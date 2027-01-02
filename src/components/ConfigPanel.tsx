import type { Config } from '../lib/types';

interface Props { cfg: Config; onChange: (cfg: Config) => void; }
interface SelectRowProps {
  label: string; value: number; min: number; max: number; step?: number;
  suffix?: string; hint?: string; onChange: (value: number) => void;
}

function SelectRow({ label, value, min, max, step = 1, suffix, hint, onChange }: SelectRowProps) {
  const options: number[] = [];
  for (let option = min; option <= max; option += step) options.push(option);
  if (!options.includes(value)) options.push(value);
  options.sort((a, b) => a - b);
  return (
    <label className="config-select-row">
      <span className="config-select-label"><strong>{label}</strong>{hint && <em>{hint}</em>}</span>
      <span className="config-select-control">
        <select value={value} onChange={(event) => onChange(Number(event.target.value))}>
          {options.map((option) => <option key={option} value={option}>{option}{suffix ? ' ' + suffix : ''}</option>)}
        </select>
        <span className="config-select-chevron" aria-hidden="true">⌄</span>
      </span>
    </label>
  );
}

export function ConfigPanel({ cfg, onChange }: Props) {
  const set = (patch: Partial<Config>) => onChange({ ...cfg, ...patch });
  return (
    <div className="config config-compact">
      <div className="config-switches">
        <div className="config-section-kicker">Strategies</div>
        <label className="strategy-toggle">
          <input type="checkbox" checked={cfg.gridEnabled} onChange={(event) => set({ gridEnabled: event.target.checked })} />
          <span>Grid strategy</span><em>buy dips / sell rallies</em>
        </label>
        <label className="strategy-toggle">
          <input type="checkbox" checked={cfg.momentumEnabled} onChange={(event) => set({ momentumEnabled: event.target.checked })} />
          <span>Candle momentum</span><em>buy falling candles / sell recovery</em>
        </label>
      </div>

      <details className="config-dropdown">
        <summary><span>Candle signal</span><small>{cfg.candleSec === 60 ? '1 minute' : '30 seconds'} · {cfg.moveBps} bps trigger · {cfg.confirmCandles} confirms</small></summary>
        <div className="config-dropdown-body">
          <label className="config-select-row">
            <span className="config-select-label"><strong>Candle length</strong><em>Signal window</em></span>
            <span className="config-select-control">
              <select value={cfg.candleSec} onChange={(event) => set({ candleSec: Number(event.target.value) })}>
                <option value={30}>30 seconds</option><option value={60}>1 minute</option>
              </select><span className="config-select-chevron" aria-hidden="true">⌄</span>
            </span>
          </label>
          <SelectRow label="Move trigger" hint="Trade on this candle move" value={cfg.moveBps} min={5} max={120} suffix="bps" onChange={(value) => set({ moveBps: value })} />
          <SelectRow label="Confirm candles" hint="Candles that must agree" value={cfg.confirmCandles} min={1} max={3} suffix="bars" onChange={(value) => set({ confirmCandles: value })} />
        </div>
      </details>

      <details className="config-dropdown">
        <summary><span>Grid</span><small>{cfg.gridLevels} levels · {cfg.gridStepBps} bps gap</small></summary>
        <div className="config-dropdown-body">
          <SelectRow label="Levels per side" value={cfg.gridLevels} min={0} max={12} onChange={(value) => set({ gridLevels: value })} />
          <SelectRow label="Level gap" hint="Distance between levels" value={cfg.gridStepBps} min={10} max={120} step={5} suffix="bps" onChange={(value) => set({ gridStepBps: value })} />
        </div>
      </details>

      <details className="config-dropdown">
        <summary><span>Size and risk</span><small>{'$'}{cfg.orderUsd} order · {'$'}{cfg.maxPositionUsd} max · {'$'}{cfg.dailyLossLimitUsd} daily limit</small></summary>
        <div className="config-dropdown-body">
          <SelectRow label="Order size" value={cfg.orderUsd} min={5} max={200} step={5} suffix="USD" onChange={(value) => set({ orderUsd: value })} />
          <SelectRow label="Max position" value={cfg.maxPositionUsd} min={10} max={1000} step={10} suffix="USD" onChange={(value) => set({ maxPositionUsd: Math.max(value, cfg.orderUsd) })} />
          <SelectRow label="Take profit" value={cfg.takeProfitBps} min={10} max={300} step={5} suffix="bps" onChange={(value) => set({ takeProfitBps: value })} />
          <SelectRow label="Stop loss" value={cfg.stopLossBps} min={20} max={500} step={10} suffix="bps" onChange={(value) => set({ stopLossBps: value })} />
          <SelectRow label="Pause after stop loss" hint="No new buys for this many candles" value={cfg.cooldownCandles} min={0} max={3} suffix="candles" onChange={(value) => set({ cooldownCandles: value })} />
          <SelectRow label="Daily loss limit" hint="Stop new buys for the day · 0 is off" value={cfg.dailyLossLimitUsd} min={0} max={500} step={10} suffix="USD" onChange={(value) => set({ dailyLossLimitUsd: value })} />
          <SelectRow label="Fee per side" value={cfg.feeBps} min={0} max={100} step={5} suffix="bps" onChange={(value) => set({ feeBps: value })} />
          <SelectRow label="Slippage per side" value={cfg.slippageBps} min={0} max={100} step={5} suffix="bps" onChange={(value) => set({ slippageBps: value })} />
        </div>
      </details>
    </div>
  );
}
