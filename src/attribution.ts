// Which Headroom dashboard row a compress request is counted under.
//
// Headroom classifies a request by its `x-client` tag first and its
// `x-headroom-stack` tag second, so `x-client: pi` puts every provider in one
// "Pi" row. The stack tag is always sent, so Headroom's per-stack request counts
// split by provider either way; HEADROOM_ATTRIBUTION=provider also drops
// `x-client` so the dashboard shows one row per provider.

export const ATTRIBUTION_ENV = "HEADROOM_ATTRIBUTION";
export const ROUTER_PROVIDERS_ENV = "HEADROOM_ROUTER_PROVIDERS";

const CLIENT = "pi";
const PER_PROVIDER = "provider";
// The stack used when Pi reports no provider, so a request is never untagged.
const DEFAULT_STACK = "pi";
const MAX_STACK_LENGTH = 64;
// Providers that serve other vendors' models. Their rows also name the model
// family, so `cursor` traffic for Claude shows as `cursor-claude`.
const DEFAULT_ROUTER_PROVIDERS = ["cursor"];
// The families Headroom recognises when it falls back to guessing from the model name.
const MODEL_FAMILIES = ["codex", "claude", "gemini"] as const;

export interface ModelRef {
  readonly id: string;
  readonly provider?: string;
}

/** A provider id reduced to the characters a header value and dashboard key can carry. */
export function normalizeStack(provider: string | undefined): string {
  const cleaned = (provider ?? "")
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, "")
    .slice(0, MAX_STACK_LENGTH);
  return cleaned || DEFAULT_STACK;
}

/** `cursor` plus any comma-separated provider ids in HEADROOM_ROUTER_PROVIDERS. */
export function routerProviders(env: NodeJS.ProcessEnv): ReadonlySet<string> {
  const routers = new Set(DEFAULT_ROUTER_PROVIDERS);
  for (const entry of (env[ROUTER_PROVIDERS_ENV] ?? "").split(",")) {
    // An entry with no usable character would normalize to the default stack.
    if (/[a-z0-9._-]/i.test(entry)) routers.add(normalizeStack(entry));
  }
  return routers;
}

/** The stack for a model: its provider, plus the model family for router providers. */
export function stackFor(
  model: ModelRef,
  routers: ReadonlySet<string>,
): string {
  const provider = normalizeStack(model.provider);
  if (!routers.has(provider)) return provider;
  const id = model.id.toLowerCase();
  const family = MODEL_FAMILIES.find((name) => id.includes(name));
  return family ? normalizeStack(`${provider}-${family}`) : provider;
}

export function attributionHeaders(
  model: ModelRef,
  env: NodeJS.ProcessEnv,
): Readonly<Record<string, string>> {
  const stack = stackFor(model, routerProviders(env));
  // Any value other than "provider" keeps the documented single Pi row.
  if (env[ATTRIBUTION_ENV]?.trim().toLowerCase() === PER_PROVIDER) {
    return { "x-headroom-stack": stack };
  }
  return { "x-client": CLIENT, "x-headroom-stack": stack };
}
