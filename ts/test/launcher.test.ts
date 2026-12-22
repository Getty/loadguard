// startWatcher of ts/scope.ts on a fake host: a /proc and /sys tree in a
// temporary directory (shapes copied from the recording host, 2026-09-26) and a fake
// busctl that records its argv and plays systemd by rewriting the fixture's
// /proc/<pid>/cgroup. The Bun it launches is a stub that records what the
// watcher's process got: process.execPath with the starters' isolation flags,
// dist/watch.js and the pid, without the variables the starters remove,
// detached, nice 10, moved into the scope after "attached". Each call runs
// through `driver.js scope-call`, as the goldens of confine() do.
import { afterAll, describe, expect, test } from "bun:test";
import { chmodSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { baseEnv, cleanup, driver, json, tempDir, write } from "./helpers.js";

afterAll(cleanup);

const SESSION = "091fbf8e-fba9-4db6-9742-c3a092c6da8a";
const LOGIND = "/user.slice/user-1000.slice/session-2.scope";
const SLICE_PATH = "/user.slice/user-1000.slice/user@1000.service/app.slice/app-loadguard.slice";

// One line of NUL-separated arguments per call; StartTransientUnit writes
// the scope into the cgroup file of the first PID, AttachProcessesToUnit
// into that of every PID.
const FAKE_BUSCTL = `#!/bin/sh
printf '%s\\0' "$@" >> "$FAKE_LOG"; echo >> "$FAKE_LOG"
name=$9; pid=
if [ "$7" = AttachProcessesToUnit ]; then
  shift 11
  for p; do
    printf '0::%s/%s\\n' "$FAKE_SLICE" "$name" > "$FAKE_ROOT/proc/$p/cgroup"
  done
  exit 0
fi
while [ $# -gt 0 ]; do
  if [ "$1" = PIDs ]; then pid=$4; break; fi
  shift
done
printf '0::%s/%s\\n' "$FAKE_SLICE" "$name" > "$FAKE_ROOT/proc/$pid/cgroup"
echo 'o "/org/freedesktop/systemd1/job/1"'
`;

// After a moment, so the parent's setPriority has landed.
const WATCHER_STUB = `#!/bin/sh
sleep 0.3
fds=$(readlink /proc/$$/fd/0 /proc/$$/fd/1 /proc/$$/fd/2)
{ echo "$*"; echo $$; cat /proc/$$/stat; echo; echo "$fds"; pwd; env; } \\
  > "$RECORD.tmp" && mv "$RECORD.tmp" "$RECORD"
`;

class Host {
  readonly tmp = tempDir();
  readonly root = join(this.tmp, "host");
  readonly bin = join(this.tmp, "bin");
  readonly log = join(this.tmp, "busctl.log");
  readonly entry = join(this.tmp, "dist", "watch.js");
  readonly bun = join(this.tmp, "bun");
  readonly record = join(this.tmp, "record");
  readonly env: Record<string, string>;

  constructor() {
    write(this.root, "proc/sys/kernel/random/boot_id", "4a6b8362-ed02-4d0f-9a3d-c85c6bd2bb49\n");
    write(this.root, "proc/meminfo", "MemTotal:        8025420 kB\nMemFree:  1155072 kB\n");
    write(this.root, "sys/fs/cgroup/user.slice/user-1000.slice/user@1000.service/cgroup.controllers", "cpu memory pids\n");
    write(this.root, "var/lib/systemd/linger/user", "");
    write(this.tmp, "run/bus", "");
    write(this.bin, "busctl", FAKE_BUSCTL);
    chmodSync(join(this.bin, "busctl"), 0o755);
    write(this.tmp, "dist/watch.js", "// stands in for dist/watch.js\n");
    write(this.tmp, "bun", WATCHER_STUB);
    chmodSync(this.bun, 0o755);
    this.env = { XDG_RUNTIME_DIR: join(this.tmp, "run"), PATH: this.bin, RECORD: this.record };
  }

  proc(pid: number, ppid: number, comm: string, cmdline: string[] = [comm], cgroup = LOGIND): void {
    write(this.root, `proc/${pid}/stat`, `${pid} (${comm}) S ${ppid} ${pid} 0 0 -1 4194560 1 0 0 0\n`);
    write(this.root, `proc/${pid}/comm`, comm + "\n");
    write(this.root, `proc/${pid}/cmdline`, cmdline.join("\0") + "\0");
    write(this.root, `proc/${pid}/cgroup`, `0::${cgroup}\n`);
  }

  /** sshd → screen → bash → claude → {sh → hook, 2 MCP servers} */
  recordedSession(): number {
    this.proc(1169, 1, "sshd-session");
    this.proc(1357, 1169, "screen");
    this.proc(2528747, 1357, "bash");
    this.proc(2549533, 2528747, "claude", ["/home/user/.local/bin/claude", "--model", "haiku"]);
    this.proc(2549600, 2549533, "sh", ["/bin/sh", "-c", "hook"]);
    this.proc(2549601, 2549600, "bun", ["bun", "dist/confine.js"]);
    this.proc(2549700, 2549533, "npm exec serper");
    this.proc(2549701, 2549700, "node");
    return 2549533;
  }

  /** The session already in its scope, as a resumed one finds it. */
  confined(pid: number): string {
    const scope = `${SLICE_PATH}/loadguard-091fbf8e-${pid}.scope`;
    write(this.root, `proc/${pid}/cgroup`, `0::${scope}\n`);
    return scope;
  }

  call(fn: string, args: unknown[]): unknown {
    const r = driver(["scope-call"], json({ fn, args }),
      baseEnv({ FAKE_LOG: this.log, FAKE_ROOT: this.root, FAKE_SLICE: SLICE_PATH }));
    expect([r.rc, r.stderr]).toEqual([0, ""]);
    return (JSON.parse(r.stdout) as { value: unknown }).value;
  }

  confine(start: number): unknown {
    return this.call("confine", [SESSION, { root: this.root, environ: this.env, uid: 1000, user: "user", start, me: 2549601 }]);
  }

  start(status: string, opts: { start?: number; entry?: string; env?: Record<string, string> } = {}): unknown {
    const environ = { ...this.env, PATH: this.bin + ":/usr/bin:/bin", BUN_OPTIONS: "--preload /x.js", NODE_PATH: "/x",
      BUN_INSPECT: "ws://x", KEEP_ME: "1", ...opts.env };
    return this.call("startWatcher", [status, { root: this.root, environ, start: opts.start ?? 2549600,
      entry: opts.entry ?? this.entry, execPath: this.bun }]);
  }

  /** The busctl calls so far, one argv each. */
  calls(): string[][] {
    if (!existsSync(this.log)) return [];
    return readFileSync(this.log, "utf8").split("\0\n").filter((l) => l !== "").map((l) => l.split("\0"));
  }

  /** What the stub recorded of its own process. */
  async recorded(): Promise<{ args: string; pid: number; sid: number; nice: number; fds: string[]; cwd: string; env: Record<string, string> }> {
    const deadline = performance.now() + 5000;
    while (!existsSync(this.record)) {
      if (performance.now() > deadline) throw new Error("the watcher was not run");
      await Bun.sleep(20);
    }
    const lines = readFileSync(this.record, "utf8").split("\n");
    const stat = lines[2] as string, fields = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    return {
      args: lines[0] as string, pid: Number(lines[1]), sid: Number(fields[3]), nice: Number(fields[16]),
      fds: lines.slice(4, 7), cwd: lines[7] as string,
      env: Object.fromEntries(lines.slice(8).filter((l) => l.includes("=")).map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1)])),
    };
  }

  argv(pid: number): string {
    return `--no-install --config=/dev/null --no-env-file ${this.entry} ${pid}`;
  }

  async neverRun(): Promise<void> {
    await Bun.sleep(500);
    expect(existsSync(this.record)).toBe(false);
  }
}

