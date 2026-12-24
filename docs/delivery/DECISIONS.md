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
| Daily allowance | 80% for production, 20% for preview. Public booking pauses at 95% (2026-12-24, TBL-094) | Measured use shows another split, or a second outlet opens |
| Losing a race for a place | The server looks for another free person or chair up to three times before it refuses (2026-12-24, TBL-032) | Logs show repeated retries |
| Currency | One per salon, rupiah or ringgit, because all outlets share one price list. Amounts are whole rupiah or sen (2026-12-24, TBL-005). Alternative: a price list per outlet. The owner may switch until a visit, bill or delivery exists. Prices then keep the number they were typed with, as new versions. Cash totals are not rounded to 5 sen. Rollback: migration 0015 only replaces the column check | Outlets in two countries share one installation |
| Unbilled visits | `visits.billed`, kept by triggers on invoices, instead of a search through recent invoices (2026-12-24, TBL-094). Rollback: drop the triggers, index and column and restore the search | A visit may have several bills |
| Private media | Disabled by default | Access controls, lawful basis, retention and approved storage are demonstrated |

For each change record the date, owner or agent, alternative considered, rationale, effect on existing records, rollback method and affected task IDs. Actual fee schedules, refund terms, hours, staffing and private-data policy remain salon inputs.
