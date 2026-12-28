# Pilot and production evidence

## Preflight

- [ ] Owner confirms actual service catalog, practitioner skills, branch hours, buffers, pricing, tax, cancellation and deposit rules.
- [ ] Review all private data purposes, retention, withdrawal, notices, portfolio content and staff permissions.
- [ ] Pin dependency versions. Check clean install, type checking, tests, accessibility, build, migration path and deployment dry run on the selected SHA.
- [ ] Keep test data separate. Confirm official merchant accounts and permitted channels. Remove fabricated staff, prices and examples.
- [ ] Test last-slot contention, walk-in conflict, expired hold, duplicate tender, partial refund, outage, consent revocation and reconciliation in staging.
- [ ] Verify real iOS and Android browsers, receipt paper size and chosen devices. Track independently if hardware is unavailable.
- [ ] Measure Free-plan limits, prepare incident contacts, verify backup access and run a restore drill.

## Release

Record the commit, Worker version, migration IDs, outlet and release authority. Publish to the approved environment. Begin with controlled availability at one outlet. Have authorized staff verify the calendar, access, a permitted transaction, a printed or digital receipt and the closing report. Observe rejected claims, stalled payments, outbox age, unexpected reads and CPU. Keep the rollout open until the evidence exists.

## Rollback

Pause intake on unauthorized access, lost confirmed visits, unexplained financial imbalance or recurring failed payments. Preserve orders and pending payment IDs. Restore compatible application code. Never overwrite newer live sales by blindly restoring an older database. Recover into a separate database, reconcile post-recovery events and record reviewer, start, end, data gap and action taken. Verify the same acceptance flow again. Assign the owner the final backup custody and recovery contacts. Follow [backup and recovery](RECOVERY.md) for the commands.
