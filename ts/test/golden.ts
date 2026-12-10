// The goldens of t/golden/: what the C hook and the Python CLI and
// confinement answered on every call of the parity suites (k19-k22), frozen
// when they were removed (k30). replay() runs one recorded call against the
// bundles in dist/ and throws unless the answer is the recorded one: exit
// code, stdout, stderr, and every file below the call's fixture directories.
// The format and the named differences: t/golden/README.md.
import { chmodSync, closeSync, lstatSync, mkdirSync, mkdtempSync, openSync, readdirSync, readFileSync, readlinkSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { availableParallelism, tmpdir } from "node:os";
import { join } from "node:path";
import { loadLibc } from "../libc.js";
import { lockFile } from "../lock.js";
import { ROOT } from "./helpers.js";

export const GOLDEN = join(ROOT, "t", "golden");

type Chunk = string | { b64: string };
/** Bytes as JSON: text, or pieces of text, base64 and repeated chunks. */
export type Enc = string | (Chunk | { rep: Chunk; n: number })[];

export interface Rec {
  /** the Python test the call came from; none: the same as the line above */
  test?: string;
  /** the bundle in dist/, default driver */
  entry?: string;
  args: string[];
  stdin?: Enc;
  /** stdin is the Bash payload around this command (manifest.bash) */
  bash?: string;
  /** stdin is Codex's recorded PreToolUse payload around this command (manifest.codex) */
  codex?: string;
  /** changes to manifest.env; null removes a variable */
  env?: Record<string, string | null>;
  /** manifest.host_env[...] on top: the variables that host gives a hook */
  host_env?: string;
  /** fixture directories before the call, by token: object ids */
  trees?: Record<string, string>;
  /** the same after the call, where it wrote */
  after?: Record<string, string>;
  /** lock files another process held during the call (a second watcher of the scope) */
  flock?: string[];
  bridge?: "hook-lf" | "hook-refused" | "scope" | "cli-status" | "cli-doctor" | "cli-usage";
  /** a `decide ROOT` call: the same payload through `hook HOST ROOT` too */
  hook?: string;
  hook_refused?: boolean;
  /** the stdin the C hook answered for, where bytes follow the JSON object */
  oracle_stdin?: Enc;
  lines?: string[];
  rc?: number;
  stdout?: Enc;
  /** stdout is the deny around this reason (manifest.deny) */
  deny?: string;
  /** stdout is the context of [event, line] (manifest.context) */
  context?: [string, string];
  stderr?: Enc;
}

interface Node {
  id: string;
  f?: Enc;
  l?: Enc;
  d?: Record<string, string>;
  p?: string;
  mode?: string;
}

interface Manifest {
  nproc: number;
  env: Record<string, string>;
  host_env: Record<string, Record<string, string>>;
  bash: [string, string];
  codex: [string, string];
  deny: [string, string];
  context: [string, string, string];
  records: Record<string, number>;
}

export interface Result {
  rc: number | null;
  stdout: Buffer;
  stderr: Buffer;
}

export type Runner = (entry: string, args: string[], stdin: Buffer, env: Record<string, string>) => Promise<Result>;

function jsonl<T>(name: string): T[] {
  return readFileSync(join(GOLDEN, name), "utf8").split("\n").filter((l) => l !== "").map((l) => JSON.parse(l) as T);
}

export const manifest = JSON.parse(readFileSync(join(GOLDEN, "manifest.json"), "utf8")) as Manifest;
const objects = new Map(jsonl<Node>("objects.jsonl").map((o) => [o.id, o]));

/** The calls of one class, each with its test's name. */
export function load(cls: string): Rec[] {
  let name = "";
  return jsonl<Rec>(cls + ".jsonl").map((rec) => {
    name = rec.test ?? name;
    return { ...rec, test: name };
  });
}

export function goldenFiles(): string[] {
  return readdirSync(GOLDEN).filter((f) => f.endsWith(".jsonl") && f !== "objects.jsonl").map((f) => f.slice(0, -6)).sort();
}

// --- bytes and tokens ---------------------------------------------------------

function chunk(c: Chunk): Buffer {
  return typeof c === "string" ? Buffer.from(c, "utf8") : Buffer.from(c.b64, "base64");
}

export function decode(e: Enc | undefined): Buffer {
  if (e === undefined) return Buffer.alloc(0);
  if (typeof e === "string") return Buffer.from(e, "utf8");
  return Buffer.concat(e.map((s) => {
    if (typeof s === "object" && "rep" in s) {
      const unit = chunk(s.rep);
      return Buffer.alloc(unit.length * s.n, unit);
    }
    return chunk(s);
  }));
}

const UID = process.getuid?.() ?? -1;
const USER = loadLibc()?.userName(UID) ?? process.env["USER"] ?? "";
const UMASK = process.umask();
/** The user of the recording run, the name of the linger file in the CliDoctor trees (their stdout says @USER@). */
const RECORDED_USER = "recorder";

/** Where the tokens of one call point: @T<n>@ a fresh directory each (removed after the call), @REPO@, @UID@, @USER@. */
class Places {
  private dirs = new Map<string, string>();

  dir(token: string): string {
    let d = this.dirs.get(token);
    if (d === undefined) this.dirs.set(token, d = mkdtempSync(join(tmpdir(), "loadguard-bun-")));
    return d;
  }

  remove(): void {
    for (const d of this.dirs.values()) rmSync(d, { recursive: true, force: true });
  }

  bytes(b: Buffer): Buffer {
    const latin1 = (s: string): string => Buffer.from(s, "utf8").toString("latin1");
    return Buffer.from(b.toString("latin1").replace(/@(T\d+|REPO|UID|USER)@/g, (_m, k: string) =>
      latin1(k === "REPO" ? ROOT : k === "UID" ? String(UID) : k === "USER" ? USER : this.dir(k))), "latin1");
  }

  text(s: string): string {
    return this.bytes(Buffer.from(s, "utf8")).toString("utf8");
  }
}

// --- fixture directories ------------------------------------------------------

interface Entry {
  kind: "d" | "f" | "l" | "p";
  mode: number;
  /** the mode is the creating process's choice (nothing the golden names) */
  plain: boolean;
  data: Buffer;
  id: string;
}

function node(id: string): Node {
  const o = objects.get(id);
  if (o === undefined) throw new Error(`t/golden/objects.jsonl has no object ${id}`);
  return o;
}

/** The recorded modes are those of a umask 002 run: what this run's umask makes of them. */
function modeOf(o: Node, dir: boolean): number {
  const recorded = o.mode !== undefined ? parseInt(o.mode, 8) : dir ? 0o777 : 0o666;
  return recorded & ~UMASK;
}

function expected(id: string, rel: string, places: Places, out: Map<string, Entry>): void {
  const o = node(id);
  if (o.d !== undefined) {
    if (rel !== "") out.set(rel, { kind: "d", mode: modeOf(o, true), plain: o.mode === undefined, data: Buffer.alloc(0), id });
    for (const [recorded, child] of Object.entries(o.d)) {
      // The recording host's user owns the linger file of its trees: here it is this run's user.
      const name = rel.endsWith("var/lib/systemd/linger") && recorded === RECORDED_USER && USER !== "" ? USER : recorded;
      expected(child, rel === "" ? name : rel + "/" + name, places, out);
    }
  } else if (o.l !== undefined) {
    out.set(rel, { kind: "l", mode: 0, plain: true, data: places.bytes(decode(o.l)), id });
  } else if (o.p !== undefined) {
    out.set(rel, { kind: "p", mode: parseInt(o.p, 8), plain: false, data: Buffer.alloc(0), id });
  } else {
    out.set(rel, { kind: "f", mode: modeOf(o, false), plain: o.mode === undefined, data: places.bytes(decode(o.f)), id });
  }
}

function materialise(top: string, tree: Map<string, Entry>): void {
  const late: [string, number][] = [];
  for (const [rel, e] of tree) {
    const path = join(top, rel);
    if (e.kind === "d") {
      mkdirSync(path);
      if (!e.plain) late.push([path, e.mode]);
    } else if (e.kind === "l") {
      symlinkSync(e.data, path);
    } else if (e.kind === "p") {
      if (Bun.spawnSync(["mkfifo", path]).exitCode !== 0) throw new Error(`mkfifo ${path}`);
    } else {
      writeFileSync(path, e.data);
      if (!e.plain) chmodSync(path, e.mode);
    }
  }
  for (const [path, mode] of late.reverse()) chmodSync(path, mode);
}

function actual(top: string, rel: string, out: Map<string, Entry>): void {
  for (const name of readdirSync(join(top, rel)).sort()) {
    const r = rel === "" ? name : rel + "/" + name, path = join(top, r);
    const st = lstatSync(path), mode = st.mode & 0o7777;
    const e: Entry = { kind: "f", mode, plain: false, data: Buffer.alloc(0), id: "" };
    if (st.isSymbolicLink()) {
      e.kind = "l";
      e.data = readlinkSync(path, { encoding: "buffer" });
    } else if (st.isDirectory()) {
      e.kind = "d";
    } else if (st.isFIFO()) {
      e.kind = "p";
    } else if (st.isFile()) {
      if ((mode & 0o400) === 0) chmodSync(path, 0o600);
      e.data = readFileSync(path);
      if ((mode & 0o400) === 0) chmodSync(path, mode);
    } else {
      throw new Error(`neither file, directory, link nor FIFO: ${path}`);
    }
    out.set(r, e);
    if (e.kind === "d") actual(top, r, out);
  }
}

function show(b: Buffer | string | undefined): string {
  if (b === undefined) return "(nothing)";
  const s = JSON.stringify(typeof b === "string" ? b : b.toString("latin1"));
  return s.length > 3000 ? s.slice(0, 3000) + `… (${s.length} characters)` : s;
}

/** The files below one fixture directory against the golden's; modes only of what the call wrote. */
function sameFiles(token: string, top: string, before: Map<string, Entry>, want: Map<string, Entry>): string | null {
  const got = new Map<string, Entry>();
  actual(top, "", got);
  for (const rel of new Set([...want.keys(), ...got.keys()])) {
    const w = want.get(rel), g = got.get(rel);
    if (w === undefined || g === undefined)
      return `@${token}@/${rel}: ${w === undefined ? "not in the golden, left behind by dist/" : "in the golden, missing after dist/"}`;
    if (w.kind !== g.kind) return `@${token}@/${rel}: golden ${w.kind}, dist/ ${g.kind}`;
    if (!w.data.equals(g.data)) return `@${token}@/${rel}:\n    golden: ${show(w.data)}\n    dist/:  ${show(g.data)}`;
    const written = before.get(rel)?.id !== w.id;
    if (written && w.kind !== "l" && w.mode !== g.mode)
      return `@${token}@/${rel}: golden mode ${w.mode.toString(8)}, dist/ ${g.mode.toString(8)}`;
  }
  return null;
}

// --- the named differences ----------------------------------------------------

const REFUSED = /^agent-bun-runtime: HOOK_INPUT_INVALID: [^\n]+\n$/;

/** The payload if a host could have sent it: a JSON object with a string hook_event_name. */
export function hostPayload(stdin: Buffer): Record<string, unknown> | null {
  try {
    const doc: unknown = JSON.parse(new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(stdin));
    if (typeof doc === "object" && doc !== null && !Array.isArray(doc) &&
      typeof (doc as Record<string, unknown>)["hook_event_name"] === "string") return doc as Record<string, unknown>;
  } catch { /* not JSON, not UTF-8 */ }
  return null;
}

/**
 * The TS hook entry against what the C hook answered. Bridged, and nothing
 * else:
 * 1. the LF after the JSON (the SDK's codecs write it, the C hook did not);
 *    silence stays silence;
 * 2. a payload no host sends: the SDK refuses it (exit 0, nothing on stdout,
 *    its one line on stderr), whatever the C hook made of it.
 * A third is in the golden itself (oracle_stdin): the SDK stops at the end of
 * the JSON object, so there the C hook's answer is the one for the object alone.
 */
export function compareHook(c: Result, ts: Result, stdin: Buffer): "same" | "refused" {
  const want = c.stdout.length > 0 ? Buffer.concat([c.stdout, Buffer.from("\n")]) : c.stdout;
  if (ts.rc === c.rc && ts.stdout.equals(want) && ts.stderr.equals(c.stderr)) return "same";
  if (hostPayload(stdin) === null && ts.rc === 0 && ts.stdout.length === 0 && REFUSED.test(ts.stderr.toString("latin1")))
    return "refused";
  throw new Error(`the TS hook differs from the C hook\n  stdin: ${show(stdin)}\n` +
    `  C:  rc=${c.rc} stdout=${show(c.stdout)} stderr=${show(c.stderr)}\n` +
    `  TS: rc=${ts.rc} stdout=${show(ts.stdout)} stderr=${show(ts.stderr)}`);
}

/** stdin up to the end of its first JSON object, if only blanks precede and something follows it. */
function oneObject(stdin: Buffer, upTo: Buffer): boolean {
  if (upTo.length >= stdin.length || !stdin.subarray(0, upTo.length).equals(upTo)) return false;
  try {
    const doc: unknown = JSON.parse(upTo.toString("utf8"));
    return typeof doc === "object" && doc !== null && !Array.isArray(doc) &&
      stdin.subarray(upTo.length).toString("latin1").trim() !== "";
  } catch {
    return false;
  }
}

/** [(title, rows)] of a doctor output. */
export function sectionsOf(text: string): [string, string[]][] {
  const lines = text.split("\n");
  if (lines[0] !== "loadguard doctor" || lines[lines.length - 1] !== "") throw new Error(`not a doctor output: ${show(text)}`);
  const out: [string, string[]][] = [];
  for (const line of lines.slice(1, -2)) {
    const last = out[out.length - 1];
    if (line.startsWith(" ") && last !== undefined) last[1].push(line);
    else out.push([line, []]);
  }
  return out;
}

/**
 * The doctor without its runtime section (the Bun and the getty-bun slot,
 * which the Python doctor did not have), the count recomputed. The golden is
 * the Python doctor without the rows about the hook binary, its build and the
 * C compiler, in the TS CLI's words (`loadguard forget all`; "it starts with
 * the session; start a new session").
 */
export function withoutRuntime(text: string): string {
  const sections = sectionsOf(text).filter(([title]) => !title.startsWith("runtime, "));
  const fails = sections.reduce((n, [, rows]) => n + rows.filter((r) => r.startsWith("  FAIL")).length, 0);
  return ["loadguard doctor", ...sections.flatMap(([title, rows]) => [title, ...rows]),
    fails === 0 ? "all good" : `${fails} problem${fails === 1 ? "" : "s"}`].join("\n") + "\n";
}

// --- one call -----------------------------------------------------------------

const HOOK_LINE = "hook:    decided in-process by ";
const RUNTIME = "runtime, Bun 1.4.5 from getty-bun: missing";
const PASSED = ["BUN_INSTALL", "BUN_INSTALL_CACHE_DIR", "XDG_CACHE_HOME", "BUN_RUNTIME_TRANSPILER_CACHE_PATH"];

/** A bundle as the starters run it: absolute Bun, no project config. */
export const run: Runner = async (entry, args, stdin, env) => {
  const proc = Bun.spawn(
    [process.execPath, "--no-install", "--config=/dev/null", "--no-env-file", join(ROOT, "dist", entry + ".js"), ...args],
    { stdin, stdout: "pipe", stderr: "pipe", env },
  );
  const [stdout, stderr, rc] = await Promise.all([
    new Response(proc.stdout).arrayBuffer(), new Response(proc.stderr).arrayBuffer(), proc.exited]);
  return { rc, stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) };
};

