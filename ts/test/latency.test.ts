// The latency measurement (k25): ts/timing.ts (statistics, verdict, report,
// the entry's arguments) and ts/latency.sh end to end against a made-up
// slot — this run's Bun behind the receipt the starter reads, as in
// wiring.test.ts. No download, no page cache drop, a handful of serial hook
// calls. The memory pressure the script reads comes from the fixtures, so a
// busy developer host changes nothing here.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { findSlot, PIN } from "../slot.js";
import { added, BARE, BUN_FLAGS, hookLine, jsonLine, LIMITS, main, parseArgs, type Result, type Series, stats, textReport, timesBare, USAGE,
  verdict, verdictLine }
  from "../timing.js";
import { CALM, cleanup, ROOT, type Run, tempDir, THRASH } from "./helpers.js";

afterAll(cleanup);

const SCRIPT = join(ROOT, "ts", "latency.sh");
const USAGE_SH = "usage: sh ts/latency.sh [N] [json] [install] [cold [drop]] [force]\n";
const DROP = "sync; echo 1 > /proc/sys/vm/drop_caches";
const PSI = "proc/pressure/memory";

function series(name: Series["name"], median: number, answer: Series["answer"] = "pass"): Series {
  return { name, what: "x", stats: { min: median - 1, median, p90: median + 1, max: median + 2 }, answer };
}

/** Medians of light, heavy and deny (null: deny not measured); bundle 9, bare `bare`. */
function result(medians: [number, number, number | null], cold: Result["cold"] = null, bare = 5): Result {
  const [light, heavy, deny] = medians;
  return {
    host: "testhost", bun: PIN, binary: "/g/runtimes/bun/1/linux-x64/bin/bun", n: 30, starterMs: 3.5, cold,
    series: [
      series("light", light), series("heavy", heavy),
      deny === null ? { name: "deny", what: "x", stats: null, answer: null, why: "no deny to force here" } : series("deny", deny, "deny"),
      series("bundle", 9), series("bare", bare),
    ],
  };
}

describe("statistics", () => {
  test("min, median, p90 and max to 0.1 ms, whatever the order", () => {
    expect(stats([5])).toEqual({ min: 5, median: 5, p90: 5, max: 5 });
    expect(stats([4, 1, 3, 2])).toEqual({ min: 1, median: 2.5, p90: 4, max: 4 });
    expect(stats([10, 9, 8, 7, 6, 5, 4, 3, 2, 1])).toEqual({ min: 1, median: 5.5, p90: 9, max: 10 });
    expect(stats([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 100])).toEqual({ min: 1, median: 6, p90: 10, max: 100 });
    expect(stats([12.34, 12.36, 12.449])).toEqual({ min: 12.3, median: 12.4, p90: 12.4, max: 12.4 });
  });
});

describe("the entry's arguments", () => {
  test("four words, as ts/latency.sh passes them", () => {
    expect(parseArgs(["30", "text", "none", "as-found"])).toEqual({ n: 30, json: false, coldMs: null, dropped: false });
    expect(parseArgs(["1000", "json", "410", "dropped"])).toEqual({ n: 1000, json: true, coldMs: 410, dropped: true });
    expect(parseArgs(["1", "json", "0", "as-found"])).toEqual({ n: 1, json: true, coldMs: 0, dropped: false });
  });

  test("anything else is usage", () => {
    for (const argv of [[], ["30"], ["30", "text", "none"], ["30", "text", "none", "as-found", "x"], ["0", "text", "none", "as-found"],
      ["1001", "text", "none", "as-found"], ["03", "text", "none", "as-found"], ["3.5", "text", "none", "as-found"],
      ["-3", "text", "none", "as-found"], ["30", "yaml", "none", "as-found"], ["30", "text", "fast", "as-found"],
      ["30", "text", "-1", "as-found"], ["30", "text", "none", "dropped"], ["30", "text", "12", "maybe"]]) {
      expect(parseArgs(argv)).toBeNull();
      expect(main(argv, ROOT, process.execPath, {})).toEqual({ rc: 2, stdout: "", stderr: USAGE });
    }
  });
});

