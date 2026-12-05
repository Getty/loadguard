// The SDK's conformance suite (@getty/agent-bun-runtime/testing, ADR 0013)
// against this plugin's own entry, for each host and the events the hook
// lines of hooks/hooks.json and hooks/codex-hooks.json run it for:
//   process mode    dist/hook.js <host> as a process (the bundle, its own handler),
//   in-process mode hookOptions() of ts/handler.ts with the handler replaced.
// It proves the codec and the wiring (silent on broken input, the bound), not the
// host and not the decision (ts/test/hook.test.ts, the goldens). The suite
// cleans its own sandbox; the CRLF scenario skips itself off Windows, and
// loadguard runs on Linux only.
import { join } from "node:path";
import { conformance } from "@getty/agent-bun-runtime/testing";
import { hookOptions } from "../handler.js";
import { ROOT } from "./helpers.js";

const HOSTS = ["claude-code", "codex"] as const;
const EVENTS = ["PreToolUse", "UserPromptSubmit", "SessionStart"];

for (const host of HOSTS) {
  conformance({
    name: "loadguard hook",
    host,
    events: EVENTS,
    entry: join(ROOT, "dist", "hook.js"),
    // the entry's argument is the host alone: the event comes on stdin
    argv: () => [host],
    // the entry serves both hosts: a foreign host is no failure of its options
    hosts: HOSTS,
    options: (argv) => hookOptions(argv, ""),
    onFailure: "silent",
    maxInputBytes: () => 8 << 20,
  });
}

// The same bundle through the starter's `run` with a ready slot (the pinned Bun,
// copied into the sandbox's GETTY_HOME, no download): what the hook lines start,
// bar `run-ready` and the host. POSIX only, like the plugin.
if (process.platform !== "win32") {
  conformance({
    name: "loadguard hook through getty-bun.sh",
    host: "claude-code",
    events: EVENTS,
    entry: join(ROOT, "dist", "hook.js"),
    root: ROOT,
    via: "starter",
    argv: () => ["claude-code"],
    onFailure: "silent",
    maxInputBytes: () => 8 << 20,
  });
}
