// SteadyLedger — deterministic BTC-ledger trading bot.
//
// Strategy (see STRATEGY.md): buy each alt (ETH, SOL, RAY) early on a
// confirmed short-term uptrend vs BTC, hold through the trend, and exit the
// whole position on a 6% trailing stop or a 10% hard stop off the fill.
// After a stop-out the asset rests 48 bars before it may re-enter.
// No randomness, no clock, no network, no files: every decision is a pure
// function of the candles seen so far, so two runs agree line for line.
//
// Protocol: one JSON line in per candle, exactly one JSON decision line out.
// Prices are decimal integer strings in pBTC per whole unit of the asset.
// All money math is exact BigInt, mirroring the engine's own rules, so the
// bot always knows its real balance, positions and pending orders.

import * as readline from "node:readline";

const ASSETS = ["ETH", "SOL", "RAY"] as const;
type Asset = (typeof ASSETS)[number];

// ---- Strategy parameters (tuned on the practice window + stress windows) ----
const FAST_LEN = 8; // bars in the fast EMA (2h)
const SLOW_LEN = 96; // bars in the slow EMA (24h)
const ENTRY_BPS = 0; // enter when fast EMA is above slow EMA
const TRAIL_NUM = 94n; // trailing stop: exit when close < peak * 94/100
const HARD_NUM = 90n; // hard stop: exit when close < entry * 90/100
const BUY_PCT = 25; // buy spends 25% of total holdings per asset
const WARMUP_STEPS = 8; // bars of history before the first entry
const COOLDOWN_STEPS = 48; // bars of rest after a stop-out (12h)
const LAST_ENTRY_STEP = 280; // no new entries in the final 8 bars
const STEP_MS = 900000; // 15 minutes between steps

// ---- Engine constants (from the bounty rules) ----
const SCALE = 1000000000000n; // 10^12: pBTC per BTC, and 10^-12 units per qty
const FEE_NUM = 9970n; // 0.3% fee: keep 9970/10000
const FEE_DEN = 10000n;

function valueOf(qty: bigint, price: bigint): bigint {
  return (qty * price) / SCALE;
}

interface PendingBuy {
  spend: bigint;
  t: number;
}

interface PendingSell {
  qty: bigint;
  t: number;
}

interface AssetState {
  seen: boolean;
  emaFast: number;
  emaSlow: number;
  qty: bigint; // position, counted in 10^-12 units
  latestClose: bigint; // latest close seen for this asset
  entry: bigint; // fill open of the current position (0 when flat)
  peak: bigint; // highest close since entry
  pendingBuy: PendingBuy | null;
  pendingSell: PendingSell | null;
  coolUntil: number; // step index; no entries at or before this step
}

const state: Record<Asset, AssetState> = {
  ETH: freshState(),
  SOL: freshState(),
  RAY: freshState(),
};

function freshState(): AssetState {
  return {
    seen: false,
    emaFast: 0,
    emaSlow: 0,
    qty: 0n,
    latestClose: 0n,
    entry: 0n,
    peak: 0n,
    pendingBuy: null,
    pendingSell: null,
    coolUntil: -1,
  };
}

let balance = 1000000000000n; // start: 1 BTC, in pBTC
let stepIndex = -1;
let lastT = -1;

function totalHoldings(): bigint {
  let e = balance;
  for (const a of ASSETS) {
    const s = state[a];
    if (s.qty > 0n && s.latestClose > 0n) e += valueOf(s.qty, s.latestClose);
  }
  return e;
}

function pendingSpends(): bigint {
  let total = 0n;
  for (const a of ASSETS) {
    const p = state[a].pendingBuy;
    if (p) total += p.spend;
  }
  return total;
}

