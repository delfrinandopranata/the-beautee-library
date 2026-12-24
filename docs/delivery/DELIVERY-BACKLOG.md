# Delivery backlog

The requirements below describe the target. All 100 items start open. Record progress in [progress.json](progress.json) and regenerate the [status table](STATUS.md). Dependencies describe minimum prerequisites. Read the relevant cross-cutting guides before starting.

## Foundation and access

### TBL-001 · Delivery scope

**Owner** · Requires no earlier item

Define first outlet, permitted service categories, guest and staff journeys and launch exclusions. Keep proposed offerings in a draft catalog.

**Accept when** — A fresh account can configure an outlet without inheriting any fictitious clients or prices.

### TBL-002 · Repository bootstrap

**Engineer** · Requires TBL-001

Initialize a strict TypeScript workspace, shared packages, lockfile, local setup, example configuration and repeatable checks. Support an unborn Git branch.

**Accept when** — A fresh checkout installs from the lockfile and runs checks without production credentials.

### TBL-003 · Cloudflare environments

**Engineer** · Requires TBL-002

Separate local, preview and production Worker assets, API routes, database bindings and secrets. Pin compatibility after testing.

**Accept when** — A staging build referencing the production database is rejected before deployment.

### TBL-004 · Relational foundation

**Engineer** · Requires TBL-002

Define D1 constraints, branch-owned records, migrations, foreign keys and indexed lookups for the main transactions.

**Accept when** — Apply from empty and upgrade a previous fixture. Reject a cross-branch appointment resource.

### TBL-005 · Branch configuration

**Owner** · Requires TBL-004

Set timezone, currency, opening windows, holidays, contact channels, booking horizon and cutoffs per location.

**Accept when** — A holiday closes new slots only for the affected outlet and identifies existing visits needing review.

### TBL-006 · Identity and recovery

**Staff** · Requires TBL-003, TBL-004

Support guests, client accounts, staff MFA, invite expiry, session rotation, device revocation and recoverable owner access.

**Accept when** — A revoked staff session fails on its next server call. Recovery does not bypass the required factors.

### TBL-007 · Permission enforcement

**Manager** · Requires TBL-005, TBL-006

Implement branch-scoped permissions for owners, managers, reception, practitioners, stock, finance and clients. Check object access in the API.

**Accept when** — An unassigned practitioner cannot read protected notes by changing a URL. Finance cannot view photos.

### TBL-008 · API contracts

**Engineer** · Requires TBL-004, TBL-007

Use typed versioned commands, strict validation, request IDs, cursors, retry keys, version checks and localized error codes.

**Accept when** — Identical retries return the stored result. Reusing a key with another payload returns a conflict.

### TBL-009 · Audit and job delivery

**Manager** · Requires TBL-008

Commit audit and outbox records with state changes. Add leases, retry limits, dead letters and redacted diagnostics.

**Accept when** — A worker crash leaves one recoverable event. A duplicate delivery cannot send a second receipt when the provider supports idempotency.

### TBL-010 · Feature controls

**Owner** · Requires TBL-005, TBL-007, TBL-009

Give each outlet switches for walk-ins, deposits, online booking, photo capture, marketing and integrations. Start external services disabled.

**Accept when** — Turning off booking stops new reservations while allowing staff to finish existing ones.

## Brand, mobile and inclusion

### TBL-011 · Brand and assets

**Designer** · Requires TBL-001

Use the supplied book and petal symbol, wordmark, typefaces, licensed fonts and campaign image. Provide print and monochrome usage.

**Accept when** — The mark is recognizable at 32 px and the receipt remains legible on monochrome paper.

### TBL-012 · Component system

**Designer** · Requires TBL-002, TBL-011

Map semantic tokens into shadcn/ui components for navigation, fields, status, dialogs, tables and calendars.

**Accept when** — Theme previews show focus, selected, invalid, unavailable and loading states with no color-only cues.

### TBL-013 · Mobile navigation

**Client** · Requires TBL-012

Create service discovery, bookings and account destinations with deep links, useful back behavior and a persistent booking summary.

**Accept when** — Opening a practitioner profile then returning preserves the date, options and quoted total.

### TBL-014 · Reception workspace

**Reception** · Requires TBL-012

Design day, week and agenda views with an accessible drawer for actions and a keyboard alternative to dragging.

**Accept when** — A receptionist can move a visit using only the keyboard and recover from a conflict without losing changes.

