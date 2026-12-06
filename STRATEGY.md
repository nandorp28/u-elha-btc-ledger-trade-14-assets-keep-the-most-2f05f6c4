# SteadyLedger — strategy

A deterministic rule bot for "BTC Ledger: Trade 14 Assets, Keep the Most
BTC". It trades ETH, SOL and RAY against BTC on 15-minute candles, starting
from 1 BTC. Score = final BTC x (1 - worst drawdown), so the design protects
the downside as hard as it chases upside: a bot that never trades scores
exactly 1.0000 BTC, and every position must earn its drawdown.

## How the bot decides

One JSON line in per candle, exactly one JSON decision line out. The bot
keeps, per asset, two exponential moving averages of the BTC-quoted close
(fast 8 bars = 2h, slow 96 bars = 24h), the fill price and peak close of any
open position, and an exact BigInt ledger of its own BTC balance, positions
and pending orders — mirroring the engine's own arithmetic (0.3% fee, fills
at the next candle open), so it always knows what a buy would really cost
and never places an order the engine would reject.

**Entry.** After an 8-bar warm-up, when the fast EMA is above the slow EMA
and the close is above the fast EMA (trend up, price confirming), buy 25%
of total holdings in that asset. One open position per asset at a time; no
new entries in the final 8 bars (orders decided on the last step never
fill). Maximum exposure is 75% of holdings, leaving a 25% BTC cash buffer.

**Exit.** Sell the whole position (pct 100) when either stop fires:

- *Trailing stop:* close falls 6% below the highest close since entry.
- *Hard stop:* close falls 10% below the fill price.

After a stop-out the asset rests 48 bars (12h) before it may re-enter, so a
falling market's bounces cannot whipsaw the bot back in immediately.

**Why this shape.** The practice window (1–4 Dec 2026) was a steady
alt-vs-BTC rally: ETH/BTC +9.5%, SOL/BTC +7.1%, RAY/BTC +9.9%, with
per-asset pullbacks of 1.8–4.7%. A plain buy-and-hold of the three alts
scores ~1.054 BTC there, but it has no defence at all: on a mirrored
(falling) copy of the same window it scores ~0.822. A fast
momentum-chasing bot is worse — the house momentum baseline scores 0.621
on the practice window, churning 440 trades and 0.232 BTC of fees.
SteadyLedger buys early, then lets the trend run under a wide trailing
stop that the practice window's pullbacks never touch, so on the practice
window it keeps nearly all of buy-and-hold's gain while the stops bound
the loss on any window where the trend turns against it.

## Validation (local, kit grader — see the submission record)

- `grade-local --driver process`, two executions, L1 regrade reproduced
  byte for byte (deterministic): **score 1,041,931,013,955 pBTC
  (1.0419 BTC), final 1.0617 BTC, worst drawdown 1.86%, 3 trades, 0
  rejected, fees ~0.0047 BTC**. Beats the hold baseline (1.0000 BTC,
  0 trades, bar not met) and the house momentum baseline (0.6209 BTC).
- Stress windows built from the practice data in ratio space (mirrored
  fall, 20%-compressed moves, shuffled returns, steady −8% drift): worst
  case 0.9290, average 0.9984 — versus buy-and-hold's worst case 0.8220.
  The practice number is a qualification gate, not a forecast: the final
  window (11–14 Dec) is a different market.

## Determinism

No randomness, no clock, no environment, no network, no files. All money
math is integer BigInt; the EMAs are plain doubles updated in a fixed
order. The same candles always produce the same decisions.
