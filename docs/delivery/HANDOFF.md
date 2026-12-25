# Session handoff

State of 25 December 2026, written by Claude.

- **Status:** [STATUS.md](STATUS.md) has every requirement, and the [review](evidence/2026-12-24-review.md) has the tests behind each and what is left. TBL-096 is active and TBL-100 is open.
- **Branches:** the whole app is on `main` since pull request 2. The "Go to" panel (`apps/web/src/staff/shell/jump.tsx`) comes from `feat/project-thread-4u58cp`, based on da5073b.
- **Browser engines:** the guest flow passed in Firefox and WebKit on GitHub at 870665f. See [devices](evidence/devices.md).
- **Migrations:** 0001 to 0012 already run on the test site's database, so they never change. 0040 to 0049 belong to the requirement review.
- **Ready next:** TBL-011 needs a person to look at the mark at 32 pixels and a printed receipt. It holds back TBL-012 and with it most screens, although their tests pass.
- **Waiting for the owner:** see the outcome record in the review. The main ones are the real services and prices, escalation contacts, a backup owner, protected storage for photos and a narrower build token.
- **Never run:** Safari itself, real phones, a receipt printer, a merchant account and a restore of an online database.

Next command: `pnpm install --frozen-lockfile && pnpm check`, then `node tools/progress.mjs` to see what is ready.

Update this page before a development session ends. Never paste secrets, payment references or client information here.
