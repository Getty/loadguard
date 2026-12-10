// @bun
// node_modules/@getty/agent-bun-runtime/dist/context.js
function createInvocation(parts) {
  const location = { processCwd: parts.processCwd };
  if (parts.hostWorkingDirectory !== undefined)
    location.hostWorkingDirectory = parts.hostWorkingDirectory;
  const identity = {};
  if (parts.hostSessionId !== undefined)
    identity.hostSessionId = parts.hostSessionId;
  if (parts.hostTurnId !== undefined)
    identity.hostTurnId = parts.hostTurnId;
  const invocation = {
    envelopeVersion: 1,
    host: Object.freeze({ kind: parts.host.kind, surface: parts.host.surface }),
    event: Object.freeze({ nativeName: parts.nativeEvent }),
    location: Object.freeze(location),
    identity: Object.freeze(identity),
    native: Object.freeze({ input: deepFreeze(parts.nativeInput) })
  };
  if (parts.tool !== undefined) {
    invocation.tool = Object.freeze({ name: parts.tool.name, input: deepFreeze(parts.tool.input) });
  }
  return Object.freeze(invocation);
}
function deepFreeze(value) {
  if (typeof value === "object" && value !== null && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value))
      deepFreeze(child);
  }
  return value;
}

// node_modules/@getty/agent-bun-runtime/dist/codec.js
var create;
var implementationOf;

class HookCodec {
  host;
  #implementation;
  constructor(host, implementation) {
    this.host = host;
    this.#implementation = implementation;
    Object.freeze(this);
  }
  static {
    create = (host, implementation) => new HookCodec(host, implementation);
    implementationOf = (codec) => (#implementation in codec) ? codec.#implementation : undefined;
  }
}
function defineCodec(host, implementation) {
  return create(host, Object.freeze({ decode: implementation.decode, encode: implementation.encode }));
}
function codecImplementation(codec) {
  const implementation = typeof codec === "object" && codec !== null ? implementationOf(codec) : undefined;
  if (implementation === undefined) {
    throw new TypeError("the codec is not one of this package's codecs");
  }
  return implementation;
}
function decodeGenericEvent(host, event, input, { processCwd }) {
  return createInvocation({
    host,
    nativeEvent: event,
    processCwd,
    hostWorkingDirectory: typeof input.cwd === "string" ? input.cwd : undefined,
    hostSessionId: typeof input.session_id === "string" ? input.session_id : undefined,
    nativeInput: input
  });
}

// node_modules/@getty/agent-bun-runtime/dist/errors.js
class AgentRuntimeError extends Error {
  name = "AgentRuntimeError";
  code;
  stage;
  constructor(code, stage, message, options) {
    super(message, options);
    this.code = code;
    this.stage = stage;
  }
}

// node_modules/@getty/agent-bun-runtime/dist/effects.js
var PLACEMENTS = [
  "session-start-input",
  "subagent-input",
  "prompt-input",
  "tool-result",
  "tool-batch-result"
];
var DECISIONS = ["allow", "deny", "ask"];
var FIELDS = {
  "no-decision": ["kind"],
  "add-context": ["kind", "text", "audience", "placement"],
  "tool-permission": ["kind", "decision", "reason"],
  "tool-input": ["kind", "input"],
  "notify-user": ["kind", "text"],
  "compaction-instructions": ["kind", "text"]
};
function invalid(message) {
  return new AgentRuntimeError("HOOK_EFFECT_INVALID", "effect", message);
}
function unsupported(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "effect", message);
}
function validateEffect(value) {
  if (value === undefined)
    throw invalid("the handler returned no effect");
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw invalid("the effect is not an object");
  }
  const effect = value;
  const kind = effect.kind;
  if (typeof kind !== "string")
    throw invalid("the effect has no string kind");
  if (!Object.hasOwn(FIELDS, kind))
    throw unsupported(`effect kind ${JSON.stringify(kind)} is not supported`);
  const allowed = FIELDS[kind];
  for (const key of Object.keys(effect)) {
    if (!allowed.includes(key))
      throw invalid(`effect ${kind} has an unknown field ${JSON.stringify(key)}`);
  }
  if (kind === "add-context") {
    if (typeof effect.text !== "string" || effect.text === "") {
      throw invalid("add-context needs a non-empty string text");
    }
    if (typeof effect.audience !== "string")
      throw invalid("add-context needs an audience");
    if (effect.audience !== "model") {
      throw unsupported(`add-context audience ${JSON.stringify(effect.audience)} is not supported`);
    }
    if (typeof effect.placement !== "string")
      throw invalid("add-context needs a placement");
    if (!PLACEMENTS.includes(effect.placement)) {
      throw unsupported(`add-context placement ${JSON.stringify(effect.placement)} is not supported`);
    }
  }
  if (kind === "notify-user" && (typeof effect.text !== "string" || effect.text === "")) {
    throw invalid("notify-user needs a non-empty string text");
  }
  if (kind === "compaction-instructions" && (typeof effect.text !== "string" || effect.text === "")) {
    throw invalid("compaction-instructions needs a non-empty string text");
  }
  if (kind === "tool-permission") {
    if (typeof effect.decision !== "string")
      throw invalid("tool-permission needs a decision");
    if (!DECISIONS.includes(effect.decision)) {
      throw unsupported(`tool-permission decision ${JSON.stringify(effect.decision)} is not supported`);
    }
    if (effect.reason === undefined) {
      if (effect.decision === "deny")
        throw invalid("tool-permission deny needs a non-empty string reason");
    } else if (typeof effect.reason !== "string" || effect.reason === "") {
      throw invalid("tool-permission reason must be a non-empty string");
    }
  }
  if (kind === "tool-input" && !(isPlainObject(effect.input) && isJson(effect.input, new Set))) {
    throw invalid("tool-input needs an input that is a plain JSON object");
  }
  return effect;
}
function validateEffects(value) {
  if (!Array.isArray(value))
    return Object.freeze([validateEffect(value)]);
  if (value.length === 0)
    throw invalid("the handler returned an empty list of effects");
  const effects = Array.from(value, (element) => validateEffect(element));
  const kinds = new Set;
  for (const { kind } of effects) {
    if (kinds.has(kind))
      throw invalid(`the list of effects has more than one ${kind}`);
    kinds.add(kind);
  }
  if (effects.length > 1 && kinds.has("no-decision")) {
    throw invalid("no-decision cannot be combined with other effects");
  }
  return Object.freeze(effects);
}
function isPlainObject(value) {
  if (typeof value !== "object" || value === null || Array.isArray(value))
    return false;
  const prototype = Object.getPrototypeOf(value);
  return prototype === Object.prototype || prototype === null;
}
function isJson(value, open) {
  if (value === null || typeof value === "string" || typeof value === "boolean")
    return true;
  if (typeof value === "number")
    return Number.isFinite(value);
  if (!(Array.isArray(value) || isPlainObject(value)) || open.has(value))
    return false;
  open.add(value);
  const ok = Object.values(value).every((child) => isJson(child, open));
  open.delete(value);
  return ok;
}

// node_modules/@getty/agent-bun-runtime/dist/input.js
var DEFAULT_MAX_INPUT_BYTES = 1024 * 1024;
var OPEN_BRACE = 123;
var CLOSE_BRACE = 125;
var OPEN_BRACKET = 91;
var CLOSE_BRACKET = 93;
var QUOTE = 34;
var BACKSLASH = 92;
var BOM = [239, 187, 191];
function isWhitespace(byte) {
  return byte === 32 || byte === 9 || byte === 10 || byte === 13;
}
function inputError(message, cause) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "input", message, cause === undefined ? undefined : { cause });
}
async function readJsonObject(stream, options = {}) {
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_INPUT_BYTES;
  if (maxBytes !== Number.POSITIVE_INFINITY && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new RangeError(`maxBytes must be a positive integer or Infinity, got ${maxBytes}`);
  }
  const reader = stream.getReader();
  try {
    return parse(await scan(reader, maxBytes));
  } finally {
    await reader.cancel().catch(() => {});
  }
}
async function scan(reader, maxBytes) {
  const parts = [];
  let consumed = 0;
  let bomBytes = 0;
  let started = false;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (;; ) {
    let result;
    try {
      result = await reader.read();
    } catch (cause) {
      throw inputError(`stdin could not be read: ${describe(cause)}`, cause);
    }
    if (result.done || result.value === undefined) {
      throw inputError(started ? "stdin ended inside the JSON object (incomplete input)" : bomBytes > 0 && bomBytes < BOM.length ? "stdin is not a JSON object" : "stdin is empty: expected one JSON object");
    }
    const chunk = result.value;
    let from = 0;
    for (let i = 0;i < chunk.length; i++) {
      if (consumed + i >= maxBytes) {
        throw inputError(`stdin holds more than ${maxBytes} bytes before the end of the JSON object`);
      }
      const byte = chunk[i];
      if (!started) {
        const offset = consumed + i;
        if (offset === bomBytes && offset < BOM.length && byte === BOM[offset]) {
          bomBytes++;
          continue;
        }
        if (bomBytes > 0 && bomBytes < BOM.length)
          throw inputError("stdin is not a JSON object");
        if (isWhitespace(byte))
          continue;
        if (byte !== OPEN_BRACE)
          throw inputError("stdin is not a JSON object");
        started = true;
        depth = 1;
        from = i;
        continue;
      }
      if (inString) {
        if (escaped)
          escaped = false;
        else if (byte === BACKSLASH)
          escaped = true;
        else if (byte === QUOTE)
          inString = false;
      } else if (byte === QUOTE) {
        inString = true;
      } else if (byte === OPEN_BRACE || byte === OPEN_BRACKET) {
        depth++;
      } else if (byte === CLOSE_BRACE || byte === CLOSE_BRACKET) {
        depth--;
        if (depth === 0) {
          parts.push(chunk.subarray(from, i + 1));
          return concat(parts);
        }
      }
    }
    if (started)
      parts.push(chunk.subarray(from));
    consumed += chunk.length;
  }
}
function parse(bytes) {
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch (cause) {
    throw inputError("stdin is not valid UTF-8", cause);
  }
  let value;
  try {
    value = JSON.parse(text);
  } catch (cause) {
    throw inputError(`stdin is not valid JSON: ${describe(cause)}`, cause);
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw inputError("stdin is not a JSON object");
  }
  return value;
}
function concat(parts) {
  if (parts.length === 1)
    return parts[0];
  let length = 0;
  for (const part of parts)
    length += part.length;
  const out = new Uint8Array(length);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}