describe("the verdict", () => {
  test("the limits are the release limits: the hook line as a multiple of a bare Bun start, and the cold call", () => {
    expect(LIMITS).toEqual({ timesBare: { light: 5, heavy: 10, deny: 5 }, coldMs: 1000 });
  });

  test("added and times bare: a series' median minus, and over, the bare Bun's; null where either is not measured", () => {
    const r = result([25.1, 85.3, null], null, 5.2);
    expect([added(r, "light"), added(r, "heavy"), added(r, "deny"), added(r, "bundle"), added(r, "bare")])
      .toEqual([19.9, 80.1, null, 3.8, 0]);
    expect(added(result([4, 4, 4], null, 5), "light")).toBe(-1);
    expect([timesBare(r, "light"), timesBare(r, "heavy"), timesBare(r, "deny"), timesBare(r, "bundle")])
      .toEqual([4.83, 16.4, null, 1.73]);
    expect(timesBare(result([4, 4, 4], null, 5), "light")).toBe(0.8);
  });

  test("at the limit passes, over it fails, and names what is over", () => {
    expect(verdict(result([25, 50, 25], { ms: 1000, dropped: true }))).toEqual({ ok: true, over: [] });
    expect(verdict(result([25.1, 12, null]))).toEqual({ ok: false, over: ["light"] });
    expect(verdict(result([12, 50.1, 25.1]))).toEqual({ ok: false, over: ["heavy", "deny"] });
    expect(verdict(result([12, 13, null], { ms: 1010, dropped: false }))).toEqual({ ok: false, over: ["cold"] });
  });

  test("a slower host moves every limit with it: the absolute median is never the gate", () => {
    // The recording host, 2026-12-05, two runs a minute apart: the same code, the host at half speed.
    expect(verdict(result([45.9, 94, 51], null, 13.5))).toEqual({ ok: true, over: [] });
    expect(verdict(result([103.5, 181.8, 113.7], null, 29.4))).toEqual({ ok: true, over: [] });
  });

  test("twice the entry's cost fails", () => {
    // The recording host, run 2 of 2026-12-05: bare 21.7, the bundle 63.6, so the entry
    // costs 41.9 ms over a bare start. Once more of it on every hook line:
    const entry = 63.6 - 21.7;
    const now = result([84, 167.3, 93.9], null, 21.7);
    expect(verdict(now)).toEqual({ ok: true, over: [] });
    const twice = result([84 + entry, 167.3 + entry, 93.9 + entry], null, 21.7);
    expect(verdict(twice)).toEqual({ ok: false, over: ["light", "deny"] });
  });

  test("the bundle and the bare Bun alone are never the gate, a series not measured neither", () => {
    const r = result([12, 13, null]);
    (r.series[3] as Series).stats = { min: 90, median: 99, p90: 99, max: 99 };
    expect(verdict(r)).toEqual({ ok: true, over: [] });
    expect(verdict(result([12, 13, 14], null, 400))).toEqual({ ok: true, over: [] });
  });

  test("one line", () => {
    expect(verdictLine(result([12.6, 14, null]))).toBe(
      "verdict: PASS on testhost: times a bare Bun start (median 5.0 ms, N=30): light 2.52x (limit 5x), " +
      "heavy 2.80x (limit 10x); cold not measured");
    expect(verdictLine(result([31, 14, 15.5], { ms: 1200, dropped: true }))).toBe(
      "verdict: FAIL on testhost: times a bare Bun start (median 5.0 ms, N=30): light 6.20x (limit 5x), " +
      "heavy 2.80x (limit 10x), deny 3.10x (limit 5x); " +
      "cold 1200 ms (limit 1000 ms, page cache dropped by this run); over: light, cold");
    expect(verdictLine(result([12, 14, null], { ms: 20, dropped: false }))).toEndWith("cold 20 ms (limit 1000 ms, cache as found)");
  });
});

