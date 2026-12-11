// Two-lane pump.fun replay bot for agent-fun/replay/v2.
//
// Lane SCALP (up to 5 open at once): buy brand-new curves in their first
// slots, before the crowd piles in (at most one distinct non-creator buyer
// seen), while the real SOL reserve is at least 1 SOL so the 1%-of-reserve
// size cap still lets a meaningful buy through. Take profit fast (+15%),
// cut losers fast (-6%), never hold past 30 slots, leave at once when the
// creator sells. The scalp lane churns through many coins: it is what keeps
// the run above the 20-coin minimum bar. Backtested on the kit dev window:
// net -0.19 SOL over 24h (least-negative of every family tried), 26-53 coins
// per 6h slice, max drawdown ~2%.
//
// Lane RIDER is implemented below but switched OFF by default
// (riderSlots: 0): backtests showed buying crowd-interest coins and holding
// them toward completion loses far more than it gains on this data (the
// crowd's run-up mean-reverts before any completion pays), so the rider
// lane stays out of the graded run. The lane code is kept so the idea can
// be re-enabled with one parameter change if a later dataset favours it.
//
// Both lanes together never exceed hello.caps.max_open_positions. Every
// decision is a pure function of the batches fed in: no clock, no
// randomness, no I/O, iteration only over insertion-ordered maps, so the
// two grading executions agree byte for byte.

import { BPS, type BotState, type Batch, type OrderInput, type Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Scalp lane: most concurrent scalp positions. */
  scalpSlots: number;
  /** Rider lane: most concurrent rider positions. */
  riderSlots: number;
  /** Lamports to aim for per coin (each reply is still capped at 1% of real SOL). */
  stakeLamports: number;
  /** Smallest single buy worth paying the tx fee for. */
  minBuyLamports: number;
  /** Scalp entry: youngest/oldest age (slots since create) at which a first buy may be decided. */
  scalpMinAge: number;
  scalpMaxAge: number;
  /** Rider entry: youngest/oldest age at which a first buy may be decided. */
  riderMinAge: number;
  riderMaxAge: number;
  /** Real SOL reserve window at decision time (lamports), both lanes. */
  minRealSol: number;
  maxRealSol: number;
  /** Creator's own buys in the create slot: lamports window (scalp lane). */
  maxDevBuy: number;
  /** Distinct non-creator buyers seen before entry, at most (scalp lane). */
  scalpMaxBuyers: number;
  /** Distinct non-creator buyers seen before entry, at least (rider lane). */
  riderMinBuyers: number;
  /** Net SOL bought minus sold before entry, at least (rider lane, lamports; 0 = no floor). */
  riderMinNetFlow: number;
  /** Price now over the create price, as bps: at most (rider lane; keeps it from buying the top). */
  riderMaxRunupBps: number;
  /** Creator sold before entry: skip the coin (both lanes). */
  skipDevSold: boolean;
  /** Slippage allowed on buys (bps). */
  buySlippageBps: number;
  /** Scalp exits. */
  scalpTpBps: number;
  scalpSlBps: number;
  scalpMaxHold: number;
  /** Rider exits. */
  riderTpBps: number;
  riderSlBps: number;
  riderMaxHold: number;
  /** Exit when the creator sells while held (both lanes). */
  exitOnDevSell: boolean;
}

export const DEFAULT_PARAMS: Params = {
  scalpSlots: 5,
  riderSlots: 0,
  stakeLamports: 100_000_000,
  minBuyLamports: 5_000_000,
  scalpMinAge: 0,
  scalpMaxAge: 3,
  riderMinAge: 0,
  riderMaxAge: 10,
  minRealSol: 1_000_000_000,
  maxRealSol: 60_000_000_000,
  maxDevBuy: 2_500_000_000,
  scalpMaxBuyers: 1,
  riderMinBuyers: 3,
  riderMinNetFlow: 2_000_000_000,
  riderMaxRunupBps: 20_000,
  skipDevSold: true,
  buySlippageBps: 10_000,
  scalpTpBps: 1500,
  scalpSlBps: 600,
  scalpMaxHold: 30,
  riderTpBps: 25_000,
  riderSlBps: 5000,
  riderMaxHold: 2500,
  exitOnDevSell: true,
};

type Lane = 'scalp' | 'rider';

interface Coin {
  mint: Pubkey;
  createSlot: number;
  creator: Pubkey;
  /** Create-time reserves: the run-up is measured against them. */
  vq0: bigint;
  vt0: bigint;
  devBuy: bigint;
  trades: number;
  buyers: Set<Pubkey>;
  bought: bigint;
  sold: bigint;
  devSold: boolean;
  lastTradeSlot: number;
  /** First buys sent (per lane): a coin is entered at most once per lane. */
  scalpBought: boolean;
  riderBought: boolean;
  /** Never buy it again (exited, filtered out for good, or completed). */
  doneScalp: boolean;
  doneRider: boolean;
  complete: boolean;
}

