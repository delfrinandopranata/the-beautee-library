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

### Measured busy day

`apps/api/test/day-load.test.ts` replays a day through the real API against ten months of history (12,000 finished visits, about 65 MB) and fails when a screen or the whole day goes over its budget. Database rows are the figures D1 reports. Six visits are played from booking to paid bill and scaled to 80. Screens are read once and multiplied by the pace at which `apps/web` asks again.

| Part of the day | Requests | Rows read | Rows written |
|---|---|---|---|
| 80 visits, booked to paid | 1,787 | 107,000 | 19,000 |
| 300 people browsing, 5 searches each | 2,100 | 185,000 | 0 |
| Calendar open 10 hours | 2,100 | 523,000 | 0 |
| Queue open 10 hours | 2,000 | 107,000 | 0 |
| Two tills open 10 hours | 2,400 | 49,000 | 0 |
| 4 phones on My day, 20 visits each | 3,600 | 910,000 | 0 |
| Owner's overview open 10 hours | 1,140 | 284,000 | 500 |
| Every long report, twice | 14 | 436,000 | 0 |
| Events and schedule | 288 | 27,000 | 7,000 |
| **Total** | **15,400** | **2,626,000** | **26,500** |
| **Share of production's part** | **19%** | **66%** | **33%** |

Messages to clients come on top. One run sends up to 40 and takes two calls to the database, 12 rows written and 23 read for each message, and under 3 ms of code on the test machine (`apps/api/test/limits-sending.test.ts`; 80 took under 5 ms). While messages wait they go out every five minutes, up to 480 an hour, as long as the day has used less than 60% of its allowance and the run had few events to deliver. After that they go out once per round of all jobs, about every 50 minutes, and at 85% they stop until the next day. Next to a busy day of 80 visits that leaves room for roughly 1,000 messages at full pace.

Rows read is the tightest limit. A further calendar left open all day adds about 13 percentage points, a further phone about 6. Storage grows by about 160 MB a year at this pace. CPU time is not covered: it needs the deployed Worker. A month that finance never closes makes the ledger read all entries since the last close, about 107,000 rows at ten months.

The daily limits belong to the account, so `ALLOWANCE_SHARE` in `wrangler.jsonc` gives production 80% and preview 20%. Storage is counted per database.

At a projected 70% investigate costly queries. At 85% defer optional reports, reminders and nonessential sync. At 95% public booking and the public waiting list pause by themselves until the next UTC day, 07:00 in Jakarta. The desk, held times and existing visits carry on. The same pause applies when the database reaches 95% of its storage, and then lasts until space is freed or the owner decides. These are application policies, not guaranteed reserved capacity. If the account stops accepting requests, use the interruption procedure. Never auto-upgrade.

## Deployment sequence

Verify the Free plan, deploy permissions, API-only routing, isolated binding IDs and a test domain. Pin a tested compatibility date. Run the production build, review asset contents and perform a Wrangler dry run. Apply migrations to staging and exercise competing holds, cancellation, tender replay, branch isolation and restore. Record request and database metrics. Promote only the tested artifact with authorized credentials. No configuration or secret in this kit targets a real account.

Sources — [Workers limits](https://developers.cloudflare.com/workers/platform/limits/), [asset billing](https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/), [D1 pricing](https://developers.cloudflare.com/d1/platform/pricing/), [D1 limits](https://developers.cloudflare.com/d1/platform/limits/) and [D1 batches](https://developers.cloudflare.com/d1/worker-api/d1-database/).
