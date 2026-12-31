/** Public Solana DEX-derived reference price from Jupiter Price API v3. */
export const SOL_MINT = 'So11111111111111111111111111111111111111112';
export async function fetchSolPrice(): Promise<number> {
  const url = `https://api.jup.ag/price/v3?ids=${SOL_MINT}`;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Jupiter price feed returned ${res.status}`);
  const data: unknown = await res.json();
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('Jupiter returned an invalid price response');
  const token = (data as Record<string, unknown>)[SOL_MINT];
  if (!token || typeof token !== 'object' || Array.isArray(token)) throw new Error('Jupiter did not return a reliable SOL price');
  const price = (token as { usdPrice?: unknown }).usdPrice;
  if (typeof price !== 'number' || !Number.isFinite(price) || price <= 0) throw new Error('Jupiter returned an invalid SOL USD price');
  return price;
}
export interface SimFeed { next: () => number; price: () => number; }
function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    let t = (a += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
function gauss(rnd: () => number): number {
  const u = Math.max(rnd(), 1e-9), v = rnd();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}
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
