# Backup and recovery

A person carries out every step on a deployed database. The scripts in this repository only work on databases on the computer that runs them.

## Who is responsible

| Task | Who | How often |
|---|---|---|
| Hold the Cloudflare account and decide on a restore | Owner | Always |
| Export the salon's database and store the file encrypted | Named deputy with account access | Weekly, and before every release |
| Check that the newest export can be opened and is not older than a week | Owner | Monthly |
| Run the local drill below | Person who maintains the app | At least every 90 days, and before the first opening |
| Restore a real export into a separate database and record it on the System page | Owner with the maintainer | Before the first opening, then every 90 days |

Write the names here before launch. An empty line means the salon is not ready to open.

- Owner: ____________________
- Deputy for exports: ____________________
- Maintainer: ____________________
- Where the encrypted exports are kept: ____________________

An export holds names, phone numbers, health answers and money. Encrypt it before it leaves the computer, keep the key somewhere else, and never put it in this repository, a chat or an email. The folder `private-exports/` is ignored by Git and is only a place to work in. Keep four weekly files and the last file of each of the past three months, unless the owner's retention decision says otherwise. Delete the rest, including copies.

## What Cloudflare keeps by itself

D1 Time Travel can put a database back to any minute of the past **7 days on the Workers Free plan** (30 days on the paid plan). Checked on 24 December 2026 in the help text of `wrangler d1 time-travel restore`, version 4.177.0. The documentation page could not be opened from the build environment, so look at it once more before relying on the figure.

Two things follow from how it works:

- It restores **on top of** the live database. It cannot make a copy next to it. Everything saved after the chosen minute is gone from the live app, including sales.
- A mistake that is noticed after seven days can only be repaired from an export. That is why the weekly export exists.

Private photos are not part of the database. They are switched off in every deployed environment today.

## Take an export

Someone signed in to the Cloudflare account runs this from `apps/api`. The database cannot answer requests while it is exported, so do it outside opening hours.

```sh
mkdir -p ../../private-exports
pnpm exec wrangler d1 export DB --env production --remote --output ../../private-exports/salon-$(date +%F).sql
```

Encrypt the file, move it to the agreed place, delete the plain copy and note the date.

## Restore for real

Use this after lost or damaged data. For a faulty release, roll back the code instead, see [RELEASE.md](RELEASE.md).

1. **Stop the intake.** In the app, open Outlet and close every outlet. If the app does not open, turn off the Worker's route in the Cloudflare dashboard. Tell the desk to work from the [day sheet](CAPACITY.md#when-the-app-stops).
2. **Write down the time** of the last moment that was certainly right, and what happened after it.
3. **Keep the present state.** Export the live database as above, even if it is damaged. Then note the bookmark that leads back to now:

   ```sh
   pnpm exec wrangler d1 time-travel info DB --env production
   ```

4. **Restore into a separate database first.** Create one and load the newest good export into it. This does not touch the live database. If wrangler offers to add the new database to the configuration, answer no.

   ```sh
   pnpm exec wrangler d1 create beautee-recovery
   pnpm exec wrangler d1 execute beautee-recovery --remote --file ../../private-exports/<file>.sql
   ```

5. **Check the copy** with the list below. Stop if anything fails.
6. **Compare it with the export from step 3.** List every visit, payment and permission that exists only in the newer file. Payments that a client made are never dropped: they are entered again in step 9.
7. **Choose one way, and have the owner confirm it in writing.**
   - The damage is at most seven days old and little was saved after it: `pnpm exec wrangler d1 time-travel restore DB --env production --timestamp <time>`. The command prints a bookmark that undoes it. Keep it.
   - Otherwise: point the production environment to the recovered database in `apps/api/wrangler.jsonc` through a reviewed change, and deploy it. The old database stays as evidence.
8. **Before the schedule runs again**, look at System in the app. A restored database still remembers messages that were waiting at that time. Close the ones that are out of date with "Leave it".
9. **Enter what is missing** from step 6 and from the paper sheets, oldest first. A time that is taken meanwhile is refused, so call that client.
10. **Open the outlets** once the list below passes on the live app. Record the drill or restore on the System page with its true duration.
11. **Tidy up.** Delete the recovery database if it is not the live one, and the plain copies of the exports. Write down the start, the end, what was lost and who decided.

### What has to be right

Run these with `pnpm exec wrangler d1 execute <database> --remote --command "..."`. They return no names.

| Check on the System page | Question | Expected |
|---|---|---|
| Bookings | `SELECT state, COUNT(*) FROM visits GROUP BY state` | Same as the source |
| Reserved chairs and people | `SELECT COUNT(*) FROM claims c JOIN visits v ON v.id = c.visit_id WHERE v.state IN ('confirmed','arrived','in_service')` | Same as the source |
| Client consents | `SELECT purpose, granted, COUNT(*) FROM consents GROUP BY purpose, granted` | Same as the source |
| Open deposits | `SELECT COUNT(*), SUM(t.amount) FROM tenders t JOIN visits v ON v.id = t.visit_id WHERE t.purpose = 'deposit' AND t.state = 'verified' AND v.state IN ('confirmed','arrived','in_service')` | Same as the source |
| Balanced books | `SELECT journal_id FROM entries GROUP BY journal_id HAVING SUM(debit) <> SUM(credit)` | No rows |
| Links between records | `PRAGMA foreign_key_check` | No rows |
| Database protection rules | `SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger'` | Same as the source |

## The local drill

```sh
node scripts/recovery/drill.mjs
```

It takes about half a minute and needs no account. It builds a test salon through the app's own API with finished, running, coming and held visits, permissions that were given and refused, an open deposit and posted books. It exports that database, restores it into a new one and compares every table. It then tries forbidden changes on a scratch copy (a double booking, deleting a consent, editing the books), starts the app on the restored database and checks that a clashing booking is refused.

It removes Cloudflare credentials from the commands it starts and refuses `--remote`, `--env` and any other option it does not know. The result with the time taken is in [recovery-drill.json](../delivery/evidence/recovery-drill.json).

The drill proves that the export format, the schema and its protections survive a restore. It says nothing about how long a real export takes or whether the deputy can sign in. Only the restore of a real export into a separate database shows that, and nobody has done it yet.
