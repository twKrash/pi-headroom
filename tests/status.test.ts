import assert from "node:assert/strict";
import { describe, it } from "node:test";
import type { Decision } from "../src/decisions.ts";
import { formatReport, formatStatus, totalsOf } from "../src/status.ts";

function compressed(tokensBefore: number, tokensSaved: number): Decision {
  return {
    toolCallId: `call_${tokensBefore}_${tokensSaved}`,
    kind: "compressed",
    text: "x",
    tokensBefore,
    tokensSaved,
    hashes: [],
  };
}

function status(...decisions: Decision[]): string {
  return formatStatus(totalsOf(decisions), undefined, true);
}

describe("status", () => {
  it("shows ready before anything is compressed", () => {
    assert.equal(status(), "headroom ready");
  });

  it("shows how many results were sent when none was compressed", () => {
    assert.equal(
      status(
        { toolCallId: "call_a", kind: "passthrough" },
        { toolCallId: "call_b", kind: "passthrough" },
      ),
      "headroom ready · 0/2 compressed",
    );
  });

  it("shows one compressed result with its saving", () => {
    assert.equal(
      status(compressed(800, 200)),
      "headroom -200 tok (25%) · 1/1 compressed",
    );
  });

  it("totals compressed results and counts passthrough ones as sent", () => {
    assert.equal(
      status(
        compressed(39_547, 39_306),
        { toolCallId: "call_p", kind: "passthrough" },
        compressed(13_880, 8_148),
      ),
      "headroom -47.5k tok (89%) · 2/3 compressed",
    );
  });

  it("switches units exactly at a thousand and a million", () => {
    assert.match(status(compressed(2000, 999)), /-999 tok/);
    assert.match(status(compressed(2000, 1000)), /-1\.0k tok/);
    assert.match(status(compressed(2_000_000, 1_000_000)), /-1\.0M tok/);
  });

  it("computes the share from exact totals", () => {
    assert.match(status(compressed(2, 1)), /\(50%\)/);
  });

  it("uses millions for large totals", () => {
    assert.equal(
      status(compressed(2_000_000, 1_500_000)),
      "headroom -1.5M tok (75%) · 1/1 compressed",
    );
  });

  it("shows why the proxy is offline instead of totals", () => {
    assert.equal(
      formatStatus(totalsOf([compressed(100, 50)]), "proxy not running", true),
      "headroom offline: proxy not running",
    );
  });

  it("shows off before anything was sent", () => {
    assert.equal(formatStatus(totalsOf([]), undefined, false), "headroom off");
  });

  it("shows off with the count of results, whatever the proxy state", () => {
    const totals = totalsOf([
      compressed(800, 200),
      { toolCallId: "call_p", kind: "passthrough" },
    ]);

    assert.equal(
      formatStatus(totals, undefined, false),
      "headroom off · 1/2 compressed",
    );
    assert.equal(
      formatStatus(totals, "proxy not running", false),
      "headroom off · 1/2 compressed",
    );
  });
});

describe("report", () => {
  const base = {
    baseUrl: "http://127.0.0.1:8787",
    proxyError: undefined,
    enabled: true,
    totals: totalsOf([]),
    timeoutMs: 30_000,
  };

  it("lists compression, proxy, results and timeout", () => {
    assert.equal(
      formatReport({
        ...base,
        totals: totalsOf([
          compressed(39_547, 39_306),
          { toolCallId: "call_p", kind: "passthrough" },
          compressed(13_880, 8_148),
        ]),
      }),
      [
        "Headroom",
        "  Compression: on",
        "  Proxy:       http://127.0.0.1:8787 (online)",
        "  Results:     2/3 compressed, 47.5k tokens saved (89%)",
        "  Timeout:     30s",
      ].join("\n"),
    );
  });

  it("says nothing was saved before a result is compressed", () => {
    assert.match(
      formatReport(base),
      /Results: {5}0\/0 compressed, nothing saved/,
    );
  });

  it("shows why the proxy is offline", () => {
    assert.match(
      formatReport({ ...base, proxyError: "not installed" }),
      /\(offline: not installed\)/,
    );
  });

  it("explains that off still replays stored results", () => {
    assert.match(
      formatReport({ ...base, enabled: false }),
      /Compression: off \(stored results are still replayed; \/headroom on resumes\)/,
    );
  });

  it("shows a sub-second timeout exactly", () => {
    assert.match(
      formatReport({ ...base, timeoutMs: 1500 }),
      /Timeout: {5}1\.5s/,
    );
  });
});