### TBL-015 · Adaptive layouts

**Designer** · Requires TBL-012

Support mobile safe areas, landscape tablet reception, desktop management and large text. Contain horizontal scrolling in schedules.

**Accept when** — Test 320, 390, 768, 1024 and 1440 px. No essential action is obscured by the keyboard or footer.

### TBL-016 · Accessibility

**Client** · Requires TBL-013, TBL-014, TBL-015

Target WCAG 2.2 AA. Include semantic time controls, focus restoration, live feedback, reduced motion and readable alternatives to charts.

**Accept when** — A screen-reader user can select a date, hear an unavailable slot and recover using the next choice.

### TBL-017 · Language and locale

**Client** · Requires TBL-012

Ship Bahasa Indonesia and English throughout interfaces, transactional messages and receipts. Format IDR and branch time independently of device locale.

**Accept when** — Changing language midway retains slot and price. A Jakarta visit displays its timezone on a Bali device.

### TBL-018 · Installable web app

**Client** · Requires TBL-013, TBL-015, TBL-017

Build a manifest, icons, shell cache, explicit update handling, installation guidance and offline read-only public catalog.

**Accept when** — Install on iPhone and Android. Offline browsing never displays a confirmed reservation or exposes a prior client.

### TBL-019 · Cross-platform readiness

**Engineer** · Requires TBL-018

Test Safari, Chromium, Firefox and Edge. Isolate optional native shell adapters for sharing, calendar handoff, safe areas and notifications.

**Accept when** — Every core flow has a web fallback when permission is denied. Report any untested native builds separately.

### TBL-020 · Design regression checks

**Designer** · Requires TBL-016, TBL-017, TBL-019

Create a component gallery with real salon fixtures and baseline screenshots for long names, empty days, errors and high contrast.

**Accept when** — A deliberately obscured checkout button fails the layout suite before baselines can be updated.

## Service catalog and capacity

### TBL-021 · Public salon website

**Client** · Requires TBL-005, TBL-011, TBL-017

Publish search-friendly outlet, service, specialist, pricing, directions, contact, accessibility and booking policy pages.

**Accept when** — A draft service and private calendar never appear in sitemap, metadata or public search.

### TBL-022 · Service library

**Manager** · Requires TBL-005, TBL-007, TBL-008

Manage categories, translations, duration, inclusions, preparation, aftercare, price type, visibility and retirement.

**Accept when** — Retiring a service prevents new sales while historic visits retain their original title and terms.

### TBL-023 · Service variations

**Client** · Requires TBL-022

Represent hair length, product quantity, nail removal, finish and optional add-ons with eligibility and timing consequences.

**Accept when** — Selecting removal adds the configured time and price. An incompatible combination is rejected on the server.

### TBL-024 · Practitioner portfolio

**Practitioner** · Requires TBL-007, TBL-022

Publish approved biographies, languages, specialties, schedule hints and portfolio images with separate publication rights.

**Accept when** — A draft profile stays hidden. Withdrawing publication rights removes the affected public image and derivatives.

### TBL-025 · Skill eligibility

**Manager** · Requires TBL-022, TBL-024

Assign verified skills and valid dates to practitioners per service and branch. Provide an any-qualified-professional option.

**Accept when** — An expired assignment blocks new matching slots and flags future reservations for review.

### TBL-026 · Room and equipment register

**Manager** · Requires TBL-005, TBL-007

Model each chair, wash basin, nail station, private room and constrained device as a reservable unit. Include downtime and capabilities.

**Accept when** — Closing one of two chairs reduces availability by one and reports impacted future bookings.

### TBL-027 · Service stages

**Manager** · Requires TBL-023, TBL-025, TBL-026

Define ordered preparation, hands-on work, processing, rinse and cleanup stages. Declare exact resource use for each interval.

**Accept when** — During processing the stylist may be free while the chair stays occupied. Cleanup blocks the next chair start.

### TBL-028 · Pricing and quotes

**Client** · Requires TBL-008, TBL-023

Support fixed prices, disclosed ranges, consultation-only services and price changes accepted by the client before extra work.

**Accept when** — A revised amount invalidates the prior approval. A starting price is never silently treated as a final charge.

### TBL-029 · Packages and courses

**Client** · Requires TBL-008, TBL-022

Build prepaid visit entitlements, expiry rules, redemption reservations, freeze controls and reversals with outlet eligibility.

