const WSOL='So11111111111111111111111111111111111111112';
const USDC='EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
export interface DexSolPrice { priceUsd:number; dexId:string; pairAddress:string; liquidityUsd:number; volume24hUsd:number; }
/** Read-only SOL/USDC market mark from the most liquid indexed Solana DEX pool. No fallback. */
export async function fetchDexSolPrice():Promise<DexSolPrice>{
 let response:Response;
 try {
  response=await fetch(`https://api.dexscreener.com/latest/dex/tokens/${WSOL}`,{headers:{accept:'application/json'},signal:AbortSignal.timeout(8000)});
 } catch(error) {
  if(error instanceof Error&&error.name==='TimeoutError') throw new Error('DEX feed request timed out after 8 seconds');
  throw error;
 }
 if(!response.ok) throw new Error(`DEX feed returned HTTP ${response.status}`);
 const payload:unknown=await response.json(); const pairs=(payload as {pairs?:unknown}).pairs;
 if(!Array.isArray(pairs)) throw new Error('DEX feed returned no pair list');
 const candidates=pairs.filter((value)=>{if(!value||typeof value!=='object')return false;const p=value as Record<string,unknown>;const b=p.baseToken as Record<string,unknown>|undefined;const q=p.quoteToken as Record<string,unknown>|undefined;return p.chainId==='solana'&&((b?.address===WSOL&&q?.address===USDC)||(b?.address===USDC&&q?.address===WSOL));}).map((value)=>{const p=value as Record<string,unknown>;const b=p.baseToken as Record<string,unknown>;const l=p.liquidity as Record<string,unknown>|undefined;const v=p.volume as Record<string,unknown>|undefined;const native=Number(p.priceNative);const baseUsd=Number(p.priceUsd);const priceUsd=b.address===WSOL?baseUsd:(Number.isFinite(native)&&native>0?baseUsd/native:NaN);return {priceUsd,dexId:String(p.dexId??'unknown'),pairAddress:String(p.pairAddress??''),liquidityUsd:Number(l?.usd??0),volume24hUsd:Number(v?.h24??0)};}).filter(p=>Number.isFinite(p.priceUsd)&&p.priceUsd>0&&p.pairAddress&&p.liquidityUsd>0);
 candidates.sort((a,b)=>b.liquidityUsd-a.liquidityUsd||b.volume24hUsd-a.volume24hUsd);
 if(!candidates[0]) throw new Error('No liquid Solana SOL/USDC DEX pool was found'); return candidates[0];
}
function mulberry32(seed:number):()=>number{let a=seed>>>0;return()=>{a=(a+0x6d2b79f5)>>>0;let t=a;t=Math.imul(t^(t>>>15),t|1);t^=t+Math.imul(t^(t>>>7),t|61);return((t^(t>>>14))>>>0)/4294967296;};}
function gauss(rnd:()=>number):number{const u=Math.max(rnd(),1e-9),v=rnd();return Math.sqrt(-2*Math.log(u))*Math.cos(2*Math.PI*v);}
export interface SimFeed{next:()=>number;price:()=>number;}
/** Synthetic prices are reserved for isolated backtests only. */
export function makeSimFeed(startPrice=198.4,seed=11,sigma=0.0006):SimFeed{const rnd=mulberry32(seed);let price=startPrice;const anchor=startPrice;let t=0;return{next(){t+=1;const shock=sigma*gauss(rnd),pull=-0.0011*(price/anchor-1),trend=0.00006*Math.sin(t/420)+0.00003*Math.sin(t/97);price=price*Math.exp(shock+pull+trend);return price;},price:()=>price};}
