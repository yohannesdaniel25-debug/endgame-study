// utils.test.js — escapeHtml() is what stops text from outside the app
// (Chess.com usernames, PGN headers) from being run as HTML on the page.

import { describe, it, expect } from "vitest";
import { escapeHtml } from "../src/utils.js";

describe("escapeHtml", () => {
  it("escapes all five HTML-special characters", () => {
    expect(escapeHtml(`& < > " '`)).toBe("&amp; &lt; &gt; &quot; &#39;");
  });

  it("neutralizes a script tag hidden in a username", () => {
    const out = escapeHtml(`<img src=x onerror="alert(1)">`);
    expect(out).not.toMatch(/[<>"]/);
    expect(out).toBe("&lt;img src=x onerror=&quot;alert(1)&quot;&gt;");
  });

  it("escapes '&' first so it doesn't double-escape", () => {
    expect(escapeHtml("&lt;")).toBe("&amp;lt;");
  });

  it("leaves ordinary text alone", () => {
    expect(escapeHtml("Magnus_Carlsen 2026.11.01")).toBe("Magnus_Carlsen 2026.11.01");
  });

  it("accepts non-strings", () => {
    expect(escapeHtml(42)).toBe("42");
    expect(escapeHtml(null)).toBe("null");
  });
});
