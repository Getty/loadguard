// The latency measurement behind ts/latency.sh (k25): the PreToolUse line of
// hooks/hooks.json as a host runs it, one call at a time, against the
// recorded payload, and a bare Bun start beside it; statistics, the verdict
// against the release limits and the report. Nothing here produces load:
// every call is one short process, the next starts when it has ended.
import { readFileSync } from "node:fs";
import { join } from "node:path";

/**
 * The release limits (L3, Getty 2026-12-05): warm, a hook-line series' median
 * as a multiple of the median of `bare`, measured interleaved; cold, one
 * first call, absolute. The hook line is measured as a host runs it, sh and
 * the starter included. A multiple, not a fixed time: the Bun start is the
 * host's, and on the recording host its speed swings by a factor of two from one
 * run to the next, the hook line with it.
 */
export const LIMITS = { timesBare: { light: 5, heavy: 10, deny: 5 }, coldMs: 1000 } as const;

/** The series the verdict holds against LIMITS.timesBare, in report order. */
const GATED = ["light", "heavy", "deny"] as const;

/** Bun's flags as the starter starts an entry (its last line, "exec"): the bundle and the bare series. */
export const BUN_FLAGS = ["--no-install", "--config=/dev/null", "--no-env-file"] as const;

/**
 * The bare series' script under the checkout: an empty file. Not even the
 * bundles' `// @bun`: Bun 1.4.5 starts a file holding only that line 8 to
 * 15 ms faster on the recording host than an empty file or any one statement, a start no
 * entry gets.
 */
export const BARE = ["t", "fixtures", "bare.js"] as const;

export const USAGE = "usage: latency.js <n 1..1000> text|json none|<cold ms> as-found|dropped\n";

export interface Args {
  n: number;
  json: boolean;
  /** ms of the one cold call ts/latency.sh timed before any Bun ran; null: none */
  coldMs: number | null;
  /** the script dropped the page cache itself before that call */
  dropped: boolean;
}

/** The four words ts/latency.sh passes; null: usage. */
export function parseArgs(argv: string[]): Args | null {
  if (argv.length !== 4) return null;
  const [n, format, cold, how] = argv as [string, string, string, string];
  if (!/^[1-9][0-9]{0,3}$/.test(n) || Number(n) > 1000) return null;
  if (format !== "text" && format !== "json") return null;
  if (cold !== "none" && !/^(0|[1-9][0-9]{0,6})$/.test(cold)) return null;
  if (how !== "as-found" && how !== "dropped") return null;
  if (cold === "none" && how === "dropped") return null;
  return { n: Number(n), json: format === "json", coldMs: cold === "none" ? null : Number(cold), dropped: how === "dropped" };
}

export interface Stats {
  min: number;
  median: number;
  p90: number;
  max: number;
}

function round(ms: number): number {
  return Math.round(ms * 10) / 10;
}

/**
 * Of at least one duration in ms, to 0.1 ms. Median: the middle value, of
 * an even count the mean of the two; p90: nearest rank, the smallest value
 * with 90 % of the calls at or below it.
 */
export function stats(ms: number[]): Stats {
  const s = [...ms].sort((a, b) => a - b), n = s.length;
  const at = (i: number): number => s[i] as number;
  const median = n % 2 === 1 ? at((n - 1) / 2) : (at(n / 2 - 1) + at(n / 2)) / 2;
  return { min: round(at(0)), median: round(median), p90: round(at(Math.ceil(0.9 * n) - 1)), max: round(at(n - 1)) };
}

export type Answer = "pass" | "deny";

export interface Series {
  /**
   * light, heavy, deny: the hook line; bundle: dist/hook.js on the slot's Bun,
   * no starter; bare: an empty file on the slot's Bun, the baseline
   */
  name: "light" | "heavy" | "deny" | "bundle" | "bare";
  what: string;
  /** null: not measured, `why` says it */
  stats: Stats | null;
  answer: Answer | "mixed" | null;
  why?: string;
}

