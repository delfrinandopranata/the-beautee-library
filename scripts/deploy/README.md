# Deploying to Cloudflare Free

`node scripts/deploy/deploy.mjs preview --rehearse` needs no account. It checks that
environments do not share a database, rejects metered services, builds, applies every
migration to an empty local database and bundles the Worker. CI runs it on each change.

## One-time account setup

The databases `beautee-preview` and `beautee-production` already exist. Their ids belong in
`apps/api/wrangler.jsonc` and are not secret.

In the GitHub repository settings, under Environments, create `preview` and `production`.
Limit `production` to the `main` branch. Add these secrets to each environment:

| Secret                  | Value                                                                                                       |
| ----------------------- | ----------------------------------------------------------------------------------------------------------- |
| `CLOUDFLARE_API_TOKEN`  | A Cloudflare token with Workers Scripts edit and D1 edit on this account only                               |
| `CLOUDFLARE_ACCOUNT_ID` | The account id from the Cloudflare dashboard                                                                |
| `SETUP_TOKEN`           | A long random value you keep. It claims the owner account on first use. Use a different one per environment |

The first deploy creates `SESSION_PEPPER` itself and later deploys never replace it.
Optionally set the variable `SMOKE_URL` when a custom domain is in use.

## Deploying

Each change on `main`, and on the first build's branch until it is merged, deploys to preview. For production, run the **Deploy** workflow from
`main` and choose `production`.
The script prints the database recovery point, applies migrations, deploys, then checks `/`
and `/v1/health` on the live address. Migrations run before the new code, so each one has to
work with the version that is already live.

If the live check fails, the script prints the rollback command. A rollback changes the code
only. Follow `docs/operations/RELEASE.md` before restoring any data.
