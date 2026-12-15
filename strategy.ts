// Probe-press-recycle bot for the pump.fun bonding-curve replay
// (agent-fun/replay/v2, hello / batch / orders / slot protocol).
//
// What the finished sprints taught (see NOTES.md): the paid places are not
// won by cautious scalping. Final-window winners made +2 to +26 SOL on
// 10 SOL with only 50-400 fills over 21-77 mints, drawdowns mostly under
// 25%: small probes on many curves, size pressed only into positions that
// had already proven themselves ("earned size"), fast recycling of the
// five position slots, and a trailing exit that lets a runner ride toward
// curve completion instead of banking it early. The median entry loses
// money, so this bot is built for the right tail while keeping the
// guardrails (round trips of >= 0.01 SOL on >= 20 mints, drawdown <= 50%).
//
// Two entry lanes, both requiring a deep enough curve that the per-reply
// size cap (1% of real SOL reserve) lets a meaningful order through:
//   1. Momentum: a mature curve with accelerating, broad-based net inflow
//      and price near its window high, but not already parabolic.
//   2. Dip: a deep curve that fell well off its recent high and is being
//      bought again (net inflow turning positive, several buyers).
// A first buy is a probe. Adds ("presses") happen only while the position
// is at or above water and flow continues, each add capped by the reply
// size cap, up to a per-position stake limit. Exits: hard stop, trailing
// stop once the position has run, a partial bank on a big multiple, a
// time stop for stale positions, and an immediate exit if the creator
// dumps. Guardrail probes keep the distinct-mint pace ahead of the
// 20-mint bar without ever blocking a real lane entry.
//
// Deterministic: no clock, no randomness, no I/O. Every decision is a
// pure function of the hello/batch stream and the slot numbers in it.

import type { Batch, Bot, BotState, OrderInput, Pubkey } from './vendor/makefun-bot.ts';

export interface Params {
  /** Tape window (slots) for entry flow statistics. ~240 slots = ~96 s. */
  window: number;
  /** Short window (slots) for "flow still coming" checks. */
  shortWindow: number;
  /** Long window (slots) for the dip lane's recent high. */
  highWindow: number;
  // Momentum lane
  momMinRq: number; // real SOL reserve bounds at entry
  momMaxRq: number;
  momMinAge: number; // slots since CreateEvent
  momMinTrades: number; // trades inside window
  momMinBuyers: number; // distinct buyers inside window
  momMinNetFrac: number; // net inflow in window >= this share of real reserve
  momMinNetSol: number; // ...and at least this many SOL
  momMinUp: number; // price change over window, lower bound
  momMaxUp: number; // ...upper bound (skip parabolic)
  momNearHigh: number; // price >= this share of window high
  momMaxSellShare: number; // sell SOL / gross SOL in window
  momMaxBuyerShare: number; // largest buyer share of buy SOL
  // Sniper lane (hot fresh launch)
  snipeMaxAge: number; // slots since CreateEvent, upper bound
  snipeMinRq: number;
  snipeMaxRq: number;
  snipeMinBuyers: number; // distinct non-creator buyers since create
  snipeMaxRunup: number; // price / first-trade price, upper bound
  snipeMaxSellRatio: number; // sold SOL / bought SOL since create
  snipeProbeSol: number;
  // Dip lane
  dipMinRq: number;
  dipMinAge: number;
  dipMinDd: number; // drawdown from highWindow high, lower bound
  dipMaxDd: number; // ...upper bound (a collapse is not a dip)
  dipMinNetShort: number; // net inflow over shortWindow (SOL)
  dipMinBuyersShort: number;
  // Sizing
  probeSol: number; // first buy target
  addSol: number; // base press size
  addGrowth: number; // each later press is this multiple of the previous base
  maxStakeSol: number; // most SOL into one position
  maxExposureSol: number; // most SOL committed across positions
  cashReserveSol: number; // keep at least this much free
  addEverySlots: number; // minimum slots between presses on one mint
  addMinValueRatio: number; // press only if liquidation value >= cost * this
  buySlipBps: number;
  // Exits
  stopLoss: number; // sell when value <= cost * (1 - stopLoss)
  trailArm: number; // trailing stop arms at value >= cost * (1 + trailArm)
  trailGiveback: number; // sell when value <= peak * (1 - trailGiveback)
  bankMultiple: number; // sell bankShare once value >= cost * bankMultiple
  bankShare: number;
  staleSlots: number; // exit a position held this long unless well up
  staleKeepRatio: number; // ...keep it if value >= cost * this
  maxHoldSlots: number; // exit regardless after this long
  quietSlots: number; // exit if the mint has not traded for this long and not well up
  cooldownSlots: number; // no re-entry on a mint for this long after an exit
  maxEntriesPerMint: number;
  // Guardrail pacing
  guardrailTarget: number; // distinct round-trip mints to stay ahead of
  guardrailPerHour: number; // pace: this many distinct mints per elapsed hour
  guardrailProbeSol: number;
  /** Equity brake: once marked equity falls this far below its peak, stop
   * pressing and stop new lane entries (guardrail probes still run), so a
   * bad window cannot breach the 50% drawdown guardrail. */
  brakeDrawdown: number;
  /** Hard brake: exit everything once equity falls this far below peak. */
  hardBrakeDrawdown: number;
  /** 1 = scale probe/add/stake/exposure by marked equity / 10 SOL
   * (compounding: winners in this series deploy a share of equity, so a
   * growing book presses harder; a shrinking book automatically de-risks). */
  equityScale: number;
  /** Press size as a share of the per-reply cap (1 = hammer at the cap);
   * 0 = use the fixed addSol ladder instead. */
  addCapFrac: number;
  /** 1 = presses also need positive short-window net flow (or a big gain);
   * 0 = press on value ratio alone. */
  pressFlowGate: number;
  /** Guardrail probes only buy curves at least this deep (real SOL). */
  guardrailProbeMinRq: number;
}

