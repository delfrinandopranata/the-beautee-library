# The Beautee Library

**Salon software build kit for Claude** · Indonesian and English · one salon first, multiple outlets supported.

1. Open [the booking preview](preview/index.html) directly after extraction. The service, staff, hours and prices are examples. It sends no information and makes no appointments.
2. Give Claude a coding workspace that can read the extracted kit and the new repository. Keep the files together and paste [the short prompt](CLAUDE-PROMPT.md). For a text-only project, [the consolidated brief](PROJECT-BRIEF.md) contains the plan, operating instructions and all acceptance criteria.
3. Claude should follow [CLAUDE.md](CLAUDE.md), [the plan](MASTER-PLAN.md) and [bootstrap steps](docs/delivery/BOOTSTRAP.md). The target is https://github.com/delfrinandopranata/the-beautee-library. The owner described an empty repo. This distribution makes no remote changes.
4. Inspect [all documentation](docs/INDEX.md), [the 100-item backlog](docs/delivery/DELIVERY-BACKLOG.md), [progress](docs/delivery/STATUS.md) and [verification scope](qa/REVIEW.md).

To take part, read [how to contribute](CONTRIBUTING.md), the [code of conduct](CODE_OF_CONDUCT.md) and [how to report a security problem](SECURITY.md). The [changelog](CHANGELOG.md) names what each version brings, the [roadmap](ROADMAP.md) what may come next. The [policies](policies/README.md) are drafts for the salon's owner to decide on.

## Develop the app

The app is in `apps/api` (Cloudflare Worker and D1), `apps/web` (React) and `packages`. The [code map](docs/reference/CODE-MAP.md) says where things are. Use Node 24 and pnpm 10. No Cloudflare account or production secret is needed.

```sh
pnpm install --frozen-lockfile
pnpm dev      # http://localhost:5173, with its own local database
pnpm check    # lint, secret scan, types and the requirement tracker
pnpm test     # rules, API and wording
pnpm exec playwright install chromium && pnpm e2e   # browser tests
```

To look at the test site on a simulated iPhone or Android phone, start the `open-simulator` workflow in the Actions tab with the flow `tests/simulator/guest-site.yaml`. It runs on GitHub's free machines, because this repository is public. A simulator is not a real phone.

The first `pnpm dev` writes `apps/api/.dev.vars` with random local secrets. Open `/setup` with its `SETUP_TOKEN` to create the salon and the owner. [`.dev.vars.example`](apps/api/.dev.vars.example) explains each value. Publishing is described in [scripts/deploy](scripts/deploy/README.md).

## Run the starting kit

From this directory with Node 24, run the following without installing packages.

```sh
node --test reference/tests/*.test.mjs
node tools/progress.mjs --check
```

The kit provides specifications, visual assets, a local interactive preview and selected runnable business rules. All production tasks begin open. There is no live checkout, client database, native store submission or release. The default language, location settings, catalog and brand can be changed in the implementation. Protect the original archive as a baseline. The checksums apply to the original files only.
