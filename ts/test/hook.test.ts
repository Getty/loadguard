// The hook entry on the SDK (ts/handler.ts, dist/hook.js): the host is the
// argument, the answer is the C hook's JSON and one LF, and whatever the
// SDK cannot read ends with exit 0 and nothing on stdout. Fixture roots go
// through the driver's `hook HOST ROOT`; dist/hook.js has none.
import { afterAll, describe, expect, test } from "bun:test";
import { runHook } from "../handler.js";
import { baseEnv, CALM, cleanup, driver, encoder, fixtureJson, hookEntry, json, payload, THRASH, tree } from "./helpers.js";

afterAll(cleanup);

const HOSTS = ["claude-code", "codex"];
const FIGURES = "memory pressure full=59.9% (limit 10%), swap 100% used (limit 90%)";
const REASON = `loadguard: heavy command refused (make test): ${FIGURES}.\n` +
  "Wait and retry later; light commands (git status, ls, cat) still run";
const LINE = `loadguard: ${FIGURES}. Heavy commands refused until it eases: prove, make test, builds, ` +
  "new claude -p/--bg. Light commands still run";
const REFUSED = /^agent-bun-runtime: HOOK_INPUT_INVALID: [^\n]+\n$/;

function hook(host: string, root: string, stdin: Uint8Array, env: Record<string, string> = {}): string {
  const r = driver(["hook", host, root], stdin, baseEnv(env));
  expect([r.rc, r.stderr]).toEqual([0, ""]);
  return r.stdout;
}

const deny = (reason: string): string => JSON.stringify({
  hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny", permissionDecisionReason: reason },
}) + "\n";
const context = (event: string, line: string): string =>
  JSON.stringify({ hookSpecificOutput: { hookEventName: event, additionalContext: line } }) + "\n";

describe("effects", () => {
  test("a heavy command under thrash is denied, spelled for the host", () => {
    expect(hook("claude-code", THRASH, payload("make test"))).toBe(deny(REASON + "."));
    expect(hook("codex", THRASH, payload("make test"))).toBe(deny(REASON));
  });

  test("the context line on both events, without the pointer for Codex", async () => {
    for (const event of ["UserPromptSubmit", "SessionStart"]) {
      const stdin = json({ hook_event_name: event, session_id: "s" });
      expect(hook("claude-code", THRASH, stdin)).toBe(context(event, LINE + "; see `loadguard status`."));
      expect(hook("codex", THRASH, stdin)).toBe(context(event, LINE + "."));
      for (const host of HOSTS) expect(hook(host, CALM, stdin)).toBe("");
    }
  });

  test("the host is the argument, never the payload or the environment", async () => {
    const codexEnv = { PLUGIN_ROOT: "/p", CLAUDE_PLUGIN_ROOT: "/p" };
    const fromCodex = json({ ...await fixtureJson("codex/pre-tool-use.json"), tool_input: { command: "make test" } });
    expect(hook("claude-code", THRASH, fromCodex, codexEnv)).toBe(deny(REASON + "."));
    expect(hook("codex", THRASH, payload("make test"))).toBe(deny(REASON));
    const start = json(await fixtureJson("codex/session-start.json"));
    expect(hook("claude-code", THRASH, start, codexEnv)).toBe(context("SessionStart", LINE + "; see `loadguard status`."));
    expect(hook("codex", THRASH, start)).toBe(context("SessionStart", LINE + "."));
  });

  test("no decision: light commands, other tools, other events, the throttle off", async () => {
    const busy = await tree(THRASH, ["idle-sessions", "prove-chain"]);
    for (const host of HOSTS) {
      for (const command of ["git status", "ls -la", "cat prove.txt", "echo make test"])
        expect(hook(host, busy, payload(command))).toBe("");
      expect(hook(host, THRASH, payload("make test", { tool_name: "Read" }))).toBe("");
      expect(hook(host, THRASH, payload("make test", { hook_event_name: "PostToolUse" }))).toBe("");
      expect(hook(host, THRASH, payload("make test", { hook_event_name: "Stop" }))).toBe("");
      expect(hook(host, THRASH, payload("make test", { tool_input: { command: 7 } }))).toBe("");
      expect(hook(host, THRASH, payload("make test"), { LOADGUARD_THROTTLE: "0" })).toBe("");
      expect(hook(host, CALM, payload("make test"))).toBe("");
    }
  });

  test("the command as the C hook reads it: cut at a NUL, none with a lone surrogate", () => {
    expect(hook("claude-code", THRASH, payload("ls\u0000; make test"))).toBe("");
    expect(hook("claude-code", THRASH, payload("make test\u0000"))).toBe(deny(REASON + "."));
    expect(hook("claude-code", THRASH, payload("make test \ud800"))).toBe("");
    expect(hook("claude-code", THRASH, payload("make test 😀")))
      .toBe(deny(REASON + "."));
  });
});