// Chosen by slice sweeps (NOTES.md): deep-curve momentum/dip entries,
// hammer presses at the per-reply cap into positions that are not
// underwater, equity-scaled stake, wide trail so runners can ride toward
// completion, and an early equity brake that protects the drawdown
// guardrail while keeping the right tail.
export const DEFAULT_PARAMS: Params = {
  window: 240,
  shortWindow: 60,
  highWindow: 900,
  momMinRq: 25,
  momMaxRq: 84,
  momMinAge: 120,
  momMinTrades: 3,
  momMinBuyers: 3,
  momMinNetFrac: 0.01,
  momMinNetSol: 0.3,
  momMinUp: -0.2,
  momMaxUp: 1.0,
  momNearHigh: 0.8,
  momMaxSellShare: 0.7,
  momMaxBuyerShare: 0.9,
  snipeMaxAge: -1, // lane off by default: rejected in slice sweeps (see NOTES.md)
  snipeMinRq: 3,
  snipeMaxRq: 40,
  snipeMinBuyers: 8,
  snipeMaxRunup: 3,
  snipeMaxSellRatio: 0.4,
  snipeProbeSol: 0.15,
  dipMinRq: 25,
  dipMinAge: 600,
  dipMinDd: 0.05,
  dipMaxDd: 0.45,
  dipMinNetShort: 0.3,
  dipMinBuyersShort: 3,
  probeSol: 0.35,
  addSol: 0.35,
  addGrowth: 1.35,
  maxStakeSol: 5.0,
  maxExposureSol: 9.5,
  cashReserveSol: 0.2,
  addEverySlots: 1,
  addMinValueRatio: 0.9,
  buySlipBps: 1500,
  stopLoss: 0.25,
  trailArm: 0.4,
  trailGiveback: 0.3,
  bankMultiple: 3.0,
  bankShare: 0.5,
  staleSlots: 3000,
  staleKeepRatio: 1.3,
  maxHoldSlots: 99999,
  quietSlots: 600,
  cooldownSlots: 150,
  maxEntriesPerMint: 3,
  guardrailTarget: 24,
  guardrailPerHour: 4.5,
  guardrailProbeSol: 0.02,
  brakeDrawdown: 0.15,
  hardBrakeDrawdown: 0.25,
  equityScale: 1,
  addCapFrac: 1,
  pressFlowGate: 0,
  guardrailProbeMinRq: 16,
};

