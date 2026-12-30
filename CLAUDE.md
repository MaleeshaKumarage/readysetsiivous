# ReadySetSiivous / Cleaning Suite — working rules

## Publishing rule (mandatory)

- No feature, fix or UI change is published (pushed for merge, opened as a PR for review, or deployed) until it is covered by Playwright tests that pass.
- Required coverage: each user-visible behaviour the change adds or alters has a Playwright test on both `chromium-desktop` and `mobile-touch` projects, unless the change is backend-only (then backend tests are required instead).
- Run the focused specs locally from `site/` with `npx playwright test <spec> --config playwright.config.ts` and report the pass count. Commit first and run them through `scripts/proof.py`: `python3 ../scripts/proof.py e2e -- npx playwright test <spec> --config playwright.config.ts`, or from `api/` `python3 ../scripts/proof.py api -- dotnet test CleaningSuite.Backend.sln`. Claude Code's push lock (`.claude/hooks/guard.py`) refuses a push without that proof for the exact commit. Never work around the lock. A spec that was edited to match new behaviour must also pass.
- Existing specs that break because of the change are updated in the same PR, not skipped or deleted to get green.
- Never claim a feature is verified from a type check or build alone.

## Risk and review (mandatory)

- Run `python3 scripts/risk_tier.py` before you open a pull request, and write the colour in its description.
- Yellow and red: save the diff with `git diff origin/main...HEAD > review.diff` and give it to the `risk-reviewer` agent with the request. Fix or answer every finding. Do not commit `review.diff`.
- Red: write the result on the **Second review** line of the description, with the commit that was read. The `risk-tier` check fails without it. Never write a review that did not happen.
- Agents merge green work only. A person merges yellow and red work on GitHub, and the lock refuses it for agents.
- A red plan for an issue waits until a person adds the label `plan-approved`. Never add that label yourself.

## Other conventions

- One small PR per chunk. Merge only after every latest-head CI check is green and no review thread is unresolved.
- Before saying a PR is ready, merged or done, check that the PR head SHA equals the last commit pushed to its branch. A commit pushed after a PR merged is not on main: open a new PR for it, and do not reuse the merged one.
- The automated `review` check (AI review job) is advisory, not a required check. Its failure does not block a merge, but any finding it posts still needs a fix or a reply on its thread before the thread is resolved.
- Preserve tenant and role boundaries and existing financial snapshots.
