// The hook on the SDK (k20): PreToolUse on Bash, UserPromptSubmit and the
// SessionStart status line as a handler for @getty/agent-bun-runtime's
// main(). The decision is objection() and situation() of ts/decide.ts,
// unchanged; the SDK reads stdin, its codec writes the host's JSON (with a
// trailing LF the C hook does not print). The host is the entry's argument,
// never the environment or the payload: from_codex() has no part here.
import { type HookCodec, type HookEffect, type HookHandler, main, type MainOptions } from "@getty/agent-bun-runtime";
import { claudeCode } from "@getty/agent-bun-runtime/claude-code";
import { codex } from "@getty/agent-bun-runtime/codex";
import { type Bytes, cstr, toBuffer, utf8Bytes } from "./bytes.js";
import { newVerdict, objection, situation } from "./decide.js";
import { MAX_PAYLOAD } from "./payload.js";

const CODECS: Record<string, HookCodec> = { "claude-code": claudeCode, codex };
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
 * One hook call for host ("claude-code" or "codex"); the exit code, always
 * 0. Fail open and silent: whatever the SDK cannot read or encode, and an
 * unknown host, ends with nothing on stdout and one line on stderr.
 */
export async function runHook(host: string | undefined, root: Bytes, io: Io = {}): Promise<number> {
  const codec = host !== undefined && Object.hasOwn(CODECS, host) ? CODECS[host] : undefined;
  if (codec === undefined) {
    await (io.stderr ?? ((line) => Bun.write(Bun.stderr, line)))(
      `loadguard: pass-through (unknown host ${JSON.stringify(host ?? null)})\n`);
    return 0;
  }
  return main({ ...io, codec, handler: handlerFor(root), onFailure: "silent", maxInputBytes: MAX_PAYLOAD });
}
