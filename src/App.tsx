import { useEffect, useReducer, useRef, useState } from 'react';
import { DEFAULT_CONFIG, TradingEngine } from './lib/engine';
import { fetchDexSolPrice, type DexSolPrice } from './lib/feed';
import { runBacktest, type BacktestResult } from './lib/backtest';
import { fetchHistoricalCandles, runHistoricalBacktest, type HistoricalBacktestResult } from './lib/historical';
import { readTelemetry, recordTelemetry, type TelemetryKind, type TelemetryEvent } from './lib/telemetry';
import { loadPaperSession, savePaperSession, clearPaperSession } from './lib/session';
import type { Config } from './lib/types';
import { Chart } from './components/Chart';
import { ConfigPanel } from './components/ConfigPanel';
import { StatsBar } from './components/StatsBar';
import { GridLadder } from './components/GridLadder';
import { TradeLog } from './components/TradeLog';
import { BacktestPanel } from './components/BacktestPanel';
import { TelemetryPanel } from './components/TelemetryPanel';
import { StrategyActivity } from './components/StrategyActivity';
import { ManualTradePanel } from './components/ManualTradePanel';
import { clearManualBook, emptyManualBook, loadManualBook, saveManualBook, type ManualBook } from './lib/manual';

type FeedHealth = 'connecting' | 'healthy' | 'error';

