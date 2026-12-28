# Code map

How the application is laid out and the rules that keep it consistent. Read this before adding a feature.

## Layout

| Path | Contents |
| --- | --- |
| `packages/domain` | Pure rules: money, time, availability, policy, visit states, CSV. No I/O |
| `packages/data/migrations` | D1 schema and the triggers that protect it |
| `packages/i18n/src/modules` | Every visible string in Indonesian and English, one file per area |
| `apps/api/src/core` | Sign-in, permissions, commands, SQL helper, jobs, errors |
| `apps/api/src/modules` | Routes by area. `modules/areas/*.ts` register the larger areas |
| `apps/web/src/components/ui` | The component library (shadcn/ui conventions on Radix) |
| `apps/web/src/site` | Client screens |
| `apps/web/src/staff` | Team screens. `areas/*.tsx` declare routes, permissions and navigation |
| `tests/e2e` | Browser tests. `salon.ts` builds a test salon through the real API |

## API rules

- Register routes only with `read()` and `write()` from `core/router.ts`. A write returns `{ body, write, events, audit }`; response, data, outbox and audit commit in one D1 batch.
- Schemas are built by the first request that needs them, because building all of them at startup costs most of the free plan's CPU: pass `body: () => obj({ ... })`, and wrap shared ones in `lazy(() => ...)` and call them inside other schemas. Import zod as `import * as z from 'zod'`. `node scripts/perf/startup.mjs` and `routes.mjs` measure the effect.
- Every rule that must hold under concurrency is a `guard('code', sql\`condition\`)` in that batch, a unique index or a trigger. A check before the batch is only for a friendlier error.
- Check the permission first with `need(ctx, 'permission', branchId)`, then that the object belongs to that outlet, client or assignment. Unknown and foreign ids both answer 404.
- `sql` binds values. Never build SQL from input. At most 100 bound values per statement: use `insertMany`, `json_each` or several statements.
- Money is an integer of the smallest unit: rupiah, or sen for a salon in ringgit. Show it with `money()` from `useI18n` or `formatMoney`, type it with `MoneyInput`, export it with `toDecimal`. Instants are epoch seconds. Local dates are `YYYY-MM-DD` in the outlet's zone. Use `@tbl/domain`.
- Anything that changes availability includes `bumpSchedule()` in its batch.
- Side effects go through `events` and a handler registered with `onEvent()`. Periodic work uses `every()`, bounded per run.
- Each new error code needs an `error.<code>` text in both languages. A trigger code is also listed in `core/errors.ts`.
- Never return or log private notes, contact details or tokens where the role does not need them.
- Migrations that were merged are never edited. New ones must work with the previous version of the code.

## Web rules

- Strings come from `t('area.key')`. Service and form content stored in both languages goes through `pick()`.
- Read with `useQuery` and render through `<Loaded>`. Change with `useAction`, which handles retry keys, errors and refresh.
- Use the components in `@/components/ui` and semantic color tokens. No raw colors, no new fonts.
- Every list has a useful empty state. Every destructive step uses `<Confirm>` and names the action.
- Dates and times are always formatted with the outlet's zone.
- Controls are at least 44 px. Status is never shown by color alone. Focus returns to where it was.
- Phone first. The page never scrolls sideways. Wide tables use `<Table>`.
- Nothing about clients, visits or money is stored on the device. Client pages sit under `<Private>`, which hides them offline.
- Sharing, the clipboard, calendar files, downloads and alerts go through `lib/device.ts`, and each needs another way when refused.

## Commands

The full list is in [commands](COMMANDS.md).

```sh
pnpm install --frozen-lockfile
pnpm dev                 # API on 8787, web with live reload on 5173
pnpm check               # lint, types, tracker
pnpm test                # unit and Worker integration tests
pnpm e2e                 # browser tests against a fresh local salon
E2E_BROWSERS=all pnpm e2e  # also the guest flow in Firefox and WebKit, when installed
```

Every command of ours follows the [Command Line Interface Guidelines](https://clig.dev) and explains itself with `--help`. New ones declare their arguments with `cli()` from `scripts/cli.mjs`, which gives them the help, the message for a mistake and its exit code. A command ends with 0 when it worked, 1 when it failed and 2 when it was started the wrong way. Results go to standard output, everything else to standard error. A secret is read from a file or the environment, never from an option.

To look at a populated salon: `node scripts/dev.mjs --port 8801 --state /tmp/salon/db --fresh`, then `node tests/e2e/salon.ts http://localhost:8801 /tmp/salon/auth`. Sign-in details are written to `/tmp/salon/auth/logins.json`. Never run `salon.ts` against a deployed environment.
