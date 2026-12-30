"""Tests for the Claude Code push guard, the proof it needs, and the small checks around it."""
import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch

ROOT = Path(__file__).resolve().parents[2]
GUARD = ROOT / ".claude/hooks/guard.py"
SCRIPTS = ROOT / "scripts"

spec = importlib.util.spec_from_file_location("guard", GUARD)
guard = importlib.util.module_from_spec(spec)
spec.loader.exec_module(guard)


class GuardTests(unittest.TestCase):
    def setUp(self):
        temp = tempfile.TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.repo = Path(temp.name) / "repo"
        self.repo.mkdir()
        self.git("init", "-q", "-b", "main")
        self.git("config", "user.name", "test")
        self.git("config", "user.email", "test@example.invalid")
        self.commit("README.md")
        self.git("update-ref", "refs/remotes/origin/main", "HEAD")
        self.git("checkout", "-q", "-b", "feature")

    def git(self, *args):
        subprocess.run(["git", *args], cwd=self.repo, check=True, capture_output=True)

    def commit(self, name):
        path = self.repo / name
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text("x\n")
        self.git("add", "-A")
        self.git("commit", "-qm", name)

    def proof(self, name, *command):
        return subprocess.run([sys.executable, SCRIPTS / "proof.py", name, "--", *command],
                              cwd=self.repo, capture_output=True, text=True)

    def check(self, command):
        return guard.check(command, self.repo)

    def test_ordinary_commands_pass_even_when_they_mention_push(self):
        self.commit("site/src/a.tsx")
        for command in ("git status", "npm test", 'git commit -m "Fix push notifications"',
                        "git add site/src/lib/push.ts", 'git commit -m "never use --force; git push later"',
                        "git log --grep push", 'gh pr create --title "Stop git push to main"'):
            self.assertIsNone(self.check(command), command)

    def test_main_and_force_pushes_are_blocked(self):
        for command in ("git push origin main", "git push origin HEAD:main", "git push origin HEAD:refs/heads/main",
                        "git push -f", "git push --force origin feature", "git push origin +feature",
                        "npm test && git push origin main"):
            self.assertIn("Blocked", self.check(command) or "", command)
        self.git("checkout", "-q", "main")
        for command in ("git push", "git push origin", "git push -u origin HEAD"):
            self.assertIn("never push to main", self.check(command) or "", command)

    def test_skipping_hooks_is_blocked(self):
        self.assertIn("Blocked", self.check("git commit --no-verify -m x"))
        self.assertIn("Blocked", self.check("git commit -n -m x"))

    def test_code_needs_proof_for_the_exact_commit(self):
        self.commit("site/src/a.tsx")
        self.assertIn("e2e", self.check("git push -u origin feature"))
        self.assertIn("e2e", self.check("git push --force-with-lease"))
        self.assertEqual(0, self.proof("e2e", sys.executable, "-c", "pass", "playwright test").returncode)
        self.assertIsNone(self.check("git push -u origin feature"))
        self.commit("api/B.cs")
        self.assertIn("api, e2e", self.check("git push"))

    def test_failed_or_dirty_or_unrelated_checks_give_no_proof(self):
        self.commit("api/B.cs")
        self.assertNotEqual(0, self.proof("api", sys.executable, "-c", "raise SystemExit(1)", "dotnet test").returncode)
        self.assertNotEqual(0, self.proof("api", sys.executable, "-c", "pass").returncode)
        (self.repo / "api/B.cs").write_text("changed\n")
        self.assertNotEqual(0, self.proof("api", sys.executable, "-c", "pass", "dotnet test").returncode)
        self.assertIn("api", self.check("git push"))

    def test_documents_need_no_proof(self):
        self.commit("docs/a.md")
        self.assertIsNone(self.check("git push -u origin feature"))

    def test_another_folder_is_checked_instead_of_the_current_one(self):
        self.commit("api/B.cs")
        parent = self.repo.parent
        self.assertIn("api", guard.check("cd repo && git push", parent))
        self.assertIn("api", guard.check("git -C repo push", parent))

    def test_missing_main_is_blocked_with_a_way_out(self):
        self.git("update-ref", "-d", "refs/remotes/origin/main")
        self.assertIn("git fetch origin main", self.check("git push"))

    MERGES = ("gh pr merge 7 --squash", "gh pr merge --squash --delete-branch 7", "gh pr merge '#7' --auto", "gh pr -R o/r merge 7",
              "gh pr merge https://github.com/o/r/pull/7", "cd . && GH_TOKEN=x gh pr merge 7",
              "gh api -X PUT repos/o/r/pulls/7/merge -f merge_method=squash", "gh api --method=PUT /repos/o/r/pulls/7/merge",
              "curl -XPUT https://api.github.com/repos/o/r/pulls/7/merge")

    def test_only_green_pull_requests_can_be_merged(self):
        self.git("remote", "add", "origin", "https://github.com/o/r.git")
        for files, word in ((["docs/a.md"], None), (["site/src/app/page.tsx"], "yellow"), (["CLAUDE.md"], "red"),
                            (None, "cannot see"), ([], "cannot see")):
            for command in self.MERGES:
                with patch.object(guard, "pull_request_files", return_value=files) as lookup:
                    reason = self.check(command)
                lookup.assert_called_once_with("o/r", "7")
                if word:
                    self.assertIn(word, reason or "", command)
                else:
                    self.assertIsNone(reason, command)

    def test_merges_without_a_number_are_blocked(self):
        with patch.object(guard, "pull_request_files", side_effect=AssertionError):
            for command in ("gh pr merge", "gh pr merge --squash", "gh pr merge my-branch",
                            "gh api graphql -f query='mutation { mergePullRequest(input: {}) { clientMutationId } }'"):
                self.assertIn("cannot see", self.check(command) or "", command)

    def test_reading_about_merges_is_allowed(self):
        with patch.object(guard, "pull_request_files", side_effect=AssertionError):
            for command in ("gh api repos/o/r/pulls/7/merge", "gh pr view 7", "gh pr merge --help", "git merge origin/main",
                            "gh pr merge 7 --disable-auto", 'gh pr create --title "Merge the pr list"',
                            'git commit -m "gh pr merge 7"', "gh search prs merge"):
                self.assertIsNone(self.check(command), command)

    def test_a_connector_that_merges_follows_the_same_rule(self):
        values = {"owner": "o", "repo": "r", "pullNumber": 7}
        with patch.object(guard, "pull_request_files", return_value=["CLAUDE.md"]):
            self.assertIn("red", guard.check_tool("mcp__github__merge_pull_request", values))
            self.assertIn("cannot see", guard.check_tool("mcp__github__enable_pr_auto_merge", {}))
            self.assertIsNone(guard.check_tool("mcp__github__get_pull_request", values))
        with patch.object(guard, "pull_request_files", return_value=["docs/a.md"]):
            self.assertIsNone(guard.check_tool("mcp__github__merge_pull_request", values))

    def test_no_answer_from_github_blocks_the_merge(self):
        for failure in (OSError(), subprocess.TimeoutExpired("gh", 15)):
            with patch.object(guard.subprocess, "run", side_effect=failure):
                self.assertIn("cannot see", guard.check_merge("o/r", 7))

    def test_the_configured_hook_command_blocks_with_exit_code_two(self):
        settings = json.loads((ROOT / ".claude/settings.json").read_text())
        command = settings["hooks"]["PreToolUse"][0]["hooks"][0]["command"].replace("${CLAUDE_PROJECT_DIR}", str(ROOT))
        for text, code in (("git push origin main", 2), ("git status", 0)):
            event = json.dumps({"cwd": str(self.repo), "tool_input": {"command": text}})
            result = subprocess.run(["bash", "-c", command], input=event, capture_output=True, text=True)
            self.assertEqual(code, result.returncode, result.stderr)


class ContractShapeTests(unittest.TestCase):
    def compare(self, real, mock):
        with tempfile.TemporaryDirectory() as folder:
            paths = [Path(folder) / "real.json", Path(folder) / "mock.json"]
            for path, value in zip(paths, (real, mock)):
                path.write_text(json.dumps(value))
            return subprocess.run([sys.executable, SCRIPTS / "contract_shape.py", *paths], capture_output=True, text=True)

    def test_same_shape_passes(self):
        self.assertEqual(0, self.compare([{"id": 1, "status": "open"}], [{"id": 2, "status": "open"}]).returncode)

    def test_wrong_status_word_type_and_field_are_reported(self):
        result = self.compare([{"id": 1, "workStatus": "completed"}], [{"id": "1", "workStatus": "Completed", "extra": 1}])
        self.assertEqual(1, result.returncode)
        for text in ("Completed", "real is number", "extra"):
            self.assertIn(text, result.stdout)


if __name__ == "__main__":
    unittest.main()
