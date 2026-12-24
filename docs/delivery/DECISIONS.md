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

### 2026-12-24 · Asking for feedback is a service message (TBL-085)

Decided by Claude. Two hours after a completed visit the client is asked once how it was.

- **Choice:** a service message, not marketing. It concerns only the visit that took place, carries no offer, code or referral, and is sent once. `docs/product/CLIENT-CARE.md` keeps marketing permission and publication apart from the visit, so this message needs no marketing consent and uses the client's choice for visit messages. A client who chose no messages is never asked. Publishing a review still needs its own agreement in the form.
- **One place:** a client with an account finds it there. Anyone else is put on the desk's list of messages to pass on, if they chose WhatsApp, phone or email.
- **Left out:** when a review exists, or a complaint about the visit is open. Both are checked when the message is due and again before reception passes it on.
- **Alternative considered:** treat it as marketing. Most clients would then never be asked, and unhappy ones would be missed.
- **Existing records:** visits completed before this change are not asked. No schema change.
- **Rollback:** remove the two event handlers in `apps/api/src/modules/crm/reviews.ts`. Waiting events then end as `no_handler`.
- **Reconsider when:** the salon's own privacy review classifies it differently.

For each change record the date, owner or agent, alternative considered, rationale, effect on existing records, rollback method and affected task IDs. Actual fee schedules, refund terms, hours, staffing and private-data policy remain salon inputs.

## Security review, 24 December 2026

Made by the security thread. Each can be undone by reverting the commit that names the task.

| Topic | Choice | Considered | Effect on existing records | Tasks |
|---|---|---|---|---|
| Access to private care records | Only owners, managers and practitioners can hold a grant | Let a manager decide for reception | Open grants of other roles stop working | TBL-007, TBL-055 |
| Session change | The old token works until 60 seconds after the new one is used | Change the token without a pause, which signed people out | None | TBL-006 |
| Lost authenticator | An owner's link plus the password. New recovery codes, other sessions end | Reset both at once, which lets one link open an account | None | TBL-006 |
| Terms that change after a quote | The client reads the new terms before the hold or the booking | Honour the old quote for 30 minutes | None | TBL-034 |
| Wrong approved expense | Finance reverses its journal | Edit or delete the expense | None, the original stays | TBL-079 |
| Statement line seen before | It becomes an exception and is not posted again | Refuse the whole statement | None | TBL-069 |
| Backups | Encrypted file made by the owner, with a restore drill | A scheduled copy to R2, which the Free operating plan keeps off | None | TBL-096 |
| Ended invitations, queue entries without a visit | Removed after 30 days, the owner can change it | Keep them | Older ones are removed by the next runs | TBL-091 |
