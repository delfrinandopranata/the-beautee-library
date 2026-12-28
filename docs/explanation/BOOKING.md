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
