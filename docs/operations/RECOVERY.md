# Backup and recovery

The owner holds the backups and their passphrase. Name a second person who can reach both, and write both names here before
opening the first outlet:

- Backup owner: not assigned yet
- Second person: not assigned yet

## What protects the data

| What | Covers | Limit |
|---|---|---|
| D1 Time Travel | Any minute of the last 7 days on the Free plan | Restores in place and stays inside the same Cloudflare account |
| Encrypted backup file | The whole database at one moment, outside Cloudflare | Everything after that moment is missing |
| `SESSION_PEPPER` | Needed to check every password and authenticator | Cloudflare never shows it again |

Photos are not in the database. Photo storage is off, so there is nothing else to save today.

Before the first production deploy, create a pepper with `openssl rand -base64 32`, keep it with the backup passphrase and pass it as
the build secret `SESSION_PEPPER`. The deploy uses it once and never replaces a pepper that exists. The test site generated its
own, so no copy of that one exists.

## Make a backup

Run this weekly and before each release, after closing time. The database does not answer other requests while Cloudflare exports it.
It needs a computer that is signed in to Cloudflare with `wrangler login`.

```sh
export BACKUP_PASSPHRASE='…'   # 20 characters or more, kept apart from the file
node scripts/recovery/backup.mjs production
```

The file goes to `private-exports/`, which Git ignores. Copy it to storage outside Cloudflare. The export is encrypted before it is
kept, and the readable copy is deleted. Keep the last four and delete older ones, because a backup still holds clients who
were erased later.

## Practise a restore

Run this after each backup that you intend to keep, and at least monthly.

```sh
node scripts/recovery/drill.mjs private-exports/<file>.backup --record production --by "Name"
```

The script restores the file into an empty database on that computer. It cannot reach the real one while restoring. It compares every
statement and checks foreign keys, upcoming visits and their reserved time, double bookings, consents, deposits against the books,
balanced journals and a working owner account. It prints the elapsed time, and `--record` adds one line to
`recovery_drills`. Leave `--record` out to change nothing online.

### Drill on 24 December 2026

| | |
|---|---|
| Source | The browser-test salon, made through the real app: visits, sales, deposits, packages, stock and consents |
| Contents | 1,401 statements, 388 KB |
| Result | All eight checks passed |
| Elapsed | 6.2 seconds from encrypted file to checked database |

A drill with the online database still has to be done by someone who is signed in to Cloudflare.

## Recover for real

1. Stop taking bookings and payments in the app. Note the time.
2. **Wrong data from the last 7 days:** find the moment before it with
   `wrangler d1 time-travel info DB --env production --timestamp <time>`. Export the current state with `backup.mjs` first. A Time Travel
   restore replaces everything after that moment, so list newer visits and payments to enter again.
3. **Database gone:** run the drill on the newest backup. If it passes, create a new database, open the backup
   with `node scripts/recovery/unseal.mjs <file> <file.sql>`, and import it with
   `wrangler d1 execute <new database> --remote --file <file.sql>`. Put the new id in `apps/api/wrangler.jsonc` and deploy with the saved
   `SESSION_PEPPER`. Delete the readable file.
4. Compare the newest visits, open deposits and the last closing count with paper and merchant records. Enter what is missing.
5. Record the start, end, data gap and who did it.

## The pepper is lost

Nobody can sign in, even with a perfect backup. Visits, money and care records are intact.

```sh
node scripts/recovery/new-owner.mjs owner@example.com "Owner name" new-owner.sql
wrangler d1 execute DB --remote --env production --file new-owner.sql
```

The SQL closes every team account, frees their email addresses and opens one owner invitation. The script prints its link. The owner then
invites the team again with the same addresses and links each person to their existing staff record. Clients
ask the desk for a new password link.
