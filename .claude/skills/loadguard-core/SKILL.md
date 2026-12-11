---
name: loadguard-core
description: Use when changing loadguard's decision logic, thresholds, confinement, learned list or tests — measurement sources, invariants, throttle, CLI, and where the harness adapters live.
user-invocable: false
---

# loadguard — core

loadguard is a plugin for Claude Code and for Codex (k11): a `PreToolUse` hook
on `Bash` that confines, limits and, under pressure, refuses AI-issued shell
commands, and tells the model why. TypeScript under `ts/`, bundled into the
committed `dist/`, run on the pinned Bun through the getty-bun starter
(`bootstrap/getty-bun.sh`). Design and rationale: `docs/design.md`. This skill
holds what an implementer must not get wrong. The wire protocol per harness —
hook lines, payload shapes, event names, sandbox and trust quirks, the shell
wrappers — lives in `loadguard-harness`; load it before touching a hook file
or a plugin manifest.

## Invariants

1. **Fail open, and silent.** Any internal error, unreadable `/proc` file, missing
   systemd, unreadable payload → pass the command through untouched: exit 0, not a
   byte on stdout. A broken guard must never brick every session on the host, and
   never show a hook error on every call. stderr may carry one line, which the hosts
   show only in a manual run or a debug log:
   - Entry `dist/hook.js <host>` (`ts/hook.ts`, `ts/handler.ts`; SDK
     `@getty/agent-bun-runtime` 0.3.4): `main()` with `onFailure: "silent"`,
     `maxInputBytes` 8 MiB. Whatever the SDK refuses — empty,
     cut short, not JSON, not UTF-8, over 8 MiB, no string `hook_event_name`,
     `session_id`/`cwd`/`tool_name` (Codex: `turn_id`) not a string, a throwing
     handler — ends with `agent-bun-runtime: <CODE>: <message>`; a missing or
     unknown host argument with `loadguard: pass-through (unknown host …)`. Never
     `"open"` (exit 1 is a visible hook error) and never `"closed"` (exit 2 blocks
     every Bash call and erases the prompt on UserPromptSubmit).
   - The starter's own failures (exit 1, and dash's exit 2 for a missing
     starter) are kept silent by the `|| exit 0` of the hot hook lines, and
     without a Bun slot `run-ready` exits 0 (`loadguard-harness`).
2. **Cheap.** Runs before every Bash call of every session: one `sh`, the
   starter's `run-ready`, one Bun on `dist/hook.js`. The entry starts no
   subprocess (read `/proc` directly — no `jq`, `ps`, `free`).
   - Release limit (Getty, 2026-12-05): warm, the PreToolUse line as a host
     runs it (`sh` and starter included) as a multiple of a bare Bun start —
     its median over the median of `bare`, an empty file on the slot's Bun
     with the starter's flags, interleaved: light and forced deny ≤ 5×,
     heavy ≤ 10×; one cold first call ≤ 1 s, absolute. A multiple, because
     the host's speed moves the Bun start and the hook line alike. Measured
     on the target host with `sh ts/latency.sh` (its header says how; it
     shows `sh` plus starter apart; bundle and bare are never the gate).
   - Measured (k25, the lab host: 8 cores, 399 processes, calm, N=30, medians):
     light 24.0 ms, heavy with the slot scan 35.1 ms, the bundle alone on Bun
     16.1 ms, `sh` plus starter 7.9 ms; no `bare` then. The recording host (2026-12-05,
     16-vCPU KVM guest, 10 runs of N=30): bare 12–29 ms, light 3.2–4.3×,
     heavy 6.2–8.4×, deny 3.8–4.6×, `sh` plus starter 4–26 ms: within the
     limits. Bringing the entry's startup down is card k31. Every module the
     entry loads is paid on every call.
   - A light command reads stdin and the learned list (k15: one `open`, none
     there = one failed `open`) — nothing else. Under memory pressure never
     read another process's `/proc/<pid>/cmdline`: it faults swapped pages in
     and can outlast the timeout — which lets the heavy command run.
3. **Light commands are never refused.** The model must always be able to look
   (`git status`, `ls`, `cat`, `karr show`, `loadguard status`).
4. **Commands are never rewritten.** Exit code, stdout/stderr, working directory,
   env, permissions and `run_in_background` behave as without loadguard — the hook
   only stays silent or denies.
5. **Zero context cost when calm.** No SessionStart/UserPromptSubmit output unless
   pressure is elevated.

## Measurement sources (Linux)

