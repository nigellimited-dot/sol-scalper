import { afterEach, describe, expect, it, vi } from 'vitest';
import { fetchHistoricalCandles, runHistoricalBacktest, type HistoricalCandle } from './historical';
import { DEFAULT_CONFIG } from './engine';

afterEach(() => vi.unstubAllGlobals());

const pool = '11111111111111111111111111111111';
const now = 1_800_000_060_000;
const row = (ts: number, close = 150) => [ts, 149, 151, 148, close, 1200];

describe('historical DEX candle feed', () => {
  it('requests completed one-minute SOL/USD candles for the selected pool', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: { attributes: { ohlcv_list: [row(1_800_000_000, 150)] } },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const result = await fetchHistoricalCandles(pool, 30, now);
    expect(result).toHaveLength(1);
    const [url, options] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toContain('/networks/solana/pools/');
    expect(url).toContain('/ohlcv/minute?');
    expect(url).toContain('token=So11111111111111111111111111111111111111112');
    expect(options.headers).toEqual({ accept: 'application/json;version=20230203' });
    expect(options.signal).toBeInstanceOf(AbortSignal);
  });

  it('rejects malformed pool addresses and unsupported windows', async () => {
    await expect(fetchHistoricalCandles('not-a-pool', 60, now)).rejects.toThrow('valid Solana pool address');
    await expect(fetchHistoricalCandles(pool, 2000, now)).rejects.toThrow('between 30 and 1440');
  });

  it('fails closed on HTTP and malformed OHLCV responses', async () => {
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response('', { status: 429 })));
    await expect(fetchHistoricalCandles(pool, 30, now)).rejects.toThrow('HTTP 429');
    vi.stubGlobal('fetch', vi.fn().mockResolvedValue(new Response(JSON.stringify({ data: { attributes: {} } }), { status: 200 })));
    await expect(fetchHistoricalCandles(pool, 30, now)).rejects.toThrow('invalid OHLCV list');
  });

  it('ignores incomplete, invalid, and malformed candles', async () => {
    const fetchMock = vi.fn().mockResolvedValue(new Response(JSON.stringify({
      data: { attributes: { ohlcv_list: [
        row(1_800_000_000, 150),
        row(1_800_000_060, 151),
        [1_800_000_000, 0, 0, 0, 0, 0],
        ['bad', 1, 1, 1, 1, 1],
      ] } },
    }), { status: 200 }));
    vi.stubGlobal('fetch', fetchMock);
    const candles = await fetchHistoricalCandles(pool, 30, now);
    expect(candles).toHaveLength(1);
    expect(candles[0].close).toBe(150);
  });
});

describe('historical DEX replay', () => {
  const candles: HistoricalCandle[] = Array.from({ length: 40 }, (_, i) => ({
    timestamp: 1_700_000_040 + i * 60,
    open: 150 + i * 0.01,
    high: 150.2 + i * 0.01,
    low: 149.8 + i * 0.01,
    close: 150.05 + i * 0.01,
    volume: 1000,
  }));

  it('requires 60-second strategy candles and enough historical data', () => {
    expect(() => runHistoricalBacktest({ ...DEFAULT_CONFIG, candleSec: 30 }, candles, pool)).toThrow('60-second candles only');
    expect(() => runHistoricalBacktest({ ...DEFAULT_CONFIG, candleSec: 60 }, candles.slice(0, 10), pool)).toThrow('At least 30');
  });

  it('replays observed open and close prices through the real paper engine', () => {
    const result = runHistoricalBacktest({ ...DEFAULT_CONFIG, candleSec: 60 }, candles, pool);
    expect(result.source).toBe('GeckoTerminal');
    expect(result.executionModel).toBe('open-close-only');
    expect(result.resolutionSeconds).toBe(60);
    expect(result.bars).toBe(40);
    expect(result.requestedMinutes).toBe(40);
    expect(result.coverageMinutes).toBe(40);
    expect(result.missingIntervals).toBe(0);
    expect(result.stats.equityUsd).toBeGreaterThan(0);
  });

  it('restarts candle formation after missing minute bars instead of bridging the gap', () => {
    const base = 1_700_000_040;
    const gapCandles: HistoricalCandle[] = Array.from({ length: 34 }, (_, i) => {
      const missingGap = i >= 30 ? 120 : 0;
      const timestamp = base + i * 60 + missingGap;
      const isSignalBar = i === 32;
      return {
        timestamp,
        open: 100,
        high: isSignalBar ? 101.2 : 100,
        low: 100,
        close: isSignalBar ? 101.2 : 100,
        volume: 1000,
      };
    });
    const cfg = {
      ...DEFAULT_CONFIG,
      candleSec: 60 as const,
      gridEnabled: false,
      momentumEnabled: true,
      moveBps: 10,
      confirmCandles: 1,
      feeBps: 0,
      slippageBps: 0,
      takeProfitBps: 10_000,
      stopLossBps: 10_000,
      dailyLossLimitUsd: 0,
    };

    const result = runHistoricalBacktest(cfg, gapCandles, pool);
    // The recovered open seeds a fresh candle; only its own open-to-close move may signal.
    expect(result.stats.scalpTrades).toBe(1);
    expect(result.stats.trades).toBe(1);
    expect(result.missingIntervals).toBe(2);
    expect(result.coverageMinutes).toBe(36);
  });
});
