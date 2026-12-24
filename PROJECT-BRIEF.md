# The Beautee Library · Claude project context

---

Consolidated baseline for text-only project knowledge. Keep the original extracted files available in the coding workspace. When resuming, live tracking and code take priority over this static snapshot.

---

# Launch prompt for Claude

Build The Beautee Library in https://github.com/delfrinandopranata/the-beautee-library using the attached kit. You own engineering, design and QA. Begin implementing now. Follow CLAUDE.md and MASTER-PLAN.md. Inspect Git first. If the repo has no commits, initialize the first commit locally before creating a feature worktree. Preserve any existing work. If GitHub is unavailable, build locally and keep the work ready to push.

Deliver TBL-001 through TBL-100 in dependency order. Start with one working journey from booking a qualified stylist and chair through check-in, service, payment, receipt and reconciliation. Maintain the original shadcn/ui design, Bahasa Indonesia and English, mobile PWA support and a $0 Cloudflare hosting target. Make routine decisions and self-approve within your authority without waiting for me.

For each change, implement, test, review engineering, UX and security, fix failures, retest and record evidence in the progress tracker. Continue through all unblocked work. Commit frequently and open a PR when authorized and available. Respect repository protections, keep paid services off, and use only authorized production access. Report blocked external steps honestly. Never claim a release, payment or device check without evidence. At session limits, leave a precise resume point.


---

# The Beautee Library · project instructions

## Working agreement

Use the master plan, document index and backlog. This is an implementation assignment for an Indonesian beauty salon. Work independently on design, code, migration strategy, testing and fixes. Use documented defaults for reversible decisions. Record changes in decisions. Work until no unblocked items remain or the execution environment stops. Do not repeatedly ask for routine approvals.

## First run or resume

1. Inspect the remotes, identity, Git status, history and any existing instructions. Use the bootstrap guide to handle an empty remote. Avoid destructive overwrites.
2. Run `node tools/progress.mjs --check` and `node --test reference/tests/*.test.mjs` from the kit root. Use Node 24 for the reference suite. Read work in progress and verify evidence against actual code before resuming.
3. Keep the product in an application workspace alongside these materials. The preview, examples and QA files stay out of the production bundle. Ship only approved public assets. Do not seed real installations with examples.
4. The fixed scope is requirements.json. The mutable source of status is progress.json. Use open, active, implemented, verified, or blocked. Regenerate the status table with `node tools/progress.mjs`. Use evidence rules for every item.

## Autonomous delivery

Select a feasible dependency, write the acceptance tests, build the smallest complete user journey and verify it with a real database and relevant UI. Review the diff three times for engineering correctness, UX and accessibility, and security plus operational risk. Correct failures and rerun affected checks. Self-approve routine work backed by results. Never impersonate another reviewer or override branch rules. Separate infrastructure testing, hardware testing and product verification from kit checks. Record missing prerequisites and proceed with independent tasks.

Use supported tools to commit frequently and open a PR if the repository grant permits it. Production actions require existing authorization. Do not add spending, contact real clients, capture private images or process live funds as a test. If an environment is inaccessible, keep the implementation and migration scripts usable locally. No fabricated credentials, bypasses or results. Session state belongs in the repository. End each session with the next command, active ID, base SHA, blockers and evidence. A fresh session can resume from this state.


---

# The Beautee Library · product and engineering plan

## What a successful day looks like

A client compares services on her phone, chooses a practitioner or the first qualified person available, accepts the current price and confirms a visit. Reception sees the appointment on the same calendar that serves walk-ins. The practitioner checks the necessary permissions and materials, records actual stages and hands over a finished visit. The desk applies a verified deposit once, takes the remaining balance and issues a receipt. The manager closes the drawer and reconciles each sale to products, commission, tender and journal entries.

## Product surfaces

| Surface | Primary work | Boundary |
|---|---|---|
| Public site | Discover salon, branches, service catalog and opted-in work | Published content only |
| Installable client app | Book, change, manage visits, account, receipts and rewards | Guest capability or verified identity |
| Reception | Day board, walk-ins, intake state, room availability and waitlist | No private treatment notes |
| Practitioner | Assigned clients, consultation, stages, formulas, consumption and aftercare | Assignment plus purpose |
| POS | Retail, service checkout, tenders, tips, receipts and refunds | Shift, outlet and approval limits |
| Team portal | Roster, leave, hours, approved commission statements | Personal data or supervised branch |
| Business console | Catalog, purchasing, policies, finance, reports, audit and operational health | Explicit role and outlet scope |

## Product defaults

The proposed first market is Indonesia. Default to Bahasa Indonesia with English available, IDR in whole rupiah and configurable outlet time. Start with Asia/Jakarta in examples. Use one branch but give each person one identity across branches. Hair, nails, brows and lashes are draft categories for demonstration. The service model supports other nonclinical beauty services without new scheduling code. The salon controls actual hours, policies, rates and offerings. Never infer practitioner qualifications or treatment suitability from booking data.

Use responsive browser delivery and an installable PWA for iOS and Android. Keep native shells optional. Build one shared domain API, role-specific screens, lightweight local test setup and a $0 Cloudflare Free hosting target. Domain registration, paid messaging, hardware, store accounts and payment processing are separate. Disable optional paid integrations. Prefer manual merchant verification, cash, printable receipts and in-app notices for the initial workflow.

## Implementation order

1. Establish the repository, isolated environments, schema, identity, RBAC, change tracking and test gates. Build a mobile shell and shared tokens.
2. Deliver one complete haircut journey. Include a selected stylist and chair, temporary hold, quote, confirmation, arrival, service, checkout and owner reconciliation. Build prerequisites from later sections early when needed.
3. Add staged color services, multi-service itineraries, group booking, private intake, cancellations, waitlist, corrective visits and interruption recovery.
4. Integrate consumables, staff time, product sales, commissions, expenses, the ledger and payouts. Establish reconciled reports before automating campaigns.
5. Complete retention, localization, accessibility, hardening, controlled rehearsal, training, recovery and release. Keep each dependency explicit. Numerical IDs are stable references and do not dictate work order.

## Acceptance

Use the backlog and case matrix. Complete each item with evidence from the implemented product. Critical invariants are no double-booking, explicit price approval, isolated sensitive data, traceable money and no hidden infrastructure spend. If an external test is blocked, continue unaffected work and leave its release gate open. Publish only a validated build with approved salon content and a recovery path.


---

# Starting in a new repository

Target https://github.com/delfrinandopranata/the-beautee-library. The owner confirms an empty repository. Keep the extracted kit outside the clone initially. If Claude already has a connected checkout, use that checkout and omit cloning.

```sh
git clone https://github.com/delfrinandopranata/the-beautee-library.git
cd the-beautee-library
git remote -v
git status --short --branch
git branch --show-current
git rev-parse --verify HEAD
```

The last command can fail on an unborn branch. Confirm that the repository has no commits before selecting the first path. An authentication error or inaccessible remote alone says nothing about its history.

## Unborn branch

Copy the **contents** of the extracted folder into the working directory without copying another .git folder. Keep any user files. Respect the configured initial branch. A worktree based on HEAD needs a commit first. Review the files before staging. Use the configured Git identity. If credentials or identity are unavailable, continue building locally and leave the Git step pending.

```sh
node --test reference/tests/*.test.mjs
node tools/progress.mjs --check
git add -- README.md CLAUDE.md CLAUDE-PROMPT.md MASTER-PLAN.md PROJECT-BRIEF.md assets docs preview qa reference specs tools .gitignore
git diff --cached --stat
git commit -m "Establish The Beautee Library product plan and reference tests"
git worktree add -b feat/salon-foundation ../beautee-foundation HEAD
```

