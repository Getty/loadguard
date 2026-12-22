// The wiring (k23): the getty-bun starters, the two hook files, the
// manifests and bin/loadguard. The starters are the render of
// getty-bun-install, byte for byte; every hook line names a starter mode, a
// committed bundle and its host; and each line runs end to end the way its
// host runs it (`<shell> -c <line>`, the root substituted in the text)
// against the recorded payloads, with a ready slot and without one.
//
// No download: the ready slot is made by hand in a temporary GETTY_HOME, the
// Bun of this test run behind the receipt the starter's fast path reads.
// With $LOADGUARD_BUN_MIRROR (a base URL holding bun-v<pin>/<archive>, such
// as a file:// directory) one more test lets the installing line install.
// XDG_RUNTIME_DIR is never passed on: the confine line must not move the
// real session above the test run, and LOADGUARD_LEARN=0 starts no watcher.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import pkg from "../../package.json" with { type: "json" };
import { findSlot, PIN } from "../slot.js";
import { cleanup, confineEntry, driver, encoder, FIXTURES, payload, ROOT, type Run, tempDir, THRASH } from "./helpers.js";

afterAll(cleanup);

const STARTER = join(ROOT, "bootstrap", "getty-bun.sh");
const RENDER = join(ROOT, ".claude", "skills", "getty-bun-install", "bootstrap");
const HOSTS = {
  "claude-code": { file: "hooks/hooks.json", root: "CLAUDE_PLUGIN_ROOT" },
  codex: { file: "hooks/codex-hooks.json", root: "PLUGIN_ROOT" },
} as const;
type Host = keyof typeof HOSTS;
const HOST_NAMES = Object.keys(HOSTS) as Host[];

interface Hook {
  type: string;
  command: string;
  commandWindows?: string;
  async?: boolean;
  timeout: number;
}
interface Group {
  matcher?: string;
  hooks: Hook[];
}
type Events = Record<string, Group[]>;

function read(rel: string): string {
  return readFileSync(join(ROOT, rel), "utf8");
}

function events(host: Host): Events {
  return (JSON.parse(read(HOSTS[host].file)) as { hooks: Events }).hooks;
}

function hooksOf(host: Host): [string, Hook][] {
  return Object.entries(events(host)).flatMap(([event, groups]) =>
    groups.flatMap((g) => g.hooks.map((h): [string, Hook] => [event, h])));
}

/** `sh "${ROOT}/bootstrap/getty-bun.sh" <mode> dist/<entry>.js <host>[ || exit 0]` */
function parse(host: Host, command: string): { mode: string; entry: string; tail: boolean } {
  const m = /^sh "\$\{([A-Z_]+)\}\/bootstrap\/getty-bun\.sh" (\S+) (dist\/\S+\.js) (\S+)( \|\| exit 0)?$/.exec(command);
  if (m === null) throw new Error(`not a starter line: ${command}`);
  expect([m[1], m[4]]).toEqual([HOSTS[host].root, host]);
  return { mode: m[2]!, entry: m[3]!, tail: m[5] !== undefined };
}

function pinLines(text: string): string[] {
  const lines = text.split("\n");
  const from = lines.indexOf("# >>> getty-bun pin: generated, do not edit >>>");
  const to = lines.indexOf("# <<< getty-bun pin <<<");
  expect(from).toBeGreaterThan(-1);
  expect(to).toBeGreaterThan(from);
  return lines.slice(from + 1, to);
}

