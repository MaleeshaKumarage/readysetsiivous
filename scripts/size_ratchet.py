"""Big files may shrink but never grow. Run with --save to record the current sizes."""
import json, subprocess, sys
from pathlib import Path

LIMIT, STORE = 500, Path("scripts/size-baseline.json")
files = subprocess.run(["git", "ls-files", "api", "site/src"], capture_output=True, text=True, check=True).stdout.split("\n")
sizes = {f: len(Path(f).read_text(encoding="utf-8").splitlines()) for f in files if f.endswith((".cs", ".ts", ".tsx"))}
big = {f: n for f, n in sizes.items() if n > LIMIT}

if "--save" in sys.argv:
    STORE.write_text(json.dumps(big, indent=1, sort_keys=True) + "\n", encoding="utf-8")
    print(f"Saved {len(big)} files over {LIMIT} lines.")
    sys.exit(0)

saved = json.loads(STORE.read_text(encoding="utf-8"))
bad = [f"{f}: {n} lines, allowed {saved.get(f, LIMIT)}" for f, n in big.items() if n > saved.get(f, LIMIT)]
print("\n".join(bad) or "No big file grew.")
sys.exit(1 if bad else 0)
