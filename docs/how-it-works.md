# How loadguard works

What it does and why, for the curious; to install it, see the
[README](../README.md).

## The problem this solves

An agent that runs `bash` does not see the machine. It sees an exit code, some
output, and — when the host is thrashing — a command that takes a very long
time. So it waits, or starts another session to help, and the load compounds.

loadguard started from a 4-core, 8 GB workstation that had to be power-cycled
repeatedly while several Claude Code sessions worked on it. A watchdog recorded
54 snapshots whenever the load average crossed 20. The pattern before each
hard reboot:

- **Swap full.** 11 GB of swap (zram plus a swapfile), 100 % used in 33 of the
  54 snapshots.
- **Memory pressure off the scale.** PSI memory `full avg10` — the share of
  time *every* task was stalled waiting for memory — above 45 % in every thrash
  snapshot, up to 84 %. In the calm ones it stayed at about 2 % at most; there
  was nothing in between.
- **Load average up to 85** on 4 cores, most of it tasks stuck waiting for
  pages to come back from swap.
- **One command was enough.** In one snapshot a single `perl -e` one-liner
  held 3.8 GB resident — 48 % of RAM. Not a test suite, not a build: a
  harmless-looking one-liner.

That last point shapes the design. Recognising "heavy" commands by pattern is
not enough; the limit has to cover every command an agent runs. A pattern can
only decide how strict to be.

## How it works

On `SessionStart`, loadguard moves the `claude` process (or `codex`) into a
transient systemd user scope:

```
app-loadguard.slice/loadguard-<session>-<pid>.scope
```

