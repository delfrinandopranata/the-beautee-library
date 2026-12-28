# Commands

Every command shows its options with `--help`. It ends with 0 when it worked, 1 when it failed and 2 when it was started the wrong way.

## Every day

| Command | What it does |
| --- | --- |
| `pnpm dev` | Runs the app on this computer |
| `pnpm check` | Lint, secret scan, versions, types and the requirement tracker |
| `pnpm test` | Tests of the rules, the commands, the API and the words |
| `pnpm e2e` | Browser tests against a fresh local salon |
| `pnpm build` | Builds the web app and the Worker |
| `pnpm format` | Formats the code |
| `pnpm visual:update` | Checks the layout of the component gallery and writes its pictures |
| `pnpm run version:app` | Shows the version and the one its commits ask for next |
| `node scripts/commit-message.mjs` | Checks a commit message |
| `node scripts/secret-scan.mjs` | Looks for keys, tokens and passwords in tracked files |
| `node tools/progress.mjs` | Writes the status table from the recorded evidence |

## Release and recovery

| Command | What it does | Reaches Cloudflare |
| --- | --- | --- |
| `pnpm guard:env` | Refuses an environment that points at another one's database | No |
| `node scripts/deploy/deploy.mjs` | Builds, checks, migrates and publishes | Yes, unless `--rehearse` is given |
| `node scripts/recovery/backup.mjs` | Saves the whole database as one encrypted file | Yes |
| `node scripts/recovery/drill.mjs` | Proves that a backup can be restored | No |
| `node scripts/recovery/unseal.mjs` | Writes the readable SQL of a backup | No |
| `node scripts/recovery/new-owner.mjs` | Writes the SQL that invites a new owner | No |

## Measuring

| Command | What it does |
| --- | --- |
| `node scripts/load/busy-day.mjs` | Replays a busy day and compares it with the free allowance |
| `node scripts/perf/startup.mjs` | Times what the Worker evaluates when it starts |
| `node scripts/perf/routes.mjs` | Times the code of the busiest routes |
