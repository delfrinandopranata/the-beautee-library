# Capacity and working without the app

## A busy day against the free plan

`node scripts/load/busy-day.mjs` replays a day against the app on this computer and reads the app's own counters. It takes about two minutes and needs no account. The full result is in [busy-day.json](../delivery/evidence/busy-day.json).

The size of the day is an assumption for one outlet, because the salon has no measured day yet: 400 catalogue views, 120 searches for a time, 60 online bookings, 60 visits booked at the desk and carried through treatment, payment and receipt, three calendar screens open for ten hours, a practitioner's phone refreshing each open visit for ten minutes, and a scheduled run every five minutes around the clock. The calls behind each step were recorded from the real screens in a browser.

Result of 24 December 2026:

| Daily limit | Used | Limit | Left |
|---|---|---|---|
| Requests | 8,936 | 100,000 | 91.1% |
| Rows read | 1,457,850 | 5,000,000 | 70.8% |
| Rows written | 21,428 | 100,000 | 78.6% |

| Part of the day | Requests | Rows read | Rows written |
|---|---|---|---|
| Catalogue views | 1,202 | 176,441 | 0 |
| Searches | 364 | 105,916 | 4,990 (with the bookings) |
| Visits booked at the desk | 122 | 50,973 | 4,095 |
| Calendar screens | 4,502 | 859,892 | 310 |
| Treatments | 1,922 | 222,345 | 5,415 |
| Checkouts | 542 | 25,877 | 4,951 |
| Scheduled runs | 282 | 16,406 | 1,667 |

What this means:

- **Rows read is the limit that comes first**, and open calendar screens cause 59% of it. The live salon may use 80% of the account's allowance and the test site 20% (`ALLOWANCE_SHARE` in wrangler.jsonc). Two outlets like this fit into the 80%. Three do not. Close calendar screens nobody looks at.
- The first replay used 85% of the rows. Practitioner screens and the clean-up list read every past visit of a service or person each time they refreshed, which would have grown every week. Migration 0014 adds the indexes that stop this. The same day then used 44%. Migration 0030 and shorter calendar and work screen queries brought it to 29%. `apps/api/test/day-load.test.ts` holds every screen to a limit with ten months of history.
- **Storage grew by 1.6 MB** in the replayed day. At that rate a database of 500 MB is full after about 300 busy days. Part of this is short-lived records that the clean-up removes later, so the true figure is probably lower. Compare the storage figure on the System page month by month in the first quarter, and decide on archiving before it passes 70%.
- **Processor time** cannot be measured this way. The local figures in the result include the database and the test server. Use `node scripts/perf/routes.mjs` for the code alone, and the Cloudflare dashboard for the real figure. The limit is 10 milliseconds per request.
- **The test site shares the account's daily allowance.** It counts its own use separately. It has no schedule, because the Free plan allows five per account, so reminders and other background jobs do not run there and its System page says that they are quiet. Do not run load tests against it. The scripts refuse to.
- The replay starts with an almost empty database. Run it again after a change to a busy screen. It fails when less than half of any daily limit is left.

The limits come from the operating plan in [CLOUDFLARE.md](../platform/CLOUDFLARE.md). Check them in the dashboard before launch.

### What the app does by itself

The System page (`/team/operations`) shows today's use, what is left and the past 14 days. The Cloudflare dashboard has the final figures.

| Used | What happens | What a person does |
|---|---|---|
| 70% | The System page asks to look | Close unused calendar screens and compare with the dashboard |
| 85% | Follow-up messages, points and data clean-up wait until the next day | Leave large reports for later |
| 95% | Online booking and the waiting list pause until the next day. The desk, the till and existing visits carry on | Print the day sheet and take new requests by phone |
| 100% | Cloudflare refuses requests until 07:00 WIB | Work from the day sheet |

## When the app stops

The same steps serve for a lost internet line, a spent allowance and a fault. They are printed on every day sheet in the language of the reader.

**Before opening, every day:** open Day sheet in the team app and print it. It lists every visit with time, service, person, place, price and deposit, has empty lines for handwriting, and shows no phone numbers.

**While the app is away**

1. Serve the visits on the sheet at their times. Tick who arrived.
2. Do not promise new times. A client may have booked online a moment before the line went down. Write the request down and say that the salon will confirm.
3. Take cash, or check QRIS and transfers in the merchant app. Write down the amount and the reference.

**When it is back**

4. Look at what was already saved, then enter the rest one by one. A time that is taken is refused, so call that client.
5. Keep the sheet locked away until the day is closed, then shred it.

A screen that was already open keeps showing the last calendar and can still be printed. A page that is opened while the line is down stays empty, so do not rely on it.

This was tested in a browser on 24 December 2026 by `tests/e2e/system-sheet.spec.ts`: the sheet stays readable and printable after the connection is cut, an online booking made meanwhile appears afterwards, a free paper request is entered, and one for a taken time is refused without changing the first. Nobody has tried it with staff and a real printer yet. The [rehearsal](REHEARSAL.md) includes that.
