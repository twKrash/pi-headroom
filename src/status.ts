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

/**
 * `proxyError` is set while the proxy is unusable; the status then shows why.
 * `enabled` is false after `/headroom off`; the proxy is not asked then, so its
 * state does not matter and only the count of results is shown.
 */
export function formatStatus(
  totals: Totals,
  proxyError: string | undefined,
  enabled: boolean,
): string {
  const seen = totals.results + totals.passthrough;
  const compressed = `${totals.results}/${seen} compressed`;
  if (!enabled)
    return seen === 0 ? "headroom off" : `headroom off · ${compressed}`;
  if (proxyError !== undefined) return `headroom offline: ${proxyError}`;
  if (totals.results === 0) {
    return seen === 0 ? "headroom ready" : `headroom ready · ${compressed}`;
  }
  const percent = Math.round((totals.tokensSaved / totals.tokensBefore) * 100);
  return `headroom -${formatTokens(totals.tokensSaved)} tok (${percent}%) · ${compressed}`;
}

export interface Report {
  readonly baseUrl: string;
  readonly proxyError: string | undefined;
  readonly enabled: boolean;
  readonly totals: Totals;
  readonly timeoutMs: number;
}

/** The `/headroom status` text: everything the footer has no room for. */
export function formatReport(report: Report): string {
  const { totals } = report;
  const seen = totals.results + totals.passthrough;
  const saved =
    totals.results === 0
      ? "nothing saved"
      : `${formatTokens(totals.tokensSaved)} tokens saved (${Math.round((totals.tokensSaved / totals.tokensBefore) * 100)}%)`;
  return [
    "Headroom",
    `  Compression: ${report.enabled ? "on" : "off (stored results are still replayed; /headroom on resumes)"}`,
    `  Proxy:       ${report.baseUrl} (${report.proxyError === undefined ? "online" : `offline: ${report.proxyError}`})`,
    `  Results:     ${totals.results}/${seen} compressed, ${saved}`,
    `  Timeout:     ${report.timeoutMs / 1000}s`,
  ].join("\n");
}

function formatTokens(tokens: number): string {
  if (tokens < 1000) return String(tokens);
  if (tokens < 1_000_000) return `${(tokens / 1000).toFixed(1)}k`;
  return `${(tokens / 1_000_000).toFixed(1)}M`;
}
