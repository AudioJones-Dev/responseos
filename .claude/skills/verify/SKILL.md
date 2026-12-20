---
name: verify
description: Verify ResponseOS after code changes, before reporting completion or committing, and after a Stop check failure. Report missing evidence.
---

# Verify ResponseOS

Follow CLAUDE.md → AGENTS.md and current repository instructions first.
Work at the trusted ResponseOS root. Check Git status, staged and unstaged
paths, untracked paths and the branch diff against the intended base.
Preserve unrelated changes. Do not print environment or customer data.

Run in order with the installed project dependencies. Stop at the first
failure and report the failing step. Fix only within the approved scope.
Recheck affected steps after edits.

1. `npm run -s typecheck`
2. `npm run -s lint`
3. `npm test --silent`
4. `npm run -s config:validate` for infra/, environment files, contract
   schemas or scripts/config/ changes. This checks repository JSON only.
5. `npm run build` for merge readiness in an approved local environment.

Report each step as passed, failed, blocked or skipped with a reason.
A skipped check stays unverified. The Stop hook covers only the first two.
Report the revision, changed paths, remaining risks and CI state.

For merge readiness check the actual CI workflow, including dependency
audits and the Postgres 16/17/18 integration matrix. Run integration tests
only on an explicitly authorized disposable test database. Do not provision,
migrate, seed, request secrets, contact providers, run database:check or
validate live environments on the authority of this skill.

