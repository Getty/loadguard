// Fixture trees and the bundled driver for the bun:test suite. The fixtures
// of t/fixtures/: recorded and reconstructed /proc trees, process specs, event payloads. Nothing here produces load.
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { CONFIRM_S, controllersPath, findBusctl, startScope, waitAttached } from "../scope.js";

export const ROOT = join(import.meta.dir, "..", "..");
export const FIXTURES = join(ROOT, "t", "fixtures");
export const CALM = join(FIXTURES, "proc", "reuben-recorded-20260926");
export const THRASH = join(FIXTURES, "proc", "thrash-20260917-175030-reconstructed");
export const HOME = "/home/getty";
export const SLICE_CGROUP =
  "0::/user.slice/user-1000.slice/user@1000.service/app.slice/app-loadguard.slice/loadguard-00000000-9000.scope";
const DRIVER = join(ROOT, "dist", "driver.js");
const HOOK = join(ROOT, "dist", "hook.js");
const CONFINE = join(ROOT, "dist", "confine.js");
const encoder = new TextEncoder();

// One module instance serves every test file: an afterAll() here binds to the
// file that imported it first and misses the rest, and bun:test emits no
// process "exit" (k28). Every file that makes scratch runs afterAll(cleanup).
const scratch: string[] = [];

export function cleanup(): void {
  for (const d of scratch.splice(0)) rmSync(d, { recursive: true, force: true });
}

export function tempDir(): string {
  const d = mkdtempSync(join(tmpdir(), "loadguard-bun-"));
  scratch.push(d);
  return d;
}

export function write(root: string, rel: string, text: string | Uint8Array): void {
  const path = join(root, rel);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, text);
}

interface ProcSpec {
  pid: number;
  ppid: number;
  comm: string;
  argv: string[];
  cgroup: string;
  cwd: string | null;
}

/** One /proc/<pid> entry: stat, cmdline, cgroup, cwd (a symlink). */
export function addProcess(root: string, p: ProcSpec): void {
  const d = join(root, "proc", String(p.pid));
  write(root, `proc/${p.pid}/stat`,
    `${p.pid} (${p.comm}) S ${p.ppid} ${p.pid} ${p.pid} 0 -1 4194304 0 0 0 0 0 0 0 0 20 0 1 0 100 0 0\n`);
  write(root, `proc/${p.pid}/cmdline`, p.argv.map((a) => a + "\0").join(""));
  write(root, `proc/${p.pid}/cgroup`, p.cgroup + "\n");
  if (p.cwd !== null) symlinkSync(p.cwd, join(d, "cwd"));
}

/** A temporary root: a pressure tree copied in, scenarios of t/fixtures/procs/ added. */
export async function tree(pressure: string | null, scenarios: string[] = []): Promise<string> {
  const root = join(tempDir(), "root");
  if (pressure === null) mkdirSync(join(root, "proc"), { recursive: true });
  else cpSync(pressure, root, { recursive: true, verbatimSymlinks: true });
  for (const name of scenarios) {
    const spec = await Bun.file(join(FIXTURES, "procs", name + ".json")).json() as { processes: ProcSpec[] };
    for (const p of spec.processes) addProcess(root, p);
  }
  return root;
}

export function payload(command: string, extra: Record<string, unknown> = {}): Uint8Array {
  return encoder.encode(JSON.stringify({
    session_id: "s", hook_event_name: "PreToolUse", tool_name: "Bash",
    tool_input: { command }, tool_use_id: "toolu_x", ...extra,
  }));
}

export async function fixtureJson(rel: string): Promise<Record<string, unknown>> {
  return await Bun.file(join(FIXTURES, rel)).json() as Record<string, unknown>;
}

export function json(doc: unknown): Uint8Array {
  return encoder.encode(JSON.stringify(doc));
}

/** No LOADGUARD_* from the developer's shell, no learned list from ~/.local/state. */
export function baseEnv(extra: Record<string, string> = {}): Record<string, string> {
  const env: Record<string, string> = { HOME, XDG_STATE_HOME: "/nonexistent/loadguard-state" };
  for (const k of ["PATH", "BUN_INSTALL", "BUN_INSTALL_CACHE_DIR", "XDG_CACHE_HOME", "BUN_RUNTIME_TRANSPILER_CACHE_PATH"]) {
    const v = process.env[k];
    if (v !== undefined) env[k] = v;
  }
  return { ...env, ...extra };
}

export interface Run {
  rc: number | null;
  stdout: string;
  stderr: string;
}

/** A bundle as the starters run it: absolute Bun, no project config. */
function bundle(entry: string, args: string[], stdin: Uint8Array, env: Record<string, string>): Run {
  const proc = Bun.spawnSync(
    [process.execPath, "--no-install", "--config=/dev/null", "--no-env-file", entry, ...args],
    { stdin, env },
  );
  return { rc: proc.exitCode, stdout: proc.stdout.toString(), stderr: proc.stderr.toString() };
}

