// The hook entry on the SDK (ts/handler.ts, dist/hook.js): the host is the
// argument, the answer is the C hook's JSON and one LF, and whatever the
// SDK cannot read ends with exit 0 and nothing on stdout. Fixture roots go
// through the driver's `hook HOST ROOT`; dist/hook.js has none.
import { afterAll, describe, expect, test } from "bun:test";
import { runHook } from "../handler.js";
import { baseEnv, CALM, cleanup, driver, encoder, fixtureJson, hookEntry, json, payload, THRASH, tree } from "./helpers.js";

afterAll(cleanup);

// 20 s for every test here that starts Bun, even once: one start can pass
// bun's 5 s default under host load (k44). The one in process keeps the default.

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
  }, 20_000);

  test("the context line on both events, without the pointer for Codex", async () => {
    for (const event of ["UserPromptSubmit", "SessionStart"]) {
      const stdin = json({ hook_event_name: event, session_id: "s" });
      expect(hook("claude-code", THRASH, stdin)).toBe(context(event, LINE + "; see `loadguard status`."));
      expect(hook("codex", THRASH, stdin)).toBe(context(event, LINE + "."));
      for (const host of HOSTS) expect(hook(host, CALM, stdin)).toBe("");
    }
  }, 20_000);

  test("the host is the argument, never the payload or the environment", async () => {
    const codexEnv = { PLUGIN_ROOT: "/p", CLAUDE_PLUGIN_ROOT: "/p" };
    const fromCodex = json({ ...await fixtureJson("codex/pre-tool-use.json"), tool_input: { command: "make test" } });
    expect(hook("claude-code", THRASH, fromCodex, codexEnv)).toBe(deny(REASON + "."));
    expect(hook("codex", THRASH, payload("make test"))).toBe(deny(REASON));
    const start = json(await fixtureJson("codex/session-start.json"));
    expect(hook("claude-code", THRASH, start, codexEnv)).toBe(context("SessionStart", LINE + "; see `loadguard status`."));
    expect(hook("codex", THRASH, start)).toBe(context("SessionStart", LINE + "."));
  }, 20_000);

  test("the bytes, whatever environment the other host would give", async () => {
    // Neither Codex's variables nor Claude Code's change a byte, nor does a turn_id or its absence.
    const plugin = "/home/user/.codex/plugins/cache/getty/loadguard/0.2.0", data = "/home/user/.codex/plugins/data/loadguard-getty";
    const envs = [{}, { PLUGIN_ROOT: plugin, CLAUDE_PLUGIN_ROOT: plugin, PLUGIN_DATA: data, CLAUDE_PLUGIN_DATA: data },
      { CLAUDE_PROJECT_DIR: "/home/user/dev/x", CLAUDE_PLUGIN_ROOT: "/home/user/.claude/plugins/cache/getty/loadguard/0.2.0",
        CLAUDE_PLUGIN_DATA: "/home/user/.claude/plugins/data/loadguard-getty" }];
    const fromCodex = json({ ...await fixtureJson("codex/pre-tool-use.json"), tool_input: { command: "make test" } });
    const prompt = json(await fixtureJson("events/user-prompt-submit.json"));
    const start = json(await fixtureJson("codex/session-start.json"));
    for (const env of envs) {
      for (const stdin of [payload("make test"), fromCodex]) {
        expect(hook("claude-code", THRASH, stdin, env)).toBe(deny(REASON + "."));
        expect(hook("codex", THRASH, stdin, env)).toBe(deny(REASON));
      }
      expect(hook("claude-code", THRASH, prompt, env)).toBe(context("UserPromptSubmit", LINE + "; see `loadguard status`."));
      expect(hook("codex", THRASH, prompt, env)).toBe(context("UserPromptSubmit", LINE + "."));
      expect(hook("codex", THRASH, start, env)).toBe(context("SessionStart", LINE + "."));
    }
    // Literally, once: the form the hosts parse.
    expect(hook("claude-code", THRASH, payload("make test"))).toBe(
      '{"hookSpecificOutput":{"hookEventName":"PreToolUse","permissionDecision":"deny","permissionDecisionReason":' +
      '"loadguard: heavy command refused (make test): memory pressure full=59.9% (limit 10%), swap 100% used (limit 90%).' +
      '\\nWait and retry later; light commands (git status, ls, cat) still run."}}\n');
  }, 20_000);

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
  }, 20_000);

  test("the command as the C hook reads it: cut at a NUL, none with a lone surrogate", () => {
    expect(hook("claude-code", THRASH, payload("ls\u0000; make test"))).toBe("");
    expect(hook("claude-code", THRASH, payload("make test\u0000"))).toBe(deny(REASON + "."));
    expect(hook("claude-code", THRASH, payload("make test \ud800"))).toBe("");
    expect(hook("claude-code", THRASH, payload("make test 😀")))
      .toBe(deny(REASON + "."));
  }, 20_000);
});

