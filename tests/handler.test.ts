import assert from "node:assert/strict";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { after, before, beforeEach, describe, it } from "node:test";
import { isProxyHealthy, retrieveOriginal } from "../src/client.ts";
import {
  compressToolResult,
  MIN_CHARS,
  RETRIEVE_TOOL_NAME,
  type ToolOutput,
} from "../src/handler.ts";

type Reply = (
  request: IncomingMessage,
  body: string,
  response: ServerResponse,
) => void;

const MODEL = { id: "claude-opus-5-5", provider: "anthropic" };
const LARGE = "x".repeat(MIN_CHARS);

let reply: Reply;
let requests: {
  url: string;
  body: string;
  client: string | undefined;
  stack: string | undefined;
}[];
let baseUrl: string;
const server = createServer((request, response) => {
  let body = "";
  request.on("data", (chunk: Buffer) => {
    body += chunk.toString();
  });
  request.on("end", () => {
    const client = request.headers["x-client"];
    const stack = request.headers["x-headroom-stack"];
    requests.push({
      url: request.url ?? "",
      body,
      client: typeof client === "string" ? client : undefined,
      stack: typeof stack === "string" ? stack : undefined,
    });
    reply(request, body, response);
  });
});

function json(
  response: ServerResponse,
  status: number,
  payload: unknown,
): void {
  response.writeHead(status, { "content-type": "application/json" });
  response.end(JSON.stringify(payload));
}

function compressReply(content: string, before: number, after: number): Reply {
  return (_request, _body, response) =>
    json(response, 200, {
      messages: [
        { role: "assistant" },
        { role: "tool", tool_call_id: "call_1", content },
      ],
      tokens_before: before,
      tokens_after: after,
    });
}

async function withTimeoutEnv<T>(
  value: string,
  run: () => Promise<T>,
): Promise<T> {
  process.env.HEADROOM_TIMEOUT_MS = value;
  try {
    return await run();
  } finally {
    delete process.env.HEADROOM_TIMEOUT_MS;
  }
}

function bashOutput(text: string, toolName = "bash"): ToolOutput {
  return {
    toolName,
    toolCallId: "call_1",
    input: { command: "cat app.log" },
    content: [{ type: "text", text }],
  };
}

