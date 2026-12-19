// HTTP client for the local Headroom proxy: /v1/compress and /v1/retrieve.

import { attributionHeaders, type ModelRef } from "./attribution.ts";
import { isRecord } from "./guards.ts";

export interface CompressRequest {
  readonly model: ModelRef;
  readonly toolName: string;
  readonly toolCallId: string;
  readonly input: Readonly<Record<string, unknown>>;
  readonly text: string;
}

export interface Compressed {
  readonly text: string;
  readonly tokensBefore: number;
  readonly tokensSaved: number;
  /** CCR hashes of content Headroom dropped; each leads back to the original. */
  readonly hashes: readonly string[];
}

// The first /v1/compress after the proxy starts loads its models and can take many seconds.
const DEFAULT_TIMEOUT_MS = 30_000;
const HEALTH_TIMEOUT_MS = 5000;
// The most AbortSignal.timeout accepts; a larger delay fires at once or throws.
const MAX_TIMEOUT_MS = 2_147_483_647;
// CCR hashes are lowercase hex; the check keeps a model-supplied value out of the URL path.
const HASH_PATTERN = /^[0-9a-f]{8,64}$/;

export async function compressToolOutput(
  baseUrl: string,
  request: CompressRequest,
  signal: AbortSignal | undefined,
): Promise<Compressed> {
  const body = {
    model: request.model.id,
    // "ccr" keeps dropped content retrievable through headroom_retrieve.
    config: { mode: "ccr" },
    messages: [
      {
        role: "assistant",
        content: null,
        tool_calls: [
          {
            id: request.toolCallId,
            type: "function",
            function: {
              name: request.toolName,
              arguments: JSON.stringify(request.input),
            },
          },
        ],
      },
      { role: "tool", tool_call_id: request.toolCallId, content: request.text },
    ],
  };
  const json = await proxyRequest(
    `${baseUrl}/v1/compress`,
    {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...attributionHeaders(request.model, process.env),
      },
      body: JSON.stringify(body),
    },
    requestTimeoutMs(),
    signal,
    readJson,
  );
  return parseCompressResponse(json);
}

export async function retrieveOriginal(
  baseUrl: string,
  hash: string,
  signal: AbortSignal | undefined,
): Promise<string> {
  if (!HASH_PATTERN.test(hash))
    throw new Error(`invalid Headroom hash: ${JSON.stringify(hash)}`);
  const json = await proxyRequest(
    `${baseUrl}/v1/retrieve/${hash}`,
    {},
    requestTimeoutMs(),
    signal,
    async (response) => {
      if (response.status === 404) {
        throw new Error(
          `Headroom has no original for hash ${hash}: it expired or the proxy restarted. Rerun the tool.`,
        );
      }
      return readJson(response);
    },
  );
  if (!isRecord(json) || typeof json.original_content !== "string") {
    throw new Error("Headroom /v1/retrieve returned no original_content");
  }
  return json.original_content;
}

function parseCompressResponse(json: unknown): Compressed {
  if (!isRecord(json) || !Array.isArray(json.messages))
    throw new Error("Headroom /v1/compress returned no messages");
  const last: unknown = json.messages.at(-1);
  if (
    !isRecord(last) ||
    last.role !== "tool" ||
    typeof last.content !== "string"
  ) {
    throw new Error("Headroom /v1/compress returned no tool message");
  }
  if (
    typeof json.tokens_before !== "number" ||
    typeof json.tokens_after !== "number"
  ) {
    throw new Error("Headroom /v1/compress returned no token counts");
  }
  return {
    text: last.content,
    tokensBefore: json.tokens_before,
    tokensSaved: json.tokens_before - json.tokens_after,
    hashes: ccrHashes(json.ccr_hashes),
  };
}

function ccrHashes(value: unknown): readonly string[] {
  if (value === undefined) return [];
  if (!Array.isArray(value) || !value.every((hash) => typeof hash === "string"))
    throw new Error("Headroom /v1/compress returned malformed ccr_hashes");
  return value;
}

export async function isProxyHealthy(
  baseUrl: string,
  signal: AbortSignal | undefined,
): Promise<boolean> {
  try {
    return await proxyRequest(
      `${baseUrl}/health`,
      {},
      HEALTH_TIMEOUT_MS,
      signal,
      async (response) => response.ok,
    );
  } catch {
    // Unreachable proxy and network errors both mean "not healthy"; callers only show state.
    return false;
  }
}

async function readJson(response: Response): Promise<unknown> {
  if (!response.ok)
    throw new Error(`Headroom proxy answered HTTP ${response.status}`);
  return response.json();
}

// HEADROOM_TIMEOUT_MS overrides the default: a positive integer, capped at MAX_TIMEOUT_MS; anything else is ignored.
function requestTimeoutMs(): number {
  const configured = Number(process.env.HEADROOM_TIMEOUT_MS);
  return Number.isInteger(configured) && configured > 0
    ? Math.min(configured, MAX_TIMEOUT_MS)
    : DEFAULT_TIMEOUT_MS;
}

// The timeout covers the headers and the body, so `read` runs inside it.
// A timeout says so; the raw "operation was aborted due to timeout" names neither the proxy nor the limit.
async function proxyRequest<T>(
  url: string,
  init: RequestInit,
  timeoutMs: number,
  signal: AbortSignal | undefined,
  read: (response: Response) => Promise<T>,
): Promise<T> {
  const timeout = AbortSignal.timeout(timeoutMs);
  try {
    const response = await fetch(url, {
      ...init,
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
    });
    return await read(response);
  } catch (error) {
    if (timeout.aborted && !signal?.aborted) {
      throw new Error(`proxy timed out after ${timeoutMs / 1000}s`, {
        cause: error,
      });
    }
    throw error;
  }
}