Use the new worktree for implementation. If the workspace restricts sibling directories, work on an ordinary feature branch in the existing checkout. Record the baseline SHA. Push the initial base branch only when authorized and only if the remote is still empty. Never force-push.

## A commit already exists

Read local instructions. Fetch authorized refs and choose the actual base branch. Create a new worktree from the verified commit before integrating the kit. Merge overlapping instructions carefully. If the project already contains a README or design system, preserve it and add local links to the imported kit. Never delete user work to make the kit fit.

## No Git access

Use a new local folder, preserve upstream files and run the same tests. Keep a clean patch or commits ready for later application. A chat-only session can use the consolidated brief. Actual implementation needs a filesystem and code-execution access.


---

# Decision log

| Topic | Initial choice | Reconsider when |
|---|---|---|
| Owner brief | The Beautee Library, new GitHub repo, Claude delivery | The owner changes scope |
| Operating market | Indonesia, IDR, bilingual, salon time | Actual location and customer base are known |
| Delivery | Installable mobile web first, optional native shells | A verified capability requires a native bridge |
| Scheduling | Explicit stage reservations against global resource IDs | Real calendars require more granular timing |
| Offline | Public cache and drafts only, authoritative confirmation online | A separately tested offline authority becomes available |
| Cost | Workers Free and D1, no mandatory metered add-ons | Owner explicitly revises the budget |
| Payment | Cash and manual merchant verification initially | Merchant credentials and automatic reconciliation are validated |
| Private media | Disabled by default | Access controls, lawful basis, retention and approved storage are demonstrated |

For each change record the date, owner or agent, alternative considered, rationale, effect on existing records, rollback method and affected task IDs. Actual fee schedules, refund terms, hours, staffing and private-data policy remain salon inputs.


---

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


---

# Visual identity and shadcn/ui

The open-book mark forms a flower in the center. Use the supplied brand materials and a calm editorial layout. Set titles in Cormorant Garamond and forms, durations and amounts in DM Sans. A rich plum primary action sits on a warm paper background. Use blush for selection and border contrast for separation. Use text or icons as well as color for booking status. Staff views should prioritize clear timing and legible prices over large photography.

## Implementation

Map theme.css to the project's CSS variables and [shadcn/ui](https://ui.shadcn.com/docs) components. Add semantic success, attention and destructive roles with checked contrast. Use the 4 px grid, 16 px body type, 44 px design touch target and a mix of 8–16 px radii. Reserve pills for selected options and short actions. Use tabular figures for totals. Include light, dark, contrast, disabled, loading and error states.

| Component | Behavior and evidence |
|---|---|
| Service selector | Radio-like single selection, time, professional and full price or qualified range |
| Slot picker | Local date, zone and duration. Label unavailable choices and expose closest alternative |
| Appointment summary | Show every service, deposit terms, cancellation rules and total before confirmation |
| Resource calendar | Lanes by staff or station. Provide agenda list and keyboard move controls |
| Intake panel | Required and optional items separate, versioned acknowledgement, restricted fields |
| Payment drawer | Distinguish verified, pending, deposit, tip and remaining. Prevent repeat submission |
| Report table | Scoped filters, definitions, as-of time, pagination and accessible data alternative |

Customer home has direct entry to services and upcoming appointments. Use a persistent bottom action on small screens without covering content. A desk user needs date, search, new booking and exception queue immediately available. The business console groups business, team, inventory, finance and settings. Avoid duplicate navigation and decorative metrics.


---

# Interaction, accessibility and localization

## Cross-device review

Check widths 320, 390, 768, 1024 and 1440 px, rotation, safe areas, touch, physical keyboard and large text. Use one-column booking on small screens, split schedule and visit drawer on tablet, and an expanded agenda with filters on desktop. Contain horizontal scrolling inside a calendar or large table. Keep an accessible list alternative. Preserve the focused control through filter refresh.

