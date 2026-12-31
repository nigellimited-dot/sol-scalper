import { useEffect, useReducer, useRef, useState } from 'react';
import { DEFAULT_CONFIG } from './lib/engine';
import { TradingEngine } from './lib/engine';
import { fetchSolPrice, makeSimFeed } from './lib/feed';
import { runBacktest, type BacktestResult } from './lib/backtest';
import type { Config } from './lib/types';
import { Chart } from './components/Chart';
import { ConfigPanel } from './components/ConfigPanel';
import { StatsBar } from './components/StatsBar';
import { GridLadder } from './components/GridLadder';
import { TradeLog } from './components/TradeLog';
import { BacktestPanel } from './components/BacktestPanel';

type FeedMode = 'sim' | 'live';

export default function App() {
  const [cfg, setCfg] = useState<Config>(DEFAULT_CONFIG);
  const [running, setRunning] = useState(true);
  const [feedMode, setFeedMode] = useState<FeedMode>('sim');
  const [feedNote, setFeedNote] = useState('Simulated market · seed 11');
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [backtest, setBacktest] = useState<BacktestResult | null>(null);

  const engineRef = useRef(new TradingEngine(DEFAULT_CONFIG));
  const feedRef = useRef(makeSimFeed(198.4, 11));
  const rebaseRef = useRef(true);
  const busyRef = useRef(false);

  const engine = engineRef.current;

  useEffect(() => {
    engine.setConfig(cfg);
    bump();
  }, [cfg, engine]);

  useEffect(() => {
    if (!running) return;
    let alive = true;

    const tick = () => {
      if (busyRef.current) return;
      const now = Date.now();
      if (feedMode === 'live') {
        busyRef.current = true;
        fetchSolPrice()
          .then((price) => {
            if (!alive) return;
            if (rebaseRef.current) {
              engineRef.current.rebase(now, price);
              rebaseRef.current = false;
            } else {
              engineRef.current.onTick(now, price);
            }
            setFeedNote('Live SOL/USD · Jupiter Price API v3');
            bump();
          })
          .catch((err: unknown) => {
            if (!alive) return;
            setFeedNote(`LIVE FEED ERROR · ${String((err as Error).message)} · trading stopped`);
            setRunning(false);
            bump();
          })
          .finally(() => {
            busyRef.current = false;
          });
      } else {
        const simPrice = feedRef.current.next();
        if (rebaseRef.current) {
          engineRef.current.rebase(now, simPrice);
          rebaseRef.current = false;
        } else {
          engineRef.current.onTick(now, simPrice);
        }
        bump();
      }
    };

    const id = window.setInterval(tick, feedMode === 'live' ? 2500 : 1000);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [running, feedMode]);

  const reset = () => {
    engineRef.current = new TradingEngine(cfg);
    feedRef.current = makeSimFeed(198.4, Math.floor(Math.random() * 100000));
    setBacktest(null);
    bump();
  };

  const stats = engine.stats();
  const price = engine.lastPrice;
  const dayGood = stats.dayPnlUsd >= 0;

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo">SOL</span>
          <div>
            <h1>SOL Scalper</h1>
            <p>
              Grid + {cfg.candleSec}s candle momentum · paper trading
            </p>
          </div>
        </div>
        <div className="top-actions">
          <div className="status">
            <span className={`dot ${running ? 'on' : 'off'}`} />
            {running ? 'Running' : 'Paused'}
          </div>
          <div className="seg">
            <button
              className={feedMode === 'sim' ? 'active' : ''}
              onClick={() => {
                setFeedMode('sim');
                rebaseRef.current = true;
                setFeedNote('Simulated market · random walk');
                bump();
              }}
            >
              Sim
            </button>
            <button
              className={feedMode === 'live' ? 'active' : ''}
              onClick={() => {
                setFeedMode('live');
                rebaseRef.current = true;
                setFeedNote('Connecting to Jupiter Price API v3…');
                bump();
              }}
            >
              Live
            </button>
          </div>
          <button className="btn" onClick={() => setRunning((r) => !r)}>
            {running ? 'Pause' : 'Start'}
          </button>
          <button className="btn ghost" onClick={reset}>
            Reset
          </button>
        </div>
      </header>

      <div className="feed-note">
        <span className="chip">
          <i className={`dot ${running ? 'on' : 'off'}`} />
          {feedNote}
        </span>
        <span className="chip price">
          <span className="lbl">SOL</span>
          <b>{price ? `$${price.toFixed(3)}` : 'waiting'}</b>
        </span>
        {stats.dayLossLimitUsd > 0 && (
          <span className={`chip ${stats.dayBlocked ? 'day-stop' : dayGood ? 'good' : ''}`}>
            <span className="lbl">day P&amp;L</span>
            <b>
              {stats.dayPnlUsd >= 0 ? '+' : '−'}${Math.abs(stats.dayPnlUsd).toFixed(2)}
            </b>
            <span className="lbl">
              limit −${stats.dayLossLimitUsd.toFixed(0)}
              {stats.dayBlocked ? ' · hit, no new buys until tomorrow' : ''}
            </span>
          </span>
        )}
        {stats.feedStale && (
          <span className="chip cool">feed gap · no order on this tick</span>
        )}
        {stats.cooldownLeft > 0 && (
          <span className="chip cool">
            pause after stop loss: {stats.cooldownLeft}{' '}
            {stats.cooldownLeft === 1 ? 'candle' : 'candles'} left
          </span>
        )}
      </div>

      <StatsBar stats={stats} />

      <div className="layout">
        <div className="col">
        <section className="panel chart-panel">
          <div className="panel-head">
            <h2>Price, grid and fills</h2>
            <div className="legend">
              <span><i className="sw buy" /> grid buy</span>
              <span><i className="sw sell" /> grid sell</span>
              <span><i className="sw mark" /> fill</span>
            </div>
          </div>
          <Chart
            candles={engine.candles}
            current={engine.liveCandle}
            grid={engine.grid}
            trades={engine.trades}
            price={price}
            candleSec={cfg.candleSec}
          />
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Grid ladder</h2>
            <span className="muted small">anchor ${engine.anchor.toFixed(3)}</span>
          </div>
          <GridLadder grid={engine.grid} price={price} />
        </section>
        </div>

        <div className="col">
        <section className="panel">
          <div className="panel-head">
            <h2>Strategy settings</h2>
            <span className="muted small">changes apply at once</span>
          </div>
          <ConfigPanel cfg={cfg} onChange={setCfg} />
        </section>

        <section className="panel">
          <div className="panel-head">
            <h2>Fills</h2>
            <span className="muted small">{stats.trades} total</span>
          </div>
          <TradeLog trades={engine.trades} />
        </section>
        </div>

        <section className="panel wide">
          <BacktestPanel
            cfg={cfg}
            result={backtest}
            onRun={(minutes) => setBacktest(runBacktest(cfg, minutes))}
          />
        </section>
      </div>

      <footer className="foot">
        <p>
          Paper trading only. No wallet, no key, no real order. Fees {cfg.feeBps} bps and slippage{' '}
          {cfg.slippageBps} bps per side are charged on every fill.
        </p>
        <p className="muted">
          Risk: a fast drop fills many grid buys at once. Check the max position limit before any
          live run.
        </p>
      </footer>
    </div>
  );
}
