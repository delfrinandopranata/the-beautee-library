# Deploying to Cloudflare Free

`node scripts/deploy/deploy.mjs preview --rehearse` needs no account. It checks that
environments do not share a database, rejects metered services, builds, applies every
migration to an empty local database and bundles the Worker. CI runs it on each change.

## How a deploy starts

Cloudflare's own builds are connected to this repository through the Worker
`the-beautee-library`, which is the test site. A push to `main`, or to the first build's branch
until it is merged, runs these commands. They are set in the Worker under Settings, Build:

| Setting        | Value                                    |
| -------------- | ---------------------------------------- |
| Build command  | `pnpm check && pnpm test`                |
| Deploy command | `node scripts/deploy/deploy.mjs preview` |

Cloudflare deploys to the connected Worker, whatever name `wrangler.jsonc` gives the
environment. The test site uses the database `beautee-preview`.

Production is the Worker `beautee-library` with the database `beautee-production`. Its deploy
command is `node scripts/deploy/deploy.mjs production`. No push starts it: its build trigger
listens to `production-release`, a branch name that is not used. Each release is started for one
exact commit that has passed its checks and runs on the test site, after the owner says so.

The Free plan allows five cron schedules for the whole account, shared with every other Worker in
it. A deploy fails at its last step when no schedule is free, after the migrations have run.
Count them before the first deploy of a new Worker.

## One-time account setup

1. Give the API token `the-beautee-library build token` the extra permission Account, D1, Edit.
   Cloudflare's default build token cannot run migrations.
2. In the Worker under Settings, Build, Variables and secrets, add the secret `SETUP_TOKEN`.
   Use a random value of 20 characters or more and keep a copy. It claims the owner account.

The first deploy uses the build variable `SESSION_PEPPER`, or creates a value if there is none, and
later deploys never replace it. Cloudflare never shows the stored secret again, and without it
nobody can sign in. For production the value is already set as a build variable of
`beautee-library`. Copy it to a safe place outside Cloudflare, then delete the variable. See
`docs/operations/RECOVERY.md`.
Set the build variable `SMOKE_URL` when a custom domain is in use.

## What a deploy does

The script prints the database recovery point, applies migrations, deploys, then checks `/`
and `/v1/health` on the live address. Migrations run before the new code, so each one has to
work with the version that is already live.

If the live check fails, the script prints the rollback command. A rollback changes the code
only. Follow `docs/operations/RELEASE.md` before restoring any data.
