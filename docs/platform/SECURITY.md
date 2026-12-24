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

The [threat model](THREAT-MODEL.md) names each threat, its control and the test that proves it.

Refused requests (401, 403, 423, 429) are logged as `request_refused` with the request id, code, route pattern and account id.
The log never holds the address itself, a body or a name.

## What an untrusted change can reach

CI runs with read access to the code and no deploy secrets, so a pull request cannot read any. The connected Cloudflare build
deploys only from one branch, to the test site and its own database. `scripts/deploy/deploy.mjs` refuses an
environment that shares a database with another one. A migration that fails stops the deploy before any code is uploaded
(`scripts/recovery.test.mjs`).
