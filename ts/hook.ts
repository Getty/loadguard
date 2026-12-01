// The hook entry: `dist/hook.js claude-code|codex`, the host's payload on
// stdin. PreToolUse on Bash, UserPromptSubmit and the synchronous
// SessionStart status line. Always exit 0 (fail open, ts/handler.ts).
import { runHook } from "./handler.js";

process.exit(await runHook(process.argv[2], "").catch(() => 0));