describe("the report", () => {
  test("json: one object, one line, the absolute figures, what each series adds and its multiple of bare", () => {
    const line = jsonLine(result([12.6, 14, null], { ms: 420, dropped: true }));
    expect(line.endsWith("\n") && line.indexOf("\n") === line.length - 1).toBe(true);
    expect(JSON.parse(line)).toEqual({
      tool: "loadguard-latency", host: "testhost", bun: PIN, binary: "/g/runtimes/bun/1/linux-x64/bin/bun", n: 30, unit: "ms",
      series: {
        light: { min: 11.6, median: 12.6, p90: 13.6, max: 14.6, added: 7.6, times_bare: 2.52, answer: "pass" },
        heavy: { min: 13, median: 14, p90: 15, max: 16, added: 9, times_bare: 2.8, answer: "pass" },
        deny: { skipped: "no deny to force here" },
        bundle: { min: 8, median: 9, p90: 10, max: 11, added: 4, times_bare: 1.8, answer: "pass" },
        bare: { min: 4, median: 5, p90: 6, max: 7, answer: "pass" },
      },
      starter: 3.5, cold: { ms: 420, dropped: true },
      limits: { times_bare: { light: 5, heavy: 10, deny: 5 }, cold: 1000 }, verdict: "pass", over: [],
    });
    const failed = JSON.parse(jsonLine(result([26, 14, 15]))) as Record<string, unknown>;
    expect([failed["verdict"], failed["over"], failed["cold"]]).toEqual(["fail", ["light"], null]);
  });

  test("text: the table and the verdict as the last line", () => {
    const r = result([12.6, 14, null], { ms: 420, dropped: false });
    expect(textReport(r)).toBe([
      `loadguard latency on testhost: Bun ${PIN}, /g/runtimes/bun/1/linux-x64/bin/bun`,
      "N=30 per series after one unmeasured call, serial, ms; added: the median minus the bare Bun's, x bare: over it",
      "series                       min  median     p90     max   added  x bare  answer",
      "hook line, light            11.6    12.6    13.6    14.6     7.6    2.52  pass (x)",
      "hook line, heavy            13.0    14.0    15.0    16.0     9.0    2.80  pass (x)",
      "hook line, forced deny  not measured: no deny to force here",
      "bundle on Bun, light         8.0     9.0    10.0    11.0     4.0    1.80  pass (x)",
      "bare Bun, empty script       4.0     5.0     6.0     7.0                  pass (x)",
      "sh and starter: 3.5 ms (median light minus median bundle)",
      "cold first call: 420 ms, 10 ms steps (cache as found)",
      verdictLine(r),
      "",
    ].join("\n"));
  });
});

// --- ts/latency.sh ---------------------------------------------------------------

const HOME = join(tempDir(), "home");
mkdirSync(HOME);

/** A GETTY_HOME; with `ready`, the slot the starter looks for, this run's Bun in it. */
function gettyHome(ready: boolean): string {
  const getty = join(tempDir(), "getty");
  mkdirSync(getty);
  if (!ready) return getty;
  const found = findSlot({ GETTY_HOME: getty });
  if ("error" in found) throw new Error(found.error);
  mkdirSync(join(found.slot, "bin"), { recursive: true });
  symlinkSync(process.execPath, join(found.slot, "bin", "bun"));
  writeFileSync(join(found.slot, "receipt.json"), `{\n  "version": "${PIN}",\n  "target": "${found.target}",\n  "by": "ts/test/latency.test.ts"\n}\n`);
  return getty;
}

const READY = gettyHome(true);

