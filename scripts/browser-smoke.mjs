import { chromium } from 'playwright';
import { spawn } from 'node:child_process';

const baseUrl = 'http://127.0.0.1:4173';
const server = spawn('npm', ['run', 'preview', '--', '--host', '127.0.0.1', '--port', '4173'], {
  stdio: 'ignore',
  env: process.env,
});
let browser;
const wait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitForServer() {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    try {
      const response = await fetch(baseUrl);
      if (response.ok) return;
    } catch {}
    await wait(500);
  }
  throw new Error('Vite preview server did not become ready');
}

try {
  await waitForServer();
  browser = await chromium.launch({ headless: true, args: ['--no-sandbox'] });
  const page = await browser.newPage();
  const dexResponses = [];
  const historicalResponses = [];
  page.on('response', (response) => {
    if (response.url().includes('api.dexscreener.com')) dexResponses.push(response.status());
    if (response.url().includes('api.geckoterminal.com')) historicalResponses.push(response.status());
  });

  await page.goto(baseUrl, { waitUntil: 'networkidle', timeout: 30_000 });
  await page.getByRole('heading', { name: 'SOL Scalper' }).waitFor();
  await page.getByRole('heading', { name: 'Strategy settings' }).waitFor();
  await page.getByTestId('strategy-activity').waitFor();
  await page.getByRole('heading', { name: /Strategy activity · why no trade/i }).waitFor();
  await page.getByText('Required momentum move:', { exact: false }).waitFor();
  await page.getByText('Equity', { exact: true }).waitFor();
  await page.getByText('Available cash', { exact: true }).waitFor();
  await page.getByText('SOL holdings', { exact: true }).waitFor();

  await page.waitForFunction(() => document.body.innerText.includes('DEX feed OK'), undefined, { timeout: 30_000 });
  if (!dexResponses.some((status) => status === 200)) {
    throw new Error(`Browser did not receive a successful DexScreener response: ${dexResponses.join(',')}`);
  }

  await page.getByRole('heading', { name: 'Manual trading' }).waitFor();
  await page.getByLabel('Manual stake in USD').fill('5');
  await page.getByLabel('Manual trade duration').selectOption('15');
  await page.getByRole('button', { name: /BUY/ }).click();
  await page.getByText('1 active · $5.00 reserved', { exact: true }).waitFor();
  await page.waitForFunction(() => document.querySelector('.manual-history-row') !== null, undefined, { timeout: 25_000 });
  await page.locator('.manual-result-card').waitFor({ state: 'visible', timeout: 5_000 });
  await page.locator('.manual-result-top strong').waitFor();
  const visibleTradeResult = await page.locator('.manual-result-card').innerText();
  if (!/TRADE (WON|LOST|BREAK-EVEN)/.test(visibleTradeResult) || !/\$/.test(visibleTradeResult) || !/Entry/.test(visibleTradeResult) || !/Exit/.test(visibleTradeResult)) {
    throw new Error('Manual trade expiry did not show an explicit win/loss, P&L amount, entry and exit prices');
  }
  const manualBeforeReload = await page.evaluate(() => {
    const raw = localStorage.getItem('sol-scalper.manual-book.v1');
    if (!raw) return null;
    const book = JSON.parse(raw);
    return { balanceUsd: book.balanceUsd, tradeCount: book.trades.length, lastStatus: book.trades[0]?.status };
  });
  if (!manualBeforeReload || manualBeforeReload.lastStatus !== 'settled') {
    throw new Error('Timed manual paper trade did not settle and persist before reload');
  }
  await page.locator('svg.chart').waitFor({ state: 'visible' });

  await page.getByRole('heading', { name: 'Paper telemetry' }).waitFor();
  await page.getByText('Events retained', { exact: true }).waitFor();
  const exportButton = page.getByRole('button', { name: 'Export JSON', exact: true });
  await exportButton.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const panel = [...document.querySelectorAll('.telemetry-panel')].at(-1);
    return Number(panel?.querySelector('.telemetry-stats strong')?.textContent ?? 0) > 0;
  }, undefined, { timeout: 10_000 });
  const [telemetryDownload] = await Promise.all([
    page.waitForEvent('download'),
    exportButton.click(),
  ]);
  if (!telemetryDownload.suggestedFilename().endsWith('.json')) {
    throw new Error('Telemetry export did not produce a JSON download');
  }

  const grid = page.locator('label.strategy-toggle').filter({ hasText: 'Grid strategy' }).locator('input');
  const momentum = page.locator('label.strategy-toggle').filter({ hasText: 'Candle momentum' }).locator('input');
  const gridInitial = await grid.isChecked();
  const momentumInitial = await momentum.isChecked();
  await grid.click();
  await momentum.click();
  if (await grid.isChecked() === gridInitial || await momentum.isChecked() === momentumInitial) {
    throw new Error('Independent strategy toggles did not respond to browser interaction');
  }
  await page.getByRole('button', { name: 'Pause', exact: true }).click();
  await page.getByRole('button', { name: 'Resume', exact: true }).waitFor();
  await page.getByRole('button', { name: 'Resume', exact: true }).click();
  await page.waitForFunction(() => document.body.innerText.includes('DEX feed OK'), undefined, { timeout: 30_000 });

  // Verify the real dashboard restores strategy settings and the paper ledger
  // after a full browser reload, then rebases on a fresh DEX mark.
  const beforeReload = await page.evaluate(() => {
    const raw = localStorage.getItem('sol-scalper.paper-session.v1');
    if (!raw) return null;
    const session = JSON.parse(raw);
    return {
      gridEnabled: session.cfg.gridEnabled,
      momentumEnabled: session.cfg.momentumEnabled,
      cashUsd: session.engine.venue.cashUsd,
      sol: session.engine.venue.sol,
      tradeCount: session.engine.venue.trades.length,
    };
  });
  if (!beforeReload) throw new Error('Paper session snapshot was not written to local storage');
  await page.reload({ waitUntil: 'networkidle', timeout: 30_000 });
  await page.getByRole('heading', { name: 'SOL Scalper' }).waitFor();
  await page.waitForFunction(() => document.body.innerText.includes('DEX feed OK'), undefined, { timeout: 30_000 });
  const restoredToggles = await Promise.all([grid.isChecked(), momentum.isChecked()]);
  if (restoredToggles[0] !== beforeReload.gridEnabled || restoredToggles[1] !== beforeReload.momentumEnabled) {
    throw new Error('Strategy settings did not survive a browser reload');
  }
  const afterReload = await page.evaluate(() => {
    const session = JSON.parse(localStorage.getItem('sol-scalper.paper-session.v1') ?? 'null');
    return session ? {
      cashUsd: session.engine.venue.cashUsd,
      sol: session.engine.venue.sol,
      tradeCount: session.engine.venue.trades.length,
    } : null;
  });
  if (!afterReload || Math.abs(afterReload.cashUsd - beforeReload.cashUsd) > 1e-8
    || Math.abs(afterReload.sol - beforeReload.sol) > 1e-8
    || afterReload.tradeCount !== beforeReload.tradeCount) {
    throw new Error(`Paper ledger changed across reload: before=${JSON.stringify(beforeReload)} after=${JSON.stringify(afterReload)}`);
  }
  const manualAfterReload = await page.evaluate(() => {
    const book = JSON.parse(localStorage.getItem('sol-scalper.manual-book.v1') ?? 'null');
    return book ? { balanceUsd: book.balanceUsd, tradeCount: book.trades.length, lastStatus: book.trades[0]?.status } : null;
  });
  if (!manualAfterReload || manualAfterReload.tradeCount !== manualBeforeReload.tradeCount
    || manualAfterReload.lastStatus !== 'settled'
    || Math.abs(manualAfterReload.balanceUsd - manualBeforeReload.balanceUsd) > 1e-8) {
    throw new Error('Manual timed paper ledger did not survive browser reload');
  }

  // Historical replay intentionally requires 1-minute candles. The default
  // live strategy uses 30-second candles, so select the supported interval
  // through the real UI before asserting replay readiness.
  await page.getByText('Candle signal', { exact: true }).click();
  await page.locator('label.config-select-row').filter({ hasText: 'Candle length' }).locator('select').selectOption('60');
  const twoHourReplay = page.getByRole('button', { name: 'Run 2h DEX replay', exact: true });
  const dayReplay = page.getByRole('button', { name: 'Run 24h DEX replay', exact: true });
  await twoHourReplay.waitFor({ state: 'visible' });
  await page.waitForFunction(() => {
    const buttons = [...document.querySelectorAll('button')];
    return buttons.some((button) => button.textContent?.trim() === 'Run 2h DEX replay' && !button.disabled)
      && buttons.some((button) => button.textContent?.trim() === 'Run 24h DEX replay' && !button.disabled);
  }, undefined, { timeout: 10_000 });

  const replay = async (minutes, label) => {
    const button = page.getByRole('button', { name: label, exact: true });
    let lastFailure = 'Historical replay did not produce diagnostics';

    // GeckoTerminal can briefly rate-limit or fail a request. Retry one
    // transient upstream failure, but never turn missing/invalid data into a pass.
    for (let attempt = 1; attempt <= 2; attempt += 1) {
      await button.click();
      await page.getByText('Loading historical pool candles…', { exact: true }).waitFor({ timeout: 5_000 });
      await page.getByText('Loading historical pool candles…', { exact: true }).waitFor({ state: 'hidden', timeout: 60_000 });

      const errorPanel = page.locator('p.bad').filter({ hasText: /Historical|OHLCV|DEX API|pool|candles|timed out/i }).last();
      if (await errorPanel.count()) {
        lastFailure = (await errorPanel.innerText()).trim();
        if (attempt < 2 && /HTTP (429|5\d\d)|timed out|fetch failed|network/i.test(lastFailure)) {
          await wait(3_000);
          continue;
        }
        throw new Error(`${label}: historical replay failed: ${lastFailure}`);
      }

      const diagnostics = page.locator('.bt-grid').last();
      try {
        await diagnostics.waitFor({ state: 'visible', timeout: 5_000 });
        await page.waitForFunction(() => {
          const grids = [...document.querySelectorAll('.bt-grid')];
          const text = grids.at(-1)?.innerText?.toLowerCase() ?? '';
          return text.includes('coverage / requested') && text.includes('missing minute bars');
        }, undefined, { timeout: 5_000 });
      } catch {
        const visibleText = (await page.locator('.wide').innerText().catch(() => '')).slice(-1200);
        throw new Error(`${label}: replay finished without coverage diagnostics. Panel: ${visibleText}`);
      }

      const coverage = await diagnostics.innerText();
      const match = coverage.match(/coverage\s*\/\s*requested\s+(\d+)\s*\/\s*(\d+)\s*min/i);
      const missingMatch = coverage.match(/missing minute bars\s+(\d+)/i);
      if (!match || Number(match[2]) !== minutes || !missingMatch) {
        throw new Error(`${label}: historical replay did not render valid coverage diagnostics. Output: ${coverage}`);
      }
      const actual = Number(match[1]);
      const missing = Number(missingMatch[1]);
      console.log(JSON.stringify({ replay: label, attempt, coverageMinutes: actual, requestedMinutes: minutes, missingIntervals: missing, output: coverage }));
      // GeckoTerminal's inclusive minute boundary can make elapsed coverage
      // one minute longer than the requested lookback. Allow only that boundary.
      if (actual < Math.floor(minutes * 0.95) || actual > minutes + 1 || missing > Math.ceil(minutes * 0.05)) {
        throw new Error(`${label}: invalid historical coverage (${actual}/${minutes}, ${missing} missing bars)`);
      }
      return;
    }
    throw new Error(`${label}: replay failed after retry: ${lastFailure}`);
  };

  await replay(120, 'Run 2h DEX replay');
  await replay(1440, 'Run 24h DEX replay');
  if (historicalResponses.some((status) => status !== 200) || historicalResponses.length < 2) {
    throw new Error(`Expected successful GeckoTerminal requests for both replay windows; statuses: ${historicalResponses.join(',')}`);
  }

  await page.setViewportSize({ width: 390, height: 844 });
  await page.waitForTimeout(150);
  const mobileLayout = await page.evaluate(() => ({
    viewport: window.innerWidth,
    document: document.documentElement.scrollWidth,
    app: document.querySelector('.app')?.getBoundingClientRect().width ?? 0,
  }));
  if (mobileLayout.document > mobileLayout.viewport) {
    throw new Error(`Mobile layout overflows horizontally: ${JSON.stringify(mobileLayout)}`);
  }

  console.log(JSON.stringify({
    mobileLayout,
    browserSmoke: 'passed',
    dexResponses,
    historicalResponses,
    strategyToggles: 'independent interaction passed',
    pauseResume: 'passed',
    paperOnlyDisclosure: await page.getByText(/paper-only/i).count() > 0,
  }));
} finally {
  if (browser) await browser.close();
  server.kill('SIGTERM');
}
