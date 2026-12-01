# Everything runs on the pinned Bun (package.json, gettyBun.bunVersion):
# `bun` on PATH, or `make BUN=/path/to/bun`. dist/ is committed; `make`
# rebuilds it, `make test` is the whole gate: typecheck, the bun:test suite
# in a TMPDIR that must be empty afterwards, and dist/ against a fresh build.

BUN ?= bun

all:
	$(BUN) run build

test:
	$(BUN) run typecheck
	$(BUN) run check-scratch
	$(BUN) run check-dist

.PHONY: all test
