# Changelog

All notable changes will follow [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

### Added

- `/headroom [on|off|status]`. `off` stops compressing new tool results for the rest of the Pi process; stored results are still replayed and results sent while off stay unchanged, so the prompt cache holds. `on` resumes and checks the proxy. `status`, the default, checks the proxy and shows its URL and state, the on/off state, the compressed count and tokens saved, and the timeout.
- The footer shows `headroom off` while compression is off.

## [0.2.2]

### Fixed

- `headroom offline: The operation was aborted due to timeout` (#4, #5). Every proxy request had a fixed 5 s limit, which the first request after the proxy starts can exceed. Compress and retrieve now wait 30 s, the limit also covers the response body, and a timeout shows as `headroom offline: proxy timed out after 30s`.
- The `headroom offline` status clears the next time a compress request gets an answer, including one that saved nothing. It used to clear only when a result was compressed, so one slow call could leave it showing while the proxy was up.
- The footer count refreshes when results are frozen, not only when one is compressed.

### Added

- `HEADROOM_TIMEOUT_MS` sets the compress and retrieve timeout in milliseconds (default 30000, capped at 2147483647; a value that is not a positive integer is ignored). The health check keeps 5 s.
- The footer shows how many results were compressed out of all sent: `headroom ready · 0/179 compressed`, `headroom -47.5k tok (89%) · 2/9 compressed`.

### Changed

- Pi's `read` results are no longer sent to the proxy. Headroom never compresses file reads, so each call only added a round trip.

## [0.2.1]

### Changed

- A compression is kept only if it saves at least 200 tokens and at least a tenth of the result; otherwise the original is sent.
- context-mode's `ctx_execute`, `ctx_search` and `ctx_batch` output is skipped without calling the proxy.
- On the first request after a compaction, when nothing past the system prompt is cached, kept results that are not yet compressed are compressed.
- README: the comparison table names the package `@twkrash/pi-headroom`, and the claude-bridge limit is removed: compressed results reach Claude Code through the bridge.

## [0.2.0]

### Changed

- Compression moves from the `tool_result` hook to `context_with_system`, following Headroom's own cache mode. A new tool result is compressed once, before the first request that sends it, and the decision is stored in the session with `pi.appendEntry()`. Every later request replays the stored text byte for byte. A result that was already sent unchanged is never rewritten.
- The session now keeps the original tool results. Uninstalling the extension brings them back.
- The footer totals come from the stored decisions, so they survive `/resume`.

### Added

- `headroom_retrieve` falls back to the original kept in the session when the proxy no longer has it (after 30 minutes, or after a proxy restart).
- A warning at session start when stored decisions fail validation; those tool results are sent unchanged.

## [0.1.1]

### Changed

- The release workflow checks out `refs/tags/<tag>`, so a manual run that names a branch fails before publishing.
- npm keywords for discovery in the Pi package gallery and npm search.

## [0.1.0]

### Added

- Compresses single-text tool results of at least 2,000 characters through the Headroom proxy's `/v1/compress` (CCR mode) in Pi's `tool_result` hook, so each result is compressed once and the prompt cache prefix stays stable.
- `headroom_retrieve` tool that fetches originals behind `Retrieve more: hash=<hash>` markers.
- Pi's trailing truncation note is kept aside during compression and re-appended verbatim.
- Footer status: ready, compressing, session savings, or why the proxy is offline.
- Setup notice, once per Pi process, with install and start commands when the proxy does not answer.
- Requests carry `x-client: pi`, so the Headroom dashboard lists them under the Pi agent.