describe("the starters", () => {
  // .claude/skills/ is not committed: the render is there after
  // `skilletor sync --scope project` (getty-bun-install, section 4).
  test.skipIf(!existsSync(RENDER))("equal the render of getty-bun-install, byte for byte", () => {
    for (const name of ["getty-bun.sh", "getty-bun.ps1"])
      expect(readFileSync(join(ROOT, "bootstrap", name)).equals(readFileSync(join(RENDER, name)))).toBe(true);
  });

  test("only the two starters, no polyglot, LF only", () => {
    expect(readdirSync(join(ROOT, "bootstrap")).sort()).toEqual(["getty-bun.ps1", "getty-bun.sh"]);
    for (const name of ["getty-bun.sh", "getty-bun.ps1"]) expect(read(`bootstrap/${name}`)).not.toContain("\r");
  });

  test("the pin block is gettyBun of package.json: version and platforms, the same in both", () => {
    const sh = pinLines(read("bootstrap/getty-bun.sh"));
    expect(pinLines(read("bootstrap/getty-bun.ps1"))).toEqual(sh);
    expect(sh.filter((l) => l.startsWith("# version "))).toEqual([`# version ${pkg.gettyBun.bunVersion}`]);
    expect(sh.filter((l) => l.startsWith("# platforms "))).toEqual([`# platforms ${pkg.gettyBun.platforms.join(" ")}`]);
    expect(pkg.gettyBun).toEqual({ contractVersion: 1, bunVersion: PIN, platforms: ["linux"] });
    const vars = (JSON.parse(read(".claude/skilletor.json")) as { vars: Record<string, unknown> }).vars;
    expect([vars["bun_version"], vars["bun_platforms"]]).toEqual([pkg.gettyBun.bunVersion, pkg.gettyBun.platforms]);
  });

  test("this run is on the pinned Bun", () => {
    expect(Bun.version).toBe(PIN);
  });
});

describe("the hook files", () => {
  for (const host of HOST_NAMES) {
    test(`${host}: three events, the hot hooks on run-ready with 5 s, the install in the async SessionStart with 600 s`, () => {
      const ev = events(host);
      expect(Object.keys(JSON.parse(read(HOSTS[host].file)) as object)).toEqual(["hooks"]);
      expect(Object.keys(ev).sort()).toEqual(["PreToolUse", "SessionStart", "UserPromptSubmit"]);
      for (const groups of Object.values(ev)) expect(groups.length).toBe(1);
      expect(Object.keys(ev["PreToolUse"]![0]!)).toEqual(["matcher", "hooks"]);
      expect(ev["PreToolUse"]![0]!.matcher).toBe("Bash");
      expect(Object.keys(ev["UserPromptSubmit"]![0]!)).toEqual(["hooks"]);
      expect(Object.keys(ev["SessionStart"]![0]!)).toEqual(["hooks"]);

      const [confine, status] = ev["SessionStart"]![0]!.hooks;
      const hot = [status!, ...ev["UserPromptSubmit"]![0]!.hooks, ...ev["PreToolUse"]![0]!.hooks];
      expect(ev["SessionStart"]![0]!.hooks.length).toBe(2);
      expect(hot.length).toBe(3);
      // The one hook that may install: `run`, above the lock wait (300 s)
      // plus one download. Async: the session never waits for the move or
      // for a download, and the entry has nothing to say. No exit-0 tail:
      // a failed install stays visible once per session.
      expect(parse(host, confine!.command)).toEqual({ mode: "run", entry: "dist/confine.js", tail: false });
      expect([confine!.async, confine!.timeout]).toEqual([true, 600]);
      // Synchronous (an async hook's decision has no effect, its context
      // comes a turn late), never installing, and silent whatever the
      // starter does: `|| exit 0`.
      for (const h of hot) {
        expect(parse(host, h.command)).toEqual({ mode: "run-ready", entry: "dist/hook.js", tail: true });
        expect("async" in h).toBe(false);
        expect(h.timeout).toBe(5);
      }
    });

    test(`${host}: every line is shell form and names a committed bundle`, () => {
      const windows = host === "codex" ? ["commandWindows"] : [];
      for (const [, h] of hooksOf(host)) {
        expect(h.type).toBe("command");
        expect(Object.keys(h).sort()).toEqual([...("async" in h ? ["async"] : []), "command", ...windows, "timeout", "type"].sort());
        expect(statSync(join(ROOT, parse(host, h.command).entry)).isFile()).toBe(true);
      }
      expect(statSync(STARTER).isFile()).toBe(true);
    });
  }

  test("codex: commandWindows does nothing, in PowerShell and cmd alike", () => {
    for (const [, h] of hooksOf("codex")) expect(h.commandWindows).toBe("exit 0");
  });

  test("the two files differ only in the root variable, the host and commandWindows", () => {
    const asClaude = JSON.parse(read("hooks/codex-hooks.json").replaceAll("${PLUGIN_ROOT}", "${CLAUDE_PLUGIN_ROOT}")
      .replaceAll(".js codex", ".js claude-code"), (k: string, v: unknown) => k === "commandWindows" ? undefined : v) as unknown;
    expect(asClaude).toEqual(JSON.parse(read("hooks/hooks.json")));
  });

  test("codex-hooks.json is unchanged", () => {
    // Codex asks the user to trust the hooks again whenever the definition
    // changes. Change the file only on purpose, then update this hash.
    expect(new Bun.CryptoHasher("sha256").update(readFileSync(join(ROOT, "hooks/codex-hooks.json"))).digest("hex"))
      .toBe("47d10d6f8755956f782076050bcb83ee54a8e733858c8e17f9c16d062c42af03");
  });
});

