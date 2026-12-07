# Develop

```sh
bun install --frozen-lockfile   # dev dependencies, Bun 1.4.5
make                            # rebuild dist/ from ts/
make test                       # typecheck, tests, dist/ equals a fresh build
make check-starters             # bootstrap/ equals the getty-bun-install render (after skilletor sync)
sh ts/latency.sh                # what the PreToolUse hook costs on this host
```

TypeScript in `ts/`, bundled into the committed `dist/` and run on the pinned
Bun through the [getty-bun](https://github.com/Getty/agent-bun-runtime)
starters in `bootstrap/`, which are copies and never edited here. The tests
run on recorded snapshots and payloads — never by putting real load on the
machine; `t/golden/` holds the answers of the earlier C and Python
implementation, which the bundles must still give.