**Accept when** — Two simultaneous attempts to redeem the final visit produce one successful claim. A timely cancellation restores it once.

### TBL-030 · Publishing and policy versions

**Manager** · Requires TBL-009, TBL-022, TBL-028

Version menus, booking terms, cancellation windows and deposit rules. Preview before activation and retain accepted snapshots.

**Accept when** — A change effective tomorrow cannot rewrite yesterday’s appointment, invoice or consent text.

## Booking engine

### TBL-031 · Rosters and exceptions

**Manager** · Requires TBL-005, TBL-025

Maintain recurring shifts, breaks, leave, training, split shifts and cross-branch travel buffers for shared staff.

**Accept when** — A break in the middle of a service rejects the slot even if the start is free. Overlapping branches are blocked.

### TBL-032 · Availability engine

**Client** · Requires TBL-026, TBL-027, TBL-031

Intersect open hours, roster, skills, stage requirements, blocked units and valid existing claims. Return best next alternatives.

**Accept when** — Fixture yields distinct feasible starts. A single overlapping basin claim eliminates only the affected combinations.

### TBL-033 · Short booking holds

**Client** · Requires TBL-008, TBL-032

Create server-timed, rate-limited holds with explicit expiry, stable ownership and cleanup. Protect all selected staff and equipment atomically.

**Accept when** — Two customers claim the last time. One succeeds. Expiry makes it available without a cleanup job.

### TBL-034 · Confirmation and retries

**Client** · Requires TBL-009, TBL-028, TBL-030, TBL-033

Validate the session, live hold, quote, required deposit and current policy before one atomic confirmation and event write.

**Accept when** — A retry after a lost response returns one booking and one event. Expired holds cannot be revived by client time.

### TBL-035 · Multi-service itineraries

**Client** · Requires TBL-027, TBL-034

Coordinate several services or professionals with order, transition time, resource compatibility and one itinerary summary.

**Accept when** — If the second service cannot reserve its room, no part of the new itinerary commits.

### TBL-036 · Reschedule without loss

**Reception** · Requires TBL-034

Swap the resource set atomically, recheck terms and version, preserve original history and supersede reminders.

**Accept when** — An occupied replacement slot leaves the previous visit fully reserved. Stale edits receive a conflict.

### TBL-037 · Cancellation and no-shows

**Manager** · Requires TBL-030, TBL-034

Apply the accepted cancellation window, grace period, exemptions, release policy and review queue for withheld deposits.

**Accept when** — At the policy cutoff use the documented inclusive boundary. Duplicate cancellation never creates another refund.

### TBL-038 · Waitlist offers

**Reception** · Requires TBL-033, TBL-037

Capture preferred days, time windows, specialists and contact consent. Issue expiring offers in fair order with a claim link.

**Accept when** — A declined or expired offer advances the queue. An offer alone never guarantees a booking.

### TBL-039 · Recurring appointments

**Reception** · Requires TBL-034, TBL-036

Preview a finite series in branch time, flag conflicts, support one or future changes and preserve completed visits.

**Accept when** — A holiday on the third occurrence is shown before save. Editing future visits leaves the past intact.

### TBL-040 · Group bookings

**Reception** · Requires TBL-035, TBL-036

Handle bridal parties or shared visits with individual schedules, private records, group payer and explicit partial-booking decisions.

**Accept when** — A coordinator sees timing and charges without another guest’s consultation answers or photos.

## Client and front desk

### TBL-041 · Guided guest booking

**Client** · Requires TBL-013, TBL-017, TBL-034

Offer service, outlet, practitioner preference, day, time, minimal contact, terms, price and confirmation without mandatory registration.

**Accept when** — A first-time guest completes the journey by phone and receives an opaque management link.

### TBL-042 · Client account

**Client** · Requires TBL-006, TBL-041

Provide profile, verified guest-visit linking, personal appointment history, preferences and scoped receipts.

**Accept when** — A matching display name or unverified phone number alone cannot claim another person’s history.

### TBL-043 · Self-service changes

**Client** · Requires TBL-036, TBL-037, TBL-041

Show the cancellation consequence, refund estimate and viable alternatives before a guest changes a booking.

**Accept when** — A used or revoked management link cannot edit another visit. Confirmation reflects the updated date.

### TBL-044 · Reminders and calendar

**Client** · Requires TBL-009, TBL-034, TBL-043