describe("the manifests", () => {
  test("Codex's is Claude Code's plus version and its own hook file", () => {
    const claude = JSON.parse(read(".claude-plugin/plugin.json")) as Record<string, unknown>;
    const codex = JSON.parse(read(".codex-plugin/plugin.json")) as Record<string, unknown>;
    expect(claude["name"]).toBe("loadguard");
    // Claude Code takes the version from the commit and always reads
    // hooks/hooks.json: its manifest names neither.
    expect("version" in claude || "hooks" in claude).toBe(false);
    expect(Object.fromEntries(Object.keys(claude).map((k) => [k, codex[k]]))).toEqual(claude);
    expect(Object.keys(codex).filter((k) => !(k in claude)).sort()).toEqual(["hooks", "version"]);
    expect(codex["hooks"]).toBe("./hooks/codex-hooks.json");
    expect(typeof codex["version"]).toBe("string");
  });
});

// --- end to end ------------------------------------------------------------------

// 20 s for every test here that starts Bun, the starter or a hook line, even
// once: one start can pass bun's 5 s default under host load (k44). The others
// keep the default.

const SHELLS = ["/bin/sh", "/bin/bash"].filter((s) => existsSync(s));
const HOME = join(tempDir(), "home");
mkdirSync(HOME);

/** A GETTY_HOME; with `ready`, the slot the starter looks for, this run's Bun in it. */
function gettyHome(ready: boolean): string {
  const getty = join(tempDir(), "getty home");
  mkdirSync(getty);
  if (!ready) return getty;
  const found = findSlot({ GETTY_HOME: getty });
  if ("error" in found) throw new Error(found.error);
  mkdirSync(join(found.slot, "bin"), { recursive: true });
  symlinkSync(process.execPath, join(found.slot, "bin", "bun"));
  writeFileSync(join(found.slot, "receipt.json"), `{\n  "version": "${PIN}",\n  "target": "${found.target}",\n  "by": "ts/test/wiring.test.ts"\n}\n`);
  return getty;
}

const READY = gettyHome(true);
const MISSING = gettyHome(false);

function environment(host: Host, root: string, getty: string, extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = {
    PATH: "/usr/bin:/bin", HOME, GETTY_HOME: getty, LOADGUARD_LEARN: "0",
    XDG_STATE_HOME: "/nonexistent/loadguard-state", CLAUDE_PLUGIN_ROOT: root, ...extra,
  };
  if (host === "codex") env["PLUGIN_ROOT"] = root;
  return env;
}

