// engine.test.js — checks that src/engine.js speaks UCI correctly: the
// startup handshake, what it sends for each search, and how it turns
// Stockfish's text output into numbers. A FakeWorker plays Stockfish's part,
// so every line here is exactly what the real engine prints.
//
// Why this matters: every move classification in the app is built on the
// numbers this file produces. If a mate score were read with the wrong
// sign, a winning move would be reviewed as a blunder.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { Engine } from "../src/engine.js";
import { FakeWorker } from "./helpers/fake-worker.js";

let engine, worker;

// Construct an Engine and finish the UCI handshake, so it's ready to search.
function readyEngine() {
  engine = new Engine();
  worker = FakeWorker.last;
  worker.emit("uciok", "readyok");
  worker.posted.length = 0; // only look at what analyze() sends from here
  return engine;
}

// Start a search and let the test reply with the engine's output lines.
async function search(lines, { fen = "8/8/8/8/8/8/8/K6k w - - 0 1", searchMoves } = {}) {
  const pending = engine.analyze(fen, 100, searchMoves);
  await Promise.resolve(); // analyze() awaits whenReady() before posting
  worker.emit(...lines);
  return pending;
}

beforeEach(() => vi.stubGlobal("Worker", FakeWorker));
afterEach(() => vi.unstubAllGlobals());

/* ------------------------------------------------------------------ */
describe("Engine startup", () => {
  it("loads the Stockfish build that ships in engine/", () => {
    new Engine();
    expect(FakeWorker.last.url).toMatch(/\/engine\/stockfish-asm\.js$/);
  });

  it("follows the UCI handshake: uci, then isready after uciok", () => {
    const e = new Engine();
    const w = FakeWorker.last;
    expect(w.posted).toEqual(["uci"]);
    w.emit("id name Stockfish", "uciok");
    expect(w.posted).toEqual(["uci", "isready"]);
    expect(e.ready).toBe(false);
    w.emit("readyok");
    expect(e.ready).toBe(true);
  });

  it("holds back searches until the engine reports readyok", async () => {
    const e = new Engine();
    const w = FakeWorker.last;
    const pending = e.analyze("fen-here", 250);
    await Promise.resolve();
    expect(w.posted.some((l) => l.startsWith("go"))).toBe(false);

    w.emit("uciok", "readyok");
    await Promise.resolve();
    expect(w.posted).toContain("position fen fen-here");
    expect(w.posted).toContain("go movetime 250");

    w.emit("bestmove e2e4");
    await expect(pending).resolves.toMatchObject({ bestUci: "e2e4" });
  });
});

/* ------------------------------------------------------------------ */
describe("Engine.analyze: what it sends", () => {
  beforeEach(readyEngine);

  it("sends the position, then a timed search", async () => {
    await search(["bestmove a1a2"], { fen: "some fen" });
    expect(worker.posted).toEqual(["position fen some fen", "go movetime 100"]);
  });

  it("puts searchmoves last on the go line, as UCI requires", async () => {
    await search(["bestmove d2d4"], { searchMoves: ["d2d4", "g1f3"] });
    expect(worker.posted.at(-1)).toBe("go movetime 100 searchmoves d2d4 g1f3");
  });

  it("ignores an empty searchMoves list instead of sending a bare keyword", async () => {
    await search(["bestmove d2d4"], { searchMoves: [] });
    expect(worker.posted.at(-1)).toBe("go movetime 100");
  });
});

/* ------------------------------------------------------------------ */
describe("Engine.analyze: reading the result", () => {
  beforeEach(readyEngine);

  it("uses the last reported score, not the first", async () => {
    const r = await search([
      "info depth 1 score cp 12 pv e2e4",
      "info depth 12 score cp 34 nodes 9000 pv e2e4 e7e5 g1f3",
      "bestmove e2e4 ponder e7e5",
    ]);
    expect(r).toEqual({
      cpEquiv: 34, isMate: false, mateIn: null,
      bestUci: "e2e4", pv: ["e2e4", "e7e5", "g1f3"],
    });
  });

  it("reads negative centipawn scores", async () => {
    const r = await search(["info depth 5 score cp -210 pv a7a6", "bestmove a7a6"]);
    expect(r.cpEquiv).toBe(-210);
  });

  it("turns 'mate in N' into a huge score that prefers faster mates", async () => {
    const m1 = await search(["info depth 3 score mate 1 pv a1a8", "bestmove a1a8"]);
    const m3 = await search(["info depth 9 score mate 3 pv a1a7", "bestmove a1a7"]);
    expect(m1).toMatchObject({ isMate: true, mateIn: 1, cpEquiv: 29990 });
    expect(m3).toMatchObject({ isMate: true, mateIn: 3, cpEquiv: 29970 });
    expect(m1.cpEquiv).toBeGreaterThan(m3.cpEquiv);
  });

  it("turns 'getting mated in N' into a huge negative score", async () => {
    const r = await search(["info depth 9 score mate -2 pv h7h6", "bestmove h7h6"]);
    expect(r).toMatchObject({ isMate: true, mateIn: -2, cpEquiv: -29980 });
  });

  it("scores an already-checkmated side to move as lost, not won", async () => {
    // Stockfish's exact output when the side to move is already mated.
    const r = await search(["info depth 0 score mate 0", "bestmove (none)"]);
    expect(r.isMate).toBe(true);
    expect(r.cpEquiv).toBe(-30000);
    expect(r.bestUci).toBe(null);
    expect(r.pv).toEqual([]);
  });

  it("scores stalemate as a dead draw", async () => {
    const r = await search(["info depth 0 score cp 0", "bestmove (none)"]);
    expect(r).toMatchObject({ cpEquiv: 0, isMate: false, bestUci: null });
  });

  it("drops a stale PV that doesn't start with the final best move", async () => {
    const r = await search(["info depth 8 score cp 20 pv d2d4 d7d5", "bestmove e2e4"]);
    expect(r.bestUci).toBe("e2e4");
    expect(r.pv).toEqual(["e2e4"]);
  });

  it("ignores stray engine chatter between searches", async () => {
    worker.emit("info string NNUE evaluation enabled"); // no search running
    const r = await search(["info depth 4 score cp 5 pv g1f3", "bestmove g1f3"]);
    expect(r.cpEquiv).toBe(5);
  });

  it("starts each search fresh instead of reusing the last score", async () => {
    await search(["info depth 9 score mate 2 pv a1a8", "bestmove a1a8"]);
    const r = await search(["bestmove h2h3"]);
    expect(r).toMatchObject({ cpEquiv: 0, isMate: false, bestUci: "h2h3", pv: ["h2h3"] });
  });
});
