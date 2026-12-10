# loadguard House Rules

The shared house rules come from skilletor — bundle `getty-house@getty`: engineering
discipline, the delegation lock, the publish gate, karr coordination. They load as
`.claude/rules/.local.*.md`; if they are missing, run `skilletor sync` and publish nothing
until they load. This file adds what is true only here, and wins where it differs.

## What this repo is

Plugin for Claude Code and Codex that measures and limits the load AI processes put on
the host and reports it back to the AI so it can steer. Read first: `docs/design.md`.
TypeScript only, on the pinned Bun (`gettyBun.bunVersion`) through the getty-bun starter;
the SDK `@getty/agent-bun-runtime` pinned exactly; `dist/` committed with everything
bundled in; no runtime dependencies, nothing installed or built on a user's machine.

## Agent team

| Task | Agent |
|---|---|
| Implement / refactor / debug / test | `loadguard-worker` |
| Commits, `Changes`, card → done, release audit | `loadguard-release-manager` |
| Read-only research, audit, gap analysis | `loadguard-worker` ("read-only, change nothing") |

Behavior-relevant = the hook, the CLI, the decision logic and their tests. Main agent's
lane here: plan, cut cards, dispatch, review diffs, run tests, talk to Getty.

## Release

Beyond the shared publish gate: marketplace publication (`~/dev/marketplace`) and
installing the plugin into Getty's live `~/.claude` each need Getty's explicit go-ahead.
Installing a half-built PreToolUse hook on Bash can wedge every session on the host.

## Deviations from the house rules

- **At most one subagent at a time** — never spawn owning agents in parallel, even for a
  task spanning several lanes. Parallel workers on this box are part of the problem this
  repo exists to solve.

## Hazards — this host is the patient

- **The development host is a KVM guest with 16 vCPUs, 62 GB RAM, 25 GB zram + 8 GB swapfile**
  (measured 2026-12-05). With 4 cores and ~8 GB it was power-cycled repeatedly
  under memory thrash (evidence: its incident snapshots, `$LOADGUARD_INCIDENT_DIR`). Never
  produce real memory or CPU pressure to test loadguard — use fixtures from the incident
  snapshots.
- **A PreToolUse hook on Bash runs before every shell call of every session.** One that
  exits non-zero or hangs hits all agents on the host. Fail open and silent, three layers:
  the entry runs the SDK's `main()` with `onFailure: "silent"` (never `"open"` = exit 1, a
  visible error per call; never `"closed"` = exit 2, a block), the hot hook lines use
  `run-ready` (no Bun slot → exit 0, nothing installed) and end in `|| exit 0` (a starter
  failure or a missing starter passes), and their timeout is 5 s (a timed-out hook
  passes). Test a changed hook against the recorded payloads before wiring it.
- **Timeouts: 5 s hot, 600 s only on the async SessionStart** (`run dist/confine.js`),
  the one hook that installs Bun: above the starter's lock wait (300 s) plus a download.
  A hot hook must never wait for a download, an installing one must not be killed in it.
- **`bootstrap/getty-bun.*` are never edited by hand.** Re-render with skilletor
  (`skilletor sync --scope project`, under a temp `HOME`; skill `getty-bun-install`), then
  copy from `.claude/skills/getty-bun-install/bootstrap/`; a test compares byte for byte.
- **`dist/` is committed and must equal a fresh build.** After every change under `ts/`
  or to `package.json`: `make`; `make test` fails on any difference.
- **Codex asks every user for hook trust again whenever `hooks/codex-hooks.json`
  changes.** Its SHA-256 is pinned in `ts/test/wiring.test.ts`; change the file only on
  purpose, and say so.
- **A Bun dev run never writes the real `~/.bun`, `~/.getty`, `~/.claude` or `~/.codex`.**
  Point `HOME`, `BUN_INSTALL`, `BUN_INSTALL_CACHE_DIR`, `XDG_CACHE_HOME` and `GETTY_HOME`
  at temp directories and set `BUN_RUNTIME_TRANSPILER_CACHE_PATH=0`.