/** The line as the host runs it: the root replaced in the text, then `<shell> -c`. */
function runLine(shell: string, command: string, root: string, stdin: Uint8Array, env: Record<string, string>): Run {
  const line = command.replaceAll("${CLAUDE_PLUGIN_ROOT}", root).replaceAll("${PLUGIN_ROOT}", root);
  const proc = Bun.spawnSync([shell, "-c", line], { stdin, env, cwd: HOME, timeout: 30000 });
  return { rc: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

function fixture(rel: string): Uint8Array {
  return readFileSync(join(FIXTURES, rel));
}

/** The recorded payloads of an event, as the host sends them. */
function payloads(host: Host, event: string): Uint8Array[] {
  if (host === "codex") {
    return { PreToolUse: ["pre-tool-use.json", "pre-tool-use-subagent.json"], UserPromptSubmit: ["user-prompt-submit.json"],
             SessionStart: ["session-start.json"] }[event]!.map((n) => fixture(`codex/${n}`));
  }
  if (event !== "PreToolUse") return [fixture(`events/${event === "SessionStart" ? "session-start" : "user-prompt-submit"}.json`)];
  return readdirSync(FIXTURES).filter((n) => n.endsWith(".json")).sort().map((n) => fixture(n));
}

/** Nothing, or the one context object and LF: what the status line may print on a live host. */
function nothingOrContext(event: string, stdout: string): void {
  if (stdout === "") return;
  expect(stdout.endsWith("\n")).toBe(true);
  const doc = JSON.parse(stdout) as { hookSpecificOutput: Record<string, string> };
  expect(Object.keys(doc)).toEqual(["hookSpecificOutput"]);
  expect(doc.hookSpecificOutput["hookEventName"]).toBe(event);
  expect(doc.hookSpecificOutput["additionalContext"]).toMatch(/^loadguard: /);
}

/** A plugin root of links, to give it another path or leave a part out. */
function linkedRoot(name: string, parts: string[]): string {
  const root = join(tempDir(), name);
  mkdirSync(root);
  for (const part of parts) symlinkSync(join(ROOT, part), join(root, part));
  return root;
}

describe("the hook lines through the starter", () => {
  test("the made-up slot is ready to the starter, the empty store is missing", () => {
    for (const [getty, state] of [[READY, "ready"], [MISSING, "missing"]] as const) {
      const proc = Bun.spawnSync(["/bin/sh", STARTER, "status"], { stdin: "ignore", env: environment("codex", ROOT, getty) });
      const found = findSlot({ GETTY_HOME: getty });
      if ("error" in found) throw new Error(found.error);
      expect(JSON.parse(proc.stdout.toString())).toEqual({ pin: PIN, target: found.target, slot: found.slot, state });
      expect(found.state).toBe(state);
    }
  }, 20_000);

  for (const host of HOST_NAMES) {
    test(`${host}, ready slot: every line answers its recorded payloads with exit 0 and no stderr`, () => {
      for (const shell of SHELLS) {
        for (const [event, h] of hooksOf(host)) {
          for (const stdin of payloads(host, event)) {
            const r = runLine(shell, h.command, ROOT, stdin, environment(host, ROOT, READY));
            const refused = /^agent-bun-runtime: HOOK_INPUT_INVALID: [^\n]+\n$/.test(r.stderr);
            // The recorded commands are light, a broken payload is refused
            // by the SDK, and the confine entry never prints.
            expect([r.rc, refused || r.stderr === ""]).toEqual([0, true]);
            if (event === "PreToolUse" || parse(host, h.command).entry === "dist/confine.js") expect(r.stdout).toBe("");
            else nothingOrContext(event, r.stdout);
            if (refused) expect(r.stdout).toBe("");
          }
        }
      }
      // Subprocess-heavy: alone 1.6-2.9 s, over bun's 5 s default under host load.
    }, 20_000);

    test(`${host}, ready slot: a deny reaches stdout byte for byte`, () => {
      // dist/hook.js has no fixture root, so the same line runs the driver's
      // `hook HOST ROOT` on the thrash snapshot instead.
      const [, h] = hooksOf(host).find(([event]) => event === "PreToolUse")!;
      const stdin = payload("make test");
      const direct = driver(["hook", host, THRASH], stdin);
      expect(direct.stdout).toContain('"permissionDecision":"deny"');
      const command = h.command.replace(`dist/hook.js ${host}`, `dist/driver.js hook ${host} '${THRASH}'`);
      expect(command).not.toBe(h.command);
      for (const shell of SHELLS)
        expect(runLine(shell, command, ROOT, stdin, environment(host, ROOT, READY))).toEqual(direct);
    }, 20_000);

    test(`${host}, missing slot: the hot lines skip with exit 0, nothing on stdout, and install nothing`, () => {
      for (const shell of SHELLS) {
        for (const [event, h] of hooksOf(host).filter(([, x]) => parse(host, x.command).mode === "run-ready")) {
          for (const stdin of payloads(host, event)) {
            const r = runLine(shell, h.command, ROOT, stdin, environment(host, ROOT, MISSING));
            expect([r.rc, r.stdout]).toEqual([0, ""]);
            expect(r.stderr).toMatch(/^getty-bun: Bun \S+ \S+ is not installed yet \([^\n]+\); run-ready skipped dist\/hook\.js\n$/);
          }
        }
      }
      expect(readdirSync(MISSING)).toEqual([]);
    }, 20_000);

    test(`${host}, missing slot and no download: the installing line fails with exit 1 and one line`, () => {
      const getty = gettyHome(false);
      const [, h] = hooksOf(host).find(([, x]) => parse(host, x.command).mode === "run")!;
      const env = environment(host, ROOT, getty, { GETTY_BUN_MIRROR: `file://${getty}/no-mirror`, GETTY_BUN_LOCK_WAIT: "5" });
      const r = runLine("/bin/sh", h.command, ROOT, payloads(host, "SessionStart")[0]!, env);
      expect([r.rc, r.stdout]).toEqual([1, ""]);
      expect(r.stderr).toMatch(/^getty-bun: [^\n]+\n$/);
      const found = findSlot({ GETTY_HOME: getty });
      expect("error" in found ? found.error : found.state).toBe("missing");
    }, 20_000);

    test(`${host}: a starter failure on a hot line ends with exit 0 and nothing on stdout`, () => {
      const mismatch = gettyHome(true);
      const slot = findSlot({ GETTY_HOME: mismatch });
      if ("error" in slot) throw new Error(slot.error);
      writeFileSync(join(slot.slot, "receipt.json"), "{}\n");
      const cases: [string, string, Record<string, string>, RegExp][] = [
        ["a slot that does not match the pin", ROOT, { GETTY_HOME: mismatch }, /^getty-bun: slot [^\n]+ does not match the pin [^\n]+\n$/],
        ["GETTY_HOME not absolute", ROOT, { GETTY_HOME: "relative" }, /^getty-bun: GETTY_HOME must be an absolute path[^\n]+\n$/],
        ["GETTY_BUN_LOCK_WAIT no number", ROOT, { GETTY_BUN_LOCK_WAIT: "soon" }, /^getty-bun: GETTY_BUN_LOCK_WAIT must be [^\n]+\n$/],
        // dash exits 2 on a script it cannot open: without the tail a
        // session that outlives its plugin directory would have every Bash
        // call blocked.
        ["no starter", linkedRoot("no-starter", ["dist"]), {}, /getty-bun\.sh/],
        ["no bundle", linkedRoot("no-bundle", ["bootstrap"]), {}, /hook\.js/],
      ];
      const hot = hooksOf(host).filter(([, x]) => parse(host, x.command).mode === "run-ready");
      for (const [name, root, extra, stderr] of cases) {
        for (const shell of SHELLS) {
          for (const [event, h] of hot) {
            const r = runLine(shell, h.command, root, payloads(host, event)[0]!, environment(host, root, READY, extra));
            expect([name, r.rc, r.stdout]).toEqual([name, 0, ""]);
            expect(r.stderr).toMatch(stderr);
          }
        }
      }
    }, 20_000);

    test(`${host}: a plugin root with a blank and a quote in its path`, () => {
      const root = linkedRoot("plug in's", ["bootstrap", "dist"]);
      for (const [event, h] of hooksOf(host)) {
        const r = runLine("/bin/sh", h.command, root, payloads(host, event)[0]!, environment(host, root, READY));
        expect([r.rc, r.stderr]).toEqual([0, ""]);
      }
    }, 20_000);
  }

  const mirror = process.env["LOADGUARD_BUN_MIRROR"];
  test.skipIf(mirror === undefined)("with a mirror: the installing line installs the pinned Bun, then the hot line runs", () => {
    const getty = gettyHome(false);
    const env = environment("claude-code", ROOT, getty, { GETTY_BUN_MIRROR: mirror ?? "" });
    const [confine, status] = events("claude-code")["SessionStart"]![0]!.hooks;
    const stdin = payloads("claude-code", "SessionStart")[0]!;
    expect(runLine("/bin/sh", confine!.command, ROOT, stdin, env)).toEqual({ rc: 0, stdout: "", stderr: "" });
    const found = findSlot({ GETTY_HOME: getty });
    expect("error" in found ? found.error : found.state).toBe("ready");
    const r = runLine("/bin/sh", status!.command, ROOT, stdin, env);
    expect([r.rc, r.stderr]).toEqual([0, ""]);
  }, 600000);
});

describe("dist/confine.js", () => {
  const START = fixture("events/session-start.json");
  // Every answer here returns before busctl.
  const WORDS = ["no-session\n", "no-bus\n", "already\n", "no-linger\n", "no-cgroup-v2\n"];

  test("a SessionStart payload: exit 0 and not a byte", () => {
    for (const host of HOST_NAMES) {
      expect(confineEntry([host], START)).toEqual({ rc: 0, stdout: "", stderr: "" });
      expect(confineEntry([host], fixture("codex/session-start.json"))).toEqual({ rc: 0, stdout: "", stderr: "" });
      expect(confineEntry([host], Uint8Array.from([0xef, 0xbb, 0xbf, ...START]))).toEqual({ rc: 0, stdout: "", stderr: "" });
    }
  }, 20_000);

  test("a payload the SDK refuses, or an unknown host: exit 0, nothing on stdout, one line on stderr", () => {
    const refused = ["", "{", "[]", "null", '{"session_id": "abc"}', '{"session_id": 7, "hook_event_name": "SessionStart"}'];
    for (const host of HOST_NAMES) {
      for (const stdin of [...refused.map((s) => encoder.encode(s)), Uint8Array.from([0xff, 0xfe])]) {
        const r = confineEntry([host], stdin);
        expect([r.rc, r.stdout]).toEqual([0, ""]);
        expect(r.stderr).toMatch(/^agent-bun-runtime: HOOK_INPUT_INVALID: [^\n]+\n$/);
      }
    }
    for (const args of [[], ["gemini"], ["--status"]]) {
      const r = confineEntry(args, START);
      expect([r.rc, r.stdout]).toEqual([0, ""]);
      expect(r.stderr).toMatch(/^loadguard: pass-through \(unknown host [^\n]+\)\n$/);
    }
  }, 20_000);

  test("--status prints confine's word, the same whatever the entry could read", () => {
    const word = confineEntry(["claude-code", "--status"], START);
    expect([word.rc, word.stderr]).toEqual([0, ""]);
    expect(WORDS).toContain(word.stdout);
    // The payload only names the scope: a refused one, or an unknown host,
    // loses the session id and the session is confined all the same.
    expect(confineEntry(["codex", "--status"], START).stdout).toBe(word.stdout);
    expect(confineEntry(["codex", "--status"], encoder.encode("garbage")).stdout).toBe(word.stdout);
    expect(confineEntry(["gemini", "--status"], START).stdout).toBe(word.stdout);
  }, 20_000);
});

describe("bin/loadguard", () => {
  const CLI = join(ROOT, "bin", "loadguard");

  function cli(args: string[], getty: string, extra: Record<string, string> = {}, path = CLI): Run {
    const proc = Bun.spawnSync([path, ...args], {
      stdin: encoder.encode(""), env: environment("claude-code", ROOT, getty, extra), cwd: HOME, timeout: 30000 });
    return { rc: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
  }

  test("an executable sh script on the starter's run", () => {
    expect(statSync(CLI).mode & 0o111).toBe(0o111);
    const text = read("bin/loadguard");
    expect(text.startsWith("#!/bin/sh\n")).toBe(true);
    expect(text).toContain('/bootstrap/getty-bun.sh" run dist/cli.js "$@"\n');
  });

  test("runs dist/cli.js with its arguments and exit code, also through a link", () => {
    const help = cli(["help"], READY);
    expect([help.rc, help.stderr]).toEqual([0, ""]);
    expect(help.stdout).toStartWith("usage: loadguard status ");
    expect(cli(["learned"], READY)).toEqual({
      rc: 0, stderr: "",
      stdout: "learning is off (LOADGUARD_LEARN=0): the hook ignores this list\n" +
        "no learned commands (/nonexistent/loadguard-state/loadguard/learned.jsonl)\n",
    });
    const usage = cli(["no-such-command"], READY);
    expect([usage.rc, usage.stdout]).toEqual([2, ""]);
    const link = join(tempDir(), "lg");
    symlinkSync(CLI, link);
    expect(cli(["help"], READY, {}, link)).toEqual(help);
  }, 20_000);

  test("missing slot and no download: one getty-bun line, exit 1", () => {
    const getty = gettyHome(false);
    const r = cli(["status"], getty, { GETTY_BUN_MIRROR: `file://${getty}/no-mirror`, GETTY_BUN_LOCK_WAIT: "5" });
    expect([r.rc, r.stdout]).toEqual([1, ""]);
    expect(r.stderr).toMatch(/^getty-bun: [^\n]+\n$/);
  }, 20_000);
});