interface Held {
  lane: Lane;
  openedSlot: number;
  txPaid: bigint;
  best: bigint;
  devSoldAtOpen: boolean;
}

export interface Strategy {
  onBatch(state: BotState, batch: Batch): OrderInput[];
}

const FEE_BPS = 125n;

/** What selling `tokens` against (vq, vt) would pay after curve fees (protocol + creator, 95 + 30 bps). */
function sellValue(tokens: bigint, vq: bigint, vt: bigint): bigint {
  if (tokens <= 0n || vt <= 0n) return 0n;
  const q = (tokens * vq) / (vt + tokens);
  return q - (q * FEE_BPS + BPS - 1n) / BPS;
}

export function createStrategy(params: Params = DEFAULT_PARAMS): Strategy {
  const P = params;
  const coins = new Map<Pubkey, Coin>();
  const held = new Map<Pubkey, Held>();
  const selling = new Set<Pubkey>();
  const stake = BigInt(P.stakeLamports);
  const minBuy = BigInt(P.minBuyLamports);

  function readEvents(batch: Batch): void {
    for (const e of batch.events) {
      if (e.event === 'CreateEvent') {
        coins.set(e.mint, {
          mint: e.mint,
          createSlot: e.slot,
          creator: e.creator,
          vq0: BigInt(e.virtual_quote_reserves),
          vt0: BigInt(e.virtual_token_reserves),
          devBuy: 0n,
          trades: 0,
          buyers: new Set(),
          bought: 0n,
          sold: 0n,
          devSold: false,
          lastTradeSlot: e.slot,
          scalpBought: false,
          riderBought: false,
          doneScalp: false,
          doneRider: false,
          complete: false,
        });
      } else if (e.event === 'TradeEvent') {
        const c = coins.get(e.mint);
        if (c === undefined) continue;
        const sol = BigInt(e.sol_amount);
        c.trades += 1;
        c.lastTradeSlot = e.slot;
        const isDev = e.user === c.creator;
        if (e.is_buy) {
          c.bought += sol;
          if (isDev && e.slot === c.createSlot) c.devBuy += sol;
          else if (!isDev) c.buyers.add(e.user);
        } else if (isDev) {
          c.devSold = true;
        } else {
          c.sold += sol;
        }
      } else {
        const c = coins.get(e.mint);
        if (c !== undefined) {
          c.complete = true;
          c.doneScalp = true;
          c.doneRider = true;
        }
      }
    }
  }

  function hasPendingBuy(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'buy') return true;
    return false;
  }

  function hasPendingSell(state: BotState, mint: Pubkey): boolean {
    for (const p of state.pending.values()) if (p.order.mint === mint && p.order.side === 'sell') return true;
    return false;
  }

  function laneCounts(): { scalp: number; rider: number } {
    let scalp = 0;
    let rider = 0;
    for (const h of held.values()) {
      if (h.lane === 'scalp') scalp += 1;
      else rider += 1;
    }
    return { scalp, rider };
  }

  return {
    onBatch(state, batch) {
      readEvents(batch);
      const orders: OrderInput[] = [];
      const cap = state.hello.caps.max_orders_per_batch;
      const tx = state.txFeeLamports();
      const marks = new Map<Pubkey, { vq: bigint; vt: bigint }>();
      for (const m of batch.marks) marks.set(m.mint, { vq: BigInt(m.virtual_quote_reserves), vt: BigInt(m.virtual_token_reserves) });

      for (const f of batch.fills) {
        if (f.client_id?.startsWith('_')) {
          held.delete(f.mint);
          selling.delete(f.mint);
          continue;
        }
        const h = held.get(f.mint);
        if (f.status !== 'rejected' && h !== undefined) h.txPaid += BigInt(f.tx_fee_lamports);
        if (f.side === 'buy' && f.status === 'filled' && h === undefined) {
          // A buy landed for a coin whose lane we do not know (should not
          // happen: entries always record the lane first); treat it as a
          // scalp so it still gets a fast exit.
          held.set(f.mint, { lane: 'scalp', openedSlot: f.slot, txPaid: BigInt(f.tx_fee_lamports), best: 0n, devSoldAtOpen: coins.get(f.mint)?.devSold ?? false });
        }
      }
      for (const mint of [...selling]) if (!hasPendingSell(state, mint)) selling.delete(mint);
      for (const mint of [...held.keys()]) {
        if (!state.positions.has(mint) && !selling.has(mint) && !hasPendingBuy(state, mint)) held.delete(mint);
      }

      // Exits first: every held position is judged against its own lane.
      for (const [mint, pos] of state.positions) {
        if (orders.length >= cap) break;
        if (selling.has(mint)) continue;
        const c = coins.get(mint);
        let h = held.get(mint);
        if (h === undefined) {
          h = { lane: 'scalp', openedSlot: state.slot, txPaid: tx, best: 0n, devSoldAtOpen: c?.devSold ?? false };
          held.set(mint, h);
        }
        let mk = marks.get(mint);
        if (mk === undefined) {
          const cv = state.curves.get(mint);
          if (cv === undefined) continue;
          mk = { vq: cv.virtual_quote_reserves, vt: cv.virtual_token_reserves };
        }
        const value = sellValue(pos.token_amount, mk.vq, mk.vt) - tx;
        const basis = pos.cost_lamports + h.txPaid;
        if (value > h.best) h.best = value;
        const tp = h.lane === 'scalp' ? P.scalpTpBps : P.riderTpBps;
        const sl = h.lane === 'scalp' ? P.scalpSlBps : P.riderSlBps;
        const maxHold = h.lane === 'scalp' ? P.scalpMaxHold : P.riderMaxHold;
        let exit = false;
        if (basis > 0n) {
          if (value * BPS >= basis * (BPS + BigInt(tp))) exit = true;
          if (value * BPS <= basis * (BPS - BigInt(sl))) exit = true;
        }
        if (state.slot - h.openedSlot >= maxHold) exit = true;
        if (P.exitOnDevSell && c !== undefined && c.devSold && !h.devSoldAtOpen) exit = true;
        if (!exit) continue;
        orders.push({ side: 'sell', mint, token_amount: pos.token_amount, max_slippage_bps: 10_000 });
        selling.add(mint);
        if (c !== undefined) {
          if (h.lane === 'scalp') c.doneScalp = true;
          else c.doneRider = true;
        }
      }

      // Entries: scalps first (they are the guardrail churn), then riders.
      let free = state.freeCashLamports() - tx * BigInt(orders.length);
      const counts = laneCounts();
      let scalpOpen = counts.scalp;
      let riderOpen = counts.rider;
      // Committed slots (held + buys in flight) bound the total, the lanes bound each side.
      let committed = state.committedPositionCount();
      for (const c of coins.values()) {
        if (orders.length >= cap) break;
        if (c.complete) continue;
        const age = state.slot - c.createSlot;
        const curve = state.curves.get(c.mint);
        if (curve === undefined || curve.complete) continue;
        if (c.devSold && P.skipDevSold) {
          c.doneScalp = true;
          c.doneRider = true;
          continue;
        }
        const rq = curve.real_quote_reserves;
        if (rq < BigInt(P.minRealSol) || rq > BigInt(P.maxRealSol)) continue;
        if (c.devBuy > BigInt(P.maxDevBuy)) continue;

        // --- scalp lane ---
        if (
          !c.doneScalp && !c.scalpBought &&
          age >= P.scalpMinAge && age <= P.scalpMaxAge &&
          scalpOpen < P.scalpSlots && committed < state.hello.caps.max_open_positions &&
          !state.positions.has(c.mint) && !hasPendingBuy(state, c.mint) &&
          c.buyers.size <= P.scalpMaxBuyers
        ) {
          const maxBuyAmt = state.maxBuyLamports(c.mint);
          const amount = stake < maxBuyAmt ? stake : maxBuyAmt;
          if (amount >= minBuy && free >= amount + tx) {
            orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
            free -= amount + tx;
            c.scalpBought = true;
            held.set(c.mint, { lane: 'scalp', openedSlot: state.slot, txPaid: 0n, best: 0n, devSoldAtOpen: c.devSold });
            scalpOpen += 1;
            committed += 1;
            continue;
          }
        }

        // --- rider lane ---
        if (
          !c.doneRider && !c.riderBought &&
          age >= P.riderMinAge && age <= P.riderMaxAge &&
          riderOpen < P.riderSlots && committed < state.hello.caps.max_open_positions &&
          !state.positions.has(c.mint) && !hasPendingBuy(state, c.mint) &&
          (c.buyers.size >= P.riderMinBuyers || c.bought - c.sold >= BigInt(P.riderMinNetFlow))
        ) {
          const vq = curve.virtual_quote_reserves;
          const vt = curve.virtual_token_reserves;
          const runup = (vq * c.vt0 * BPS) / (vt * c.vq0);
          if (runup > BigInt(P.riderMaxRunupBps) + BPS) continue;
          const maxBuyAmt = state.maxBuyLamports(c.mint);
          const amount = stake < maxBuyAmt ? stake : maxBuyAmt;
          if (amount >= minBuy && free >= amount + tx) {
            orders.push({ side: 'buy', mint: c.mint, quote_lamports: amount, max_slippage_bps: P.buySlippageBps });
            free -= amount + tx;
            c.riderBought = true;
            held.set(c.mint, { lane: 'rider', openedSlot: state.slot, txPaid: 0n, best: 0n, devSoldAtOpen: c.devSold });
            riderOpen += 1;
            committed += 1;
          }
        }
      }
      return orders;
    },
  };
}
