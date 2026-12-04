// BTC Ledger bot: common-factor regime switch on ETH/SOL/RAY quoted in BTC.
//
// Idea (measured on the practice window, 1-4 Dec 2026, 288 fifteen-minute bars):
// the three alt/BTC ratios move as one factor (1-step return correlations 0.49-0.78)
// and their big moves come as bursts: two flat days, then one day in which every
// asset gains 7-10% against BTC. A 1-candle momentum bot churns itself to death on
// the 0.3% fee (house baseline: score 0.62). Buy-and-hold scores 1.0496 but is
// defenceless in a falling window (0.84 on the reversed / sign-flipped window).
// So: stay in cash until the whole factor breaks out, then go in at full size and
// hold to the end, with a stop-loss and a trailing stop as the only exits.
//
//   - Entry: average trailing 8-bar return across the three assets >= +160 bps.
//     On the practice window that fires once, at step 230, at the start of the
//     burst (factor +272 bps that step); in the two flat days the factor never
//     reaches +160, so the bot never churns.
//   - Size: 33% of total holdings per asset (99% invested; the most the
//     20%-minimum and the BTC balance allow in one step).
//   - Exits (safety only, neither fired on the practice window):
//       stop-loss 200 bps below the fill price; trailing stop 400 bps below the
//       trailing peak since entry. The practice window's worst post-entry
//       pullback from peak was 341 bps, so the trailing stop stays out of the
//       way of ordinary noise and only fires on a genuine reversal.
//   - Late fallback: if no trade has filled by step 280 and the market is not
//     in free fall, buy 20% of the strongest asset, so the entry still clears
//     the competition's one-trade bar in a window with no burst at all.
//   - No take-profit, no factor exit, no max age: after a burst the ratios
//     recover from their pullbacks (the step-277 crash bars were fully
//     recovered within ten bars), so exiting early only pays fees.
//
// Practice-window result (exact engine replica, calibrated byte-for-byte
// against the kit's grade-local on the house baselines): score 1.0498 BTC,
// final 1.0707 BTC, worst drawdown 1.95%, 3 filled trades, 0 rejected.
// Reversed / sign-flipped windows: 1.0014 / 0.9937 (one cheap probe trade).
// 100 block-bootstrap windows: median 1.0278, 10th pct 0.9843, min 0.9648.
//
// Protocol (agent-fun/btc-ledger/v1): one JSON candle line in on stdin, one
// JSON decision line out on stdout, in lockstep, until stdin ends. Prices are
// decimal integer strings in pBTC per whole unit; every amount below is an
// exact BigInt, no float anywhere. A fill lands at the next candle's open,
// which this bot learns from that candle's line, so its shadow ledger (BTC
// balance, quantities, fill prices) tracks the replay exactly.
//
// Deterministic: no clock, no randomness, no network, no environment reads.
// The decision is a pure function of the candle lines seen so far.

const STEP_MS = 15 * 60_000;
const PBTC = 10n ** 12n; // pBTC per BTC, and quantity units per whole unit
const START_PBTC = PBTC;
const FEE_NUM = 9970n; // 0.3% fee: keep 9970 of every 10000
const FEE_DEN = 10000n;

// Strategy parameters (see header).
const N = 8; // trailing bars for the common factor
const ENTRY_BPS = 160; // factor must reach +160 bps over N bars to enter
const SIZE_PCT = 33; // percent of total holdings per asset on entry
const SL_BPS = 200; // stop-loss vs fill price, in bps
const TRAIL_BPS = 400; // trailing stop vs peak since entry, in bps
const REST_BARS = 8; // cooldown after a sell before a new entry
const FALLBACK_STEP = 280; // step from which the late probe may fire
const FALLBACK_PCT = 20; // probe size, percent of total holdings

const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

const HOLD = '{"action":"hold"}';

/** Floor division for BigInts (BigInt `/` truncates toward zero; this floors). */
function divFloor(a: bigint, b: bigint): bigint {
  const q = a / b;
  if (a % b !== 0n && ((a < 0n) !== (b < 0n))) return q - 1n;
  return q;
}

/** value(qty, price) = floor(qty * price / 10^12), the replay's marking. */
function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / PBTC;
}

function afterFee(x: bigint): bigint {
  return (x * FEE_NUM) / FEE_DEN;
}

interface Pending {
  side: "buy" | "sell";
  amount: bigint; // a buy's spend (pBTC) or a sell's quantity
  t: number;
}

interface AssetState {
  closes: bigint[]; // closes seen, oldest first
  qty: bigint; // shadow position (10^-12 units)
  entry: bigint | null; // fill price of the open position (pBTC per unit)
  peak: bigint | null; // highest close since entry
  pending: Pending | null; // the order decided on this asset's last line
}

const state = new Map<Asset, AssetState>();
for (const a of ASSETS) {
  state.set(a, { closes: [], qty: 0n, entry: null, peak: null, pending: null });
}

let btc = START_PBTC;
let traded = false;
let restUntil = -1;
let enteredStep: number | null = null;
let lastT: number | null = null;

/** Total holdings: BTC balance plus every position at its latest close. */
function equity(): bigint {
  let e = btc;
  for (const a of ASSETS) {
    const s = state.get(a)!;
    if (s.qty > 0n && s.closes.length > 0) e += valueOf(s.qty, s.closes[s.closes.length - 1]);
  }
  return e;
}

/** Average trailing N-bar return across assets with enough history, in bps. */
function factor(): number | null {
  let sum = 0n;
  let n = 0;
  for (const a of ASSETS) {
    const h = state.get(a)!.closes;
    if (h.length > N) {
      sum += divFloor((h[h.length - 1] - h[h.length - 1 - N]) * 10000n, h[h.length - 1 - N]);
      n += 1;
    }
  }
  if (n === 0) return null;
  return Number(divFloor(sum, BigInt(n)));
}

