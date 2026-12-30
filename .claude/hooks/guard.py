"""Runs before every shell command Claude Code starts. Exit code 2 blocks it and tells Claude why.

It only looks at `git push` and at `--no-verify`. It is a guard rail against mistakes, not a security
boundary: branch protection on GitHub is the second lock.
"""
import json, re, shlex, subprocess, sys
from pathlib import Path


def commands(text):
    """Splits a shell line into simple commands, so words inside quotes are not mistaken for commands."""
    lexer = shlex.shlex(text.replace("\\\n", " ").replace("\n", " ; "), posix=True, punctuation_chars=";&|()")
    lexer.whitespace_split = True
    lexer.commenters = ""
    part = []
    for token in lexer:
        if token and set(token) <= set(";&|()"):
            yield part
            part = []
        else:
            part.append(token)
    yield part


def git(folder, *args):
    result = subprocess.run(["git", "-C", str(folder), *args], capture_output=True, text=True)
    return result.stdout.strip() if result.returncode == 0 else None


def check_push(folder, args):
    """Returns the reason to block this push, or None."""
    if any(a == "--force" or a == "--mirror" or a == "--all" or re.fullmatch(r"-[a-z]*f[a-z]*", a) for a in args) \
            or any(a.startswith("+") for a in args):
        return "Blocked: force pushing is not allowed in this project."
    names = [a for a in args if not a.startswith("-")]
    targets = [n.split(":")[-1].removeprefix("refs/heads/") for n in names[1:]]
    branch = git(folder, "branch", "--show-current")
    if "main" in targets or (branch == "main" and (not targets or "HEAD" in targets)):
        return "Blocked: never push to main. Create a branch and open a pull request."
    if "--delete" in args or "-d" in args:
        return None

    changed = git(folder, "diff", "--name-only", "origin/main...HEAD")
    if changed is None:
        return "Blocked: cannot compare with origin/main. Run `git fetch origin main`, then push again."
    needed = set()
    for name in changed.splitlines():
        if name.startswith("site/src/") and not re.search(r"\.test\.tsx?$", name):
            needed.add("e2e")
        if name.startswith("api/") and name.endswith(".cs"):
            needed.add("api")
    store = Path(git(folder, "rev-parse", "--absolute-git-dir")) / "proof.json"
    done = json.loads(store.read_text()).get(git(folder, "rev-parse", "HEAD"), []) if store.exists() else []
    missing = sorted(needed - set(done))
    if missing:
        return (f"Blocked: no passing proof for {', '.join(missing)} on this commit. Commit your work, run the tests "
                "through `python3 scripts/proof.py` (it explains its use), then push again.")
    return None


def check(text, folder):
    try:
        parts = list(commands(text))
    except ValueError:  # Unbalanced quotes, for example in a heredoc.
        parts = [line.split() for line in text.splitlines()]
    folder = Path(folder)
    for part in parts:
        while part and re.fullmatch(r"\w+=.*", part[0]):
            part = part[1:]
        if len(part) == 2 and part[0] == "cd":
            folder = folder / part[1]
        if not part or Path(part[0]).name not in ("git", "git.exe"):
            continue
        here, rest = folder, part[1:]
        while rest and rest[0].startswith("-"):
            if rest[0] == "-C" and len(rest) > 1:
                here = here / rest[1]
            rest = rest[2:] if rest[0] in ("-C", "-c") else rest[1:]
        if "--no-verify" in rest or (rest[:1] == ["commit"] and "-n" in rest):
            return "Blocked: skipping checks with --no-verify is not allowed in this project."
        if rest[:1] == ["push"]:
            reason = check_push(here, rest[1:])
            if reason:
                return reason
    return None


if __name__ == "__main__":
    event = json.load(sys.stdin)
    problem = check(event.get("tool_input", {}).get("command", ""), event.get("cwd") or ".")
    if problem:
        print(problem, file=sys.stderr)
        sys.exit(2)
