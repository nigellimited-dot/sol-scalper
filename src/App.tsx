import { useEffect, useReducer, useRef, useState } from 'react';
import { DEFAULT_CONFIG, TradingEngine } from './lib/engine';
import { fetchDexSolPrice, type DexSolPrice } from './lib/feed';
import { runBacktest, type BacktestResult } from './lib/backtest';
import type { Config } from './lib/types';
import { Chart } from './components/Chart';
import { ConfigPanel } from './components/ConfigPanel';
import { StatsBar } from './components/StatsBar';
import { GridLadder } from './components/GridLadder';
import { TradeLog } from './components/TradeLog';
import { BacktestPanel } from './components/BacktestPanel';

type FeedHealth='connecting'|'healthy'|'error';
export default function App(){
 const [cfg,setCfg]=useState<Config>(DEFAULT_CONFIG),[running,setRunning]=useState(true);
 const [health,setHealth]=useState<FeedHealth>('connecting'),[note,setNote]=useState('Connecting to Solana DEX pools…');
 const [market,setMarket]=useState<DexSolPrice|null>(null),[,bump]=useReducer((n:number)=>n+1,0);
 const [backtest,setBacktest]=useState<BacktestResult|null>(null),engineRef=useRef(new TradingEngine(DEFAULT_CONFIG)),busy=useRef(false),feedGap=useRef(false),engine=engineRef.current;
 useEffect(()=>{engine.setConfig(cfg);bump();},[cfg,engine]);
 useEffect(()=>{if(!running)return;let alive=true;const tick=async()=>{if(busy.current)return;busy.current=true;try{const quote=await fetchDexSolPrice();if(!alive)return;if(feedGap.current){engineRef.current.rebase(Date.now(),quote.priceUsd);feedGap.current=false;}else{engineRef.current.onTick(Date.now(),quote.priceUsd);}setMarket(quote);setHealth('healthy');setNote(`Solana DEX · ${quote.dexId} · SOL/USDC`);bump();}catch(error){if(!alive)return;feedGap.current=true;const message=error instanceof Error?error.message:'unknown feed error';setHealth('error');setNote(`DEX feed unavailable · engine held · ${message}`);}finally{busy.current=false;}};void tick();const id=window.setInterval(()=>void tick(),2500);return()=>{alive=false;window.clearInterval(id);};},[running]);
 const reset=()=>{engineRef.current=new TradingEngine(cfg);setBacktest(null);bump();};
 const stats=engine.stats(),price=engine.lastPrice,dayGood=stats.dayPnlUsd>=0;
 return <div className="app">
  <header className="top"><div className="brand"><span className="logo">◎</span><div><h1>SOL Scalper</h1><p>Solana DEX market data · independent paper strategies</p></div></div><div className="top-actions"><div className="status"><span className={`dot ${health==='healthy'&&running?'on':'off'}`}/>{!running?'Paused':health==='healthy'?'DEX feed OK':health==='error'?'Feed unavailable':'Connecting'}</div><button className="btn" onClick={()=>setRunning(v=>!v)}>{running?'Pause':'Resume'}</button><button className="btn ghost" onClick={reset}>Reset paper ledger</button></div></header>
  <div className="feed-note"><span className={`chip ${health==='error'?'day-stop':health==='healthy'?'good':'cool'}`}><i className={`dot ${health==='healthy'?'on':'off'}`}/>{note}</span><span className="chip price"><span className="lbl">SOL / USDC</span><b>{health==='error'?'stale · feed down':price>0?`${price.toFixed(3)}`:'waiting for DEX quote'}</b></span>{market&&<span className="chip"><span className="lbl">pool liquidity</span><b>${market.liquidityUsd.toLocaleString(undefined,{maximumFractionDigits:0})}</b></span>}{market&&<span className="chip"><span className="lbl">24h volume</span><b>${market.volume24hUsd.toLocaleString(undefined,{maximumFractionDigits:0})}</b></span>}{stats.dayLossLimitUsd>0&&<span className={`chip ${stats.dayBlocked?'day-stop':dayGood?'good':''}`}><span className="lbl">day P&amp;L</span><b>{stats.dayPnlUsd>=0?'+':'−'}${Math.abs(stats.dayPnlUsd).toFixed(2)}</b><span className="lbl">limit −${stats.dayLossLimitUsd.toFixed(0)}{stats.dayBlocked?' · buys blocked':''}</span></span>}{stats.feedStale&&<span className="chip cool">feed gap · no order on this tick</span>}{stats.cooldownLeft>0&&<span className="chip cool">stop-loss pause: {stats.cooldownLeft} candle(s)</span>}</div>
  <StatsBar stats={stats}/><div className="layout"><div className="col"><section className="panel chart-panel"><div className="panel-head"><h2>SOL/USDC price, grid and fills</h2><div className="legend"><span><i className="sw buy"/> grid buy</span><span><i className="sw sell"/> grid sell</span><span><i className="sw mark"/> fill</span></div></div>{health==='error'&&engine.candles.length===0?<p className="muted small">Chart waits for a valid Solana DEX quote. No synthetic market is substituted.</p>:<Chart candles={engine.candles} current={engine.liveCandle} grid={engine.grid} trades={engine.trades} price={price} candleSec={cfg.candleSec}/>}</section><section className="panel"><div className="panel-head"><h2>Grid ladder</h2><span className="muted small">anchor ${engine.anchor.toFixed(3)}</span></div>{cfg.gridEnabled?<GridLadder grid={engine.grid} price={price}/>:<p className="muted small">Grid strategy is disabled.</p>}</section></div>
  <div className="col"><section className="panel"><div className="panel-head"><h2>Strategy settings</h2><span className="muted small">strategies run independently</span></div><ConfigPanel cfg={cfg} onChange={setCfg}/></section><section className="panel"><div className="panel-head"><h2>Recent paper fills</h2><span className="muted small">{stats.trades} total</span></div><TradeLog trades={engine.trades}/></section></div><section className="panel wide"><BacktestPanel cfg={cfg} result={backtest} onRun={minutes=>setBacktest(runBacktest(cfg,minutes))}/></section></div>
  <footer className="foot"><p>Paper execution only. No wallet connection, signing, or real orders. Runtime prices come from Solana DEX SOL/USDC pools only.</p><p className="muted">If the DEX feed fails, engine ticks stop. Synthetic prices are used only inside the isolated backtest. Fees {cfg.feeBps} bps and slippage {cfg.slippageBps} bps per side are charged in the paper venue.</p></footer>
 </div>;
}
