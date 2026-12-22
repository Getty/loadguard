// dist/ against the goldens of t/golden/ (k30): every call the parity suites
// mirrored through the C driver, the C hook, the Python confinement and the
// Python CLI, with the oracle's answer as it was recorded on the last run
// before they were removed. One test per Python test, named after it; a
// class whose file is empty, shorter than the manifest says or compared
// nothing fails. Nothing here produces load: fixture trees only, a few Bun
// starts at a time.
import { describe, expect, test } from "bun:test";
import { ROOT } from "./helpers.js";
import { compareHook, goldenFiles, hostPayload, load, manifest, pool, type Rec, replay, type Result, type Runner, run } from "./golden.js";

const TIMEOUT = 600_000;
// Classes whose `decide` calls must reach the hook entry on the SDK too (k20).
const HOOKED = ["Decide", "Context", "CodexPayloads", "Calibration", "LearnedHook", "HookEntry"];
const CLASSES = Object.keys(manifest.records).sort();

test("the manifest names every golden file, and none is empty", () => {
  expect(CLASSES.length).toBeGreaterThanOrEqual(25);
  expect(goldenFiles()).toEqual(CLASSES);
  for (const cls of CLASSES) {
    expect(manifest.records[cls]).toBeGreaterThan(0);
    expect([cls, load(cls).length]).toEqual([cls, manifest.records[cls] as number]);
  }
  for (const cls of HOOKED) expect(CLASSES).toContain(cls);
});

for (const cls of CLASSES) {
  describe(cls, () => {
    const groups = new Map<string, Rec[]>();
    for (const rec of load(cls)) groups.set(rec.test as string, [...(groups.get(rec.test as string) ?? []), rec]);
    let compared = 0, same = 0;

    for (const [name, recs] of groups) {
      test(`${name} (${recs.length})`, async () => {
        await pool(recs, async (rec) => {
          if (await replay(cls, rec) === "same") same++;
          compared++;
        });
      }, TIMEOUT);
    }

    test("every recorded call was compared", () => {
      expect(compared).toBeGreaterThan(0);
      expect(compared).toBe(manifest.records[cls] as number);
      if (HOOKED.includes(cls)) expect(same).toBeGreaterThan(0);
    });
  });
}

describe("the replay can fail", () => {
  // 20 s for every test here: each starts Bun, and one start can pass bun's 5 s default under host load (k44).
  const first = (cls: string, pick: (rec: Rec) => boolean): Rec => {
    const rec = load(cls).find(pick);
    if (rec === undefined) throw new Error(`no such call in ${cls}`);
    return rec;
  };
  const altered = (change: (r: Result) => Result): Runner => async (...call) => change(await run(...call));

  test("another stdout, exit code or stderr", async () => {
    const rec = first("Matcher", (r) => r.stdout === "make test");
    expect(await replay("Matcher", rec)).toBeNull();
    for (const change of [
      (r: Result): Result => ({ ...r, stdout: Buffer.from("prove") }),
      (r: Result): Result => ({ ...r, stdout: Buffer.from("make test\n") }),
      (r: Result): Result => ({ ...r, rc: 1 }),
      (r: Result): Result => ({ ...r, stderr: Buffer.from("x\n") }),
    ]) expect(replay("Matcher", rec, altered(change))).rejects.toThrow("differs from the golden");
  }, 20_000);

  test("a file the call should have written, and one it should not", async () => {
    const wrote = first("Watch", (r) => r.after !== undefined);
    expect(replay("Watch", wrote, async () => ({ rc: 0, stdout: Buffer.from(decodeText(wrote)), stderr: Buffer.alloc(0) })))
      .rejects.toThrow("differs from the golden");
    const quiet = first("Decide", (r) => r.trees !== undefined && r.hook !== undefined && r.deny !== undefined);
    const litter: Runner = async (entry, args, stdin, env) => {
      await Bun.write(`${args[args.length - 1]}/left-behind`, "x");
      return run(entry, args, stdin, env);
    };
    expect(replay("Decide", quiet, litter)).rejects.toThrow("left behind by dist/");
  }, 20_000);

  test("a hook entry that answers otherwise, or refuses what a host sends", async () => {
    const rec = first("Decide", (r) => r.hook !== undefined && r.deny !== undefined);
    expect(await replay("Decide", rec)).toBe("same");
    const hookOnly = (change: (r: Result) => Result): Runner => async (entry, args, stdin, env) => {
      const r = await run(entry, args, stdin, env);
      return args[0] === "hook" ? change(r) : r;
    };
    expect(replay("Decide", rec, hookOnly((r) => ({ ...r, stdout: r.stdout.subarray(0, -1) })))).rejects.toThrow("the TS hook differs");
    expect(replay("Decide", rec, hookOnly(() => ({
      rc: 0, stdout: Buffer.alloc(0), stderr: Buffer.from("agent-bun-runtime: HOOK_INPUT_INVALID: no object\n"),
    })))).rejects.toThrow("the TS hook differs");
  }, 20_000);

  test("a scope call with another value, a doctor with another row", async () => {
    const scope = first("Confine", (r) => r.bridge === "scope");
    expect(replay("Confine", scope, altered((r) => ({ ...r, stdout: Buffer.from('{"value":"nope"}\n') }))))
      .rejects.toThrow("differs from the golden");
    const doctor = first("CliDoctor", (r) => r.bridge === "cli-doctor");
    expect(replay("CliDoctor", doctor, altered((r) => ({
      ...r, stdout: Buffer.from(r.stdout.toString("utf8").replace("  ok    ", "  ok     ")),
    })))).rejects.toThrow("differs from the golden");
  }, 20_000);

  function decodeText(rec: Rec): string {
    return typeof rec.stdout === "string" ? rec.stdout : "";
  }
});

