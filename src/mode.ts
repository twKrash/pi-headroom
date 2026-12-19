// Which Headroom pipeline a compress request asks for.
//
// "ccr" (the default) may drop content, but leaves a `Retrieve more: hash=…` marker
// that headroom_retrieve follows back to the original. "lossless" only applies
// changes that keep every byte recoverable from the text itself, such as rewriting
// a JSON array as a table, so the model never needs to retrieve anything. That is
// for users who would rather save less than have the model make a retrieve call.
//
// Headroom's other modes ("lossy_inline", "lossless_then_lossy") drop content
// without markers. headroom_retrieve could not reach those originals, so they are
// not offered.

export const COMPRESS_MODE_ENV = "HEADROOM_COMPRESS_MODE";

export type CompressMode = "ccr" | "lossless";

const DEFAULT_MODE: CompressMode = "ccr";
const MODES: readonly CompressMode[] = ["ccr", "lossless"];

export interface ResolvedMode {
  readonly mode: CompressMode;
  /** The value that was rejected, so the caller can say so once. */
  readonly invalid?: string;
}

/** An unknown value falls back to "ccr", the mode whose losses stay retrievable. */
export function resolveCompressMode(env: NodeJS.ProcessEnv): ResolvedMode {
  const raw = env[COMPRESS_MODE_ENV]?.trim() ?? "";
  if (raw === "") return { mode: DEFAULT_MODE };
  const mode = MODES.find((candidate) => candidate === raw.toLowerCase());
  return mode ? { mode } : { mode: DEFAULT_MODE, invalid: raw };
}
