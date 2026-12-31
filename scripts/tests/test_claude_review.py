from pathlib import Path
import unittest

WORKFLOW = Path(__file__).resolve().parents[2] / ".github/workflows/claude-review.yml"


class ClaudeReviewWorkflowTest(unittest.TestCase):
    def setUp(self):
        self.text = WORKFLOW.read_text(encoding="utf-8")

    def test_runs_on_the_subscription_token_not_an_api_key(self):
        self.assertIn("claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}", self.text)
        self.assertNotIn("anthropic_api_key", self.text)

    def test_never_blocks_a_merge(self):
        self.assertIn("continue-on-error: true", self.text)
        self.assertIn("steps.token.outputs.present == 'true'", self.text)

    def test_skips_drafts_and_forks(self):
        self.assertIn("github.event.pull_request.draft == false", self.text)
        self.assertIn("github.event.pull_request.head.repo.full_name == github.repository", self.text)

    def test_only_comments(self):
        self.assertIn("contents: read", self.text)
        self.assertNotIn("contents: write", self.text)
        self.assertNotIn("Bash(git push", self.text)
        self.assertNotIn("gh pr review", self.text)
        self.assertNotIn("gh pr merge", self.text)

    def test_actions_are_pinned_by_commit(self):
        for line in self.text.splitlines():
            if "uses:" in line:
                ref = line.split("@", 1)[1].split()[0]
                with self.subTest(line=line.strip()):
                    self.assertRegex(ref, r"^[0-9a-f]{40}$")


if __name__ == "__main__":
    unittest.main()
