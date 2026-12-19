import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  ATTRIBUTION_ENV,
  attributionHeaders,
  normalizeStack,
  ROUTER_PROVIDERS_ENV,
  routerProviders,
  stackFor,
} from "../src/attribution.ts";

describe("normalizeStack", () => {
  it("keeps a plain provider id", () => {
    assert.equal(normalizeStack("kimi-coding"), "kimi-coding");
  });

  it("lowercases and trims", () => {
    assert.equal(normalizeStack("  ZAI \n"), "zai");
  });

  it("drops characters a header value or dashboard key cannot carry", () => {
    assert.equal(normalizeStack("my provider/π:1"), "myprovider1");
  });

  it("keeps dots, underscores and dashes", () => {
    assert.equal(normalizeStack("llama.cpp_local-1"), "llama.cpp_local-1");
  });

  it("caps the length at 64 characters", () => {
    assert.equal(normalizeStack("a".repeat(100)), "a".repeat(64));
  });

  for (const empty of [undefined, "", "   ", "πππ"]) {
    it(`falls back to pi for ${JSON.stringify(empty)}`, () => {
      assert.equal(normalizeStack(empty), "pi");
    });
  }
});

describe("routerProviders", () => {
  it("treats cursor as a router by default", () => {
    assert.deepEqual([...routerProviders({})], ["cursor"]);
  });

  it("adds normalized ids from HEADROOM_ROUTER_PROVIDERS", () => {
    const routers = routerProviders({
      [ROUTER_PROVIDERS_ENV]: " Smart-Router ,openrouter",
    });

    assert.deepEqual([...routers], ["cursor", "smart-router", "openrouter"]);
  });

  it("ignores empty and unusable entries", () => {
    const routers = routerProviders({ [ROUTER_PROVIDERS_ENV]: ",, ,πππ," });

    assert.deepEqual([...routers], ["cursor"]);
  });
});

describe("stackFor", () => {
  const routers = new Set(["cursor", "smart-router"]);

  it("uses the provider for a direct provider, whatever the model", () => {
    assert.equal(
      stackFor({ id: "claude-opus-5-5", provider: "anthropic" }, routers),
      "anthropic",
    );
    assert.equal(
      stackFor({ id: "claude-relay", provider: "zai" }, routers),
      "zai",
    );
  });

  for (const [id, stack] of [
    ["claude-opus-5-5", "cursor-claude"],
    ["gemini-3.1-pro", "cursor-gemini"],
    ["gpt-5.5-codex", "cursor-codex"],
    ["Claude-Sonnet", "cursor-claude"],
  ] as const) {
    it(`adds the family for router model ${id}`, () => {
      assert.equal(stackFor({ id, provider: "cursor" }, routers), stack);
    });
  }

  it("keeps the bare router when the model names no family", () => {
    assert.equal(
      stackFor({ id: "default", provider: "cursor" }, routers),
      "cursor",
    );
  });

  it("applies to routers added through the env", () => {
    assert.equal(
      stackFor({ id: "gemini-flash", provider: "smart-router" }, routers),
      "smart-router-gemini",
    );
  });

  it("uses pi when there is no provider", () => {
    assert.equal(stackFor({ id: "claude-opus-5-5" }, routers), "pi");
  });
});

describe("attributionHeaders", () => {
  const model = { id: "glm-5.4", provider: "zai" };

  it("sends the Pi client and the provider stack by default", () => {
    assert.deepEqual(attributionHeaders(model, {}), {
      "x-client": "pi",
      "x-headroom-stack": "zai",
    });
  });

  it("sends only the stack with HEADROOM_ATTRIBUTION=provider", () => {
    assert.deepEqual(
      attributionHeaders(model, { [ATTRIBUTION_ENV]: " Provider " }),
      { "x-headroom-stack": "zai" },
    );
  });

  for (const value of ["pi", "", "per-provider"]) {
    it(`keeps the Pi client for HEADROOM_ATTRIBUTION=${JSON.stringify(value)}`, () => {
      assert.equal(
        attributionHeaders(model, { [ATTRIBUTION_ENV]: value })["x-client"],
        "pi",
      );
    });
  }

  it("reads router providers from the same env", () => {
    assert.equal(
      attributionHeaders(
        { id: "claude-opus-5-5", provider: "openrouter" },
        { [ROUTER_PROVIDERS_ENV]: "openrouter" },
      )["x-headroom-stack"],
      "openrouter-claude",
    );
  });
});
