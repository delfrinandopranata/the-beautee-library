# The Beautee Library · project instructions

## Working agreement

Use the [master plan](MASTER-PLAN.md), [document index](docs/INDEX.md) and [backlog](docs/delivery/DELIVERY-BACKLOG.md). This is an implementation assignment for an Indonesian beauty salon. Work independently on design, code, migration strategy, testing and fixes. Use documented defaults for reversible decisions. Record changes in [decisions](docs/delivery/DECISIONS.md). Work until no unblocked items remain or the execution environment stops. Do not repeatedly ask for routine approvals.

## First run or resume

1. Inspect the remotes, identity, Git status, history and any existing instructions. Use the [bootstrap guide](docs/delivery/BOOTSTRAP.md) to handle an empty remote. Avoid destructive overwrites.
2. Run `node tools/progress.mjs --check` and `node --test reference/tests/*.test.mjs` from the kit root. Use Node 24 for the reference suite. Read work in progress and verify evidence against actual code before resuming.
3. Keep the product in an application workspace alongside these materials. The preview, examples and QA files stay out of the production bundle. Ship only approved public assets. Do not seed real installations with examples.
4. The fixed scope is [requirements.json](specs/requirements.json). The mutable source of status is [progress.json](docs/delivery/progress.json). Use open, active, implemented, verified, or blocked. Regenerate the [status table](docs/delivery/STATUS.md) with `node tools/progress.mjs`. Use [evidence rules](docs/delivery/VERIFICATION.md) for every item.

## Autonomous delivery

Select a feasible dependency, write the acceptance tests, build the smallest complete user journey and verify it with a real database and relevant UI. Review the diff three times for engineering correctness, UX and accessibility, and security plus operational risk. Correct failures and rerun affected checks. Self-approve routine work backed by results. Never impersonate another reviewer or override branch rules. Separate infrastructure testing, hardware testing and product verification from kit checks. Record missing prerequisites and proceed with independent tasks.

Use supported tools to commit frequently and open a PR if the repository grant permits it. Production actions require existing authorization. Do not add spending, contact real clients, capture private images or process live funds as a test. If an environment is inaccessible, keep the implementation and migration scripts usable locally. No fabricated credentials, bypasses or results. Session state belongs in the repository. End each session with the next command, active ID, base SHA, blockers and evidence. A fresh session can resume from this state.

Commit messages and pull request titles follow [Conventional Commits](CONTRIBUTING.md#commit-messages). The app has one [semantic version](CONTRIBUTING.md#versions) and a [changelog](CHANGELOG.md). Documents follow [Diátaxis](docs/INDEX.md): a new page goes into the folder of its kind and into the index. Commands follow the [CLI guidelines](docs/reference/CODE-MAP.md#commands).