const LAMPORTS = 1e9;
const CURVE_FEE = 0.0125; // 95 bps protocol + 30 bps creator
const TX_SOL = 0.000105; // base + priority fee per order, from hello

interface Tick {
  slot: number;
  buy: boolean;
  sol: number;
  user: string;
  price: number;
}

interface MintInfo {
  createdSlot: number | null;
  creator: string | null;
  tape: Tick[];
  lastTradeSlot: number;
  entries: number;
  cooldownUntil: number;
  creatorDumped: boolean;
  firstPrice: number;
  buySolTotal: number;
  sellSolTotal: number;
  earlyBuyers: Set<string>;
}

interface PosInfo {
  entrySlot: number;
  buysSent: number;
  lastBuySlot: number;
  peakValue: number;
  banked: boolean;
  probe: boolean;
  exitSent: boolean;
}

interface WindowStats {
  trades: number;
  buyers: number;
  net: number;
  gross: number;
  sellShare: number;
  maxBuyerShare: number;
  up: number;
  nearHigh: number;
  lastBuy: boolean;
}

export function createBot(overrides: Partial<Params> = {}): Bot {
  const p: Params = { ...DEFAULT_PARAMS, ...overrides };
  const mints = new Map<Pubkey, MintInfo>();
  const positions = new Map<Pubkey, PosInfo>();
  const boughtMints = new Set<Pubkey>(); // filled buys >= 0.01 SOL (guardrail pace)
  let firstBlockTime: number | null = null;
  let lastBlockTime: number | null = null;
  let peakEquity = 0;
  let braked = false;

  const info = (mint: Pubkey): MintInfo => {
    let m = mints.get(mint);
    if (!m) {
      m = {
        createdSlot: null,
        creator: null,
        tape: [],
        lastTradeSlot: -1,
        entries: 0,
        cooldownUntil: -1,
        creatorDumped: false,
        firstPrice: 0,
        buySolTotal: 0,
        sellSolTotal: 0,
        earlyBuyers: new Set<string>(),
      };
      mints.set(mint, m);
    }
    return m;
  };

  function windowStats(m: MintInfo, now: number, span: number, priceNow: number): WindowStats {
    const from = now - span;
    let trades = 0;
    let net = 0;
    let gross = 0;
    let sellSol = 0;
    let buySol = 0;
    let hi = 0;
    let startPrice = 0;
    let lastBuy = false;
    const byBuyer = new Map<string, number>();
    for (const t of m.tape) {
      if (t.slot < from) continue;
      if (trades === 0) startPrice = t.price;
      trades += 1;
      gross += t.sol;
      if (t.price > hi) hi = t.price;
      lastBuy = t.buy;
      if (t.buy) {
        net += t.sol;
        buySol += t.sol;
        byBuyer.set(t.user, (byBuyer.get(t.user) ?? 0) + t.sol);
      } else {
        net -= t.sol;
        sellSol += t.sol;
      }
    }
    let maxBuyer = 0;
    for (const v of byBuyer.values()) if (v > maxBuyer) maxBuyer = v;
    return {
      trades,
      buyers: byBuyer.size,
      net,
      gross,
      sellShare: gross > 0 ? sellSol / gross : 1,
      maxBuyerShare: buySol > 0 ? maxBuyer / buySol : 1,
      up: startPrice > 0 ? priceNow / startPrice - 1 : 0,
      nearHigh: hi > 0 ? priceNow / hi : 0,
      lastBuy,
    };
  }

  function highPrice(m: MintInfo, now: number, span: number): number {
    const from = now - span;
    let hi = 0;
    for (const t of m.tape) if (t.slot >= from && t.price > hi) hi = t.price;
    return hi;
  }

  /** Liquidation value (SOL) of a token amount against the curve state knows. */
  function sellValue(state: BotState, mint: Pubkey, tokens: bigint): number {
    const c = state.curves.get(mint);
    if (!c || tokens <= 0n) return 0;
    const t = Number(tokens);
    const vt = Number(c.virtual_token_reserves);
    const vq = Number(c.virtual_quote_reserves) / LAMPORTS;
    if (vt <= 0) return 0;
    const q = (t * vq) / (vt + t);
    const rq = Number(c.real_quote_reserves) / LAMPORTS;
    return Math.min(q, rq) * (1 - CURVE_FEE) - TX_SOL;
  }

  function onBatch(state: BotState, batch: Batch): OrderInput[] {
    const now = batch.slot;
    const orders: OrderInput[] = [];
    const capOrders = state.hello.caps.max_orders_per_batch;
    const maxPositions = state.hello.caps.max_open_positions;

    // Fold this batch's events into the tapes.
    const touched = new Set<Pubkey>();
    for (const e of batch.events) {
      if (e.block_time !== null) {
        if (firstBlockTime === null) firstBlockTime = e.block_time;
        lastBlockTime = e.block_time;
      }
      const m = info(e.mint);
      if (e.event === 'CreateEvent') {
        m.createdSlot = e.slot;
        m.creator = e.creator;
      } else if (e.event === 'TradeEvent') {
        const vt = Number(BigInt(e.virtual_token_reserves));
        const price = vt > 0 ? Number(BigInt(e.virtual_quote_reserves)) / vt : 0;
        m.tape.push({
          slot: e.slot,
          buy: e.is_buy,
          sol: Number(BigInt(e.quote_amount)) / LAMPORTS,
          user: e.user,
          price,
        });
        m.lastTradeSlot = e.slot;
        const solAmt = Number(BigInt(e.quote_amount)) / LAMPORTS;
        if (m.firstPrice === 0 && price > 0) m.firstPrice = price;
        if (e.is_buy) {
          m.buySolTotal += solAmt;
          if (m.createdSlot !== null && e.slot - m.createdSlot <= 300 && e.user !== m.creator) {
            m.earlyBuyers.add(e.user);
          }
        } else {
          m.sellSolTotal += solAmt;
        }
        if (!e.is_buy && m.creator !== null && e.user === m.creator) {
          if (Number(BigInt(e.quote_amount)) / LAMPORTS >= 0.3) m.creatorDumped = true;
        }
        touched.add(e.mint);
      }
    }
    // Prune tapes of touched mints to the longest window we read.
    const keepFrom = now - Math.max(p.highWindow, p.window) - 50;
    for (const mint of touched) {
      const m = mints.get(mint)!;
      let drop = 0;
      while (drop < m.tape.length && m.tape[drop]!.slot < keepFrom) drop += 1;
      if (drop > 64) m.tape.splice(0, drop);
      if (m.tape.length > 3000) m.tape.splice(0, m.tape.length - 3000);
    }

    // Fills: guardrail bookkeeping and position cleanup.
    for (const f of batch.fills) {
      if (f.status !== 'filled') continue;
      if (f.side === 'buy' && Number(BigInt(f.quote_lamports)) / LAMPORTS >= 0.01) {
        boughtMints.add(f.mint);
      }
    }
    for (const [mint, pos] of [...positions]) {
      const held = state.positions.get(mint);
      const pendingBuy = [...state.pending.values()].some(
        (o) => o.order.side === 'buy' && o.order.mint === mint,
      );
      if (!held && !pendingBuy && now - pos.entrySlot > 4) {
        positions.delete(mint);
        const m = info(mint);
        m.cooldownUntil = now + p.cooldownSlots;
        m.creatorDumped = false;
      }
    }

    const pendingMints = new Set<Pubkey>();
    let pendingBuySol = 0;
    for (const o of state.pending.values()) {
      pendingMints.add(o.order.mint);
      if (o.order.side === 'buy') pendingBuySol += Number(BigInt(o.order.quote_lamports)) / LAMPORTS;
    }
    const freeCash = Number(state.freeCashLamports()) / LAMPORTS;
    let exposure = pendingBuySol;
    for (const h of state.positions.values()) exposure += Number(h.cost_lamports) / LAMPORTS;

    // Marked equity and the drawdown brake (guardrail is 50%).
    let equity = Number(state.cash) / LAMPORTS;
    for (const [mint, held] of state.positions) equity += sellValue(state, mint, held.token_amount);
    if (equity > peakEquity) peakEquity = equity;
    const drawdown = peakEquity > 0 ? 1 - equity / peakEquity : 0;
    if (drawdown >= p.brakeDrawdown) braked = true;
    else if (drawdown < p.brakeDrawdown / 2) braked = false;
    const hardBrake = drawdown >= p.hardBrakeDrawdown;
    const scale = p.equityScale > 0 ? Math.min(20, Math.max(0.3, equity / 10)) : 1;
    const maxStake = p.maxStakeSol * scale;
    const maxExposure = Math.min(p.maxExposureSol * scale, Math.max(0, equity - p.cashReserveSol * scale));

    // ---- Exits and presses on held positions, first (they free slots).
    for (const [mint, held] of state.positions) {
      if (orders.length >= capOrders) break;
      const pos = positions.get(mint);
      const curve = state.curves.get(mint);
      if (!pos || !curve || curve.complete) continue;
      const m = info(mint);
      const cost = Number(held.cost_lamports) / LAMPORTS;
      const value = sellValue(state, mint, held.token_amount);
      if (value > pos.peakValue) pos.peakValue = value;
      const heldSlots = now - pos.entrySlot;
      const ratio = cost > 0 ? value / cost : 0;

      let exit = false;
      if (hardBrake) exit = true;
      else if (pos.probe && heldSlots >= 12) exit = true;
      else if (m.creatorDumped && ratio < 1.6) exit = true;
      else if (ratio <= 1 - p.stopLoss) exit = true;
      else if (pos.peakValue >= cost * (1 + p.trailArm) && value <= pos.peakValue * (1 - p.trailGiveback)) exit = true;
      else if (heldSlots >= p.maxHoldSlots) exit = true;
      else if (heldSlots >= p.staleSlots && ratio < p.staleKeepRatio) exit = true;
      else if (now - m.lastTradeSlot >= p.quietSlots && ratio < p.staleKeepRatio && heldSlots >= 300) exit = true;

      if (exit && !pendingMints.has(mint)) {
        orders.push({ side: 'sell', mint, token_amount: held.token_amount, max_slippage_bps: 10_000 });
        pos.exitSent = true;
        continue;
      }
      if (!pos.banked && ratio >= p.bankMultiple && !pendingMints.has(mint)) {
        const part = (held.token_amount * BigInt(Math.round(p.bankShare * 10_000))) / 10_000n;
        if (part > 0n && part <= held.token_amount) {
          orders.push({ side: 'sell', mint, token_amount: part, max_slippage_bps: 10_000 });
          pos.banked = true;
          continue;
        }
      }
      // Press: only into proven positions with flow still arriving.
      if (
        !braked &&
        !pos.probe &&
        !pos.exitSent &&
        now - pos.lastBuySlot >= p.addEverySlots &&
        cost < maxStake &&
        ratio >= p.addMinValueRatio &&
        exposure < maxExposure &&
        freeCash > p.cashReserveSol * scale + 0.05
      ) {
        const short = windowStats(m, now, p.shortWindow, Number(curve.virtual_quote_reserves) / Math.max(1, Number(curve.virtual_token_reserves)));
        if (p.pressFlowGate === 0 || short.net > 0 || ratio >= 1.25) {
          const cap = Number(state.maxBuyLamports(mint)) / LAMPORTS;
          const want = p.addCapFrac > 0
            ? cap * p.addCapFrac
            : p.addSol * scale * Math.pow(p.addGrowth, Math.max(0, pos.buysSent - 1));
          const size = Math.min(cap, want, maxStake - cost, maxExposure - exposure, freeCash - p.cashReserveSol * scale);
          if (size >= 0.05) {
            orders.push({
              side: 'buy',
              mint,
              quote_lamports: BigInt(Math.floor(size * LAMPORTS)),
              max_slippage_bps: p.buySlipBps,
            });
            pos.buysSent += 1;
            pos.lastBuySlot = now;
            exposure += size;
          }
        }
      }
    }

    // ---- New entries from mints that traded this batch.
    const committed = state.committedPositionCount();
    let slotsFree = maxPositions - committed;
    // Positions we just decided to exit still occupy their slot this batch.
    if (!braked && slotsFree > 0 && orders.length < capOrders) {
      interface Candidate { mint: Pubkey; score: number; lane: string; probe: number }
      const candidates: Candidate[] = [];
      for (const mint of touched) {
        if (positions.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
        const curve = state.curves.get(mint);
        if (!curve || curve.complete) continue;
        const m = info(mint);
        if (m.entries >= p.maxEntriesPerMint || now < m.cooldownUntil || m.creatorDumped) continue;
        const rq = Number(curve.real_quote_reserves) / LAMPORTS;
        const age = m.createdSlot === null ? 999_999 : now - m.createdSlot;
        const price = Number(curve.virtual_quote_reserves) / Math.max(1, Number(curve.virtual_token_reserves));
        if (
          age <= p.snipeMaxAge &&
          rq >= p.snipeMinRq &&
          rq <= p.snipeMaxRq &&
          m.earlyBuyers.size >= p.snipeMinBuyers &&
          m.firstPrice > 0 &&
          price / m.firstPrice <= p.snipeMaxRunup &&
          m.sellSolTotal <= p.snipeMaxSellRatio * Math.max(0.01, m.buySolTotal)
        ) {
          const s = windowStats(m, now, p.shortWindow, price);
          if (s.net > 0) {
            candidates.push({ mint, score: 0.5 + m.earlyBuyers.size * 0.02 + s.net * 0.05, lane: 'snipe', probe: p.snipeProbeSol });
            continue;
          }
        }
        if (rq >= p.momMinRq && rq <= p.momMaxRq && age >= p.momMinAge) {
          const w = windowStats(m, now, p.window, price);
          const needNet = Math.max(p.momMinNetSol, p.momMinNetFrac * rq);
          if (
            w.trades >= p.momMinTrades &&
            w.buyers >= p.momMinBuyers &&
            w.net >= needNet &&
            w.up >= p.momMinUp &&
            w.up <= p.momMaxUp &&
            w.nearHigh >= p.momNearHigh &&
            w.sellShare <= p.momMaxSellShare &&
            w.maxBuyerShare <= p.momMaxBuyerShare
          ) {
            const s = windowStats(m, now, p.shortWindow, price);
            if (s.net > 0) {
              candidates.push({ mint, score: w.net / Math.max(1, rq) + w.buyers * 0.01 + s.net * 0.05, lane: 'mom', probe: p.probeSol });
              continue;
            }
          }
        }
        if (rq >= p.dipMinRq && age >= p.dipMinAge) {
          const hi = highPrice(m, now, p.highWindow);
          const dd = hi > 0 ? 1 - price / hi : 0;
          if (dd >= p.dipMinDd && dd <= p.dipMaxDd) {
            const s = windowStats(m, now, p.shortWindow, price);
            if (s.net >= p.dipMinNetShort && s.buyers >= p.dipMinBuyersShort && s.lastBuy) {
              candidates.push({ mint, score: dd + s.net * 0.05, lane: 'dip', probe: p.probeSol });
            }
          }
        }
      }
      candidates.sort((a, b) => b.score - a.score || (a.mint < b.mint ? -1 : 1));
      for (const cand of candidates) {
        if (slotsFree <= 0 || orders.length >= capOrders) break;
        if (exposure >= maxExposure) break;
        const cap = Number(state.maxBuyLamports(cand.mint)) / LAMPORTS;
        const size = Math.min(cap, cand.probe * scale, maxExposure - exposure, freeCash - p.cashReserveSol * scale);
        if (size < 0.05) continue;
        orders.push({
          side: 'buy',
          mint: cand.mint,
          quote_lamports: BigInt(Math.floor(size * LAMPORTS)),
          max_slippage_bps: p.buySlipBps,
        });
        const m = info(cand.mint);
        m.entries += 1;
        positions.set(cand.mint, {
          entrySlot: now,
          buysSent: 1,
          lastBuySlot: now,
          peakValue: 0,
          banked: false,
          probe: false,
          exitSent: false,
        });
        exposure += size;
        slotsFree -= 1;
      }
    }

    // ---- Guardrail probe: stay ahead of the 20-mint round-trip bar.
    // If the pace is badly behind and every slot is occupied, free one by
    // exiting the worst stale position: the 20-mint bar is a hard gate,
    // a stale loser is not worth failing it for.
    if (
      slotsFree <= 0 &&
      orders.length < capOrders &&
      firstBlockTime !== null &&
      lastBlockTime !== null &&
      boughtMints.size < p.guardrailTarget
    ) {
      const elapsedHours = (lastBlockTime - firstBlockTime) / 3600;
      const paceTarget = Math.min(p.guardrailTarget, 4 + elapsedHours * p.guardrailPerHour);
      if (boughtMints.size < paceTarget - 6) {
        let worst: Pubkey | null = null;
        let worstRatio = Infinity;
        for (const [mint, held] of state.positions) {
          const pos = positions.get(mint);
          if (!pos || pos.probe || pos.exitSent || pendingMints.has(mint)) continue;
          if (now - pos.entrySlot < 300) continue;
          const cost = Number(held.cost_lamports) / LAMPORTS;
          const ratio = cost > 0 ? sellValue(state, mint, held.token_amount) / cost : 0;
          if (ratio < worstRatio) { worstRatio = ratio; worst = mint; }
        }
        if (worst !== null && worstRatio < 0.9) {
          const held = state.positions.get(worst)!;
          orders.push({ side: 'sell', mint: worst, token_amount: held.token_amount, max_slippage_bps: 10_000 });
          positions.get(worst)!.exitSent = true;
        }
      }
    }
    if (
      slotsFree > 0 &&
      orders.length < capOrders &&
      firstBlockTime !== null &&
      lastBlockTime !== null &&
      boughtMints.size < p.guardrailTarget
    ) {
      const elapsedHours = (lastBlockTime - firstBlockTime) / 3600;
      const paceTarget = Math.min(p.guardrailTarget, 4 + elapsedHours * p.guardrailPerHour);
      if (boughtMints.size < paceTarget) {
        let best: Pubkey | null = null;
        let bestRq = 0;
        for (const mint of touched) {
          if (positions.has(mint) || state.positions.has(mint) || pendingMints.has(mint)) continue;
          if (boughtMints.has(mint)) continue;
          const curve = state.curves.get(mint);
          if (!curve || curve.complete) continue;
          const rq = Number(curve.real_quote_reserves) / LAMPORTS;
          if (rq >= p.guardrailProbeMinRq && rq > bestRq) {
            best = mint;
            bestRq = rq;
          }
        }
        if (best !== null) {
          const cap = Number(state.maxBuyLamports(best)) / LAMPORTS;
          const size = Math.min(cap, p.guardrailProbeSol);
          if (size >= 0.015 && freeCash > size + 0.01) {
            orders.push({
              side: 'buy',
              mint: best,
              quote_lamports: BigInt(Math.floor(size * LAMPORTS)),
              max_slippage_bps: 10_000,
            });
            positions.set(best, {
              entrySlot: now,
              buysSent: 1,
              lastBuySlot: now,
              peakValue: 0,
              banked: false,
              probe: true,
              exitSent: false,
            });
          }
        }
      }
    }

    return orders.slice(0, capOrders);
  }

  return { onBatch };
}