describe("fail open and silent", () => {
  const heavy = (extra: Record<string, unknown> = {}): Uint8Array => payload("make test", extra);
  const sized = (size: number): Uint8Array => heavy({ pad: "x".repeat(size - heavy({ pad: "" }).length) });
  const broken: [string, Uint8Array][] = [
    ["empty", new Uint8Array(0)],
    ["blank", encoder.encode(" \n")],
    ["not JSON", encoder.encode("not json")],
    ["a cut-off literal", encoder.encode("nul")],
    ["an open brace", encoder.encode("{")],
    ["cut short", heavy().slice(0, -1)],
    ["a comma before the end", Uint8Array.from([...heavy().slice(0, -1), 0x2c, 0x7d])],
    ["no object", encoder.encode('["Bash"]')],
    ["an empty list", encoder.encode("[]")],
    ["a string", encoder.encode('"Bash"')],
    ["not UTF-8", Uint8Array.from([...heavy().slice(0, -1), 0x2c, 0x22, 0xff, 0x22, 0x3a, 0x31, 0x7d])],
    ["over 8 MiB", sized((8 << 20) + 1)],
    ["9 MiB", sized(9 << 20)],
    ["hook_event_name a number", heavy({ hook_event_name: 7 })],
    ["hook_event_name null", heavy({ hook_event_name: null })],
    ["session_id a number", heavy({ session_id: 123 })],
    ["cwd a list", heavy({ cwd: ["/"] })],
    ["tool_name a number", heavy({ tool_name: 7 })],
    ["tool_name an object", heavy({ tool_name: {} })],
  ];

  test("the control: intact, and up to 8 MiB, the command is denied", () => {
    for (const host of HOSTS) {
      expect(hook(host, THRASH, heavy())).toContain('"permissionDecision":"deny"');
      expect(hook(host, THRASH, sized(2 << 20))).toContain('"permissionDecision":"deny"');
      expect(hook(host, THRASH, sized(8 << 20))).toContain('"permissionDecision":"deny"');
    }
  }, 20_000);

  test("Codex: turn_id a number is refused; Claude Code's payloads have none", () => {
    for (const r of [driver(["hook", "codex", THRASH], heavy({ turn_id: 5 })), hookEntry(["codex"], heavy({ turn_id: 5 }))]) {
      expect([r.rc, r.stdout]).toEqual([0, ""]);
      expect(r.stderr).toMatch(REFUSED);
    }
  }, 20_000);

  test("keys the SDK does not check, wrongly typed: no command, silent, no line", () => {
    for (const host of HOSTS) {
      for (const extra of [{ tool_input: null }, { tool_input: "make test" }, { tool_input: ["make test"] },
        { tool_input: { command: 7 } }, { tool_input: { command: ["make"] } }, { tool_input: {} }, { tool_name: "bash" },
        { hook_event_name: "PostToolUse" }, { hook_event_name: "Stop" }])
        expect(driver(["hook", host, THRASH], heavy(extra))).toEqual({ rc: 0, stdout: "", stderr: "" });
    }
  }, 20_000);

  for (const [name, stdin] of broken) {
    test(`${name}: exit 0, nothing on stdout, one line on stderr`, () => {
      for (const host of HOSTS) {
        for (const r of [driver(["hook", host, THRASH], stdin), hookEntry([host], stdin)]) {
          expect([r.rc, r.stdout]).toEqual([0, ""]);
          expect(r.stderr).toMatch(REFUSED);
        }
      }
    }, 20_000);
  }

  test("no host or an unknown one: exit 0, nothing on stdout", () => {
    for (const args of [[], ["gemini"], ["claude-code "], ["Codex"], [""]]) {
      const r = hookEntry(args, heavy());
      expect([r.rc, r.stdout]).toEqual([0, ""]);
      expect(r.stderr).toMatch(/^loadguard: pass-through \(unknown host [^\n]+\)\n$/);
    }
  }, 20_000);

  test("the entry on the live host: a light command passes without a byte", () => {
    for (const host of HOSTS) expect(hookEntry([host], payload("git status"))).toEqual({ rc: 0, stdout: "", stderr: "" });
  }, 20_000);

  test("the entry on the live host: a context event exits 0 with nothing or the one line", async () => {
    // Exit 2 on UserPromptSubmit would block the prompt and erase it. The low
    // limits force the line wherever swap is in use: no load needed.
    const events: [string, Uint8Array][] = [
      ["UserPromptSubmit", json(await fixtureJson("events/user-prompt-submit.json"))],
      ["SessionStart", json(await fixtureJson("events/session-start.json"))],
      ["UserPromptSubmit", json(await fixtureJson("codex/user-prompt-submit.json"))],
      ["SessionStart", json(await fixtureJson("codex/session-start.json"))],
    ];
    for (const env of [{}, { LOADGUARD_THROTTLE: "0" }, { LOADGUARD_PSI_FULL: "1", LOADGUARD_SWAP_USED: "1" }]) {
      for (const host of HOSTS) {
        for (const [event, stdin] of events) {
          const r = hookEntry([host], stdin, baseEnv(env));
          expect([r.rc, r.stderr]).toEqual([0, ""]);
          if (r.stdout === "") continue;
          expect(r.stdout.endsWith("}}\n") && r.stdout.indexOf("\n") === r.stdout.length - 1).toBe(true);
          const doc = JSON.parse(r.stdout) as { hookSpecificOutput: Record<string, string> };
          expect(Object.keys(doc)).toEqual(["hookSpecificOutput"]);
          expect(Object.keys(doc.hookSpecificOutput)).toEqual(["hookEventName", "additionalContext"]);
          expect(doc.hookSpecificOutput["hookEventName"]).toBe(event);
          expect(doc.hookSpecificOutput["additionalContext"]).toStartWith("loadguard: memory pressure ");
          expect("LOADGUARD_THROTTLE" in env).toBe(false);
        }
      }
    }
  }, 20_000);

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