function describe(cause) {
  return cause instanceof Error ? cause.message : String(cause);
}

// node_modules/@getty/agent-bun-runtime/dist/output.js
import { writeSync } from "fs";
async function writeFd(fd, bytes) {
  let offset = 0;
  let wait = 1;
  while (offset < bytes.byteLength) {
    let written = 0;
    try {
      written = writeSync(fd, bytes, offset, bytes.byteLength - offset);
    } catch (error) {
      if (error.code !== "EAGAIN")
        throw error;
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
async function writeStdout(bytes) {
  await writeFd(1, bytes);
}
async function writeOutput(output, write = writeStdout) {
  if (output.byteLength === 0)
    return;
  await write(output);
}

// node_modules/@getty/agent-bun-runtime/dist/main.js
var encoder = new TextEncoder;
async function main(options) {
  const writeError = options.stderr ?? writeStderr;
  const policy = options.onFailure ?? "open";
  if (policy !== "open" && policy !== "closed" && policy !== "silent") {
    await report(writeError, new AgentRuntimeError("INTERNAL_ERROR", "input", `main(): onFailure must be "open", "closed" or "silent", got ${describeValue(policy)}`));
    return 1;
  }
  const failed = policy === "closed" ? 2 : policy === "silent" ? 0 : 1;
  let output;
  try {
    output = await respond(options);
  } catch (error) {
    await report(writeError, error);
    return failed;
  }
  try {
    await writeOutput(output, options.stdout ?? writeStdout);
  } catch (cause) {
    await report(writeError, new AgentRuntimeError("OUTPUT_FAILED", "output", `stdout could not be written: ${describe2(cause)}`, { cause }));
    return failed;
  }
  return 0;
}
async function respond(options) {
  const codec = codecImplementation(options.codec);
  const input = await step("input", () => readJsonObject(options.stdin ?? Bun.stdin.stream(), options.maxInputBytes === undefined ? {} : { maxBytes: options.maxInputBytes }));
  const invocation = await step("decode", () => codec.decode(input, { processCwd: options.cwd ?? process.cwd() }));
  const context = Object.freeze({ invocation, env: options.env ?? process.env });
  const effects = validateEffects(await step("handler", () => options.handler(context)));
  const text = await step("encode", () => {
    const encoded = codec.encode(effects, invocation);
    if (typeof encoded !== "string")
      throw new Error("the codec returned no string");
    if (encoded === "" && effects[0]?.kind !== "no-decision") {
      throw new Error(`the codec returned no output for ${effects.map(({ kind }) => kind).join(", ")}`);
    }
    return encoded;
  });
  return encoder.encode(text);
}
async function step(stage, run) {
  try {
    return await run();
  } catch (error) {
    if (error instanceof AgentRuntimeError)
      throw error;
    const code = stage === "handler" ? "HANDLER_FAILED" : "INTERNAL_ERROR";
    const message = stage === "handler" ? describe2(error) : `${stage} failed: ${describe2(error)}`;
    throw new AgentRuntimeError(code, stage, message, { cause: error });
  }
}
async function report(writeError, error) {
  const typed = error instanceof AgentRuntimeError ? error : new AgentRuntimeError("INTERNAL_ERROR", "input", describe2(error), { cause: error });
  const line = `agent-bun-runtime: ${typed.code}: ${typed.message.replace(/[\r\n]+/g, " ")}
`;
  try {
    await writeError(line);
  } catch {}
}
async function writeStderr(text) {
  await writeFd(2, new TextEncoder().encode(text));
}
function describeValue(value) {
  if (typeof value === "string")
    return JSON.stringify(value);
  if (value === null)
    return "null";
  return typeof value === "object" ? "an object" : String(value);
}
function describe2(value) {
  if (value instanceof Error)
    return value.message || value.name;
  return String(value);
}
// ts/bytes.ts
function fromBuffer(buf) {
  return Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength).toString("latin1");
}
function utf8Bytes(s) {
  return Buffer.from(s, "utf8").toString("latin1");
}
function toBuffer(s) {
  return Buffer.from(s, "latin1");
}
function pathOf(s) {
  return Buffer.from(s, "latin1");
}
function cstr(s) {
  const nul = s.indexOf("\x00");
  return nul < 0 ? s : s.slice(0, nul);
}
function fit(s, size) {
  return s.length < size ? s : s.slice(0, Math.max(0, size - 1));
}
function isDigit(c) {
  return c !== undefined && c >= "0" && c <= "9";
}
function isAlpha(c) {
  return c !== undefined && (c >= "a" && c <= "z" || c >= "A" && c <= "Z");
}
function isSpace(c) {
  return c === " " || c === "\t" || c === `
` || c === "\v" || c === "\f" || c === "\r";
}
function validUtf8(s) {
  const n = s.length;
  let i = 0;
  while (i < n) {
    const c = s.charCodeAt(i);
    let k, cp, min;
    if (c === 0)
      return false;
    if (c < 128) {
      i++;
      continue;
    }
    if ((c & 224) === 192) {
      k = 1;
      cp = c & 31;
      min = 128;
    } else if ((c & 240) === 224) {
      k = 2;
      cp = c & 15;
      min = 2048;
    } else if ((c & 248) === 240) {
      k = 3;
      cp = c & 7;
      min = 65536;
    } else {
      return false;
    }
    if (n - i <= k)
      return false;
    for (let j = 1;j <= k; j++) {
      const d = s.charCodeAt(i + j);
      if ((d & 192) !== 128)
        return false;
      cp = cp << 6 | d & 63;
    }
    if (cp < min || cp > 1114111 || cp >= 55296 && cp <= 57343)
      return false;
    i += k + 1;
  }
  return true;
}
var U64 = (1n << 64n) - 1n;
function number(s, i = 0) {
  while (s[i] === " " || s[i] === "\t")
    i++;
  if (!isDigit(s[i]))
    return null;
  let j = i;
  while (isDigit(s[j]))
    j++;
  const v = BigInt(s.slice(i, j));
  return v > U64 ? null : v;
}
function u64(v) {
  return BigInt.asUintN(64, v);
}
function int32(v) {
  return Number(BigInt.asIntN(32, v));
}
function strtod(s, i) {
  let p = i;
  while (isSpace(s[p]))
    p++;
  let sign = 1;
  if (s[p] === "+" || s[p] === "-") {
    if (s[p] === "-")
      sign = -1;
    p++;
  }
  const rest = s.slice(p);
  let m = /^inf(inity)?/i.exec(rest);
  if (m)
    return [sign * Infinity, p + m[0].length];
  m = /^nan(\([0-9A-Za-z_]*\))?/i.exec(rest);
  if (m)
    return [NaN, p + m[0].length];
  m = /^0[xX]([0-9a-fA-F]+\.?[0-9a-fA-F]*|\.[0-9a-fA-F]+)([pP][+-]?[0-9]+)?/.exec(rest);
  if (m) {
    const [whole = "", frac = ""] = (m[1] ?? "").split(".");
    const mant = BigInt("0x0" + whole + frac);
    const exp = (m[2] ? Number(m[2].slice(1)) : 0) - 4 * frac.length;
    return [sign * Number(mant) * Math.pow(2, exp), p + m[0].length];
  }
  m = /^([0-9]+\.?[0-9]*|\.[0-9]+)([eE][+-]?[0-9]+)?/.exec(rest);
  if (m)
    return [sign * Number(m[0]), p + m[0].length];
  return [0, i];
}
function exact(x) {
  const view = new DataView(new ArrayBuffer(8));
  view.setFloat64(0, x);
  const hi = view.getUint32(0), lo = view.getUint32(4);
  const e = hi >>> 20 & 2047;
  let mant = BigInt(hi & 1048575) << 32n | BigInt(lo);
  let exp;
  if (e === 0) {
    exp = -1074;
  } else {
    mant |= 1n << 52n;
    exp = e - 1075;
  }
  if (exp >= 0)
    return { digits: mant << BigInt(exp), scale: 0 };
  return { digits: mant * 5n ** BigInt(-exp), scale: -exp };
}
function roundDiv(digits, k) {
  const d = 10n ** BigInt(k);
  let q = digits / d;
  const r = digits % d, half = d / 2n;
  if (r > half || r === half && q % 2n === 1n)
    q++;
  return q;
}
function negative(x) {
  return x < 0 || Object.is(x, -0);
}
function special(x) {
  if (Number.isNaN(x))
    return "nan";
  if (!Number.isFinite(x))
    return x < 0 ? "-inf" : "inf";
  return null;
}
function fixed(x, prec) {
  const sp = special(x);
  if (sp !== null)
    return sp;
  const { digits, scale } = exact(Math.abs(x));
  const q = scale <= prec ? digits * 10n ** BigInt(prec - scale) : roundDiv(digits, scale - prec);
  let s = q.toString().padStart(prec + 1, "0");
  if (prec > 0)
    s = s.slice(0, s.length - prec) + "." + s.slice(s.length - prec);
  return (negative(x) ? "-" : "") + s;
}
function general(x, precision) {
  const sp = special(x);
  if (sp !== null)
    return sp;
  const P = precision === 0 ? 1 : precision;
  let m, X;
  if (x === 0) {
    m = "0".repeat(P);
    X = 0;
  } else {
    const { digits, scale } = exact(Math.abs(x));
    const D = digits.toString();
    X = D.length - 1 - scale;
    if (D.length <= P) {
      m = D.padEnd(P, "0");
    } else {
      let q = roundDiv(digits, D.length - P);
      if (q === 10n ** BigInt(P)) {
        q = 10n ** BigInt(P - 1);
        X++;
      }
      m = q.toString();
    }
  }
  const strip = (int, frac) => {
    frac = frac.replace(/0+$/, "");
    return frac === "" ? int : int + "." + frac;
  };
  let body;
  if (X < -4 || X >= P) {
    const e = Math.abs(X).toString().padStart(2, "0");
    body = strip(m[0] ?? "0", m.slice(1)) + "e" + (X < 0 ? "-" : "+") + e;
  } else if (X >= 0) {
    body = strip(m.slice(0, X + 1), m.slice(X + 1));
  } else {
    body = strip("0", "0".repeat(-X - 1) + m);
  }
  return (negative(x) ? "-" : "") + body;
}

// ts/decide.ts
import { availableParallelism } from "os";

// ts/classify.ts
var LABEL_SIZE = 64;
var INTERPRETERS = ["perl", "python", "python3", "node", "sh", "bash", "dash"];
var CLAUDE_HEADLESS = ["-p", "--print", "--bg"];
var CODEX_HEADLESS = ["exec", "e", "review"];
function base(s) {
  const slash = s.lastIndexOf("/");
  return slash < 0 ? s : s.slice(slash + 1);
}
function subcommand(av) {
  for (let i = 1;i < av.length; i++) {
    const a = av[i];
    if (a[0] !== "-" && a[0] !== "+")
      return a;
  }
  return "";
}
function classify(argv) {
  let at = 0;
  if (argv.length < 1)
    return null;
  if (INTERPRETERS.includes(base(argv[0]))) {
    for (at = 1;at < argv.length && argv[at][0] === "-"; at++) {
      const a = argv[at];
      if (a === "-c" || a === "-e" || a === "-E")
        return null;
    }
    if (at === argv.length)
      return null;
  }
  const av = argv.slice(at);
  const name = base(av[0]);
  let sub = subcommand(av);
  let kind = 0 /* NONE */;
  if (name === "prove") {
    kind = 1 /* PROVE */;
    sub = "";
  } else if (name === "cpanm" || name === "perlbench") {
    kind = 3 /* BUILD */;
    sub = "";
  } else if (name === "dzil") {
    if (sub === "build")
      kind = 3 /* BUILD */;
    else if (sub === "test" || sub === "release")
      kind = 2 /* SUITE */;
  } else if (name === "make") {
    if (av.slice(1).includes("test")) {
      kind = 2 /* SUITE */;
      sub = "test";
    }
  } else if (name === "docker" || name === "podman") {
    if (sub === "build" || sub === "run")
      kind = 3 /* BUILD */;
  } else if (name === "cargo") {
    if (sub === "build")
      kind = 3 /* BUILD */;
    else if (sub === "test")
      kind = 2 /* SUITE */;
  } else if (name === "npm") {
    if (sub === "test")
      kind = 2 /* SUITE */;
  } else if (name === "claude" || name === "codex") {
    const headless = name === "claude" ? CLAUDE_HEADLESS : CODEX_HEADLESS;
    const word = av.slice(1).find((a) => headless.includes(a));
    if (word !== undefined) {
      kind = 4 /* AGENT */;
      sub = word;
    }
  }
  if (kind === 0 /* NONE */)
    return null;
  return { kind, at, label: fit(name + (sub !== "" ? " " + sub : ""), LABEL_SIZE) };
}
var MAX_WORDS = 32;
var WORD_MAX = 256;
var MAX_HEREDOCS = 8;
var DELIM_MAX = 64;
var PREFIXES = [
  "!",
  "{",
  "}",
  "if",
  "then",
  "else",
  "elif",
  "while",
  "until",
  "do",
  "time",
  "exec",
  "nice",
  "ionice",
  "nohup",
  "timeout",
  "env",
  "stdbuf",
  "setsid",
  "xargs"
];
function assignment(w) {
  let i = 0;
  if (!isAlpha(w[0]) && w[0] !== "_")
    return false;
  while (isAlpha(w[i]) || isDigit(w[i]) || w[i] === "_")
    i++;
  return w[i] === "=" || w[i] === "+" && w[i + 1] === "=";
}

class Words {
  w = [];
  cur = "";
  open = false;
  skip = false;
  begin() {
    if (!this.open) {
      this.open = true;
      this.cur = "";
    }
  }
  put(c) {
    this.begin();
    if (this.w.length < MAX_WORDS && this.cur.length < WORD_MAX - 1)
      this.cur += c;
  }
  endWord() {
    if (!this.open)
      return;
    this.open = false;
    if (this.skip)
      this.skip = false;
    else if (this.w.length < MAX_WORDS)
      this.w.push(this.cur);
  }
  endCommand() {
    this.endWord();
    this.skip = false;
    let i = 0, prefixed = false;
    for (;i < this.w.length; i++) {
      const w = this.w[i];
      if (assignment(w))
        continue;
      if (prefixed && (w[0] === "-" || isDigit(w[0])))
        continue;
      if (PREFIXES.includes(w)) {
        prefixed = true;
        continue;
      }
      break;
    }
    const m = classify(this.w.slice(i));
    this.w = [];
    return m;
  }
}
function at(s, i) {
  return i < s.length ? s[i] : "\x00";
}
function heredocStart(s, p) {
  let delim = "", quote = "", strip = false;
  p += 2;
  if (at(s, p) === "-") {
    strip = true;
    p++;
  }
  while (at(s, p) === " " || at(s, p) === "\t")
    p++;
  for (;at(s, p) !== "\x00"; p++) {
    const c = at(s, p);
    if (quote !== "") {
      if (c === quote)
        quote = "";
      else if (delim.length < DELIM_MAX - 1)
        delim += c;
      continue;
    }
    if (c === "'" || c === '"') {
      quote = c;
      continue;
    }
    if (c === "\\" && at(s, p + 1) !== "\x00")
      p++;
    else if (" \t\n;&|()<>`".includes(c))
      break;
    if (delim.length < DELIM_MAX - 1)
      delim += at(s, p);
  }
  return { delim, strip, last: p - 1 };
}
function skipHeredocs(s, p, docs) {
  for (const doc of docs) {
    for (;; ) {
      if (at(s, p) !== `
`)
        return -1;
      let line = p + 1;
      let end = s.indexOf(`
`, line);
      if (end < 0)
        end = s.length;
      p = end;
      if (doc.strip)
        while (at(s, line) === "\t")
          line++;
      if (end - line === doc.delim.length && s.startsWith(doc.delim, line))
        break;
    }
  }
  return p;
}
function heavyCommand(cmd) {
  const s = new Words;
  const docs = [];
  let q = "plain";
  for (let p = 0;p < cmd.length; p++) {
    const c = cmd[p];
    if (q === "single") {
      if (c === "'")
        q = "plain";
      else
        s.put(c);
      continue;
    }
    if (q === "double") {
      if (c === '"') {
        q = "plain";
      } else if (c === "\\" && at(cmd, p + 1) !== "\x00" && '"\\$`\n'.includes(at(cmd, p + 1))) {
        if (at(cmd, p + 1) !== `
`)
          s.put(at(cmd, p + 1));
        p++;
      } else {
        s.put(c);
      }
      continue;
    }
    let separator = false;
    switch (c) {
      case "'":
        q = "single";
        s.begin();
        break;
      case '"':
        q = "double";
        s.begin();
        break;
      case "\\":
        if (at(cmd, p + 1) === `
`)
          p++;
        else if (at(cmd, p + 1) !== "\x00")
          s.put(at(cmd, ++p));
        break;
      case " ":
      case "\t":
      case "\r":
        s.endWord();
        break;
      case "#":
        if (s.open) {
          s.put(c);
          break;
        }
        while (at(cmd, p + 1) !== "\x00" && at(cmd, p + 1) !== `
`)
          p++;
        break;
      case "<":
      case ">":
        if (c === "<" && at(cmd, p + 1) === "<" && at(cmd, p + 2) !== "<") {
          s.endWord();
          const doc = heredocStart(cmd, p);
          if (docs.length < MAX_HEREDOCS && doc.delim !== "")
            docs.push(doc);
          p = doc.last;
          break;
        }
        s.endWord();
        while ("<>&|".includes(at(cmd, p + 1)) && at(cmd, p + 1) !== "\x00")
          p++;
        s.skip = true;
        break;
      case "&":
        if (at(cmd, p + 1) === ">") {
          s.endWord();
          while (at(cmd, p + 1) === ">")
            p++;
          s.skip = true;
          break;
        }
        separator = true;
        break;
      case `
`:
      case ";":
      case "|":
      case "(":
      case ")":
      case "`":
        separator = true;
        break;
      default:
        s.put(c);
    }
    if (separator) {
      const m = s.endCommand();
      if (m !== null)
        return m;
      if (c === `
` && docs.length > 0) {
        p = skipHeredocs(cmd, p, docs);
        docs.length = 0;
        if (p < 0 || p >= cmd.length)
          return null;
      }
    }
  }
  return s.endCommand();
}
var SHELLS = ["bash", "sh", "dash", "zsh"];
function claudeEval(s) {
  let p = s.indexOf("eval ");
  while (p > 0 && s[p - 1] !== " ")
    p = s.indexOf("eval ", p + 1);
  if (p < 0)
    return null;
  let out = "";
  for (p += 5;at(s, p) !== "\x00" && at(s, p) !== " "; ) {
    const c = at(s, p);
    if (c === "'") {
      const q = s.indexOf("'", p + 1);
      if (q < 0)
        return null;
      out += s.slice(p + 1, q);
      p = q + 1;
    } else if (c === '"') {
      for (p++;at(s, p) !== '"'; p++) {
        const d = at(s, p);
        if (d === "\x00" || d === "$" || d === "`")
          return null;
        if (d === "\\" && at(s, p + 1) !== "\x00" && '"\\$`\n'.includes(at(s, p + 1))) {
          p++;
          if (at(s, p) === `
`)
            continue;
        }
        out += at(s, p);
      }
      p++;
    } else if (c === "\\" && at(s, p + 1) !== "\x00") {
      if (at(s, p + 1) !== `
`)
        out += at(s, p + 1);
      p += 2;
    } else {
      return null;
    }
  }
  if (s.startsWith(" < /dev/null", p))
    p += 12;
  if (!s.startsWith(" && pwd -P >| ", p))
    return null;
  p += 14;
  let q = p;
  while (q < s.length && !` 	
'"\\$\`;&|<>()`.includes(s[q]))
    q++;
  return q === s.length && q - p > 4 && s.endsWith("-cwd") ? out : null;
}
function shellCommand(av, h) {
  if (av.length < 3 || !SHELLS.includes(base(av[0])) || av[1] !== "-c" && av[1] !== "-lc")
    return null;
  let cmd = null;
  if (h !== 2 /* CODEX */)
    cmd = claudeEval(av[2]);
  if (cmd === null && h !== 1 /* CLAUDE */)
    cmd = av[2];
  return cmd;
}
function splitArgv(buf, max) {
  const av = [];
  for (let p = 0;p < buf.length && av.length < max; ) {
    let end = buf.indexOf("\x00", p);
    if (end < 0)
      end = buf.length;
    av.push(buf.slice(p, end));
    p = end + 1;
  }
  while (av.length > 1 && av[av.length - 1] === "")
    av.pop();
  return av;
}

// ts/cjson.ts
var NESTING_LIMIT = 1000;

class Buf {
  content;
  length;
  offset = 0;
  depth = 0;
  constructor(content, length) {
    this.content = content;
    this.length = length;
  }
  canRead(size) {
    return this.offset + size <= this.length;
  }
  canAccess(index) {
    return this.offset + index < this.length;
  }
  at(index = 0) {
    return this.content.charCodeAt(this.offset + index);
  }
  startsWith(word) {
    return this.content.startsWith(word, this.offset);
  }
}
function skipWhitespace(b) {
  if (!b.canAccess(0))
    return;
  while (b.canAccess(0) && b.at() <= 32)
    b.offset++;
  if (b.offset === b.length)
    b.offset--;
}
function hex4(s, i) {
  let h = 0;
  for (let k = 0;k < 4; k++) {
    const c = s.charCodeAt(i + k);
    if (c >= 48 && c <= 57)
      h += c - 48;
    else if (c >= 65 && c <= 70)
      h += 10 + c - 65;
    else if (c >= 97 && c <= 102)
      h += 10 + c - 97;
    else
      return 0;
    if (k < 3)
      h <<= 4;
  }
  return h;
}
function utf8Of(cp) {
  if (cp < 128)
    return String.fromCharCode(cp);
  if (cp < 2048)
    return String.fromCharCode(192 | cp >> 6, 128 | cp & 63);
  if (cp < 65536)
    return String.fromCharCode(224 | cp >> 12, 128 | cp >> 6 & 63, 128 | cp & 63);
  return String.fromCharCode(240 | cp >> 18, 128 | cp >> 12 & 63, 128 | cp >> 6 & 63, 128 | cp & 63);
}
function parseString(b) {
  const s = b.content;
  if (!b.canAccess(0) || b.at() !== 34)
    return null;
  let end = b.offset + 1;
  while (end < b.length && s[end] !== '"') {
    if (s[end] === "\\") {
      if (end + 1 >= b.length)
        return null;
      end++;
    }
    end++;
  }
  if (end >= b.length || s[end] !== '"')
    return null;
  let out = "";
  let p = b.offset + 1;
  while (p < end) {
    if (s[p] !== "\\") {
      out += s[p++];
      continue;
    }
    let len = 2;
    switch (s[p + 1]) {
      case "b":
        out += "\b";
        break;
      case "f":
        out += "\f";
        break;
      case "n":
        out += `
`;
        break;
      case "r":
        out += "\r";
        break;
      case "t":
        out += "\t";
        break;
      case '"':
      case "\\":
      case "/":
        out += s[p + 1];
        break;
      case "u": {
        if (end - p < 6)
          return null;
        const first = hex4(s, p + 2);
        let cp;
        if (first >= 56320 && first <= 57343)
          return null;
        if (first >= 55296 && first <= 56319) {
          const second = p + 6;
          if (end - second < 6 || s[second] !== "\\" || s[second + 1] !== "u")
            return null;
          const low = hex4(s, second + 2);
          if (low < 56320 || low > 57343)
            return null;
          cp = 65536 + ((first & 1023) << 10 | low & 1023);
          len = 12;
        } else {
          cp = first;
          len = 6;
        }
        out += utf8Of(cp);
        break;
      }
      default:
        return null;
    }
    p += len;
  }
  b.offset = end + 1;
  const nul = out.indexOf("\x00");
  return nul < 0 ? out : out.slice(0, nul);
}
function parseNumber(b) {
  let n = 0;
  while (b.canAccess(n) && "0123456789+-eE.".includes(b.content[b.offset + n] ?? "x"))
    n++;
  const text = b.content.slice(b.offset, b.offset + n);
  const [v, end] = strtod(text, 0);
  if (end === 0)
    return null;
  b.offset += end;
  return { t: "num", v };
}
function parseValue(b) {
  if (b.canRead(4) && b.startsWith("null")) {
    b.offset += 4;
    return { t: "null" };
  }
  if (b.canRead(5) && b.startsWith("false")) {
    b.offset += 5;
    return { t: "bool", v: false };
  }
  if (b.canRead(4) && b.startsWith("true")) {
    b.offset += 4;
    return { t: "bool", v: true };
  }
  if (!b.canAccess(0))
    return null;
  const c = b.at();
  if (c === 34) {
    const v = parseString(b);
    return v === null ? null : { t: "str", v };
  }
  if (c === 45 || c >= 48 && c <= 57)
    return parseNumber(b);
  if (c === 91 || c === 123)
    return parseContainer(b, c === 123);
  return null;
}
function parseContainer(b, object) {
  const close = object ? 125 : 93;
  const arr = [];
  const obj = [];
  if (b.depth >= NESTING_LIMIT)
    return null;
  b.depth++;
  b.offset++;
  skipWhitespace(b);
  if (!(b.canAccess(0) && b.at() === close)) {
    if (!b.canAccess(0))
      return null;
    b.offset--;
    do {
      if (object && !b.canAccess(1))
        return null;
      b.offset++;
      skipWhitespace(b);
      let key = null;
      if (object) {
        key = parseString(b);
        if (key === null)
          return null;
        skipWhitespace(b);
        if (!b.canAccess(0) || b.at() !== 58)
          return null;
        b.offset++;
        skipWhitespace(b);
      }
      const v = parseValue(b);
      if (v === null)
        return null;
      if (key !== null)
        obj.push([key, v]);
      else
        arr.push(v);
      skipWhitespace(b);
    } while (b.canAccess(0) && b.at() === 44);
    if (!b.canAccess(0) || b.at() !== close)
      return null;
  }
  b.depth--;
  b.offset++;
  return object ? { t: "obj", items: obj } : { t: "arr", items: arr };
}
function parse2(text, length, nullTerminated) {
  if (length === 0)
    return null;
  const b = new Buf(text, length);
  if (b.canAccess(4) && text.startsWith("\xEF\xBB\xBF"))
    b.offset += 3;
  skipWhitespace(b);
  const value = parseValue(b);
  if (value === null)
    return null;
  if (nullTerminated) {
    skipWhitespace(b);
    if (b.offset >= b.length || b.at() !== 0)
      return null;
  }
  return { value, end: b.offset };
}
function get(o, name) {
  if (o === null || o.t !== "obj")
    return null;
  for (const [k, v] of o.items)
    if (k === name)
      return v;
  return null;
}
function str(v) {
  return v !== null && v.t === "str" ? v.v : null;
}
function children(v) {
  if (v === null)
    return [];
  if (v.t === "arr")
    return v.items;
  if (v.t === "obj")
    return v.items.map(([, x]) => x);
  return [];
}
var INT_MAX = 2147483647;
var INT_MIN = -2147483648;
function compareDouble(a, b) {
  const max = Math.max(Math.abs(a), Math.abs(b));
  return Math.abs(a - b) <= max * Number.EPSILON;
}
function printNumber(d) {
  if (!Number.isFinite(d))
    return "null";
  const vi = d >= INT_MAX ? INT_MAX : d <= INT_MIN ? INT_MIN : Math.trunc(d);
  if (d === vi)
    return String(vi);
  const s = general(d, 15);
  const [back] = strtod(s, 0);
  return compareDouble(back, d) ? s : general(d, 17);
}
function printString(s) {
  let out = '"';
  for (let i = 0;i < s.length; i++) {
    const c = s[i], code = s.charCodeAt(i);
    if (code === 0)
      break;
    if (code > 31 && c !== '"' && c !== "\\")
      out += c;
    else if (c === "\\" || c === '"')
      out += "\\" + c;
    else if (c === "\b")
      out += "\\b";
    else if (c === "\f")
      out += "\\f";
    else if (c === `
`)
      out += "\\n";
    else if (c === "\r")
      out += "\\r";
    else if (c === "\t")
      out += "\\t";
    else
      out += "\\u" + code.toString(16).padStart(4, "0");
  }
  return out + '"';
}
function print(v) {
  switch (v.t) {
    case "null":
      return "null";
    case "bool":
      return v.v ? "true" : "false";
    case "num":
      return printNumber(v.v);
    case "str":
      return printString(v.v);
    case "arr":
      return "[" + v.items.map(print).join(",") + "]";
    case "obj":
      return "{" + v.items.map(([k, x]) => printString(k) + ":" + print(x)).join(",") + "}";
  }
}
var jnull = { t: "null" };
var jbool = (v) => ({ t: "bool", v });
var jnum = (v) => ({ t: "num", v });
var jstr = (v) => ({ t: "str", v });
var jarr = (items) => ({ t: "arr", items });
var jobj = (items) => ({ t: "obj", items });

// ts/env.ts
function getenv(name) {
  const v = process.env[name];
  return v === undefined ? null : utf8Bytes(v);
}

// ts/learned.ts
import { closeSync as closeSync2, constants as constants2, fstatSync, openSync as openSync2, readSync as readSync2 } from "fs";

// ts/measure.ts
import { closeSync, constants, openSync, readdirSync, readSync } from "fs";
var PATH_MAX = 4096;
function slurp(root, path, size) {
  const full = root + path;
  if (full.length >= PATH_MAX)
    return null;
  let fd;
  try {
    fd = openSync(pathOf(full), constants.O_RDONLY);
  } catch {
    return null;
  }
  try {
    const buf = Buffer.alloc(size - 1);
    let total = 0;
    while (total < size - 1) {
      const r = readSync(fd, buf, total, size - 1 - total, null);
      if (r === 0)
        break;
      total += r;
    }
    return fromBuffer(buf.subarray(0, total));
  } catch {
    return null;
  } finally {
    closeSync(fd);
  }
}
function listDir(root, path) {
  const full = root + path;
  if (full.length >= PATH_MAX)
    return null;
  try {
    return readdirSync(pathOf(full), { encoding: "buffer" }).map((name) => fromBuffer(name));
  } catch {
    return null;
  }
}
function meminfo(buf, key) {
  for (let p = buf.indexOf(key);p >= 0; p = buf.indexOf(key, p + key.length))
    if (p === 0 || buf[p - 1] === `
`)
      return number(buf, p + key.length);
  return null;
}
function avg10(buf, key) {
  const p = buf.indexOf(key);
  if (p < 0)
    return -1;
  const [v, end] = strtod(buf, p + key.length);
  return end !== p + key.length && v >= 0 && v <= 100 ? v : -1;
}
function readPressure(root) {
  const pr = { full: -1, swap: -1 };
  let buf = slurp(root, "/proc/pressure/memory", 8192);
  if (buf !== null && buf.length > 0)
    pr.full = avg10(cstr(buf), "full avg10=");
  buf = slurp(root, "/proc/meminfo", 8192);
  if (buf !== null && buf.length > 0) {
    const text = cstr(buf);
    const total = meminfo(text, "SwapTotal:");
    const avail = total === null ? null : meminfo(text, "SwapFree:");
    if (total !== null && avail !== null && total > 0n && avail <= total)
      pr.swap = int32(u64((total - avail) * 100n) / total);
  }
  return pr;
}
function psiSome(root) {
  const buf = slurp(root, "/proc/pressure/memory", 8192);
  return buf !== null && buf.length > 0 ? avg10(cstr(buf), "some avg10=") : -1;
}
function zramFill(root) {
  if ((root + "/sys/block").length >= PATH_MAX)
    return -1;
  const names = listDir(root, "/sys/block");
  if (names === null)
    return -1;
  let size = 0n, data = 0n;
  for (const name of names) {
    if (!name.startsWith("zram"))
      continue;
    let buf = slurp(root, "/sys/block/" + name + "/disksize", 256);
    const s = buf !== null && buf.length > 0 ? number(cstr(buf)) : null;
    if (s === null || s === 0n)
      continue;
    buf = slurp(root, "/sys/block/" + name + "/mm_stat", 256);
    const d = buf !== null && buf.length > 0 ? number(cstr(buf)) : null;
    if (d === null)
      continue;
    size = u64(size + s);
    data = u64(data + d);
  }
  return size !== 0n ? int32(u64(data * 100n) / size) : -1;
}

// ts/learned.ts
var LEARNED_FILE = "learned.jsonl";
var LEARNED_BYTES = 1 << 20;
var LEARNED_LINES = 256;
function learnOff() {
  return getenv("LOADGUARD_LEARN") === "0";
}
function stateFile(name) {
  const xdg = getenv("XDG_STATE_HOME"), home = getenv("HOME");
  let path;
  if (xdg !== null && xdg[0] === "/")
    path = xdg + "/loadguard/" + name;
  else if (home !== null && home[0] === "/")
    path = home + "/.local/state/loadguard/" + name;
  else
    return null;
  return path.length < PATH_MAX ? path : null;
}
function readRegular(path, max) {
  let fd;
  try {
    fd = openSync2(pathOf(path), constants2.O_RDONLY | constants2.O_NONBLOCK | constants2.O_NOCTTY);
  } catch (e) {
    return { buf: null, state: e.code === "ENOENT" ? "none" : "unreadable" };
  }
  try {
    const st = fstatSync(fd);
    if (!st.isFile())
      return { buf: null, state: "unreadable" };
    if (st.size > max)
      return { buf: null, state: "too-large" };
    const buf = Buffer.alloc(st.size);
    let n = 0;
    while (n < st.size) {
      const r = readSync2(fd, buf, n, st.size - n, null);
      if (r === 0)
        break;
      n += r;
    }
    return { buf: fromBuffer(buf.subarray(0, n)), state: "ok" };
  } catch {
    return { buf: null, state: "unreadable" };
  } finally {
    closeSync2(fd);
  }
}
function parseLessonObject(line) {
  const r = parse2(line, line.length, false);
  if (r === null)
    return null;
  let end = r.end;
  while (end < line.length && isSpace(line[end]))
    end++;
  if (end !== line.length || r.value.t !== "obj" || str(get(r.value, "command")) === null)
    return null;
  return r.value;
}
function lessonObjects(buf) {
  const out = [];
  let lines = 0;
  for (let line = 0;line < buf.length && lines < LEARNED_LINES; lines++) {
    let end = buf.indexOf(`
`, line);
    if (end < 0)
      end = buf.length;
    const o = parseLessonObject(buf.slice(line, end));
    if (o !== null)
      out.push(o);
    line = end + 1;
  }
  return out;
}
function parseLesson(o) {
  const command = str(get(o, "command"));
  const peak = get(o, "peak_rss"), last = str(get(o, "last_seen"));
  let date = "";
  if (last !== null && last.length >= 10) {
    let i = 0;
    for (;i < 10; i++)
      if (i === 4 || i === 7 ? last[i] !== "-" : !isDigit(last[i]))
        break;
    if (i === 10)
      date = last.slice(0, 10);
  }
  return { command, peak: peak !== null && peak.t === "num" && peak.v > 0 ? peak.v : -1, last: date };
}
var loaded = null;
function loadLessons() {
  if (loaded !== null)
    return loaded;
  loaded = { state: "off", lessons: [] };
  if (learnOff())
    return loaded;
  loaded.state = "none";
  const path = stateFile(LEARNED_FILE);
  if (path === null)
    return loaded;
  const { buf, state } = readRegular(path, LEARNED_BYTES);
  loaded.state = state;
  if (buf === null)
    return loaded;
  for (const o of lessonObjects(buf))
    loaded.lessons.push(parseLesson(o));
  return loaded;
}
function learnedFile() {
  return stateFile(LEARNED_FILE);
}
function lessonFor(command) {
  return loadLessons().lessons.find((l) => l.command === command) ?? null;
}
function humanSize(bytes) {
  return bytes >= 1073741824 ? fixed(bytes / 1073741824, 1) + " GiB" : fixed(bytes / 1048576, 0) + " MiB";
}
function lessonLabel(ls, size) {
  let label = fit("learned", size);
  if (ls.peak > 0)
    label += fit(": peaked at " + fit(humanSize(ls.peak), 32) + " RSS", size - label.length);
  if (ls.last !== "")
    label += fit(" on " + ls.last, size - label.length);
  return label;
}
function cut(s, size) {
  if (s.length < size)
    return s;
  let n = size - 4;
  while (n > 0 && (s.charCodeAt(n) & 192) === 128)
    n--;
  return s.slice(0, n) + "...";
}

// ts/payload.ts
var MAX_PAYLOAD = 8 << 20;
async function readAll(stream) {
  const parts = [];
  let size = 0;
  for await (const chunk of stream) {
    size += chunk.length;
    if (size <= MAX_PAYLOAD)
      parts.push(chunk);
  }
  if (size > MAX_PAYLOAD)
    return null;
  const buf = new Uint8Array(size);
  let at = 0;
  for (const part of parts) {
    buf.set(part, at);
    at += part.length;
  }
  return buf;
}
function parsePayload(buf) {
  const text = fromBuffer(buf);
  if (!validUtf8(text))
    return null;
  return parse2(text + "\x00", text.length + 1, true)?.value ?? null;
}
function bashToolInput(payload) {
  if (payload === null || payload.t !== "obj")
    return null;
  if (str(get(payload, "tool_name")) !== "Bash")
    return null;
  const input = get(payload, "tool_input");
  if (input === null || input.t !== "obj" || str(get(input, "command")) === null)
    return null;
  return input;
}
function bashCommand(payload) {
  return str(get(bashToolInput(payload), "command"));
}

// ts/slots.ts
import { readlinkSync } from "fs";
var SLICE = "app-loadguard.slice";
var SHOWN = 3;
var MAX_DEPTH = 64;
var LABEL_SIZE2 = 48;
var HOLDER_SIZE = 160;
var CMDLINE_SIZE = 1 << 16;
var INT_MAX2 = 2147483647;
function sanitize(s) {
  const utf8 = validUtf8(s);
  let out = "";
  for (let i = 0;i < s.length; i++) {
    const c = s.charCodeAt(i);
    out += c < 32 || c === 127 || c >= 128 && !utf8 ? "?" : s[i];
  }
  return out;
}
function readPpid(root, pid) {
  const raw = slurp(root, "/proc/" + pid + "/stat", 1024);
  if (raw === null || raw.length === 0)
    return null;
  const buf = cstr(raw);
  let p = buf.lastIndexOf(")");
  if (p < 0)
    return null;
  p++;
  while (isSpace(buf[p]))
    p++;
  if (p >= buf.length)
    return null;
  p++;
  while (isSpace(buf[p]))
    p++;
  const m = /^[+-]?[0-9]+/.exec(buf.slice(p));
  if (m === null)
    return null;
  let v = BigInt(m[0]);
  const LONG = 1n << 63n;
  if (v >= LONG)
    v = LONG - 1n;
  if (v < -LONG)
    v = -LONG;
  return Number(BigInt.asIntN(32, v));
}
function learnedShell(av) {
  if (loadLessons().lessons.length === 0)
    return null;
  const cmd = shellCommand(av, 0 /* ANY */);
  if (cmd === null || lessonFor(cmd) === null)
    return null;
  return cut(cmd, LABEL_SIZE2);
}
function processKind(root, pid) {
  const none = { kind: 0 /* NONE */, label: "" };
  const buf = slurp(root, "/proc/" + pid + "/cmdline", CMDLINE_SIZE);
  if (buf === null || buf.length === 0)
    return none;
  let av = splitArgv(buf, MAX_WORDS);
  if (av.length === 1 && av[0].includes(" "))
    av = av[0].split(" ").filter((w) => w !== "").slice(0, MAX_WORDS);
  const m = classify(av);
  if (m === null) {
    if (buf.length >= CMDLINE_SIZE - 1)
      return none;
    const label = learnedShell(av);
    return label === null ? none : { kind: 5 /* LEARNED */, label };
  }
  let label = fit(base(av[m.at]), LABEL_SIZE2);
  for (let i = m.at + 1;i < av.length; i++) {
    const arg = av[i];
    if (label.length + 1 + arg.length >= LABEL_SIZE2) {
      if (label.length + 4 < LABEL_SIZE2)
        label += " ...";
      break;
    }
    label += " " + arg;
  }
  return { kind: m.kind, label };
}
function holdsSlot(k) {
  return k !== 0 /* NONE */ && k !== 4 /* AGENT */;
}
function describe3(root, p) {
  const path = root + "/proc/" + p.pid + "/cwd";
  let cwd = null;
  if (path.length < PATH_MAX) {
    try {
      cwd = fromBuffer(readlinkSync(pathOf(path), { encoding: "buffer" })).slice(0, PATH_MAX - 1);
    } catch {
      cwd = null;
    }
  }
  let out;
  if (cwd === null || cwd.length === 0) {
    out = fit(p.label, HOLDER_SIZE);
  } else {
    cwd = cstr(cwd);
    const home = getenv("HOME");
    const hl = home !== null ? cstr(home).length : 0;
    let where = cwd;
    if (home !== null && hl > 1 && cwd.startsWith(cstr(home)) && (cwd.length === hl || cwd[hl] === "/"))
      where = "~" + cwd.slice(hl);
    out = p.label + " in " + where;
    if (out.length >= HOLDER_SIZE)
      out = out.slice(0, HOLDER_SIZE - 4) + "...";
  }
  return sanitize(out);
}
function scanSlots(root) {
  const sl = { busy: 0, holders: [] };
  const names = listDir(root, "/proc");
  if (names === null)
    return sl;
  const ps = [];
  for (const name of names) {
    if (!/^[0-9]+$/.test(name))
      continue;
    const big = BigInt(name);
    if (big <= 0n || big > BigInt(INT_MAX2))
      continue;
    const pid = Number(big);
    const cgroup = slurp(root, "/proc/" + pid + "/cgroup", 4096);
    if (cgroup === null || cgroup.length === 0 || !cstr(cgroup).includes("/" + SLICE + "/"))
      continue;
    const ppid = readPpid(root, pid);
    if (ppid === null)
      continue;
    ps.push({ pid, ppid, ...processKind(root, pid) });
  }
  ps.sort((a, b) => a.pid - b.pid);
  const byPid = new Map;
  for (const p of ps)
    if (!byPid.has(p.pid))
      byPid.set(p.pid, p);
  const heavyAbove = (p) => {
    for (let depth = 0;depth < MAX_DEPTH; depth++) {
      const up = byPid.get(p.ppid);
      if (up === undefined)
        return false;
      if (holdsSlot(up.kind))
        return true;
      p = up;
    }
    return false;
  };
  for (const p of ps) {
    if (!holdsSlot(p.kind) || heavyAbove(p))
      continue;
    if (sl.holders.length < SHOWN)
      sl.holders.push(describe3(root, p));
    sl.busy++;
  }
  return sl;
}

// ts/decide.ts
var PSI_FULL_DEFAULT = 10;
var SWAP_USED_DEFAULT = 90;
var LEARN_RSS_DEFAULT = 20;
var LIMITS = {
  psiFull: { env: "LOADGUARD_PSI_FULL", lo: 1, hi: 100 },
  swapUsed: { env: "LOADGUARD_SWAP_USED", lo: 1, hi: 100 },
  slots: { env: "LOADGUARD_HEAVY_SLOTS", lo: 1, hi: 4096 },
  learnRss: { env: "LOADGUARD_LEARN_RSS", lo: 1, hi: 100 }
};
function envInt(name, def, lo, hi) {
  const s = getenv(name);
  if (s === null || !isDigit(s[0]))
    return def;
  let v = 0, i = 0;
  for (;isDigit(s[i]); i++)
    if ((v = v * 10 + (s.charCodeAt(i) - 48)) > hi)
      return def;
  if (s[i] === "%")
    i++;
  return i === s.length && v >= lo ? v : def;
}
function limit(which, def) {
  const l = LIMITS[which];
  return envInt(l.env, def, l.lo, l.hi);
}
function throttleOff() {
  return getenv("LOADGUARD_THROTTLE") === "0";
}
var nprocOverride = null;
function setNproc(n) {
  nprocOverride = n;
}
function defaultSlots() {
  const n = nprocOverride ?? availableParallelism();
  return n >= 2 ? Math.floor(n / 2) : 1;
}

class Text {
  size;
  t = "";
  constructor(size) {
    this.size = size;
  }
  add(s) {
    if (this.t.length + 1 >= this.size)
      return;
    this.t = (this.t + s).slice(0, this.size - 1);
  }
}
function pressureFigures(r, pr, c) {
  if (pr.full >= 0)
    r.add("memory pressure full=" + fixed(pr.full, 1) + "% (limit " + c.psiFull + "%)");
  else
    r.add("memory pressure n/a");
  if (pr.swap >= 0)
    r.add(", swap " + pr.swap + "% used (limit " + c.swapUsed + "%)");
}
function measures(r, root, pr, c) {
  const zram = zramFill(root);
  pressureFigures(r, pr, c);
  if (zram >= 0)
    r.add(", zram " + zram + "% full");
  r.add(`.
`);
}
function advice(r, m, slots) {
  r.add((slots ? "Wait for one to finish, then retry" : "Wait and retry later") + "; light commands (git status, ls, cat) still run.");
  switch (m.kind) {
    case 1 /* PROVE */:
      if (slots)
        r.add(" When you retry, run fewer tests: `prove -l t/foo.t` instead of `-r`.");
      break;
    case 2 /* SUITE */:
      if (slots)
        r.add(" When you retry, run a single test file instead of the whole suite.");
      break;
    case 4 /* AGENT */:
      r.add(" Do not start new `claude -p`/`claude --bg` or `codex exec`/`codex review` sessions now; do the work in this one.");
      break;
    default:
      break;
  }
}
function newVerdict() {
  return {
    off: false,
    m: null,
    pressured: false,
    scanned: false,
    c: { psiFull: 0, swapUsed: 0, slots: 0 },
    pr: { full: -1, swap: -1 },
    sl: { busy: 0, holders: [] }
  };
}
function underPressure(root, v) {
  v.c.psiFull = limit("psiFull", PSI_FULL_DEFAULT);
  v.c.swapUsed = limit("swapUsed", SWAP_USED_DEFAULT);
  v.pr = readPressure(root);
  v.scanned = false;
  v.pressured = v.pr.full >= v.c.psiFull || v.pr.swap >= v.c.swapUsed;
  return v.pressured;
}
function noRoom(root, v) {
  if (underPressure(root, v))
    return true;
  v.c.slots = limit("slots", defaultSlots());
  v.sl = scanSlots(root);
  v.scanned = true;
  return v.sl.busy >= v.c.slots;
}
function learnedCommand(command) {
  const ls = lessonFor(command);
  return ls === null ? null : { kind: 5 /* LEARNED */, at: 0, label: lessonLabel(ls, 64) };
}
function fromCodex(payload, event) {
  if (event !== "SessionStart")
    return str(get(payload, "turn_id")) !== null;
  const root = getenv("PLUGIN_ROOT"), claudeRoot = getenv("CLAUDE_PLUGIN_ROOT");
  return root !== null && claudeRoot !== null && root === claudeRoot;
}
var REASON_MAX = 1024;
function objection(root, command, codex, v) {
  v.m = null;
  v.pressured = v.scanned = false;
  v.off = throttleOff();
  if (v.off)
    return null;
  v.m = heavyCommand(command) ?? learnedCommand(command);
  if (v.m === null)
    return null;
  if (!noRoom(root, v))
    return null;
  const r = new Text(REASON_MAX);
  r.add("loadguard: heavy command refused (" + v.m.label + "): ");
  if (v.scanned) {
    r.add(v.sl.busy + "/" + v.c.slots + " heavy slots busy (");
    v.sl.holders.forEach((h, i) => r.add((i ? "; " : "") + h));
    if (v.sl.busy > v.sl.holders.length)
      r.add("; +" + (v.sl.busy - v.sl.holders.length) + " more");
    r.add("), ");
  }
  measures(r, root, v.pr, v.c);
  advice(r, v.m, v.scanned);
  return codex && r.t.endsWith(".") ? r.t.slice(0, -1) : r.t;
}
var CONTEXT_EVENTS = ["UserPromptSubmit", "SessionStart"];
function contextEvent(payload) {
  if (payload === null || payload.t !== "obj")
    return null;
  const name = str(get(payload, "hook_event_name"));
  return name !== null && CONTEXT_EVENTS.includes(name) ? name : null;
}
function situation(root, codex, v) {
  v.pressured = v.scanned = false;
  v.off = throttleOff();
  if (v.off || !underPressure(root, v))
    return null;
  const line = new Text(REASON_MAX);
  line.add("loadguard: ");
  pressureFigures(line, v.pr, v.c);
  line.add(". Heavy commands refused until it eases: prove, make test, builds, new claude -p/--bg. " + "Light commands still run" + (codex ? "" : "; see `loadguard status`") + ".");
  return line.t;
}
function respond2(kv) {
  return print(jobj([["hookSpecificOutput", jobj(kv.map(([k, x]) => [k, jstr(x)]))]]));
}
function hook(root, payload) {
  const event = contextEvent(payload);
  const v = newVerdict();
  if (event !== null) {
    const line = situation(root, fromCodex(payload, event), v);
    return line === null ? "" : respond2([["hookEventName", event], ["additionalContext", line]]);
  }
  const command = bashCommand(payload);
  if (command === null)
    return "";
  const reason = objection(root, command, fromCodex(payload, null), v);
  return reason === null ? "" : respond2([
    ["hookEventName", "PreToolUse"],
    ["permissionDecision", "deny"],
    ["permissionDecisionReason", reason]
  ]);
}

// node_modules/@getty/agent-bun-runtime/dist/claude-code.js
var LIFTED_COMMON = ["session_id", "cwd"];
var EVENTS = {
  SessionStart: {
    placement: "session-start-input"
  },
  UserPromptSubmit: {
    placement: "prompt-input"
  },
  PreToolUse: {
    placement: "tool-result",
    tool: true
  },
  PostToolUse: {
    placement: "tool-result",
    tool: true
  },
  CwdChanged: {},
  PreCompact: {
    instructions: true
  },
  PostToolBatch: {
    placement: "tool-batch-result"
  }
};
var HOST = { kind: "claude-code", surface: "command-hook" };
function isClaudeCodeEvent(name) {
  return Object.hasOwn(EVENTS, name);
}
function typeName(value) {
  if (value === null)
    return "null";
  if (Array.isArray(value))
    return "an array";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}
function inputInvalid(message) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "decode", message);
}
function unsupported2(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "encode", message);
}
function checkString(input, key, event) {
  const value = input[key];
  if (value === undefined || typeof value === "string")
    return;
  throw inputInvalid(`Claude Code ${event} input: ${key} is ${typeName(value)}, expected a string`);
}
function stringField(input, key) {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}
var claudeCode = defineCodec("claude-code", {
  decode(input, { processCwd }) {
    const event = input.hook_event_name;
    if (typeof event !== "string") {
      throw inputInvalid(`Claude Code input: hook_event_name is ${typeName(event)}, expected a string`);
    }
    if (!isClaudeCodeEvent(event))
      return decodeGenericEvent(HOST, event, input, { processCwd });
    const rule = EVENTS[event];
    for (const key of LIFTED_COMMON)
      checkString(input, key, event);
    if (rule.tool === true)
      checkString(input, "tool_name", event);
    const toolName = stringField(input, "tool_name");
    const tool = rule.tool === true && toolName !== undefined && input.tool_input !== undefined ? { name: toolName, input: input.tool_input } : undefined;
    return createInvocation({
      host: HOST,
      nativeEvent: event,
      processCwd,
      hostWorkingDirectory: stringField(input, "cwd"),
      hostSessionId: stringField(input, "session_id"),
      tool,
      nativeInput: input
    });
  },
  encode(effects, invocation) {
    if (effects.length === 1 && effects[0]?.kind === "no-decision")
      return "";
    const event = invocation.event.nativeName;
    if (!isClaudeCodeEvent(event)) {
      throw unsupported2(`the Claude Code codec has no rules for event ${JSON.stringify(event)}: only no-decision`);
    }
    if (EVENTS[event].instructions === true)
      return encodeInstructions(event, effects);
    let systemMessage;
    let additionalContext;
    let permission;
    let updatedInput;
    for (const effect of effects) {
      switch (effect.kind) {
        case "notify-user":
          systemMessage = effect.text;
          break;
        case "add-context": {
          const placement = EVENTS[event].placement;
          if (placement === undefined) {
            throw unsupported2(`Claude Code ${event} cannot deliver add-context`);
          }
          if (effect.placement !== placement) {
            throw unsupported2(`Claude Code ${event} cannot deliver add-context at placement ${JSON.stringify(effect.placement)}, only ${placement}`);
          }
          additionalContext = effect.text;
          break;
        }
        case "tool-permission":
          if (event !== "PreToolUse")
            throw unsupported2(`Claude Code ${event} cannot deliver tool-permission`);
          permission = effect;
          break;
        case "tool-input":
          if (event !== "PreToolUse")
            throw unsupported2(`Claude Code ${event} cannot deliver tool-input`);
          updatedInput = effect.input;
          break;
        case "compaction-instructions":
          throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions, only PreCompact`);
        default: {
          const kind = effect.kind;
          throw unsupported2(`Claude Code ${event} cannot deliver effect ${JSON.stringify(kind)} in this list`);
        }
      }
    }
    if (permission?.decision === "deny" && updatedInput !== undefined) {
      throw unsupported2(`Claude Code ${event} cannot deliver tool-input with a tool-permission deny`);
    }
    const specific = {};
    if (permission !== undefined) {
      specific.permissionDecision = permission.decision;
      if (permission.reason !== undefined)
        specific.permissionDecisionReason = permission.reason;
    }
    if (updatedInput !== undefined)
      specific.updatedInput = updatedInput;
    if (additionalContext !== undefined)
      specific.additionalContext = additionalContext;
    const output = {};
    if (systemMessage !== undefined)
      output.systemMessage = systemMessage;
    if (Object.keys(specific).length > 0)
      output.hookSpecificOutput = { hookEventName: event, ...specific };
    if (Object.keys(output).length === 0)
      throw unsupported2("the Claude Code codec received no effect to deliver");
    return `${JSON.stringify(output)}
`;
  }
});
function encodeInstructions(event, effects) {
  for (const effect of effects) {
    if (effect.kind === "compaction-instructions")
      continue;
    throw unsupported2(`Claude Code ${event} cannot deliver effect ${JSON.stringify(effect.kind)}: its stdout is plain text for the compaction summary, where hook JSON lands verbatim, and only compaction-instructions, alone, encodes`);
  }
  const effect = effects[0];
  if (effects.length !== 1 || effect?.kind !== "compaction-instructions") {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions beside another effect`);
  }
  const trimmed = effect.text.trim();
  if (trimmed === "") {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions that are only white space: Claude Code drops them`);
  }
  if (trimmed.startsWith("{")) {
    throw unsupported2(`Claude Code ${event} cannot deliver compaction-instructions that start with "{": Claude Code may read such stdout as hook JSON`);
  }
  return `${effect.text}
`;
}

// node_modules/@getty/agent-bun-runtime/dist/codex.js
var EVENTS2 = {
  SessionStart: {
    lifts: [],
    placement: "session-start-input"
  },
  SubagentStart: {
    lifts: ["turn_id"],
    placement: "subagent-input"
  },
  UserPromptSubmit: {
    lifts: ["turn_id"],
    placement: "prompt-input"
  },
  PreToolUse: {
    lifts: ["turn_id", "tool_name"],
    placement: "tool-result"
  },
  PostToolUse: {
    lifts: ["turn_id", "tool_name"],
    placement: "tool-result"
  }
};
var COMMAND_TOOLS = ["Bash", "apply_patch"];
var HOST2 = { kind: "codex", surface: "command-hook" };
var LONE_SURROGATE = /\p{Cs}/u;
var RUST_BLANK = /^\p{White_Space}*$/u;
function isCodexEvent(name) {
  return Object.hasOwn(EVENTS2, name);
}
function typeName2(value) {
  if (value === null)
    return "null";
  if (Array.isArray(value))
    return "an array";
  return typeof value === "object" ? "an object" : `a ${typeof value}`;
}
function inputInvalid2(message) {
  return new AgentRuntimeError("HOOK_INPUT_INVALID", "decode", message);
}
function unsupported3(message) {
  return new AgentRuntimeError("HOOK_EFFECT_UNSUPPORTED", "encode", message);
}
function stringField2(input, key) {
  const value = input[key];
  return typeof value === "string" ? value : undefined;
}
function hasLoneSurrogate(value) {
  if (typeof value === "string")
    return LONE_SURROGATE.test(value);
  if (typeof value !== "object" || value === null)
    return false;
  if (Array.isArray(value))
    return value.some(hasLoneSurrogate);
  return Object.entries(value).some(([key, child]) => LONE_SURROGATE.test(key) || hasLoneSurrogate(child));
}
var codex = defineCodec("codex", {
  decode(input, { processCwd }) {
    const event = input.hook_event_name;
    if (typeof event !== "string") {
      throw inputInvalid2(`Codex input: hook_event_name is ${typeName2(event)}, expected a string`);
    }
    if (!isCodexEvent(event))
      return decodeGenericEvent(HOST2, event, input, { processCwd });
    const lifts = EVENTS2[event].lifts;
    for (const key of ["session_id", "cwd", ...lifts]) {
      const value = input[key];
      if (value === undefined || typeof value === "string")
        continue;
      throw inputInvalid2(`Codex ${event} input: ${key} is ${typeName2(value)}, expected a string`);
    }
    const toolName = stringField2(input, "tool_name");
    const hasTool = lifts.includes("tool_name") && toolName !== undefined && input.tool_input !== undefined;
    return createInvocation({
      host: HOST2,
      nativeEvent: event,
      processCwd,
      hostWorkingDirectory: stringField2(input, "cwd"),
      hostSessionId: stringField2(input, "session_id"),
      hostTurnId: lifts.includes("turn_id") ? stringField2(input, "turn_id") : undefined,
      tool: hasTool ? { name: toolName, input: input.tool_input } : undefined,
      nativeInput: input
    });
  },
  encode(effects, invocation) {
    const event = invocation.event.nativeName;
    if (effects.every((effect) => effect.kind === "no-decision"))
      return "";
    if (!isCodexEvent(event)) {
      throw unsupported3(`the Codex codec has no rules for event ${JSON.stringify(event)}: only no-decision`);
    }
    const kinds = effects.map((effect) => effect.kind);
    if (event === "PreToolUse" && kinds.includes("tool-permission") && kinds.includes("tool-input")) {
      throw unsupported3("Codex PreToolUse cannot deliver tool-permission and tool-input together: Codex fails the hook on updatedInput beside deny, and its allow beside updatedInput grants nothing");
    }
    let specific;
    let context;
    let systemMessage;
    for (const effect of effects) {
      switch (effect.kind) {
        case "no-decision":
          break;
        case "notify-user":
          if (LONE_SURROGATE.test(effect.text)) {
            throw unsupported3(`Codex ${event} cannot deliver notify-user text with an unpaired UTF-16 surrogate`);
          }
          systemMessage = effect.text;
          break;
        case "add-context":
          context = encodeContext(event, effect);
          break;
        case "tool-permission":
          if (event !== "PreToolUse")
            throw unsupported3(`Codex ${event} cannot deliver tool-permission, only PreToolUse`);
          specific = encodePermission(effect);
          break;
        case "tool-input":
          if (event !== "PreToolUse")
            throw unsupported3(`Codex ${event} cannot deliver tool-input, only PreToolUse`);
          specific = encodeToolInput(effect, invocation);
          break;
        default: {
          const kind = effect.kind;
          throw unsupported3(`Codex ${event} cannot deliver effect ${JSON.stringify(kind)}`);
        }
      }
    }
    const output = {};
    if (specific !== undefined || context !== undefined) {
      output.hookSpecificOutput = { hookEventName: event, ...specific, ...context };
    }
    if (systemMessage !== undefined)
      output.systemMessage = systemMessage;
    return `${JSON.stringify(output)}
`;
  }
});
function encodeContext(event, effect) {
  const placement = EVENTS2[event].placement;
  if (effect.placement !== placement) {
    const only = placement === undefined ? "it has no placement" : `only ${placement}`;
    throw unsupported3(`Codex ${event} cannot deliver add-context at placement ${JSON.stringify(effect.placement)}, ${only}`);
  }
  if (LONE_SURROGATE.test(effect.text)) {
    throw unsupported3(`Codex ${event} cannot deliver add-context text with an unpaired UTF-16 surrogate`);
  }
  return { additionalContext: effect.text };
}
function encodePermission(effect) {
  if (effect.decision !== "deny") {
    throw unsupported3(`Codex PreToolUse cannot deliver tool-permission ${JSON.stringify(effect.decision)}: Codex rejects allow and ask, only deny`);
  }
  const reason = effect.reason ?? "";
  if (RUST_BLANK.test(reason)) {
    throw unsupported3("Codex PreToolUse cannot deliver a deny whose reason is only white space");
  }
  if (LONE_SURROGATE.test(reason)) {
    throw unsupported3("Codex PreToolUse cannot deliver a deny reason with an unpaired UTF-16 surrogate");
  }
  return { permissionDecision: "deny", permissionDecisionReason: reason };
}
function encodeToolInput(effect, invocation) {
  const tool = invocation.tool;
  if (tool === undefined) {
    throw unsupported3("Codex PreToolUse cannot deliver tool-input without tool_name and tool_input in the input");
  }
  const input = effect.input;
  if (COMMAND_TOOLS.includes(tool.name)) {
    const keys = Object.keys(input);
    if (keys.length !== 1 || keys[0] !== "command" || typeof input.command !== "string") {
      throw unsupported3(`Codex PreToolUse cannot deliver tool-input for ${tool.name} other than exactly { command: string }: Codex reads nothing else`);
    }
  }
  if (hasLoneSurrogate(input)) {
    throw unsupported3("Codex PreToolUse cannot deliver tool-input with an unpaired UTF-16 surrogate in a key or string");
  }
  return { permissionDecision: "allow", updatedInput: input };
}

// ts/host.ts
var CODECS = { "claude-code": claudeCode, codex };
function codecFor(host) {
  return host !== undefined && Object.hasOwn(CODECS, host) ? CODECS[host] : undefined;
}
function unknownHost(host) {
  return `loadguard: pass-through (unknown host ${JSON.stringify(host ?? null)})
`;
}

// ts/output.ts
import { writeSync as writeSync2 } from "fs";
async function writeFd2(fd, data) {
  const bytes = typeof data === "string" ? Buffer.from(data, "utf8") : data;
  let offset = 0;
  let wait = 1;
  while (offset < bytes.byteLength) {
    let written = 0;
    try {
      written = writeSync2(fd, bytes, offset, bytes.byteLength - offset);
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

// ts/handler.ts
var PLACEMENTS2 = { UserPromptSubmit: "prompt-input", SessionStart: "session-start-input" };
var NOTHING = { kind: "no-decision" };
var LONE_SURROGATE2 = /\p{Cs}/u;
function text(s) {
  return toBuffer(s).toString("utf8");
}
function commandOf(input) {
  if (typeof input !== "object" || input === null || Array.isArray(input))
    return null;
  const command = input["command"];
  return typeof command === "string" && !LONE_SURROGATE2.test(command) ? cstr(utf8Bytes(command)) : null;
}
function handlerFor(root) {
  return ({ invocation }) => {
    const forCodex = invocation.host.kind === "codex";
    const event = invocation.event.nativeName;
    const v = newVerdict();
    if (event === "UserPromptSubmit" || event === "SessionStart") {
      const line = situation(root, forCodex, v);
      return line === null ? NOTHING : { kind: "add-context", text: text(line), audience: "model", placement: PLACEMENTS2[event] };
    }
    if (event !== "PreToolUse" || invocation.tool?.name !== "Bash")
      return NOTHING;
    const command = commandOf(invocation.tool.input);
    const reason = command === null ? null : objection(root, command, forCodex, v);
    return reason === null ? NOTHING : { kind: "tool-permission", decision: "deny", reason: text(reason) };
  };
}
function hookOptions(argv, root) {
  const codec = codecFor(argv[0]);
  return codec === undefined ? null : { codec, handler: handlerFor(root), onFailure: "silent", maxInputBytes: MAX_PAYLOAD };
}
async function runHook(host, root, io = {}) {
  const options = hookOptions(host === undefined ? [] : [host], root);
  if (options === null) {
    await (io.stderr ?? ((line) => writeFd2(2, line)))(unknownHost(host));
    return 0;
  }
  return main({ ...io, ...options });
}

// ts/hook.ts
process.exit(await runHook(process.argv[2], "").catch(() => 0));
