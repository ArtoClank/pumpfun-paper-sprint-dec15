// Entrypoint for the Pump.fun 6H Paper Sprint (Dec 15) entry.
//
// The grader runs `node main.ts`. The vendored shim in
// vendor/makefun-bot.ts (byte-identical copy of the kit's sdk/ts file,
// kept under vendor/ so it stays out of the authorship counts) owns the
// agent-fun/replay/v2 wire: it reads the hello line, then one batch line
// per slot, and writes one reply line of orders per batch. All strategy
// logic lives in strategy.ts (deep-curve probe, hammer presses at the
// per-reply cap, equity-scaled stake, wide trail, drawdown brake); this
// file only wires it up.

import { runBot } from './vendor/makefun-bot.ts';
import { createBot } from './strategy.ts';

await runBot(createBot());
