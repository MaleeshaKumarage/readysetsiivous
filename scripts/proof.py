"""Runs a check and records that it passed for exactly this commit.
Usage (from any folder in the repo):
  python scripts/proof.py e2e -- npx playwright test <spec> --config playwright.config.ts
  python scripts/proof.py api -- dotnet test CleaningSuite.Tests"""
import json, shutil, subprocess, sys
from pathlib import Path

CHECKS = {"e2e": "playwright test", "api": "dotnet test"}


def git(*args):
    return subprocess.run(["git", *args], capture_output=True, text=True, check=True).stdout.strip()


def main(argv):
    if len(argv) < 3 or argv[0] not in CHECKS or argv[1] != "--":
        sys.exit(__doc__)
    name, command = argv[0], argv[2:]
    if CHECKS[name] not in " ".join(command):
        sys.exit(f"Proof '{name}' must run '{CHECKS[name]}'.")
    if git("status", "--porcelain"):
        sys.exit("Commit your changes first. Proof belongs to one exact commit.")
    sha = git("rev-parse", "HEAD")
    command[0] = shutil.which(command[0]) or command[0]
    code = subprocess.run(command).returncode
    if code == 0:
        store = Path(git("rev-parse", "--absolute-git-dir")) / "proof.json"
        data = json.loads(store.read_text()) if store.exists() else {}
        store.write_text(json.dumps({sha: sorted({*data.get(sha, []), name})}))
        print(f"Proof '{name}' saved for {sha[:8]}")
    return code


if __name__ == "__main__":
    sys.exit(main(sys.argv[1:]))
