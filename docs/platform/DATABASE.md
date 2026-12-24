# Data design

Use the [scheduling example](../../reference/db/scheduling.sql) for the first conflict tests. It deliberately covers only the resource-claim core. Replace it with reviewed migrations and add scope, policy checks and full lifecycle history before deployment.

| Domain | Records and important constraints |
|---|---|
| Access | organizations, branches, identities, branch grants, roles, sessions, invitation history. Deny missing scope |
| Catalog | service versions, variation and stage rules, resource capabilities, price policies. Published snapshots immutable |
| Scheduling | rosters, exceptions, resource assignments, visits, visit items, claims, offers. Global resource ID, half-open interval and indexed overlap checks |
| Clients | verified identities, guests, grants, restricted intake versions, permissions by purpose, publication assets and revocations |
| Delivery | stages, staff allocation, notes, actual product use, cleaning and maintenance blocks |
| Finance | quotes, sale items, tender attempts, deposit events, refunds, journals, entries, payout periods and approvals |
| Inventory | units, lots, movement journal, transfers, counts and purchase receipts. Unique source event per movement |
| Messaging | notification preferences, outbox leases, attempts, delivery IDs, suppression and exception queue |

## Core relationships

```mermaid
erDiagram
  BRANCH ||--o{ VISIT : hosts
  BRANCH ||--o{ ASSIGNMENT : lists
  RESOURCE ||--o{ ASSIGNMENT : works
  VISIT ||--o{ CLAIM : reserves
  RESOURCE ||--o{ CLAIM : blocks
  VISIT ||--o{ STAGE : includes
  STAGE ||--o{ CONSUMPTION : uses
  VISIT ||--o{ INVOICE : bills
  INVOICE ||--o{ TENDER : collects
  TENDER ||--o{ REFUND : reverses
```

## Production requirements

Enforce branch and organization ownership in constraints and queries. Snapshot time, rates, approvals and policy versions. Use UTC integer seconds in storage, normalized units for inventory and integer rupiah for money. The pure availability fixture uses minute offsets for readability. Convert explicitly at the boundary.

D1 manages atomic batches. Use bound prepared statements and batch() without raw SQL transaction commands. Abort on mismatched preconditions with database-enforced failure. A zero-row update is not an error. With multiple claims insert all intervals or none. Index resource and start time and measure real rows read with production-shaped history. Archive obsolete data with an approved retention plan.

Run forward-only, backward-compatible migrations. Add columns first, backfill in resumable chunks, reconcile counts, switch readers and retire unused paths only after the rollback window. Validate any D1-specific feature on an isolated Worker binding.
