import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchSolPrice, SOL_MINT } from './feed';
afterEach(() => vi.unstubAllGlobals());
describe('Jupiter SOL price feed', () => {
  it('reads a positive SOL USD price from the v3 response', async () => {
    const fetchMock = vi.fn().mockResolvedValue({ok:true,json:async()=>({[SOL_MINT]:{usdPrice:123.45,blockId:123}})});
    vi.stubGlobal('fetch',fetchMock);
    await expect(fetchSolPrice()).resolves.toBe(123.45);
    expect(fetchMock).toHaveBeenCalledWith(`https://api.jup.ag/price/v3?ids=${SOL_MINT}`);
  });
  it('rejects when Jupiter omits SOL', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({})}));
    await expect(fetchSolPrice()).rejects.toThrow('did not return a reliable SOL price');
  });
  it('rejects non-positive prices', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:true,json:async()=>({[SOL_MINT]:{usdPrice:0}})}));
    await expect(fetchSolPrice()).rejects.toThrow('invalid SOL USD price');
  });
  it('rejects HTTP errors', async () => {
    vi.stubGlobal('fetch',vi.fn().mockResolvedValue({ok:false,status:429}));
    await expect(fetchSolPrice()).rejects.toThrow('returned 429');
  });
});