// Apply (or drop) this asset's pending order using the open of the line
// that just arrived. A fill happens only when this line is exactly one step
// after the decision; a later line means the asset had no candle at the
// next step and the order never filled.
function settlePending(a: Asset, line: { t: number; open: bigint }): void {
  const s = state[a];
  if (s.pendingBuy) {
    const p = s.pendingBuy;
    s.pendingBuy = null;
    if (line.t === p.t + STEP_MS) {
      const qty =
        (((p.spend * FEE_NUM) / FEE_DEN) * SCALE) / line.open;
      if (qty > 0n) {
        balance -= p.spend;
        s.qty += qty;
        s.entry = line.open;
        s.peak = 0n; // set from this line's close below
      }
    }
    // else: order never filled; no balance change, no position.
  }
  if (s.pendingSell) {
    const p = s.pendingSell;
    s.pendingSell = null;
    if (line.t === p.t + STEP_MS) {
      const qty = p.qty < s.qty ? p.qty : s.qty;
      if (qty > 0n) {
        const proceeds = (valueOf(qty, line.open) * FEE_NUM) / FEE_DEN;
        balance += proceeds;
        s.qty -= qty;
      }
      // Fill confirmed: the position is closed, so its entry/peak lapse.
      // (If the sell never filled, entry/peak stay so the stops keep
      // working on the still-held position.)
      if (s.qty === 0n) {
        s.entry = 0n;
        s.peak = 0n;
      }
    }
    // else: order never filled; the position stays held.
  }
}

function decide(
  a: Asset,
  t: number,
  open: bigint,
  close: bigint,
): string {
  const s = state[a];

  // 1. Update the trend filters with this candle's close.
  const c = Number(close);
  if (!s.seen) {
    s.seen = true;
    s.emaFast = c;
    s.emaSlow = c;
  } else {
    const kf = 2 / (FAST_LEN + 1);
    const ks = 2 / (SLOW_LEN + 1);
    s.emaFast += kf * (c - s.emaFast);
    s.emaSlow += ks * (c - s.emaSlow);
  }
  s.latestClose = close;

  // 2. Track the peak close of the open position (set at the fill line).
  if (s.qty > 0n) {
    if (s.peak === 0n || close > s.peak) s.peak = close;
  }

  const holding = s.qty > 0n;

  // 3. Warm-up: no trading until the filters have some history.
  if (stepIndex < WARMUP_STEPS) return '{"action":"hold"}';

  if (holding) {
    // Trailing stop off the peak close.
    if (close * 100n < s.peak * TRAIL_NUM) {
      return sellAll(a, t);
    }
    // Hard stop off the fill price.
    if (close * 100n < s.entry * HARD_NUM) {
      return sellAll(a, t);
    }
    return '{"action":"hold"}';
  }

  // Flat: may enter when the trend is up, the price confirms above the
  // fast EMA, the cooldown after a stop-out has passed, and entries are
  // still open in this window.
  if (stepIndex <= s.coolUntil) return '{"action":"hold"}';
  if (stepIndex > LAST_ENTRY_STEP) return '{"action":"hold"}';
  if (!(s.emaFast > s.emaSlow)) return '{"action":"hold"}';
  if (!(c > s.emaFast)) return '{"action":"hold"}';

  const spend = (totalHoldings() * BigInt(BUY_PCT)) / 100n;
  if (spend <= 0n) return '{"action":"hold"}';
  // The engine rejects a buy whose spend exceeds the balance less the
  // spends of buys still waiting to fill; never place one that cannot fill.
  if (spend > balance - pendingSpends()) return '{"action":"hold"}';
  s.pendingBuy = { spend, t };
  return `{"action":"buy","pct":${BUY_PCT}}`;
}

function sellAll(a: Asset, t: number): string {
  const s = state[a];
  if (s.qty <= 0n) return '{"action":"hold"}';
  s.pendingSell = { qty: s.qty, t };
  s.coolUntil = stepIndex + COOLDOWN_STEPS;
  return '{"action":"sell","pct":100}';
}

const rl = readline.createInterface({ input: process.stdin, terminal: false });

rl.on("line", (raw: string) => {
  let out = '{"action":"hold"}';
  try {
    const line = JSON.parse(raw) as {
      asset?: unknown;
      t?: unknown;
      open?: unknown;
      close?: unknown;
    };
    if (
      typeof line.asset === "string" &&
      (line.asset === "ETH" || line.asset === "SOL" || line.asset === "RAY") &&
      typeof line.t === "number" &&
      typeof line.open === "string" &&
      typeof line.close === "string"
    ) {
      const a = line.asset as Asset;
      const t = line.t;
      const open = BigInt(line.open);
      const close = BigInt(line.close);
      if (t !== lastT) {
        lastT = t;
        stepIndex += 1;
      }
      settlePending(a, { t, open });
      out = decide(a, t, open, close);
    }
  } catch {
    out = '{"action":"hold"}';
  }
  process.stdout.write(out + "\n");
});
