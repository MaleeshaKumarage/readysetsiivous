import importlib.util
from pathlib import Path
import subprocess
import sys
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "risk_tier.py"
spec = importlib.util.spec_from_file_location("risk_tier", SCRIPT)
risk_tier = importlib.util.module_from_spec(spec)
spec.loader.exec_module(risk_tier)


class RiskTierTests(unittest.TestCase):
    def colour(self, *files):
        return risk_tier.tier(list(files))[0]

    def test_documents_tests_and_styles_are_green(self):
        self.assertEqual("green", self.colour("docs/features/shift-invoicing.md", "site/e2e/invoice-dates.spec.ts",
                                              "api/CleaningSuite.Tests/ShiftInvoiceServiceTests.cs", "site/src/app/globals.css"))

    def test_ordinary_code_is_yellow(self):
        self.assertEqual("yellow", self.colour("site/src/app/admin/leads/page.tsx", "docs/a.md"))
        self.assertEqual("yellow", self.colour("api/CleaningSuite.Application/Leads/LeadService.cs"))

    def test_money_access_and_data_are_red(self):
        for name in ("api/CleaningSuite.Application/Invoicing/ShiftInvoiceService.cs", "site/src/lib/auth.ts",
                     "site/src/app/admin/invoices/page.tsx", "api/CleaningSuite.Application/Tenants/Commands/ProvisionTenantCommand.cs",
                     "site/src/components/admin/CompanyDeepCleaningPrice.tsx", "site/package-lock.json"):
            self.assertEqual("red", self.colour("docs/a.md", name), name)

    def test_what_steers_agents_and_releases_is_red_even_as_a_document(self):
        for name in ("CLAUDE.md", ".claude/agents/issue-to-pr.md", ".github/workflows/ci-build-test.yml", "scripts/proof.py",
                     "scripts/tests/test_agent_guard.py", "api/deploy/docker-compose.yml"):
            self.assertEqual("red", self.colour(name), name)

    def test_nothing_changed_is_not_green(self):
        self.assertEqual("yellow", self.colour())

    def test_a_plan_can_be_checked_before_any_code_exists(self):
        out = subprocess.run([sys.executable, SCRIPT, "--files", "site/src/app/admin/invoices/page.tsx"],
                             capture_output=True, text=True, check=True).stdout
        self.assertEqual("red", out.splitlines()[0])
        self.assertIn("invoices/page.tsx", out)


if __name__ == "__main__":
    unittest.main()