export function driver(args: string[], stdin: Uint8Array = encoder.encode("{}"), env = baseEnv()): Run {
  return bundle(DRIVER, args, stdin, env);
}

/** dist/hook.js, the entry the hosts run, on the live host: `hook.js HOST`. */
export function hookEntry(args: string[], stdin: Uint8Array, env = baseEnv()): Run {
  return bundle(HOOK, args, stdin, env);
}

/**
 * dist/confine.js on the live host: `confine.js HOST [--status]`. Never with
 * XDG_RUNTIME_DIR in env: without a user bus the entry answers before busctl,
 * and the real session above the test run stays where it is.
 */
export function confineEntry(args: string[], stdin: Uint8Array): Run {
  return bundle(CONFINE, args, stdin, { PATH: "/usr/bin:/bin", LOADGUARD_LEARN: "0" });
}

/** The hook's answer: "" or the deny reason; anything else fails. */
export function reason(root: string, command: string, env: Record<string, string> = {}, extra = {}): string {
  const r = driver(["decide", root], payload(command, extra), baseEnv(env));
  if (r.rc !== 0 || r.stderr !== "") throw new Error(`driver failed: ${JSON.stringify(r)}`);
  if (r.stdout === "") return "";
  const doc = JSON.parse(r.stdout) as { hookSpecificOutput: Record<string, string> };
  const hso = doc.hookSpecificOutput;
  if (Object.keys(doc).length !== 1 || hso["hookEventName"] !== "PreToolUse" || hso["permissionDecision"] !== "deny")
    throw new Error(`not the deny form: ${r.stdout}`);
  return hso["permissionDecisionReason"] ?? "";
}

/**
 * busctl if a real --user scope can be made here, else null. A bus socket and
 * a delegated memory controller are not enough (a CI runner has both, and its
 * user manager still does not move a process into a new scope): one throwaway
 * scope around a `sleep` is made and must take its process, as confinement
 * needs it, and within the same CONFIRM_S the tests wait. The probe runs once
 * per test process; LOADGUARD_PROBE_DEBUG=1 prints what it saw.
 */
let probed: string | null | undefined;
export function realScopeBusctl(): string | null {
  if (probed === undefined) probed = probeScopeBusctl();
  return probed;
}

function probeScopeBusctl(): string | null {
  const runtime = process.env["XDG_RUNTIME_DIR"] ?? "";
  const busctl = findBusctl(process.env);
  if (busctl === null || runtime === "" || !existsSync(join(runtime, "bus"))) return null;
  try {
    const uid = process.getuid?.() ?? -1;
    if (!readFileSync(controllersPath(uid), "utf8").split(/\s+/).includes("memory")) return null;
  } catch {
    return null;
  }
  // The tests move a process whose executable is a symlink named claude (the
  // fake session). Some hosts move a plain sleep but not that one, so the
  // probe takes the same shape.
  const probeDir = mkdtempSync(join(tmpdir(), "loadguard-probe-"));
  const fake = join(probeDir, "claude");
  symlinkSync(Bun.which("sleep") as string, fake);
  const sleeper = Bun.spawn([fake, "30"], { stdio: ["ignore", "ignore", "ignore"] });
  try {
    const name = `loadguard-probe-${sleeper.pid}.scope`;
    const t0 = performance.now();
    const started = startScope(busctl, name, [sleeper.pid], [["MemoryMax", 64n << 20n]], "loadguard: unit test probe");
    // The tests wait CONFIRM_S for the move, as confinement does: the probe
    // must see it within the same time, or the tests would fail here.
    const attached = started && waitAttached("", sleeper.pid, name, CONFIRM_S);
    if (process.env["LOADGUARD_PROBE_DEBUG"] !== undefined) {
      const late = attached ? true : started && waitAttached("", sleeper.pid, name, 10);
      let cg = "?";
      try { cg = readFileSync(`/proc/${sleeper.pid}/cgroup`, "utf8").trim(); } catch { /* gone */ }
      console.error(`probe: started=${started} attached=${attached} later=${late} after ${Math.round(performance.now() - t0)} ms, cgroup ${cg}`);
    }
    return attached ? busctl : null;
  } finally {
    sleeper.kill(9);
    rmSync(probeDir, { recursive: true, force: true });
  }
}

export function systemctl(...args: string[]): string {
  return Bun.spawnSync(["systemctl", "--user", ...args], { stdin: "ignore", timeout: 10000 }).stdout.toString();
}

/** Until systemd has collected the unit; fails after 5 s. */
export async function gone(name: string): Promise<void> {
  const deadline = performance.now() + 5000;
  while (systemctl("list-units", "--all", "--no-legend", name).trim() !== "") {
    if (performance.now() > deadline) throw new Error(`scope lingers: ${name}`);
    await Bun.sleep(50);
  }
}

export { encoder };

