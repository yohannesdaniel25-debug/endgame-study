// storage.test.js — review history saved in localStorage, which is what the
// Patterns dashboard is built from. Node has no real localStorage, so each
// test gets a fresh in-memory one.

import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { loadHistory, saveHistoryList, clearHistory, saveGameToHistory } from "../src/storage.js";
import { state } from "../src/state.js";

const KEY = "endgameStudyHistory_v1";

function memoryStorage() {
  const data = new Map();
  return {
    getItem: (k) => (data.has(k) ? data.get(k) : null),
    setItem: (k, v) => data.set(k, String(v)),
    removeItem: (k) => data.delete(k),
  };
}

// One analysis entry, as analyzeGame() would produce it.
const move = (ply, color, piece, classification, accuracy) => ({ ply, color, piece, classification, accuracy });

const savedState = { ...state };
beforeEach(() => vi.stubGlobal("localStorage", memoryStorage()));
afterEach(() => {
  vi.unstubAllGlobals();
  Object.assign(state, savedState);
});

/* ------------------------------------------------------------------ */
describe("history list", () => {
  it("starts empty", () => {
    expect(loadHistory()).toEqual([]);
  });

  it("round-trips what was saved", () => {
    saveHistoryList([{ id: "a" }, { id: "b" }]);
    expect(loadHistory()).toEqual([{ id: "a" }, { id: "b" }]);
  });

  it("recovers from corrupted storage instead of crashing the page", () => {
    localStorage.setItem(KEY, "{not json");
    expect(loadHistory()).toEqual([]);
  });

  it("can be cleared", () => {
    saveHistoryList([{ id: "a" }]);
    clearHistory();
    expect(loadHistory()).toEqual([]);
  });
});

/* ------------------------------------------------------------------ */
describe("saveGameToHistory", () => {
  beforeEach(() => {
    state.myColor = "w";
    state.currentGameMeta = { opponent: "rival", date: "2026.11.01", result: "win", timeClass: "blitz" };
    state.currentAnalysis = [
      move(0, "w", "p", "best", 100),
      move(1, "b", "n", "blunder", 10),      // opponent's blunder: not my pattern
      move(2, "w", "q", "mistake", 50),
      move(3, "b", "p", "good", 90),
      move(4, "w", "q", "blunder", 30),
      move(5, "b", "b", "brilliant", 100),
    ];
  });

  it("stores the game summary with its metadata", () => {
    saveGameToHistory();
    const [entry] = loadHistory();
    expect(entry).toMatchObject({
      opponent: "rival", date: "2026.11.01", result: "win", timeClass: "blitz",
      myColor: "w", plies: 6,
    });
    expect(typeof entry.id).toBe("string");
    expect(typeof entry.when).toBe("number");
  });

  it("counts every classification across both players", () => {
    saveGameToHistory();
    expect(loadHistory()[0].counts).toEqual({
      brilliant: 1, best: 1, excellent: 0, good: 1, inaccuracy: 0, mistake: 1, blunder: 2,
    });
  });

  it("averages accuracy over every move", () => {
    saveGameToHistory();
    expect(loadHistory()[0].accuracy).toBeCloseTo((100 + 10 + 50 + 90 + 30 + 100) / 6, 5);
  });

  it("only blames MY mistakes and blunders on a phase and a piece", () => {
    saveGameToHistory();
    const { byPhase, byPiece } = loadHistory()[0];
    expect(byPiece).toEqual({ q: 2 });        // not the opponent's knight blunder
    expect(byPhase).toEqual({ opening: 2, middlegame: 0, endgame: 0 });
  });

  it("works from Black's side too", () => {
    state.myColor = "b";
    saveGameToHistory();
    expect(loadHistory()[0].byPiece).toEqual({ n: 1 });
  });

  it("fills in placeholders when the game has no metadata", () => {
    state.currentGameMeta = {};
    saveGameToHistory();
    expect(loadHistory()[0]).toMatchObject({ opponent: "?", date: "", result: "", timeClass: "" });
  });

  it("appends to earlier reviews instead of replacing them", () => {
    saveGameToHistory();
    saveGameToHistory();
    const list = loadHistory();
    expect(list).toHaveLength(2);
    expect(list[0].id).not.toBe(list[1].id);
  });

  it("records 0% accuracy rather than NaN for an empty game", () => {
    state.currentAnalysis = [];
    saveGameToHistory();
    expect(loadHistory()[0].accuracy).toBe(0);
  });
});
