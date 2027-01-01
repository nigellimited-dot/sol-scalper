# SOL Scalper

A paper-trading terminal for SOL/USDC using read-only Solana DEX market data. Grid and candle-momentum strategies can be enabled independently. It needs no wallet and no key.

**Live app:** https://nigellimited-dot.github.io/sol-scalper/

## Run it

```bash
npm install
npm run dev      # http://localhost:3000
npm run build
```

## What the bot does

One engine runs the Grid and Candle Momentum strategies with shared risk controls. The live paper session and synthetic backtest use the same execution rules.

### 1. Candle momentum (30 to 60 second candles)

- Build a candle from the price feed. Select 30 or 60 seconds.
- When a candle closes **up** by `moveBps`, buy one lot.
- When a candle closes **down** by `moveBps`, sell the position.
- `confirmCandles` makes the bot wait for 1 to 3 candles in the same direction.
- The bot shows the last candle move in basis points (bps). 100 bps = 1%.

### 2. Grid

- The bot sets an anchor price and puts levels above and below it. Each gap is `gridStepBps` and each side has `gridLevels` levels.
- Price falls through a level: buy one lot.
- Price rises through a level: sell one lot.
- If price leaves the outer level, the bot re-anchors the grid at the new price.
- The grid earns money in a flat market. The candle rule trades the fast moves.

### 3. Risk

- Take profit closes the whole position at `takeProfitBps` above the average cost.
- Stop loss closes the whole position at `stopLossBps` below the average cost.
- After a stop loss the bot stops new buys for `cooldownCandles` candle closes, so it does not buy straight back into the same drop. The header shows the pause and the candles left. Set it to 0 to turn the pause off.
- Daily loss limit. The bot measures the day profit and loss from equity at UTC midnight. When the day loss reaches `dailyLossLimitUsd`, all new buys stop until the next UTC day. Sells still work, so the bot can close the open position. The header shows the day profit and loss and a red line when the limit is hit. Set it to 0 to turn it off.
- `maxPositionUsd` caps the open position. New buys stop when the cap is reached.
- Every fill pays `feeBps` plus `slippageBps`, one time per side.

### Signal arbitration and inventory rules

- Risk exits (take profit and stop loss) run before strategy entries and suppress all new strategy orders on the same tick.
- At most one strategy order is accepted per market tick. A confirmed candle-momentum signal takes precedence over a grid signal; the grid can act on a later tick if its crossing condition is still valid.
- A single price jump crossing several grid levels produces at most one grid order, at the first crossed level. The engine does not pyramid a burst of orders into a fast move.
- Grid sells are limited to SOL accumulated by grid buys. They cannot liquidate SOL opened by candle momentum, and they are blocked unless expected proceeds after sell fees and slippage exceed the grid inventory's own average cost. A full-position risk or momentum exit clears the grid inventory attribution.
- The stop-loss cooldown blocks entries through the complete final cooldown candle; the next candle is the first one eligible to open a new position.
- Daily P&L is refreshed after each accepted mark and fill, and reaching the daily loss limit blocks new buys immediately while leaving protective sells available.

## Default settings

| Setting | Value | Meaning |
| --- | --- | --- |
| Candle | 30 s | Signal window |
| Move trigger | 25 bps | Candle move that fires a trade |
| Confirm | 1 bar | No extra wait |
| Grid levels | 6 each side | Buy below, sell above |
| Grid gap | 50 bps | Space between levels |
| Order size | 40 USD | One lot |
| Max position | 300 USD | Risk cap |
| Take profit | 70 bps | Close the position |
| Stop loss | 120 bps | Cut the loss |
| Pause after stop loss | 2 candles | No new buys after a stop |
| Daily loss limit | 50 USD | No new buys for the rest of the UTC day after this loss |
| Fee | 8 bps | DEX fee plus priority fee, per side |
| Slippage | 10 bps | Per side |

Start balance is 1000 USD. The bot holds USDC and SOL.

## Files

- `src/lib/engine.ts` — paper broker and all three rule sets.
- `src/lib/feed.ts` — read-only Solana DEX SOL/USDC price feed; synthetic generator is backtest-only.
- `src/lib/backtest.ts` — replay of synthetic 1 second ticks through a fresh engine.
- `src/lib/historical.ts` — public GeckoTerminal one-minute OHLCV fetch and close-only replay for the selected SOL/USDC pool.
- `src/App.tsx` — the dashboard: chart, settings, grid ladder, fills, backtest.
- `src/components/*` — chart, settings, stats, ladder, trade log, backtest and telemetry panels.
- `src/lib/telemetry.ts` — bounded local-browser telemetry event store (last 5,000 events), including every successful live quote tick for tick-level paper analysis.

## Historical DEX replay

The Backtest panel includes a separate historical replay using the selected live SOL/USDC pool address and GeckoTerminal public OHLCV. It supports 2-hour and 24-hour windows with completed 1-minute candles. Select the 1-minute candle setting before running it; 30-second strategy replay requires trade/tick history that this public candle endpoint does not provide. Each completed candle's observed open and close are processed sequentially; orders are simulated at the observed price that triggers them. Intraminute highs/lows are intentionally not used or inferred, so grid crossings and protective exits inside a minute can be missed. The output is a research diagnostic, not proof of profitability or execution quality. The public API is beta, cached, and rate-limited; historical fetch failures stop the replay rather than substituting synthetic data.

## Execution boundary

The browser app is paper-only. Runtime price marks come from DexScreener-indexed Solana SOL/USDC pools. A feed error stops engine ticks; there is no Binance, stale-price, or synthetic runtime fallback. Grid and candle momentum have independent switches. The synthetic generator is used only by the backtest.

## Going live (not included)

This app has no signing code and no key. To send real orders, add a small server process. Do not put a private key in a browser app.

1. Keep the key in a project secret on the server. Never in the repo or the browser.
2. Read pool state from a trusted Solana RPC websocket and build candles on the server; do not treat a third-party price index as an execution quote.
3. Run the same engine on the server. When it emits a fill, call the Jupiter quote and swap API for the route SOL to USDC or USDC to SOL. Set a slippage limit in the request.
4. Send one transaction at a time. Confirm it before the next signal. A 30 second candle can overlap a slow confirmation, so drop signals that are older than one candle.
5. Keep the daily loss limit on and add a kill switch. Start with the smallest lot the pool allows.

## Limits of this model

- The backtest uses a synthetic random-walk feed and is not a historical DEX replay. Treat it as a strategy stress test, not evidence of live profitability.
- A fast drop fills many grid buys at once. This is the main loss mode. Keep the order size small.
- The daily loss limit uses equity at UTC midnight. In the backtest the window is only 2 hours, so the limit rarely fires. The 24 hour run shows it does.
- Fees matter. At 8 bps fee plus 10 bps slippage per side, a round trip costs 36 bps. The grid gap and the move trigger must be larger than this cost.
