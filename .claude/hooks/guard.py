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
        return ("Blocked: cannot see the risk colour of this pull request. Write the owner, repository and "
                "number out in full, without shell variables, or let a person merge it on GitHub.")
    colour = tier(files)[0]
    if colour != "green":
        return (f"Blocked: pull request #{number} is {colour}. A person merges yellow and red work on GitHub. "
                "Say that it is ready, and what to read first.")
    return None


def origin(folder):
    match = re.search(r"([^/:\s]+/[^/\s]+?)(?:\.git)?/?$", git(folder, "remote", "get-url", "origin") or "")
    return match.group(1) if match else None


def program(part):
    """Drops what may stand before a command: shell words, variables and wrappers such as `timeout 60`."""
    while part:
        if re.fullmatch(r"\w+=.*", part[0], re.S) or part[0] in ("if", "then", "else", "elif", "do", "while", "until", "!", "{",
                                                                 "time", "sudo", "env", "command", "exec", "nohup"):
            part = part[1:]
        elif part[0] == "timeout":
            part = part[1:]
            while part and (part[0].startswith("-") or re.fullmatch(r"[\d.]+[smhd]?", part[0])):
                part = part[1:]
        else:
            break
    return part


def merge_target(part, folder, text):
    """The (repo, number) a command would merge, with None for what it does not spell out. None when it merges nothing."""
    name, args = Path(part[0]).name.lower().removesuffix(".exe"), part[1:]
    if name == "gh":
        named, words, rest = None, [], list(args)
        while rest:
            word = rest.pop(0)
            if word in ("-R", "--repo"):
                named = rest.pop(0) if rest else None
            elif word.startswith(("--repo=", "-R")):
                named = re.sub(r"^(--repo=|-R=?)", "", word)
            elif not word.startswith("-"):
                words.append(word)
        if words[:2] == ["pr", "merge"]:
            if "--help" in args or "--disable-auto" in args:
                return None
            number = next((m.group(1) for w in words[2:] if (m := re.fullmatch(r"(?:#|https?://\S+/pull/)?(\d+)", w))), None)
            link = next((m.group(1) for w in words[2:] if (m := re.match(r"https?://[^/]+/([^/]+/[^/]+)/pull/\d+", w))), None)
            repo = link or named
            return ("/".join(repo.split("/")[-2:]) if repo else origin(folder)), number
        if words[:1] != ["api"]:
            return None
        if "graphql" in words[:2]:
            return (None, None) if re.search(r"mergePullRequest|enablePullRequestAutoMerge", " ".join(args)) else None
    elif name not in ("curl", "invoke-restmethod", "invoke-webrequest", "irm", "iwr"):
        return None
    if not re.search(r"(^|\s)(-X|--method|--request|-Method)[ =:]?PUT(\s|$)", " ".join(args), re.I):
        return None
    for word in args:
        path = re.fullmatch(r"(?:https?://[^/]+)?/?repos/(.+)/pulls/([^/]+)/merge/?(?:\?.*)?", word)
        if path:
            repo, number = path.groups()
            repo = origin(folder) if repo in ("{owner}/{repo}", ":owner/:repo") else repo
            literal = repo and re.fullmatch(r"[\w.-]+/[\w.-]+", repo) and number.isdigit()
            return (repo, number) if literal else (None, None)
        # `$(...)` ends the word for the parser, so look at the whole line.
        if word.endswith("$") and re.search(r"/pulls/.+/merge\b", text):
            return None, None
    return None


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
        part = program(part)
        if len(part) == 2 and part[0] == "cd":
            folder = folder / part[1]
        if not part:
            continue
        target = merge_target(part, folder, text)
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