describe("fail open and silent", () => {
  const heavy = (extra: Record<string, unknown> = {}): Uint8Array => payload("make test", extra);
  const sized = (size: number): Uint8Array => heavy({ pad: "x".repeat(size - heavy({ pad: "" }).length) });
  const broken: [string, Uint8Array][] = [
    ["empty", new Uint8Array(0)],
    ["blank", encoder.encode(" \n")],
    ["not JSON", encoder.encode("not json")],
    ["cut short", heavy().slice(0, -1)],
    ["no object", encoder.encode('["Bash"]')],
    ["not UTF-8", Uint8Array.from([...heavy().slice(0, -1), 0x2c, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])],
    ["over 8 MiB", sized((8 << 20) + 1)],
    ["hook_event_name a number", heavy({ hook_event_name: 7 })],
    ["session_id a number", heavy({ session_id: 123 })],
    ["cwd a list", heavy({ cwd: ["/"] })],
    ["tool_name a number", heavy({ tool_name: 7 })],
  ];

  test("the control: intact, and up to 8 MiB, the command is denied", () => {
    for (const host of HOSTS) {
      expect(hook(host, THRASH, heavy())).toContain('"permissionDecision":"deny"');
      expect(hook(host, THRASH, sized(8 << 20))).toContain('"permissionDecision":"deny"');
    }
  });

  for (const [name, stdin] of broken) {
    test(`${name}: exit 0, nothing on stdout, one line on stderr`, () => {
      for (const host of HOSTS) {
        for (const r of [driver(["hook", host, THRASH], stdin), hookEntry([host], stdin)]) {
          expect([r.rc, r.stdout]).toEqual([0, ""]);
          expect(r.stderr).toMatch(REFUSED);
        }
      }
    });
  }

  test("no host or an unknown one: exit 0, nothing on stdout", () => {
    for (const args of [[], ["gemini"], ["Codex"], [""]]) {
      const r = hookEntry(args, heavy());
      expect([r.rc, r.stdout]).toEqual([0, ""]);
      expect(r.stderr).toMatch(/^loadguard: pass-through \(unknown host [^\n]+\)\n$/);
    }
  });

  test("the entry on the live host: a light command passes without a byte", () => {
    for (const host of HOSTS) expect(hookEntry([host], payload("git status"))).toEqual({ rc: 0, stdout: "", stderr: "" });
  });

  test("in process: stdout is never written, stderr once", async () => {
    for (const host of [...HOSTS, "gemini"]) {
      const out: Uint8Array[] = [], err: string[] = [];
      const rc = await runHook(host, THRASH, {
        stdin: new Response("not json").body!,
        stdout: (bytes) => { out.push(bytes); },
        stderr: (line) => { err.push(line); },
        env: {},
        cwd: "/",
      });
      expect([rc, out.length, err.length]).toEqual([0, 0, 1]);
    }
  });
});
