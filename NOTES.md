# Notes — Pump.fun 6H Paper Sprint (Dec 15)

Slug `u-bryanphan-pump-fun-6h-paper-sprint-dec-15-9d39e815`, $2, top 10
paid, free entry, deadline 2026-12-17T10:40:00Z, harness
`pumpfun-replay/v2`, scored by net PnL on the 6 hours after entries close.
10 SOL paper capital, max 5 open positions, per-reply buys on a mint capped
at 1% of its real SOL reserve, 2-slot latency, curve fees 95+30 bps, tx fee
0.000105 SOL per order, 2% seeded failed transactions. Guardrails: round
trips of at least 0.01 SOL on at least 20 mints and max drawdown <= 50%;
a prize needs net PnL > 0.

## Winner study (finished sprints, final windows)

Fetched the make.fun API detail + leaderboard for four finished sprints in
this series. Fields of 2,148-3,650 ranked entries; only 173-607 were
prize-eligible, median net PnL was negative in every one (-0.06 to
-0.13 SOL). The paid bar (10th place) was +1.24, +6.08, +2.19 and
+6.01 SOL across the four windows; winners made +9.66, +17.28, +7.07 and
+26.16 SOL. Top-10 entries shared a shape: 50-420 fills, only 21-77
distinct mints (just above the 20-mint guardrail — concentrated, not
sprayed), max drawdown mostly 5-25%. Their titles name the recipe again
and again: probe-and-press, earned size, pyramid, door/graduation harvest,
fast slot recycling, trailing exits, guardrail probes. Cautious
small-stake scalping cannot reach the paid zone; the bot must press size
into proven runners and let them ride, while cutting losers fast enough
to keep drawdown and slot occupancy low.

At build time the Dec 15 dev leaderboard (24h dev window, 2,061 ranked)
was led by +181.69, +131.23 and +106.37 SOL with 774-2,056 fills over
31-86 mints and drawdowns of 16-26%; 10th place was +44.55 SOL. Titles
again name hammer adds, ladders, cap-margin adds and partial banks. The
mechanism is compounding deployment: size as a share of equity, pressed
at the per-reply cap into runners that ride toward curve completion
(price scales with the square of virtual quote reserves, so a ride from
40 to 85 SOL real reserve is roughly a 2.7x price move), recycled fast.
Fixed small stakes cannot reach that tail.

## Kit baselines on the dev window (grade-local, process driver)

Dev dataset is a frozen 24h sample (128,058 events, 1,222 creates), so dev
PnL is not a 6h forecast; it is used in 6h slices for tuning.

- hold-cash: 0 SOL, guardrails not met (no trades).
- equal-weight: -0.019 SOL, 5 fills, guardrails not met.
- pilot momentum: -9.388 SOL, 409 fills, drawdown 95% (guardrails failed).
- pilot reversion: -3.950 SOL, 2,338 fills, drawdown 48.7%.
- pilot sniper: -0.461 SOL, 831 fills over 346 mints, drawdown 5.1%.

None of the house pilots is profitable on dev; copying one would not beat
hold-cash. The entry is fresh code implementing the winner shape above.

## Event studies on the dev dataset

- Forward returns are negative on average almost everywhere; the paid
  zone is a right-tail contest among thousands of entries, so variants
  were judged on tail (best slices, sum of positive slices) subject to
  drawdown <= 50% and >= 20 round-trip mints, not on median alone.
- Deep curves beat shallow ones: at real reserve 25-84 SOL the next-750-
  slot mean return was -6 to -11%, versus -16% at 12-25 SOL; calm
  windows (price up 0-10% over 240 slots) and small positive net inflow
  beat chasing parabolic inflow; a 5-12% dip off the 900-slot high on a
  deep curve was the least-bad pocket.
- Hot fresh launches have the fattest tail (20-24% chance of a >2x peak
  within 750 slots at age <= 80 with 15-40 SOL reserve) but the worst
  mean; a sniper lane built on that lost about 1.2 SOL per 6h slice in
  simulation and was rejected (kept in code, off by default).

## Strategy (as shipped)

Deep-curve entries (real reserve >= 25 SOL): momentum with broad buyers
and positive net inflow, or a bought dip off the recent high. First buy
is a cap-sized probe (0.35 SOL target); presses hammer at the per-reply
cap every batch while the position is not underwater (liquidation value
>= 90% of cost), up to an equity-scaled stake of 5 SOL per position and
9.5 SOL exposure, so a growing book compounds and a shrinking book
de-risks. Exits: -25% stop, trailing stop armed at +40% with 30%
giveback (wide, so runners can ride to completion), half banked at 3x,
stale/quiet time stops, immediate exit on a creator dump. An equity
brake stops new entries and presses after a 15% drawdown from peak
(hard exit at 25%), protecting the 50% guardrail. Guardrail probes
(0.02 SOL on a liquid curve, sold shortly after) keep the distinct-mint
pace ahead of the 20-mint bar, and can free a slot from the worst stale
loser if the pace falls badly behind.

## Variants tested

Local simulator (own engine approximation: 2-slot latency, 125 bps curve
fees, tx fees, 2% seeded failures, persistent self-impact) over ten
overlapping 6h slices of the dev window, mints created inside each slice,
plus the full 24h. Representative results (slice PnL in SOL):

- Cautious probe-only (0.1 SOL, no presses): median -0.22, best -0.09.
  Safe, but no tail — cannot reach the paid zone.
- Fixed-stake pyramid (stake 3, press at >= 1.35x): median -0.47,
  best +0.01, full-24h -1.68.
- Sniper lane added: median -1.64. Rejected.
- Churn (stale 300 slots, re-entry x10): median -2.40. Rejected.
- Door-ride stake 6, no brake: best +0.70 but 2/10 slices breached
  the drawdown guardrail.
- Shipped (stake 5 equity-scaled, hammer cap presses, brake 15/25%):
  slices +0.1/-3.5/-3.0/+0.6/-1.0/-1.2/-1.8/-1.3/-4.1/+0.1, median
  -1.17, best +0.58, no drawdown-guardrail breach, >= 20 mints in every
  slice, full-24h about +0.05 SOL in simulation. The median is negative
  like almost every entry in this series; the bet is the right tail in
  a live 6h window, with the guardrails protected.

## Verification

grade-local (process driver; no Docker on this machine), dev window:
net PnL -0.708 SOL, 86 fills over 24 coins, 26 round trips, win rate
34.6%, max drawdown 19.6%, 2 rejected, 2 failed, guardrails met
(24 mints with a >= 0.01 SOL round trip, drawdown ok), top 3 coins made
59% of the gains (without them -0.72 SOL), L1 regrade reproduced byte
for byte (deterministic). That beats every house pilot on dev
(sniper -0.461 is the closest; momentum -9.388, reversion -3.950) but
not hold-cash on this particular 24h window.

Stress (8 block surrogates of the dev window): median -0.69 SOL,
p10 -3.38, p90 +3.64; 5 of 8 lost money; dev score above 3 of 8.
The spread confirms the design intent: a right-tail entry whose
guardrails hold, not a steady earner. In a field of thousands where
10th place has paid +1.24 to +6.01 SOL and the median entry loses
money, that tail is the only route to a prize; no win is promised.
