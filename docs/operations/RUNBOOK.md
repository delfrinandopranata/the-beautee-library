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

Display connectivity state. Stop issuing online confirmations when the authoritative calendar is unavailable. Take a minimal paper request with a unique local reference if operationally necessary. Protect the register and tell customers the time remains provisional. For uncertain payments verify the merchant record before collecting again. Restore service, look up existing operation IDs and reconcile against committed slots before promising a time. Enter each paper request at the desk with its reference in the note. The calendar refuses a time that is taken, and sending the same entry twice keeps one visit. `apps/api/test/day-limits.test.ts` covers both. Apply approved retention and disposal rules.

## Follow one request to its outcome

Every answer of the app carries a request ID in the `X-Request-Id` header, error messages show it, and the log and the audit trail store it. That ID is enough to follow a problem. The steps below never need a name, phone number, note or payment reference, and none of them show one. Do not paste such details into a log search or a ticket.

Search the log in the Cloudflare dashboard: Workers & Pages, the Worker, Observability, then filter on the request ID. Run the queries in the console of the D1 database, after replacing `REQUEST_ID`. Only the step "send again" changes anything. `apps/api/test/gap-trace.test.ts` runs these same queries.

### A message that did not arrive

1. Find the request ID: from the person who made the booking or change, from the audit trail, or from an `event_retry` or `event_dead` line in the log.
2. Search the log for the ID. `event_retry` is a failed attempt that will be repeated, with its reason. `event_recovered` means that a later attempt worked. `event_dead` means that six attempts failed and the app has stopped trying.
3. Look at the work that the request caused. `sent` is delivered, `pending` waits until `due`, `suppressed` was left out on purpose with the reason in `last_error`, `superseded` was replaced by a newer change, and `dead` needs step 6.

```sql
-- events
SELECT id, topic, state, attempts, last_error, datetime(due_at, 'unixepoch') AS due, datetime(done_at, 'unixepoch') AS done
FROM outbox WHERE request_id = 'REQUEST_ID' ORDER BY created_at, rowid;
```

4. Look at the messages that were left. `client` is in the client's account, `staff` in the team's notices, and `desk` waits under Messages at reception until `handled_at` is filled.

```sql
-- notices
SELECT n.id, n.kind, n.audience, datetime(n.created_at, 'unixepoch') AS created, n.handled_at
FROM outbox o JOIN notifications n ON instr(n.event_id, o.id) > 0 OR (o.topic = 'visit.completed' AND n.event_id = 'aftercare:' || json_extract(o.payload, '$.visitId'))
WHERE o.request_id = 'REQUEST_ID' ORDER BY n.id;
```

5. To see who did what in the request, by ID only:

```sql
-- changes
SELECT datetime(at, 'unixepoch') AS at, actor, action, target, detail FROM audit WHERE request_id = 'REQUEST_ID' ORDER BY id;
```

6. For `dead`: correct the cause first. Then send it again. The app checks the visit and the client's choices once more before it leaves anything, so an outdated message is not sent. Repeat step 3 after the next scheduled run.

```sql
-- send again
UPDATE outbox SET state = 'pending', attempts = 0, due_at = unixepoch(), done_at = NULL WHERE request_id = 'REQUEST_ID' AND state = 'dead';
```

If the client needs to know before that, reception tells them directly.

### A deposit that arrived after the hold ended

1. Find the request ID in a `deposit_late` line of the log, or in the audit trail under `deposit.verify` with outcome `review`. The line holds the request, payment and visit IDs only.
2. See where the money is. `unmatched` still waits for a decision on the Deposits screen. `verified` was used for the visit in `now_for`. The refund columns are filled once it is being given back, and `succeeded` means that it was sent.

```sql
-- late payment
SELECT t.id AS tender_id, t.state, t.amount, a.target AS paid_for, t.visit_id AS now_for, v.state AS paid_for_state, datetime(v.hold_expires, 'unixepoch') AS hold_ended,
  datetime(t.verified_at, 'unixepoch') AS verified, r.id AS refund_id, r.state AS refund_state
FROM audit a JOIN tenders t ON t.id = json_extract(a.detail, '$.tenderId') JOIN visits v ON v.id = a.target LEFT JOIN refunds r ON r.tender_id = t.id
WHERE a.request_id = 'REQUEST_ID' AND a.action = 'deposit.verify';
```

3. See every step from the booking to the outcome, each with its own request ID:

```sql
-- late payment history
WITH p AS (SELECT target AS visit, json_extract(detail, '$.tenderId') AS tender FROM audit WHERE request_id = 'REQUEST_ID' AND action = 'deposit.verify')
SELECT datetime(h.at, 'unixepoch') AS at, h.request_id, h.actor, h.action, h.target, h.detail FROM p JOIN audit h
  ON h.target IN (p.visit, p.tender) OR json_extract(h.detail, '$.tenderId') = p.tender OR h.target IN (SELECT id FROM refunds WHERE tender_id = p.tender)
ORDER BY h.id;
```

4. If it is still `unmatched`, decide it on the Deposits screen: use it for another visit of the same client, or give it back. Never confirm the old time by hand, because someone else may hold it.

## Escalation

| Situation | First | Then |
|---|---|---|
| `event_dead`, or a message missing after two scheduled runs | Shift lead tells the client directly | Responsible operator follows the steps above |
| `deposit_late` not decided by closing | Finance or the manager on duty | Owner |
| `internal_error` or `job_failed` that repeats, or the app is down | Responsible operator, with the request IDs | Owner, and "Loss of service" above |
| Personal data in a log line, or an unknown person in a record | Responsible operator stops the cause | Privacy lead, and "Data or access incident" below |

Report the request ID, the time and the outlet, never the client's details.

**Still to be given by the salon. Escalation is not complete until these are filled in:**

- Owner, name and phone: NOT YET GIVEN
- Responsible operator, name and phone: NOT YET GIVEN
- Privacy lead, name and phone: NOT YET GIVEN
- Hours in which each can be reached: NOT YET GIVEN

## Data or access incident

Disable affected links, sessions or uploads, contain access and preserve minimal protected evidence. Escalate to the responsible operator and privacy lead. Identify affected records, apply the salon's response plan and check restoration before reopening. Avoid sharing private information in public issue trackers.
