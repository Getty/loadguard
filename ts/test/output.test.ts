// The entries' own stdout and stderr (ts/output.ts, k33). Bun.write(Bun.stdout)
// wrote at a block offset: `loadguard learned >> log` onto a shorter file came
// out padded with NUL. Through write(2) at the descriptor's position, `>>`
// appends exactly the bytes a pipe gets.
import { afterAll, describe, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { cleanup, ROOT, tempDir } from "./helpers.js";

afterAll(cleanup);

// 20 s for every test here: each starts Bun, and one start can pass bun's 5 s
// default under host load (k44).

const CLI = join(ROOT, "dist", "cli.js");
const BUN = [process.execPath, "--no-install", "--config=/dev/null", "--no-env-file"];
const BEFORE = "existing\n";

/** argv's output appended by the shell (`>>`, or `2>>` for stderr) onto a file holding BEFORE. */
function appended(argv: string[], fd: 1 | 2, env: Record<string, string>): Buffer {
  const file = join(tempDir(), "log");
  writeFileSync(file, BEFORE);
  const p = Bun.spawnSync(["sh", "-c", `"$@" ${fd}>> "$LOG"`, "sh", ...argv], { env: { ...env, LOG: file } });
  expect(p.exitCode).toBe(0);
  return readFileSync(file);
}

function expectAppended(got: Buffer, out: Buffer): void {
  expect(out.byteLength).toBeGreaterThan(4096);
  expect(got.indexOf(0)).toBe(-1);
  expect(got.byteLength).toBe(BEFORE.length + out.byteLength);
  expect(got.equals(Buffer.concat([Buffer.from(BEFORE), out]))).toBe(true);
}

describe(">> appends the bytes, no NUL (k33)", () => {
  test("stdout: loadguard learned, 6 KB onto 9 bytes", () => {
    const state = tempDir();
    mkdirSync(join(state, "loadguard"));
    const entries = Array.from({ length: 40 }, (_, i) => JSON.stringify({
      command: `make -j8 test-${i} ${"x".repeat(100)}`, peak_rss: (i + 1) * 1000000, cwd: "/tmp/p",
      first_seen: 1765000000, last_seen: 1765000000,
    }) + "\n");
    writeFileSync(join(state, "loadguard", "learned.jsonl"), entries.join(""));
    const env = { PATH: process.env["PATH"] ?? "", XDG_STATE_HOME: state };
    const argv = [...BUN, CLI, "learned"];
    const piped = Bun.spawnSync(argv, { env });
    expect([piped.exitCode, piped.stderr.toString()]).toEqual([0, ""]);
    expectAppended(appended(argv, 1, env), piped.stdout);
  }, 20_000);

  test("stderr: writeFd(2), 6 KB onto 9 bytes", () => {
    const out = Buffer.from("é".repeat(3000) + "\n");
    const code = `import { writeFd } from ${JSON.stringify(join(ROOT, "ts", "output.ts"))};
      await writeFd(2, ${JSON.stringify(out.toString())});`;
    const env = { PATH: process.env["PATH"] ?? "", BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0" };
    expectAppended(appended([...BUN, "-e", code], 2, env), out);
  }, 20_000);
});
