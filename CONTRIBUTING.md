# Contributing

Everyone who takes part follows the [code of conduct](CODE_OF_CONDUCT.md). A security problem goes the way that [SECURITY.md](SECURITY.md) describes, never into a public issue.

## Make a change

1. Install with `pnpm install --frozen-lockfile` and start with `pnpm dev`. The [code map](docs/reference/CODE-MAP.md) says where things are and which rules hold.
2. Work on a branch. Write the test with the change.
3. Run `pnpm check` and `pnpm test`, and the browser tests of the pages you touched with `pnpm e2e`.
4. A new page joins the walk in `tests/e2e/checklist.spec.ts` and follows the [accessibility checklist](docs/reference/ACCESSIBILITY.md).
5. Add one row to the [decision log](docs/delivery/DECISIONS.md) when behaviour changes.
6. Open a pull request. Its title follows the same form as a commit message, because it becomes the commit on `main`.

## Commit messages

Messages follow [Conventional Commits 1.0.0](https://www.conventionalcommits.org/en/v1.0.0/):

```text
type(scope): what the change does

Why it is needed, when the first line does not say it.

BREAKING CHANGE: what stops working, and what to do about it
```

| Type | For | Raises the version |
| --- | --- | --- |
| `feat` | Something new for the people who use the app | 0.**x**.0 |
| `fix`, `perf` | A fault repaired, or the same thing faster | 0.0.**x** |
| `refactor`, `docs`, `test`, `build`, `ci`, `style`, `chore`, `revert` | Everything else | No |

The scope is optional and names a part: `web`, `api`, `data`, `domain`, `i18n`, `deploy`, `e2e`. A `!` before the colon, or a `BREAKING CHANGE:` footer, marks a change that breaks something.

`git config core.hooksPath .githooks` lets Git check each message on your computer. `node scripts/commit-message.mjs --help` checks one by hand. Commits before 28 December 2026 do not follow this form and stay as they are.

## Versions

The whole app has one version, after [Semantic Versioning 2.0.0](https://semver.org/spec/v2.0.0.html). What the version makes promises about is the HTTP interface under `/v1` and the database schema.

- Below 1.0.0 the app is still in its first development. A breaking change then raises the middle number.
- 1.0.0 comes when every requirement in the [status table](docs/delivery/STATUS.md) counts as verified.
- `pnpm run version:app` says which version the commits since the last one ask for. `--set` writes it into every package. Then name the changes in [CHANGELOG.md](CHANGELOG.md).
- A released version is never changed. A correction is a new version.
