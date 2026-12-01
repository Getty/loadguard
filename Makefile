# Local build of the C hook into build/bin/: the parity oracle of the Python
# suite until k30. The installed plugin no longer builds or runs it (k23: the
# hooks run dist/ through bootstrap/getty-bun.sh); flags and staleness live in
# lib/loadguard/build.py, not here. The parity tests need the pinned Bun:
# $LOADGUARD_BUN or `bun` on PATH, else they skip.

all:
	python3 hooks/loadguard-build --foreground build

test:
	python3 -m unittest discover -s t -v

clean:
	rm -rf build

.PHONY: all test clean