export default function App() {
  const [initialSession] = useState(() => loadPaperSession());
  const [cfg, setCfg] = useState<Config>(() => initialSession?.cfg ?? DEFAULT_CONFIG);
  const [running, setRunning] = useState(() => initialSession?.running ?? true);
  const [health, setHealth] = useState<FeedHealth>('connecting');
  const [note, setNote] = useState('Connecting to Solana DEX pools…');
  const [market, setMarket] = useState<DexSolPrice | null>(null);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [backtest, setBacktest] = useState<BacktestResult | null>(null);
  const [historical, setHistorical] = useState<HistoricalBacktestResult | null>(null);
  const [historicalError, setHistoricalError] = useState<string | null>(null);
  const [historicalLoading, setHistoricalLoading] = useState(false);
  const [telemetryEvents, setTelemetryEvents] = useState<TelemetryEvent[]>(readTelemetry);
  const [manualBook, setManualBook] = useState<ManualBook>(() => loadManualBook());
  const engineRef = useRef(initialSession?.engine ?? new TradingEngine(cfg));
  const busy = useRef(false);
  // A restored session must rebase on its first fresh quote; never trade across an unseen page-offline gap.
  const feedGap = useRef(Boolean(initialSession));
  const lastQuoteTelemetryAt = useRef(0);
  const lastTelemetryTradeId = useRef(initialSession?.engine.trades[0]?.id ?? 0);
  const lastErrorTelemetry = useRef({ message: '', at: 0 });
  const dayBlockedRef = useRef(initialSession?.engine.dayBlocked ?? false);
  const engine = engineRef.current;

  const track = (kind: TelemetryKind, message: string, metadata?: TelemetryEvent['metadata']) => {
    setTelemetryEvents(recordTelemetry(kind, message, metadata));
  };

  useEffect(() => {
    engine.setConfig(cfg);
    savePaperSession(engine, running);
    bump();
  }, [cfg, engine, running]);

  useEffect(() => {
    if (!running) return;
    let alive = true;
    const tick = async () => {
      if (busy.current) return;
      busy.current = true;
      const requestStarted = performance.now();
      try {
        const quote = await fetchDexSolPrice();
        if (!alive) return;
        const now = Date.now();
        const latencyMs = Math.round(performance.now() - requestStarted);
        if (feedGap.current) {
          engineRef.current.rebase(now, quote.priceUsd);
          feedGap.current = false;
        } else {
          engineRef.current.onTick(now, quote.priceUsd);
        }
        const latestTrade = engineRef.current.trades[0];
        if (latestTrade && latestTrade.id !== lastTelemetryTradeId.current) {
          lastTelemetryTradeId.current = latestTrade.id;
          track('paper.fill', `${latestTrade.side.toUpperCase()} ${latestTrade.reason}`, {
            side: latestTrade.side,
            strategy: latestTrade.reason.startsWith('grid') ? 'grid' : 'momentum-or-risk',
            priceUsd: latestTrade.price,
            notionalUsd: latestTrade.usd,
            sol: latestTrade.sol,
            feeUsd: latestTrade.feeUsd,
            pnlUsd: latestTrade.pnlUsd ?? null,
          });
          if (/stop loss|take profit/i.test(latestTrade.reason)) {
            track('risk.trigger', latestTrade.reason, { pnlUsd: latestTrade.pnlUsd ?? null });
          }
        }
        const blocked = engineRef.current.dayBlocked;
        if (blocked && !dayBlockedRef.current) {
          track('risk.daily-limit', 'Daily loss limit reached; new buys are blocked.', {
            dayPnlUsd: engineRef.current.dayPnlUsd,
            limitUsd: engineRef.current.cfg.dailyLossLimitUsd,
          });
        }
        dayBlockedRef.current = blocked;
        track('feed.tick', 'SOL/USDC DEX quote tick captured.', {
          dexId: quote.dexId,
          poolAddress: quote.pairAddress,
          priceUsd: quote.priceUsd,
          liquidityUsd: quote.liquidityUsd,
          volume24hUsd: quote.volume24hUsd,
          latencyMs,
          equityUsd: engineRef.current.equityUsd,
          cashUsd: engineRef.current.cashUsd,
          sol: engineRef.current.sol,
          pnlUsd: engineRef.current.equityUsd - engineRef.current.startUsd,
          maxDrawdownPct: engineRef.current.maxDdPct,
        });
        if (now - lastQuoteTelemetryAt.current >= 30_000) {
          track('feed.quote', 'SOL/USDC DEX quote received.', {
            dexId: quote.dexId,
            poolAddress: quote.pairAddress,
            priceUsd: quote.priceUsd,
            liquidityUsd: quote.liquidityUsd,
            volume24hUsd: quote.volume24hUsd,
            latencyMs,
            equityUsd: engineRef.current.equityUsd,
            cashUsd: engineRef.current.cashUsd,
            sol: engineRef.current.sol,
            pnlUsd: engineRef.current.equityUsd - engineRef.current.startUsd,
            maxDrawdownPct: engineRef.current.maxDdPct,
          });
          lastQuoteTelemetryAt.current = now;
        }
        savePaperSession(engineRef.current, running);
        setMarket(quote);
        setHealth('healthy');
        setNote(`Solana DEX · ${quote.dexId} · SOL/USDC`);
        bump();
      } catch (error) {
        if (!alive) return;
        feedGap.current = true;
        const message = error instanceof Error ? error.message : 'unknown feed error';
        setHealth('error');
        setNote(`DEX feed unavailable · engine held · ${message}`);
        const now = Date.now();
        if (lastErrorTelemetry.current.message !== message || now - lastErrorTelemetry.current.at >= 30_000) {
          track('feed.error', message);
          lastErrorTelemetry.current = { message, at: now };
        }
      } finally {
        busy.current = false;
      }
    };
    void tick();
    const id = window.setInterval(() => void tick(), 2500);
    return () => {
      alive = false;
      window.clearInterval(id);
    };
  }, [running]);

  const changeConfig = (next: Config) => {
    const changed = (Object.keys(next) as Array<keyof Config>).filter((key) => next[key] !== cfg[key]);
    if (changed.length > 0) track('strategy.config', 'Paper strategy settings changed.', {
      fields: changed.join(','),
      gridEnabled: next.gridEnabled,
      momentumEnabled: next.momentumEnabled,
      candleSec: next.candleSec,
      orderUsd: next.orderUsd,
      maxPositionUsd: next.maxPositionUsd,
      dailyLossLimitUsd: next.dailyLossLimitUsd,
    });
    setCfg(next);
  };

  const toggleRunning = () => {
    const next = !running;
    setRunning(next);
    savePaperSession(engineRef.current, next);
    track(next ? 'session.resume' : 'session.pause', next ? 'Paper market polling resumed.' : 'Paper market polling paused.');
  };

  const reset = () => {
    engineRef.current = new TradingEngine(cfg);
    clearPaperSession();
    savePaperSession(engineRef.current, running);
    clearManualBook();
    setManualBook(emptyManualBook());
    feedGap.current = true;
    setBacktest(null);
    setHistorical(null);
    setHistoricalError(null);
    dayBlockedRef.current = false;
    lastTelemetryTradeId.current = 0;
    track('session.reset', 'Paper ledger reset to the configured starting balance.');
    bump();
  };

  const runHistorical = async (minutes: number) => {
    if (cfg.candleSec !== 60) {
      setHistoricalError('Set candle length to 1m before running historical replay.');
      track('replay.failed', 'Historical replay requires 1-minute candles.', { requestedMinutes: minutes });
      return;
    }
    if (!market?.pairAddress) {
      setHistoricalError('Wait for a valid live SOL/USDC DEX pool before running historical replay.');
      track('replay.failed', 'No selected SOL/USDC pool is available.', { requestedMinutes: minutes });
      return;
    }
    setHistoricalLoading(true);
    setHistoricalError(null);
    try {
      const candles = await fetchHistoricalCandles(market.pairAddress, minutes);
      const result = runHistoricalBacktest(cfg, candles, market.pairAddress, minutes);
      setHistorical(result);
      track('replay.completed', `${minutes}-minute historical DEX replay completed.`, {
        requestedMinutes: minutes,
        bars: result.bars,
        coverageMinutes: result.coverageMinutes,
        missingIntervals: result.missingIntervals,
        fills: result.stats.trades,
        pnlUsd: result.stats.pnlUsd,
        maxDrawdownPct: result.stats.maxDdPct,
        executionModel: result.executionModel,
      });
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Historical replay failed';
      setHistorical(null);
      setHistoricalError(message);
      track('replay.failed', message, { requestedMinutes: minutes });
    } finally {
      setHistoricalLoading(false);
    }
  };

  const stats = engine.stats();
  const price = engine.lastPrice;
  const dayGood = stats.dayPnlUsd >= 0;

  useEffect(() => { saveManualBook(manualBook); }, [manualBook]);

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <span className="logo">◎</span>
          <div><h1>SOL Scalper</h1><p>Solana DEX market data · independent paper strategies</p></div>
        </div>
        <div className="top-actions">
          <div className="status"><span className={`dot ${health === 'healthy' && running ? 'on' : 'off'}`} />{!running ? 'Paused' : health === 'healthy' ? 'DEX feed OK' : health === 'error' ? 'Feed unavailable' : 'Connecting'}</div>
          <button className="btn" onClick={toggleRunning}>{running ? 'Pause' : 'Resume'}</button>
          <button className="btn ghost" onClick={reset}>Reset paper ledger</button>
        </div>
      </header>
      <div className="feed-note">
        <span className={`chip ${health === 'error' ? 'day-stop' : health === 'healthy' ? 'good' : 'cool'}`}><i className={`dot ${health === 'healthy' ? 'on' : 'off'}`} />{note}</span>
        <span className="chip price"><span className="lbl token-pair"><i className="token-logo sol" aria-hidden="true" /> SOL / <i className="token-logo usdc" aria-hidden="true" /> USDC</span><b>{health === 'error' ? 'stale · feed down' : price > 0 ? price.toFixed(5) : 'waiting for DEX quote'}</b></span>
        {market && <span className="chip"><span className="lbl">pool liquidity</span><b>${market.liquidityUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}</b></span>}
        {market && <span className="chip"><span className="lbl">24h volume</span><b>${market.volume24hUsd.toLocaleString(undefined, { maximumFractionDigits: 0 })}</b></span>}
        {stats.dayLossLimitUsd > 0 && <span className={`chip ${stats.dayBlocked ? 'day-stop' : dayGood ? 'good' : ''}`}><span className="lbl">day P&amp;L</span><b>{stats.dayPnlUsd >= 0 ? '+' : '−'}${Math.abs(stats.dayPnlUsd).toFixed(2)}</b><span className="lbl">limit −${stats.dayLossLimitUsd.toFixed(0)}{stats.dayBlocked ? ' · buys blocked' : ''}</span></span>}
        {stats.feedStale && <span className="chip cool">feed gap · no order on this tick</span>}
        {stats.cooldownLeft > 0 && <span className="chip cool">stop-loss pause: {stats.cooldownLeft} candle(s)</span>}
      </div>
      <nav className="terminal-nav" aria-label="Trading terminal sections">
        <a href="#market">Market</a><a href="#strategies">Strategies</a><a href="#positions">Positions</a><a href="#analytics">Analytics</a>
      </nav>
      <StatsBar stats={stats} />
      <div className="terminal-workspace" id="market">
        <main className="terminal-main">
          <section className="panel chart-panel terminal-chart">
            <div className="panel-head"><div><h2><span className="token-pair"><i className="token-logo sol" aria-hidden="true" /> SOL / <i className="token-logo usdc" aria-hidden="true" /> USDC</span> · Live market</h2><p className="muted small">OHLC price bars · live DEX quotes · paper fills</p></div><div className="legend"><span><i className="sw buy" /> buy</span><span><i className="sw sell" /> sell</span><span><i className="sw mark" /> trade</span></div></div>
            {health === 'error' && engine.candles.length === 0
              ? <p className="muted small">Chart waits for a valid Solana DEX quote. No synthetic market is substituted.</p>
              : <Chart candles={engine.candles} current={engine.liveCandle} trades={engine.trades} manualTrades={manualBook.trades} price={price} candleSec={cfg.candleSec} gridLevels={cfg.gridLevels} gridStepBps={cfg.gridStepBps} />}
          </section>
          <section className="panel terminal-ladder">
            <div className="panel-head"><div><h2>Live price ladder</h2><p className="muted small">Reference levels move with market quotes; execution levels remain anchored.</p></div></div>
            {cfg.gridEnabled ? <GridLadder grid={engine.grid} price={price} anchor={engine.anchor} gridLevels={cfg.gridLevels} gridStepBps={cfg.gridStepBps} /> : <p className="muted small">Grid strategy is disabled.</p>}
          </section>
          <div className="terminal-activity" id="strategies">
            <StrategyActivity cfg={cfg} running={running} health={health} price={price} grid={engine.grid} lastCandleMoveBps={engine.lastCandleMoveBps} roundTripBps={engine.roundTripBps} dayBlocked={stats.dayBlocked} cooldownLeft={stats.cooldownLeft} positionUsd={stats.positionUsd} latestTrade={engine.trades[0]} />
          </div>
          <section className="panel terminal-fills" id="fills">
            <div className="panel-head"><div><h2>Automated paper fills</h2><p className="muted small">Strategy execution ledger</p></div><span className="muted small">{stats.trades} total</span></div>
            <TradeLog trades={engine.trades} />
          </section>
        </main>
        <aside className="terminal-sidebar">
          <div id="positions"><ManualTradePanel book={manualBook} price={price} health={health} running={running} dayBlocked={stats.dayBlocked} maxOpenStakeUsd={cfg.maxPositionUsd} feeBps={cfg.feeBps} slippageBps={cfg.slippageBps} onChange={setManualBook} /></div>
          <section className="panel terminal-settings">
            <div className="panel-head"><div><h2>Strategy settings</h2><p className="muted small">Grid and momentum operate independently</p></div></div>
            <ConfigPanel cfg={cfg} onChange={changeConfig} />
          </section>
        </aside>
      </div>
      <section className="panel wide terminal-analytics" id="analytics">
        <BacktestPanel
          cfg={cfg}
          result={backtest}
          onRun={(minutes) => setBacktest(runBacktest(cfg, minutes))}
          historicalResult={historical}
          historicalError={historicalError}
          historicalLoading={historicalLoading}
          canRunHistorical={Boolean(market?.pairAddress) && cfg.candleSec === 60 && !historicalLoading}
          onRunHistorical={(minutes) => void runHistorical(minutes)}
        />
      </section>
      <TelemetryPanel events={telemetryEvents} />
      <footer className="foot">
        <p>Automated strategies and manual timed positions are paper-only. No wallet connection, signing, or real orders. Manual positions use a separate simulated balance. Runtime prices come from Solana DEX SOL/USDC pools only.</p>
        <p className="muted">If the DEX feed fails, engine ticks stop. Synthetic prices are used only inside the isolated backtest. Fees {cfg.feeBps} bps and slippage {cfg.slippageBps} bps per side are charged in the paper venue.</p>
      </footer>
    </div>
  );
}
