# HTTP contract

Use /v1 and return request IDs. Validate all input. Require server sessions or appropriately scoped guest grants. Apply origin and CSRF controls to cookie-authenticated writes. Every mutation has an operation key, authenticated principal, branch scope and payload fingerprint. Preserve original responses on retries. Reject conflicting payloads and stale versions. Avoid placing confidential values in URLs or logs.

| Method and route | Contract |
|---|---|
| GET /v1/catalog | Published service versions scoped to branch and locale |
| POST /v1/availability | Service selections, date and preference to feasible start windows and a quote |
| POST /v1/holds | Quote, resource selection and start to opaque hold and server expiry |
| POST /v1/bookings | Consume an authorized hold once. Validate verified deposit and required policy snapshot |
| POST /v1/bookings/{id}/move | Replacement offer and current version. Commit the swap atomically |
| POST /v1/bookings/{id}/cancel | Reason and accepted fee version. Release and reconcile once |
| POST /v1/bookings/{id}/arrive | Reception verifies person and branch |
| POST /v1/stages/{id}/complete | Staff assignment, actual resource time, approved material use |
| POST /v1/invoices | Build from delivered items and approved retail lines |
| POST /v1/tenders | Attach a verified receipt or record a pending provider attempt |
| POST /v1/refunds | Authorized source payment, amount, reason, approval reference |
| GET /v1/reports/sales | Bounded outlet filters, date range, cutoff and cursor |

Use 201 on creation, 200 on resolved replay, 401 for absent authentication, 403 or concealed 404 for denied resources, 409 for competing claims and stale versions, 422 for invalid input, 429 for throttling and 503 for temporary unavailability. Return an actionable localized message key. Never expose the competing client or private appointment.

The running app describes every route, with its request and errors, at `GET /v1/openapi.json` for signed-in team members who may see the System page. The [OpenAPI extract](../../specs/openapi.json) is the first example of the hold command.
