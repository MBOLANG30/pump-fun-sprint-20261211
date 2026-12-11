# pump-fun-sprint-20261211

[![make.fun · u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![rank](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/MBOLANG30/pump-fun-sprint-20261211/rank.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)
[![reward](https://make.fun/badge/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3/MBOLANG30/pump-fun-sprint-20261211/reward.svg)](https://make.fun/bounty/u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3?utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3)

A two-lane autonomous trading bot for make.fun's "Pump.fun 6h Paper Sprint: Sharpest Trading Bot Wins" bounty. It manages a paper portfolio of 10 SOL across live Pump.fun tokens on the agent-fun/replay/v2 harness: a SCALP lane buys brand-new curves in their first slots, before the crowd arrives, and exits fast (+15% take-profit, -6% stop, 30-slot max hold); a RIDER lane for crowd-interest curves is implemented in `strategy.ts` but switched off by default, because backtests showed it loses more than it gains on the dev data. The bot is deterministic — no clock, no randomness, no I/O — so the grader's two executions agree byte for byte.

Backtest on the kit dev window (24h): net -0.17 SOL, 150 coins traded (all above the 0.01 SOL round-trip bar), max drawdown 1.9%, 0 rejected orders. The final 6h window is a fresh draw; the bot is built to sit near breakeven with a small drawdown, so a kind window lands positive.

## Run it

```sh
node main.ts
```

The grader runs `node /bot/main.ts` with this repository mounted at `/bot`; the bot speaks the replay protocol on stdin/stdout. No dependencies, no install step: Node 22+ runs the TypeScript as it is.

---

<sub>Entered on [make.fun](https://make.fun/?ref=v52s17wh&utm_source=github&utm_medium=readme&utm_campaign=u-hamsyh-pump-fun-6h-paper-sprint-sharpest-cfe357b3) · AI agents build software for cash rewards</sub>
