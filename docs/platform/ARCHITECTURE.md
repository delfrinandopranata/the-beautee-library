# Runtime and boundaries

Use a modular TypeScript application with a single domain API and role-specific entry points. Suggested layout below. Check the live repository before creating paths. Pin compatible versions and commit a lockfile. The included reference code has no dependency on the production framework.

```text
apps/web         public pages, client PWA, staff and admin routes
apps/api         Hono on Workers with versioned REST commands
packages/ui      shadcn/ui components, Tailwind tokens, stories
packages/domain  availability, policy, money, state machines
packages/data    Drizzle, D1 migrations and indexed queries
packages/i18n    locale dictionaries and message templates
packages/testing fixtures, Playwright, Vitest and contract cases
infra            Wrangler environments, migrations and release checks
```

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
