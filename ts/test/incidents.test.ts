// The limits against every recorded incident snapshot (k32). Until k30 a
// Python test parsed each watchdog snapshot (snapshot.py parse_incident),
// rebuilt it as a /proc tree and checked the decision; the golden
// Calibration keeps only the three excerpts of t/fixtures/incidents/. This
// file ports the parser and runs the decision in process on every snapshot
// of the directory named by $LOADGUARD_INCIDENT_DIR; without the variable or
// the directory that test skips, and the committed excerpts still run.
//
// Only the measurement sections are read: `loadavg`, `Speicher` (`free -m`)
// and `I/O-Druck (PSI)`. The process sections hold command lines, env and
// prompts: the parser steps over their lines without slicing them out, and
// nothing of them is kept, compared or printed. Read only, nothing copied.
//
// The classes come from the recorded data, not from the limits under test
// (that would be tautological): the bands of memory `full avg10` that k2
// found in the snapshots and the old Calibration test used (docs/design.md,
// Derivation). Calm: <= 2.03 %, the largest calm figure; thrash: >= 45.47 %,
// the smallest thrash figure; between: the build-up or fading of an incident,
// which the bands do not judge. A limit that leaves the gap, or a swap limit
// a calm snapshot reaches, fails here; the "between" snapshots are named.
import { afterAll, describe, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { utf8Bytes } from "../bytes.js";
import { newVerdict, noRoom, situation, underPressure } from "../decide.js";
import { cleanup, FIXTURES, tempDir, write } from "./helpers.js";

afterAll(cleanup);

/** Band edges of memory full avg10 in %, from the k2 snapshots. */
const CALM_MAX = 2.03;
const THRASH_MIN = 45.47;

const MEASURED = ["loadavg", "Speicher", "I/O-Druck (PSI)"];
// The watchdog writes `cat /proc/pressure/io /proc/pressure/cpu
// /proc/pressure/memory` without labels: the order is the script's.
const PSI_ORDER = ["io", "cpu", "memory"];

interface Snapshot {
  load1: number | null;
  /** free -m, MiB */
  memTotal: number | null;
  memAvailable: number | null;
  swapTotal: number | null;
  swapFree: number | null;
  /** the memory PSI lines as recorded; null unless all three groups have some and full */
  memory: { some: string; full: string } | null;
}

/** An incident snapshot's measurement sections; every other line is stepped over. */
function parseIncident(text: string): Snapshot {
  const s: Snapshot = { load1: null, memTotal: null, memAvailable: null, swapTotal: null, swapFree: null, memory: null };
  const groups: string[][] = [];
  let section: string | null = null;
  for (let i = 0; i < text.length;) {
    let end = text.indexOf("\n", i);
    if (end < 0) end = text.length;
    if (text.startsWith("=== ", i) && text.startsWith(" ===", end - 4)) {
      const name = text.slice(i + 4, end - 4);
      section = MEASURED.includes(name) ? name : null;
    } else if (section !== null) {
      const cols = text.slice(i, end).trim().split(/\s+/);
      if (section === "loadavg" && s.load1 === null && cols[0] !== "") s.load1 = Number(cols[0]);
      else if (section === "Speicher" && cols[0] === "Mem:") [s.memTotal, s.memAvailable] = [Number(cols[1]), Number(cols[6])];
      else if (section === "Speicher" && cols[0] === "Swap:") [s.swapTotal, s.swapFree] = [Number(cols[1]), Number(cols[3])];
      else if (section === "I/O-Druck (PSI)" && cols[0] === "some") groups.push([cols.join(" ")]);
      else if (section === "I/O-Druck (PSI)" && cols[0] === "full" && groups.length > 0) groups.at(-1)!.push(cols.join(" "));
    }
    i = end + 1;
  }
  // A missing pressure file makes the unlabeled order ambiguous: no guess.
  if (groups.length === PSI_ORDER.length && groups.every((g) => g.length === 2)) {
    const [some, full] = groups[PSI_ORDER.indexOf("memory")]!;
    s.memory = { some: some!, full: full! };
  }
  return s;
}

/** Complete: what the watchdog always records. */
function complete(s: Snapshot): boolean {
  return [s.load1, s.memTotal, s.memAvailable, s.swapTotal, s.swapFree].every((x) => x !== null && Number.isFinite(x)) &&
    s.memory !== null;
}

function fullAvg10(s: Snapshot): number {
  return Number(/avg10=([0-9.]+)/.exec(s.memory!.full)![1]);
}

/** Total swap used in %, as readPressure() computes it from meminfo's kB; -1 without swap. */
function swapUsed(s: Snapshot): number {
  return s.swapTotal! > 0 ? Math.floor((s.swapTotal! - s.swapFree!) * 100 / s.swapTotal!) : -1;
}

type Band = "calm" | "thrash" | "between";

function band(s: Snapshot): Band {
  const full = fullAvg10(s);
  return full <= CALM_MAX ? "calm" : full >= THRASH_MIN ? "thrash" : "between";
}

/** The snapshot as a root: its memory PSI lines, meminfo rebuilt from free -m (MiB x 1024 kB). */
function writeRoot(root: string, s: Snapshot): void {
  write(root, "proc/pressure/memory", s.memory!.some + "\n" + s.memory!.full + "\n");
  write(root, "proc/meminfo", ([["MemTotal", s.memTotal], ["MemAvailable", s.memAvailable],
    ["SwapTotal", s.swapTotal], ["SwapFree", s.swapFree]] as const).map(([k, v]) => `${k}: ${v! * 1024} kB\n`).join(""));
}

interface Answer {
  full: number;
  swap: number;
  psiFull: number;
  swapUsed: number;
  /** underPressure(), noRoom() and situation() on the same root */
  pressured: boolean;
  noRoom: boolean;
  line: boolean;
}

function decide(root: string): Answer {
  const r = utf8Bytes(root);
  const v = newVerdict();
  const pressured = underPressure(r, v);
  return {
    full: v.pr.full, swap: v.pr.swap, psiFull: v.c.psiFull, swapUsed: v.c.swapUsed, pressured,
    noRoom: noRoom(r, newVerdict()), line: situation(r, false, newVerdict()) !== null,
  };
}

/** The limits as shipped: no LOADGUARD_* of the developer's environment in this process. */
function withDefaults<T>(f: () => T): T {
  const names = ["LOADGUARD_PSI_FULL", "LOADGUARD_SWAP_USED", "LOADGUARD_HEAVY_SLOTS", "LOADGUARD_THROTTLE"];
  const saved = names.map((n) => process.env[n]);
  for (const n of names) delete process.env[n];
  try {
    return f();
  } finally {
    names.forEach((n, i) => {
      if (saved[i] !== undefined) process.env[n] = saved[i];
    });
  }
}

describe("incident snapshots (k32)", () => {
  test("the parser reads the measurement sections only, and no PSI group by guess", () => {
    const head = "=== loadavg ===\n20.50 1.00 1.00 1/1 1\n\n=== Speicher ===\n" +
      "               total        used        free      shared  buff/cache   available\n" +
      "Mem:            7837        6499         957          14        1183        1338\n" +
      "Swap:          11327       11326           0\n\n";
    const psi = "some avg10=1.00 avg60=0.00 avg300=0.00 total=1\nfull avg10=0.50 avg60=0.00 avg300=0.00 total=1\n";
    // Lines shaped like measurements inside a process section are not read.
    const other = "=== Top 25 nach CPU ===\nMem: 1 2 3 4 5 6\nSwap: 1 2 3\nsome avg10=99.00 avg60=0 avg300=0 total=1\n\n";
    const s = parseIncident(head + other + "=== I/O-Druck (PSI) ===\n" + psi + psi + psi + "\n" + other);
    expect(s).toEqual({
      load1: 20.5, memTotal: 7837, memAvailable: 1338, swapTotal: 11327, swapFree: 0,
      memory: { some: "some avg10=1.00 avg60=0.00 avg300=0.00 total=1", full: "full avg10=0.50 avg60=0.00 avg300=0.00 total=1" },
    });
    expect(parseIncident(head + "=== I/O-Druck (PSI) ===\n" + psi + psi).memory).toBeNull();
    expect(complete(parseIncident(""))).toBe(false);
  });

  test("the committed excerpts: calm, tipping (still calm), thrash", () => {
    const root = join(tempDir(), "root");
    const got = withDefaults(() => ["20260925-225204", "20260926-011126", "20260917-175030"].map((name) => {
      const s = parseIncident(readFileSync(join(FIXTURES, "incidents", name + ".txt"), "latin1"));
      expect(complete(s)).toBe(true);
      writeRoot(root, s);
      const a = decide(root);
      return [name, band(s), a.full, a.swap, a.pressured, a.noRoom, a.line];
    }));
    expect(got).toEqual([
      ["20260925-225204", "calm", 0, 53, false, false, false],
      ["20260926-011126", "calm", 0.74, 63, false, false, false],
      ["20260917-175030", "thrash", 59.94, 100, true, true, true],
    ]);
  });

  const dir = process.env["LOADGUARD_INCIDENT_DIR"];
  const present = dir !== undefined && dir !== "" && existsSync(dir) && statSync(dir).isDirectory();
  if (!present) console.error(`[incidents: skipped, $LOADGUARD_INCIDENT_DIR ${dir ? "is no directory" : "is not set"}]`);
  test.skipIf(!present)("with $LOADGUARD_INCIDENT_DIR: no calm snapshot at a limit, every thrash snapshot over one", () => {
    const names = readdirSync(dir!).filter((n) => n.endsWith(".txt")).sort();
    expect(names.length).toBeGreaterThan(0);
    const root = join(tempDir(), "root");
    const unparsed: string[] = [], measured: string[] = [], disagree: string[] = [];
    const calmOver: string[] = [], thrashUnder: string[] = [], between: string[] = [];
    // The margins: the highest calm figures, the lowest thrash figures.
    let calmFull = -1, calmSwap = -1, thrashFull = 101, thrashSwap = 101, limits = "";
    // Per band: snapshots, over the PSI limit, over the swap limit, pressured.
    const count: Record<Band, [number, number, number, number]> = {
      calm: [0, 0, 0, 0], thrash: [0, 0, 0, 0], between: [0, 0, 0, 0],
    };
    withDefaults(() => {
      for (const name of names) {
        const s = parseIncident(readFileSync(join(dir!, name), "latin1"));
        // The watchdog fires at load1 >= 20 and always records free -m and all three PSI files.
        if (!complete(s) || s.load1! < 20) {
          unparsed.push(name);
          continue;
        }
        writeRoot(root, s);
        const a = decide(root);
        if (a.full !== fullAvg10(s) || a.swap !== swapUsed(s)) measured.push(name);
        if (a.noRoom !== a.pressured || a.line !== a.pressured) disagree.push(name);
        const b = band(s), c = count[b];
        limits = `limits psi ${a.psiFull} swap ${a.swapUsed}`;
        c[0]++;
        if (a.full >= a.psiFull) c[1]++;
        if (a.swap >= a.swapUsed) c[2]++;
        if (a.pressured) c[3]++;
        if (b === "calm" && a.pressured) calmOver.push(name);
        if (b === "thrash" && !a.pressured) thrashUnder.push(name);
        if (b === "calm") [calmFull, calmSwap] = [Math.max(calmFull, a.full), Math.max(calmSwap, a.swap)];
        if (b === "thrash") [thrashFull, thrashSwap] = [Math.min(thrashFull, a.full), Math.min(thrashSwap, a.swap)];
        if (b === "between") between.push(`${name} full=${a.full} swap=${a.swap} ${a.pressured ? "refused" : "allowed"}`);
      }
    });
    const fmt = (b: Band) => `${b} ${count[b][0]} (psi ${count[b][1]}, swap ${count[b][2]}, pressured ${count[b][3]})`;
    console.error(`[incidents: ${names.length} snapshots, ${unparsed.length} unparsed; ` +
      `${fmt("calm")}; ${fmt("thrash")}; ${fmt("between")}; calm max full=${calmFull} swap=${calmSwap}, ` +
      `thrash min full=${thrashFull} swap=${thrashSwap}, ${limits}]`);
    for (const line of between) console.error(`[incidents: between the bands, the limits decide: ${line}]`);
    expect(unparsed).toEqual([]);
    expect(measured).toEqual([]);
    expect(disagree).toEqual([]);
    expect(calmOver).toEqual([]);
    expect(thrashUnder).toEqual([]);
    expect(count.calm[0]).toBeGreaterThan(0);
    expect(count.thrash[0]).toBeGreaterThan(0);
  });
});
