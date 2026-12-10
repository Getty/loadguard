// The hook on the SDK (k20): PreToolUse on Bash, UserPromptSubmit and the
// SessionStart status line as a handler for @getty/agent-bun-runtime's
// main(). The decision is objection() and situation() of ts/decide.ts,
// unchanged; the SDK reads stdin, its codec writes the host's JSON (with a
// trailing LF the C hook did not print). The host is the entry's argument,
// never the environment or the payload: from_codex() has no part here.
import { type HookEffect, type HookHandler, main, type MainOptions } from "@getty/agent-bun-runtime";
import { type Bytes, cstr, toBuffer, utf8Bytes } from "./bytes.js";
import { newVerdict, objection, situation } from "./decide.js";
import { codecFor, unknownHost } from "./host.js";
import { writeFd } from "./output.js";
import { MAX_PAYLOAD } from "./payload.js";

const PLACEMENTS = { UserPromptSubmit: "prompt-input", SessionStart: "session-start-input" } as const;
const NOTHING: HookEffect = { kind: "no-decision" };
/** With the u flag a surrogate matches only where it stands alone. */
const LONE_SURROGATE = /\p{Cs}/u;

/** The reason and the context line are bytes (labels and holders come from /proc); the SDK takes text. */
function text(s: Bytes): string {
  return toBuffer(s).toString("utf8");
}

/**
 * tool_input.command as the C hook reads it: a string, cut at an escaped
 * NUL; a lone surrogate is no JSON to cJSON, so no command.
 */
function commandOf(input: unknown): Bytes | null {
  if (typeof input !== "object" || input === null || Array.isArray(input)) return null;
  const command: unknown = (input as Record<string, unknown>)["command"];
  return typeof command === "string" && !LONE_SURROGATE.test(command) ? cstr(utf8Bytes(command)) : null;
}

/** The handler with /proc and /sys below root ("" on the live host). */
export function handlerFor(root: Bytes): HookHandler {
  return ({ invocation }) => {
    const forCodex = invocation.host.kind === "codex";
    const event = invocation.event.nativeName;
    const v = newVerdict();
    if (event === "UserPromptSubmit" || event === "SessionStart") {
      const line = situation(root, forCodex, v);
      return line === null
        ? NOTHING
        : { kind: "add-context", text: text(line), audience: "model", placement: PLACEMENTS[event] };
    }
    if (event !== "PreToolUse" || invocation.tool?.name !== "Bash") return NOTHING;
    const command = commandOf(invocation.tool.input);
    const reason = command === null ? null : objection(root, command, forCodex, v);
    return reason === null ? NOTHING : { kind: "tool-permission", decision: "deny", reason: text(reason) };
  };
}

type Io = Pick<MainOptions, "stdin" | "stdout" | "stderr" | "env" | "cwd">;

/**
 * What the entry passes to main() for the arguments after it (`[host]`), apart
 * from the start so that the conformance suite of the SDK's test kit can drive
 * main() with the handler replaced; null for an unknown host. Fail open and
 * silent: onFailure "silent", the bound of the C hook.
 */
export function hookOptions(argv: readonly string[], root: Bytes): MainOptions | null {
  const codec = codecFor(argv[0]);
  return codec === undefined
    ? null
    : { codec, handler: handlerFor(root), onFailure: "silent", maxInputBytes: MAX_PAYLOAD };
}

/**
 * One hook call for host ("claude-code" or "codex"); the exit code, always
 * 0. Fail open and silent: whatever the SDK cannot read or encode, and an
 * unknown host, ends with nothing on stdout and one line on stderr.
 */
export async function runHook(host: string | undefined, root: Bytes, io: Io = {}): Promise<number> {
  const options = hookOptions(host === undefined ? [] : [host], root);
  if (options === null) {
    await (io.stderr ?? ((line) => writeFd(2, line)))(unknownHost(host));
    return 0;
  }
  return main({ ...io, ...options });
}
