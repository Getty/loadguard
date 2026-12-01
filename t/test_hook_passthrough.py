"""The C hook's sh starter, hooks/loadguard, and the recorded payloads.

Without a built binary the starter is the whole hook and must pass every
payload through: exit 0, nothing on stdout (= no decision, normal permission
flow). With a binary it hands stdin over by exec. The compiled hook itself is
tested in test_hook_binary.py, its build in test_build.py.

Since k23 no hook file names this starter: the plugin runs dist/hook.js
through bootstrap/getty-bun.sh, and the hook files, the manifests and the
hook lines are checked in ts/test/wiring.test.ts. The starter stays with the
C hook, the parity oracle, until k30.
"""

import json
import os
import subprocess
import tempfile
import unittest

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOOK = os.path.join(ROOT, "hooks", "loadguard")
FIXTURES = os.path.join(ROOT, "t", "fixtures")
EVENTS = os.path.join(FIXTURES, "events")
CODEX = os.path.join(FIXTURES, "codex")

# Wall-clock per run; only catches hangs. Far below the 5 s hook timeout.
BUDGET_S = 1.0


def fixture_names():
    return sorted(f for f in os.listdir(FIXTURES) if f.endswith(".json"))


def read_fixture(name):
    with open(os.path.join(FIXTURES, name), "rb") as f:
        return f.read()


def run_starter(args, stdin=b"", env=None):
    env = {"PATH": os.environ["PATH"]} if env is None else env
    return subprocess.run([HOOK, *args], input=stdin, capture_output=True,
                          timeout=10, cwd=ROOT, env=env)


