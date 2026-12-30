"""Fails when a Playwright spec exists but no testMatch pattern includes it."""
import fnmatch, re, sys
from pathlib import Path

site = Path("site")
KNOWN = {"api-booking.spec.ts"}  # left out on purpose, see docs/environments.md
patterns = set()
for config in site.glob("playwright*.config.ts"):
    patterns |= set(re.findall(r"\*\*/([\w.*-]+\.spec\.ts)", config.read_text(encoding="utf-8")))
missing = sorted(p.name for p in (site / "e2e").rglob("*.spec.ts")
                 if p.name not in KNOWN and not any(fnmatch.fnmatch(p.name, x) for x in patterns))
for name in missing:
    print("Never runs:", name)
print(f"{len(missing)} specs are not in any config.")
sys.exit(1 if missing else 0)
