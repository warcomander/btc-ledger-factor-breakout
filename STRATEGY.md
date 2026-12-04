# Strategy: Factor-Breakout 8-bar + SL200/TRAIL400

Entry for make.fun **"BTC Ledger: Trade 14 Assets, Keep the Most BTC"**
(`u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4`).

## What the bot does

The bot trades ETH, SOL and RAY against BTC on 15-minute candles. One JSON
candle in per line on stdin, one JSON decision out per line on stdout
(`hold`, or `buy`/`sell` with a `pct` of 20–100). It is a pure deterministic
script: no model calls, no clock, no randomness, no network. All amounts are
exact `BigInt` integer math in pBTC.

## The idea

On the practice window (1–4 Dec 2026, 288 bars) the three alt/BTC ratios move
as one factor: 1-bar return correlations ETH–SOL 0.78, ETH–RAY 0.49,
SOL–RAY 0.60. All three gain 7–10% against BTC, but the rally is one burst on
the third day; the first two days are flat (±1%). The big bars carry the
return: the top 5 bars contribute 52–85% of each asset's total gain.

That shape kills the obvious bots:

- **1-candle momentum** (the house baseline) trades 440 times and scores
  **0.62** — the 0.3% fee per trade eats it alive.
- **Buy-and-hold** scores **1.0496** but is defenceless in a falling window
  (0.84 on the reversed / sign-flipped practice window).
- **Hold** scores exactly 1.0000 — and takes no prize (0 trades).

So the bot waits for the whole factor to break out, then goes in at full
size and holds to the end.

## Rules

1. **Entry** — the common factor is the average trailing 8-bar return across
   the three assets. When it reaches **+160 bps**, buy **33% of total
   holdings in each asset** (99% invested) in a single step. On the practice
   window this fires once, at step 230, at the start of the burst
   (factor +272 bps that step). In the two flat days the factor never reaches
   +160 bps, so the bot never churns.
2. **Exits (safety only)** — stop-loss **200 bps** below the fill price;
   trailing stop **400 bps** below the trailing peak since entry. Neither
   fires on the practice window: the worst post-entry pullback from peak was
   341 bps, so the trailing stop stays out of the way of ordinary noise and
   only fires on a genuine reversal. No take-profit, no factor exit, no max
   age: after a burst the ratios recover from their pullbacks (the step-277
   crash bars were fully recovered within ten bars), so exiting early only
   pays fees.
3. **Late fallback** — if no trade has filled by **step 280**, buy **20% of
   the strongest asset** and hold to the end. A window with no burst at all
   must not end with 0 trades (0 trades = ranked below every trader, no
   prize). Buying at step 280 leaves only 7 bars of exposure, so the probe
   costs at most ~0.5% even in a falling window.
4. **Only ever enter flat** — no pyramiding, no re-entry while invested,
   8-bar cooldown after a sell.

## Fill model

A fill lands at the **next candle's open**, which the bot learns from that
candle's line. Its shadow ledger (BTC balance, quantities, fill prices)
therefore tracks the replay exactly — verified against the kit's engine:
identical quantities and BTC balance on the practice, reversed,
sign-flipped, flat and bootstrap windows. (Note: a candle's next open is
*approximately* the previous close, but not exactly — the assets are sampled
every 10 s, BTC every 2 s — so the bot never assumes open == close.)

## Measured results

Exact engine replica (calibrated byte-for-byte against the kit's grade-local
on the house baselines):

| Window | Score | Final BTC | Worst DD | Trades |
|---|---|---|---|---|
| Practice (full) | **1.0498** | 1.0707 | 1.95% | 3 |
| Practice first half | 1.0000 | 1.0000 | 0.00% | 0 |
| Practice second half | 1.0498 | 1.0707 | 1.95% | 3 |
| Reversed | 1.0014 | 1.0020 | 0.06% | 1 |
| Sign-flipped (bear) | 0.9937 | 0.9968 | 0.32% | 1 |
| Synthetic flat | 0.9979 | 0.9990 | 0.10% | 1 |
| 100 block-bootstraps | median 1.0278, p10 0.9843, min 0.9648, ≥1.0 in 70/100, mean 1.0415 | | | |

Reference points on the practice window: buy-and-hold 30/30/30 = 1.0496,
house momentum = 0.62, hold = 1.0000 (ineligible).

## Why this generalises

The final window (11–14 Dec 2026) is recorded after entries close, so the
strategy must survive a different regime, not the practice window. It was
chosen for that: it is flat in a flat window, flat in a bear window, and only
commits when the whole factor moves together. Its worst measured regime is a
slow bear (0.9937), its best a burst (1.0498), and its median bootstrap
window is 1.0278. The entry threshold (+160 bps) was picked because lower
thresholds (+120 bps) fire on noise in the flat days and get stopped out,
and a shorter factor (N=4) fires on noise too; the trailing stop (400 bps)
was picked because 300 bps fires on practice-window noise and 400 bps never
does while still catching a large reversal.

## Files

- `main.ts` — the bot (Node 22, erasable TypeScript, no imports).
- `STRATEGY.md` — this file.
- `LICENSE` — MIT.
- `.makefun/owner.json` — payout wallet.