| Source | Holds |
|---|---|
| `/proc/pressure/{memory,io,cpu}` | `some`/`full avg10 avg60 avg300 total` — PSI, the primary signal |
| `/proc/meminfo` | `MemAvailable`, `SwapTotal`, `SwapFree` (total swap: zram + swapfile) |
| `/proc/loadavg` | load — secondary, misleading with D-state pile-ups |
| `/proc/<pid>/{cgroup,stat,cmdline,cwd}` | slot scan: in `app-loadguard.slice`?, ppid (after the **last** `)` — comm holds spaces), argv, where |
| `/sys/fs/cgroup/<scope>/memory.peak`, `memory.events` | what a finished wrapped command actually used / whether it hit `oom_kill` |

`cpu some` is routinely high on the recording host and is not an emergency on its own. Memory
`full avg10` (primary) and total swap fill (secondary) precede the thrash reboots;
zram fill alone does not — zram0 sits at ~98 % when calm (the swapfile takes the
overflow).

## Confinement

Stage 1 confines the **session**, not each command (decided 2026-09-26 after k3):
the SessionStart hook moves the session process — the nearest ancestor whose
comm or argv[0] is `claude` or `codex` (`findSession()`) — into a transient user
scope with `MemoryHigh`/`MemoryMax`/`MemorySwapMax`/`CPUWeight` (D-Bus
`StartTransientUnit`, `PIDs=`). Verified on the test host: memory controller delegated to
`user@1000.service` (not `io`). Check delegation once per boot
(`/sys/fs/cgroup/user.slice/user-$UID.slice/user@$UID.service/cgroup.controllers`),
cache the answer under `$XDG_RUNTIME_DIR/loadguard/`.

