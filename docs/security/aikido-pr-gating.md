# Aikido Security PR gating

Aikido scans every pull request through its GitHub app (dashboard PR gating).
There is no workflow file for it in this repository: Aikido recommends the
dashboard route over its GitHub Action (`AikidoSec/github-actions-workflow`),
because it uses no CI minutes and is less error-prone.

## What it checks

- Plan: free (up to 10 repositories, 2 users).
- Blocks on: new vulnerable dependencies (npm in `site/`, NuGet in `api/`).
- Does not block on: SAST, IaC or license findings. Those need a paid plan.
- It complements, not replaces, the `dependency-audit` job in
  `.github/workflows/ci-build-test.yml`. That job still fails on any vulnerable
  NuGet package; its npm step stays non-blocking until the Next.js upgrade.

## One-time setup (repository owner)

1. Sign up at https://app.aikido.dev with GitHub and connect only this repository.
2. In Aikido, open Integrations, choose GitHub under CI gating, and install the
   PR Checks app on this repository.
3. In the repository's gating settings, enable dependency scanning and set the
   minimum severity to block on (start with Critical, then lower to High once
   the open npm advisories in `docs/dependency-advisory-applicability.md` are
   cleared).
4. Open a test pull request and note the exact name of the check Aikido posts.
5. On GitHub: Settings > Rules > Rulesets > New branch ruleset for `main`, with
   "Require status checks to pass" and that Aikido check added. Without this
   step a failing Aikido check is visible but does not block the merge, because
   `main` has no branch protection or ruleset today.

## When the check fails

Open the Aikido link on the check, upgrade the flagged package, or record why it
does not apply (same format as `docs/dependency-advisory-applicability.md`) and
mark it ignored in Aikido with that reason.
