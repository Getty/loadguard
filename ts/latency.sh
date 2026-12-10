#!/bin/sh
# Measure what the PreToolUse hook costs on this host (k25), against the
# release limits (Getty, 2026-12-05). Warm, the hook line as a host runs it,
# sh and the starter included, as a multiple of a bare Bun start: median of
# light and of deny <= 5 x the median of `bare`, heavy <= 10 x. Cold, one
# first call <= 1 s. A multiple, not a fixed time: the Bun start is the
# host's, and on the recording host its speed swings by a factor of two from one
# run to the next, the hook line with it.
#
#   sh ts/latency.sh [N] [json] [install] [cold [drop]] [force]
#
#   N        calls per series, 1..1000 (default 30)
#   json     one JSON line on stdout instead of the table
#   install  install the pinned Bun first if the store has none
#            (`getty-bun.sh ensure`: one download of about 40 MB)
#   cold     also time one first call, before any Bun has run here
#   drop     with cold, as root: drop the page cache first (see below)
#   force    measure although memory is under pressure
#
# Needs only the checkout: bootstrap/getty-bun.sh, dist/, hooks/hooks.json,
# t/fixtures/bash-plain.json and t/fixtures/bare.js. No dev dependencies, no
# Bun on PATH.
#
# The store. The Bun is the slot of the store the starter finds: $GETTY_HOME
# if set, else ~/.getty, the one the installed plugin's hooks use. Without
# `install` nothing is ever written: a store without the slot ends the run
# (exit 2). With `install` the slot goes into that same store, so to leave
# the user's store alone set GETTY_HOME to a directory of your own. The
# first line on stderr names the store used.
#
# What is measured, one process at a time, never two at once:
#   light   the PreToolUse line of hooks/hooks.json as a host runs it
#           (`/bin/sh -c '<line>'`), the recorded payload of `pwd` on stdin
#   heavy   the same with `make test`, under this host's limits: the path
#           with the pressure reading and the /proc scan
#   deny    the same with LOADGUARD_PSI_FULL=1 LOADGUARD_SWAP_USED=1; only
#           where that forces a deny (1 % of swap used is enough), else
#           reported as not measured. No load is produced to get one.
#   bundle  dist/hook.js directly on the slot's Bun, no sh, no starter:
#           light minus bundle is what sh and the starter cost
#   bare    t/fixtures/bare.js, an empty file, on the slot's Bun with the
#           flags the starter starts an entry with: the baseline
# N calls each after one unmeasured call, interleaved; min, median, p90
# and max in ms, and per series what it adds (its median minus the median
# of bare) and its multiple of bare (its median over that of bare); sh and
# the starter apart, light minus bundle. Timing: dash has no clock, so the
# warm series are timed by dist/latency.js (ts/timing.ts) on the slot's
# Bun, Bun.nanoseconds() around each spawn. The verdict holds the multiple
# of light, heavy and deny against their limits; bundle and bare are never
# the gate.
#
# cold. The one call is timed by this script from /proc/uptime (read with
# the shell's own `read`, 10 ms steps), because any Bun started before it
# would have loaded the binary. It is a cold figure only if the page cache
# was dropped just before:
#
#     sync; echo 1 > /proc/sys/vm/drop_caches          (as root)
#     sudo sh -c 'sync; echo 1 > /proc/sys/vm/drop_caches'
#
# The script never does that on its own. `cold` alone prints the command
# and times the first call with the cache as found; `cold drop` runs it,
# and only as root. Dropping the page cache evicts every clean cached file
# page of the whole host: every running program reads its files from disk
# again, and a host short of memory pays for that with I/O it does not
# have. Do not do it while sessions are working, a build or a test run is
# going, or memory or I/O pressure is already up. A slot on tmpfs (a store
# under /tmp on many hosts) cannot be made cold: `cold` refuses it.
#
# Pressure. With memory `some avg10` at 10 % or more the run would measure
# the thrash and add to it: it ends (exit 2) unless `force` is given.
#
# Exit: 0 within the limits, 3 over one, 2 not measured (usage, no slot,
# pressure, a call that did not answer as a working hook does), 1 the
# starter failed (its `getty-bun: ` line says why).
#
# $LOADGUARD_LATENCY_PSI names another file than /proc/pressure/memory:
# for the tests of this script only.
set -u

usage() {
  echo "usage: sh ts/latency.sh [N] [json] [install] [cold [drop]] [force]" >&2
  exit 2
}

stop() {
  echo "loadguard latency: $1" >&2
  exit 2
}

drop_command="sync; echo 1 > /proc/sys/vm/drop_caches"

n=30 format=text install= cold= drop= force=
for arg; do
  case $arg in
    json) format=json ;;
    install) install=1 ;;
    cold) cold=1 ;;
    drop) drop=1 ;;
    force) force=1 ;;
    '' | *[!0-9]* | 0*) usage ;;
    *)
      [ "${#arg}" -le 4 ] && [ "$arg" -le 1000 ] || usage
      n=$arg
      ;;
  esac
