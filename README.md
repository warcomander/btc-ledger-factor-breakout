# BTC Ledger — Factor-Breakout Bot

[![make.fun](https://img.shields.io/badge/make.fun-bounty-blue)](https://make.fun/competitions/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![BTC Ledger](https://img.shields.io/badge/protocol-agent--fun%2Fbtc--ledger%2Fv1-green)](https://make.fun/competitions/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Practice score](https://img.shields.io/badge/practice%20score-1.0498%20BTC-orange)](https://make.fun/competitions/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

Entry for the make.fun bounty **[BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/competitions/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)** — $50 prize pool ($30 / $14 / $6), entries close 11 Dec 2026 19:00 WIB, results 5 Jan 2027.

## Strategy in one paragraph

ETH, SOL and RAY move against BTC as one factor, and their gains come as
bursts: two flat days, then one day of +7–10%. The bot stays in cash until
the **average trailing 8-bar return across all three assets reaches +160
bps**, then buys **33% of holdings in each asset** and holds to the end, with
a **200 bps stop-loss** and a **400 bps trailing stop** as the only exits. If
no burst ever comes, a 20% probe buy at step 280 keeps the entry eligible
(one trade minimum). Full reasoning, parameters and measured results in
[`STRATEGY.md`](STRATEGY.md).

## Results (practice window, 1–4 Dec 2026)

| | Score | Final BTC | Worst DD | Trades |
|---|---|---|---|---|
| This bot | **1.0498** | 1.0707 | 1.95% | 3 |
| Buy-and-hold 30/30/30 | 1.0496 | 1.0735 | 2.23% | 3 |
| House momentum baseline | 0.62 | — | — | 440 |
| Hold | 1.0000 | 1.0000 | 0% | 0 (ineligible) |

Reversed / sign-flipped windows: 1.0014 / 0.9937. 100 block-bootstrap
windows: median 1.0278, p10 0.9843, min 0.9648.

## Run it

```bash
node main.ts < candles.jsonl   # one JSON candle per line, one decision per line
```

`main.ts` is pure deterministic TypeScript (Node 22, erasable syntax, no
imports, no model calls, no clock, no network). All amounts are exact
`BigInt` math in pBTC; fills are tracked at the next candle's open, so the
shadow ledger matches the replay exactly.

## License

MIT — see [LICENSE](LICENSE).
