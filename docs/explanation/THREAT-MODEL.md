# Threat model

What could go wrong with this application, what prevents it, and the test that proves the control works. Read it together with [Access, privacy and recovery](SECURITY.md). Update the row and its test in the same change as the code.

Tests are named by file and title. API tests are in `apps/api/test`, browser tests in `tests/e2e`, script tests in `scripts`.

## What is worth protecting

Client identity and contact details, consultation answers, formulas and photos, the calendar itself, money records, and staff accounts. The people to expect are a curious or careless team member, a client who edits an address, a script that fills the calendar, a person who picks up an unlocked phone at the counter, and anyone who reads this public repository.

## Rules that hold everywhere

| Threat | Control | Proof |
|---|---|---|
| A new route is added without protection | Each route names who may use it. One test walks through the list of registered routes, so a new route is covered or the suite fails | `security`: "is covered here, and every example is one that the route would accept" |
| A visitor or client calls a staff route | The access level is checked before the request is read | `security`: "for staff refuses a visitor and a signed-in client, and leaves nothing behind" |
| Another website sends a change with the person's cookie | Same-origin check, a CSRF token bound to the session, `SameSite=Lax`, JSON bodies only | `security`: "that changes something refuses a foreign or missing origin, even for the owner", "that changes something refuses a missing or foreign CSRF token, even for the owner", "forms and plain text are not accepted, because a foreign page can send them without asking" |
| A request is repeated or its key is used for something else | The result is stored with the change itself, by person, key and content | `security`: "the same key with another body, address or person never returns or repeats the first result"; `recovery`: "a booking confirmed again, also twice at once and after the hold has run out, is one booking with one event" |
| Personal data ends up in logs or the audit trail | Both hold codes and identifiers only. Failures are logged with a known reason and the place in the code, never with the error message | `security`: "logs and the audit trail hold codes and ids, never names, contact details, links or what was typed"; `ops`: "an unexpected failure is logged with its request and without the values" |
| The change history tells a manager what a colleague is paid | Amounts of payouts, commission, manual entries and statements are left out for anyone who cannot manage payouts | `audit`: "leaves the amount of earnings and manual entries to those who keep the books" |
| Repeated attempts go unnoticed | Every refused request is logged with its code, route pattern and account id | `hardening-refusals`: "a manager of one outlet cannot read or change another, and the attempt is logged without contents" |
| A page is framed, a file is read as a page, or text from the catalog runs as a script | A strict content policy, no framing, no type guessing, and escaped text on server-rendered pages | `security`: "every kind of answer from the Worker is safe to open and tells other sites nothing", "a page from the catalog cannot carry a script"; browser `security`: "every page is served with a strict policy and cannot be framed" |

## Guest links

| Threat | Control | Proof |
|---|---|---|
| A link is guessed or altered | 256 random bits, stored as a hash only, one answer for every kind of failure, and a limit for each address | `security`: "stop working when changed by one character, expired, replaced or revoked, with one and the same answer", "guessing links from one address is slowed down" |
| A link of one visit opens another | The link is bound to its visit | `security`: "about one visit refuses a visitor without its link, another client and a made-up link" |
| An old link stays in someone else's chat | Moving a visit replaces its link, the desk can stop earlier links, and each link ends 30 days after the visit | `booking`: "a client move swaps the private link"; `desk-calendar`: "shares a private link and can stop the earlier ones" |
| The link leaks through the address bar or a referrer | The secret is behind `#`, is removed from the address at once and is never sent in an address | browser `account`: "a private link shows the visit, leaves the address bar, and moves it" |
| Knowing a phone number opens someone's history | A matching name or number claims nothing | `desk-accounts`: "a matching name or phone number claims nothing" |

## Login

