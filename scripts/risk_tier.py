"""Prints green, yellow or red for the files changed since a base."""
import re, subprocess, sys

RED = r"(^\.github/|^api/deploy/|^scripts/|/Auth|Identity|Keycloak|Tenant|Invoice|Pricing|Price|Payment|Agreement|Migration|^CLAUDE\.md|^AGENTS\.md|^\.claude/)"
GREEN = r"(^docs/|\.md$|\.spec\.ts$|\.Tests/|\.css$|/messages/|/locales/)"

base = sys.argv[1] if len(sys.argv) > 1 else "origin/main"
files = subprocess.run(["git", "diff", "--name-only", f"{base}...HEAD"],
                       capture_output=True, text=True, check=True).stdout.split("\n")
files = [f for f in files if f]
red = [f for f in files if re.search(RED, f, re.I)]
tier = "red" if red else "green" if all(re.search(GREEN, f) for f in files) else "yellow"
print(tier)
for f in red[:10]:
    print("  because of", f)
