import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { COMPRESS_MODE_ENV, resolveCompressMode } from "../src/mode.ts";

function resolve(value: string | undefined) {
  return resolveCompressMode(
    value === undefined ? {} : { [COMPRESS_MODE_ENV]: value },
  );
}

describe("resolveCompressMode", () => {
  it("defaults to ccr when unset", () => {
    assert.deepEqual(resolve(undefined), { mode: "ccr" });
  });

  it("treats a blank value as unset", () => {
    assert.deepEqual(resolve("  "), { mode: "ccr" });
  });

  for (const mode of ["ccr", "lossless"] as const) {
    it(`accepts ${mode}`, () => {
      assert.deepEqual(resolve(mode), { mode });
    });
  }

  it("ignores case and surrounding whitespace", () => {
    assert.deepEqual(resolve(" Lossless\n"), { mode: "lossless" });
  });

  for (const value of ["lossy_inline", "lossless_then_lossy"]) {
    it(`rejects ${value}: it drops content headroom_retrieve cannot reach`, () => {
      assert.deepEqual(resolve(value), { mode: "ccr", invalid: value });
    });
  }

  it("rejects an unknown value and reports it as written", () => {
    assert.deepEqual(resolve(" Aggressive "), {
      mode: "ccr",
      invalid: "Aggressive",
    });
  });
});
