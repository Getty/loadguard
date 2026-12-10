# Goldens: the oracle, frozen (k30)

Until k30 the Python suite compared the TypeScript port with its oracles on
every call: `dist/driver.js` with the C test driver (`-DLOADGUARD_TEST`), the
hook entry with the C hook, `ts/scope.ts` with `lib/loadguard/confine.py`,
the CLI with `lib/loadguard/cli.py`. C and Python are gone; what they answered
on the last run is here, and `ts/test/golden.test.ts` replays `dist/` against
it (`ts/test/golden.ts` holds the format's reader and the comparison).

Recorded 2026-12-01 at the tree after `f7646c6`, from a green run of
`t/test_parity.py` and `t/test_parity_cli.py` (272 tests, 596 in the whole
suite), by a recorder that hooked their comparison functions. It needed the
oracles and went with them: these files are not regenerated. A deliberate
change of behaviour edits the affected lines by hand, and says so in its
commit.

Neutralised 2026-12-10 (k41), by a one-off script, behaviour unchanged:
the recording user's home and name are `/home/user` and `user` (Claude
Code's project folders `-home-user-…`), the calm `/proc` fixture is
`host-recorded-20260926`; the 723 objects that held them, or held one that
did, were re-keyed, and every `trees`/`after` id with them.

## Files

- `<Class>.jsonl`: one call per line, in the order of the Python test class
  of that name (`Cli…`: the classes of `test_parity_cli.py`). `manifest.json`
  holds the line count per class; a class that replays fewer fails.
- `objects.jsonl`: the fixture directories, content-addressed. `{"d": {name:
  id}}` a directory, `{"f": bytes}` a file, `{"l": bytes}` a symlink's
  target, `{"p": mode}` a FIFO; `mode` in octal where it is not the creating
  process's default (the recording ran with umask 002).
- `manifest.json`: `nproc` (the recording host's CPU count: the test driver
  computes the default slot count for it, `LOADGUARD_TEST_NPROC`), `env` (the
  variables every call gets), `host_env` (what each host gives a hook), and
  the byte templates behind `bash`, `codex`, `deny` and `context`.

## A line

| Field | Meaning |
|---|---|
| `test` | the Python test method; omitted: as the line above |
| `entry` | the bundle in `dist/`; omitted: `driver` |
| `args` | its arguments |
| `stdin` | bytes; or `bash` / `codex`: the command inside the template payload |
| `env`, `host_env` | changes to `manifest.env` (`null` removes) |
| `trees`, `after` | fixture directories before the call, and after it where it wrote: object ids by token |
| `flock` | lock files another process held during the call |
| `rc`, `stdout`, `stderr` | the oracle's answer; omitted: 0, empty, empty. `deny` / `context`: stdout is the template around this text |
| `hook` | a `decide ROOT` call that also went through `hook HOST ROOT` |
| `bridge` | a named difference, below |

Bytes are a JSON string, or a list of strings, `{"b64": …}` and `{"rep":
chunk, "n": count}` (a byte or a line repeated). Tokens stand for what
differs per run: `@T0@`, `@T1@` … a fixture directory each, `@REPO@` the
checkout, `@PATH@` the caller's PATH, `@UID@` and `@USER@` the user running
the replay (doctor's linger and delegation rows).

## Named differences

Everything else is compared byte for byte, the files below every fixture
directory included.

- `hook` / `"bridge": "hook-lf"`: the hook entry on the SDK ends its JSON
  with a line feed, the C hook did not; silence stays silence.
- `hook_refused` / `"bridge": "hook-refused"`: a payload no host sends (no
  JSON object with a string `hook_event_name`). The SDK refuses it: exit 0,
  nothing on stdout, one `agent-bun-runtime: HOOK_INPUT_INVALID: …` line.
  The C hook's answer is kept in the line and not compared.
- `oracle_stdin`: bytes follow the JSON object. The SDK stops reading at the
  object's end, so the answer is the C hook's for the object alone.
- `"bridge": "scope"`: `scope-call`; the value or exception class
  `confine.py` gave, compared as JSON.
- `"bridge": "cli-status"`: the last line names the bundle where Python
  named the hook binary; the lines before it are compared.
- `"bridge": "cli-doctor"`: the TS doctor's runtime section (Bun and the
  getty-bun slot) is dropped before the comparison; the golden is Python's
  doctor without its rows about the hook binary, its build and the C
  compiler, in the TS CLI's words (`loadguard forget all`).
- `"bridge": "cli-usage"`: Python printed its usage text; TS must print its
  own (`loadguard help`), with the same exit code.
- CLI arguments are the positional ones (`forget all` for `forget --all`).

## Not frozen

Answers of the live host: `loadguard explain` through the CLI entry,
`confine.js --status`, the report modes without a root. They have structural
tests in `ts/test/`. And one thing the oracle was adjusted for:
`descendants()` listed a fixture's `/proc` in directory order (newest first
on tmpfs); for the recording both sides listed it in PID order, as the
kernel does, and `ts/scope.ts` keeps doing so.
