import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchDexSolPrice } from './feed';

const WSOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const pair = (pairAddress: string, liquidity: number, price = '150') => ({
  chainId: 'solana', dexId: 'raydium', pairAddress,
  baseToken: { address: WSOL }, quoteToken: { address: USDC }, priceUsd: price,
  liquidity: { usd: liquidity }, volume: { h24: 1000 },
});

afterEach(() => vi.unstubAllGlobals());

describe('Solana DEX price feed', () => {
  it('selects the most liquid SOL/USDC Solana pool', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ pairs: [
      pair('low-liquidity', 1000, '149'), pair('deep-pool', 50000, '151'),
      { ...pair('wrong-chain', 90000), chainId: 'ethereum' },
      { ...pair('wrong-quote', 80000), quoteToken: { address: 'not-usdc' } },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(fetchDexSolPrice()).resolves.toEqual({
      priceUsd: 151, dexId: 'raydium', pairAddress: 'deep-pool', liquidityUsd: 50000, volume24hUsd: 1000,
    });
  });

  it('rejects an HTTP failure instead of returning a fallback price', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
    await expect(fetchDexSolPrice()).rejects.toThrow('DEX feed returned HTTP 503');
  });

  it('rejects when no valid liquid SOL/USDC pool is present', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ pairs: [pair('empty', 0)] }), { status: 200 })));
    await expect(fetchDexSolPrice()).rejects.toThrow('No liquid Solana SOL/USDC DEX pool was found');
  });
});
