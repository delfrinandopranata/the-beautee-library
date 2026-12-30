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

The [threat model](THREAT-MODEL.md) names each threat, its control and the test that proves it.

Refused requests (401, 403, 423, 429) are logged as `request_refused` with the request id, code, route pattern and account id.
The log never holds the address itself, a body or a name.

## What erasing a client does

Visits, bills, payments and postings stay, and point at a client without a name. `apps/api/test/limits-privacy.test.ts` holds the
decision for every text column and fails when a new one has none.

| Where | Columns | Decision |
|---|---|---|
| Person and sign-in | `clients`, `users`, `sessions`, `invites`, `push_devices` | Erased. The sign-in is closed for good |
| Desk records | `client_notes`, `client_tags`, `client_preferences`, `client_merges.reason`, `client_outlets`, `found_items` (the item stays on the list of the outlet, without its words and owner), `birthday_consents`, `referral_codes`, `guest_links`, `notifications` | Erased |
| Care | `intakes`, `care_notes`, `care_grants.purpose`, `photos`, `stage_handoffs.note`, `visit_stages.handover`, `start_overrides.reason` | Words and pictures erased. Who did something and when stays |
| Visits | `visits.request_note`, `visits.home_note`, notes in `visit_events` and `visit_changes`, `interventions.note`, `parties.name`, `queue_tickets` | Erased. A ticket that never became a visit is found by the phone number. A group loses its name also for the other guests |
| Opinions and complaints | `reviews`, `review_decisions.note`, `cases`, `case_notes` | Words erased |
| Requests about data | `privacy_requests.detail`, `legal_holds.note` | Erased |
| Reasons about money | `tenders.note`, `refunds.reason`, `deposit_reviews.reason`, `invoices.void_reason`, discount reasons in `invoices.cart`, `journals.memo` of a cancelled sale or goodwill credit | Words erased. Amounts, dates and accounts stay |
| Products used | reasons in `usage_sheets.waste` and `stock_moves.reason` of the visit | Words erased. Quantities stay |
| Day logs | `day_logs.handover`, `day_logs.exceptions` | Full name, phone number and email address replaced. A name of one word only within three days of a visit, because others may carry it. A nickname or a description is not found |
| Stored answers | `idempotency.response` | Emptied. Answers with a one-time code are encrypted and are removed after 14 days |
| Kept for the books | `tenders.reference`, `refunds.reference`, `receipts.reference`, `settlements.bank_reference`, `settlement_lines.reference`, `invoices.snapshot`, `packages.terms`, `memberships.terms` | Kept. Payments are matched with the bank by reference, and a bill has to stay as issued. The snapshot names the team, never the client |
| Kept as proof | `consents.document`, `privacy_requests.outcome` of the deletion | Kept. It shows what was agreed and what the client was told |
| Not possible | `access_reviews.note`, `launch_confirmations.who`, `blocks.reason`, `book_requests.note`, `cash_moves.reason`, `drawers.note`, `expenses.description`, `expenses.reason`, `purchase_orders.note`, `receipts.discrepancy`, `transfers.note`, `stock_counts.reason`, `equipment_logs.note`, `lots.note`, `roster_exceptions.note`, `clock_events.reason`, `clock_requests.reason`, `earnings.note`, `saved_reports`, `team_notes.body`, `team_tasks.body`, `expiry_dates.title`, `expiry_dates.note`, `shift_covers.note` | Nothing says which client is meant. Ask the team not to write client names there |

## What an untrusted change can reach

CI runs with read access to the code and no deploy secrets, so a pull request cannot read any. The connected Cloudflare build
deploys only from one branch, to the test site and its own database. `scripts/deploy/deploy.mjs` refuses an
environment that shares a database with another one. A migration that fails stops the deploy before any code is uploaded
(`scripts/recovery.test.mjs`).
