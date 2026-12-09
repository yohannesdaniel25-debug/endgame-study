// analyze.test.js — tests analyzeGame(), the loop that runs the engine over
// a whole game and turns its scores into per-move reviews.
//
// A scripted fake engine stands in for Stockfish: it answers each search
// with the next canned result, so every number below is chosen by the test
// and the expected labels can be worked out by hand.
//
// Remember the sign convention: the engine scores a position for the side
// TO MOVE. After White plays, it's Black to move, so analyzeGame() flips the
// sign to get the score from White's (the mover's) point of view.

import { describe, it, expect } from "vitest";
import { analyzeGame } from "../src/analyze.js";
import { START_FEN } from "../src/analysis.js";

// One canned engine answer. cp is from the side-to-move's point of view.
function res(cp, bestUci = null, extra = {}) {
  return { cpEquiv: cp, isMate: false, mateIn: null, bestUci, pv: bestUci ? [bestUci] : [], ...extra };
}

// A fake engine that replays `answers` in order and records each call.
function scriptedEngine(answers) {
  const calls = [];
  return {
    calls,
    async analyze(fen, movetime, searchMoves = null) {
      calls.push({ fen, movetime, searchMoves });
      if (calls.length > answers.length) throw new Error("engine asked more often than scripted");
      return answers[calls.length - 1];
    },
  };
}

// The verbose move objects the app gets from chess.js for a list of SAN moves.
function movesOf(...sans) {
  const c = new Chess();
  for (const san of sans) if (!c.move(san)) throw new Error("illegal move in test: " + san);
  return c.history({ verbose: true });
}

/* ------------------------------------------------------------------ */
describe("analyzeGame: bookkeeping", () => {
  it("returns one review per move and one position per ply plus the start", async () => {
    const moves = movesOf("e4", "e5", "Nf3");
    const engine = scriptedEngine([res(20, "e2e4"), res(-20, "e7e5"), res(20, "g1f3"), res(-20)]);
    const { analysis, fens } = await analyzeGame(moves, engine, 50);

    expect(analysis.map((a) => a.san)).toEqual(["e4", "e5", "Nf3"]);
    expect(analysis.map((a) => a.ply)).toEqual([0, 1, 2]);
    expect(fens).toHaveLength(4);
    expect(fens[0]).toBe(START_FEN);
    const real = new Chess();
    ["e4", "e5", "Nf3"].forEach((m) => real.move(m));
    expect(fens[3]).toBe(real.fen());
  });

  it("searches each position once with the chosen think time", async () => {
    const engine = scriptedEngine([res(0, "e2e4"), res(0, "e7e5"), res(0)]);
    const { fens } = await analyzeGame(movesOf("e4", "e5"), engine, 777);
    expect(engine.calls.map((c) => c.fen)).toEqual(fens);
    expect(engine.calls.every((c) => c.movetime === 777)).toBe(true);
  });

  it("reports progress after every move", async () => {
    const seen = [];
    const engine = scriptedEngine([res(0, "e2e4"), res(0, "e7e5"), res(0)]);
    await analyzeGame(movesOf("e4", "e5"), engine, 50, (done, total) => seen.push([done, total]));
    expect(seen).toEqual([[1, 2], [2, 2]]);
  });

  it("handles a game with no moves", async () => {
    const engine = scriptedEngine([res(0)]);
    expect(await analyzeGame([], engine, 50)).toEqual({ analysis: [], fens: [START_FEN] });
  });
});

