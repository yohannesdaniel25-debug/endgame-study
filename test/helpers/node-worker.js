// node-worker.js — a tiny stand-in for the browser's Web Worker, so the real
// Engine class (src/engine.js) can drive the real Stockfish build in Node.
//
// In the browser, `new Worker(url)` runs stockfish-asm.js on a background
// thread and the two sides talk with postMessage/onmessage. Stockfish.js also
// knows how to run as a plain Node program that reads UCI commands on stdin
// and prints replies on stdout, so this class just maps:
//   postMessage(line)  ->  write line to the child's stdin
//   each stdout line   ->  this.onmessage({ data: line })

import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";

export class NodeWorker {
  constructor(url) {
    this.onmessage = null;
    this.proc = spawn(process.execPath, [fileURLToPath(url)], { stdio: ["pipe", "pipe", "inherit"] });
    createInterface({ input: this.proc.stdout }).on("line", (line) => {
      if (this.onmessage) this.onmessage({ data: line.trim() });
    });
  }

  postMessage(line) {
    this.proc.stdin.write(line + "\n");
  }

  terminate() {
    this.proc.kill();
  }
}