export interface Result {
  host: string;
  bun: string;
  /** the Bun that ran the calls: the slot's bin/bun */
  binary: string;
  n: number;
  series: Series[];
  /** median of light minus median of bundle: sh and the starter */
  starterMs: number;
  cold: { ms: number; dropped: boolean } | null;
}

export interface Verdict {
  ok: boolean;
  /** what is over its limit: series names, "cold" */
  over: string[];
}

function medianOf(r: Result, name: Series["name"]): number | null {
  return r.series.find((s) => s.name === name)?.stats?.median ?? null;
}

/** A series' median minus the bare Bun's, to 0.1 ms; null: either not measured. */
export function added(r: Result, name: Series["name"]): number | null {
  const m = medianOf(r, name), bare = medianOf(r, "bare");
  return m === null || bare === null ? null : round(m - bare);
}

/** A series' median over the bare Bun's, to 0.01; null: either not measured, or bare not above 0. */
export function timesBare(r: Result, name: Series["name"]): number | null {
  const m = medianOf(r, name), bare = medianOf(r, "bare");
  return m === null || bare === null || bare <= 0 ? null : Math.round((m / bare) * 100) / 100;
}

/** Every measured hook-line series as a multiple of a bare Bun start against its limit, the cold call against its own. */
export function verdict(r: Result): Verdict {
  const over: string[] = GATED.filter((name) => {
    const t = timesBare(r, name);
    return t !== null && t > LIMITS.timesBare[name];
  });
  if (r.cold !== null && r.cold.ms > LIMITS.coldMs) over.push("cold");
  return { ok: over.length === 0, over };
}

function coldNote(cold: NonNullable<Result["cold"]>): string {
  return cold.dropped ? "page cache dropped by this run" : "cache as found";
}

/** `verdict: PASS …` / `verdict: FAIL …`, no newline. */
export function verdictLine(r: Result): string {
  const v = verdict(r);
  const warm = GATED.flatMap((name) => {
    const t = timesBare(r, name);
    return t === null ? [] : [`${name} ${t.toFixed(2)}x (limit ${LIMITS.timesBare[name]}x)`];
  }).join(", ");
  const bare = medianOf(r, "bare");
  const cold = r.cold === null
    ? "cold not measured"
    : `cold ${r.cold.ms} ms (limit ${LIMITS.coldMs} ms, ${coldNote(r.cold)})`;
  return `verdict: ${v.ok ? "PASS" : "FAIL"} on ${r.host}: times a bare Bun start ` +
    `(median ${bare === null ? "not measured" : `${bare.toFixed(1)} ms`}, N=${r.n}): ${warm}; ${cold}` +
    (v.ok ? "" : `; over: ${v.over.join(", ")}`);
}

/** One JSON object and LF, for a PR or a release note. */
export function jsonLine(r: Result): string {
  const v = verdict(r);
  return JSON.stringify({
    tool: "loadguard-latency", host: r.host, bun: r.bun, binary: r.binary, n: r.n, unit: "ms",
    series: Object.fromEntries(r.series.map((s) =>
      [s.name, s.stats === null
        ? { skipped: s.why ?? "" }
        : { ...s.stats, ...(s.name === "bare" ? {} : { added: added(r, s.name), times_bare: timesBare(r, s.name) }), answer: s.answer }])),
    starter: r.starterMs,
    cold: r.cold,
    limits: { times_bare: LIMITS.timesBare, cold: LIMITS.coldMs },
    verdict: v.ok ? "pass" : "fail",
    over: v.over,
  }) + "\n";
}

const LABELS: Record<Series["name"], string> = {
  light: "hook line, light", heavy: "hook line, heavy", deny: "hook line, forced deny", bundle: "bundle on Bun, light",
  bare: "bare Bun, empty script",
};