before(async () => {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`; // listen(0) on TCP always yields AddressInfo
});
after(() => server.close());
beforeEach(() => {
  requests = [];
  reply = compressReply("short", 1000, 10);
});

describe("compressToolResult", () => {
  it("replaces a large tool result with the proxy's compressed text", async () => {
    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      MODEL,
      undefined,
    );

    assert.deepEqual(outcome, {
      kind: "compressed",
      text: "short",
      tokensBefore: 1000,
      tokensSaved: 990,
      hashes: [],
    });
    const sent = JSON.parse(requests[0]?.body ?? "{}");
    assert.equal(requests[0]?.url, "/v1/compress");
    assert.equal(requests[0]?.client, "pi");
    assert.equal(requests[0]?.stack, "anthropic");
    assert.deepEqual(sent.config, { mode: "ccr" });
    assert.equal(sent.model, MODEL.id);
    assert.equal(sent.messages[0].tool_calls[0].function.name, "bash");
    assert.deepEqual(sent.messages[1], {
      role: "tool",
      tool_call_id: "call_1",
      content: LARGE,
    });
  });

  it("compresses truncated output without Pi's trailing note, then re-appends the note", async () => {
    const note =
      "\n\n[Showing lines 580-1501 of 1501 (50.0KB limit). Full output: /tmp/pi-bash-1.log]";

    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE + note),
      MODEL,
      undefined,
    );

    assert.deepEqual(outcome, {
      kind: "compressed",
      text: `short${note}`,
      tokensBefore: 1000,
      tokensSaved: 990,
      hashes: [],
    });
    assert.equal(
      JSON.parse(requests[0]?.body ?? "{}").messages[1].content,
      LARGE,
    );
  });

  it("leaves bracketed text inside the output alone", async () => {
    const text = `${LARGE}\n\n[not a trailing note]\nlast line`;

    await compressToolResult(baseUrl, bashOutput(text), MODEL, undefined);

    assert.equal(
      JSON.parse(requests[0]?.body ?? "{}").messages[1].content,
      text,
    );
  });

  it("keeps a saving of exactly 200 tokens and a tenth", async () => {
    reply = compressReply("short", 2000, 1800);

    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      MODEL,
      undefined,
    );

    assert.equal(outcome.kind, "compressed");
  });

  for (const [label, before, after] of [
    ["under 200 tokens", 1000, 801],
    ["under a tenth of the result", 5000, 4501],
  ] as const) {
    it(`sends the original when the saving is ${label}`, async () => {
      reply = compressReply("short", before, after);

      assert.deepEqual(
        await compressToolResult(baseUrl, bashOutput(LARGE), MODEL, undefined),
        { kind: "unchanged" },
      );
    });
  }

  it("takes the compressed text from the last message", async () => {
    reply = (_request, _body, response) =>
      json(response, 200, {
        messages: [
          { role: "assistant" },
          { role: "assistant", content: "not this" },
          { role: "tool", content: "short" },
        ],
        tokens_before: 1000,
        tokens_after: 10,
      });

    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      MODEL,
      undefined,
    );

    assert.equal(outcome.kind === "compressed" ? outcome.text : "", "short");
  });

  for (const [label, payload, expected] of [
    ["a JSON array", [], /no messages/],
    ["a null body", null, /no messages/],
    [
      "a messages field that is not a list",
      { messages: "x", tokens_before: 2, tokens_after: 1 },
      /no messages/,
    ],
    [
      "a last message that is not an object",
      { messages: ["x"], tokens_before: 2, tokens_after: 1 },
      /no tool message/,
    ],
    [
      "a last message that is not a tool message",
      {
        messages: [{ role: "assistant", content: "x" }],
        tokens_before: 2,
        tokens_after: 1,
      },
      /no tool message/,
    ],
    [
      "tool content that is not text",
      {
        messages: [{ role: "tool", content: 5 }],
        tokens_before: 2,
        tokens_after: 1,
      },
      /no tool message/,
    ],
    [
      "no tokens_before",
      { messages: [{ role: "tool", content: "x" }], tokens_after: 1 },
      /no token counts/,
    ],
    [
      "no tokens_after",
      { messages: [{ role: "tool", content: "x" }], tokens_before: 2 },
      /no token counts/,
    ],
    [
      "ccr_hashes that are not strings",
      {
        messages: [{ role: "tool", content: "x" }],
        tokens_before: 2,
        tokens_after: 1,
        ccr_hashes: [5],
      },
      /malformed ccr_hashes/,
    ],
  ] as const) {
    it(`reports failure for a response with ${label}`, async () => {
      reply = (_request, _body, response) => json(response, 200, payload);

      const outcome = await compressToolResult(
        baseUrl,
        bashOutput(LARGE),
        MODEL,
        undefined,
      );

      assert.match(
        outcome.kind === "failed" ? outcome.error.message : "",
        expected,
      );
    });
  }

  it("skips a result with no content blocks", async () => {
    const output: ToolOutput = { ...bashOutput(LARGE), content: [] };

    assert.deepEqual(
      await compressToolResult(baseUrl, output, MODEL, undefined),
      { kind: "skipped" },
    );
  });

  it("skips results below the size threshold without calling the proxy", async () => {
    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE.slice(1)),
      MODEL,
      undefined,
    );

    assert.deepEqual(outcome, { kind: "skipped" });
    assert.equal(requests.length, 0);
  });

  it("never compresses headroom_retrieve output", async () => {
    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE, RETRIEVE_TOOL_NAME),
      MODEL,
      undefined,
    );

    assert.deepEqual(outcome, { kind: "skipped" });
    assert.equal(requests.length, 0);
  });

  for (const toolName of ["ctx_execute", "ctx_search", "ctx_batch"]) {
    it(`skips context-mode's already compact ${toolName} output`, async () => {
      const outcome = await compressToolResult(
        baseUrl,
        bashOutput(LARGE, toolName),
        MODEL,
        undefined,
      );

      assert.deepEqual(outcome, { kind: "skipped" });
      assert.equal(requests.length, 0);
    });
  }

  it("skips file reads: Headroom never compresses them", async () => {
    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE, "read"),
      MODEL,
      undefined,
    );

    assert.deepEqual(outcome, { kind: "skipped" });
    assert.equal(requests.length, 0);
  });

  it("skips results that mix text and images", async () => {
    const output: ToolOutput = {
      ...bashOutput(LARGE),
      content: [
        { type: "text", text: LARGE },
        { type: "image", data: "AAAA", mimeType: "image/png" },
      ],
    };

    assert.deepEqual(
      await compressToolResult(baseUrl, output, MODEL, undefined),
      { kind: "skipped" },
    );
    assert.equal(requests.length, 0);
  });

  it("skips when no model is selected", async () => {
    assert.deepEqual(
      await compressToolResult(
        baseUrl,
        bashOutput(LARGE),
        undefined,
        undefined,
      ),
      { kind: "skipped" },
    );
    assert.equal(requests.length, 0);
  });

  it("returns the CCR hashes of dropped content", async () => {
    reply = (_request, _body, response) =>
      json(response, 200, {
        messages: [{ role: "tool", content: "short" }],
        tokens_before: 1000,
        tokens_after: 10,
        ccr_hashes: ["7ab7164e7f530556f5e9fb68"],
      });

    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      MODEL,
      undefined,
    );

    assert.deepEqual(outcome.kind === "compressed" ? outcome.hashes : [], [
      "7ab7164e7f530556f5e9fb68",
    ]);
  });

  it("reports unchanged when compression saves nothing", async () => {
    reply = compressReply(LARGE, 500, 500);

    assert.deepEqual(
      await compressToolResult(baseUrl, bashOutput(LARGE), MODEL, undefined),
      { kind: "unchanged" },
    );
  });

  it("reports failure when the proxy answers with an error status", async () => {
    reply = (_request, _body, response) =>
      json(response, 500, { error: "boom" });

    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      MODEL,
      undefined,
    );

    assert.equal(outcome.kind, "failed");
    assert.match(
      outcome.kind === "failed" ? outcome.error.message : "",
      /HTTP 500/,
    );
  });

  it("reports failure when the proxy response has no tool message", async () => {
    reply = (_request, _body, response) =>
      json(response, 200, {
        messages: [{ role: "assistant" }],
        tokens_before: 10,
        tokens_after: 1,
      });

    const outcome = await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      MODEL,
      undefined,
    );

    assert.equal(outcome.kind, "failed");
  });

  it("reports failure when the proxy is unreachable", async () => {
    const outcome = await compressToolResult(
      "http://127.0.0.1:1",
      bashOutput(LARGE),
      MODEL,
      undefined,
    );

    assert.equal(outcome.kind, "failed");
  });

  it("reports a timeout as a failure that names the proxy and the limit", async () => {
    reply = () => {}; // never answers
    const outcome = await withTimeoutEnv("50", () =>
      compressToolResult(baseUrl, bashOutput(LARGE), MODEL, undefined),
    );

    assert.equal(outcome.kind, "failed");
    assert.equal(
      outcome.kind === "failed" && outcome.error.message,
      "proxy timed out after 0.05s",
    );
  });

  it("reports a timeout under a live caller signal as a failure, not an abort", async () => {
    reply = () => {};
    const outcome = await withTimeoutEnv("50", () =>
      compressToolResult(
        baseUrl,
        bashOutput(LARGE),
        MODEL,
        new AbortController().signal,
      ),
    );

    assert.equal(outcome.kind, "failed");
  });

  it("reports a timeout while the response body is still arriving", async () => {
    reply = (_request, _body, response) => {
      response.writeHead(200, { "content-type": "application/json" });
      response.write('{"messages":'); // headers sent, body never finishes
    };
    const outcome = await withTimeoutEnv("100", () =>
      compressToolResult(baseUrl, bashOutput(LARGE), MODEL, undefined),
    );

    assert.equal(outcome.kind, "failed");
    assert.equal(
      outcome.kind === "failed" && outcome.error.message,
      "proxy timed out after 0.1s",
    );
  });

  for (const value of ["abc", "0", "-5", "1.5", ""]) {
    it(`ignores HEADROOM_TIMEOUT_MS=${JSON.stringify(value)} and keeps the default`, async () => {
      reply = compressReply("short", 1000, 10);
      const outcome = await withTimeoutEnv(value, () =>
        compressToolResult(baseUrl, bashOutput(LARGE), MODEL, undefined),
      );

      assert.equal(outcome.kind, "compressed");
    });
  }

  for (const value of ["3000000000", "1e20"]) {
    it(`caps HEADROOM_TIMEOUT_MS=${value} instead of timing out at once`, async () => {
      reply = compressReply("short", 1000, 10);
      const outcome = await withTimeoutEnv(value, () =>
        compressToolResult(baseUrl, bashOutput(LARGE), MODEL, undefined),
      );

      assert.equal(outcome.kind, "compressed");
    });
  }

  it("accepts the smallest timeout, 1 ms", async () => {
    reply = () => {};
    const outcome = await withTimeoutEnv("1", () =>
      compressToolResult(baseUrl, bashOutput(LARGE), MODEL, undefined),
    );

    assert.equal(
      outcome.kind === "failed" && outcome.error.message,
      "proxy timed out after 0.001s",
    );
  });

  it("times out a retrieve the same way", async () => {
    reply = () => {};
    await withTimeoutEnv("50", async () => {
      await assert.rejects(
        retrieveOriginal(baseUrl, "abcdef12", undefined),
        /proxy timed out after 0\.05s/,
      );
    });
  });

  it("reports aborted when the user cancels the request", async () => {
    reply = () => {}; // never answers; the abort ends the request
    const controller = new AbortController();
    const pending = compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      MODEL,
      controller.signal,
    );
    controller.abort();

    assert.deepEqual(await pending, { kind: "aborted" });
  });
});