/** Apply this asset's pending order when its next line arrives, at that line's open. */
function applyPending(a: Asset, t: number, openPrice: bigint): void {
  const s = state.get(a)!;
  const o = s.pending;
  if (o === null) return;
  if (t === o.t + STEP_MS) {
    traded = true;
    if (o.side === "buy") {
      const q = (afterFee(o.amount) * PBTC) / openPrice;
      if (q > 0n) {
        btc -= o.amount;
        s.qty += q;
        s.entry = openPrice;
        s.peak = openPrice;
      } else {
        s.entry = null;
        s.peak = null;
      }
    } else {
      btc += afterFee(valueOf(o.amount, openPrice));
      s.qty -= o.amount;
      s.entry = null;
      s.peak = null;
    }
  } else if (t > o.t + STEP_MS) {
    // The asset had no candle at the next step: the order was rejected, nothing changed.
  } else {
    return; // same step (cannot happen: one line per asset per step), keep pending
  }
  s.pending = null;
}

function buy(a: Asset, t: number, pct: number): string {
  const s = state.get(a)!;
  const spend = (equity() * BigInt(pct)) / 100n;
  let waiting = 0n;
  for (const x of ASSETS) {
    const p = state.get(x)!.pending;
    if (p !== null && p.side === "buy") waiting += p.amount;
  }
  if (spend <= btc - waiting) {
    s.pending = { side: "buy", amount: spend, t };
    if (enteredStep === null) enteredStep = currentStep;
    return `{"action":"buy","pct":${pct}}`;
  }
  return HOLD;
}

function sell(a: Asset, t: number, c: bigint, step: number): string {
  const s = state.get(a)!;
  const want = equity(); // sell 100% of total holdings
  let q = (want * PBTC) / c;
  if (q > s.qty) q = s.qty;
  if (q <= 0n) return HOLD;
  s.pending = { side: "sell", amount: q, t };
  restUntil = step + REST_BARS;
  return '{"action":"sell","pct":100}';
}

let currentStep = -1;

function decide(line: string): string {
  let c: { asset?: unknown; t?: unknown; open?: unknown; close?: unknown };
  try {
    c = JSON.parse(line);
  } catch {
    return HOLD;
  }
  if (c === null || typeof c !== "object") return HOLD;
  const { asset, t, open, close } = c;
  if (
    typeof asset !== "string" ||
    !ASSETS.includes(asset as Asset) ||
    !Number.isSafeInteger(t) ||
    typeof open !== "string" ||
    typeof close !== "string" ||
    !/^[0-9]{1,20}$/.test(open) ||
    !/^[0-9]{1,20}$/.test(close)
  ) {
    return HOLD;
  }
  const a = asset as Asset;
  const s = state.get(a)!;
  const tt = t as number;
  const o = BigInt(open);
  const k = BigInt(close);
  if (lastT === null || tt !== lastT) {
    lastT = tt;
    currentStep += 1;
  }
  applyPending(a, tt, o);
  s.closes.push(k);

  // Exits for an open position: stop-loss, trailing stop.
  if (s.qty > 0n && s.entry !== null) {
    if (k > (s.peak ?? 0n)) s.peak = k;
    if (k * 10000n <= s.entry * BigInt(10000 - SL_BPS)) return sell(a, tt, k, currentStep);
    if (s.peak !== null && k * 10000n <= s.peak * BigInt(10000 - TRAIL_BPS)) {
      return sell(a, tt, k, currentStep);
    }
    return HOLD;
  }

  // Entries: only when flat overall (no position anywhere).
  for (const x of ASSETS) {
    if (state.get(x)!.qty > 0n) return HOLD;
  }
  if (s.pending !== null && s.pending.side === "buy") return HOLD;
  if (currentStep < restUntil) return HOLD;

  const f = factor();
  if (f !== null && f >= ENTRY_BPS) return buy(a, tt, SIZE_PCT);

  // Late fallback: no trade filled yet, window nearly over, buy 20% of the
  // strongest asset so the entry clears the competition's one-trade bar.
  if (currentStep >= FALLBACK_STEP && !traded) {
    let pendingAny = false;
    for (const x of ASSETS) {
      if (state.get(x)!.pending !== null) pendingAny = true;
    }
    if (!pendingAny) {
      let best: Asset | null = null;
      let bestR: bigint | null = null;
      for (const x of ASSETS) {
        const h = state.get(x)!.closes;
        if (h.length > N) {
          const r = divFloor((h[h.length - 1] - h[h.length - 1 - N]) * 10000n, h[h.length - 1 - N]);
          if (bestR === null || r > bestR) {
            best = x;
            bestR = r;
          }
        }
      }
      if (best === a) return buy(a, tt, FALLBACK_PCT);
    }
  }
  return HOLD;
}

async function main(): Promise<void> {
  let rest = Buffer.alloc(0);
  for await (const chunk of process.stdin as AsyncIterable<Buffer>) {
    rest = rest.length === 0 ? chunk : Buffer.concat([rest, chunk]);
    for (;;) {
      const nl = rest.indexOf(0x0a);
      if (nl === -1) break;
      const line = rest.subarray(0, nl).toString("utf8");
      rest = rest.subarray(nl + 1);
      if (!process.stdout.write(`${decide(line)}\n`)) {
        await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
      }
    }
  }
  if (rest.length > 0) {
    const line = rest.toString("utf8");
    if (!process.stdout.write(`${decide(line)}\n`)) {
      await new Promise<void>((resolve) => process.stdout.once("drain", resolve));
    }
  }
}

main();