/** The table, the derived starter cost, the cold call and the verdict line. */
export function textReport(r: Result): string {
  const pad = (s: string, w: number): string => s.padStart(w);
  const lines = [
    `loadguard latency on ${r.host}: Bun ${r.bun}, ${r.binary}`,
    `N=${r.n} per series after one unmeasured call, serial, ms; added: the median minus the bare Bun's, x bare: over it`,
    `${"series".padEnd(24)}${pad("min", 8)}${pad("median", 8)}${pad("p90", 8)}${pad("max", 8)}${pad("added", 8)}${pad("x bare", 8)}  answer`,
  ];
  for (const s of r.series) {
    const label = LABELS[s.name].padEnd(24);
    const a = s.name === "bare" ? null : added(r, s.name), t = s.name === "bare" ? null : timesBare(r, s.name);
    lines.push(s.stats === null
      ? `${label}not measured: ${s.why ?? ""}`
      : label + [s.stats.min, s.stats.median, s.stats.p90, s.stats.max].map((x) => pad(x.toFixed(1), 8)).join("") +
        pad(a === null ? "" : a.toFixed(1), 8) + pad(t === null ? "" : t.toFixed(2), 8) + `  ${s.answer ?? ""} (${s.what})`);
  }
  lines.push(`sh and starter: ${r.starterMs.toFixed(1)} ms (median light minus median bundle)`);
  if (r.cold !== null) lines.push(`cold first call: ${r.cold.ms} ms, 10 ms steps (${coldNote(r.cold)})`);
  lines.push(verdictLine(r));
  return lines.join("\n") + "\n";
}

// --- the measurement ------------------------------------------------------------

/** The limits a caller's shell may hold: the pass series run on the defaults. */
const KNOBS = ["LOADGUARD_PSI_FULL", "LOADGUARD_SWAP_USED", "LOADGUARD_HEAVY_SLOTS", "LOADGUARD_THROTTLE"];
/** Both at their floor: a deny wherever 1 % of swap is used or memory full avg10 is at 1 %. */
const FORCED = { LOADGUARD_PSI_FULL: "1", LOADGUARD_SWAP_USED: "1" };
const HEAVY = "make test";

export class Unmeasurable extends Error {}

interface Call {
  name: Series["name"];
  what: string;
  argv: string[];
  stdin: Uint8Array;
  env: Record<string, string>;
  /** the answers this series may give */
  allowed: Answer[];
}

/** The PreToolUse line of hooks/hooks.json with the root in its text, as Claude Code runs it. */
export function hookLine(root: string): string {
  const doc = JSON.parse(readFileSync(join(root, "hooks", "hooks.json"), "utf8")) as
    { hooks: { PreToolUse: { hooks: { command: string }[] }[] } };
  const command = doc.hooks.PreToolUse[0]?.hooks[0]?.command;
  if (command === undefined) throw new Unmeasurable("hooks/hooks.json has no PreToolUse command");
  return command.replaceAll("${CLAUDE_PLUGIN_ROOT}", root);
}

function once(c: Call): { ms: number; answer: Answer } {
  const t0 = Bun.nanoseconds();
  const p = Bun.spawnSync(c.argv, { stdin: c.stdin, env: c.env, stdout: "pipe", stderr: "pipe" });
  const ms = (Bun.nanoseconds() - t0) / 1e6;
  const out = p.stdout.toString(), err = p.stderr.toString();
  // The line ends in `|| exit 0` and a light command prints nothing: only
  // an empty stderr tells a hook that ran from a starter that gave up.
  if (p.exitCode !== 0 || err !== "")
    throw new Unmeasurable(`${c.name}: exit ${p.exitCode}, stderr ${JSON.stringify(err.slice(0, 300))}`);
  const answer: Answer | null = out === "" ? "pass" : out.includes('"permissionDecision":"deny"') ? "deny" : null;
  if (answer === null || !c.allowed.includes(answer))
    throw new Unmeasurable(`${c.name}: unexpected answer ${JSON.stringify(out.slice(0, 300))}`);
  return { ms, answer };
}

/**
 * n calls of every series, interleaved (light, heavy, deny, bundle, bare,
 * light, …) so a drift of the host hits all alike, after one unmeasured call
 * each.
 * `bun` is the slot's Bun, `root` the plugin checkout.
 */
