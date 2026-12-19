import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { commandCompletions, parseCommand, USAGE } from "../src/command.ts";

describe("parseCommand", () => {
  for (const args of ["", "   ", "status", " STATUS "]) {
    it(`reads ${JSON.stringify(args)} as status`, () => {
      assert.deepEqual(parseCommand(args), { kind: "status" });
    });
  }

  for (const kind of ["on", "off"] as const) {
    it(`reads ${kind}, case-insensitively`, () => {
      assert.deepEqual(parseCommand(` ${kind.toUpperCase()} `), { kind });
    });
  }

  it("reports an unknown argument as written", () => {
    assert.deepEqual(parseCommand(" Enable "), {
      kind: "invalid",
      argument: "Enable",
    });
  });

  it("does not accept extra words", () => {
    assert.equal(parseCommand("off now").kind, "invalid");
  });
});

describe("commandCompletions", () => {
  it("lists every subcommand for an empty prefix", () => {
    assert.deepEqual(
      commandCompletions("")?.map((item) => item.value),
      ["on", "off", "status"],
    );
  });

  it("narrows by prefix, case-insensitively", () => {
    assert.deepEqual(
      commandCompletions("O")?.map((item) => item.value),
      ["on", "off"],
    );
    assert.deepEqual(
      commandCompletions("st")?.map((item) => item.value),
      ["status"],
    );
  });

  it("returns null when nothing matches", () => {
    assert.equal(commandCompletions("x"), null);
  });

  it("gives every entry a label and a description", () => {
    for (const item of commandCompletions("") ?? []) {
      assert.equal(item.label, item.value);
      assert.ok(item.description.length > 0);
    }
  });
});

describe("USAGE", () => {
  it("names the command and its subcommands", () => {
    assert.equal(USAGE, "Usage: /headroom [on|off|status]");
  });
});
