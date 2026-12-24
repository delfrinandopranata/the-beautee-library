# Runnable references

With Node 24 installed, run `node --test reference/tests/*.test.mjs` from the project root. There are no external dependencies. This suite uses local SQLite, pure JavaScript and a simulated document for the sample preview. No browser or Cloudflare account is required. Run a real browser and D1 integration suite during implementation.

- [Scheduling SQL](db/scheduling.sql) demonstrates interval exclusion, branch assignment, hold expiry and transition checks for a limited state model. SQLite transaction commands in the rollback test are strictly local. Use the deployed database API for D1 atomic batches.
- [Core rules](core/rules.mjs) demonstrate minute-based interval checks, settlement math and deterministic allocation. Inputs represent one already-selected resource assignment. Production scheduling must enumerate eligible combinations and check overlapping stages within the proposed booking as well.
- [Scheduling tests](tests/db.test.mjs), [business tests](tests/rules.test.mjs) and [preview logic](tests/preview.test.mjs) give the agent reproducible starting cases.
- [The booking preview](../preview/index.html) is a standalone visual reference. It uses illustrative slots, client-side sample copy and no live submission. It is intentionally separate from the production React and shadcn/ui implementation.

The SQL does not by itself verify identity, deposit, branch permission, completeness of a multi-stage claim set or every direct update and deletion. Enforce these in production write services and constraints. Add parallel HTTP clients on a remote test binding. Sequential SQLite collision tests cannot prove deployed concurrency behavior.