class StarterWithoutBinary(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = tmp.name  # exists, but holds no bin/loadguard-hook

    def test_fixtures_present(self):
        names = fixture_names()
        for required in ("bash-plain.json", "bash-heredoc.json",
                         "bash-background.json", "read-tool.json",
                         "broken.json", "empty.json"):
            self.assertIn(required, names)

    def test_every_fixture_passes_through_silently(self):
        cases = {"empty data dir": [self.data],
                 "missing data dir": [os.path.join(self.data, "nope")],
                 "empty argument": [""],
                 "no argument, no env": []}
        for case, args in cases.items():
            for name in fixture_names():
                with self.subTest(case=case, fixture=name):
                    proc = run_starter(args, read_fixture(name))
                    self.assertEqual(proc.returncode, 0, proc.stderr)
                    self.assertEqual(proc.stdout, b"")
                    self.assertEqual(proc.stderr, b"")

    def test_event_payloads_pass_through_silently(self):
        # UserPromptSubmit and SessionStart (k6): no binary, no context.
        for name in sorted(os.listdir(EVENTS)):
            with self.subTest(fixture=name):
                with open(os.path.join(EVENTS, name), "rb") as f:
                    proc = run_starter([self.data], f.read())
                self.assertEqual((proc.returncode, proc.stdout, proc.stderr),
                                 (0, b"", b""))

    def test_codex_payloads_pass_through_silently(self):
        # k11: no binary, no decision and no context under Codex either.
        for name in sorted(os.listdir(CODEX)):
            with self.subTest(fixture=name):
                with open(os.path.join(CODEX, name), "rb") as f:
                    proc = run_starter([self.data], f.read())
                self.assertEqual((proc.returncode, proc.stdout, proc.stderr),
                                 (0, b"", b""))

    def test_closed_stdin(self):
        proc = subprocess.run([HOOK, self.data], stdin=subprocess.DEVNULL,
                              capture_output=True, timeout=10)
        self.assertEqual(proc.returncode, 0)
        self.assertEqual(proc.stdout, b"")

    def test_non_executable_binary_is_ignored(self):
        os.mkdir(os.path.join(self.data, "bin"))
        path = os.path.join(self.data, "bin", "loadguard-hook")
        with open(path, "w") as f:
            f.write("#!/bin/sh\necho SHOULD-NOT-RUN\n")
        os.chmod(path, 0o644)
        proc = run_starter([self.data], read_fixture("bash-plain.json"))
        self.assertEqual((proc.returncode, proc.stdout), (0, b""))

    def test_starter_is_executable_posix_sh(self):
        self.assertTrue(os.access(HOOK, os.X_OK))
        with open(HOOK, encoding="utf-8") as f:
            self.assertEqual(f.readline(), "#!/bin/sh\n")


class StarterWithBinary(unittest.TestCase):
    """A stand-in binary echoes its stdin: the starter passes it on untouched."""

    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.data = tmp.name
        os.mkdir(os.path.join(self.data, "bin"))
        path = os.path.join(self.data, "bin", "loadguard-hook")
        with open(path, "w") as f:
            f.write("#!/bin/sh\necho \"pid $$\" >&2\nexec cat\n")
        os.chmod(path, 0o755)

    def assert_handed_over(self, proc, stdin):
        self.assertEqual(proc.returncode, 0, proc.stderr)
        self.assertEqual(proc.stdout, stdin)

    def test_data_dir_as_argument(self):
        stdin = read_fixture("bash-heredoc.json")
        self.assert_handed_over(run_starter([self.data], stdin), stdin)

    def test_data_dir_from_environment(self):
        stdin = read_fixture("bash-plain.json")
        env = {"PATH": os.environ["PATH"], "CLAUDE_PLUGIN_DATA": self.data}
        self.assert_handed_over(run_starter([], stdin, env), stdin)

    def test_exec_keeps_the_pid(self):
        # exec, not fork: the binary runs as the starter's own process.
        proc = subprocess.Popen([HOOK, self.data], stdin=subprocess.DEVNULL,
                                stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        _, err = proc.communicate(timeout=10)
        self.assertEqual(err.decode().strip(), "pid %d" % proc.pid)


class PayloadFields(unittest.TestCase):
    """Pins the field names of the documented PreToolUse payload."""

    def payload(self, name):
        return json.loads(read_fixture(name))

    def test_documented_fields_in_fixtures(self):
        for name in ("bash-plain.json", "bash-heredoc.json",
                     "bash-background.json", "bash-subagent.json"):
            with self.subTest(fixture=name):
                p = self.payload(name)
                self.assertEqual(p["hook_event_name"], "PreToolUse")
                self.assertEqual(p["tool_name"], "Bash")
                for key in ("session_id", "cwd", "tool_use_id"):
                    self.assertIsInstance(p[key], str)
                self.assertIsInstance(
                    p["tool_input"].get("run_in_background", False), bool)
        self.assertTrue(
            self.payload("bash-background.json")["tool_input"]["run_in_background"])

    def test_context_event_fixtures(self):
        # Reconstructed from the docs' examples (k6); the event name is all
        # the hook reads of them. No tool_name: the Bash path never applies.
        for name, event in (("user-prompt-submit.json", "UserPromptSubmit"),
                            ("session-start.json", "SessionStart")):
            with self.subTest(fixture=name):
                with open(os.path.join(EVENTS, name), "rb") as f:
                    p = json.load(f)
                self.assertEqual(p["hook_event_name"], event)
                self.assertNotIn("tool_name", p)
                self.assertIsInstance(p["session_id"], str)

    def test_codex_fixtures(self):
        # Reconstructed from codex-rs 0.153.4 hooks/src/schema.rs, fields in
        # serialization order: PreToolUseCommandInput (278-296; agent_id and
        # agent_type only in a spawned subagent), UserPromptSubmitCommandInput
        # (567-583), SessionStartCommandInput (499-510). The shell tool's
        # tool_input is {"command": …} alone (exec_command.rs:504-515).
        tool = ["session_id", "turn_id", "transcript_path", "cwd",
                "hook_event_name", "model", "permission_mode", "tool_name",
                "tool_input", "tool_use_id"]
        for name, keys, event in (
                ("pre-tool-use.json", tool, "PreToolUse"),
                ("pre-tool-use-subagent.json",
                 tool[:2] + ["agent_id", "agent_type"] + tool[2:],
                 "PreToolUse"),
                ("user-prompt-submit.json",
                 ["session_id", "turn_id", "transcript_path", "cwd",
                  "hook_event_name", "model", "permission_mode", "prompt"],
                 "UserPromptSubmit"),
                ("session-start.json",
                 ["session_id", "transcript_path", "cwd", "hook_event_name",
                  "model", "permission_mode", "source"], "SessionStart")):
            with self.subTest(fixture=name):
                with open(os.path.join(CODEX, name), "rb") as f:
                    p = json.load(f)
                self.assertEqual(list(p), keys)
                self.assertEqual(p["hook_event_name"], event)
                if event == "PreToolUse":
                    self.assertEqual(p["tool_name"], "Bash")
                    self.assertEqual(list(p["tool_input"]), ["command"])
        self.assertEqual(sorted(os.listdir(CODEX)), [
            "pre-tool-use-subagent.json", "pre-tool-use.json",
            "session-start.json", "user-prompt-submit.json"])

    def test_recorded_tool_input_holds_only_what_the_model_set(self):
        # Recorded (k7): no defaults are filled in — description, timeout and
        # run_in_background are present only if the model passed them.
        self.assertEqual(self.payload("bash-plain.json")["tool_input"],
                         {"command": "pwd"})
        self.assertEqual(self.payload("bash-background.json")["tool_input"],
                         {"command": "echo LOADGUARD_BG",
                          "run_in_background": True})


if __name__ == "__main__":
    unittest.main()