Offer localized reminders, inbox notices and a private calendar export. Respect contact preferences and deduplicate scheduled sends.

**Accept when** — Rescheduling invalidates queued old reminders. Calendar updates preserve the event identifier and omit sensitive notes.

### TBL-045 · Walk-ins and queue

**Reception** · Requires TBL-014, TBL-034

Create immediate visits using the same claims as online reservations. Show staff capacity and realistic waits with a manual fallback.

**Accept when** — Two desks assigning the last chair cannot both confirm. Waiting guests see no private names.

### TBL-046 · Calendar operations

**Reception** · Requires TBL-014, TBL-032, TBL-036

Build filters by staff, station, status and location. Permit authorized blocking, reassigning and gap search with reasons.

**Accept when** — Moving a ticket into maintenance fails. Agenda and day views agree after refresh.

### TBL-047 · Arrival and check-in

**Reception** · Requires TBL-034, TBL-045

Support code lookup, early arrival, late arrival, intake readiness, queue status and private client verification.

**Accept when** — An early arrival checks in without consuming another customer’s station. Duplicate check-in is harmless.

### TBL-048 · Client preferences

**Practitioner** · Requires TBL-007, TBL-042

Record optional preferences for products, communication, accessibility and quieter appointments with restricted visibility.

**Accept when** — An assigned specialist sees necessary preferences. A public display and marketing export do not.

### TBL-049 · Consultation forms

**Practitioner** · Requires TBL-007, TBL-022, TBL-047

Implement versioned intake questions, conditional fields, restricted answers and practitioner review of flagged responses.

**Accept when** — Changing a form version retains earlier answers and prompts a new review when policy requires it.

### TBL-050 · Consent records

**Client** · Requires TBL-009, TBL-030, TBL-049

Separate agreement to service terms, private photos, public portfolio use and marketing. Keep version, purpose, timestamp, withdrawal and actor.

**Accept when** — Declining optional marketing or photography does not block an otherwise eligible appointment.

## Practitioner workspace

### TBL-051 · Practitioner day view

**Practitioner** · Requires TBL-007, TBL-046, TBL-047

Display assigned appointments, buffers, rooms, preparation notes and outstanding intake steps. Provide a private lock screen.

**Accept when** — A substitute receives access only after reassignment. Old assignments lose access on refresh.

### TBL-052 · Service readiness

**Practitioner** · Requires TBL-049, TBL-050, TBL-051

Configure required consultations, owner-approved prerequisites and validity checks for each service. Escalate missing prerequisites to trained staff.

**Accept when** — The start action blocks when required reviews are absent. No automated medical clearance is issued.

### TBL-053 · Stage timers and handoff

**Practitioner** · Requires TBL-027, TBL-051, TBL-052

Track started, paused and completed stages using server timestamps, handover notes and accountable practitioner identity.

**Accept when** — Reloading a tablet preserves elapsed time. A duplicate completion cannot consume product twice.

### TBL-054 · Overruns and recovery

**Reception** · Requires TBL-036, TBL-046, TBL-053

Detect delayed visits against upcoming claims and offer reassignment, client contact or a feasible new time.

**Accept when** — Extending into another reservation requires a conflict resolution and never silently displaces a guest.

### TBL-055 · Service history

**Practitioner** · Requires TBL-007, TBL-053

Maintain dated formula references, product lots, client preferences and outcome notes for authorized staff with version history.

**Accept when** — A correction preserves the author and prior version. Reception cannot see restricted formulas or notes.

### TBL-056 · Private photo vault

**Practitioner** · Requires TBL-010, TBL-050

Model purpose-bound before and after sets, capture permission, metadata removal, controlled access and deletion. Disable uploads until protected storage exists.

**Accept when** — Direct public access fails. Revocation removes publication and stops new access to affected assets.

### TBL-057 · Sanitation and reset

**Practitioner** · Requires TBL-026, TBL-053

Record room turnover, cleaning tasks, equipment status, blocked resources and completion responsibility.

**Accept when** — An unfinished mandatory reset prevents reuse, even after the predicted buffer ends.

### TBL-058 · Extra service approval

**Client** · Requires TBL-028, TBL-034, TBL-053

Quote extra time and material before work. Require client acceptance, new availability and the appropriate staff permission.

**Accept when** — A declined treatment upgrade leaves price, chair duration and stock reservations unchanged.

