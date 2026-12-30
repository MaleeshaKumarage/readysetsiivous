"""Prints green, yellow or red for a change, and which files decide it.
Usage:
  python scripts/risk_tier.py [base] [head]     the files changed since base (default origin/main) up to head (default HEAD)
  python scripts/risk_tier.py --files a.cs b.md the files a plan intends to touch

Green: documents, tests and styles. Red: money, access, deployment and the rules agents work under. Yellow: the rest."""
import re, subprocess, sys

# Always red, also for documents: these steer agents, CI and releases.
CONTROL = r"^(\.github/|\.claude/|scripts/|api/deploy/|CLAUDE\.md$|AGENTS\.md$|global\.json$|site/CNAME$)"
GREEN = r"(^docs/|\.md$|\.spec\.ts$|\.test\.tsx?$|^site/e2e/|\.Tests/|\.css$|/messages/|/locales/)"
SENSITIVE = (r"(/Auth|/auth|Identity|Keycloak|Tenant|Invoic|invoic|Pricing|Price|Payment|SpecialPay|special-pay|Finance|finance"
             r"|Expense|expense|Agreement|agreement|Migration|appsettings|package(-lock)?\.json$|\.csproj$)")


def tier(files):
    """Returns the colour and the files that make a change red."""
    red = [f for f in files if re.search(CONTROL, f) or (re.search(SENSITIVE, f) and not re.search(GREEN, f))]
    if red:
        return "red", red
    return ("green" if files and all(re.search(GREEN, f) for f in files) else "yellow"), []


def changed(base, head="HEAD"):
    out = subprocess.run(["git", "diff", "--name-only", "--no-renames", f"{base}...{head}"], capture_output=True, text=True, check=True).stdout
    return out.splitlines()


if __name__ == "__main__":
    args = sys.argv[1:]
    colour, reasons = tier(args[1:] if args[:1] == ["--files"] else changed(*(args[:2] or ["origin/main"])))
    print(colour)
    for name in reasons[:10]:
        print("  because of", name)
