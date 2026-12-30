"""Runs before every shell command Claude Code starts. Exit code 2 blocks it and tells Claude why.

It only looks at `git push`, at `--no-verify` and at merging a pull request. It is a guard rail against mistakes, not a security
boundary: branch protection on GitHub is the second lock.
"""
import json, re, shlex, subprocess, sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[2] / "scripts"))
from risk_tier import tier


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


def pull_request_files(repo, number):
    """Every file a pull request touches, with the old name of a renamed file. None when GitHub does not answer."""
    try:
        result = subprocess.run(["gh", "api", "--paginate", f"repos/{repo}/pulls/{number}/files?per_page=100",
                                 "--jq", ".[] | .filename, (.previous_filename // empty)"],
                                capture_output=True, text=True, timeout=15)
    except (OSError, subprocess.TimeoutExpired):
        return None
    return result.stdout.splitlines() if result.returncode == 0 else None


def check_merge(repo, number):
    """Agents may merge green work only. Returns the reason to block this merge, or None."""
    files = pull_request_files(repo, number) if repo and number else None
    if not files:
        return ("Blocked: cannot see the risk colour of this pull request. Name it by number, or let a person merge it "
                "on GitHub.")
    colour = tier(files)[0]
    if colour != "green":
        return (f"Blocked: pull request #{number} is {colour}. A person merges yellow and red work on GitHub. "
                "Say that it is ready, and what to read first.")
    return None


def merge_target(part, folder):
    """The (repo, number) a gh or curl command would merge, or None when it merges nothing."""
    line = " ".join(part)
    path = re.search(r"repos/([^/\s]+/[^/\s]+)/pulls/(\d+)/merge\b", line)
    if path and re.search(r"(^|\s)(-X|--method|--request)[ =]?[\"']?PUT\b", line, re.I):
        return path.groups()
    if Path(part[0]).name not in ("gh", "gh.exe"):
        return None
    if re.search(r"mergePullRequest|enablePullRequestAutoMerge", line):
        return None, None
    words = [w for w in part[1:] if not w.startswith("-")]
    if "merge" not in words or "pr" not in words[:words.index("merge")] or "--help" in part or "--disable-auto" in part:
        return None
    named = re.search(r"(?:\s-R|\s--repo)[ =]?(\S+)", line)
    source = named.group(1) if named else git(folder, "remote", "get-url", "origin") or ""
    repo = re.search(r"([^/:\s]+/[^/\s]+?)(?:\.git)?/?$", source)
    number = next((m.group(1) for w in words[words.index("merge") + 1:]
                   if (m := re.fullmatch(r"(?:#|https?://\S+/pull/)?(\d+)", w))), None)
    return repo.group(1) if repo else None, number


def check_tool(tool, values):
    """The same rule for a GitHub connector that merges without a shell command."""
    if not re.search(r"^mcp__.*(merge_pull_request|auto_?merge)", tool, re.I):
        return None
    number = values.get("pullNumber") or values.get("pull_number")
    owner, name = values.get("owner"), values.get("repo")
    return check_merge(f"{owner}/{name}" if owner and name else None, number)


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
        if not part:
            continue
        target = merge_target(part, folder)
        if target:
            reason = check_merge(*target)
            if reason:
                return reason
        if Path(part[0]).name not in ("git", "git.exe"):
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
    values = event.get("tool_input", {})
    problem = check_tool(event.get("tool_name", ""), values) or check(values.get("command") or "", event.get("cwd") or ".")
    if problem:
        print(problem, file=sys.stderr)
        sys.exit(2)
