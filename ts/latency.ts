// The timing entry of ts/latency.sh (k25), bundled to dist/latency.js and
// run by that script through the getty-bun starter, on the slot's Bun.
// Logic: ts/timing.ts.
//
//   latency.js <n> text|json none|<cold ms> as-found|dropped
//
// Positional arguments only. Exit 0 within the limits, 3 over one, 2 usage
// or nothing measured.
import { dirname } from "node:path";
import { writeFd } from "./output.js";
import { main } from "./timing.js";

let rc = 2;
try {
  const r = main(process.argv.slice(2), dirname(import.meta.dir), process.execPath, process.env);
  if (r.stdout !== "") await writeFd(1, r.stdout);
  if (r.stderr !== "") await writeFd(2, r.stderr);
  rc = r.rc;
} catch (e) {
  await writeFd(2, `loadguard latency: ${e instanceof Error ? e.message : String(e)}\n`);
}
process.exit(rc);
