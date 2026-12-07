# Install in detail

The install lines themselves are in the [README](../README.md#install); this
page has what they need and what happens after.

## Requirements

- **Linux with cgroup v2 and a systemd user manager.** The memory controller
  must be delegated to `user@<uid>.service`; check with
  `cat /sys/fs/cgroup/user.slice/user-$UID.slice/user@$UID.service/cgroup.controllers`
  — it has to list `memory`. `busctl` comes with systemd.
- **Linger** for your user: `loginctl enable-linger`. Without it the user
  manager stops at your last logout and takes its scopes along — including a
  `claude` you left running in `screen` or `tmux`. loadguard therefore does
  not confine without linger.
- **`sh`, and once the tools to fetch Bun:** `curl` or `wget`; to unpack
  it Info-ZIP `unzip`, `bsdtar` or `python3` (BusyBox's `unzip` does not
  count, nor a `python3` without its `zipfile` and `shutil` modules, such as
  Debian's `python3-minimal` alone); `sha256sum` or `shasum`, `flock` and
  `mktemp`. A Debian or Ubuntu desktop has all of them; on a minimal system
  install `unzip` (`sudo apt-get install unzip`). If one is missing, the
  download does not start and the install ends with one `getty-bun: …` line
  naming it; `loadguard doctor` (see [CLI](reference.md#cli)) shows that line.
  loadguard runs on Bun 1.4.5, which it installs itself: the first session
  start downloads it once (about 40 MB, about 100 MB unpacked) from Bun's
  GitHub releases, checks its SHA-256 and puts it under
  `~/.getty/runtimes/bun/1.4.5/` (`GETTY_HOME` moves that directory). Other
  Getty plugins that pin the same version share it. It is never put on your
  `PATH` and does not touch a Bun you installed yourself. Nothing is
  compiled on your machine, and loadguard itself runs no Python: there is no
  C compiler and no Python package to install.

macOS, Windows and containers without a user manager are not supported; there
the plugin does nothing. On macOS and on Windows every hook ends with exit 0
and no Bun is downloaded. Under Claude Code on Windows that still starts a
shell for each hook, and without Git Bash it may show a hook error (not
tried); disable the plugin there.

## What the install and the first start do

loadguard comes from Getty's marketplace, which carries every Getty plugin.
The marketplace is a public https address: Claude Code fetches it with
`git`, which has to be installed, but no GitHub account and no SSH key are
needed. New sessions are confined from then on.
The first session start downloads Bun in the background (see
[Requirements](#requirements)); that took a few seconds on a fast line. Until
it is there nothing is refused and no pressure line is shown; the session is
confined and gets its watcher as soon as the download is done. If the
download fails (no network, a missing tool), nothing is refused and the next
session start tries again. `loadguard doctor` shows whether everything is in
place, and names a missing tool.

## Update

Nothing is built on your machine; an update that pins a newer Bun
downloads it once, next to the old one.

Updating from a version that still built a C hook: Python and the C compiler
are no longer needed. The hook binary such a version built in the plugin's
data directory is not used any more and can be deleted. The learned list is
kept. `forget --all` and `--help` became `forget all` and `help`.
