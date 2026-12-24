# Access, privacy and recovery

Treat the server as the authority. Role names are starting points. Combine a permission with branch membership, assignment and purpose. Grant only necessary actions and reject a missing scope. A role switch on the client never changes authority.

| Persona | Normal permissions | Restrictions |
|---|---|---|
| Guest or client | Own appointment, preferences and approved receipts | No other party member’s notes or costs without payer scope |
| Reception | Branch calendar, verified contact lookup, checkout and readiness flags | No private answers, photos or formula history |
| Practitioner | Assigned visits and necessary intake, stages and notes | No unrestricted search or other staff payouts |
| Manager | Rosters, exceptions, counted close and approved refunds | No automatic unrestricted media access |
| Stock | Purchases, counts and lot traceability | No private client history |
| Finance | Settlement, controlled exports and payout review | No images or consultation records |
| Owner | Outlets, policy, reporting and access review | Private-care access requires an explicit purpose and grant |

Use a vetted identity library, staff MFA, secure cookies, CSRF defenses, bounded sessions, logout and revocation. Treat client links as expiring capabilities. Exchange tokens for scoped sessions and keep tokens out of analytics and referrers. Protect anonymous holds with limits and bot controls. Keep secrets in managed bindings. Deny unsupported upload types, validate content independently of extension and avoid public file serving. Use restricted logs, never raw bodies.

Test every write with the wrong branch and role. Test stale grants, duplicate callbacks, changed request keys, refund races, offboarded staff and opt-out during a queued send. Keep sensitive data out of screenshots and exported evidence.

Consult [OWASP authorization guidance](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) and [file upload guidance](https://cheatsheetseries.owasp.org/cheatsheets/File_Upload_Cheat_Sheet.html). Have the owner confirm local retention, data handling, consumer terms and financial practices before collecting live records.

## Threats and defenses

Each row names the test that fails when the defense is removed. Paths are under `apps/api/test/` unless they say otherwise.

| Threat | Defense | Evidence |
|---|---|---|
| Someone guesses or passes on a visit link | Random link, only its hash is stored, it expires, a new link replaces the old one, and it shows no private care records | `booking.test.ts`, `hardening-privacy-care.test.ts` |
| Password guessing at sign-in | Limits per address and per account, one answer for unknown and wrong, an authenticator for the whole team | `auth.test.ts` |
| A stolen or shared staff device | Screen lock, a session list with sign-out, hourly token change, sessions that end when access ends | `auth.test.ts`, `hardening-session.test.ts` |
| A lost password or authenticator used to take over an account | A link replaces one factor and still asks for the other. Only the owner issues one for an authenticator, never for their own account | `hardening-gaps.test.ts` |
| Fake holds that block the calendar | Holds expire, limits per address and per visitor | `booking.test.ts` |
| Harmful or oversized uploads | Contents are checked, not the name. Files are private and served only through the access check | `care-private.test.ts` |
| A payment recorded or posted twice | One posting per event, one statement line per payment, guards inside the same transaction | `hardening-money.test.ts`, `hardening-gaps.test.ts` |
| Reading or changing another outlet | Every handler checks the permission for the outlet in the address | `hardening-refusals.test.ts`, `hardening-access.test.ts` |
| Requests sent from another site | Origin check and a page token on every change | `hardening-refusals.test.ts` |
| Secrets in the repository | Secret scan of the full history on each pull request | `.github/workflows/ci.yml` |

There are no payment webhooks. Card and QRIS payments are confirmed by a person against the merchant record. A webhook
needs a signature check and replay protection before it is added.

Refused requests (401, 403, 423, 429) are logged as `request_refused` with the request id, code, route pattern and account id.
The log never holds the address itself, a body or a name.

## What an untrusted change can reach

CI runs with read access to the code and no deploy secrets, so a pull request cannot read any. The connected Cloudflare build
deploys only from one branch, to the test site and its own database. `scripts/deploy/deploy.mjs` refuses an
environment that shares a database with another one. A migration that fails stops the deploy before any code is uploaded
(`scripts/recovery.test.mjs`).