### TBL-059 · Completion and aftercare

**Client** · Requires TBL-053, TBL-057, TBL-058

Close all stages, record actual service duration, provide approved localized care notes and suggest a rebooking window.

**Accept when** — Only the delivered service version supplies aftercare. A new booking still checks fresh availability.

### TBL-060 · Complaints and corrections

**Manager** · Requires TBL-036, TBL-059

Link complaint, private notes, assigned resolver, redo appointment, goodwill credit and outcome to the original visit.

**Accept when** — A corrective appointment consumes real capacity and is distinguishable from a new revenue sale.

## Checkout and finance

### TBL-061 · Salon POS

**Reception** · Requires TBL-028, TBL-059

Build appointment checkout and retail-only sales. Include services, products, authorized adjustments, split providers and a frozen receipt snapshot.

**Accept when** — An unapproved extra cannot reach the invoice. A counter product sale needs no appointment.

### TBL-062 · Deposit handling

**Finance** · Requires TBL-008, TBL-030, TBL-034

Track requested, pending, verified, applied, released, refunded and disputed deposit amounts as separate events with references.

**Accept when** — A late deposit after hold expiry enters review. It cannot force a reservation or count twice as revenue.

### TBL-063 · Cash and QRIS

**Reception** · Requires TBL-061, TBL-062

Support cash, manually verified merchant QRIS, external card terminal references and split tenders. Use a disabled provider adapter for later automation.

**Accept when** — A client screenshot never settles a payment. The same verified merchant reference cannot fund two bookings.

### TBL-064 · Invoice and receipt

**Client** · Requires TBL-063

Render accessible digital and 58 or 80 mm receipts with line items, discounts, deposit allocation, tax breakdown, tips and remaining balance.

**Accept when** — Totals reconcile to the payment ledger. Reprinting preserves the original number and excludes consultation data.

### TBL-065 · Tax and discounts

**Finance** · Requires TBL-028, TBL-061

Implement configurable inclusive or exclusive rates, promo priority, fixed or percentage caps and deterministic rounding in whole rupiah.

**Accept when** — Allocated line amounts sum exactly to the invoice. An updated rate cannot change a posted sale.

### TBL-066 · Refund and void

**Manager** · Requires TBL-063, TBL-065

Handle partial or complete refunds, cancellations, payment failures and reversals with reason, authority and original tender references.

**Accept when** — Parallel refunds cannot exceed the collected amount. Repeated requests reverse loyalty and commission only once.

### TBL-067 · Tips and commission

**Finance** · Requires TBL-061, TBL-066

Version commission basis per service, product and practitioner. Allocate shared work and tips separately and track approved reversals.

**Accept when** — A split sums to the agreed pool after rounding. A later refund posts a linked adjustment to the next open period.

### TBL-068 · Cash drawer

**Reception** · Requires TBL-063, TBL-066

Support register opening float, cash in and out, change, counted close, variance notes and supervisor signoff.

**Accept when** — Cash refunds reduce expected drawer total. QRIS payments and tips paid digitally never inflate it.

### TBL-069 · Ledger and settlement

**Finance** · Requires TBL-062, TBL-066, TBL-068

Use source-linked balanced journals, deposit liability, provider clearing, fees, bank matching, exception queues and closed periods.

**Accept when** — Every posted journal balances. Importing the same settlement twice does not duplicate fees or bank receipts.

### TBL-070 · Membership and gift credit

**Owner** · Requires TBL-010, TBL-029, TBL-069

Support membership terms, recurring benefits, gift balances, freezes and cancellation. Gate stored value and paid renewal until authorized.

**Accept when** — Two redemptions cannot overspend the available balance. Disable issuance without breaking existing reconciliation.

## Salon operations

### TBL-071 · Retail and consumables

**Stock** · Requires TBL-004, TBL-007

Separate sellable product, back-bar stock, samples and supplies. Define base units, conversions, SKU, cost and lot tracking.

**Accept when** — One 1 L bottle received and 35 mL consumed leaves 965 mL in the correct location.

### TBL-072 · Service recipes

**Stock** · Requires TBL-053, TBL-071

Version expected use by service and variation. Capture actual consumption, lot and responsible practitioner at the correct stage.

**Accept when** — A replay consumes one dose. A refund after treatment never automatically restocks an opened product.

### TBL-073 · Purchases and receiving

**Stock** · Requires TBL-071

