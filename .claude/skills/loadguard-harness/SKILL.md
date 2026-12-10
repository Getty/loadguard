---
name: loadguard-harness
description: Use when changing loadguard's hook payloads, plugin manifests or harness adapters — Claude Code hook contract, Codex plugin (k11), shell wrappers.
user-invocable: false
---

# loadguard — harness adapters

loadguard runs under two harnesses. The decision is the same everywhere; the
protocol is not. This skill holds the per-harness wire format: hook lines,
payload shapes, event names, sandbox and trust quirks, the shell wrappers.

- **Claude Code** — the reference. `hooks/hooks.json` is its file alone.
- **Codex (k11)** — `.codex-plugin/plugin.json` = `.claude-plugin/plugin.json`
  plus `version` and `hooks`, which names `hooks/codex-hooks.json`.

Details and file:line: `docs/design.md` (Codex, k11).

## The host is the entry's argument

`dist/hook.js claude-code|codex`, `dist/confine.js claude-code|codex`: the
hook line names the host, `codecFor()` (`ts/host.ts`) picks the SDK codec
(`@getty/agent-bun-runtime/claude-code`, `/codex`), and the codec reads the
payload and writes the host's JSON, ending in a line feed. Never detect the
host from the payload or the environment: Codex sets `CLAUDE_PLUGIN_ROOT`
too ("the host is the argument, never the payload or the environment" in
`ts/test/hook.test.ts`). A missing or unknown argument is a silent
pass-through. `fromCodex()` in `ts/decide.ts` guesses the host from a
payload; it serves only the driver's `decide ROOT` and the report modes
(`explain`), never an entry.

Both hosts took the entries live on the lab host (k25: Claude Code 2.1.333,
Codex 0.148.0, temp homes): deny and context line with the trailing LF,
confinement, watcher. An installed plugin in a real home has not run yet.

## Wiring (k23)

Both hook files run the bundles in `dist/` on the pinned Bun through
`bootstrap/getty-bun.sh` (skills `getty-bun-install`, `getty-bun-integration`),
shell form, the host as the entry's argument; `ts/test/wiring.test.ts` pins
every line and runs it. Linux only: `gettyBun.platforms` and the pin block's
`# platforms linux`; elsewhere the starter exits 0.

| Hook | Line | Timeout |
|---|---|---|
| PreToolUse on Bash, UserPromptSubmit, SessionStart status line | `sh "<root>/bootstrap/getty-bun.sh" run-ready dist/hook.js <host> \|\| exit 0` | 5 s |
| SessionStart confine, `async` | `sh "<root>/bootstrap/getty-bun.sh" run dist/confine.js <host>` | 600 s |

- **5 s and `run-ready` on the hot hooks.** They run before every Bash call
  and prompt and must never wait for a download: without a slot `run-ready`
  exits 0 and installs nothing, so until the first install is done loadguard
  lets everything through. 5 s only bounds a hang (a timed-out hook passes).
- **600 s and `run` on the async SessionStart.** The one hook that installs
  Bun: above the lock wait (300 s) plus one download, as the contract asks of
  every installing hook (L2). Async, so no session waits for it.
- **`|| exit 0` on the hot hooks.** The starter exits 1 for its own failures
  (a slot that does not match the pin, a bad `GETTY_HOME`, an unsupported
  machine) and dash exits 2 when the starter file is gone — on PreToolUse a
  block of every Bash call in a session that outlives its plugin directory.
  The tail makes all of that a silent pass-through; the `getty-bun: ` line
  still goes to stderr, and `loadguard doctor` shows the slot. The confine
  line has no tail: a failed install is one visible error per session start.
- Codex: `${PLUGIN_ROOT}`, host `codex`, and `"commandWindows": "exit 0"`
  (nothing on Windows, valid in PowerShell and cmd). Claude Code has no
  per-OS field and gets the same `sh` line everywhere; no `getty-bun.cmd`
  polyglot, which would cost a bash re-run per hook under dash. On macOS the
  starter exits 0 by its `# platforms linux` (one `getty-bun: ` line on
  stderr). Under Git Bash it hands over to `getty-bun.ps1`, which does the
  same (read in the starters, not run on Windows).
- `bin/loadguard` is `exec sh …/getty-bun.sh run dist/cli.js "$@"`: a CLI
  started by hand may install, and says why when it cannot (exit 1).
- The starters under `bootstrap/` are byte copies of the `getty-bun-install`
  render and never edited by hand ("the starters" in the wiring test). The
  entries take positional arguments only (`confine.js <host> --status` is
  for debugging, never in a hook line).

## Claude Code

- Input: JSON on stdin — `hook_event_name`, `session_id`, `cwd`, `tool_name`,
  `tool_input.command`, `tool_input.run_in_background`, …
- Output on stdout, exit 0:
  `{"hookSpecificOutput": {"hookEventName": "PreToolUse", "permissionDecision":
  "allow"|"deny"|"ask", "permissionDecisionReason": "…", "updatedInput": {…}}}`.
  `updatedInput` **replaces** `tool_input`, no merge (recorded k7, Claude Code
  2.1.283, `ts/test/fixtures.test.ts`): a key left out is gone. Copy every key of
  the incoming `tool_input` — only those the model set are there — and change
  `command`. It takes effect without `permissionDecision`. Permission rules are
  checked against the **rewritten** command (k3, live): a rewrite breaks the
  user's allow rules. k7's opposite reading came from `echo`, which is auto-approved.
