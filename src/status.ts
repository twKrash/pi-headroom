// Footer status for this Pi session's Headroom activity.

import type { Decision } from "./decisions.ts";

export interface Totals {
  readonly results: number;
  /** Results sent unchanged: Headroom saved too little, failed, or never saw them. */
  readonly passthrough: number;
  readonly tokensBefore: number;
  readonly tokensSaved: number;
}

export function totalsOf(decisions: Iterable<Decision>): Totals {
  let results = 0;
  let passthrough = 0;
  let tokensBefore = 0;
  let tokensSaved = 0;
  for (const decision of decisions) {
    if (decision.kind !== "compressed") {
      passthrough += 1;
      continue;
    }
    results += 1;
    tokensBefore += decision.tokensBefore;
    tokensSaved += decision.tokensSaved;
  }
  return { results, passthrough, tokensBefore, tokensSaved };
}

/** `proxyError` is set while the proxy is unusable; the status then shows why. */
export function formatStatus(
  totals: Totals,
  proxyError: string | undefined,
): string {
  if (proxyError !== undefined) return `headroom offline: ${proxyError}`;
  const seen = totals.results + totals.passthrough;
  const compressed = `${totals.results}/${seen} compressed`;
  if (totals.results === 0) {
    return seen === 0 ? "headroom ready" : `headroom ready · ${compressed}`;
  }
  const percent = Math.round((totals.tokensSaved / totals.tokensBefore) * 100);
  return `headroom -${formatTokens(totals.tokensSaved)} tok (${percent}%) · ${compressed}`;
}

function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}M`;
}
