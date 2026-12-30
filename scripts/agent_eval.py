"""Gives an agent old, already solved tasks and scores it with the tests from the real fix.
Usage: python scripts/agent_eval.py label [task-id]"""
import csv, io, json, shutil, subprocess, sys, tempfile, time, zipfile
from datetime import date
from pathlib import Path

root = Path.cwd()
label, only = sys.argv[1], sys.argv[2] if len(sys.argv) > 2 else None
tasks = json.loads(Path("evals/tasks.json").read_text(encoding="utf-8"))

def git(*args, **kw):
    return subprocess.run(["git", *args], capture_output=True, check=True, **kw).stdout

def run(command, folder, minutes):
    try:
        return subprocess.run(command, cwd=folder, capture_output=True, text=True, encoding="utf-8",
                              shell=isinstance(command, str), timeout=minutes * 60)
    except subprocess.TimeoutExpired:
        return None

for task in tasks:
    if only and task["id"] != only: continue
    work = Path(tempfile.mkdtemp(prefix=f"eval-{task['id']}-"))
    # An export has no git history, so the agent cannot look up the real fix.
    zipfile.ZipFile(io.BytesIO(git("archive", "--format=zip", task["fix"] + "~1"))).extractall(work)
    # Test today's agent setup, not the setup from the day of the fix.
    shutil.rmtree(work / ".claude", ignore_errors=True)
    if (root / ".claude").exists(): shutil.copytree(root / ".claude", work / ".claude")
    shutil.copy(root / "CLAUDE.md", work / "CLAUDE.md")
    for step in (["init", "-q"], ["add", "-A"], ["-c", "user.name=eval", "-c", "user.email=eval@local", "commit", "-qm", "start"]):
        subprocess.run(["git", *step], cwd=work, check=True, capture_output=True)
    if task.get("setup"): run(task["setup"], work, 15)

    start = time.time()
    reply = run([shutil.which("claude"), "-p", task["prompt"], "--output-format", "json",
                 "--permission-mode", "acceptEdits", "--allowedTools", "Bash(dotnet *)", "Bash(npm *)", "Bash(npx *)",
                 "--max-budget-usd", str(task.get("budget", 5))], work, 40)
    minutes = (time.time() - start) / 60
    try: info = json.loads(reply.stdout)
    except (AttributeError, ValueError): info = {}

    # Now add the hidden tests from the real fix and see if they pass.
    for name in task["tests"]:
        target = work / name
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_bytes(git("show", f"{task['fix']}:{name}"))
    check = run(task["check"], work, 20)
    passed = check is not None and check.returncode == 0

    results = Path("evals/results.csv")
    new = not results.exists()
    with results.open("a", newline="", encoding="utf-8") as f:
        out = csv.writer(f)
        if new: out.writerow(["date", "label", "task", "passed", "minutes", "cost_usd", "turns"])
        out.writerow([date.today(), label, task["id"], int(passed), round(minutes, 1),
                      round(info.get("total_cost_usd", 0), 2), info.get("num_turns", "")])
    print(f"{'PASS' if passed else 'FAIL'}  {task['id']}  {minutes:.1f} min  files kept in {work}")
