# Runtime and boundaries

One domain API serves every screen, and each role has its own way in. The parts are kept apart so that a rule exists once, whoever calls it:

```text
apps/web         pages for clients and the team, installable on a phone
apps/api         Worker with versioned commands under /v1, and the scheduled jobs
packages/domain  availability, policy, money and states, without any input or output
packages/data    D1 migrations and the triggers that protect the data
packages/i18n    every visible word in Indonesian and English
```

The [code map](../reference/CODE-MAP.md) has the details of each.

Start with React, Vite, TanStack Query, schema validation, standard web forms and server-authoritative decisions. Keep role bundles separate to minimize mobile downloads. Serve static files directly. Use server logic for authentication, command validation, scoped reads and appointment state changes. Public caching keys include locale, outlet and published version. Sensitive responses use no-store. Keep appointment detail, consultation and payment data out of the service worker.

## Data flow

```mermaid
flowchart LR
  C[Client PWA] --> A[Worker API]
  R[Reception and POS] --> A
  P[Practitioner] --> A
  M[Owner console] --> A
  A --> G[Identity and outlet checks]
  G --> S[Domain services]
  S --> D[(D1)]
  J[Bounded scheduled job] --> D
  J --> N[Permitted notification adapters]
```

A change writes its business state, response key, audit event and outbox event in one atomic operation. A scheduled dispatcher leases short batches, checks consent again, attempts a send and records a delivery identifier. Prefer a provider supporting deduplication. Quarantine ambiguous external outcomes for reconciliation. Do not promise exactly-once network delivery. Use bounded attempts, delayed retries and a failed queue.

Avoid network calls inside the reservation write. Bind a pending external payment to a unique attempt. Reconcile externally verified results through idempotent commands. Route any uncertain state to a visible exception list.