done
[ -z "$drop" ] || [ -n "$cold" ] || usage
# The install's own check starts the Bun it unpacked: no cold figure after it.
[ -z "$install" ] || [ -z "$cold" ] || stop "install and cold do not go together: install first, then measure cold in a second run"

case $0 in
  */*) dir=${0%/*} ;;
  *) dir=. ;;
esac
root=$(CDPATH='' cd -- "$dir/.." 2>/dev/null && pwd) || stop "cannot locate the checkout of $0"
starter=$root/bootstrap/getty-bun.sh
payload=$root/t/fixtures/bash-plain.json
for f in "$starter" "$payload" "$root/t/fixtures/bare.js" "$root/dist/hook.js" "$root/dist/latency.js" "$root/hooks/hooks.json"; do
  [ -r "$f" ] || stop "$f is missing: this needs the whole checkout"
done

# Memory pressure first: nothing below runs on a host that is thrashing.
psi=${LOADGUARD_LATENCY_PSI:-/proc/pressure/memory}
some=
if [ -r "$psi" ]; then
  while IFS= read -r l; do
    case $l in
      'some avg10='*)
        some=${l#some avg10=}
        some=${some%% *}
        ;;
    esac
  done <"$psi"
fi
case ${some%%.*} in
  '' | *[!0-9]*) echo "loadguard latency: no memory pressure figure in $psi, measuring without that check" >&2 ;;
  *)
    if [ "${some%%.*}" -ge 10 ]; then
      [ -n "$force" ] || stop "memory pressure some avg10=$some % (limit 10 %): this would measure the thrash and add to it; wait, or pass force"
      echo "loadguard latency: memory pressure some avg10=$some %, measuring because of force" >&2
    fi
    ;;
esac

# The store and its slot, as the starter sees them. `status` starts no Bun.
if [ -n "${GETTY_HOME+set}" ]; then
  store="$GETTY_HOME (GETTY_HOME)"
else
  store="${HOME-}/.getty (GETTY_HOME unset: the user's store)"
fi
slot_status() {
  status=$(sh "$starter" status) || exit 1
  state=${status##*'"state":"'}
  state=${state%%'"'*}
}
slot_status
if [ "$state" = missing ] && [ -n "$install" ]; then
  echo "loadguard latency: installing the pinned Bun into $store" >&2
  sh "$starter" ensure || exit 1
  slot_status
  installed=", installed by this run"
else
  installed=", nothing installed"
fi
case $state in
  ready) echo "loadguard latency: store $store, slot ready$installed" >&2 ;;
  missing) stop "store $store has no Bun slot ($status). Pass install to download the pinned Bun into it, or set GETTY_HOME to a store that has it" ;;
  *) stop "store $store: the slot is not usable ($status)" ;;
esac

# The PreToolUse line of hooks/hooks.json ("the cold line is the hook line"
# in ts/test/latency.test.ts holds the two together).
# shellcheck disable=SC2016 # expanded by the sh that runs the line
hook_line='sh "${CLAUDE_PLUGIN_ROOT}/bootstrap/getty-bun.sh" run-ready dist/hook.js claude-code || exit 0'

# Centiseconds since boot, without a process.
now() {
  IFS=' ' read -r _up _ </proc/uptime || stop "cannot read /proc/uptime"
  _cs=${_up%.*}${_up#*.}
  while :; do
    case $_cs in
      0?*) _cs=${_cs#0} ;;
      *) break ;;
    esac
  done
}

cold_ms=none how=as-found
if [ -n "$cold" ]; then
  if [ -n "$drop" ] && [ "$(id -u)" != 0 ]; then
    stop "cold drop needs root. Run this yourself, then this script with cold (without drop): sudo sh -c '$drop_command'"
  fi
  slot=${status#*'"slot":"'}
  slot=${slot%'","state"'*}
  fs=$(df -P -- "$slot" 2>/dev/null | { read -r _; read -r name _; echo "$name"; })
  [ "$fs" != tmpfs ] || stop "cold: the slot $slot is on tmpfs, which the page cache drop does not evict; use a store on a disk"
  if [ -n "$drop" ]; then
    echo "loadguard latency: dropping the page cache of the whole host ($drop_command)" >&2
    sync
    echo 1 >/proc/sys/vm/drop_caches || stop "cannot write /proc/sys/vm/drop_caches"
    how=dropped
  else
    echo "loadguard latency: cold times the first call with the cache as found. For a cold figure run first, as root: $drop_command" >&2
  fi
  now
  t0=$_cs
  said=$(CLAUDE_PLUGIN_ROOT=$root sh -c "$hook_line" <"$payload" 2>&1)
  rc=$?
  now
  [ "$rc" = 0 ] && [ -z "$said" ] || stop "cold: the hook line did not pass the light payload in silence (exit $rc): $said"
  cold_ms=$(((_cs - t0) * 10))
fi

# run-ready: the slot is ready, and nothing is installed from here on.
sh "$starter" run-ready dist/latency.js "$n" "$format" "$cold_ms" "$how"