describe("startWatcher", () => {
  // 20 s for every test here: each starts the driver, and one start can pass
  // bun's 5 s default under host load; recorded() alone waits up to 5 s (k44).
  test("after attached: detached, nice 10, the starters' flags and environment, moved into the scope", async () => {
    const h = new Host(), claude = h.recordedSession();
    expect(h.confine(2549600)).toBe("attached");
    const before = h.calls().length;
    expect(h.start("attached")).toBe("started");
    const got = await h.recorded();
    expect(got.args).toBe(h.argv(claude));
    // Detached: its own session, stdio on /dev/null, cwd /, nice 10.
    expect(got.sid).toBe(got.pid);
    expect(got.fds).toEqual(["/dev/null", "/dev/null", "/dev/null"]);
    expect(got.cwd).toBe("/");
    expect(got.nice).toBe(10);
    // Without what the starters remove; the rest as the hook had it.
    for (const name of ["BUN_OPTIONS", "NODE_PATH", "BUN_INSPECT"]) expect(name in got.env).toBe(false);
    expect(got.env["KEEP_ME"]).toBe("1");
    // The hook sat outside the scope: the watcher is moved in.
    const calls = h.calls().slice(before);
    expect(calls.length).toBe(1);
    expect((calls[0] as string[]).slice(6, 12)).toEqual(
      ["AttachProcessesToUnit", "ssau", `loadguard-091fbf8e-${claude}.scope`, "", "1", String(got.pid)]);
  }, 20_000);

  test("after already: started, and not moved", async () => {
    const h = new Host(), claude = h.recordedSession();
    h.confined(claude);
    expect(h.start("already")).toBe("started");
    expect((await h.recorded()).args).toBe(h.argv(claude));
    expect(h.calls()).toEqual([]);
  }, 20_000);

  test("a nested claude asks for the watcher of the scope's owner", async () => {
    const h = new Host(), outer = h.recordedSession(), scope = h.confined(outer);
    h.proc(3000, outer, "bash", ["bash"], scope);
    h.proc(3001, 3000, "claude", ["claude", "-p", "x"], scope);
    h.proc(3002, 3001, "bun", ["bun"], scope);
    expect(h.start("already", { start: 3002 })).toBe("started");
    expect((await h.recorded()).args).toBe(h.argv(outer));
  }, 20_000);

  test("not started: the session was not confined, learning is off, no entry", async () => {
    const h = new Host();
    h.confined(h.recordedSession());
    for (const status of ["no-linger", "disabled", "start-failed", "unconfirmed", "no-session", "stub"])
      expect([status, h.start(status)]).toEqual([status, "not-confined"]);
    expect(h.start("already", { env: { LOADGUARD_LEARN: "0" } })).toBe("disabled");
    expect(h.start("already", { entry: h.entry + ".gone" })).toBe("no-entry");
    mkdirSync(join(h.tmp, "a-directory"));
    expect(h.start("already", { entry: join(h.tmp, "a-directory") })).toBe("no-entry");
    await h.neverRun();
  }, 20_000);

  test("a session that is in no scope gets no watcher", async () => {
    const h = new Host();
    h.recordedSession();
    expect(h.start("already")).toBe("not-confined");
    await h.neverRun();
  }, 20_000);
});
