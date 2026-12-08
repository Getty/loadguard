[![loadguard — a llama in a guard's cap and dungarees holds up a hand and lowers a barrier in front of a robot choking on a heap of capsules, while pipes drop single capsules to small robots cheering at their desks](https://raw.githubusercontent.com/Getty/loadguard/main/assets/github.png)](https://github.com/Getty/loadguard)

# loadguard

> **The model can't feel the box swapping. The kernel can.**

`loadguard` is a Claude Code plugin that keeps AI-issued shell commands from
taking down the host they run on. Each Claude Code session runs inside its own
systemd scope with memory and CPU limits, so one runaway command hits a wall
inside that session instead of dragging the whole machine into swap.
When memory runs short, or too many heavy commands already run across all
sessions, it refuses the next heavy one — a test suite, a build, a new
headless `claude`, or a command that once took a fifth of the RAM — and
tells the model why, with the numbers and a lighter alternative.

Linux only. The same plugin runs under [Codex](docs/codex.md). On macOS
and Windows its hooks do nothing and download no Bun; under Claude Code on
Windows without Git Bash they may show a hook error, so disable it there
(see [Requirements](docs/install.md#requirements)).

## Install

You need Linux with cgroup v2 and a systemd user manager, and linger for
your user (`loginctl enable-linger`); details in
[Requirements](docs/install.md#requirements).

Inside Claude Code:

```
/plugin marketplace add https://github.com/Getty/marketplace.git
/plugin install loadguard@getty
```

Or from a shell, the same two steps:

```sh
claude plugin marketplace add https://github.com/Getty/marketplace.git
claude plugin install loadguard@getty
```

Under Codex:

```sh
codex plugin marketplace add https://github.com/Getty/marketplace.git
codex plugin add loadguard@getty
```

## First run

Start a new session: it is confined from then on. The first session start
downloads Bun in the background; until it is there nothing is refused and
no pressure line is shown. Then ask loadguard itself. Claude Code puts the
plugin's `bin/` on the `PATH` of its Bash tool, so in a session the lines
below work as they stand; from a terminal, run it by its full path,
`~/.claude/plugins/cache/getty/loadguard/<version>/bin/loadguard`:

```sh
loadguard doctor              # can loadguard work on this host?
loadguard status              # memory pressure, swap, heavy slots, this session's scope
loadguard explain 'make test' # what the hook would do with it now; nothing is executed
```

Under Codex, start `codex` once and accept the prompt to trust the
plugin's hooks; until you do, loadguard is installed but silent. Codex
does not put the CLI on the model's `PATH`; run it by its full path
([Codex](docs/codex.md)).

## More

- [How it works](docs/how-it-works.md) — the problem, the session scope,
  refusing, learning, the pressure line
- [Install in detail](docs/install.md) — requirements, what the first start
  downloads, updating from a version that still built a C hook
- [Configuration and CLI](docs/reference.md) — the environment variables
  and the `loadguard` commands
- [Codex](docs/codex.md) — trusting the hooks, differences from Claude Code
- [Develop](docs/development.md) — build and test; the
  [design](docs/design.md) with the measurements behind each decision

## Update

To update, run `claude plugin update loadguard@getty` and start a new
session. Under Codex, run `codex plugin add loadguard@getty` again. Coming
from a version that still built a C hook: see
[Update](docs/install.md#update).

## Turn it off

- **Confinement only:** start `claude` with `LOADGUARD_CONFINE=0` in its
  environment. Only the exact value `0` switches it off; anything else keeps
  the default.
- **Refusing and the pressure line:** start `claude` with
  `LOADGUARD_THROTTLE=0`, same rule.
- **Learning:** `LOADGUARD_LEARN=0`, same rule; `loadguard forget all`
  empties the list.
- **The whole plugin:** `claude plugin disable loadguard@getty`, or
  `claude plugin uninstall loadguard@getty`; under Codex,
  `codex plugin remove loadguard@getty`.

Each takes effect for new sessions. A session that is already confined stays
in its scope until it ends.

## License

Copyright (c) 2026 Torsten Raudssus.

This is free software; you can redistribute it and/or modify it under the
terms of the [Artistic License 2.0](LICENSE).
