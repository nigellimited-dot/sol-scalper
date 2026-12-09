/** Price feeds. Both return one SOL/USD price per call. */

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

/**
 * Simulated market: random walk with slow mean reversion and a slow trend, so
 * the chart shows both ranges (grid earns) and fast moves (candle signal fires).
 */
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
      price = price * Math.exp(shock + pull + trend);
      return price;
    },
    price: () => price,
  };
}

/** Public SOL/USD price from Binance. No key is needed. */
export async function fetchSolPrice(): Promise<number> {
  const res = await fetch('https://api.binance.com/api/v3/ticker/price?symbol=SOLUSDT');
  if (!res.ok) throw new Error(`price feed returned ${res.status}`);
  const data: unknown = await res.json();
  const price = Number((data as { price?: string }).price);
  if (!Number.isFinite(price) || price <= 0) throw new Error('bad price in response');
  return price;
}