export function measure(root: string, bun: string, n: number, environ: Record<string, string | undefined>): Series[] {
  const env: Record<string, string> = {};
  for (const [k, v] of Object.entries(environ)) if (v !== undefined && !KNOBS.includes(k)) env[k] = v;
  env["CLAUDE_PLUGIN_ROOT"] = root;
  const light = readFileSync(join(root, "t", "fixtures", "bash-plain.json"));
  const doc = JSON.parse(light.toString("utf8")) as { tool_input: { command: string } };
  const lightCommand = doc.tool_input.command;
  doc.tool_input.command = HEAVY;
  const heavy = new TextEncoder().encode(JSON.stringify(doc));
  const line = ["/bin/sh", "-c", hookLine(root)];
  const calls: Call[] = [
    { name: "light", what: lightCommand, argv: line, stdin: light, env, allowed: ["pass"] },
    { name: "heavy", what: `${HEAVY}, this host's limits`, argv: line, stdin: heavy, env, allowed: ["pass", "deny"] },
    { name: "deny", what: `${HEAVY}, both limits at 1 %`, argv: line, stdin: heavy, env: { ...env, ...FORCED }, allowed: ["pass", "deny"] },
    { name: "bundle", what: lightCommand, stdin: light, env, allowed: ["pass"],
      argv: [bun, ...BUN_FLAGS, join(root, "dist", "hook.js"), "claude-code"] },
    { name: "bare", what: "empty file, the starter's flags", stdin: light, env, allowed: ["pass"],
      argv: [bun, ...BUN_FLAGS, join(root, ...BARE)] },
  ];
  const series = new Map<Call, { ms: number[]; answers: Set<Answer> }>();
  const skipped: Series[] = [];
  for (const c of calls) {
    const warmUp = once(c);
    if (c.name === "deny" && warmUp.answer !== "deny") {
      skipped.push({ name: c.name, what: c.what, stats: null, answer: null,
        why: "no deny to force here: the limits' floor is 1 %, and this host has neither 1 % of its swap used nor memory full avg10 at 1 %" });
      continue;
    }
    series.set(c, { ms: [], answers: new Set() });
  }
  for (let i = 0; i < n; i++) {
    for (const [c, s] of series) {
      const r = once(c);
      s.ms.push(r.ms);
      s.answers.add(r.answer);
    }
  }
  return calls.map((c): Series => {
    const s = series.get(c);
    if (s === undefined) return skipped.find((x) => x.name === c.name) as Series;
    return { name: c.name, what: c.what, stats: stats(s.ms), answer: s.answers.size === 1 ? [...s.answers][0] as Answer : "mixed" };
  });
}

export interface Outcome {
  rc: number;
  stdout: string;
  stderr: string;
}

function hostname(): string {
  try {
    return readFileSync("/proc/sys/kernel/hostname", "utf8").trim();
  } catch {
    return "unknown";
  }
}

/**
 * The entry: exit 0 within the limits, 3 over one, 2 for usage or a call
 * that did not answer as a working hook does (nothing measured).
 */
export function main(argv: string[], root: string, bun: string, environ: Record<string, string | undefined>): Outcome {
  const args = parseArgs(argv);
  if (args === null) return { rc: 2, stdout: "", stderr: USAGE };
  let series: Series[];
  try {
    series = measure(root, bun, args.n, environ);
  } catch (e) {
    if (!(e instanceof Unmeasurable)) throw e;
    return { rc: 2, stdout: "", stderr: `loadguard latency: not measured: ${e.message}\n` };
  }
  const median = (name: Series["name"]): number => (series.find((s) => s.name === name)?.stats as Stats).median;
  // Every limit is a multiple of it; a clock too coarse to see a Bun start measures nothing.
  if (median("bare") <= 0) return { rc: 2, stdout: "", stderr: "loadguard latency: not measured: bare: a median of 0 ms\n" };
  const result: Result = {
    host: hostname(), bun: Bun.version, binary: bun, n: args.n, series,
    starterMs: round(median("light") - median("bundle")),
    cold: args.coldMs === null ? null : { ms: args.coldMs, dropped: args.dropped },
  };
  return { rc: verdict(result).ok ? 0 : 3, stdout: args.json ? jsonLine(result) : textReport(result), stderr: "" };
}
