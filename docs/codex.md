# loadguard under Codex

The same plugin works under [Codex](https://github.com/openai/codex) (checked
against the 0.153.4 sources and live with codex-cli 0.153.4): Codex reads its
own `hooks/codex-hooks.json` and fires the same three events. Each
Codex session is confined like a Claude Code session — the `codex` process
goes into its own scope — and the shell commands the model runs are refused
under the same rules, with the same reason, whether they come from Claude
Code or from Codex. `codex exec` and `codex review` are heavy like
`claude -p`. Codex's own
sandbox (`codex-linux-sandbox` and `bwrap`) stays inside the scope and does
not change how commands are counted.

## Install and trust the hooks

Install it from the same marketplace; the lines are in the
[README](../README.md#install).

Codex asks you to trust a plugin's hooks before it runs them — each of the
four, and again whenever `hooks/codex-hooks.json` changes, so also once after
updating from a version that still built a C hook. Until you do, loadguard
is installed but silent: nothing is confined, nothing refused, no error.
`codex exec` cannot grant that trust and skips untrusted hooks without a
word; start `codex` once and accept the prompt (or use its `/hooks`). Without
the TUI, `codex app-server` can grant it: `hooks/list` gives each hook's
`currentHash`, and `config/batchWrite` sets `hooks.state.<key>.trusted_hash`
to it — the same entry `/hooks` writes. Reinstalling the same plugin version
keeps the trust, even when its bundles and starters changed (seen with
codex-cli 0.153.4).

As under Claude Code (see
[Install in detail](install.md#what-the-install-and-the-first-start-do)),
the first session after installing starts while Bun is still downloading:
its first prompt gets no pressure line; refusing, the scope and the watcher
start a few seconds in, once the download is done. The environment
variables under [Configuration](reference.md#configuration) apply
unchanged, read from the environment `codex` was started with.

## Update and remove

To update, run `codex plugin add loadguard@getty` again; to remove it,
`codex plugin remove loadguard@getty`.

## Differences from Claude Code

- **One scope per Codex process.** `codex` and `codex exec` run one session
  per process. A shared app-server — the local daemon behind
  `codex remote-control`, which a new `codex` connects to when it is running,
  or the `codex app-server` behind the VS Code extension — hosts many
  sessions in one process. The first of them confines it; the others share
  that scope and its limit, as a nested `claude -p` shares its parent's.
- **The CLI is not on the model's `PATH`.** Codex does not add a plugin's
  `bin/` to its shell. Run it by its full path from a terminal:
  `~/.codex/plugins/cache/getty/loadguard/<version>/bin/loadguard status`.
  Inside Codex's sandbox `/proc` shows only the sandbox's own processes, so
  `status` there would miss the heavy commands of other sessions. The
  pressure line therefore ends at "Light commands still run." under Codex,
  without pointing at `loadguard status`.
- A refused command reaches the model as
  `Command blocked by PreToolUse hook: <reason>. Command: <command>` —
  Codex's wrapping around the same reason, which loadguard hands over
  without its final period so that the model reads one, not two.
- **Learning is narrower.** It reads the command from the shell Codex
  starts (`bash -c <command>`), which holds the command exactly as the
  model sent it (seen live). But bash replaces itself with the
  last command of such a string, so a lone command or `cd x && cmd` leaves
  no shell to read: under Codex only calls that keep their shell
  (pipelines, `;` lists, loops) are learned. Claude Code's calls always
  keep theirs. For the same reason a command learned under Claude Code
  that Codex later runs as a lone command is refused when it would start,
  but holds no heavy slot while it runs: loadguard finds a learned command
  running only through the shell that carries its text.
