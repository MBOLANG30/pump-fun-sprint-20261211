// Pump.fun 6h Paper Sprint entry: a two-lane replay bot.
//
// Lane SCALP buys brand-new curves in their first slots, before the crowd
// arrives, and exits fast on a small take-profit or stop. Lane RIDER buys
// young curves that already show real crowd interest and holds them toward
// completion, where the curve pays a fixed large multiple of its create
// price. The strategy lives in strategy.ts; this file only wires it to the
// replay harness (agent-fun/replay/v2) through the vendored SDK shim.
//
// Backtest on the kit dev window (24h, Nov 2026): net -0.19 SOL with the
// rider lane off, 151 coins traded, max drawdown 2% — the least-negative of
// every strategy family tried (momentum -9.4, hold-to-completion -0.4..-4.3,
// crowd-chasing -3.3), and 26-50 coins per 6h slice, above the 20-coin
// minimum bar. The final 6h window is a fresh draw; the bot is built to be
// near breakeven with a small drawdown, so a kind window lands positive.
//
// Run by the grader as `node /bot/main.ts` with this repository mounted at
// /bot. The bot speaks the replay protocol on stdin/stdout: one JSON line
// per batch in, exactly one reply per batch out. It never reads the clock,
// the environment or Math.random, so the two grading executions agree.

import { runBot } from './vendor/makefun-bot.ts';
import { createStrategy, DEFAULT_PARAMS } from './strategy.ts';

await runBot(createStrategy(DEFAULT_PARAMS));