describe("compareHook", () => {
  const proc = (stdout = "", stderr = "", rc = 0): Result => ({ rc, stdout: Buffer.from(stdout), stderr: Buffer.from(stderr) });
  const deny = '{"hookSpecificOutput":{}}';
  const good = Buffer.from(JSON.stringify({ session_id: "s", hook_event_name: "PreToolUse", tool_name: "Bash",
    tool_input: { command: "make test" } }));
  const none = Buffer.from("{}");
  const refused = "agent-bun-runtime: HOOK_INPUT_INVALID: no object\n";

  test("only the named differences pass", () => {
    expect(compareHook(proc(deny), proc(deny + "\n"), good)).toBe("same");
    expect(compareHook(proc(), proc(), good)).toBe("same");
    expect(compareHook(proc(deny), proc("", refused), none)).toBe("refused");
    const not: [Result, Result, Buffer][] = [
      [proc(deny), proc(deny), good],                    // no LF
      [proc(deny), proc(deny + "\n\n"), good],
      [proc(), proc("\n"), good],
      [proc(deny), proc(deny.slice(0, -1) + "\n"), good],
      [proc(deny), proc(), good],
      [proc(), proc(deny + "\n"), good],
      [proc(), proc("", "", 1), good],
      [proc(), proc("", "x\n"), good],
      // The SDK may refuse only what no host sends, and in silence.
      [proc(deny), proc("", refused), good],
      [proc(), proc("", refused, 1), none],
      [proc(), proc("{}\n", refused), none],
      [proc(), proc("", refused + refused), none],
      [proc(), proc("", "TypeError: x\n"), none],
    ];
    for (const [c, ts, stdin] of not) expect(() => compareHook(c, ts, stdin)).toThrow("the TS hook differs");
  });

  test("what a host could have sent", () => {
    expect(hostPayload(good)).not.toBeNull();
    for (const stdin of ["{}", "[]", "null", "", "{", '{"hook_event_name": 7}', '﻿{"hook_event_name": "Stop"}'])
      expect(hostPayload(Buffer.from(stdin))).toBeNull();
    expect(hostPayload(Buffer.from([0xff, 0x7b, 0x7d]))).toBeNull();
  });
});

test("the goldens name no path of the recording host", async () => {
  const text = (await Promise.all([...CLASSES, "objects"].map((c) => Bun.file(`${ROOT}/t/golden/${c}.jsonl`).text()))).join("");
  // /home/user is the fixtures' home; /tmp/lgr held the recording run's trees.
  expect(text).not.toMatch(/\/tmp\/lgr|\/home\/(?!user)/);
});