| Threat | Control | Proof |
|---|---|---|
| Passwords are guessed | A second factor for staff, limits for each account and address, and one answer for every wrong part | `auth`: "locks out repeated guesses for one account", "needs both factors and never says which one was wrong" |
| A session is stolen or outlives its owner | Tokens are stored as hashes, replaced every hour and ended after 12 hours for staff. Ending a session or an account works on the next request | `security`: "a revoked, an expired and a switched-off account open nothing", "a role that was taken away stops working on the next request"; `auth`: "replaces the token of an ageing session" |
| Requests that cross at the hourly renewal sign someone out, or the old token lives on | The replaced token works until 60 seconds after the new one is first used, then never again | `hardening-session`: "keeps parallel requests signed in, then ends the old token" |
| A recovery link opens an account | A link replaces the password or the authenticator and still asks for the other. Nobody can issue an authenticator link for their own account | `hardening-gaps`, group TBL-006; browser `access`: "someone who lost their authenticator connects a new one with a link and their password" |
| A script reads the session cookie | `HttpOnly`, `Secure` and the `__Host-` prefix | `security`: "cookies cannot be read by scripts or sent from other sites" |
| A shared cache hands a session to someone else | Public answers never look up or renew a session | `security`: "a session renewed by a download reaches the browser, and a public answer never renews one" |
| An invitation is used twice or gives more than was offered | Single use, 72 hours, with the roles fixed by the inviter | `auth`: "an invited person gets exactly the invited role, and an offered link works once", "expired invitations are refused" |

## Shared staff devices

| Threat | Control | Proof |
|---|---|---|
| Someone uses a phone or tablet that was left open | The screen locks after five minutes without use, or by hand, and the server refuses everything except unlocking, also after a reload | `security`: "a locked session opens only the lock"; `care-lock`: "a locked session answers nothing but the lock itself, also for changes and after a reload", "guessing is limited, and a visitor has nothing to unlock" |
| Client data stays on the device | Only the app's own files, the public menu and small preferences are stored. Unsent forms live in memory | browser `recovery-site`: "an unsent form survives a reconnect and is never written to the device"; browser `recovery-desk`: "a visit that reception was typing survives a reconnect and is booked once" |
| A colleague reads what is not theirs | Private care needs an assignment or a stated purpose with an end | `care-private`: "a stated purpose opens one client for a limited time, to be read only", "TBL-055 a correction keeps the author and the earlier text, and the desk never sees formulas or notes" |

## Fake holds

| Threat | Control | Proof |
|---|---|---|
| A script holds every free time | Two open holds and 12 an hour for each visitor, 30 an hour for each address, and holds that end by themselves | `security`: "one address cannot fill the calendar, however many visitors it pretends to be", "one visitor holds two times at most"; `booking`: "an expired hold frees the time without a job and cannot be confirmed" |
| A price or time is altered before booking | The offer is sealed by the server and checked again at confirmation | `booking`: "refuses a quote whose price changed or was tampered with"; `recovery`: "a hold that ran out cannot be brought back by what the client says" |
| Two people get the same time | The database refuses overlapping claims in one step | `booking`: "gives the last unit to exactly one of many simultaneous clients"; browser `recovery-site`: "two guests take the last time at the same moment and exactly one gets it" |

## Uploads

| Threat | Control | Proof |
|---|---|---|
| A harmful file is stored as a photo | The content decides, not the name. Only JPEG, PNG and WebP with a readable size are kept | `security`: "only real pictures of an allowed type are kept, whatever they claim to be" |
| A huge upload exhausts the service | The size is limited while reading, also when the sender does not state it | `security`: "a body over the limit is refused before it is read in full, also without a stated length" |
| A photo reveals a place or reaches the public | Hidden data is refused, files have no public address, and withdrawing consent deletes them | `care-private`: "need permission, a real image and no metadata", "TBL-056 have no public address, and withdrawal takes down the portfolio and deletes the files" |

## Callbacks and background work

| Threat | Control | Proof |
|---|---|---|
| A false or replayed payment callback settles a bill | No callback address exists while automatic confirmation is off. A person checks each payment, and each merchant reference counts once | `ops`: "are off: starting and confirming are refused, nothing changes and there is no callback address"; `finance-deposits`: "lets one merchant reference pay for one booking, however it is typed" |
| An internal event is delivered twice | Each event has a unique key and a lease | `ops`: "a worker crash leaves one recoverable event, which is delivered once" |

Before a real payment provider is connected, add a signature check over the raw body, a limit on age, a stored event id and a replay test for that provider here.

## Outlet isolation

