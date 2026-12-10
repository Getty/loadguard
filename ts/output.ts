// The one way loadguard's own entries write stdout and stderr (k33): cli.js,
// latency.js, confine.js, driver.js and the hook's unknown-host line. What
// goes through the SDK's main() is written by the SDK, the same way.
//
// Not Bun.write(Bun.stdout|Bun.stderr): on Bun 1.4.5 it writes at a block
// offset, so `>>` onto a file shorter than the output pads it with NUL (a
// 6 KB `loadguard learned` onto 9 bytes gave 12 KB, 6 KB of it NUL). This
// is the SDK's writeFd (@getty/agent-bun-runtime 0.3.3, dist/output.js),
// which its package does not export: write(2) at the descriptor's own
// position, a partial write continued at the next byte, EAGAIN (a full
// non-blocking pipe) retried after 1 ms, doubling up to 50 ms.
import { writeSync } from "node:fs";

/** Every byte of data to fd, in order, once; a string as UTF-8, as Bun.write wrote it. */
export async function writeFd(fd: number, data: string | Uint8Array): Promise<void> {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  let offset = 0;
  let wait = 1;
  while (offset < bytes.byteLength) {
    let written = 0;
    try {
      written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
    } catch (e) {
      if ((e as { code?: unknown }).code !== "EAGAIN") throw e;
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