/** The script with GETTY_HOME = getty; null: unset, the store is $HOME/.getty. */
function script(args: string[], getty: string | null, extra: Record<string, string> = {}, path = SCRIPT): Run {
  const env: Record<string, string> = {
    PATH: "/usr/bin:/bin", HOME, XDG_STATE_HOME: "/nonexistent/loadguard-state", LOADGUARD_LEARN: "0",
    LOADGUARD_LATENCY_PSI: join(CALM, PSI), ...(getty === null ? {} : { GETTY_HOME: getty }), ...extra,
  };
  const proc = Bun.spawnSync(["/bin/sh", path, ...args], { stdin: "ignore", env, cwd: HOME, timeout: 60000 });
  return { rc: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

interface Line {
  host: string;
  binary: string;
  n: number;
  series: Record<string, { median?: number; added?: number; times_bare?: number; answer?: string; skipped?: string }>;
  cold: { ms: number; dropped: boolean } | null;
  verdict: string;
  over: string[];
}

/** The one JSON line of a run that measured; its exit code is the verdict's. */
function measured(r: Run): Line {
  expect(r.stdout.endsWith("\n") && r.stdout.indexOf("\n") === r.stdout.length - 1).toBe(true);
  const line = JSON.parse(r.stdout) as Line;
  expect(r.rc).toBe(line.verdict === "pass" ? 0 : 3);
  expect(line.over.length === 0).toBe(line.verdict === "pass");
  return line;
}

describe("ts/latency.sh", () => {
  // 20 s for every test here that starts Bun, the starter or a hook line, even
  // once: one start can pass bun's 5 s default under host load (k44). The usage
  // test keeps the default: the script ends before it starts any of them.
  test("words it does not know, and combinations that make no sense: usage, exit 2, before anything runs", () => {
    for (const args of [["x"], ["0"], ["1001"], ["007"], ["12345"], ["3.5"], ["-n"], ["--json"], [""], ["drop"], ["5", "drop", "json"]])
      expect(script(args, READY)).toEqual({ rc: 2, stdout: "", stderr: USAGE_SH });
    const both = script(["install", "cold"], READY);
    expect([both.rc, both.stdout]).toEqual([2, ""]);
    expect(both.stderr).toContain("install and cold do not go together");
  });

  test("the cold line is the hook line", () => {
    const line = (JSON.parse(readFileSync(join(ROOT, "hooks", "hooks.json"), "utf8")) as
      { hooks: { PreToolUse: { hooks: { command: string }[] }[] } }).hooks.PreToolUse[0]!.hooks[0]!.command;
    expect(readFileSync(SCRIPT, "utf8")).toContain(`\nhook_line='${line}'\n`);
    expect(hookLine(ROOT)).toBe(line.replaceAll("${CLAUDE_PLUGIN_ROOT}", ROOT));
    expect(readFileSync(SCRIPT, "utf8")).toContain(`drop_command="${DROP}"\n`);
  });

  test("the bare Bun and the bundle start as the starter starts an entry, the bare one on an empty file", () => {
    expect(BUN_FLAGS).toEqual(["--no-install", "--config=/dev/null", "--no-env-file"]);
    expect(readFileSync(join(ROOT, "bootstrap", "getty-bun.sh"), "utf8"))
      .toContain(`\nexec "$slot/bin/bun" ${BUN_FLAGS.join(" ")} "$root/$entry" "$@"\n`);
    // Not a byte, not even the bundles' `// @bun`: Bun 1.4.5 starts a file
    // holding only that line 8 to 15 ms faster on the recording host than an empty file
    // or any one statement, a start no entry gets.
    expect(BARE).toEqual(["t", "fixtures", "bare.js"]);
    expect(readFileSync(join(ROOT, ...BARE), "utf8")).toBe("");
    expect(readFileSync(SCRIPT, "utf8")).toContain(' "$root/t/fixtures/bare.js" ');
  });

  test("a store without the slot: exit 2, the store named, nothing installed", () => {
    const getty = gettyHome(false);
    const r = script(["3", "json"], getty);
    expect([r.rc, r.stdout]).toEqual([2, ""]);
    expect(r.stderr).toStartWith(`loadguard latency: store ${getty} (GETTY_HOME) has no Bun slot (`);
    expect(r.stderr).toContain("Pass install to download the pinned Bun into it");
    expect(readdirSync(getty)).toEqual([]);
    // Without GETTY_HOME it is the user's store, and that is said.
    const user = script(["3"], null, { HOME: getty });
    expect([user.rc, user.stdout]).toEqual([2, ""]);
    expect(user.stderr).toStartWith(`loadguard latency: store ${getty}/.getty (GETTY_HOME unset: the user's store) has no Bun slot (`);
    expect(readdirSync(getty)).toEqual([]);
    // A starter that fails says so itself: exit 1.
    const bad = script(["3"], "relative");
    expect([bad.rc, bad.stdout]).toEqual([1, ""]);
    expect(bad.stderr).toMatch(/^getty-bun: GETTY_HOME must be an absolute path[^\n]+\n$/);
  }, 20_000);

  test("a slot that does not match the pin: exit 2, nothing measured", () => {
    const getty = gettyHome(true);
    const found = findSlot({ GETTY_HOME: getty });
    if ("error" in found) throw new Error(found.error);
    writeFileSync(join(found.slot, "receipt.json"), "{}\n");
    const r = script(["3"], getty);
    expect([r.rc, r.stdout]).toEqual([2, ""]);
    expect(r.stderr).toContain("the slot is not usable (");
  }, 20_000);

  test("memory under pressure: refused before the slot is looked at, measured with force", () => {
    const thrash = { LOADGUARD_LATENCY_PSI: join(THRASH, PSI) };
    expect(script(["2", "json"], READY, thrash)).toEqual({
      rc: 2, stdout: "",
      stderr: "loadguard latency: memory pressure some avg10=63.49 % (limit 10 %): this would measure the thrash and add to it; wait, or pass force\n",
    });
    const forced = script(["2", "json", "force"], READY, thrash);
    expect(forced.stderr).toStartWith("loadguard latency: memory pressure some avg10=63.49 %, measuring because of force\n");
    expect(measured(forced).n).toBe(2);
    // A host without PSI is measured, and told so.
    const none = script(["1", "json"], READY, { LOADGUARD_LATENCY_PSI: "/nonexistent/pressure" });
    expect(none.stderr).toStartWith("loadguard latency: no memory pressure figure in /nonexistent/pressure, measuring without that check\n");
    expect(measured(none).n).toBe(1);
    // Subprocess-heavy: alone 1.6-2.9 s, over bun's 5 s default under host load.
  }, 20_000);

  test("a ready slot: one JSON line, every series answered as a working hook does", () => {
    const r = script(["json", "3"], READY);
    expect(r.stderr).toBe(`loadguard latency: store ${READY} (GETTY_HOME), slot ready, nothing installed\n`);
    const line = measured(r);
    // The made-up slot's bin/bun is a link to this run's Bun.
    expect([line.n, line.binary, line.cold]).toEqual([3, process.execPath, null]);
    expect(Object.keys(line.series)).toEqual(["light", "heavy", "deny", "bundle", "bare"]);
    expect([line.series["light"]!.answer, line.series["bundle"]!.answer, line.series["bare"]!.answer]).toEqual(["pass", "pass", "pass"]);
    expect([line.series["bare"]!.added, line.series["bare"]!.times_bare]).toEqual([undefined, undefined]);
    expect(line.series["light"]!.times_bare).toBe(Math.round(line.series["light"]!.median! / line.series["bare"]!.median! * 100) / 100);
    expect(line.series["light"]!.added).toBe(Math.round((line.series["light"]!.median! - line.series["bare"]!.median!) * 10) / 10);
    expect(["pass", "deny"]).toContain(line.series["heavy"]!.answer!);
    // The live host decides whether a deny can be forced without load.
    const deny = line.series["deny"]!;
    if (deny.skipped === undefined) expect(deny.answer).toBe("deny");
    else expect(deny.skipped).toStartWith("no deny to force here: ");
    for (const s of Object.values(line.series)) if (s.skipped === undefined) expect(s.median).toBeGreaterThan(0);
  }, 20_000);

  test("the table by default, 30 calls unless N is given, the verdict as the last line", () => {
    const r = script(["2"], READY);
    expect([0, 3]).toContain(r.rc!);
    const lines = r.stdout.split("\n");
    expect(lines[1]).toBe("N=2 per series after one unmeasured call, serial, ms; added: the median minus the bare Bun's, x bare: over it");
    expect(lines.at(-2)).toMatch(r.rc === 0 ? /^verdict: PASS on / : /^verdict: FAIL on .*; over: /);
    expect(readFileSync(SCRIPT, "utf8")).toContain("\nn=30 format=text ");
  }, 20_000);

  test("cold without drop: the command to run first, one first call timed with the cache as found; never on tmpfs", () => {
    const r = script(["1", "json", "cold"], READY);
    const found = findSlot({ GETTY_HOME: READY });
    if ("error" in found) throw new Error(found.error);
    const fs = Bun.spawnSync(["df", "-P", "--", found.slot]).stdout.toString().split("\n")[1]!.split(/\s+/)[0];
    if (fs === "tmpfs") {
      expect([r.rc, r.stdout]).toEqual([2, ""]);
      expect(r.stderr).toContain(`cold: the slot ${found.slot} is on tmpfs`);
      return;
    }
    expect(r.stderr).toContain(`For a cold figure run first, as root: ${DROP}\n`);
    const cold = measured(r).cold!;
    expect(cold.dropped).toBe(false);
    expect(cold.ms % 10).toBe(0);
  }, 20_000);

  // As root this would drop the page cache of the host the tests run on.
  test.skipIf(process.getuid?.() === 0)("cold drop without root: refused with the command, nothing dropped, nothing measured", () => {
    const r = script(["1", "cold", "drop"], READY);
    expect([r.rc, r.stdout]).toEqual([2, ""]);
    expect(r.stderr).toEndWith(`cold drop needs root. Run this yourself, then this script with cold (without drop): sudo sh -c '${DROP}'\n`);
  }, 20_000);

  test("a hook line that gives up is not taken for a fast hook", () => {
    // A checkout without dist/hook.js: the line ends with exit 0 and no
    // stdout, like a light pass, but with a line on stderr.
    const root = join(tempDir(), "plugin");
    mkdirSync(join(root, "dist"), { recursive: true });
    for (const part of ["bootstrap", "hooks", "t"]) symlinkSync(join(ROOT, part), join(root, part));
    const env = { PATH: "/usr/bin:/bin", HOME, GETTY_HOME: READY, XDG_STATE_HOME: "/nonexistent/loadguard-state" };
    const r = main(["2", "json", "none", "as-found"], root, process.execPath, env);
    expect([r.rc, r.stdout]).toEqual([2, ""]);
    expect(r.stderr).toStartWith("loadguard latency: not measured: light: exit 0, stderr ");
    // And the script itself asks for the whole checkout first.
    mkdirSync(join(root, "ts"));
    symlinkSync(SCRIPT, join(root, "ts", "latency.sh"));
    const whole = script(["2"], READY, {}, join(root, "ts", "latency.sh"));
    expect([whole.rc, whole.stdout]).toEqual([2, ""]);
    expect(whole.stderr).toBe(`loadguard latency: ${root}/dist/hook.js is missing: this needs the whole checkout\n`);
  }, 20_000);
});
