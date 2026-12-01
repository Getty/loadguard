// The host is the entry's argument in the hook line (`… dist/hook.js
// claude-code`), never the environment or the payload: Codex sets
// CLAUDE_PLUGIN_ROOT too.
import { type HookCodec } from "@getty/agent-bun-runtime";
import { claudeCode } from "@getty/agent-bun-runtime/claude-code";
import { codex } from "@getty/agent-bun-runtime/codex";

const CODECS: Record<string, HookCodec> = { "claude-code": claudeCode, codex };

/** The codec for "claude-code" or "codex"; undefined for anything else. */
export function codecFor(host: string | undefined): HookCodec | undefined {
  return host !== undefined && Object.hasOwn(CODECS, host) ? CODECS[host] : undefined;
}

/** What an entry says on stderr when its host argument names no codec. */
export function unknownHost(host: string | undefined): string {
  return `loadguard: pass-through (unknown host ${JSON.stringify(host ?? null)})\n`;
}
