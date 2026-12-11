# loadguard — CLAUDE.md

Plugin for Claude Code and Codex that measures and limits the load of AI processes on
the host and reports it back to the AI so it can steer against it. Linux only. Born out
of the thrash reboots of the development host (evidence: its incident snapshots,
`$LOADGUARD_INCIDENT_DIR`).

- **Design, stages, open questions:** [`docs/design.md`](docs/design.md) — read first.
- **Rules + delegation:** shared house rules via the skilletor bundle
  `getty-house@getty`; lanes and hazards in `.claude/rules/loadguard-rules.md` (auto-loaded).
- **Board:** `karr list --compact` — the cards follow the stages from the design.

## Delegation

| Task | Agent |
|---|---|
| Hook, CLI, decision logic, tests | `loadguard-worker` |
| Commits, `Changes`, card → done, release audit | `loadguard-release-manager` |

Only the release-manager commits. The agents carry their skills via
`skills:` (`.claude/agents/`); skill sources under `.claude/skills/`.

## Layout

| Path | Contents |
|---|---|
| `.claude-plugin/plugin.json` | Claude Code manifest, no `version` (Claude Code takes it from the commit) and no `hooks` (it always reads `hooks/hooks.json`) |
| `.codex-plugin/plugin.json` | Codex manifest: the same fields plus `version` (the only place the version lives) and `hooks` → `hooks/codex-hooks.json`; kept equal by "the manifests" in `ts/test/wiring.test.ts` |
| `hooks/hooks.json` | Claude Code's hooks: PreToolUse on Bash, UserPromptSubmit and the SessionStart status line run `getty-bun.sh run-ready dist/hook.js claude-code \|\| exit 0` (5 s); an async SessionStart runs `getty-bun.sh run dist/confine.js claude-code` (600 s) and is the one hook that installs Bun |
| `hooks/codex-hooks.json` | Codex's hooks: the same lines with `${PLUGIN_ROOT}`, host `codex` and `"commandWindows": "exit 0"`; SHA-256 pinned by a test (Codex asks for trust again when it changes) |
| `bootstrap/getty-bun.sh`, `getty-bun.ps1` | The getty-bun starters: byte copies of the `getty-bun-install` render (agent-bun-runtime v0.3.4, Bun 1.4.5, `# platforms linux`). Never edited by hand |
| `package.json`, `bun.lock`, `bunfig.toml`, `tsconfig.json` | `gettyBun` (contract 1, Bun 1.4.5, `platforms: ["linux"]`), the build and check scripts, the dev dependencies pinned exactly (`@getty/agent-bun-runtime` 0.3.4); nothing is installed on a user's machine |
| `ts/` | The sources. Entries: `hook.ts` (the hook; handler `handler.ts`, codec by host argument `host.ts`), `confine.ts` (SessionStart: session scope, then the watcher; `scope.ts`), `watch.ts` (per-scope watcher of the learned list; `watcher.ts`), `cli.ts` (`commands.ts`), `latency.ts` (`timing.ts`), `driver.ts` (test driver with a fixture root). Decision: `decide.ts`, `classify.ts`, `measure.ts`, `slots.ts`, `learned.ts`; report modes `report.ts`; the list for the CLI `learnlist.ts`; the getty-bun slot for `doctor` `slot.ts` |
| `dist/` | The bundles, committed (`bun build --target=bun`, the SDK bundled in): `hook.js`, `confine.js`, `watch.js`, `cli.js`, `latency.js`, `driver.js`. Must equal a fresh build |
| `bin/loadguard` | CLI (`status`, `doctor`, `explain`, `learned`, `forget`, `help`): sh wrapper, `getty-bun.sh run dist/cli.js "$@"` |
| `ts/latency.sh` | Measures what the PreToolUse line costs on a host, against the release limits: warm, the hook line's median as a multiple of a bare Bun start (an empty file on the same Bun), light and deny ≤ 5×, heavy ≤ 10×; cold ≤ 1 s |
| `ts/test/` | The bun:test suite; `golden.test.ts` replays `t/golden/`, `wiring.test.ts` pins and runs every hook line, `incidents.test.ts` holds the limits against every incident snapshot in `$LOADGUARD_INCIDENT_DIR` (skips without it) |
| `t/fixtures/` | Recorded and reconstructed hook payloads, `/proc` trees from the recording host's incident snapshots, process specs, shell wrappers (its `README.md`) |
| `t/golden/` | What the removed C hook and Python CLI answered, frozen (its `README.md`); edited by hand on a deliberate change of behaviour |
| `Makefile` | `make` rebuilds `dist/`; `make test` is the whole gate: typecheck, the suite with a scratch check (`ts/check-scratch.sh`), `dist/` against a fresh build (`ts/check-dist.sh`). `make check-starters`, after `skilletor sync --scope project`: `bootstrap/` against the render of `getty-bun-install` and `gettyBun` against the provider's schema (`ts/check-starters.sh`, `ts/requirement.ts`); it fails without a render. `make BUN=/path/to/bun` when the pinned Bun is not on PATH |

Everything is TypeScript on the pinned Bun, run through the getty-bun starter: no
compiler, no interpreter and no `bun install` on the user's machine, only the committed
bundles. Without an installed Bun slot the hot hooks pass everything through. Rationale
and measurements: `docs/design.md` → Language and build. The contract with the starter
and the SDK: skills `getty-bun-integration` and `getty-bun-install`.
