import { chromium } from 'playwright';
import { writeFile } from 'node:fs/promises';

const target = process.env.OBSERVATION_URL || 'https://nigellimited-dot.github.io/sol-scalper/';
const durationMinutes = Math.min(30, Math.max(5, Number(process.env.OBSERVATION_MINUTES || 15)));
const durationMs = durationMinutes * 60_000;
const startedAt = new Date().toISOString();
const dexResponses = [];
const pageErrors = [];
const consoleErrors = [];
const browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
const page = await browser.newPage({ viewport: { width: 1440, height: 1000 } });
page.on('response', (response) => {
  if (response.url().includes('api.dexscreener.com')) {
    dexResponses.push({ at: new Date().toISOString(), status: response.status() });
  }
});
page.on('pageerror', (error) => pageErrors.push({ at: new Date().toISOString(), message: error.message }));
page.on('console', (message) => {
  if (message.type() === 'error') consoleErrors.push({ at: new Date().toISOString(), message: message.text().slice(0, 500) });
});

const samples = [];
let deploymentHttpStatus = null;
try {
  const response = await page.goto(target, { waitUntil: 'domcontentloaded', timeout: 60_000 });
  deploymentHttpStatus = response?.status() ?? null;
  if (!response?.ok()) throw new Error(`Published app returned HTTP ${deploymentHttpStatus ?? 'no response'}`);
  await page.getByRole('heading', { name: 'SOL Scalper' }).waitFor({ timeout: 30_000 });
  await page.getByRole('heading', { name: 'Strategy settings' }).waitFor({ timeout: 15_000 });
  // Match the actual app's footer safety statement; avoid a stale copy string.
  await page.locator('footer.foot').getByText(/paper-only/i).waitFor({ timeout: 15_000 });

  const endAt = Date.now() + durationMs;
  while (Date.now() < endAt) {
    const snapshot = await page.evaluate(() => {
      const raw = localStorage.getItem('sol-scalper.telemetry.v1');
      let events = [];
      try { events = raw ? JSON.parse(raw) : []; } catch {}
      const status = document.querySelector('.top .status')?.innerText?.trim() ?? 'unknown';
      return { capturedAt: new Date().toISOString(), status, events: Array.isArray(events) ? events : [] };
    });
    const relevant = snapshot.events.filter((event) =>
      event && ['feed.tick', 'feed.quote', 'feed.error', 'paper.fill', 'risk.trigger', 'risk.daily-limit'].includes(event.kind));
    samples.push({
      capturedAt: snapshot.capturedAt,
      status: snapshot.status,
      telemetryCount: relevant.length,
      latestEventAt: relevant.at(-1)?.at ?? null,
    });
    await page.waitForTimeout(5_000);
  }

  const finalEvents = await page.evaluate(() => {
    try { return JSON.parse(localStorage.getItem('sol-scalper.telemetry.v1') || '[]'); }
    catch { return []; }
  });
  const ticks = finalEvents.filter((event) => event?.kind === 'feed.tick');
  const quotes = finalEvents.filter((event) => event?.kind === 'feed.quote');
  const errors = finalEvents.filter((event) => event?.kind === 'feed.error');
  const fills = finalEvents.filter((event) => event?.kind === 'paper.fill');
  const latencies = ticks.map((event) => Number(event.metadata?.latencyMs)).filter(Number.isFinite);
  const quoteTimes = quotes.map((event) => Date.parse(event.at)).filter(Number.isFinite).sort((a, b) => a - b);
  const tickTimes = ticks.map((event) => Date.parse(event.at)).filter(Number.isFinite).sort((a, b) => a - b);
  const gapsSeconds = quoteTimes.slice(1).map((time, index) => (time - quoteTimes[index]) / 1000);
  const tickGapsSeconds = tickTimes.slice(1).map((time, index) => (time - tickTimes[index]) / 1000);
  const latestQuote = quotes.at(-1);
  const result = {
    startedAt,
    completedAt: new Date().toISOString(),
    target,
    requestedObservationMinutes: durationMinutes,
    actualObservationSeconds: Math.round((Date.now() - Date.parse(startedAt)) / 1000),
    deploymentHttpStatus,
    dexScreenerResponses: dexResponses,
    successfulDexResponses: dexResponses.filter((item) => item.status >= 200 && item.status < 300).length,
    failedDexResponses: dexResponses.filter((item) => item.status >= 400).length,
    telemetry: {
      quoteSamples: quotes.length,
      tickSamples: ticks.length,
      maxTickTelemetryGapSeconds: tickGapsSeconds.length ? Math.max(...tickGapsSeconds) : null,
      feedErrors: errors.length,
      paperFills: fills.length,
      riskEvents: finalEvents.filter((event) => ['risk.trigger', 'risk.daily-limit'].includes(event?.kind)).length,
      latencyMs: latencies.length ? {
        min: Math.min(...latencies),
        median: [...latencies].sort((a, b) => a - b)[Math.floor(latencies.length / 2)],
        max: Math.max(...latencies),
      } : null,
      maxQuoteTelemetryGapSeconds: gapsSeconds.length ? Math.max(...gapsSeconds) : null,
      latestQuoteMetadata: latestQuote?.metadata ?? null,
      fillEvents: fills,
    },
    finalDashboardStatus: samples.at(-1)?.status ?? 'unknown',
    samples,
    pageErrors,
    consoleErrors: consoleErrors.slice(0, 30),
    paperOnly: true,
    walletsOrLiveOrdersUsed: false,
  };
  await writeFile('deployed-paper-observation.json', JSON.stringify(result, null, 2));
  console.log(JSON.stringify(result, null, 2));

  if (result.successfulDexResponses < 1) throw new Error('No successful live DexScreener response observed.');
  if (quotes.length < 1) throw new Error('No feed.quote telemetry sample was recorded during observation.');
  if (ticks.length < 1) throw new Error('No feed.tick telemetry sample was recorded during observation.');
  if (result.finalDashboardStatus !== 'DEX feed OK') throw new Error(`Dashboard ended unhealthy: ${result.finalDashboardStatus}`);
  if (pageErrors.length) throw new Error(`Browser recorded ${pageErrors.length} uncaught page error(s).`);
} catch (error) {
  // Always preserve diagnostic evidence, including startup/selector failures.
  const diagnostics = {
    startedAt,
    failedAt: new Date().toISOString(),
    target,
    requestedObservationMinutes: durationMinutes,
    deploymentHttpStatus,
    failure: error instanceof Error ? { name: error.name, message: error.message, stack: error.stack } : String(error),
    dexScreenerResponses: dexResponses,
    pageErrors,
    consoleErrors: consoleErrors.slice(0, 30),
    samples,
    pageTitle: await page.title().catch(() => null),
    pageText: await page.locator('body').innerText({ timeout: 2_000 }).catch(() => null),
    paperOnly: true,
    walletsOrLiveOrdersUsed: false,
  };
  await writeFile('deployed-paper-observation.json', JSON.stringify(diagnostics, null, 2));
  console.error(JSON.stringify(diagnostics, null, 2));
  throw error;
} finally {
  await browser.close();
}
