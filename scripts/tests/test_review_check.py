import json
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest

SCRIPTS = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(SCRIPTS))
from review_check import problem, review

COMMITS = ["aaaaaaa1" * 5, "bbbbbbb2" * 5]
GOOD = "**Second review:** risk-reviewer read {}: 1 finding, fixed in the last commit.\n\n**Not sure about:** x"


class ReviewCheckTests(unittest.TestCase):
    def missing(self, body, colour="red"):
        return problem(colour, body, COMMITS)[0]

    def test_only_red_needs_it(self):
        for colour in ("green", "yellow"):
            self.assertIsNone(self.missing("", colour))
        self.assertIn("missing", self.missing(None))

    def test_the_untouched_template_is_not_a_review(self):
        template = (SCRIPTS.parent / ".github/pull_request_template.md").read_text()
        self.assertIn("**Second review:**", template)
        self.assertIn("missing or empty", self.missing(template))
        self.assertIn("missing or empty", self.missing(template.replace("\n", "\r\n")))

    def test_text_from_the_next_line_does_not_count(self):
        self.assertEqual("", review("**Second review:**\n\n**Not sure about:** aaaaaaa read all of this text"))

    def test_it_names_a_commit_of_this_pull_request_and_a_result(self):
        self.assertIsNone(self.missing(GOOD.format(COMMITS[0][:7])))
        self.assertIn("does not name a commit", self.missing(GOOD.format("1a2b3c4")))
        self.assertIn("does not name a commit", self.missing("**Second review:** done, all looks good to me"))
        self.assertIn("what the review found", self.missing(f"**Second review:** {COMMITS[0]}"))

    def test_short_honest_results_are_enough(self):
        for text in ("Read {}: no findings", "Anna read {}: OK"):
            self.assertIsNone(self.missing("**Second review:** " + text.format(COMMITS[0][:7])), text)

    def test_the_workflow_runs_it_and_starts_again_after_an_edit(self):
        workflow = (SCRIPTS.parent / ".github/workflows/risk-tier.yml").read_text()
        self.assertIn('review_check.py "$GITHUB_EVENT_PATH"', workflow)
        self.assertRegex(workflow, r"types: \[.*synchronize.*edited.*\]")

    def test_later_commits_give_a_note(self):
        self.assertIsNone(problem("red", GOOD.format(COMMITS[0][:9]), COMMITS)[1])
        self.assertIn("1 commit(s)", problem("red", GOOD.format(COMMITS[1][:9]), COMMITS)[1])

    def test_the_whole_script_on_a_real_event(self):
        with tempfile.TemporaryDirectory() as folder:
            def git(*args):
                return subprocess.run(["git", "-c", "user.name=t", "-c", "user.email=t@example.invalid", *args],
                                      cwd=folder, check=True, capture_output=True, text=True).stdout.strip()

            def commit(name):
                (Path(folder) / name).write_text("x")
                git("add", "-A")
                git("commit", "-qm", name)
                return git("rev-parse", "HEAD")

            git("init", "-q")
            base, head = commit("README.md"), commit("CLAUDE.md")
            # GitHub checks out a test merge with newer work from main. That work must not decide the colour.
            git("checkout", "-q", "-b", "docs", base)
            docs = commit("a.md")
            git("merge", "-q", "--no-edit", head)
            event = Path(folder) / "event.json"
            event.write_text(json.dumps({"pull_request": {"body": "", "base": {"sha": base}, "head": {"sha": docs}}}))
            self.assertEqual(0, subprocess.run([sys.executable, SCRIPTS / "review_check.py", event], cwd=folder,
                                               capture_output=True).returncode)
            for body, code in ((None, 1), (GOOD.format(head[:7]), 0), ("$(exit 0)", 1)):
                event.write_text(json.dumps({"pull_request": {"body": body, "base": {"sha": base}, "head": {"sha": head}}}))
                result = subprocess.run([sys.executable, SCRIPTS / "review_check.py", event], cwd=folder,
                                        capture_output=True, text=True)
                self.assertEqual(code, result.returncode, result.stdout + result.stderr)


if __name__ == "__main__":
    unittest.main()
