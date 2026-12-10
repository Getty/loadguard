// SessionStart: confine the session (k3, stage 1) and start the scope's
// watcher (k15); bundled to dist/confine.js. Logic: ts/scope.ts.
//
//   confine.js HOST            as a hook: the host's payload on stdin, read
//                              by the SDK's main() with the codec of HOST
//                              (claude-code or codex)
//   confine.js HOST --status   same, then print confine's status word
//                              (debugging; never in a hook line)
//
// As a hook it prints nothing (the effect is no-decision: zero context
// cost) and exits 0 whatever happens: the session always starts, confined
// or not. The payload only gives the session id for the scope's name: one
// the SDK refuses, or an unknown HOST, loses the id (one line on stderr)
// and the session is confined all the same. Any other error ends the hook
// at once, without a watcher.
import { main } from "@getty/agent-bun-runtime";
import { codecFor, unknownHost } from "./host.js";
import { writeFd } from "./output.js";
import { confine, startWatcher } from "./scope.js";

async function run(): Promise<void> {
  const host = process.argv[2], codec = codecFor(host);
  let sessionId: string | null = null;
  if (codec === undefined) await writeFd(2, unknownHost(host));
  else {
    await main({
      codec,
      onFailure: "silent",
      handler: ({ invocation }) => {
        sessionId = invocation.identity.hostSessionId ?? null;
        return { kind: "no-decision" };
      },
    });
  }
  const status = confine(sessionId);
  if (process.argv[3] === "--status") await writeFd(1, status + "\n");
  startWatcher(status);
}

try {
  await run();
} catch {
  // never fail a session start
}
process.exit(0);
