// @bun
// ts/latency.ts
import { dirname } from "path";

// ts/output.ts
import { writeSync } from "fs";
async function writeFd(fd, data) {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  let offset = 0;
  let wait = 1;
  while (offset < bytes.byteLength) {
    let written = 0;
    try {
      written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
    } catch (e) {
      if (e.code !== "EAGAIN")
        throw e;
    }
    if (written > 0) {
      offset += written;
      wait = 1;
    } else {
      await Bun.sleep(wait);
      wait = Math.min(wait * 2, 50);
    }
  }
}

// ts/timing.ts
import { readFileSync } from "fs";
import { join } from "path";
var LIMITS = { timesBare: { light: 5, heavy: 10, deny: 5 }, coldMs: 1000 };
var GATED = ["light", "heavy", "deny"];
var BUN_FLAGS = ["--no-install", "--config=/dev/null", "--no-env-file"];
var BARE = ["t", "fixtures", "bare.js"];
var USAGE = `usage: latency.js <n 1..1000> text|json none|<cold ms> as-found|dropped
`;
function parseArgs(argv) {
  if (argv.length !== 4)
    return null;
  const [n, format, cold, how] = argv;
  if (!/^[1-9][0-9]{0,3}$/.test(n) || Number(n) > 1000)
    return null;
  if (format !== "text" && format !== "json")
    return null;
  if (cold !== "none" && !/^(0|[1-9][0-9]{0,6})$/.test(cold))
    return null;
  if (how !== "as-found" && how !== "dropped")
    return null;
  if (cold === "none" && how === "dropped")
    return null;
  return { n: Number(n), json: format === "json", coldMs: cold === "none" ? null : Number(cold), dropped: how === "dropped" };
}
function round(ms) {
  return Math.round(ms * 10) / 10;
}
function stats(ms) {
  const s = [...ms].sort((a, b) => a - b), n = s.length;
  const at = (i) => s[i];
  const median = n % 2 === 1 ? at((n - 1) / 2) : (at(n / 2 - 1) + at(n / 2)) / 2;
  return { min: round(at(0)), median: round(median), p90: round(at(Math.ceil(0.9 * n) - 1)), max: round(at(n - 1)) };
}
function medianOf(r, name) {
  return r.series.find((s) => s.name === name)?.stats?.median ?? null;
}
function added(r, name) {
  const m = medianOf(r, name), bare = medianOf(r, "bare");
  return m === null || bare === null ? null : round(m - bare);
}
function timesBare(r, name) {
  const m = medianOf(r, name), bare = medianOf(r, "bare");
  return m === null || bare === null || bare <= 0 ? null : Math.round(m / bare * 100) / 100;
}
function verdict(r) {
  const over = GATED.filter((name) => {
    const t = timesBare(r, name);
    return t !== null && t > LIMITS.timesBare[name];
  });
  if (r.cold !== null && r.cold.ms > LIMITS.coldMs)
    over.push("cold");
  return { ok: over.length === 0, over };
}
function coldNote(cold) {
  return cold.dropped ? "page cache dropped by this run" : "cache as found";
}
function verdictLine(r) {
  const v = verdict(r);
  const warm = GATED.flatMap((name) => {
    const t = timesBare(r, name);
    return t === null ? [] : [`${name} ${t.toFixed(2)}x (limit ${LIMITS.timesBare[name]}x)`];
  }).join(", ");
  const bare = medianOf(r, "bare");
  const cold = r.cold === null ? "cold not measured" : `cold ${r.cold.ms} ms (limit ${LIMITS.coldMs} ms, ${coldNote(r.cold)})`;
  return `verdict: ${v.ok ? "PASS" : "FAIL"} on ${r.host}: times a bare Bun start ` + `(median ${bare === null ? "not measured" : `${bare.toFixed(1)} ms`}, N=${r.n}): ${warm}; ${cold}` + (v.ok ? "" : `; over: ${v.over.join(", ")}`);
}
function jsonLine(r) {
  const v = verdict(r);
  return JSON.stringify({
    tool: "loadguard-latency",
    host: r.host,
    bun: r.bun,
    binary: r.binary,
    n: r.n,
    unit: "ms",
    series: Object.fromEntries(r.series.map((s) => [s.name, s.stats === null ? { skipped: s.why ?? "" } : { ...s.stats, ...s.name === "bare" ? {} : { added: added(r, s.name), times_bare: timesBare(r, s.name) }, answer: s.answer }])),
    starter: r.starterMs,
    cold: r.cold,
    limits: { times_bare: LIMITS.timesBare, cold: LIMITS.coldMs },
    verdict: v.ok ? "pass" : "fail",
    over: v.over
  }) + `
`;
}
var LABELS = {
  light: "hook line, light",
  heavy: "hook line, heavy",
  deny: "hook line, forced deny",
  bundle: "bundle on Bun, light",
  bare: "bare Bun, empty script"
};
function textReport(r) {
  const pad = (s, w) => s.padStart(w);
  const lines = [
    `loadguard latency on ${r.host}: Bun ${r.bun}, ${r.binary}`,
    `N=${r.n} per series after one unmeasured call, serial, ms; added: the median minus the bare Bun's, x bare: over it`,
    `${"series".padEnd(24)}${pad("min", 8)}${pad("median", 8)}${pad("p90", 8)}${pad("max", 8)}${pad("added", 8)}${pad("x bare", 8)}  answer`
  ];
  for (const s of r.series) {
    const label = LABELS[s.name].padEnd(24);
    const a = s.name === "bare" ? null : added(r, s.name), t = s.name === "bare" ? null : timesBare(r, s.name);
    lines.push(s.stats === null ? `${label}not measured: ${s.why ?? ""}` : label + [s.stats.min, s.stats.median, s.stats.p90, s.stats.max].map((x) => pad(x.toFixed(1), 8)).join("") + pad(a === null ? "" : a.toFixed(1), 8) + pad(t === null ? "" : t.toFixed(2), 8) + `  ${s.answer ?? ""} (${s.what})`);
  }
  lines.push(`sh and starter: ${r.starterMs.toFixed(1)} ms (median light minus median bundle)`);
  if (r.cold !== null)
    lines.push(`cold first call: ${r.cold.ms} ms, 10 ms steps (${coldNote(r.cold)})`);
  lines.push(verdictLine(r));
  return lines.join(`
`) + `
`;
}
var KNOBS = ["LOADGUARD_PSI_FULL", "LOADGUARD_SWAP_USED", "LOADGUARD_HEAVY_SLOTS", "LOADGUARD_THROTTLE"];
var FORCED = { LOADGUARD_PSI_FULL: "1", LOADGUARD_SWAP_USED: "1" };
var HEAVY = "make test";

