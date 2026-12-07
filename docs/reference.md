# Reference: configuration and CLI

## Configuration

Environment variables, from the environment `claude` was started with. The
confinement ones and `LOADGUARD_LEARN_RSS` are read when a session starts,
the refusal ones on every `Bash` call and, for the pressure line, on every
prompt and session start.
Values are integers; a trailing `%` is accepted. An invalid or
out-of-range value falls back to the default.

| Variable | Default | Sets |
|---|---|---|
| `LOADGUARD_MEMORY_HIGH` | `30` | `MemoryHigh`, % of `MemTotal` — above this the session is throttled |
| `LOADGUARD_MEMORY_MAX` | `40` | `MemoryMax`, % of `MemTotal` — above this the kernel kills inside the scope |
| `LOADGUARD_MEMORY_SWAP_MAX` | `10` | `MemorySwapMax`, % of `MemTotal` (`0` allowed) |
| `LOADGUARD_CPU_WEIGHT` | `50` | `CPUWeight`, 1–10000 (systemd default: 100) |
| `LOADGUARD_CONFINE` | — | `0` turns confinement off |
| `LOADGUARD_PSI_FULL` | `10` | refuse heavy commands at this memory PSI `full avg10`, 1–100 % |
| `LOADGUARD_SWAP_USED` | `90` | … or at this much of all swap used, 1–100 % |
| `LOADGUARD_HEAVY_SLOTS` | `nproc/2`, at least 1 | heavy commands allowed at once across all confined sessions |
| `LOADGUARD_THROTTLE` | — | `0` turns refusing and the pressure line off |
| `LOADGUARD_LEARN_RSS` | `20` | learn a `Bash` call once its processes together hold this share of `MemTotal`, 1–100 % |
| `LOADGUARD_LEARN` | — | `0` turns learning off: no watcher, and the learned list is ignored |

The limit is per session, and `claude` itself (about 300 MB) counts against
it. To see where a session landed:

```sh
systemctl --user list-units 'loadguard-*'
```

## CLI

The plugin's `bin/` is on the `PATH` of Claude Code's Bash tool while the
plugin is enabled, so the model can ask loadguard itself — and so can you,
from a session or with the full path
(`~/.claude/plugins/cache/getty/loadguard/<version>/bin/loadguard`).

| Command | Answers |
|---|---|
| `loadguard status` | memory pressure, swap, zram, the limits in effect, heavy slots busy and who holds them, whether this session is confined |
| `loadguard explain '<command>'` | what the hook would do with this Bash command right now — a dry run, nothing is executed |
| `loadguard doctor` | whether loadguard can work on this host; exits 1 if something that should work does not |
| `loadguard learned` | the learned commands: number, peak memory, when last seen big, where, the exact text |
| `loadguard forget <n>…` / `forget all` | drop learned commands by their number in `learned`, or all of them |

```
$ loadguard status
memory:  PSI full 0.00% (limit 10%), some 0.31%; swap 60% used (limit 90%); zram 97% full
slots:   1/2 heavy busy
         prove -lr t/ in ~/dev/sunriser
heavy:   a heavy command would run now
session: confined in loadguard-7085681a-2882634.scope
hook:    decided in-process by /home/you/.claude/plugins/cache/getty/loadguard/<version>/dist/cli.js, the hook's own code

$ loadguard explain 'dzil test'
heavy:   yes (dzil test)
memory:  PSI full 0.00% (limit 10%), some 0.31%; swap 60% used (limit 90%); zram 97% full
slots:   2/2 heavy busy
         prove -lr t/ in ~/dev/sunriser
         make test in ~/dev/p5-foo
verdict: deny; the model is told:
         loadguard: heavy command refused (dzil test): 2/2 heavy slots busy (prove -lr t/ in ~/dev/sunriser; make test in ~/dev/p5-foo), memory pressure full=0.0% (limit 10%), swap 60% used (limit 90%), zram 97% full.
         Wait for one to finish, then retry; light commands (git status, ls, cat) still run. When you retry, run a single test file instead of the whole suite.
```

The answers come from the hook's own code, bundled into the CLI, so the CLI
and the hook cannot disagree. The limits are read from the CLI's own
environment — the session's, when the model runs it. Under memory pressure
`status` does not look at running processes, just as the hook does not:
reading them can stall on swap. The CLI never refuses anything.

Arguments are plain words: `loadguard help`, `loadguard forget all`. `explain`
without a command reads it from standard input, which is how to ask about a
command that starts with `-`. `doctor` also says whether the pinned Bun is in
place. The CLI runs on that same Bun: started by hand before any session has
installed it, it downloads it first, and if that fails it ends with one
`getty-bun: …` line and exit 1.