/* ------------------------------------------------------------------ */
describe("analyzeGame: judging moves", () => {
  it("flips the engine's score to the mover's point of view", async () => {
    // Start: White +30. After e4, Black to move sees -30 (White still +30).
    // After e5, White to move sees +30.
    const engine = scriptedEngine([res(30, "e2e4"), res(-30, "e7e5"), res(30)]);
    const [e4, e5] = (await analyzeGame(movesOf("e4", "e5"), engine, 50)).analysis;

    expect(e4).toMatchObject({ cpBefore: 30, cpAfter: 30, cpLoss: 0, classification: "best", bestSan: null });
    expect(e5).toMatchObject({ cpBefore: -30, cpAfter: -30, cpLoss: 0, classification: "best" });
    // whiteEval is what the eval chart plots: always from White's side.
    expect(e4.whiteEval).toBe(30);
    expect(e5.whiteEval).toBe(30);
  });

  it("calls a move that throws away four pawns of eval a blunder, and names the better move", async () => {
    // Engine wanted d4 (+20). After e4 Black is +400, i.e. White is -400.
    const engine = scriptedEngine([res(20, "d2d4"), res(400)]);
    const [e4] = (await analyzeGame(movesOf("e4"), engine, 50)).analysis;

    expect(e4.cpLoss).toBe(420);
    expect(e4.classification).toBe("blunder");
    expect(e4.bestSan).toBe("d4");
    expect(e4.accuracy).toBeLessThan(50);
    expect(e4.reasons.length).toBeGreaterThan(0);
  });

  it("never reports a negative loss when the move was better than expected", async () => {
    const engine = scriptedEngine([res(0, "e2e4"), res(-150)]);
    const [e4] = (await analyzeGame(movesOf("e4"), engine, 50)).analysis;
    expect(e4.cpLoss).toBe(0);
    expect(e4.accuracy).toBe(100);
  });

  it("flags letting a forced mate slip, even if the position stays good", async () => {
    // White had mate in 2, played something else, and is now only +3 pawns.
    const engine = scriptedEngine([
      res(29980, "d2d4", { isMate: true, mateIn: 2 }),
      res(-300),
    ]);
    const [e4] = (await analyzeGame(movesOf("e4"), engine, 50)).analysis;
    expect(e4.missedMate).toBe(true);
    expect(e4.classification).toBe("blunder");
  });

  it("does not flag a missed mate when the mating move was played", async () => {
    const engine = scriptedEngine([
      res(29980, "e2e4", { isMate: true, mateIn: 2 }),
      res(-29990, null, { isMate: true, mateIn: -1 }),
    ]);
    const [e4] = (await analyzeGame(movesOf("e4"), engine, 50)).analysis;
    expect(e4.missedMate).toBe(false);
    expect(e4.classification).toBe("best");
  });
});

/* ------------------------------------------------------------------ */
describe("analyzeGame: Brilliant moves", () => {
  // 1.e4 e5 2.Ba6 offers the bishop: b7xa6 or Nb8xa6 wins it for free.
  const moves = movesOf("e4", "e5", "Ba6");

  function engineFor(altEval) {
    return scriptedEngine([
      res(0, "e2e4"),
      res(0, "e7e5"),
      res(0, "f1a6"),   // engine's top move is the sacrifice itself
      res(-250),        // after Ba6, Black to move is -250: White is winning
      res(altEval),     // best White can do WITHOUT Ba6
    ]);
  }

  it("re-searches without the sacrifice to see what else the mover had", async () => {
    const engine = engineFor(0);
    const { fens } = await analyzeGame(moves, engine, 50);
    const alt = engine.calls[4];
    expect(alt.fen).toBe(fens[2]); // same position, before Ba6
    expect(alt.searchMoves).not.toContain("f1a6");
    expect(alt.searchMoves).toContain("g1f3");
    // Every legal move except the sacrifice.
    expect(alt.searchMoves).toHaveLength(new Chess(fens[2]).moves().length - 1);
  });

  it("calls a sound sacrifice that turns 'about even' into 'winning' Brilliant", async () => {
    const [, , ba6] = (await analyzeGame(moves, engineFor(0), 50)).analysis;
    expect(ba6.classification).toBe("brilliant");
  });

  it("keeps it plain 'best' when quieter moves would have won anyway", async () => {
    const [, , ba6] = (await analyzeGame(moves, engineFor(300), 50)).analysis;
    expect(ba6.classification).toBe("best");
  });

  it("never re-searches for moves that don't give up material", async () => {
    const engine = scriptedEngine([res(0, "e2e4"), res(0, "e7e5"), res(0)]);
    await analyzeGame(movesOf("e4", "e5"), engine, 50);
    expect(engine.calls.every((c) => c.searchMoves === null)).toBe(true);
  });
});
