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
