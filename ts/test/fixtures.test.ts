// What the recorded payloads in t/fixtures/ are evidence of: the field names
// of the documented PreToolUse payload, the context events, Codex's payloads
// (codex-rs 0.153.4), and that updatedInput replaces tool_input (k7, Claude
// Code 2.1.283). No code of loadguard runs here; a fixture edited by hand
// into another shape fails.
import { describe, expect, test } from "bun:test";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { FIXTURES } from "./helpers.js";

type Doc = Record<string, unknown> & { tool_input: Record<string, unknown> };

function load(rel: string): Doc {
  return JSON.parse(readFileSync(join(FIXTURES, rel), "utf8")) as Doc;
}

describe("the PreToolUse payload", () => {
  test("the documented fields", () => {
    for (const name of ["bash-plain.json", "bash-heredoc.json", "bash-background.json", "bash-subagent.json"]) {
      const p = load(name);
      expect([name, p["hook_event_name"], p["tool_name"]]).toEqual([name, "PreToolUse", "Bash"]);
      for (const key of ["session_id", "cwd", "tool_use_id"]) expect(typeof p[key]).toBe("string");
      expect(typeof (p.tool_input["run_in_background"] ?? false)).toBe("boolean");
    }
    expect(load("bash-background.json").tool_input["run_in_background"]).toBe(true);
  });

  test("tool_input holds only what the model set (k7): no defaults are filled in", () => {
    expect(load("bash-plain.json").tool_input).toEqual({ command: "pwd" });
    expect(load("bash-background.json").tool_input).toEqual({ command: "echo LOADGUARD_BG", run_in_background: true });
  });

  test("the context events: the event name, no tool_name", () => {
    // Reconstructed from the docs' examples (k6); the event name is all the hook reads of them.
    for (const [name, event] of [["user-prompt-submit.json", "UserPromptSubmit"], ["session-start.json", "SessionStart"]]) {
      const p = load("events/" + name);
      expect(p["hook_event_name"]).toBe(event as string);
      expect("tool_name" in p).toBe(false);
      expect(typeof p["session_id"]).toBe("string");
    }
  });
});

describe("Codex's payloads", () => {
  // Reconstructed from codex-rs 0.153.4 hooks/src/schema.rs, fields in
  // serialization order: PreToolUseCommandInput (278-296; agent_id and
  // agent_type only in a spawned subagent), UserPromptSubmitCommandInput
  // (567-583), SessionStartCommandInput (499-510). The shell tool's
  // tool_input is {"command": …} alone (exec_command.rs:504-515).
  const tool = ["session_id", "turn_id", "transcript_path", "cwd", "hook_event_name", "model", "permission_mode",
    "tool_name", "tool_input", "tool_use_id"];
  const shapes: [string, string[], string][] = [
    ["pre-tool-use.json", tool, "PreToolUse"],
    ["pre-tool-use-subagent.json", [...tool.slice(0, 2), "agent_id", "agent_type", ...tool.slice(2)], "PreToolUse"],
    ["user-prompt-submit.json", ["session_id", "turn_id", "transcript_path", "cwd", "hook_event_name", "model",
      "permission_mode", "prompt"], "UserPromptSubmit"],
    ["session-start.json", ["session_id", "transcript_path", "cwd", "hook_event_name", "model", "permission_mode",
      "source"], "SessionStart"],
  ];

  test("the fields in serialization order; turn_id on all but SessionStart", () => {
    for (const [name, keys, event] of shapes) {
      const p = load("codex/" + name);
      expect([name, Object.keys(p)]).toEqual([name, keys]);
      expect(p["hook_event_name"]).toBe(event);
      if (event === "PreToolUse") {
        expect(p["tool_name"]).toBe("Bash");
        expect(Object.keys(p.tool_input)).toEqual(["command"]);
      }
    }
    expect(readdirSync(join(FIXTURES, "codex")).sort()).toEqual(shapes.map(([name]) => name).sort());
  });
});

describe("updatedInput replaces tool_input (k7)", () => {
  function probe(name: string): { pre: Doc; out: Record<string, unknown> & { updatedInput: Record<string, string> }; post: Doc } {
    const pre = load(`updated-input/${name}.pre.json`), post = load(`updated-input/${name}.post.json`);
    const out = (load(`updated-input/${name}.hook-out.json`) as unknown as { hookSpecificOutput: never }).hookSpecificOutput;
    expect(pre["tool_use_id"]).toBe(post["tool_use_id"] as string);
    expect(post["hook_event_name"]).toBe("PostToolUse");
    // The model passed fields that updatedInput deliberately omits …
    for (const key of ["description", "timeout"]) {
      expect(key in pre.tool_input).toBe(true);
      expect(key in (out as { updatedInput: object }).updatedInput).toBe(false);
    }
    // … and what ran is updatedInput verbatim: the omitted fields are lost.
    expect(post.tool_input).toEqual((out as { updatedInput: Record<string, unknown> }).updatedInput);
    // The rewritten command really executed.
    const command = (out as { updatedInput: { command: string } }).updatedInput.command;
    expect((post["tool_response"] as { stdout: string }).stdout).toBe(command.split(" ").pop() as string);
    return { pre, out, post };
  }

  test("without permissionDecision", () => {
    const { pre, out, post } = probe("probe-a");
    expect("permissionDecision" in out).toBe(false);
    expect(pre.tool_input["command"]).toBe("echo LOADGUARD_PROBE_A");
    expect(post.tool_input["command"]).toBe("echo LOADGUARD_PROBE_B");
  });

  test("with permissionDecision allow", () => {
    const { out, post } = probe("probe-c");
    expect(out["permissionDecision"]).toBe("allow");
    expect(post.tool_input["command"]).toBe("echo LOADGUARD_PROBE_D");
  });
});

describe("scratch (k28)", () => {
  // helpers.ts is one module shared by every test file, so a cleanup
  // registered there would run after the first file only. That nothing
  // survives a run is checked by ts/check-scratch.sh, around the whole suite.
  test("every test file that makes scratch removes it in afterAll", () => {
    for (const name of readdirSync(import.meta.dir).filter((f) => f.endsWith(".test.ts")).sort()) {
      const text = readFileSync(join(import.meta.dir, name), "utf8");
      if (/\b(tempDir|tree)\(/.test(text)) expect([name, text.includes("afterAll(cleanup);")]).toEqual([name, true]);
    }
  });
});
