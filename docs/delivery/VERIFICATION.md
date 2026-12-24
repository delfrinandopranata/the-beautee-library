# What counts as verified

Keep status in progress.json and run `node tools/progress.mjs` after changes. Read the changed status table before committing. The tracker checks dependency status and required fields. The reviewer must still inspect the evidence.

| State | Meaning |
|---|---|
| open | No implementation evidence |
| active | Work in progress |
| implemented | Code exists but acceptance is incomplete |
| blocked | Explain the missing condition and exact next step in blocker |
| verified | Dependencies verified, actual acceptance passed and evidence recorded |

Each evidence entry includes revision, command, result and artifact. Include environment, reviewer, date, relevant device, risk and recovery evidence where applicable. For manual work the command field can name a precise reproducible procedure. Never commit client information or secrets with evidence.

## Three reviews per change

1. Engineering review. Check the original requirement and diff, migrations, retries, conflicting writes, negative tests, failure recovery, resource budget and cost. Record reproducible counterexamples.
2. Product review. Complete the user journey as each affected persona. Cover small screens, keyboard, screen reader, missing data, localization, stale state, denial and return after navigation. Check the actual visual result.
3. Security and operations review. Check branch boundaries, guest ownership, sensitive data, receipts, provider failures, restore and permission changes. Rerun affected checks after fixes. Self-approval may close routine work within granted permissions.

The archive verification report is evidence for the initial package only. Reference tests alone do not close product requirements. At session end save active task, tested SHA, failing steps, unresolved approvals and next exact action in HANDOFF.md. The agent must recover this context when resuming.
