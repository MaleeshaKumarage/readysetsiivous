"""Weekly numbers from git history: how much merged work needs fixing soon after."""
import re, subprocess, sys
from collections import Counter
from datetime import datetime, timedelta

DAYS = 14
since = sys.argv[1] if len(sys.argv) > 1 else "90 days ago"
raw = subprocess.run(
    ["git", "log", "--first-parent", f"--since={since}", "--name-only",
     "--format=@@%H|%cI|%s"], capture_output=True, text=True, encoding="utf-8", check=True).stdout

merges = []
for block in raw.split("@@")[1:]:
    head, *files = block.strip().splitlines()
    sha, when, title = head.split("|", 2)
    code = {f for f in files if re.search(r"\.(cs|tsx?)$", f) and not re.search(r"Tests/|e2e/|\.spec\.", f)}
    fix = bool(re.match(r"(fix|hotfix|revert|stop)\b", title, re.I))
    merges.append((datetime.fromisoformat(when), title, code, fix))
merges.reverse()

features = [m for m in merges if m[2] and not m[3]]
fixes = [m for m in merges if m[2] and m[3]]
hot = Counter(f for m in fixes for f in m[2])
reworked = [m for m in features if any(
    m[0] < x[0] <= m[0] + timedelta(days=DAYS) and m[2] & x[2] for x in fixes)]

print(f"Merges that changed code: {len(features) + len(fixes)}")
print(f"Fixes: {len(fixes)} ({100 * len(fixes) // max(1, len(features) + len(fixes))}%)")
print(f"Features followed by a fix to the same file within {DAYS} days: "
      f"{len(reworked)} of {len(features)} ({100 * len(reworked) // max(1, len(features))}%)")
print("Files fixed most often:")
for name, count in hot.most_common(8):
    print(f"  {count:3}  {name}")