with `MemoryHigh`, `MemoryMax`, `MemorySwapMax` and `CPUWeight` set
(defaults in [Configuration](reference.md#configuration)). Everything the
session starts afterwards — shell commands, subagents, MCP servers —
inherits the scope. A command that outgrows it is throttled at
`MemoryHigh` and, at `MemoryMax`, killed by the kernel inside the scope, which
picks the largest process there — normally the outlier, not `claude`.
`OOMPolicy=continue` keeps that kill from taking the rest of the session with
it. On the workstation above, the defaults leave no room for the 3.8 GB
one-liner next to `claude`: it would be killed alone.

**Why the session and not each command.** The obvious design is a `PreToolUse`
hook that rewrites every command into `systemd-run --scope … -- bash -c '…'`.
It was built and tested live, and it does not work:

- Claude Code checks permission rules against the **rewritten** command. Every
  `Bash(git:*)`-style allow rule you have stops matching.
- Claude Code runs each command in a shell that sources a snapshot of your
  shell and records the working directory afterwards. A child shell inside a
  scope loses `cd` and those functions.

So loadguard never rewrites a command. Permissions, working directory, exit
codes, output and `run_in_background` behave exactly as without it; the limit
costs nothing per command.

### Refusing heavy commands

Before every `Bash` call the hook looks at the command. Light commands —
`git status`, `ls`, `cat`, anything not on the list below and not learned —
pass at once; the only file the hook reads for them is the learned list
([below](#learning-what-is-heavy)). A **heavy** command is refused when

- the host is under memory pressure: PSI memory `full avg10` at or above 10 %,
  or all swap (zram and swapfile together) at least 90 % used; or
- every **heavy slot** is taken: at least `max(1, nproc/2)` heavy commands
  already run in confined sessions — any session, not just this one.

Heavy means the command runs `prove`, `make … test`, `dzil test|build|release`,
`cpanm`, `docker|podman build|run`, `cargo build|test`, `npm test`,
`perlbench`, or starts a headless agent session: `claude -p`/`--print`/`--bg`,
`codex exec` or `codex review` — or it is a command loadguard has learned. It is
recognised in command position —
`cd x && FOO=1 nice prove -lr t/` is heavy, `git log --grep=prove` or a
heredoc that mentions `make test` is not. A running command holds one slot
however many processes it spawns; a nested `claude -p`, `codex exec` or
`codex review` holds none, but what it runs does.

The model sees the refusal as a failed tool call,
`PreToolUse:Bash hook error: <reason>`, with the reason telling it what is
going on:

```
loadguard: heavy command refused (dzil test): 2/2 heavy slots busy (prove -lr t/ in ~/dev/sunriser; make test in ~/dev/p5-foo), memory pressure full=0.0% (limit 10%), swap 60% used (limit 90%), zram 97% full.
Wait for one to finish, then retry; light commands (git status, ls, cat) still run. When you retry, run a single test file instead of the whole suite.
```

A smaller run is advice for the retry, not a way around the wait: it is a
heavy command too. Under memory pressure the reason suggests no test run at
all, not even a single file — every run adds memory, and one `perl` was
enough to take that machine down. It says to wait; light commands still run.

The thresholds come from the 54 snapshots above: memory `full avg10` never
exceeded 2.03 % in the calm ones and never fell below 45.47 % in the thrashing
ones; swap stayed at or below 68 % calm and reached 92–100 % thrashing. Since
then every recorded snapshot is checked against them by
`ts/test/incidents.test.ts` (it skips where the snapshot directory is not set).
The hook runs on Bun, and most of its cost is Bun starting: on an 8-core
machine the hook line took a median of 24 ms for a light command and 35 ms for
a heavy one, on a slower 16-vCPU virtual machine 46 to 104 ms for a light one.
`sh ts/latency.sh` in the plugin's directory measures it on your host. Under
memory pressure it does not look at other processes at all — reading them can
itself stall on swap.

### Learning what is heavy

A fixed list cannot know every command that eats memory. So each confined
session also gets a watcher: a small detached process on the same runtime, inside
the session's scope, that looks every 2 seconds at the resident memory of
each `Bash` call — the shell Claude Code (or Codex) runs the call in, and
everything below it, added up. When one call reaches 20 % of RAM
(`LOADGUARD_LEARN_RSS`), its exact command text goes into
`~/.local/state/loadguard/learned.jsonl` at once, before a thrash can take
the lesson with it. From then on the hook treats that text as heavy:
refused under memory pressure or with every slot busy, holding a slot while
it runs. The reason says why:

```
loadguard: heavy command refused (learned: peaked at 3.4 GiB RSS on 2026-09-21): memory pressure full=59.9% (limit 10%), swap 100% used (limit 90%).
Wait and retry later; light commands (git status, ls, cat) still run.
```

Exact means exact: `cd x && make bench` and `make bench` are two commands,
and a changed flag makes a new one. Commands the fixed list already calls
heavy are not learned. The first run of anything is never caught — the
session's memory limit is what stops that one. The list is shared by all
sessions and by Claude Code and Codex, keeps at most 100 commands (the one
longest not seen big goes first), and is yours to read and trim:
`loadguard learned`, `loadguard forget <n>`. The watcher reads two kernel
files per process (`stat`, `statm`) and a call's command line once, when it
crosses the limit; it ends as soon as its session does. A full list of 100
short commands added about 0.13 ms to a light command in the earlier C hook;
on Bun that share has not been measured apart. The command is read from
Claude Code's bash wrapper as recorded (2.1.283); its zsh wrapper
(`SHELL=zsh`) has not been recorded, and should it differ, calls under zsh
are not learned.

### Telling the model before it tries

While memory is under pressure — the same test as above: PSI memory
`full avg10` at or above 10 %, or all swap at least 90 % used — every prompt
and every session start carries one line for the model:

```
loadguard: memory pressure full=59.9% (limit 10%), swap 100% used (limit 90%). Heavy commands refused until it eases: prove, make test, builds, new claude -p/--bg. Light commands still run; see `loadguard status`.
```

Otherwise loadguard says nothing: no line, not a single token of context.
Busy heavy slots alone do not add the line — the host is fine then, a slot
frees up soon, and a refused command says so when it happens. The line is
repeated on every prompt while the pressure lasts. It reaches the model as
`additionalContext` of the `UserPromptSubmit` and `SessionStart` hooks, from
the same hook, which reads two kernel files for it and no process list. `LOADGUARD_THROTTLE=0` turns it off along with the refusals.

Things loadguard leaves alone on purpose:

- A session that is already in a `loadguard-*.scope` — a resumed or compacted
  session, or a `claude -p` started from a confined one. A nested `claude`
  shares its parent's limit instead of escaping it.
- Anything it cannot do cleanly. No systemd, no cgroup v2, no delegated memory
  controller, no linger, any error: the session runs unconfined, and nothing
  is printed. A broken guard must not break every session on the host.

## Status

Built:

- **Session confinement** (above), with limits from environment variables.
- **The `PreToolUse` hook on `Bash`**, a TypeScript bundle shipped with the
  plugin and run on a pinned [Bun](https://bun.sh) (see
  [Requirements](install.md#requirements)). It refuses heavy commands under
  memory pressure or with every heavy slot busy (above) and lets everything
  else through unchanged. Whenever it cannot run — Bun not installed yet, a
  payload it cannot read, any error of its own — it exits 0 and nothing is
  refused.
- **The pressure line** (above) on `UserPromptSubmit` and `SessionStart`,
  from the same bundle: one line while memory is under pressure, nothing
  otherwise.
- **Learning heavy commands** (above): a watcher per session learns the
  exact text of a call that reached 20 % of RAM; the hook refuses it like a
  listed one from then on.
- **The CLI** ([Reference](reference.md#cli)): `loadguard status`,
  `doctor`, `explain '<cmd>'`, `learned`, `forget`.
- **Codex support** ([Codex](codex.md)), built against the Codex 0.153.4
  sources and confirmed in a live run with codex-cli 0.153.4: the session is confined,
  the pressure line arrives, heavy commands are refused, and the shell
  holds the exact command text that learning reads. The Bun version of the
  hooks ran under codex-cli 0.148.0 with a stand-in for the model.

The design, with the measurements behind each decision, is in
[`design.md`](design.md).
