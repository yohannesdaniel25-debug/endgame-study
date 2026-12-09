// stockfish.test.js — end-to-end tests against the REAL engine.
//
// The other test files use fakes so they're fast and exact. This one runs
// the actual engine/stockfish-asm.js the browser uses (as a Node child
// process, see helpers/node-worker.js) through the real Engine class and
// the real analysis pipeline, to prove the pieces work together.
//
// Only positions with one clear answer (forced mates) are used, because the
// engine's exact scores vary from run to run with a short think time.

import { describe, it, expect, beforeAll, afterAll, vi } from "vitest";
import { Engine } from "../src/engine.js";
import { analyzeGame } from "../src/analyze.js";
import { NodeWorker } from "./helpers/node-worker.js";

const MOVETIME = 150;           // ms per position, enough for these mates
const MATE_IN_ONE = "6k1/5ppp/8/8/8/8/5PPP/R5K1 w - - 0 1"; // Ra8#

let engine;

beforeAll(async () => {
  vi.stubGlobal("Worker", NodeWorker);
  engine = new Engine();
  await engine.whenReady();
}, 30_000);

afterAll(() => {
  engine?.worker.terminate();
  vi.unstubAllGlobals();
});

describe("real Stockfish through Engine", () => {
  it("finds a back-rank mate in one", async () => {
    const r = await engine.analyze(MATE_IN_ONE, MOVETIME);
    expect(r).toMatchObject({ bestUci: "a1a8", isMate: true, mateIn: 1 });
    expect(r.pv[0]).toBe("a1a8");
    expect(r.cpEquiv).toBe(29990);
  });

  it("finds the best move other than the mate when told to skip it", async () => {
    const r = await engine.analyze(MATE_IN_ONE, MOVETIME, ["a1a2", "a1b1", "h2h3"]);
    expect(["a1a2", "a1b1", "h2h3"]).toContain(r.bestUci);
    expect(r.isMate).toBe(false);
  });

  it("scores a checkmated side to move as lost", async () => {
    const mated = "R5k1/5ppp/8/8/8/8/5PPP/6K1 b - - 1 1";
    const r = await engine.analyze(mated, MOVETIME);
    expect(r).toMatchObject({ isMate: true, bestUci: null, cpEquiv: -30000 });
  });
}, 30_000);

describe("real Stockfish through the full review pipeline", () => {
  it("reviews Scholar's Mate: ...Nf6 is a blunder, Qxf7# is the best move", async () => {
    const c = new Chess();
    ["e4", "e5", "Bc4", "Nc6", "Qh5", "Nf6", "Qxf7#"].forEach((m) => c.move(m));
    const { analysis } = await analyzeGame(c.history({ verbose: true }), engine, MOVETIME);

    const nf6 = analysis[5];
    expect(nf6.san).toBe("Nf6");
    expect(nf6.classification).toBe("blunder");
    expect(nf6.bestSan).not.toBe(null);
    expect(nf6.reasons.join(" ")).toMatch(/checkmate/i);

    const mate = analysis[6];
    expect(mate.san).toBe("Qxf7#");
    expect(mate.classification).toBe("best");
    expect(mate.cpLoss).toBe(0);
    expect(mate.accuracy).toBe(100);
    expect(mate.whiteEval).toBeGreaterThan(0); // the eval chart ends with White winning
    expect(mate.reasons[0]).toMatch(/is checkmate/);
  }, 60_000);
});
