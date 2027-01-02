const WSOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';

export interface DexSolPrice {
  priceUsd: number;
  dexId: string;
  pairAddress: string;
  liquidityUsd: number;
  volume24hUsd: number;
}

/** Read-only SOL/USDC market mark from the indexed Solana pools endpoint. No fallback. */
export async function fetchDexSolPrice(): Promise<DexSolPrice> {
  let response: Response;
  try {
    // DexScreener's documented token-pairs endpoint returns a bare array.
    response = await fetch(`https://api.dexscreener.com/token-pairs/v1/solana/${WSOL}`, {
      headers: { accept: 'application/json' },
      signal: AbortSignal.timeout(8000),
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'TimeoutError') {
      throw new Error('DEX feed request timed out after 8 seconds');
    }
    throw error;
  }

  if (!response.ok) throw new Error(`DEX feed returned HTTP ${response.status}`);

  const payload: unknown = await response.json();
  // The documented token-pairs endpoint returns an array. Accept the older
  // wrapped shape too, so cached/test responses remain safely parseable.
  const pairs = Array.isArray(payload)
    ? payload
    : payload && typeof payload === 'object' && Array.isArray((payload as { pairs?: unknown }).pairs)
      ? (payload as { pairs: unknown[] }).pairs
      : null;
  if (!pairs) throw new Error('DEX feed returned an invalid pair list');

  const candidates: DexSolPrice[] = [];
  for (const value of pairs) {
    if (!value || typeof value !== 'object') continue;
    const pair = value as Record<string, unknown>;
    const base = pair.baseToken;
    const quote = pair.quoteToken;
    if (!base || typeof base !== 'object' || !quote || typeof quote !== 'object') continue;

    const baseAddress = (base as Record<string, unknown>).address;
    const quoteAddress = (quote as Record<string, unknown>).address;
    const solIsBase = baseAddress === WSOL;
    const solIsQuote = quoteAddress === WSOL;
    const isSolUsdc = pair.chainId === 'solana'
      && ((solIsBase && quoteAddress === USDC) || (solIsQuote && baseAddress === USDC));
    if (!isSolUsdc) continue;

    const liquidity = pair.liquidity && typeof pair.liquidity === 'object'
      ? Number((pair.liquidity as Record<string, unknown>).usd)
      : NaN;
    const volume = pair.volume && typeof pair.volume === 'object'
      ? Number((pair.volume as Record<string, unknown>).h24)
      : 0;
    const priceUsd = Number(pair.priceUsd);
    const priceNative = Number(pair.priceNative);
    const normalizedPrice = solIsBase
      ? priceUsd
      : (Number.isFinite(priceNative) && priceNative > 0 ? priceUsd / priceNative : NaN);
    const pairAddress = typeof pair.pairAddress === 'string' ? pair.pairAddress.trim() : '';
    const dexId = typeof pair.dexId === 'string' && pair.dexId.trim() ? pair.dexId : 'unknown';

    if (!pairAddress || !Number.isFinite(normalizedPrice) || normalizedPrice <= 0
      || !Number.isFinite(liquidity) || liquidity <= 0
      || !Number.isFinite(volume) || volume < 0) continue;

    candidates.push({ priceUsd: normalizedPrice, dexId, pairAddress, liquidityUsd: liquidity, volume24hUsd: volume });
  }

  candidates.sort((a, b) => b.liquidityUsd - a.liquidityUsd || b.volume24hUsd - a.volume24hUsd);
  if (!candidates[0]) throw new Error('No liquid Solana SOL/USDC DEX pool was found');
  return candidates[0];
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function gauss(rnd: () => number): number {
  const u = Math.max(rnd(), 1e-9);
  const v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

export interface SimFeed {
  next: () => number;
  price: () => number;
}

/** Synthetic prices are reserved for isolated backtests only. */
export function makeSimFeed(startPrice = 198.4, seed = 11, sigma = 0.0006): SimFeed {
  const rnd = mulberry32(seed);
  let price = startPrice;
  const anchor = startPrice;
  let t = 0;
  return {
    next() {
      t += 1;
      const shock = sigma * gauss(rnd);
      const pull = -0.0011 * (price / anchor - 1);
      const trend = 0.00006 * Math.sin(t / 420) + 0.00003 * Math.sin(t / 97);
      price *= Math.exp(shock + pull + trend);
      return price;
    },
    price: () => price,
  };
}