Manage suppliers, purchase approvals, partial receiving, discrepancies, invoice references and unit cost history.

**Accept when** — Receiving half a purchase order twice with the same receipt ID records only the first delivery.

### TBL-074 · Stock controls

**Stock** · Requires TBL-071, TBL-073

Track expiry, quarantine, transfers, breakage, counts, approved adjustments and reorder hints per outlet.

**Accept when** — A recalled lot is excluded from sale and use. In-transit quantities reconcile across both branches.

### TBL-075 · Equipment maintenance

**Manager** · Requires TBL-026, TBL-046

Record service dates, faults, downtime, repairs, operator checks and affected customer follow-up.

**Accept when** — Taking a device offline prevents new holds and lists the bookings that require intervention.

### TBL-076 · Staff lifecycle

**Manager** · Requires TBL-006, TBL-007, TBL-025

Implement invite, branch assignment, role changes, skill evidence, termination, reassignment queue and access reviews.

**Accept when** — Offboarding revokes sessions and moves future appointments to an explicit reassignment list.

### TBL-077 · Attendance and leave

**Manager** · Requires TBL-031, TBL-076

Track clock events, break time, overtime review, leave approvals and schedule effects. Export approved hours.

**Accept when** — Approved leave marks overlapping visits for action. An edited timesheet preserves its original entry.

### TBL-078 · Payout statements

**Finance** · Requires TBL-067, TBL-077

Combine approved commission, adjustments, tips and attendance references into period statements with restricted exports.

**Accept when** — A practitioner sees only their statement. Locked periods cannot be silently recalculated.

### TBL-079 · Salon expenses

**Finance** · Requires TBL-069, TBL-073

Capture location, date, category, supplier, amount, approval and ledger reference for rent, supplies and other operating costs.

**Accept when** — An approved expense posts once. A purchase already capitalized as stock is not counted twice.

### TBL-080 · Opening and closing

**Manager** · Requires TBL-057, TBL-068, TBL-075, TBL-077

Combine drawer, chair readiness, sanitation, staffing, exceptions, outstanding invoices and closing responsibilities.

**Accept when** — A shift with an unexplained variance cannot silently close. The next manager sees the handover.

## Retention and reporting

### TBL-081 · Client relationship tools

**Manager** · Requires TBL-042, TBL-048, TBL-050

Create duplicate review, client merge history, segmentation, contact preferences, last visit and next rebooking windows.

**Accept when** — Shared phone numbers never auto-merge different clients. A merge preserves original consent provenance.

### TBL-082 · Loyalty rewards

**Client** · Requires TBL-066, TBL-081

Keep immutable earn, expire, redeem and refund records with policy snapshot and earned-value caps.

**Accept when** — Replaying checkout awards points once. Refunding a qualifying line reverses the associated benefit.

### TBL-083 · Campaigns and vouchers

**Manager** · Requires TBL-065, TBL-081

Schedule off-peak offers, referral codes, target restrictions, caps and non-stacking rules. Preview contribution margin.

**Accept when** — The last eligible code redemption commits once. Promotional discount cannot exceed the eligible price.

### TBL-084 · Automated follow-up

**Manager** · Requires TBL-044, TBL-050, TBL-081

Build rebooking nudges, missed-visit follow-up and opt-in campaigns with frequency limits and suppression at dispatch.

**Accept when** — A client withdrawing consent after scheduling receives no campaign. Booking reminders remain separately controlled.

### TBL-085 · Reviews and referrals

**Client** · Requires TBL-059, TBL-060, TBL-082

Request verified feedback, allow private complaints and moderate explicitly approved public testimonials. Release referral rewards after eligible visits.

**Accept when** — A private complaint never appears on the public profile. Self-referrals cannot earn a credit.

### TBL-086 · Owner dashboard

**Owner** · Requires TBL-069, TBL-072, TBL-079

Report booked value, earned sales, deposits outstanding, retail, cost, expenses and operating result with source links.

**Accept when** — Dashboard totals match the same period and outlet ledger. Incomplete data is labeled with a cutoff.

### TBL-087 · Capacity analytics

**Manager** · Requires TBL-027, TBL-037, TBL-053

Calculate staff utilization, chair occupancy, blocked minutes, lead time, cancellations, no-shows and waitlist conversion.

**Accept when** — A processing interval contributes to chair occupancy without overstating practitioner hands-on time.

### TBL-088 · Retention reporting