class Unmeasurable extends Error {
}
function hookLine(root) {
  const doc = JSON.parse(readFileSync(join(root, "hooks", "hooks.json"), "utf8"));
  const command = doc.hooks.PreToolUse[0]?.hooks[0]?.command;
  if (command === undefined)
    throw new Unmeasurable("hooks/hooks.json has no PreToolUse command");
  return command.replaceAll("${CLAUDE_PLUGIN_ROOT}", root);
}
function once(c) {
  const t0 = Bun.nanoseconds();
  const p = Bun.spawnSync(c.argv, { stdin: c.stdin, env: c.env, stdout: "pipe", stderr: "pipe" });
  const ms = (Bun.nanoseconds() - t0) / 1e6;
  const out = p.stdout.toString(), err = p.stderr.toString();
  if (p.exitCode !== 0 || err !== "")
    throw new Unmeasurable(`${c.name}: exit ${p.exitCode}, stderr ${JSON.stringify(err.slice(0, 300))}`);
  const answer = out === "" ? "pass" : out.includes('"permissionDecision":"deny"') ? "deny" : null;
  if (answer === null || !c.allowed.includes(answer))
    throw new Unmeasurable(`${c.name}: unexpected answer ${JSON.stringify(out.slice(0, 300))}`);
  return { ms, answer };
}
function measure(root, bun, n, environ) {
  const env = {};
  for (const [k, v] of Object.entries(environ))
    if (v !== undefined && !KNOBS.includes(k))
      env[k] = v;
  env["CLAUDE_PLUGIN_ROOT"] = root;
  const light = readFileSync(join(root, "t", "fixtures", "bash-plain.json"));
  const doc = JSON.parse(light.toString("utf8"));
  const lightCommand = doc.tool_input.command;
  doc.tool_input.command = HEAVY;
  const heavy = new TextEncoder().encode(JSON.stringify(doc));
  const line = ["/bin/sh", "-c", hookLine(root)];
  const calls = [
    { name: "light", what: lightCommand, argv: line, stdin: light, env, allowed: ["pass"] },
    { name: "heavy", what: `${HEAVY}, this host's limits`, argv: line, stdin: heavy, env, allowed: ["pass", "deny"] },
    { name: "deny", what: `${HEAVY}, both limits at 1 %`, argv: line, stdin: heavy, env: { ...env, ...FORCED }, allowed: ["pass", "deny"] },
    {
      name: "bundle",
      what: lightCommand,
      stdin: light,
      env,
      allowed: ["pass"],
      argv: [bun, ...BUN_FLAGS, join(root, "dist", "hook.js"), "claude-code"]
    },
    {
      name: "bare",
      what: "empty file, the starter's flags",
      stdin: light,
      env,
      allowed: ["pass"],
      argv: [bun, ...BUN_FLAGS, join(root, ...BARE)]
    }
  ];
  const series = new Map;
  const skipped = [];
  for (const c of calls) {
    const warmUp = once(c);
    if (c.name === "deny" && warmUp.answer !== "deny") {
      skipped.push({
        name: c.name,
        what: c.what,
        stats: null,
        answer: null,
        why: "no deny to force here: the limits' floor is 1 %, and this host has neither 1 % of its swap used nor memory full avg10 at 1 %"
      });
      continue;
    }
    series.set(c, { ms: [], answers: new Set });
  }
  for (let i = 0;i < n; i++) {
    for (const [c, s] of series) {
      const r = once(c);
      s.ms.push(r.ms);
      s.answers.add(r.answer);
    }
  }
  return calls.map((c) => {
    const s = series.get(c);
    if (s === undefined)
      return skipped.find((x) => x.name === c.name);
    return { name: c.name, what: c.what, stats: stats(s.ms), answer: s.answers.size === 1 ? [...s.answers][0] : "mixed" };
  });
}
function hostname() {
  try {
    return readFileSync("/proc/sys/kernel/hostname", "utf8").trim();
  } catch {
    return "unknown";
  }
}
function main(argv, root, bun, environ) {
  const args = parseArgs(argv);
  if (args === null)
    return { rc: 2, stdout: "", stderr: USAGE };
  let series;
  try {
    series = measure(root, bun, args.n, environ);
  } catch (e) {
    if (!(e instanceof Unmeasurable))
      throw e;
    return { rc: 2, stdout: "", stderr: `loadguard latency: not measured: ${e.message}
` };
  }
  const median = (name) => (series.find((s) => s.name === name)?.stats).median;
  if (median("bare") <= 0)
    return { rc: 2, stdout: "", stderr: `loadguard latency: not measured: bare: a median of 0 ms
` };
  const result = {
    host: hostname(),
    bun: Bun.version,
    binary: bun,
    n: args.n,
    series,
    starterMs: round(median("light") - median("bundle")),
    cold: args.coldMs === null ? null : { ms: args.coldMs, dropped: args.dropped }
  };
  return { rc: verdict(result).ok ? 0 : 3, stdout: args.json ? jsonLine(result) : textReport(result), stderr: "" };
}

// ts/latency.ts
var rc = 2;
try {
  const r = main(process.argv.slice(2), dirname(import.meta.dir), process.execPath, process.env);
  if (r.stdout !== "")
    await writeFd(1, r.stdout);
  if (r.stderr !== "")
    await writeFd(2, r.stderr);
  rc = r.rc;
} catch (e) {
  await writeFd(2, `loadguard latency: ${e instanceof Error ? e.message : String(e)}
`);
}
process.exit(rc);
