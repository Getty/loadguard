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

// ts/scope.ts
import { spawn } from "child_process";
import { accessSync, constants, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from "fs";
import { setPriority } from "os";

// ts/libc.ts
import { CString, dlopen, FFIType, read } from "bun:ffi";
var libc;
function loadLibc() {
  if (libc !== undefined)
    return libc;
  try {
    const lib = dlopen("libc.so.6", {
      flock: { args: [FFIType.i32, FFIType.i32], returns: FFIType.i32 },
      getpwuid: { args: [FFIType.u32], returns: FFIType.ptr },
      strerror: { args: [FFIType.i32], returns: FFIType.cstring }
    });
    libc = {
      flock: (fd, op) => lib.symbols.flock(fd, op),
      userName: (uid) => {
        const pw = lib.symbols.getpwuid(uid);
        if (pw === null)
          return null;
        const name = read.ptr(pw, 0);
        return name === 0 ? null : new CString(name).toString();
      },
      strerror: (errno) => String(lib.symbols.strerror(errno))
    };
  } catch {
    libc = null;
  }
  return libc;
}

// ts/scope.ts
var SLICE = "app-loadguard.slice";
var PREFIX = "loadguard-";
var DEFAULTS = [
  ["MemoryHigh", "LOADGUARD_MEMORY_HIGH", 30, 1, 100],
  ["MemoryMax", "LOADGUARD_MEMORY_MAX", 40, 1, 100],
  ["MemorySwapMax", "LOADGUARD_MEMORY_SWAP_MAX", 10, 0, 100],
  ["CPUWeight", "LOADGUARD_CPU_WEIGHT", 50, 1, 1e4]
];
var SESSION_NAMES = ["claude", "codex"];
var MAX_DEPTH = 8;
var BUSCTL_TIMEOUT_S = 2;
var CONFIRM_S = 1;
var BUN_ENV_REMOVED = [
  "BUN_OPTIONS",
  "BUN_INSPECT_PRELOAD",
  "BUN_INSPECT",
  "BUN_INSPECT_CONNECT_TO",
  "NODE_PATH",
  "NODE_COMPILE_CACHE",
  "BUN_RUNTIME_TRANSPILER_CACHE_PATH",
  "BUN_INTERNAL_WEBVIEW_HOST"
];

class PyError extends Error {
  kind;
  constructor(kind, message) {
    super(kind + ": " + message);
    this.kind = kind;
  }
}
var PY_WS = "\\t\\n\\v\\f\\r\\x1c-\\x1f \\x85\\xa0\\u1680\\u2000-\\u200a\\u2028\\u2029\\u202f\\u205f\\u3000";
var STRIP = new RegExp(`^[${PY_WS}]+|[${PY_WS}]+$`, "g");
var SPLIT = new RegExp(`[${PY_WS}]+`);
var LINES = /\r\n|[\n\r\v\f\x1c\x1d\x1e\x85\u2028\u2029]/;
var MEMTOTAL = new RegExp(`(?:^|(?<=\\n))MemTotal:[${PY_WS}]+([0-9]+) kB(?=\\n|$)`);
function pyStrip(s) {
  return s.replace(STRIP, "");
}
function pySplit(s) {
  return s.split(SPLIT).filter((w) => w !== "");
}
function pySplitlines(s) {
  const lines = s.split(LINES);
  if (lines[lines.length - 1] === "")
    lines.pop();
  return lines;
}
function pyInt(s) {
  const t = pyStrip(s);
  if (!/^[+-]?[0-9](?:_?[0-9])*$/.test(t))
    throw new PyError("ValueError", "invalid literal for int(): " + s);
  return Number(BigInt(t.replace(/_/g, "")));
}
function pyJoin(a, ...parts) {
  let out = a;
  for (const p of parts)
    out = p.startsWith("/") ? p : out === "" || out.endsWith("/") ? out + p : out + "/" + p;
  return out;
}
function wellFormed(s) {
  return !/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/.test(s);
}
function basename(p) {
  return p.slice(p.lastIndexOf("/") + 1);
}
function dirname(p) {
  const i = p.lastIndexOf("/") + 1;
  const head = p.slice(0, i);
  return head !== "" && head !== "/".repeat(head.length) ? head.replace(/\/+$/, "") : head;
}
function makedirs(path, mode) {
  const head = dirname(path);
  if (head !== "" && basename(path) !== "" && !existsSync(head))
    makedirs(head, 511);
  try {
    mkdirSync(path, { mode });
  } catch (e) {
    let dir = false;
    try {
      dir = statSync(path).isDirectory();
    } catch {
      dir = false;
    }
    if (!dir)
      throw new PyError("OSError", String(e));
  }
}
var DECODER = new TextDecoder("utf-8");
function read2(root, path) {
  let buf;
  try {
    buf = readFileSync(root + path);
  } catch (e) {
    throw new PyError("OSError", String(e));
  }
  return DECODER.decode(buf).replace(/\r\n?/g, `
`);
}
function memTotal(root) {
  const m = MEMTOTAL.exec(read2(root, "/proc/meminfo"));
  return m === null ? null : BigInt(m[1]) * 1024n;
}
function envInt(environ, name, def, lo, hi) {
  const m = /^([0-9]+)%?$/.exec(environ[name] ?? "");
  if (m !== null) {
    const n = BigInt(m[1]);
    if (BigInt(lo) <= n && n <= BigInt(hi))
      return Number(n);
  }
  return def;
}
function limits(root, environ) {
  const total = memTotal(root);
  if (!total)
    return null;
  return DEFAULTS.map(([prop, name, def, lo, hi]) => {
    const n = BigInt(envInt(environ, name, def, lo, hi));
    return [prop, prop === "CPUWeight" ? n : total * n / 100n];
  });
}
function controllersPath(uid) {
  return `/sys/fs/cgroup/user.slice/user-${uid}.slice/user@${uid}.service/cgroup.controllers`;
}
function delegated(root, runtimeDir, uid) {
  const boot = pyStrip(read2(root, "/proc/sys/kernel/random/boot_id"));
  const cache = pyJoin(runtimeDir, "loadguard", "delegation");
  try {
    const cached = pySplit(read2("", cache));
    if (cached.length === 2 && cached[0] === boot && (cached[1] === "yes" || cached[1] === "no"))
      return cached[1] === "yes";
  } catch (e) {
    if (!(e instanceof PyError))
      throw e;
  }
  let yes;
  try {
    yes = pySplit(read2(root, controllersPath(uid))).includes("memory");
  } catch (e) {
    if (!(e instanceof PyError))
      throw e;
    return false;
  }
  try {
    makedirs(dirname(cache), 448);
    const tmp = `${cache}.${process.pid}`;
    writeFileSync(tmp, `${boot} ${yes ? "yes" : "no"}
`);
    renameSync(tmp, cache);
  } catch {}
  return yes;
}
function userName(uid) {
  const libc = loadLibc();
  if (libc !== null)
    return libc.userName(uid);
  try {
    for (const line of readFileSync("/etc/passwd", "utf8").split(`
`)) {
      const f = line.split(":");
      if (f.length >= 3 && f[2] === String(uid))
        return f[0];
    }
  } catch {}
  return null;
}
function lingering(root, user) {
  return user !== null && existsSync(root + "/var/lib/systemd/linger/" + user);
}
function ppid(root, pid) {
  const stat = read2(root, `/proc/${pid}/stat`);
  const close = stat.lastIndexOf(")");
  if (close < 0)
    throw new PyError("ValueError", "substring not found");
  const fields = pySplit(stat.slice(close + 2));
  if (fields.length < 2)
    throw new PyError("IndexError", "list index out of range");
  return pyInt(fields[1]);
}
function sessionName(root, pid) {
  try {
    const comm = pyStrip(read2(root, `/proc/${pid}/comm`));
    if (SESSION_NAMES.includes(comm))
      return comm;
    const name = basename(read2(root, `/proc/${pid}/cmdline`).split("\x00")[0]);
    return SESSION_NAMES.includes(name) ? name : null;
  } catch (e) {
    if (e instanceof PyError && e.kind === "OSError")
      return null;
    throw e;
  }
}
function findSession(root, start) {
  const chain = [];
  let pid = start;
  for (let i = 0;i < MAX_DEPTH; i++) {
    if (pid <= 1)
      break;
    if (sessionName(root, pid) !== null)
      return [pid, chain];
    chain.push(pid);
    pid = ppid(root, pid);
  }
  return [null, []];
}
function cgroup(root, pid) {
  for (const line of pySplitlines(read2(root, `/proc/${pid}/cgroup`)))
    if (line.startsWith("0::"))
      return line.slice(3);
  return null;
}
function inLoadguardScope(path) {
  return path.split("/").some((p) => p.startsWith(PREFIX) && p.endsWith(".scope"));
}
function descendants(root, pid) {
  let names;
  try {
    names = readdirSync(root + "/proc");
  } catch (e) {
    throw new PyError("OSError", String(e));
  }
  names = names.filter((name) => /^[0-9]+$/.test(name)).sort((a, b) => Number(a) - Number(b) || (a < b ? -1 : 1));
  const children = new Map;
  for (const name of names) {
    try {
      const child = pyInt(name), parent = ppid(root, child);
      const list = children.get(parent);
      if (list === undefined)
        children.set(parent, [child]);
      else
        list.push(child);
    } catch (e) {
      if (!(e instanceof PyError) || e.kind === "IndexError")
        throw e;
    }
  }
  const out = [], todo = [pid];
  while (todo.length > 0) {
    for (const child of children.get(todo.pop()) ?? []) {
      out.push(child);
      todo.push(child);
    }
  }
  return out;
}
function scopeName(sessionId, pid) {
  const short = (sessionId ?? "").replace(/[^A-Za-z0-9]/g, "").slice(0, 8);
  return `${PREFIX}${short !== "" ? short + "-" : ""}${pid}.scope`;
}
function busctlArgv(busctl, name, pids, props, description) {
  const argv = [
    busctl,
    "--user",
    `--timeout=${BUSCTL_TIMEOUT_S}`,
    "call",
    "org.freedesktop.systemd1",
    "/org/freedesktop/systemd1",
    "org.freedesktop.systemd1.Manager",
    "StartTransientUnit",
    "ssa(sv)a(sa(sv))",
    name,
    "fail"
  ];
  const sv = [
    ["Description", "s", [description]],
    ["Slice", "s", [SLICE]],
    ["PIDs", "au", [String(pids.length), ...pids.map(String)]],
    ...props.map(([k, v]) => [k, "t", [String(v)]]),
    ["OOMPolicy", "s", ["continue"]],
    ["CollectMode", "s", ["inactive-or-failed"]],
    ["Delegate", "b", ["true"]]
  ];
  argv.push(String(sv.length));
  for (const [key, sig, value] of sv)
    argv.push(key, sig, ...value);
  argv.push("0");
  return argv;
}
function run(argv) {
  for (const a of argv)
    if (a.includes("\x00") || !wellFormed(a))
      throw new PyError("ValueError", "argument not passable");
  const r = Bun.spawnSync({
    cmd: argv,
    stdin: "ignore",
    stdout: "pipe",
    stderr: "pipe",
    timeout: (BUSCTL_TIMEOUT_S + 1) * 1000,
    killSignal: "SIGKILL"
  });
  if (r.exitedDueToTimeout)
    throw new PyError("OSError", "busctl timed out");
  return r.exitCode;
}
function startScope(busctl, name, pids, props, description) {
  return run(busctlArgv(busctl, name, pids, props, description)) === 0;
}
function attach(busctl, name, pids) {
  return run([
    busctl,
    "--user",
    `--timeout=${BUSCTL_TIMEOUT_S}`,
    "call",
    "org.freedesktop.systemd1",
    "/org/freedesktop/systemd1",
    "org.freedesktop.systemd1.Manager",
    "AttachProcessesToUnit",
    "ssau",
    name,
    "",
    String(pids.length),
    ...pids.map(String)
  ]) === 0;
}
function outside(root, pids, name) {
  const out = [];
  for (const pid of pids) {
    let path;
    try {
      path = cgroup(root, pid);
    } catch (e) {
      if (e instanceof PyError && e.kind === "OSError")
        continue;
      throw e;
    }
    if (path !== null && !path.endsWith("/" + name))
      out.push(pid);
  }
  return out;
}
function waitAttached(root, pid, name, confirmS = CONFIRM_S) {
  const deadline = performance.now() + confirmS * 1000;
  for (;; ) {
    const path = cgroup(root, pid);
    if (path !== null && path.endsWith("/" + name))
      return true;
    if (performance.now() >= deadline)
      return false;
    Bun.sleepSync(10);
  }
}
function userBus(environ) {
  const runtimeDir = environ["XDG_RUNTIME_DIR"] ?? "";
  return runtimeDir.startsWith("/") && existsSync(pyJoin(runtimeDir, "bus")) ? runtimeDir : null;
}
function findBusctl(environ) {
  const path = environ["PATH"] ?? "";
  if (path === "")
    return null;
  const seen = new Set;
  for (const dir of path.split(":")) {
    if (seen.has(dir))
      continue;
    seen.add(dir);
    const name = pyJoin(dir, "busctl");
    try {
      accessSync(name, constants.X_OK);
      if (!statSync(name).isDirectory())
        return name;
    } catch {}
  }
  return null;
}
function confine(sessionId, host = {}) {
  const root = host.root ?? "", environ = host.environ ?? process.env;
  const uid = host.uid ?? process.getuid?.() ?? -1;
  const start = host.start ?? process.ppid, me = host.me ?? process.pid;
  if (environ["LOADGUARD_CONFINE"] === "0")
    return "disabled";
  const [pid, chain] = findSession(root, start);
  if (pid === null)
    return "no-session";
  const path = cgroup(root, pid);
  if (path === null)
    return "no-cgroup-v2";
  if (inLoadguardScope(path))
    return "already";
  if (!lingering(root, host.user !== undefined ? host.user : userName(uid)))
    return "no-linger";
  const runtimeDir = userBus(environ);
  if (runtimeDir === null)
    return "no-bus";
  const busctl = findBusctl(environ);
  if (busctl === null)
    return "no-busctl";
  if (!delegated(root, runtimeDir, uid))
    return "no-delegation";
  const props = limits(root, environ);
  if (props === null)
    return "no-meminfo";
  const name = scopeName(sessionId, pid);
  const description = `loadguard: ${sessionName(root, pid) ?? "None"} session ${sessionId || pid}`;
  if (!startScope(busctl, name, [pid], props, description))
    return "start-failed";
  if (!waitAttached(root, pid, name, host.confirmS ?? CONFIRM_S))
    return "unconfirmed";
  const others = outside(root, descendants(root, pid).filter((p) => !chain.includes(p) && p !== me), name);
  if (others.length > 0 && !attach(busctl, name, others))
    for (const other of others)
      attach(busctl, name, [other]);
  return "attached";
}
function scopeIn(path) {
  const name = (path ?? "").split("/").pop();
  return inLoadguardScope(name) ? name : null;
}
function owner(scope) {
  const m = /-([0-9]+)\.scope\n?$/.exec(scope);
  return m === null ? null : Number(m[1]);
}
function startWatcher(status, launch = {}) {
  const root = launch.root ?? "", environ = launch.environ ?? process.env;
  const start = launch.start ?? process.ppid;
  const entry = launch.entry ?? import.meta.dir + "/watch.js";
  if (environ["LOADGUARD_LEARN"] === "0")
    return "disabled";
  if (status !== "attached" && status !== "already")
    return "not-confined";
  try {
    accessSync(entry, constants.R_OK);
    if (!statSync(entry).isFile())
      return "no-entry";
  } catch {
    return "no-entry";
  }
  const [pid] = findSession(root, start);
  const scope = pid !== null && pid !== 0 ? scopeIn(cgroup(root, pid)) : null;
  if (scope === null || pid === null)
    return "not-confined";
  const env = { ...environ };
  for (const name of BUN_ENV_REMOVED)
    delete env[name];
  const child = spawn(launch.execPath ?? process.execPath, ["--no-install", "--config=/dev/null", "--no-env-file", entry, String(owner(scope) || pid)], { detached: true, stdio: "ignore", cwd: "/", env });
  child.on("error", () => {});
  child.unref();
  if (child.pid === undefined)
    return "spawn-failed";
  try {
    setPriority(child.pid, 10);
  } catch {}
  const busctl = findBusctl(environ);
  if (status === "attached" && busctl !== null)
    attach(busctl, scope, [child.pid]);
  return "started";
}

// ts/confine.ts
async function run2() {
  const host = process.argv[2], codec = codecFor(host);
  let sessionId = null;
  if (codec === undefined)
    await writeFd2(2, unknownHost(host));
  else {
    await main({
      codec,
      onFailure: "silent",
      handler: ({ invocation }) => {
        sessionId = invocation.identity.hostSessionId ?? null;
        return { kind: "no-decision" };
      }
    });
  }
  const status = confine(sessionId);
  if (process.argv[3] === "--status")
    await writeFd2(1, status + `
`);
  startWatcher(status);
}
try {
  await run2();
} catch {}
process.exit(0);