let usage: Promise<Buffer> | undefined;

/**
 * One recorded call against dist/. Throws on any difference; returns how the
 * hook entry answered where the call went through it ("same": as the C hook,
 * "refused": the SDK refused a payload no host sends), else null.
 */
export async function replay(cls: string, rec: Rec, runner: Runner = run): Promise<"same" | "refused" | null> {
  const places = new Places();
  try {
    return await replayIn(places, cls, rec, runner);
  } finally {
    places.remove();
  }
}

async function replayIn(places: Places, cls: string, rec: Rec, runner: Runner): Promise<"same" | "refused" | null> {
  const entry = rec.entry ?? "driver";
  const fail = (what: string): never => {
    throw new Error(`${cls}.${rec.test}: dist/${entry}.js ${JSON.stringify(rec.args)} differs from the golden\n  ${what}`);
  };

  const before = new Map<string, Map<string, Entry>>(), after = new Map<string, Map<string, Entry>>();
  for (const [token, id] of Object.entries(rec.trees ?? {})) {
    const tree = new Map<string, Entry>();
    expected(id, "", places, tree);
    before.set(token, tree);
    const then = rec.after?.[token];
    if (then === undefined || then === id) {
      after.set(token, tree);
    } else {
      const t = new Map<string, Entry>();
      expected(then, "", places, t);
      after.set(token, t);
    }
  }
  for (const [token, tree] of before) materialise(places.dir(token), tree);

  const m = manifest;
  const stdin = rec.bash !== undefined ? Buffer.from(m.bash[0] + rec.bash + m.bash[1], "utf8")
    : rec.codex !== undefined ? Buffer.from(m.codex[0] + rec.codex + m.codex[1], "utf8")
    : places.bytes(decode(rec.stdin));
  const env: Record<string, string> = {};
  const vars = { ...m.env, ...(rec.host_env !== undefined ? m.host_env[rec.host_env] : {}), ...rec.env };
  for (const [k, v] of Object.entries(vars))
    if (v !== null) env[k] = places.text(v).replaceAll("@PATH@", process.env["PATH"] ?? "");
  for (const k of PASSED) {
    const v = process.env[k];
    if (v !== undefined) env[k] = v;
  }
  if (entry === "driver") env["LOADGUARD_TEST_NPROC"] = String(m.nproc);
  if (cls.startsWith("Cli")) env["GETTY_HOME"] = join(places.dir("getty"), "getty");
  const args = rec.args.map((a) => places.text(a));

  const want: Result = {
    rc: rec.rc ?? 0,
    stdout: rec.deny !== undefined ? Buffer.from(m.deny[0] + rec.deny + m.deny[1], "utf8")
      : rec.context !== undefined ? Buffer.from(m.context[0] + rec.context[0] + m.context[1] + rec.context[1] + m.context[2], "utf8")
      : places.bytes(decode(rec.stdout)),
    stderr: places.bytes(decode(rec.stderr)),
  };
  const differs = (got: Result): string =>
    `golden: rc=${want.rc} stdout=${show(want.stdout)} stderr=${show(want.stderr)}\n` +
    `  dist/:  rc=${got.rc} stdout=${show(got.stdout)} stderr=${show(got.stderr)}`;
  const files = (): void => {
    for (const [token, tree] of after) {
      const diff = sameFiles(token, places.dir(token), before.get(token) as Map<string, Entry>, tree);
      if (diff !== null) fail(diff);
    }
  };

  const locks = (rec.flock ?? []).map((path) => {
    const fd = openSync(places.text(path), "a");
    if (!lockFile(fd, true)) fail(`cannot hold ${path}`);
    return fd;
  });
  let got: Result;
  try {
    got = await runner(entry, args, stdin, env);
  } finally {
    locks.forEach((fd) => closeSync(fd));
  }
  let hooked: "same" | "refused" | null = null;
  if (rec.bridge === "hook-lf" || rec.bridge === "hook-refused") {
    // `hook HOST ROOT` or dist/hook.js HOST: the golden is the C hook's answer.
    const read = rec.oracle_stdin === undefined ? stdin : places.bytes(decode(rec.oracle_stdin));
    if (rec.oracle_stdin !== undefined && !oneObject(stdin, read)) fail("oracle_stdin is not stdin's first JSON object");
    hooked = compareHook(want, got, read);
    if (hooked !== (rec.bridge === "hook-lf" ? "same" : "refused")) fail(`the hook entry answered "${hooked}", recorded: ${rec.bridge}`);
  } else if (rec.bridge === "scope") {
    // `scope-call`: the value or the exception class Python's confine.py gave.
    if (got.rc !== 0 || got.stderr.length > 0) fail(differs(got));
    if (!Bun.deepEquals(JSON.parse(got.stdout.toString("utf8")), JSON.parse(want.stdout.toString("utf8")), true)) fail(differs(got));
  } else if (rec.bridge === "cli-status") {
    // The last line names the bundle where Python named the hook binary.
    const lines = got.stdout.toString("utf8").split("\n");
    if (got.rc !== 0 || got.stderr.length > 0 || lines.pop() !== "" || !(lines.pop() ?? "").startsWith(HOOK_LINE)) fail(differs(got));
    const wanted = (rec.lines ?? []).map((l) => places.text(l));
    if (!Bun.deepEquals(lines, wanted, true)) fail(`golden: ${show(wanted.join("\n"))}\n  dist/:  ${show(lines.join("\n"))}`);
  } else if (rec.bridge === "cli-doctor") {
    const text = got.stdout.toString("utf8");
    if (got.stderr.length > 0) fail(differs(got));
    const runtime = sectionsOf(text).map(([title]) => title).filter((t) => t.startsWith("runtime, "));
    if (!Bun.deepEquals(runtime, [RUNTIME])) fail(`runtime section: ${JSON.stringify(runtime)}`);
    if (withoutRuntime(text) !== want.stdout.toString("utf8") || got.rc !== want.rc)
      fail(differs({ ...got, stdout: Buffer.from(withoutRuntime(text)) }));
  } else if (rec.bridge === "cli-usage") {
    // Python printed its usage (with the option spellings): TS prints its own.
    usage ??= runner("cli", ["help"], Buffer.alloc(0), env).then((r) => r.stdout);
    const text = await usage;
    if (text.length === 0 || got.rc !== want.rc || !got.stdout.equals(want.stdout) || !got.stderr.equals(text))
      fail(differs(got) + `\n  usage:  ${show(text)}`);
  } else if (got.rc !== want.rc || !got.stdout.equals(want.stdout) || !got.stderr.equals(want.stderr)) {
    fail(differs(got));
  }
  files();

  if (rec.hook !== undefined) {
    // The decide call again through the hook entry on the SDK (k20); it writes nothing either.
    const twin = await runner("driver", ["hook", rec.hook, args[1] as string], stdin, env);
    try {
      hooked = compareHook(want, twin, stdin);
    } catch (e) {
      fail(`through hook ${rec.hook}: ${(e as Error).message}`);
    }
    if ((hooked === "refused") !== (rec.hook_refused === true)) fail(`hook ${rec.hook} answered "${hooked}", not as recorded`);
    files();
  }
  return hooked;
}

/** fn over items, a few at a time: every call starts a Bun. */
export async function pool<T>(items: T[], fn: (item: T) => Promise<void>): Promise<void> {
  const width = Math.min(4, Math.max(1, Math.floor(availableParallelism() / 2)));
  let next = 0;
  await Promise.all(Array.from({ length: width }, async () => {
    while (next < items.length) await fn(items[next++] as T);
  }));
}
