"""Fails when a red pull request does not say who reviewed it a second time, and which commit they read.

It reads the pull request from the GitHub event file, so nothing in the description is ever run as a command.
It cannot tell whether the review was good or really happened: the person who merges still checks that.
Usage: python scripts/review_check.py <event.json>"""
import json, re, subprocess, sys

from risk_tier import changed, tier

LINE = "**Second review:**"
HELP = (f"This pull request is red. Give the diff to the risk-reviewer agent or to a person, fix what they find, then "
        f"write the result in the description, for example:\n"
        f"{LINE} risk-reviewer read 1a2b3c4: 2 findings, both fixed. Could not check the e-mail text.")


def review(body):
    """The text of the Second review line, without the template's comment. It ends at the next bold heading."""
    text = re.sub(r"<!--.*?-->", "", (body or "").replace("\r", ""), flags=re.S)
    if LINE not in text:
        return ""
    return re.split(r"\n\s*(?:\*\*|#|---)", text.split(LINE, 1)[1], maxsplit=1)[0].strip()


def problem(colour, body, commits):
    """commits: newest first. Returns (what is missing or None, a note or None)."""
    if colour != "red":
        return None, None
    text = review(body)
    if not text:
        return "The Second review line is missing or empty.", None
    named = re.findall(r"\b[0-9a-f]{7,40}\b", text)
    read = [i for i, sha in enumerate(commits) if any(sha.startswith(w) for w in named)]
    if not read:
        return "The Second review line does not name a commit of this pull request.", None
    if len(re.findall(r"[^\W\d_]{2,}", re.sub(r"\b[0-9a-f]{7,40}\b", "", text))) < 2:
        return "The Second review line does not say what the review found.", None
    return None, (f"{min(read)} commit(s) came after the review. Check that they only fix its findings." if min(read) else None)


if __name__ == "__main__":
    with open(sys.argv[1], encoding="utf-8") as file:
        pull = json.load(file)["pull_request"]
    base, head = pull["base"]["sha"], pull["head"]["sha"]
    # The pull request's own head: GitHub checks out a test merge, which also holds newer work from main.
    commits = subprocess.run(["git", "rev-list", f"{base}..{head}"], capture_output=True, text=True, check=True).stdout.split()
    missing, note = problem(tier(changed(base, head))[0], pull["body"], commits)
    if missing:
        print(f"::error title=Second review::{missing}")
        print(HELP)
        sys.exit(1)
    print(f"::warning title=Second review::{note}" if note else "Second review: OK")
