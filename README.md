# Pump.fun Paper Sprint Dec 15 — probe, press, recycle

[![make.fun](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![rank](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/ArtoClank/pumpfun-paper-sprint-dec15/rank.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
[![reward](https://make.fun/badge/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815/ArtoClank/pumpfun-paper-sprint-dec15/reward.svg)](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)

A deterministic paper-trading bot for the make.fun bounty
[Pump.fun 6H Paper Sprint (Dec 15): Free Entry, Top 10 Paid](https://make.fun/bounty/u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815)
(`u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815`), scored by net PnL
on a future 6-hour pump.fun bonding-curve replay (`pumpfun-replay/v2`,
10 SOL paper capital, at most 5 open positions, each reply's buys on a mint
capped at 1% of its real SOL reserve).

## Strategy

Finished sprints in this series were won by probe-and-press bots, not by
cautious scalping: small first buys on many curves, size added only into
positions already proving themselves, fast recycling of the five position
slots, and trailing exits that let runners ride. This bot follows that
shape with deep-curve entry lanes (broad-based momentum and a bought dip),
hammer presses at the per-reply cap into positions that are not
underwater, equity-scaled stake so a growing book compounds, a wide
trailing stop so runners can ride toward curve completion, an equity
brake protecting the drawdown guardrail, and guardrail probes that keep
the 20-mint round-trip bar met. See [NOTES.md](NOTES.md) for the winner
study, the variants tested, and the local grading numbers.

## Layout

- `main.ts` — entrypoint; wires the strategy into the protocol shim.
- `strategy.ts` — the whole strategy (fresh code written for this entry).
- `vendor/makefun-bot.ts` — byte-identical copy of the kit's
  `sdk/ts/makefun-bot.ts` protocol shim (hello/batch/orders/slot), kept
  under `vendor/` as the kit instructs.
- `NOTES.md` — research, winner study, variant sweep, verification.
- `LICENSE` — MIT.

Run locally with the kit:
`node cli/makefun.mjs grade-local --kit <kit> --bot . --driver process --worktree`
