// Parses the arguments of the `/headroom` command.

export const COMMAND_NAME = "headroom";

export type Command =
  | { readonly kind: "on" }
  | { readonly kind: "off" }
  | { readonly kind: "status" }
  | { readonly kind: "invalid"; readonly argument: string };

const SUBCOMMANDS = [
  { value: "on", description: "Compress new tool results again" },
  {
    value: "off",
    description:
      "Stop compressing new tool results; stored ones are still replayed",
  },
  { value: "status", description: "Show proxy, totals and settings" },
] as const;

export const USAGE = `Usage: /${COMMAND_NAME} [${SUBCOMMANDS.map((s) => s.value).join("|")}]`;

/** No argument means `status`, the one subcommand that changes nothing. */
export function parseCommand(args: string): Command {
  const argument = args.trim().toLowerCase();
  if (argument === "" || argument === "status") return { kind: "status" };
  if (argument === "on" || argument === "off") return { kind: argument };
  return { kind: "invalid", argument: args.trim() };
}

/** Pi's autocomplete entries for the subcommands that start with `prefix`. */
export function commandCompletions(prefix: string) {
  const start = prefix.trim().toLowerCase();
  const matches = SUBCOMMANDS.filter((s) => s.value.startsWith(start)).map(
    (s) => ({ value: s.value, label: s.value, description: s.description }),
  );
  return matches.length > 0 ? matches : null;
}