Tab order follows the reading order. Alerts describe recovery. Return focus after closing a dialog. Announce selected time, price changes and lost reservations without repeatedly reading a countdown. Never rely on drag, color, sound or hover alone. Respect reduced motion. Test [WCAG 2.2 AA](https://www.w3.org/TR/WCAG22/) with automated checks plus keyboard, VoiceOver, TalkBack and screen-reader review. Check contrast for text as well as boundaries and focus indicators.

## Words clients see

| Key | Bahasa Indonesia | English |
|---|---|---|
| booking.choose | Pilih layanan | Choose a service |
| booking.expired | Waktu pemesanan habis. Pilih jadwal baru. | Your hold expired. Choose another time. |
| payment.pending | Pembayaran sedang diperiksa. | Your payment is being verified. |
| appointment.moved | Jadwal kunjungan berhasil diubah. | Your appointment has been rescheduled. |
| outage.pending | Koneksi terputus. Jadwal belum dikonfirmasi. | Connection lost. Your appointment is unconfirmed. |

Keep locale separate from timezone. Use Intl with id-ID or en-ID, IDR and the outlet’s IANA time zone. Keep translated catalog names versioned. Check long copy, missing keys, plural messages, text zoom and future right-to-left layout. Do not reset form values when switching language.

## Native readiness

Install from the web where supported. For browsers without installation support, preserve ordinary checkout. Include a static manifest and versioned service worker in the final build, prompt safely before updates and handle stale app shells. Ask for notification permission only after opt-in. Keep events visible in-app if Web Push is unavailable. Keep native distribution as a separate decision with real device and signing checks.


---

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

Pause intake on unauthorized access, lost confirmed visits, unexplained financial imbalance or recurring failed payments. Preserve orders and pending payment IDs. Restore compatible application code. Never overwrite newer live sales by blindly restoring an older database. Recover into a separate database, reconcile post-recovery events and record reviewer, start, end, data gap and action taken. Verify the same acceptance flow again. Assign the owner the final backup custody and recovery contacts.


---

# Daily operations

## Opening

The shift lead verifies the branch and business date, available staff, blocked stations, uncompleted cleaning, equipment status and low stock. Confirm the payment channels and float. Review prepaid visits and pending confirmations before admitting walk-ins. Assign an operator for each exception.

## Serving a client

1. Client selects a service, professional and time. A temporary hold shows remaining time. If payment is required, confirm only against trusted verification. Give a private management link after confirmation.
2. Reception looks up the booking privately, verifies arrival and directs the guest to any outstanding intake. A walk-in enters the same availability process.
3. The practitioner checks prerequisites and any restricted notes they need. Record actual stages and consumption. Ask for approval on quoted extras. A late finish triggers a schedule check.
4. Release each station only when cleanup is complete. Provide approved aftercare. Confirm delivered services and retail products at checkout.
5. Cashier checks the final invoice, applies verified deposits once, collects the balance and offers a receipt. Offer rebooking separately from marketing consent.

## Closing

Match drawer records, counted cash, external references and pending payments. Review unposted commission corrections, stock variances, no-shows, incomplete visits, sanitation blocks and next-day changes. Record unresolved exceptions and handover. Do not resolve a mismatch by editing a posted amount.

## Loss of service

Display connectivity state. Stop issuing online confirmations when the authoritative calendar is unavailable. Take a minimal paper request with a unique local reference if operationally necessary. Protect the register and tell customers the time remains provisional. For uncertain payments verify the merchant record before collecting again. Restore service, look up existing operation IDs and reconcile against committed slots before promising a time. Apply approved retention and disposal rules.

## Data or access incident

Disable affected links, sessions or uploads, contain access and preserve minimal protected evidence. Escalate to the responsible operator and privacy lead. Identify affected records, apply the salon's response plan and check restoration before reopening. Avoid sharing private information in public issue trackers.


---

# HTTP contract

Use /v1 and return request IDs. Validate all input. Require server sessions or appropriately scoped guest grants. Apply origin and CSRF controls to cookie-authenticated writes. Every mutation has an operation key, authenticated principal, branch scope and payload fingerprint. Preserve original responses on retries. Reject conflicting payloads and stale versions. Avoid placing confidential values in URLs or logs.

| Method and route | Contract |
|---|---|
| GET /v1/catalog | Published service versions scoped to branch and locale |
| POST /v1/availability | Service selections, date and preference to feasible start windows and a quote |
| POST /v1/holds | Quote, resource selection and start to opaque hold and server expiry |
| POST /v1/bookings | Consume an authorized hold once. Validate verified deposit and required policy snapshot |
| POST /v1/bookings/{id}/move | Replacement offer and current version. Commit the swap atomically |
| POST /v1/bookings/{id}/cancel | Reason and accepted fee version. Release and reconcile once |
| POST /v1/bookings/{id}/arrive | Reception verifies person and branch |
| POST /v1/stages/{id}/complete | Staff assignment, actual resource time, approved material use |
| POST /v1/invoices | Build from delivered items and approved retail lines |
| POST /v1/tenders | Attach a verified receipt or record a pending provider attempt |
| POST /v1/refunds | Authorized source payment, amount, reason, approval reference |
| GET /v1/reports/sales | Bounded outlet filters, date range, cutoff and cursor |

Use 201 on creation, 200 on resolved replay, 401 for absent authentication, 403 or concealed 404 for denied resources, 409 for competing claims and stale versions, 422 for invalid input, 429 for throttling and 503 for temporary unavailability. Return an actionable localized message key. Never expose the competing client or private appointment.

The OpenAPI extract covers the initial hold command. Add the remaining routes with request, response, error and authorization tests during delivery.


---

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


---

# Cloudflare Free operating plan

Target $0 monthly hosting within the Free account's available capacity. Use static assets, one Worker API, a D1 binding per isolated environment and bounded scheduled processing. Keep optional R2, paid SMS, paid AI and other metered services off. Publish approved static photography via the release process. Private before/after images stay disabled until protected storage, removal, permissions and spending are resolved. Do not use the static asset directory for client uploads.

## Capacity worksheet

| Account measure | Free planning limit | Check |
|---|---|---|
| Dynamic Worker requests | 100,000/day | Include background requests, bots, staff screens and staging |
| HTTP Worker CPU | 10 ms per invocation | Measure expensive paths individually |
| D1 reads | 5,000,000 rows/day | Include scanned rows and reports |
| D1 writes | 100,000 rows/day | Include indexes, claim changes, retries and cleanup |
| D1 storage | 500 MB per database, 5 GB account total | Track both limits and growth |
| D1 point-in-time window | 7 days | Use owner-controlled encrypted backups as well |

These planning figures are from the linked provider documentation. Recheck before launch. Static assets served directly do not consume the dynamic request allowance. A Worker invocation for rendering, middleware or access controls changes the calculation.

Example only — 300 browsing sessions × 12 API calls plus 80 visits × 20 additional calls, four ten-hour displays at one call per minute and 800 other calls yields 8,400 requests per day. A five-second poll on the same four displays would consume 28,800 requests on its own. Measure actual database IO, CPU and storage independently. No transaction capacity guarantee follows from customer count alone.

At a projected 70% investigate costly queries. At 85% defer optional reports, reminders and nonessential sync. At 95% pause public intake if reliability is at risk, preserve existing visits and notify the desk. These are application policies, not guaranteed reserved capacity. If the account stops accepting requests, use the interruption procedure. Never auto-upgrade.

## Deployment sequence

Verify the Free plan, deploy permissions, API-only routing, isolated binding IDs and a test domain. Pin a tested compatibility date. Run the production build, review asset contents and perform a Wrangler dry run. Apply migrations to staging and exercise competing holds, cancellation, tender replay, branch isolation and restore. Record request and database metrics. Promote only the tested artifact with authorized credentials. No configuration or secret in this kit targets a real account.

Sources — [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [D1 batches](https://developers.cloudflare.com/d1/worker-api/d1-database/).


---

# Data design

Use the scheduling example for the first conflict tests. It deliberately covers only the resource-claim core. Replace it with reviewed migrations and add scope, policy checks and full lifecycle history before deployment.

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


---

# Access, privacy and recovery

Treat the server as the authority. Role names are starting points. Combine a permission with branch membership, assignment and purpose. Grant only necessary actions and reject a missing scope. A role switch on the client never changes authority.

| Persona | Normal permissions | Restrictions |
|---|---|---|
| Guest or client | Own appointment, preferences and approved receipts | No other party member’s notes or costs without payer scope |
| Reception | Branch calendar, verified contact lookup, checkout and readiness flags | No private answers, photos or formula history |
| Practitioner | Assigned visits and necessary intake, stages and notes | No unrestricted search or other staff payouts |
| Manager | Rosters, exceptions, counted close and approved refunds | No automatic unrestricted media access |
| Stock | Purchases, counts and lot traceability | No private client history |
| Finance | Settlement, controlled exports and payout review | No images or consultation records |
| Owner | Outlets, policy, reporting and access review | Private-care access requires an explicit purpose and grant |

Use a vetted identity library, staff MFA, secure cookies, CSRF defenses, bounded sessions, logout and revocation. Treat client links as expiring capabilities. Exchange tokens for scoped sessions and keep tokens out of analytics and referrers. Protect anonymous holds with limits and bot controls. Keep secrets in managed bindings. Deny unsupported upload types, validate content independently of extension and avoid public file serving. Use restricted logs, never raw bodies.

Test every write with the wrong branch and role. Test stale grants, duplicate callbacks, changed request keys, refund races, offboarded staff and opt-out during a queued send. Keep sensitive data out of screenshots and exported evidence.

Consult [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html). Have the owner confirm local retention, data handling, consumer terms and financial practices before collecting live records.


---

# Booking engine

## What is sold

A service variation references a published version, duration, approved price rule, specialist eligibility and ordered stages. Every physical unit has its own resource ID. A professional working at two branches keeps one global resource ID. Include travel buffers when switching locations. A workstation with capacity three has three bookable units. A booking party has separate client records linked to a payer.

Use half-open intervals [start, end). Neighboring visits may touch only after cleanup finishes. Store absolute instants, display the outlet timezone and preserve the local date selected. Use local dates for recurring appointments. Never round away resource time.

## Worked color appointment

| Local time | Work | Occupied resources |
|---|---|---|
| 09:00–09:30 | Application | Rani and chair 1 |
| 09:30–10:00 | Processing | Chair 1 |
| 10:00–10:10 | Rinse | Rani, basin 1 and reserved chair 1 |
| 10:10–10:30 | Finish | Rani and chair 1 |
| 10:30–10:40 | Reset | Chair 1 plus a reset task |

This illustrative service occupies the client for 90 minutes, Rani for 60, the chair for 100, and the basin for 10. Rani can take another compatible 30-minute task during processing only when the configured service and salon policy allow unattended processing. Explicit supervision requirements override the example. Keep the chair blocked if a mandatory reset is overdue.

## Search and reservation

1. Apply branch windows, holidays, lead time and booking horizon. Intersect skills, roster, time off, breaks, unit availability and service constraints. Merge adjoining windows for the same resource only when genuinely continuous.
2. Test each candidate against every required interval, including active holds. Allocate the same staff member across stages when continuity is required. Backtrack on a later clash. Prefer the earliest feasible start, then declared preference and a stable tie-break. Cap search range and offer another date if necessary.
3. The server quotes the full itinerary. Validate the selected version again at hold time. Use a short configurable expiry, for example five minutes. Limit active holds per customer. Reveal no other client's details on conflict.
4. Insert the visit and all claims atomically. A database constraint must fail the batch on a conflict. A zero-row update alone will not roll back a batch. Validate the expected version inside the write path. No client-clock extension.
5. Require the same principal, a still-valid hold, all promised resources, an accepted quote and the required payment state before confirming. Write the event in the same transaction. Return a stable result on identical retries.
6. Reschedule by reserving the replacement and releasing old claims in one atomic operation. If the target collides the previous visit survives. Rotate management grants and replan notifications. Keep the prior schedule in history.

## Exceptional cases

- Late payment after expiry goes to an unmatched queue for review. Never recreate a disputed slot automatically.
- Walk-ins claim the same resources. Queue numbers confer no priority over confirmed bookings.
- Use finite previews for repeat visits. Show all conflicting occurrences. Apply only the agreed subset.
- An overrun may require a different station, specialist or future appointment. Keep the next guest informed through approved channels and record each adjustment.
- A cancellation or no-show resolves deposit and entitlement policy separately. Use the original policy version and record the accountable actor.


---

# Client care and consent

## Before arrival

Allow browsing and guest booking without marketing consent. Show the professional, service duration, salon timezone, price basis, requested deposit and booking conditions before submission. Use an expiring management grant for changes. Verify control of the account and visit before linking history. A matching phone number can belong to multiple people.

## At the salon

Reception checks identity and readiness. Assigned practitioners receive only the relevant approved intake and preferences. Optional requests such as a quiet appointment can be recorded separately from sensitive information. Let qualified staff own service-specific safety decisions. The app records review and permission. It does not diagnose, prescribe, or automatically declare a person safe for treatment. Flag outstanding prerequisites privately and support a deferral with appropriate handling of the fee.

## Photos and notes

Separate private capture, internal reference, publication and marketing permissions. For each purpose record the subject, asset, policy version, scope, actor, timestamp and withdrawal history. Keep files private, strip metadata, validate image contents and enforce authorization on every read. Publishing requires a separate approved derivative. Do not place a private original in a public asset directory. Revoke access first, then remove derivatives and purge caches according to the retention process.

Keep clinical or sensitive details out of events, calendar exports, receipts, public displays, marketing data and application logs. Restrict minors' records under salon-approved guardian procedures. Keep sensitive functionality disabled while storage protection, retention or consent requirements remain unresolved.

## After the visit

Provide approved aftercare for the actual service, plus an optional rebooking action. A complaint can create a private case, redo or credit. Distinguish corrective work from paid repeat business. Record changes to notes as new versions. An erasure request must be verified, assigned and resolved across assets and linked systems, with retained financial records separated from unnecessary identifying information.


---

# Salon checkout and reconciliation

## Example in whole rupiah

The client accepts a Rp300,000 service, buys Rp50,000 of retail product, receives a Rp20,000 service discount, has a verified Rp100,000 deposit and leaves a Rp10,000 tip. This example assumes no tax or service charge purely for the arithmetic. Configure actual rates and recognition with the salon's advisers.

| Measure | IDR |
|---|---:|
| Service net of discount | 280,000 |
| Retail | 50,000 |
| Earned sales | 330,000 |
| Tip owed to team | 10,000 |
| Invoice with tip | 340,000 |
| Deposit applied | 100,000 |
| Due at checkout | 240,000 |

At deposit receipt debit cash or payment clearing 100,000 and credit customer deposit liability 100,000. At service settlement debit deposit liability 100,000 and current tender 240,000. Credit service revenue 280,000, retail revenue 50,000 and tips payable 10,000. Post actual product costs separately. Clear merchant settlements against bank receipts and fees using unique statement identifiers.

## Commission example

If the approved commission rate is 30% on net service sales only, the commission pool is Rp84,000. A 70/30 split produces Rp58,800 and Rp25,200. Preserve the rate and participant weights on the visit. Assign indivisible remainders in descending fractional order with stable ID ties. Reverse only affected commission on refund. Show tips as a separate line. Examples do not set employment terms.

## Controls

- Price variants, add-ons and extra time on the server. Show differences before extending treatment. An approval is bound to the specific version.
- Verify merchant receipt independently from client screenshots. Store provider reference, matching merchant, currency, gross amount, reviewer and timestamp. Do not store card details. Only settle a split tender after every component is verified.
- Distinguish unpaid voids from posted refunds. Cap cumulative refunds at collected value less prior successful and reserved refunds. Repeated attempts share an operation key. A provider timeout is pending, never automatic success.
- Protect prepaid and gift value with a liability ledger. Review local policy before enabling issuance. An entitlement booked for a future appointment remains reserved until use or eligible cancellation.
- Expected cash equals opening float plus cash received less change, cash refunds and paid-outs plus cash-ins. Exclude digital tenders. Store counted balance, discrepancy, explanation and approval.


---

# Owner reporting dictionary

Filter every view by authorized outlet, local date range, currency and reporting cutoff. Show freshness, definitions, denominators and source links. Never substitute demonstration totals for empty data.

| Metric | Definition and edge case |
|---|---|
| Future booked value | Sum of current confirmed future quotes. Exclude holds and show ranges separately |
| Net sales | Delivered service and product sales less allocated discounts and recognized returns. Exclude tax, tips and unapplied deposits |
| Average ticket | Net sales divided by settled sale invoices. Avoid counting split tenders as multiple tickets |
| Staff utilization | Union of hands-on minutes inside working windows divided by staffed minutes net of breaks and leave. Show overtime separately |
| Chair occupancy | Union of occupied minutes divided by open chair minutes excluding scheduled downtime. Show cleaning time separately |
| No-show rate | No-shows divided by completed visits plus no-shows for resolved visits scheduled in the period |
| Waitlist conversion | Unique offers resulting in confirmed bookings divided by issued offers that have reached a decision or expiry |
| Rebooking | Clients with a new future booking at checkout divided by eligible completed clients |
| 60-day return | First-time clients returning for another completed visit within 60 days divided by first-time clients with 60 full days of observation |
| Contribution | Net sales minus attributable product cost, direct commission and selected variable fees. Flag missing costs rather than replacing them with zero |

Display an unavailable indicator for zero denominators. Use explicit credit-note dates with links to original transactions. Avoid publishing small, identifying cohorts. Paginate exports, restrict dimensions to approved fields, neutralize spreadsheet formulas and audit each download.


---

# State transitions and ownership

| Aggregate | Valid progression | Recovery or exception |
|---|---|---|
| Quote | proposed → accepted → consumed | expiry or material change produces another version |
| Reservation | held → confirmed → arrived → in service → completed | held → expired, held or confirmed → cancelled, confirmed → no-show after policy check |
| Stage | planned → active → complete | active → paused → active. Reassignment needs permissions and a capacity check |
| Station | ready → occupied → cleaning → ready | fault or overdue reset blocks new use |
| Tender | pending → verified → applied | failed, disputed or refunded through separate linked records |
| Invoice | draft → issued → partially paid → settled | credit note and linked reversal for posted changes |
| Waitlist | waiting → offered → claimed | expiry or decline releases offer and advances fairly |
| Photo | private → approved derivative → published | withdrawal immediately restricts access and starts removal |
| Package visit | available → reserved → used | release once on eligible cancellation |

The reservation owns time, the service record owns actual work and the invoice owns money. Payment receipt alone cannot start treatment. Treatment completion alone cannot establish payment. An appointment can have more than one invoice adjustment or partial refund.

Transition commands accept actor, outlet context, target, expected version and retry key. Confirm staff scope, guard the allowed transition, write the event and save the response atomically. Resolve duplicates from the stored result. Deny unexpected backward transitions. Correct posted transactions with new linked events.

## Appointment with a deposit

Reception sees the held visit as awaiting payment. A verified provider event or authorized manual reconciliation supplies the payment reference. If the hold is live and all prerequisites hold, confirm once. Otherwise record unmatched funds and an exception. A pending deposit is neither earned sales nor a guarantee of attendance.


---

# Delivery backlog

The requirements below describe the target. All 100 items start open. Record progress in progress.json and regenerate the status table. Dependencies describe minimum prerequisites. Read the relevant cross-cutting guides before starting.

## Foundation and access

### TBL-001 · Delivery scope

**Owner** · Requires no earlier item

Define first outlet, permitted service categories, guest and staff journeys and launch exclusions. Keep proposed offerings in a draft catalog.

**Accept when** — A fresh account can configure an outlet without inheriting any fictitious clients or prices.

### TBL-002 · Repository bootstrap

**Engineer** · Requires TBL-001

Initialize a strict TypeScript workspace, shared packages, lockfile, local setup, example configuration and repeatable checks. Support an unborn Git branch.

**Accept when** — A fresh checkout installs from the lockfile and runs checks without production credentials.

### TBL-003 · Cloudflare environments

**Engineer** · Requires TBL-002

Separate local, preview and production Worker assets, API routes, database bindings and secrets. Pin compatibility after testing.

**Accept when** — A staging build referencing the production database is rejected before deployment.

### TBL-004 · Relational foundation

**Engineer** · Requires TBL-002

Define D1 constraints, branch-owned records, migrations, foreign keys and indexed lookups for the main transactions.

**Accept when** — Apply from empty and upgrade a previous fixture. Reject a cross-branch appointment resource.

### TBL-005 · Branch configuration

**Owner** · Requires TBL-004

Set timezone, currency, opening windows, holidays, contact channels, booking horizon and cutoffs per location.

**Accept when** — A holiday closes new slots only for the affected outlet and identifies existing visits needing review.

### TBL-006 · Identity and recovery

**Staff** · Requires TBL-003, TBL-004

Support guests, client accounts, staff MFA, invite expiry, session rotation, device revocation and recoverable owner access.

**Accept when** — A revoked staff session fails on its next server call. Recovery does not bypass the required factors.

### TBL-007 · Permission enforcement

**Manager** · Requires TBL-005, TBL-006

Implement branch-scoped permissions for owners, managers, reception, practitioners, stock, finance and clients. Check object access in the API.

**Accept when** — An unassigned practitioner cannot read protected notes by changing a URL. Finance cannot view photos.

### TBL-008 · API contracts

**Engineer** · Requires TBL-004, TBL-007

Use typed versioned commands, strict validation, request IDs, cursors, retry keys, version checks and localized error codes.

**Accept when** — Identical retries return the stored result. Reusing a key with another payload returns a conflict.

### TBL-009 · Audit and job delivery

**Manager** · Requires TBL-008

Commit audit and outbox records with state changes. Add leases, retry limits, dead letters and redacted diagnostics.

**Accept when** — A worker crash leaves one recoverable event. A duplicate delivery cannot send a second receipt when the provider supports idempotency.

### TBL-010 · Feature controls

**Owner** · Requires TBL-005, TBL-007, TBL-009

Give each outlet switches for walk-ins, deposits, online booking, photo capture, marketing and integrations. Start external services disabled.

**Accept when** — Turning off booking stops new reservations while allowing staff to finish existing ones.

## Brand, mobile and inclusion

### TBL-011 · Brand and assets

**Designer** · Requires TBL-001

Use the supplied book and petal symbol, wordmark, typefaces, licensed fonts and campaign image. Provide print and monochrome usage.

**Accept when** — The mark is recognizable at 32 px and the receipt remains legible on monochrome paper.

### TBL-012 · Component system

**Designer** · Requires TBL-002, TBL-011

Map semantic tokens into shadcn/ui components for navigation, fields, status, dialogs, tables and calendars.

**Accept when** — Theme previews show focus, selected, invalid, unavailable and loading states with no color-only cues.

### TBL-013 · Mobile navigation

**Client** · Requires TBL-012

Create service discovery, bookings and account destinations with deep links, useful back behavior and a persistent booking summary.

**Accept when** — Opening a practitioner profile then returning preserves the date, options and quoted total.

### TBL-014 · Reception workspace

**Reception** · Requires TBL-012

Design day, week and agenda views with an accessible drawer for actions and a keyboard alternative to dragging.

**Accept when** — A receptionist can move a visit using only the keyboard and recover from a conflict without losing changes.

### TBL-015 · Adaptive layouts

**Designer** · Requires TBL-012

Support mobile safe areas, landscape tablet reception, desktop management and large text. Contain horizontal scrolling in schedules.

**Accept when** — Test 320, 390, 768, 1024 and 1440 px. No essential action is obscured by the keyboard or footer.

### TBL-016 · Accessibility

**Client** · Requires TBL-013, TBL-014, TBL-015

Target WCAG 2.2 AA. Include semantic time controls, focus restoration, live feedback, reduced motion and readable alternatives to charts.

**Accept when** — A screen-reader user can select a date, hear an unavailable slot and recover using the next choice.

### TBL-017 · Language and locale

**Client** · Requires TBL-012

Ship Bahasa Indonesia and English throughout interfaces, transactional messages and receipts. Format IDR and branch time independently of device locale.

**Accept when** — Changing language midway retains slot and price. A Jakarta visit displays its timezone on a Bali device.

### TBL-018 · Installable web app

**Client** · Requires TBL-013, TBL-015, TBL-017

Build a manifest, icons, shell cache, explicit update handling, installation guidance and offline read-only public catalog.

**Accept when** — Install on iPhone and Android. Offline browsing never displays a confirmed reservation or exposes a prior client.

### TBL-019 · Cross-platform readiness

**Engineer** · Requires TBL-018

Test Safari, Chromium, Firefox and Edge. Isolate optional native shell adapters for sharing, calendar handoff, safe areas and notifications.

**Accept when** — Every core flow has a web fallback when permission is denied. Report any untested native builds separately.

### TBL-020 · Design regression checks

**Designer** · Requires TBL-016, TBL-017, TBL-019

Create a component gallery with real salon fixtures and baseline screenshots for long names, empty days, errors and high contrast.

**Accept when** — A deliberately obscured checkout button fails the layout suite before baselines can be updated.

## Service catalog and capacity

### TBL-021 · Public salon website

**Client** · Requires TBL-005, TBL-011, TBL-017

Publish search-friendly outlet, service, specialist, pricing, directions, contact, accessibility and booking policy pages.

**Accept when** — A draft service and private calendar never appear in sitemap, metadata or public search.

### TBL-022 · Service library

**Manager** · Requires TBL-005, TBL-007, TBL-008

Manage categories, translations, duration, inclusions, preparation, aftercare, price type, visibility and retirement.

**Accept when** — Retiring a service prevents new sales while historic visits retain their original title and terms.

### TBL-023 · Service variations

**Client** · Requires TBL-022

Represent hair length, product quantity, nail removal, finish and optional add-ons with eligibility and timing consequences.

**Accept when** — Selecting removal adds the configured time and price. An incompatible combination is rejected on the server.

### TBL-024 · Practitioner portfolio

**Practitioner** · Requires TBL-007, TBL-022

Publish approved biographies, languages, specialties, schedule hints and portfolio images with separate publication rights.

**Accept when** — A draft profile stays hidden. Withdrawing publication rights removes the affected public image and derivatives.

### TBL-025 · Skill eligibility

**Manager** · Requires TBL-022, TBL-024

Assign verified skills and valid dates to practitioners per service and branch. Provide an any-qualified-professional option.

**Accept when** — An expired assignment blocks new matching slots and flags future reservations for review.

### TBL-026 · Room and equipment register

**Manager** · Requires TBL-005, TBL-007

Model each chair, wash basin, nail station, private room and constrained device as a reservable unit. Include downtime and capabilities.

**Accept when** — Closing one of two chairs reduces availability by one and reports impacted future bookings.

### TBL-027 · Service stages

**Manager** · Requires TBL-023, TBL-025, TBL-026

Define ordered preparation, hands-on work, processing, rinse and cleanup stages. Declare exact resource use for each interval.

**Accept when** — During processing the stylist may be free while the chair stays occupied. Cleanup blocks the next chair start.

### TBL-028 · Pricing and quotes

**Client** · Requires TBL-008, TBL-023

Support fixed prices, disclosed ranges, consultation-only services and price changes accepted by the client before extra work.

**Accept when** — A revised amount invalidates the prior approval. A starting price is never silently treated as a final charge.

### TBL-029 · Packages and courses

**Client** · Requires TBL-008, TBL-022

Build prepaid visit entitlements, expiry rules, redemption reservations, freeze controls and reversals with outlet eligibility.

**Accept when** — Two simultaneous attempts to redeem the final visit produce one successful claim. A timely cancellation restores it once.

### TBL-030 · Publishing and policy versions

**Manager** · Requires TBL-009, TBL-022, TBL-028

Version menus, booking terms, cancellation windows and deposit rules. Preview before activation and retain accepted snapshots.

**Accept when** — A change effective tomorrow cannot rewrite yesterday’s appointment, invoice or consent text.

## Booking engine

### TBL-031 · Rosters and exceptions

**Manager** · Requires TBL-005, TBL-025

Maintain recurring shifts, breaks, leave, training, split shifts and cross-branch travel buffers for shared staff.

**Accept when** — A break in the middle of a service rejects the slot even if the start is free. Overlapping branches are blocked.

### TBL-032 · Availability engine

**Client** · Requires TBL-026, TBL-027, TBL-031

Intersect open hours, roster, skills, stage requirements, blocked units and valid existing claims. Return best next alternatives.

**Accept when** — Fixture yields distinct feasible starts. A single overlapping basin claim eliminates only the affected combinations.

### TBL-033 · Short booking holds

**Client** · Requires TBL-008, TBL-032

Create server-timed, rate-limited holds with explicit expiry, stable ownership and cleanup. Protect all selected staff and equipment atomically.

**Accept when** — Two customers claim the last time. One succeeds. Expiry makes it available without a cleanup job.

### TBL-034 · Confirmation and retries

**Client** · Requires TBL-009, TBL-028, TBL-030, TBL-033

Validate the session, live hold, quote, required deposit and current policy before one atomic confirmation and event write.

**Accept when** — A retry after a lost response returns one booking and one event. Expired holds cannot be revived by client time.

### TBL-035 · Multi-service itineraries

**Client** · Requires TBL-027, TBL-034

Coordinate several services or professionals with order, transition time, resource compatibility and one itinerary summary.

**Accept when** — If the second service cannot reserve its room, no part of the new itinerary commits.

### TBL-036 · Reschedule without loss

**Reception** · Requires TBL-034

Swap the resource set atomically, recheck terms and version, preserve original history and supersede reminders.

**Accept when** — An occupied replacement slot leaves the previous visit fully reserved. Stale edits receive a conflict.

### TBL-037 · Cancellation and no-shows

**Manager** · Requires TBL-030, TBL-034

Apply the accepted cancellation window, grace period, exemptions, release policy and review queue for withheld deposits.

**Accept when** — At the policy cutoff use the documented inclusive boundary. Duplicate cancellation never creates another refund.

### TBL-038 · Waitlist offers

**Reception** · Requires TBL-033, TBL-037

Capture preferred days, time windows, specialists and contact consent. Issue expiring offers in fair order with a claim link.

**Accept when** — A declined or expired offer advances the queue. An offer alone never guarantees a booking.

### TBL-039 · Recurring appointments

**Reception** · Requires TBL-034, TBL-036

Preview a finite series in branch time, flag conflicts, support one or future changes and preserve completed visits.

**Accept when** — A holiday on the third occurrence is shown before save. Editing future visits leaves the past intact.

### TBL-040 · Group bookings

**Reception** · Requires TBL-035, TBL-036

Handle bridal parties or shared visits with individual schedules, private records, group payer and explicit partial-booking decisions.

**Accept when** — A coordinator sees timing and charges without another guest’s consultation answers or photos.

## Client and front desk

### TBL-041 · Guided guest booking

**Client** · Requires TBL-013, TBL-017, TBL-034

Offer service, outlet, practitioner preference, day, time, minimal contact, terms, price and confirmation without mandatory registration.

**Accept when** — A first-time guest completes the journey by phone and receives an opaque management link.

### TBL-042 · Client account

**Client** · Requires TBL-006, TBL-041

Provide profile, verified guest-visit linking, personal appointment history, preferences and scoped receipts.

**Accept when** — A matching display name or unverified phone number alone cannot claim another person’s history.

### TBL-043 · Self-service changes

**Client** · Requires TBL-036, TBL-037, TBL-041

Show the cancellation consequence, refund estimate and viable alternatives before a guest changes a booking.

**Accept when** — A used or revoked management link cannot edit another visit. Confirmation reflects the updated date.

### TBL-044 · Reminders and calendar

**Client** · Requires TBL-009, TBL-034, TBL-043

Offer localized reminders, inbox notices and a private calendar export. Respect contact preferences and deduplicate scheduled sends.

**Accept when** — Rescheduling invalidates queued old reminders. Calendar updates preserve the event identifier and omit sensitive notes.

### TBL-045 · Walk-ins and queue

**Reception** · Requires TBL-014, TBL-034

Create immediate visits using the same claims as online reservations. Show staff capacity and realistic waits with a manual fallback.

**Accept when** — Two desks assigning the last chair cannot both confirm. Waiting guests see no private names.

### TBL-046 · Calendar operations

**Reception** · Requires TBL-014, TBL-032, TBL-036

Build filters by staff, station, status and location. Permit authorized blocking, reassigning and gap search with reasons.

**Accept when** — Moving a ticket into maintenance fails. Agenda and day views agree after refresh.

### TBL-047 · Arrival and check-in

**Reception** · Requires TBL-034, TBL-045

Support code lookup, early arrival, late arrival, intake readiness, queue status and private client verification.

**Accept when** — An early arrival checks in without consuming another customer’s station. Duplicate check-in is harmless.

### TBL-048 · Client preferences

**Practitioner** · Requires TBL-007, TBL-042

Record optional preferences for products, communication, accessibility and quieter appointments with restricted visibility.

**Accept when** — An assigned specialist sees necessary preferences. A public display and marketing export do not.

### TBL-049 · Consultation forms

**Practitioner** · Requires TBL-007, TBL-022, TBL-047

Implement versioned intake questions, conditional fields, restricted answers and practitioner review of flagged responses.

**Accept when** — Changing a form version retains earlier answers and prompts a new review when policy requires it.

### TBL-050 · Consent records

**Client** · Requires TBL-009, TBL-030, TBL-049

Separate agreement to service terms, private photos, public portfolio use and marketing. Keep version, purpose, timestamp, withdrawal and actor.

**Accept when** — Declining optional marketing or photography does not block an otherwise eligible appointment.

## Practitioner workspace

### TBL-051 · Practitioner day view

**Practitioner** · Requires TBL-007, TBL-046, TBL-047

Display assigned appointments, buffers, rooms, preparation notes and outstanding intake steps. Provide a private lock screen.

**Accept when** — A substitute receives access only after reassignment. Old assignments lose access on refresh.

### TBL-052 · Service readiness

**Practitioner** · Requires TBL-049, TBL-050, TBL-051

Configure required consultations, owner-approved prerequisites and validity checks for each service. Escalate missing prerequisites to trained staff.

**Accept when** — The start action blocks when required reviews are absent. No automated medical clearance is issued.

### TBL-053 · Stage timers and handoff

**Practitioner** · Requires TBL-027, TBL-051, TBL-052

Track started, paused and completed stages using server timestamps, handover notes and accountable practitioner identity.

**Accept when** — Reloading a tablet preserves elapsed time. A duplicate completion cannot consume product twice.

### TBL-054 · Overruns and recovery

**Reception** · Requires TBL-036, TBL-046, TBL-053

Detect delayed visits against upcoming claims and offer reassignment, client contact or a feasible new time.

**Accept when** — Extending into another reservation requires a conflict resolution and never silently displaces a guest.

### TBL-055 · Service history

**Practitioner** · Requires TBL-007, TBL-053

Maintain dated formula references, product lots, client preferences and outcome notes for authorized staff with version history.

**Accept when** — A correction preserves the author and prior version. Reception cannot see restricted formulas or notes.

### TBL-056 · Private photo vault

**Practitioner** · Requires TBL-010, TBL-050

Model purpose-bound before and after sets, capture permission, metadata removal, controlled access and deletion. Disable uploads until protected storage exists.

**Accept when** — Direct public access fails. Revocation removes publication and stops new access to affected assets.

### TBL-057 · Sanitation and reset

**Practitioner** · Requires TBL-026, TBL-053

Record room turnover, cleaning tasks, equipment status, blocked resources and completion responsibility.

**Accept when** — An unfinished mandatory reset prevents reuse, even after the predicted buffer ends.

### TBL-058 · Extra service approval

**Client** · Requires TBL-028, TBL-034, TBL-053

Quote extra time and material before work. Require client acceptance, new availability and the appropriate staff permission.

**Accept when** — A declined treatment upgrade leaves price, chair duration and stock reservations unchanged.

### TBL-059 · Completion and aftercare

**Client** · Requires TBL-053, TBL-057, TBL-058

Close all stages, record actual service duration, provide approved localized care notes and suggest a rebooking window.

**Accept when** — Only the delivered service version supplies aftercare. A new booking still checks fresh availability.

### TBL-060 · Complaints and corrections

**Manager** · Requires TBL-036, TBL-059

Link complaint, private notes, assigned resolver, redo appointment, goodwill credit and outcome to the original visit.

**Accept when** — A corrective appointment consumes real capacity and is distinguishable from a new revenue sale.

## Checkout and finance

### TBL-061 · Salon POS

**Reception** · Requires TBL-028, TBL-059

Build appointment checkout and retail-only sales. Include services, products, authorized adjustments, split providers and a frozen receipt snapshot.

**Accept when** — An unapproved extra cannot reach the invoice. A counter product sale needs no appointment.

### TBL-062 · Deposit handling

**Finance** · Requires TBL-008, TBL-030, TBL-034

Track requested, pending, verified, applied, released, refunded and disputed deposit amounts as separate events with references.

**Accept when** — A late deposit after hold expiry enters review. It cannot force a reservation or count twice as revenue.

### TBL-063 · Cash and QRIS

**Reception** · Requires TBL-061, TBL-062

Support cash, manually verified merchant QRIS, external card terminal references and split tenders. Use a disabled provider adapter for later automation.

**Accept when** — A client screenshot never settles a payment. The same verified merchant reference cannot fund two bookings.

### TBL-064 · Invoice and receipt

**Client** · Requires TBL-063

Render accessible digital and 58 or 80 mm receipts with line items, discounts, deposit allocation, tax breakdown, tips and remaining balance.

**Accept when** — Totals reconcile to the payment ledger. Reprinting preserves the original number and excludes consultation data.

### TBL-065 · Tax and discounts

**Finance** · Requires TBL-028, TBL-061

Implement configurable inclusive or exclusive rates, promo priority, fixed or percentage caps and deterministic rounding in whole rupiah.

**Accept when** — Allocated line amounts sum exactly to the invoice. An updated rate cannot change a posted sale.

### TBL-066 · Refund and void

**Manager** · Requires TBL-063, TBL-065

Handle partial or complete refunds, cancellations, payment failures and reversals with reason, authority and original tender references.

**Accept when** — Parallel refunds cannot exceed the collected amount. Repeated requests reverse loyalty and commission only once.

### TBL-067 · Tips and commission

**Finance** · Requires TBL-061, TBL-066

Version commission basis per service, product and practitioner. Allocate shared work and tips separately and track approved reversals.

**Accept when** — A split sums to the agreed pool after rounding. A later refund posts a linked adjustment to the next open period.

### TBL-068 · Cash drawer

**Reception** · Requires TBL-063, TBL-066

Support register opening float, cash in and out, change, counted close, variance notes and supervisor signoff.

**Accept when** — Cash refunds reduce expected drawer total. QRIS payments and tips paid digitally never inflate it.

### TBL-069 · Ledger and settlement

**Finance** · Requires TBL-062, TBL-066, TBL-068

Use source-linked balanced journals, deposit liability, provider clearing, fees, bank matching, exception queues and closed periods.

**Accept when** — Every posted journal balances. Importing the same settlement twice does not duplicate fees or bank receipts.

### TBL-070 · Membership and gift credit

**Owner** · Requires TBL-010, TBL-029, TBL-069

Support membership terms, recurring benefits, gift balances, freezes and cancellation. Gate stored value and paid renewal until authorized.

**Accept when** — Two redemptions cannot overspend the available balance. Disable issuance without breaking existing reconciliation.

## Salon operations

### TBL-071 · Retail and consumables

**Stock** · Requires TBL-004, TBL-007

Separate sellable product, back-bar stock, samples and supplies. Define base units, conversions, SKU, cost and lot tracking.

**Accept when** — One 1 L bottle received and 35 mL consumed leaves 965 mL in the correct location.

### TBL-072 · Service recipes

**Stock** · Requires TBL-053, TBL-071

Version expected use by service and variation. Capture actual consumption, lot and responsible practitioner at the correct stage.

**Accept when** — A replay consumes one dose. A refund after treatment never automatically restocks an opened product.

### TBL-073 · Purchases and receiving

**Stock** · Requires TBL-071

Manage suppliers, purchase approvals, partial receiving, discrepancies, invoice references and unit cost history.

**Accept when** — Receiving half a purchase order twice with the same receipt ID records only the first delivery.

### TBL-074 · Stock controls

**Stock** · Requires TBL-071, TBL-073

Track expiry, quarantine, transfers, breakage, counts, approved adjustments and reorder hints per outlet.

**Accept when** — A recalled lot is excluded from sale and use. In-transit quantities reconcile across both branches.

### TBL-075 · Equipment maintenance

**Manager** · Requires TBL-026, TBL-046

Record service dates, faults, downtime, repairs, operator checks and affected customer follow-up.

**Accept when** — Taking a device offline prevents new holds and lists the bookings that require intervention.

### TBL-076 · Staff lifecycle

**Manager** · Requires TBL-006, TBL-007, TBL-025

Implement invite, branch assignment, role changes, skill evidence, termination, reassignment queue and access reviews.

**Accept when** — Offboarding revokes sessions and moves future appointments to an explicit reassignment list.

### TBL-077 · Attendance and leave

**Manager** · Requires TBL-031, TBL-076

Track clock events, break time, overtime review, leave approvals and schedule effects. Export approved hours.

**Accept when** — Approved leave marks overlapping visits for action. An edited timesheet preserves its original entry.

### TBL-078 · Payout statements

**Finance** · Requires TBL-067, TBL-077

Combine approved commission, adjustments, tips and attendance references into period statements with restricted exports.

**Accept when** — A practitioner sees only their statement. Locked periods cannot be silently recalculated.

### TBL-079 · Salon expenses

**Finance** · Requires TBL-069, TBL-073

Capture location, date, category, supplier, amount, approval and ledger reference for rent, supplies and other operating costs.

**Accept when** — An approved expense posts once. A purchase already capitalized as stock is not counted twice.

### TBL-080 · Opening and closing

**Manager** · Requires TBL-057, TBL-068, TBL-075, TBL-077

Combine drawer, chair readiness, sanitation, staffing, exceptions, outstanding invoices and closing responsibilities.

**Accept when** — A shift with an unexplained variance cannot silently close. The next manager sees the handover.

## Retention and reporting

### TBL-081 · Client relationship tools

**Manager** · Requires TBL-042, TBL-048, TBL-050

Create duplicate review, client merge history, segmentation, contact preferences, last visit and next rebooking windows.

**Accept when** — Shared phone numbers never auto-merge different clients. A merge preserves original consent provenance.

### TBL-082 · Loyalty rewards

**Client** · Requires TBL-066, TBL-081

Keep immutable earn, expire, redeem and refund records with policy snapshot and earned-value caps.

**Accept when** — Replaying checkout awards points once. Refunding a qualifying line reverses the associated benefit.

### TBL-083 · Campaigns and vouchers

**Manager** · Requires TBL-065, TBL-081

Schedule off-peak offers, referral codes, target restrictions, caps and non-stacking rules. Preview contribution margin.

**Accept when** — The last eligible code redemption commits once. Promotional discount cannot exceed the eligible price.

### TBL-084 · Automated follow-up

**Manager** · Requires TBL-044, TBL-050, TBL-081

Build rebooking nudges, missed-visit follow-up and opt-in campaigns with frequency limits and suppression at dispatch.

**Accept when** — A client withdrawing consent after scheduling receives no campaign. Booking reminders remain separately controlled.

### TBL-085 · Reviews and referrals

**Client** · Requires TBL-059, TBL-060, TBL-082

Request verified feedback, allow private complaints and moderate explicitly approved public testimonials. Release referral rewards after eligible visits.

**Accept when** — A private complaint never appears on the public profile. Self-referrals cannot earn a credit.

### TBL-086 · Owner dashboard

**Owner** · Requires TBL-069, TBL-072, TBL-079

Report booked value, earned sales, deposits outstanding, retail, cost, expenses and operating result with source links.

**Accept when** — Dashboard totals match the same period and outlet ledger. Incomplete data is labeled with a cutoff.

### TBL-087 · Capacity analytics

**Manager** · Requires TBL-027, TBL-037, TBL-053

Calculate staff utilization, chair occupancy, blocked minutes, lead time, cancellations, no-shows and waitlist conversion.

**Accept when** — A processing interval contributes to chair occupancy without overstating practitioner hands-on time.

### TBL-088 · Retention reporting

**Manager** · Requires TBL-059, TBL-081

Define first and return visits, cohort retention, repeat service rate, rebooking before departure and channel attribution.

**Accept when** — Use completed visits and mature cohorts. A never-attended cancellation is excluded from retention.

### TBL-089 · Inventory and margin reporting

**Owner** · Requires TBL-067, TBL-072, TBL-074, TBL-086

Compare actual product usage with recipe, cost, wastage, staff allocation and service-level contribution.

**Accept when** — A product price change cannot rewrite historical margin. A missing cost displays as unknown.

### TBL-090 · Custom reports

**Finance** · Requires TBL-007, TBL-086, TBL-087, TBL-088, TBL-089

Build saved filters, allowlisted dimensions, bounded exports, currency and timezone metadata, formula-safe CSV and access logs.

**Accept when** — Changing a saved report filter cannot access another outlet. CSV text cells starting with formulas remain inert.

## Assurance and release

### TBL-091 · Privacy center

**Client** · Requires TBL-050, TBL-056, TBL-081

Provide purpose history, withdrawal, verified access and correction requests, retention schedule, restricted deletion and redaction workflows.

**Accept when** — An export excludes other guests. Restricted transaction records remain segregated when a profile is anonymized.

### TBL-092 · Security verification

**Engineer** · Requires TBL-007, TBL-008, TBL-009, TBL-033

Threat-model guest links, login, staff devices, fake holds, file uploads, webhooks and tenant isolation. Add defensive tests and secret scanning.

**Accept when** — Cross-branch requests, revoked sessions, replayed callbacks and invalid origins fail safely with redacted audit data.

### TBL-093 · Offline and failure recovery

**Reception** · Requires TBL-018, TBL-034, TBL-063

Show network state, read-only cached public data, safe unsent drafts and reconciliation when the server state is uncertain.

**Accept when** — An outage cannot confirm a contested appointment. Reconnecting after a timeout retrieves the existing operation result.

### TBL-094 · Quota and load controls

**Engineer** · Requires TBL-003, TBL-009, TBL-032

Track Worker requests, CPU, D1 reads, writes and storage, including cron and preview traffic. Pause nonessential jobs under pressure.

**Accept when** — Replay a measured busy day. Show headroom for each limit and a tested manual fallback for service interruption.

### TBL-095 · Production monitoring

**Engineer** · Requires TBL-009, TBL-062, TBL-094

Use redacted request IDs, failure rates, stuck holds, job age, conflicts, reconciliation gaps, release markers and escalation instructions.

**Accept when** — Simulate a failed notification and late payment. Each can be traced without personal data in logs.

### TBL-096 · Backup and recovery

**Engineer** · Requires TBL-004, TBL-069, TBL-091

Document protected exports, backup ownership, database recovery and a restore drill in an isolated environment.

**Accept when** — Verify bookings, active claims, consent, open deposits and balanced journals after restore. Record elapsed recovery time.

### TBL-097 · Continuous delivery

**Engineer** · Requires TBL-002, TBL-003, TBL-008

Run reproducible installs, type checks, security checks, migration rehearsal, unit tests, interface checks and build before promotion.

**Accept when** — A broken migration blocks release. Production secrets are unavailable to untrusted previews.

### TBL-098 · Acceptance suite

**QA** · Requires TBL-020, TBL-043, TBL-064, TBL-078, TBL-090, TBL-092, TBL-093, TBL-097

Automate guest, reception, practitioner, manager and finance flows. Test failure cases, locales, offline behavior and simultaneous last-slot claims.

**Accept when** — Record distinct outcomes for automated tests, physical devices, merchant checks and blocked items. Fail critical regressions.

### TBL-099 · Pilot outlet onboarding

**Owner** · Requires TBL-080, TBL-091, TBL-095, TBL-096, TBL-098

Validate real catalog, staff, branch settings, resource capacity, pricing, consent wording and recovery contacts. Train staff on a private staging day.

**Accept when** — A rehearsal covers arrival, chair handoff, a deposit, checkout, cancellation and closing. Sample data never reaches production.

### TBL-100 · Release and handover

**Owner** · Requires all preceding items

Complete the full backlog, deploy within authorized limits, smoke-test booking through settlement, review access and hand over runbooks.

**Accept when** — All 99 predecessors have evidence. Record actual release identity, pilot outcome and rollback proof. Unavailable external checks stay open.
