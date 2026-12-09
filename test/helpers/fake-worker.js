// fake-worker.js — a scripted Web Worker for unit testing src/engine.js
// without running Stockfish. It records every line the Engine sends, and the
// test plays the engine's side by calling emit() with the lines Stockfish
// would print.

export class FakeWorker {
  static last = null; // the most recently constructed instance

  constructor(url) {
    this.url = String(url);
    this.posted = [];
    this.onmessage = null;
    FakeWorker.last = this;
  }

  postMessage(line) {
    this.posted.push(line);
  }

  emit(...lines) {
    for (const line of lines) this.onmessage({ data: line });
  }
}
