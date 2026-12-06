[![make.fun](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Rank](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/nandorp28/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/rank.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)
[![Reward](https://make.fun/badge/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/nandorp28/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4/reward.svg)](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4)

# SteadyLedger — BTC Ledger trading bot

Deterministic rule bot for the make.fun bounty [BTC Ledger: Trade 14 Assets, Keep the Most BTC](https://make.fun/bounty/u-elha-btc-ledger-trade-14-assets-keep-the-most-2f05f6c4) ($50). It trades ETH, SOL and RAY against BTC on 15-minute candles, starting from 1 BTC, scored on final BTC x (1 - worst drawdown).

**Strategy (see [STRATEGY.md](STRATEGY.md)):** buy 25% of holdings per asset on a confirmed uptrend (fast EMA 8 above slow EMA 96, close above fast EMA), hold under a 6% trailing stop / 10% hard stop, rest 48 bars after a stop-out. No randomness, no clock, no network — fully deterministic, all money math in exact BigInt.

**Practice-window grade (kit `grade-local`, two runs, byte-identical):** score **1,041,931,013,955 pBTC (1.0419 BTC)**, final 1.0617 BTC, worst drawdown 1.86%, 3 trades, 0 rejected. Beats the hold baseline (1.0000 BTC) and the house momentum baseline (0.6209 BTC).

## Run

```sh
node main.ts   # reads JSON candle lines on stdin, writes one decision per line on stdout
```

Node 22, standard library only. No dependencies, no build step.