| Threat | Control | Proof |
|---|---|---|
| Staff of one outlet open or change another | Permission is checked for the outlet in the request, for every role | `security`: "of an outlet refuses every role of another outlet, and leaves nothing behind", "that names an outlet in its body or query refuses staff of another outlet" |
| A record of another outlet is named under one's own outlet | Records are looked up together with their outlet | `booking`: "another outlet cannot read or change visits", and the "is closed to other outlets" tests of each area |
| A manager changes where another outlet sells | Each outlet added or removed needs permission there | `security`: "a manager decides only for their own outlet where a service or package is sold" |

| A manager ends the account of someone who also works elsewhere | Permission is needed in every outlet where the person works, whether or not their account has a role there | `limits-access`: "needs permission in every outlet they work in, whatever roles their account has" |
| A manager changes for all outlets what one outlet sells | Membership plans, and the words, price, steps, category and visibility of a service, need permission in every outlet where they count | `limits-access`: "a membership plan is created and changed only by someone who manages plans in all of them", "a service sold in several outlets is edited only by someone who manages the menu in all of them" |
| The desk uses the record of a client who was never there | A booking, group, repeat booking, waiting list entry or sale takes only clients the outlet knows. A client of another outlet is added by their full phone number, and that is recorded with the name of the colleague | `limits-access`: "is refused everywhere the desk can name a client", "works once the desk has found them by their full phone number, and that is recorded" |
| Reception reads the sign-in addresses of colleagues | Only people who manage the team receive them | `limits-access`: "shows sign-in addresses only to people who manage the team" |

## Late fees

| Threat | Control | Proof |
|---|---|---|
| Reception calls a late cancellation the salon's own, so that a friend pays nothing | The visit is cancelled at once. Whoever may waive a fee decides about it, and the deposit or package visit waits. A person who may waive fees decides alone, so an owner without a team is never stuck | `limits-waivers`: "by reception takes effect at once, and the money waits for someone who may waive the fee", "by someone who may waive fees needs nobody else, and is recorded with their name", "covers each late visit of a repeat booking" |
| Reception moves a late visit far ahead and cancels it from there | The move keeps the fee of that moment. Cancelling afterwards asks for the same waiver | `limits-waivers`: "is still asked for after a late visit was moved out of the late window" |

## A client's own data

| Threat | Control | Proof |
|---|---|---|
| Something about an erased client stays behind | Every text column in the database has a decision. A new column fails the test until it has one | `limits-privacy`: "have a decision for every text column in the database", "are all in their own copy, and erasing leaves none of the words anyone typed about them in the whole database" |
| Erasing is used to rewrite the books | The database only lets the typed words be removed. Amounts, dates and accounts stay frozen | `limits-privacy`: "cannot be used to rewrite the ledger, a stock movement or the reason of an early start" |
| The copy a client receives leaves something out | Every table that points at a client is in the copy or in a list with the reason why not. A new table fails the test until it is placed | The second `limits-privacy` test above |

## Public repository

| Threat | Control | Proof |
|---|---|---|
| A key is committed | `pnpm check` looks through every tracked file and stops at a find | `secret-scan.test.mjs`: "finds each kind of secret, at its line", "this repository is clean, and every exception has a reason" |
| Readers learn how limits work | Nothing here depends on secrecy of the code. Keys live in the Worker's secret store | The rows above |
| A preview build reaches live data | Deployment stops when environments share a database | `guard-env.test.mjs`: "a preview build that references the production database is rejected" |

## Accepted for now

- Names and order of menu categories, and which forms a service asks for, are shared by all outlets and can be changed by a manager of one. Every change is in the audit trail.
- Notes that name a client without pointing at them, such as the reason of a cash movement, cannot be found when that client is erased. [Access, privacy and recovery](SECURITY.md#what-erasing-a-client-does) lists them.
- Limits for each address rely on `CF-Connecting-IP`. Cloudflare sets this header itself in production. A salon's shared Wi-Fi counts as one address.
- Someone who knows a team member's sign-in name can use up its attempts and delay a sign-in for up to 15 minutes.
- Attack traffic that never reaches the application, such as a flood of requests, is left to Cloudflare's own protection. The free plan has a daily request limit, which such a flood could use up.
- Reception can move a late visit, make the client's own link and cancel through it. No waiver is asked for then, because a client who cancels online is held to the time and fee they see. The move and the cancellation both stay in the visit's history.

## Open findings

Add what a review finds here, with who could use it, and remove the line together with the change that settles it.

None at the moment.