Implemented in `ts/scope.ts` (k3; entry `dist/confine.js`): scope
`app-loadguard.slice/loadguard-<session8>-<pid>.scope`, via `busctl` once per session.
`OOMPolicy=continue` is mandatory — the default `stop` kills claude along with the
outlier. Already in any `loadguard-*.scope` → do nothing (resume/compact, and a
nested `claude -p` must not escape its parent's limit). `PIDs=` holds claude alone
(k12): a PID that vanishes before systemd moves it fails the unit asynchronously
while busctl returns 0 — sibling SessionStart hooks do exactly that. Confirm via
`/proc/<claude>/cgroup`, then move older descendants with `AttachProcessesToUnit`
(synchronous, needs `Delegate=yes`; one gone PID fails the batch → per PID). No
second start: same name is "already loaded" until collected.

## Throttle (k4)

In `ts/decide.ts`: heavy incoming command **and** (memory `full avg10` ≥
`LOADGUARD_PSI_FULL` 10 **or** swap used ≥ `LOADGUARD_SWAP_USED` 90 **or** running
heavy ≥ `LOADGUARD_HEAVY_SLOTS` `max(1, nproc/2)`) → deny. `LOADGUARD_THROTTLE=0`
→ pass-through. Thresholds come from the 54 snapshots (calm full ≤ 2.03 %, swap ≤
68 %; thrash full ≥ 45.47 %, swap ≥ 92 %); retune only against them:
`ts/test/incidents.test.ts` (k32) checks every snapshot of the directory in
`LOADGUARD_INCIDENT_DIR` (unset → skips; never put the path in the repo) —
calm under both limits, thrash over one, those between named. Everywhere else
the golden `Calibration` replays the three excerpts in `t/fixtures/incidents/`.

- Incoming: match in command position (after `;` `&&` `|` newline, `VAR=x`,
  `nice`/`timeout`/`env` …), never a substring — quotes, comments and heredoc
  bodies are not commands. Unsure → light.
- Running: judge argv, not text — argv[0] basename, an interpreter's script,
  never inline code (`bash -c`, `perl -e`: that is Claude Code's wrapper). Count
  only the topmost heavy process of a chain in the slice. `claude -p`/`--bg`
  and `codex exec`/`review` are heavy to start but hold no slot.
- Advice: under memory pressure wait, light commands still run — **never a
  test run**, not even one file, and never a command the classifier lets
  through (`perl t/x.t`): that teaches the way around the guard, and one perl
  took 3.8 GB. Full slots: a smaller run for the retry (it needs a slot too).

## Context line (k6)

`situation()`: context event **and** `underPressure()` — the first half of
`noRoom()`, same limits, same comparison, never a copy — **and** not
`LOADGUARD_THROTTLE=0` → one line (`pressureFigures()`, as in the deny reason,
plus what is refused and what still runs); else not a byte. Full slots alone
add no line, and the path never scans `/proc`. No test run suggested (see
advice). No state across prompts. At most 216 characters ("at most 216
characters" in `ts/test/decide.test.ts`). Under Codex without "; see
`loadguard status`" (k14).

## Learned list (k15)

Exact `tool_input.command` texts, heavy like a pattern (`Kind.LEARNED`, holds a
slot). `${XDG_STATE_HOME:-~/.local/state}/loadguard/learned.jsonl`, JSON per
line (`command`, `peak_rss`, `cwd`, `first_seen`, `last_seen`), ≤ 100
entries. `LOADGUARD_LEARN=0` → no watcher, list ignored.

- Hook: patterns first, then the list. Read with `O_NONBLOCK` + `fstat`:
  regular file ≤ 1 MiB, ≤ 256 lines, else empty (fail-open, a FIFO must not
  block the light path). Never learn what the fixed list calls heavy.
- Watcher `dist/watch.js PID` (`ts/watcher.ts`; PID = the number in the scope
  name), started detached by `dist/confine.js` (`startWatcher()`) on the same
  Bun with the starter's isolation flags, after `attached`/`already`; after
  `attached` moved into the scope (`AttachProcessesToUnit`: confine leaves
  the hook chain outside). One per scope (`flock` on
  `$XDG_RUNTIME_DIR/loadguard/<scope>.watch`; `ts/lock.ts`: libc's `flock`
  through `bun:ffi`, else `flock(1)`), 2 s tick, reads
  `cgroup.procs` + `stat` + `statm` only; `cmdline` once per call over the
  limit. Ends when PID is gone or its start time changed — never keeps the
  scope alive, never spins, prints nothing.
- Call = topmost `<shell> -c|-lc` under the session process; `shellCommand()`
  serves watcher and slot scan. The wrapper per harness: Claude Code
  `eval '<cmd>'` in the snapshot wrapper, Codex argv[2]
  (`t/fixtures/shells/codex.json`), zsh unrecorded (no zsh on the recording host) — the
  recorded forms and their parsing: `loadguard-harness`. The watcher picks the
  form by the session process (claude/codex); an MCP server behind `sh -c` is
  no call.
- Writes (watcher, `loadguard forget`): `flock` on `learned.lock`, tmp +
  `fsync` + `rename`. Write on crossing `LOADGUARD_LEARN_RSS` (20 % of
  MemTotal, RSS sum of the subtree), at +10 %, and when the shell ends.
- `hooks/codex-hooks.json` stays byte-identical (Codex re-asks trust on change;
  "codex-hooks.json is unchanged" in `ts/test/wiring.test.ts`).

## CLI (k5)

`bin/loadguard status|doctor|explain` (`ts/commands.ts`, entry `dist/cli.js`)
only formats the JSON of the hook's read-only report modes, computed in the
same process: `reportStatus()` and `reportExplain()` in `ts/report.ts`. Both
run `objection()`/`noRoom()`; the CLI never classifies, scans or compares a
figure — a second decision path would drift ("explain is the hook" in
`ts/test/decide.test.ts`). Arguments are positional only (`forget all`,
`help`; `explain` without a command reads it from stdin). `bin/` is on the
Bash tool's PATH. `learned`/`forget` (k15) manage the list through
`ts/learnlist.ts` (data, not a decision; the report tells which file and
state the hook sees).

## Testing

Unit-test the decision function on recorded snapshots: turn the recording host's
incident snapshots (`$LOADGUARD_INCIDENT_DIR`) into fixtures (PSI + meminfo + command → expected decision).
The test driver `dist/driver.js` (`ts/driver.ts`) runs the real decision against
a fixture root (`decide ROOT`, `slots ROOT`, `measure ROOT`, `report ROOT`,
`explain ROOT`, `heavy`, `extract`, `watch SESSION ROOT...` — one watcher pass
per root; `hook HOST ROOT`, the entry with a root; `scope-call`, `cli ROOT …`);
running processes are JSON specs in `t/fixtures/procs/`, context
event payloads (for `decide ROOT`) in `t/fixtures/events/`. Tests set
`XDG_STATE_HOME` so the developer's learned list never leaks in. The entries
have no root override; `LOADGUARD_PSI_FULL=1 LOADGUARD_SWAP_USED=1` force the
deny and the line on a live host without load, but only where at least 1 % of
swap is used or memory `full avg10` reaches 1 (the limits' floor is 1).

`t/golden/` holds the expected answer to 2388 recorded calls (decision,
slots, watcher, scope, CLI, hook entry), byte for byte: the answers of the
implementation loadguard had before this one, a C hook and a Python CLI,
which are gone and cannot be asked again. `ts/test/golden.test.ts` replays
`dist/` against them; format and the named differences: `t/golden/README.md`.
The files are never regenerated: a deliberate change of behaviour edits the
affected lines by hand, and says so in its commit. The rest of the suite is
`ts/test/*.test.ts` (bun:test).

Run `make test` on the pinned Bun (`make test BUN=/path/to/bun`): typecheck,
the whole suite in a `TMPDIR` that must be empty afterwards, `dist/` against a
fresh build. `dist/` is committed: rebuild it with `make` after every change
under `ts/`. Never let a Bun dev run write the real `~/.bun` or `~/.getty`:
`HOME`, `BUN_INSTALL`, `BUN_INSTALL_CACHE_DIR`, `XDG_CACHE_HOME`, `GETTY_HOME`
in temp directories, `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`.
