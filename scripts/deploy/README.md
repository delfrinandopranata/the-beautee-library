# Deploying to Cloudflare Free

`node scripts/deploy/deploy.mjs preview --rehearse` needs no account. It checks that
environments do not share a database, rejects metered services, builds, applies every
migration to an empty local database and bundles the Worker. CI runs it on each change.

## One-time account setup

Do this for `preview`, then again for `production`. Run it from `apps/api`.

1. Create the database with `pnpm exec wrangler d1 create <database_name>`, using the name in
   `wrangler.jsonc`. Commit the printed id in that environment. The id is not a secret.
2. Set the secrets with `pnpm exec wrangler secret put SESSION_PEPPER --env <environment>`,
   then `SETUP_TOKEN`. Use a different long random value for each secret and environment.
3. In the GitHub repository settings, create an environment with the same name. Add the
   secrets `CLOUDFLARE_API_TOKEN` (Workers Scripts edit, D1 edit) and `CLOUDFLARE_ACCOUNT_ID`.
   Limit `production` to the `main` branch. Optionally set the variable `SMOKE_URL`.

## Deploying

Run the **Deploy** workflow and choose the environment. Production runs only from `main`.
The script prints the database recovery point, applies migrations, deploys, then checks `/`
and `/v1/health` on the live address. Migrations run before the new code, so each one has to
work with the version that is already live.

If the live check fails, the script prints the rollback command. A rollback changes the code
only. Follow `docs/operations/RELEASE.md` before restoring any data.