describe("dashboard attribution", () => {
  async function withEnv<T>(
    values: Record<string, string>,
    run: () => Promise<T>,
  ): Promise<T> {
    Object.assign(process.env, values);
    try {
      return await run();
    } finally {
      for (const key of Object.keys(values)) delete process.env[key];
    }
  }

  it("tags the provider's stack and keeps the Pi client by default", async () => {
    await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      { id: "glm-5.4", provider: "zai" },
      undefined,
    );

    assert.equal(requests[0]?.stack, "zai");
    assert.equal(requests[0]?.client, "pi");
  });

  it("drops x-client with HEADROOM_ATTRIBUTION=provider", async () => {
    await withEnv({ HEADROOM_ATTRIBUTION: "provider" }, () =>
      compressToolResult(
        baseUrl,
        bashOutput(LARGE),
        { id: "glm-5.4", provider: "zai" },
        undefined,
      ),
    );

    assert.equal(requests[0]?.stack, "zai");
    assert.equal(requests[0]?.client, undefined);
  });

  it("names the model family for a router provider", async () => {
    await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      { id: "claude-opus-5-5", provider: "cursor" },
      undefined,
    );

    assert.equal(requests[0]?.stack, "cursor-claude");
  });

  it("falls back to the pi stack when the model has no provider", async () => {
    await compressToolResult(
      baseUrl,
      bashOutput(LARGE),
      { id: "local-model" },
      undefined,
    );

    assert.equal(requests[0]?.stack, "pi");
  });
});