- The deny reason is shown to the model. With the context line it is loadguard's
  only voice: short, numbers, one concrete alternative. The handler returns
  an SDK effect (`tool-permission` deny, `add-context`, `no-decision`); the
  codec writes the JSON and its final line feed.
- `UserPromptSubmit`/`SessionStart` (k6): same starter and entry, branching on
  `hook_event_name`. Output `{"hookSpecificOutput": {"hookEventName": "<event>",
  "additionalContext": "…"}}` — a system reminder next to the prompt / before
  the first one. Plain stdout reaches the context too, but Codex (k11) rejects
  unknown top-level keys: only `hookSpecificOutput`. Synchronous: async context
  arrives a turn late and `-p` kills it. Exit 2 on UserPromptSubmit blocks and
  erases the user's prompt — never. State facts, not orders: text framed as
  system instructions can trip prompt-injection defenses (docs).
- A timed-out hook does **not** block the command (docs, checked k4): a slow hook
  is a pass-through, so the deny path must be the fast one.
- Field names drift between Claude Code versions. Before relying on one, confirm it
  against https://code.claude.com/docs/en/hooks (or ask the `claude-code-guide`
  agent) and pin what you verified in a test fixture.
- `allow` skips the user's permission prompt. loadguard must never grant what the
  user's settings would not: when rewriting without an opinion on permission, omit
  `permissionDecision` rather than sending `allow`.
- Every call runs as
  `bash -c 'source <snapshot> && eval <cmd> && pwd -P >| <cwd-file>'`: a child
  shell loses `cd` and snapshot functions (k3, live) — that is why the hook
  never rewrites the command. The wrapper (Claude Code 2.1.283, recorded in
  `t/fixtures/shells/`) is
  `… && eval '<cmd>'[ < /dev/null] && pwd -P >| /tmp/claude-XXXX-cwd`, a quote
  written `'"'"'`; read the word as the shell would, anything else = unknown
  form, nothing learned.

## Codex (k11)

Verified against the codex-rs `rust-v0.153.4` sources (= `codex-cli 0.153.4`);
details and file:line in `docs/design.md` → Codex (k11).

- `.codex-plugin/plugin.json` = `.claude-plugin/plugin.json` + `version` +
  `hooks`; "the manifests" in `ts/test/wiring.test.ts` pins every shared
  field. The version lives only in the Codex manifest; the Claude Code
  manifest carries none (Claude Code takes it from the commit).
- Codex drops `args`, substitutes `${CLAUDE_PLUGIN_ROOT}`/`${CLAUDE_PLUGIN_DATA}`
  (and `PLUGIN_*`) in the command text and env, runs `<shell> -c <command>` with
  codex's own env, outside the sandbox: its file is shell form only. Top level
  of the hook file: only `description`/`hooks`. Output structs deny unknown
  fields.
- Shell tool → PreToolUse `tool_name: "Bash"`, `tool_input: {"command"}` only.
  Same deny JSON, same context JSON, same decision. Codex wraps a deny as
  `Command blocked by PreToolUse hook: {reason}. Command: {cmd}`, so its
  reason drops the final period; its context line drops "; see `loadguard
  status`" (k14; `objection()` and `situation()` take the host as a flag).
  Claude Code's bytes never change ("the bytes, whatever environment the
  other host would give" in `ts/test/hook.test.ts`, and the goldens
  `HookEntry.jsonl`, `CodexPayloads.jsonl`).
- Payload: `turn_id`, a string, on PreToolUse/UserPromptSubmit (Codex
  extension, `schema.rs:280-281, 569-570`; the codec refuses any other
  type); SessionStart has none (499-510). Codex sets `PLUGIN_ROOT` and
  `CLAUDE_PLUGIN_ROOT` to the same path for every plugin hook
  (`discovery.rs:262-270`). Claude Code already has `turn_id` on
  MessageDisplay.
- `codex exec|e|review` = `Kind.AGENT` like `claude -p`: heavy to start, no slot
  (`review` is exec in its own process, `cli/src/main.rs:1160-1174`). Commands
  run codex → `codex-linux-sandbox` → bwrap → helper (comm `codex`, argv[0]
  `codex-linux-sandbox`) → `bash -c` → …: helpers are light and hide nothing
  (`procs/codex-session.json`).
- The call is found in argv[2], not in a shell wrapper (confirmed live
  2026-09-27, `t/fixtures/shells/codex.json`); bash 5.2 execs the last command
  of `-c`, so a lone Codex command has no shell — it is not learned, and it
  holds no slot as a learned one (documented, not rebuilt from argv).
- A shared `codex app-server` daemon hosts many threads: one scope for all
  (already-confined rule), never skipped.
- Plugin `bin/` is not on Codex's shell PATH; in its sandbox `/proc` is the
  sandbox's PID namespace. Hooks run only after the user trusts them (per
  handler; a changed hook file asks again; `codex exec` cannot grant it and
  skips untrusted hooks without a word). Hence the SHA-256 of
  `hooks/codex-hooks.json` in the wiring test ("codex-hooks.json is
  unchanged"): change the file only on purpose.
