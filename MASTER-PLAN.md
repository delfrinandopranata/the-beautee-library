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

Use the [backlog](docs/delivery/DELIVERY-BACKLOG.md) and [case matrix](specs/acceptance.csv). Complete each item with evidence from the implemented product. Critical invariants are no double-booking, explicit price approval, isolated sensitive data, traceable money and no hidden infrastructure spend. If an external test is blocked, continue unaffected work and leave its release gate open. Publish only a validated build with approved salon content and a recovery path.