**Manager** · Requires TBL-059, TBL-081

Define first and return visits, cohort retention, repeat service rate, rebooking before departure and channel attribution.

**Accept when** — Use completed visits and mature cohorts. A never-attended cancellation is excluded from retention.

### TBL-089 · Inventory and margin reporting

**Owner** · Requires TBL-067, TBL-072, TBL-074, TBL-086

Compare actual product usage with recipe, cost, wastage, staff allocation and service-level contribution.

**Accept when** — A product price change cannot rewrite historical margin. A missing cost displays as unknown.

### TBL-090 · Custom reports

**Finance** · Requires TBL-007, TBL-086, TBL-087, TBL-088, TBL-089

Build saved filters, allowlisted dimensions, bounded exports, currency and timezone metadata, formula-safe CSV and access logs.

**Accept when** — Changing a saved report filter cannot access another outlet. CSV text cells starting with formulas remain inert.

## Assurance and release

### TBL-091 · Privacy center

**Client** · Requires TBL-050, TBL-056, TBL-081

Provide purpose history, withdrawal, verified access and correction requests, retention schedule, restricted deletion and redaction workflows.

**Accept when** — An export excludes other guests. Restricted transaction records remain segregated when a profile is anonymized.

### TBL-092 · Security verification

**Engineer** · Requires TBL-007, TBL-008, TBL-009, TBL-033

Threat-model guest links, login, staff devices, fake holds, file uploads, webhooks and tenant isolation. Add defensive tests and secret scanning.

**Accept when** — Cross-branch requests, revoked sessions, replayed callbacks and invalid origins fail safely with redacted audit data.

### TBL-093 · Offline and failure recovery

**Reception** · Requires TBL-018, TBL-034, TBL-063

Show network state, read-only cached public data, safe unsent drafts and reconciliation when the server state is uncertain.

**Accept when** — An outage cannot confirm a contested appointment. Reconnecting after a timeout retrieves the existing operation result.

### TBL-094 · Quota and load controls

**Engineer** · Requires TBL-003, TBL-009, TBL-032

Track Worker requests, CPU, D1 reads, writes and storage, including cron and preview traffic. Pause nonessential jobs under pressure.

**Accept when** — Replay a measured busy day. Show headroom for each limit and a tested manual fallback for service interruption.

### TBL-095 · Production monitoring

**Engineer** · Requires TBL-009, TBL-062, TBL-094

Use redacted request IDs, failure rates, stuck holds, job age, conflicts, reconciliation gaps, release markers and escalation instructions.

**Accept when** — Simulate a failed notification and late payment. Each can be traced without personal data in logs.

### TBL-096 · Backup and recovery

**Engineer** · Requires TBL-004, TBL-069, TBL-091

Document protected exports, backup ownership, database recovery and a restore drill in an isolated environment.

**Accept when** — Verify bookings, active claims, consent, open deposits and balanced journals after restore. Record elapsed recovery time.

### TBL-097 · Continuous delivery

**Engineer** · Requires TBL-002, TBL-003, TBL-008

Run reproducible installs, type checks, security checks, migration rehearsal, unit tests, interface checks and build before promotion.

**Accept when** — A broken migration blocks release. Production secrets are unavailable to untrusted previews.

### TBL-098 · Acceptance suite

**QA** · Requires TBL-020, TBL-043, TBL-064, TBL-078, TBL-090, TBL-092, TBL-093, TBL-097

Automate guest, reception, practitioner, manager and finance flows. Test failure cases, locales, offline behavior and simultaneous last-slot claims.

**Accept when** — Record distinct outcomes for automated tests, physical devices, merchant checks and blocked items. Fail critical regressions.

### TBL-099 · Pilot outlet onboarding

**Owner** · Requires TBL-080, TBL-091, TBL-095, TBL-096, TBL-098

Validate real catalog, staff, branch settings, resource capacity, pricing, consent wording and recovery contacts. Train staff on a private staging day.

**Accept when** — A rehearsal covers arrival, chair handoff, a deposit, checkout, cancellation and closing. Sample data never reaches production.

### TBL-100 · Release and handover

**Owner** · Requires all preceding items

Complete the full backlog, deploy within authorized limits, smoke-test booking through settlement, review access and hand over runbooks.

**Accept when** — All 99 predecessors have evidence. Record actual release identity, pilot outcome and rollback proof. Unavailable external checks stay open.
