# The Beautee Library

**Salon software build kit for Claude** · Indonesian and English · one salon first, multiple outlets supported.

1. Open [the booking preview](preview/index.html) directly after extraction. The service, staff, hours and prices are examples. It sends no information and makes no appointments.
2. Give Claude a coding workspace that can read the extracted kit and the new repository. Keep the files together and paste [the short prompt](CLAUDE-PROMPT.md). For a text-only project, [the consolidated brief](PROJECT-BRIEF.md) contains the plan, operating instructions and all acceptance criteria.
3. Claude should follow [CLAUDE.md](CLAUDE.md), [the plan](MASTER-PLAN.md) and [bootstrap steps](docs/delivery/BOOTSTRAP.md). The target is https://github.com/delfrinandopranata/the-beautee-library. The owner described an empty repo. This distribution makes no remote changes.
4. Inspect [all documentation](docs/INDEX.md), [the 100-item backlog](docs/delivery/DELIVERY-BACKLOG.md), [progress](docs/delivery/STATUS.md) and [verification scope](qa/REVIEW.md).

## Run locally

From this directory with Node 24, run the following without installing packages.

```sh
node --test reference/tests/*.test.mjs
node tools/progress.mjs --check
```

The kit provides specifications, visual assets, a local interactive preview and selected runnable business rules. All production tasks begin open. There is no live checkout, client database, native store submission or release. The default language, location settings, catalog and brand can be changed in the implementation. Protect the original archive as a baseline. The checksums apply to the original files only.
