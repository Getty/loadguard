// gettyBun against the provider's schema, and ts/check-starters.sh (k24).
// The schema itself is not in this repository: the keyword tests use
// schemas written here, and the script runs against a skills directory
// built in scratch, the way skilletor's render lays it out.
import { afterAll, describe, expect, test } from "bun:test";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { violations } from "../requirement.js";
import { cleanup, ROOT, type Run, tempDir, write } from "./helpers.js";

afterAll(cleanup);

// The keywords of requirement.schema.json at agent-bun-runtime v0.2.0.
const SCHEMA = {
  $schema: "https://json-schema.org/draft/2020-12/schema",
  title: "t",
  description: "d",
  type: "object",
  additionalProperties: false,
  required: ["contractVersion", "bunVersion"],
  properties: {
    contractVersion: { const: 1 },
    bunVersion: { type: "string", pattern: "^(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)\\.(0|[1-9][0-9]*)$" },
    platforms: { type: "array", items: { enum: ["linux", "darwin", "windows"] }, minItems: 1, uniqueItems: true },
  },
};

describe("violations()", () => {
  test("a valid requirement, with and without platforms", () => {
    expect(violations(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5" })).toEqual([]);
    expect(violations(SCHEMA, { contractVersion: 1, bunVersion: "1.4.5", platforms: ["linux", "darwin"] })).toEqual([]);
  });

  test("every keyword refuses what it is there for", () => {
    const cases: [unknown, string[]][] = [
      [[], ["gettyBun: is array, not object"]],
      [{ bunVersion: "1.4.5" }, ["gettyBun: contractVersion is missing"]],
      [{ contractVersion: 2, bunVersion: "1.4.5" }, ["gettyBun.contractVersion: is not 1"]],
      [{ contractVersion: "1", bunVersion: "1.4.5" }, ["gettyBun.contractVersion: is not 1"]],
      [{ contractVersion: 1, bunVersion: 1.4 }, ["gettyBun.bunVersion: is number, not string"]],
      [{ contractVersion: 1, bunVersion: "v1.4.5" }, [`gettyBun.bunVersion: does not match ${SCHEMA.properties.bunVersion.pattern}`]],
      [{ contractVersion: 1, bunVersion: "1.4" }, [`gettyBun.bunVersion: does not match ${SCHEMA.properties.bunVersion.pattern}`]],
      [{ contractVersion: 1, bunVersion: "1.4.5", version: "1.4.5" }, ["gettyBun: version is not allowed"]],
      [{ contractVersion: 1, bunVersion: "1.4.5", platforms: "linux" }, ["gettyBun.platforms: is string, not array"]],
      [{ contractVersion: 1, bunVersion: "1.4.5", platforms: [] }, ["gettyBun.platforms: fewer than 1 items"]],
      [{ contractVersion: 1, bunVersion: "1.4.5", platforms: ["linux", "macos"] },
        ['gettyBun.platforms[1]: is none of ["linux","darwin","windows"]']],
      [{ contractVersion: 1, bunVersion: "1.4.5", platforms: ["linux", "linux"] }, ["gettyBun.platforms: items are not unique"]],
    ];
    for (const [value, expected] of cases) expect(violations(SCHEMA, value as never)).toEqual(expected);
  });

  test("a keyword it does not know is an error, never a pass", () => {
    expect(() => violations({ type: "object", maxProperties: 3 }, {})).toThrow("schema keyword maxProperties at gettyBun is not known to this check");
    expect(() => violations({ properties: { bunVersion: { format: "semver" } } }, { bunVersion: "1.4.5" }))
      .toThrow("schema keyword format at gettyBun.bunVersion is not known to this check");
  });
});

describe("ts/check-starters.sh", () => {
  // 20 s for every test here that starts Bun, even once: one start can pass
  // bun's 5 s default under host load (k44). Without a render the script
  // starts none: that test keeps the default.
  /** A skills directory as skilletor renders it: the two starters and the schema. */
  function skills(): string {
    const dir = tempDir();
    for (const name of ["getty-bun.sh", "getty-bun.ps1"]) {
      mkdirSync(join(dir, "getty-bun-install", "bootstrap"), { recursive: true });
      copyFileSync(join(ROOT, "bootstrap", name), join(dir, "getty-bun-install", "bootstrap", name));
    }
    write(dir, "getty-bun-integration/assets/requirement.schema.json", JSON.stringify(SCHEMA));
    return dir;
  }

  function check(dir: string): Run {
    const env = { ...process.env, PATH: `${dirname(process.execPath)}:${process.env["PATH"] ?? ""}` };
    const p = Bun.spawnSync(["sh", join(ROOT, "ts", "check-starters.sh"), dir], { stdin: "ignore", env, cwd: "/" });
    return { rc: p.exitCode, stdout: p.stdout.toString(), stderr: p.stderr.toString() };
  }

  test("starters equal to the render and a valid gettyBun: exit 0", () => {
    expect(check(skills())).toEqual({ rc: 0, stdout: "the starters match the render, gettyBun matches the schema\n", stderr: "" });
  }, 20_000);

  test("a starter that differs from the render by one byte: exit 1", () => {
    for (const name of ["getty-bun.sh", "getty-bun.ps1"]) {
      const dir = skills(), file = join(dir, "getty-bun-install", "bootstrap", name);
      writeFileSync(file, readFileSync(file, "utf8").replace("# version ", "# version 9"));
      const r = check(dir);
      // cmp names the pair and the first difference, on stdout.
      expect([r.rc, r.stderr]).toEqual([1, ""]);
      expect(r.stdout).toStartWith(`bootstrap/${name} ${file} differ: `);
    }
  }, 20_000);

  test("no render: exit 1 with the commands that make one, never a skip", () => {
    const r = check(tempDir());
    expect([r.rc, r.stdout]).toEqual([1, ""]);
    expect(r.stderr.split("\n").filter((l) => l.endsWith("skilletor trust agent-bun-runtime && skilletor sync --scope project")).length).toBe(3);
  });

  test("a schema gettyBun does not meet, or one with an unknown keyword: exit 1", () => {
    const strict = skills();
    write(strict, "getty-bun-integration/assets/requirement.schema.json",
      JSON.stringify({ ...SCHEMA, properties: { ...SCHEMA.properties, contractVersion: { const: 2 } } }));
    let r = check(strict);
    expect([r.rc, r.stdout, r.stderr]).toEqual([1, "", "package.json: gettyBun.contractVersion: is not 2\n"]);

    const grown = skills();
    write(grown, "getty-bun-integration/assets/requirement.schema.json", JSON.stringify({ ...SCHEMA, minProperties: 2 }));
    r = check(grown);
    expect([r.rc, r.stdout, r.stderr]).toEqual([1, "", "requirement: schema keyword minProperties at gettyBun is not known to this check\n"]);
  }, 20_000);
});
