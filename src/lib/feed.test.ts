import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchDexSolPrice } from './feed';

const WSOL = 'So11111111111111111111111111111111111111112';
const USDC = 'EPjFWdd5AufqSSqeM2qN1xzybapC8G4wEGGkZwyTDt1v';
const pair = (pairAddress: string, liquidity: number, price = '150') => ({
  chainId: 'solana', dexId: 'raydium', pairAddress,
  baseToken: { address: WSOL }, quoteToken: { address: USDC }, priceUsd: price,
  priceNative: '150', liquidity: { usd: liquidity }, volume: { h24: 1000 },
});

afterEach(() => vi.unstubAllGlobals());

describe('Solana DEX price feed', () => {
  it('uses a bounded request timeout for the public DEX feed', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({ pairs: [pair('timeout-check', 1000)] }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    await fetchDexSolPrice();
    const options = fetchMock.mock.calls[0][1] as RequestInit;
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('selects the most liquid SOL/USDC Solana pool', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ pairs: [
      pair('low-liquidity', 1000, '149'), pair('deep-pool', 50000, '151'),
      { ...pair('wrong-chain', 90000), chainId: 'ethereum' },
      { ...pair('wrong-quote', 80000), quoteToken: { address: 'not-usdc' } },
    ] }), { status: 200, headers: { 'content-type': 'application/json' } })));
    await expect(fetchDexSolPrice()).resolves.toEqual({
      priceUsd: 151, dexId: 'raydium', pairAddress: 'deep-pool', liquidityUsd: 50000, volume24hUsd: 1000,
    });
    const [, options] = vi.mocked(fetch).mock.calls[0];
    expect(options?.signal).toBeInstanceOf(AbortSignal);
  });

  it('normalizes a reversed USDC/SOL pair into USD per SOL', async () => {
    const reversed = {
      ...pair('reversed-pool', 75000),
      baseToken: { address: USDC },
      quoteToken: { address: WSOL },
      priceUsd: '1',
      priceNative: '0.0066666667',
    };
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ pairs: [reversed] }), { status: 200 })));
    const quote = await fetchDexSolPrice();
    expect(quote.priceUsd).toBeCloseTo(150, 2);
    expect(quote.pairAddress).toBe('reversed-pool');
  });

  it('reports a timed-out request clearly and does not fall back to a price', async () => {
    const timeout = Object.assign(new Error('timed out'), { name: 'TimeoutError' });
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(timeout));
    await expect(fetchDexSolPrice()).rejects.toThrow('DEX feed request timed out after 8 seconds');
  });

  it('rejects an HTTP failure instead of returning a fallback price', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 503 })));
    await expect(fetchDexSolPrice()).rejects.toThrow('DEX feed returned HTTP 503');
  });

  it('rejects malformed JSON shapes without throwing a property-access error', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('null', { status: 200 })));
    await expect(fetchDexSolPrice()).rejects.toThrow('DEX feed returned an invalid pair list');
  });

  it('ignores pools with non-finite liquidity or malformed pair addresses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ pairs: [
      pair('infinite-liquidity', Infinity),
      { ...pair('valid-liquidity', 1000), pairAddress: null },
    ] }), { status: 200 })));
    await expect(fetchDexSolPrice()).rejects.toThrow('No liquid Solana SOL/USDC DEX pool was found');
  });

  it('rejects when no valid liquid SOL/USDC pool is present', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ pairs: [pair('empty', 0)] }), { status: 200 })));
    await expect(fetchDexSolPrice()).rejects.toThrow('No liquid Solana SOL/USDC DEX pool was found');
  });
});