describe("isProxyHealthy", () => {
  it("is true when /health answers 200", async () => {
    reply = (_request, _body, response) =>
      json(response, 200, { status: "healthy" });

    assert.equal(await isProxyHealthy(baseUrl, undefined), true);
    assert.equal(requests[0]?.url, "/health");
  });

  it("is false when /health answers an error status", async () => {
    reply = (_request, _body, response) =>
      json(response, 503, { status: "starting" });

    assert.equal(await isProxyHealthy(baseUrl, undefined), false);
  });

  it("is false when the proxy is unreachable", async () => {
    assert.equal(await isProxyHealthy("http://127.0.0.1:1", undefined), false);
  });
});

describe("retrieveOriginal", () => {
  it("returns the stored original for a hash", async () => {
    reply = (_request, _body, response) =>
      json(response, 200, { hash: "7ab7164e", original_content: "full log" });

    assert.equal(
      await retrieveOriginal(baseUrl, "7ab7164e", undefined),
      "full log",
    );
    assert.equal(requests[0]?.url, "/v1/retrieve/7ab7164e");
  });

  it("rejects a malformed hash without calling the proxy", async () => {
    await assert.rejects(
      retrieveOriginal(baseUrl, "../stats", undefined),
      /invalid Headroom hash/,
    );
    assert.equal(requests.length, 0);
  });

  it("explains an expired hash", async () => {
    reply = (_request, _body, response) =>
      json(response, 404, { detail: "not found" });

    await assert.rejects(
      retrieveOriginal(baseUrl, "7ab7164e", undefined),
      /expired or the proxy restarted/,
    );
  });

  for (const [label, payload] of [
    ["a JSON array", []],
    ["original_content that is not text", { original_content: 5 }],
  ] as const) {
    it(`rejects a retrieve response with ${label}`, async () => {
      reply = (_request, _body, response) => json(response, 200, payload);

      await assert.rejects(
        retrieveOriginal(baseUrl, "7ab7164e", undefined),
        /no original_content/,
      );
    });
  }
});
