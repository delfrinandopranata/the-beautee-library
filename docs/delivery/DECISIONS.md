# Decision log

| Topic | Initial choice | Reconsider when |
|---|---|---|
| Owner brief | The Beautee Library, new GitHub repo, Claude delivery | The owner changes scope |
| Operating market | Indonesia, IDR, bilingual, salon time | Actual location and customer base are known |
| Delivery | Installable mobile web first, optional native shells | A verified capability requires a native bridge |
| Scheduling | Explicit stage reservations against global resource IDs | Real calendars require more granular timing |
| Offline | Public cache and drafts only, authoritative confirmation online | A separately tested offline authority becomes available |
| Cost | Workers Free and D1, no mandatory metered add-ons | Owner explicitly revises the budget |
| Payment | Cash and manual merchant verification initially | Merchant credentials and automatic reconciliation are validated |
| Daily allowance | 80% for production, 20% for preview. Public booking pauses at 95% (2026-12-24, TBL-094) | Measured use shows another split, or a second outlet opens |
| Losing a race for a place | The server looks for another free person or chair up to three times before it refuses (2026-12-24, TBL-032) | Logs show repeated retries |
| Currency | One per salon, rupiah or ringgit, because all outlets share one price list. Amounts are whole rupiah or sen (2026-12-24, TBL-005). Alternative: a price list per outlet. The owner may switch until a visit, bill or delivery exists. Prices then keep the number they were typed with, as new versions. Cash that settles a ringgit bill is rounded to the nearest 5 sen, see Cash rounding. Rollback: migration 0015 only replaces the column check | Outlets in two countries share one installation |
| Unbilled visits | `visits.billed`, kept by triggers on invoices, instead of a search through recent invoices (2026-12-24, TBL-094). Rollback: drop the triggers, index and column and restore the search | A visit may have several bills |
| Private media | Disabled by default | Access controls, lawful basis, retention and approved storage are demonstrated |

### 2026-12-24 · Asking for feedback is a service message (TBL-085)

Decided by Claude. Two hours after a completed visit the client is asked once how it was.

- **Choice:** a service message, not marketing. It concerns only the visit that took place, carries no offer, code or referral, and is sent once. `docs/product/CLIENT-CARE.md` keeps marketing permission and publication apart from the visit, so this message needs no marketing consent and uses the client's choice for visit messages. A client who chose no messages is never asked. Publishing a review still needs its own agreement in the form.
- **One place:** a client with an account finds it there. Anyone else is put on the desk's list of messages to pass on, if they chose WhatsApp, phone or email.
- **Left out:** when a review exists, or a complaint about the visit is open. Both are checked when the message is due and again before reception passes it on.
- **Alternative considered:** treat it as marketing. Most clients would then never be asked, and unhappy ones would be missed.
- **Existing records:** visits completed before this change are not asked. No schema change.
- **Rollback:** remove the two event handlers in `apps/api/src/modules/crm/reviews.ts`. Waiting events then end as `no_handler`.
- **Reconsider when:** the salon's own privacy review classifies it differently.

For each change record the date, owner or agent, alternative considered, rationale, effect on existing records, rollback method and affected task IDs. Actual fee schedules, refund terms, hours, staffing and private-data policy remain salon inputs.

## Security review, 24 December 2026

Made by the security thread. Each can be undone by reverting the commit that names the task.

| Topic | Choice | Considered | Effect on existing records | Tasks |
|---|---|---|---|---|
| Access to private care records | Only owners, managers and practitioners can hold a grant | Let a manager decide for reception | Open grants of other roles stop working | TBL-007, TBL-055 |
| Session change | The old token works until 60 seconds after the new one is used | Change the token without a pause, which signed people out | None | TBL-006 |
| Lost authenticator | An owner's link plus the password. New recovery codes, other sessions end | Reset both at once, which lets one link open an account | None | TBL-006 |
| Terms that change after a quote | The client reads the new terms before the hold or the booking | Honour the old quote for 30 minutes | None | TBL-034 |
| Wrong approved expense | Finance reverses its journal | Edit or delete the expense | None, the original stays | TBL-079 |
| Statement line seen before | It becomes an exception and is not posted again | Refuse the whole statement | None | TBL-069 |
| Backups | Encrypted file made by the owner, with a restore drill | A scheduled copy to R2, which the Free operating plan keeps off | None | TBL-096 |
| Ended invitations, queue entries without a visit | Removed after 30 days, the owner can change it | Keep them | Older ones are removed by the next runs | TBL-091 |

## Limits in booking, team and stock, 24 December 2026

Made while closing known limits. Each can be undone by reverting the commit that names it.

| Topic | Choice | Considered | Effect on existing records | Tasks |
|---|---|---|---|---|
| Shorter opening hours or a nearer booking limit | Confirmed visits keep their time and join the list to decide. The screen says how many before it saves | Refuse the change while visits exist, or move them | None | TBL-005, TBL-046 |
| Series beyond the booking limit | Not listed, because a repeat booking may reach further on purpose | List every later visit | None | TBL-039 |
| Handing a service to someone off shift | Allowed. Those on shift come first and the others are marked | Forbid it, which leaves nobody to take over when a stand-in has no roster | None | TBL-053 |
| Online start times | Only times on the outlet's grid. The desk may still book in between | Round the time | None | TBL-032 |
| Cancelling after arrival | Reception does it | Keep it online until the start time | None | TBL-037, TBL-043 |
| Birthdays on 29 February | Greeted on 28 February in other years | 1 March | None | TBL-084 |
| Leave across New Year | Each day counts in its own year | Count all in the first year | Earlier requests are split by calendar days | TBL-077 |
| Delivery without a cost | Stays unknown, also for a lot it joins | Count it as free | None, zeros already saved stay | TBL-073 |
| Pace of messages | Up to 40 every five minutes until the day has used 60% of its allowance | A paid plan, or 20 every 50 minutes | None | TBL-083, TBL-094 |
| Deposit not paid after a waiting list offer | The client goes back to their place and the next person gets the time | Take them off the list | None | TBL-038 |
| Gift codes at the till | Only codes that lead nowhere count towards the 20 in 15 minutes | Count every use | None | TBL-070 |
| Cash rounding in ringgit | Only the cash that settles a bill is rounded to 5 sen, the difference goes to account 5510, and part payments in cash are in steps of 5 sen. Refunds of one cash payment add up to exactly the cash received | Round every way of paying at the counter. Bank Negara Malaysia rounds the total bill and does not name cash only | Migration 0016 adds a column that is 0 for earlier payments | TBL-005, TBL-066 |
| Ending a bill that is not paid in full | Void once every payment went back, or write off the rest to account 5700. Packages, memberships and gift cards cannot be written off, because they were never handed out | Leave it open | None | TBL-066, TBL-067 |
| Second person in a salon of one | Voids, write-offs, refunds, expenses, drawer differences, manual journals and changes to one's own earnings need a second person. A commission rate for oneself is set by a colleague. With no other active person who may approve, one person does both and it is marked in the list and the history | Lock the owner out | Migration 0016 | TBL-067, TBL-069, TBL-078 |
| Money that arrives after a bill is done | Kept apart in account 2900 with a link to its bill, then given back as a refund. A payment above what is owed is kept apart as a whole, so the bill stays open | Split it over the bill and the rest | None | TBL-066 |
| Client of another outlet at the desk | Found by the full phone number only, and choosing them is recorded with the colleague's name | Forbid it, or show clients of all outlets | None | TBL-034 |
| Late cancellation called the salon's own | Cancelled at once. Someone who may waive fees decides about the fee, and the deposit waits | Trust reception, or block the cancellation | None, earlier ones stay as they were | TBL-037 |
| Shared plans and services | Membership plans and services sold in several outlets are changed by someone who manages all of those outlets | A copy for each outlet | None. A manager of one outlet asks the owner | TBL-022, TBL-070 |
| Sign-in addresses of colleagues | Only people who manage the team see them | Show them to everyone | None | TBL-006 |
| Typed reasons next to money when a client is erased | The words are removed, amounts and accounts stay | Keep the reasons | Three triggers allow removing words only | TBL-091 |

## Finding things and booking on a phone, 25 December 2026

| Topic | Choice | Considered | Effect on existing records | Tasks |
|---|---|---|---|---|
| Opening any page quickly | One "Go to" panel, with Ctrl K or ⌘K, and the same field on top of the phone menu | A shorter menu, which hides pages that some roles need | None | TBL-013, TBL-014 |
| Looking up people there | Only on Enter, with the desk's own search and its permissions. Pages are matched on the device | Search on each letter, which reads the client list many times | None | TBL-007, TBL-094 |
| Today's figures in the overview | A plain note while the day runs. The warning stays for work that waits | A warning on every normal day | None | TBL-086 |
| Days in guest booking | A week as one row of small day cards, so start times show on the first screen of a phone | Chips with full dates, which took four rows, or a month calendar, which needs more taps | None | TBL-015, TBL-041 |
| Days at the desk and in the roster | The same day cards. A new visit starts at today, keeps the date field for dates further away, and steps a week at a time | Only the date field, which takes several taps for tomorrow, or three rows of chips in the phone roster | None | TBL-031, TBL-046 |
| Changing the day of a visit | The same day cards for clients and for the desk, and the times open at the part of the day the visit has now | Only the date field, with the morning open for every visit | None | TBL-036, TBL-043 |
| Finishing a new visit or a group visit on a phone | One bar at the bottom names what is missing and leads there, then books. It takes the place of the menu bar on those pages | The button after the last field, more than two screens down, or a form in steps, which hides the choices already made | None | TBL-036, TBL-040, TBL-046 |
| A link with a day that does not exist | The page opens on today, through one shared check in `lib/dates.ts` | An error page, which leaves a guest with a cut-off booking link nowhere | None | TBL-093 |
| Closing holds that ran out | The scheduled job also asks the database's clock, as confirming does | Trusting the time given to the run, which let a run dated ahead close a live hold | None | TBL-034 |
| The till on a phone | The total stands under the client's name with the button beside it, payment methods and bill actions fill two columns, and discarding a bill moved below its total | Buttons in uneven rows, with discarding above the items | None | TBL-020, TBL-061 |
| Later visits in My day on a phone | Time and status share the first line, and the client and service follow | The status on a line of its own under the time | None | TBL-051 |
| A guest returning to a visit | A field to paste the private link, under Visits and wherever a link is missing | Keeping the link on the device, which would open the visit to the next person who uses it | None | TBL-043 |
| Parts that hide when they have nothing to say | A part whose answer failed says so by name and offers another try. The small counts in the menu stay quiet | Silence, which looks as if all is well | None | TBL-093 |
| Opening a guest page on a slow line | The files of the page in the address and the mark are fetched next to the app, and the first drawing waits up to a second for that page | Finding the page only once the app runs, and a loading sign that holds a page back after it arrived | None | TBL-041 |
| Labels in large text | A label keeps to one line until the person's own text size leaves a screen narrower than 20 times that size, and then it wraps. The client menu stops growing at 17 px, as the team's does at 15 px | Labels that never wrap and run off the screen | None | TBL-015 |
| Closing a panel by accident | Escape or a tap beside a panel asks first once something was written in it. The close button closes at once | Losing the words, or asking every time | None | TBL-015 |
| The back button while a panel is open | It closes the panel, or asks first once something was written, and the page stays | Leaving the page together with the panel | None | TBL-015 |
| A short screen, such as a phone held sideways | The team's top bar and a panel's heading scroll away; the menu and a panel's buttons stay | Bars that take a third of the height | None | TBL-015 |
| High contrast colours, such as contrast themes on Windows | Main buttons get an edge. The chosen tab, a switch that is on and the marked menu item use the system's highlight colour | Leaving it to backgrounds, which that mode removes | None | TBL-015 |
| Codes, references and page addresses on a phone | The field leaves them exactly as typed, without capitals, correction or suggestions. Every field keeps text of 16 px, so an iPhone does not zoom in | Smaller text in long codes | None | TBL-015 |
| Faults in a form | Written under the field in the language of the app, and the first one gets the focus. The text leaves once the fault is gone | The browser's own message, which comes in the browser's language and covers the page | None | TBL-012, TBL-015 |
| A session of the team that ends by itself | The sign-in covers the page, and the same person finds what they had written. Anyone else starts afresh, and five minutes without a touch still take the page away | The sign-in page, which loses a half-written form | None | TBL-006 |
| Booking online when today has no time left | The page opens on the first day that has one and says so, unless the guest chose a day | An empty day with buttons to later ones, every evening | None | TBL-032, TBL-041 |
| Sharing a service or a person | The button shares the page under `/s/`, which chat apps can read, so the link arrives with a name, a description and a picture | Sharing the address of the app, which arrives bare, or drawing every page on the server, which uses the free allowance | None | TBL-021 |
| Price bar on a narrow phone | The button takes its own line when the price does not fit beside it, and the page ends above the bar | A price that breaks inside its number, or smaller text | None | TBL-021 |
| Staff bar when the names are too long for the phone | The pages in it scroll and Menu, which leads to all of them, stays in view | Smaller names, or fewer pages for everyone | None | TBL-013 |
| Leaving a page of the team with something not saved: a new visit, a client, treatment or complaint note, a form, the till settings, the closing of the day | It asks first, as the service editor does, also on a reload. An opened notes tab keeps its words while another tab shows | Losing what a client said on the phone, or keeping a client's details on a shared computer | None | TBL-014 |
| The question who is signed in gets no answer on a page of a client | The page says so and offers to ask again | Asking someone to sign in who already is | None | TBL-093 |
| Refreshing a page keeps failing while the browser still counts as online | A strip says from when the information is and offers to ask again. A part that cannot be loaded says so instead of staying away | Hiding what is shown, which reception still needs, or silence | None | TBL-093 |
| Reception changes a repeating visit or a group while its dates are still being checked | Only the answer to what is on screen counts. An older answer that arrives later is dropped | Holding the page until the check is done | None | TBL-039, TBL-040 |
| A panel is closed while its change is still being saved | It stays until the answer is there, for at most ten seconds, and says so | Closing it, which looks like taking the change back and could later close the next panel with what was written in it | None | TBL-014 |
| An outlet that is not open yet | The calendar and the overview say how many steps are left and lead to them. Pages without a team, chairs or services say what to add first | An empty page, or a filter or closing named as the reason although there was none | None | TBL-005 |
| A list that is longer than its page shows, such as unpaid bills, refunds, reviews or a client's visits | It says so with a button that shows more, up to 500 rows, and the rows on screen stay while they load | Stopping at a fixed number without a word, or pages with numbers | None | TBL-015, TBL-066, TBL-081 |
| The expenses of a period | The total is added up by the server over all of them | Adding up the rows on screen, which left out some in a long month | None | TBL-072 |
| Deposits to give back or to decide about | Only visits that still need something are read, so a finished one never takes the place of an open one | The latest 200 visits with a deposit, of which most are done | None | TBL-062 |
| Older points, packages, credit and reviews on the client's side | The same button as in the team's lists. What can still be used comes first, and credit without money is left out before the list is cut | A fixed number of rows, which could hide credit behind used-up ones | None | TBL-061, TBL-083, TBL-084 |
| Where a client finds their points | On the page with their packages and credit, and on each visit | Only on the page of a visit | None | TBL-084 |
| The photograph on the first page | A laptop fetches only its own crop | One address on the image itself, which made a laptop fetch the phone's photograph as well | None | TBL-093 |
| The Indonesian word for money kept at the salon | Saldo | Kredit, which also means a loan and stood beside saldo on the same pages. The books keep debit and kredit | None | TBL-006 |
| A day more than half a year away | It carries its year | A day and a month, which in a long history could be of any year | None | TBL-006, TBL-021 |
| The filter of the calendar | A button beside Agenda, Day and Week, which looks different while a filter is on. The fields open below the day and can be put away while the filter stays on | A line of its own above the visits, which pushed them down on a phone and could not be closed | None | TBL-036 |
| A row of tabs that does not fit | It fades out on the side where there is more | A cut through the last word, or nothing at all when the cut fell between two tabs | None | TBL-013 |
| A page without a place in the bar at the bottom | Menu stands out, since the page is found there | Nothing in the bar standing out | None | TBL-013 |
| An address of the team that does not exist or is not for this role | A button leads to the first page of the person's own menu | Only a sentence that names the menu | None | TBL-013 |
| The next visit after a finished or paid one | One button copies the client, the services with their options and the practitioner, and opens the day on which the first service is due again. It stands on the paid bill and on a visit that is under way or over | Choosing everything again on an empty page | Reception still picks the time and explains the terms | TBL-036, TBL-061 |
| Book again, for a client | It keeps every service, option and practitioner, at the same outlet. What is no longer offered is left out | Only the first service, without its options | None | TBL-043 |
| The client's number on a visit | It can be called or written to in WhatsApp, and the client's page is one tap away | Only a call | None | TBL-036, TBL-093 |
| The bar at the bottom for a practitioner | My day, My hours, Clean-up and Products & stock | The first four pages of the menu, with Record access, which is rarely needed, and without My hours | None | TBL-013, TBL-077 |
| Clocking in | It can also be done from My day, by someone who works today and has not clocked in yet | Only on My hours | None | TBL-077 |
| My day without visits | It names the day of the next one and opens it | Only that there are none | None | TBL-051 |
| The boxes on the day sheet | Arrived and Paid are ticked where the app already knew it, so nobody is asked to pay twice | Always empty boxes | A sheet printed earlier does not know what came later, which its time says | TBL-094 |
| The bar at the bottom for whoever keeps the stock | Products & stock, Purchases, Transfers and Stock counts, and the first of them is where they start. The finance role keeps the first pages of its own menu | Expenses first, and My hours in front of the pages about money | None | TBL-013, TBL-074 |
| A product that runs low | It can be ordered from the shelf, all low products at once, or from its own page. A line of the order says what is left | Only from Purchases, without what is left | None | TBL-073, TBL-074 |
| What is already ordered | It counts for the reorder level from the moment the order is written, also before approval, and the shelf shows it | Low products stayed on the list to order until they arrived, so they could be ordered twice | An order that never comes has to be finished by hand before the product is suggested again | TBL-073, TBL-074 |
| A product with nothing left | It says so, also when nobody set a reorder level | Only a zero | None | TBL-074 |
| The bar at the bottom for whoever keeps the books | Overview, Expenses, Settlements and Ledger. They start on the overview, which says what waits | Till first, where the finance role can sell nothing | None | TBL-013, TBL-069 |
| What waits for finance | Expenses to approve and payments on a statement that match nothing are listed under Needs attention. Nobody is reminded of their own expense, unless there is no one else who could approve it | Only found by opening each page | None | TBL-079, TBL-086 |
| Rejecting an expense | It needs a reason, which the sender can read | A rejection without a word | Older rejections have no reason | TBL-079 |
| An expense sent by mistake | The sender withdraws it while it waits, without a reason | Only someone who approves expenses could reject it | None | TBL-079 |
| The provider of a statement | Filled in from the newest statement of the same way to pay | Typed again each time | None | TBL-069 |
| What needs attention | It also lists leave, corrected hours, refunds to approve and to send, cash differences, bills to cancel or write off, journals, changes to earnings, purchase orders and stock counts. Each opens the page where it is decided | Ten kinds of requests could only be found by opening their page | None | TBL-086, TBL-074, TBL-077 |
| Who is told about a request | Only someone who may decide on it. The person who asked is told only where the rules let them approve it themselves | Everyone with the permission | None | TBL-086 |
| The bell of a manager, an owner and finance | It repeats that list on every page, read only once it is opened | Only on the overview | The number on the bell counts notices, not this list | TBL-086 |
| The answer to a request | Whoever asked is told in the bell when someone else decides: refunds, refunds that could not be sent, expenses, bills to cancel or write off, late cancellations, cash differences, journals, changes to earnings, purchase orders and stock counts. Each notice opens its page | Only leave and corrected hours were answered | A notice about earnings names no amount and no person | TBL-066, TBL-068, TBL-069, TBL-073, TBL-074, TBL-078, TBL-079 |
| A client who joins the waiting list again | For the same services on overlapping dates their place is changed and they keep their turn. The desk is told that the client already waits | A second place, which brought two offers for one visit | A guest without an account is not recognised, because names and numbers are never matched | TBL-038 |
| The way to the waiting list | It also stands under the free times, for someone whom none of them suits | Only on a day without any free time | None | TBL-038 |
| After a signed-in client books or takes an offer | The visit opens in their account | The page of the private link, with a warning to keep it private | None | TBL-043 |
| Several services on the waiting list | The guest waits for one time that fits all the services they chose, and changes them on the booking page | Only the first one was taken along, without a word | None | TBL-038 |
| Order of the desk's messages | Offers first, then by the time of the visit. Asking how a visit was comes last | Past visits stood above those still to come | None | TBL-044, TBL-085 |
| Unfinished stock count | Kept on the device for each person and outlet for 12 hours, or until it is handed in or deleted. Quantities only | A phone closes pages when it is locked, and an hour of counting was gone | None | TBL-074 |
| What a count is compared with | What the shelf held when each lot was counted, up to 12 hours back | Whatever was sold between counting and handing in looked like a difference | None | TBL-074 |
| Two clients at once in My day | Everyone in a chair stands at the top, with the minutes the running step still takes | The second client stood under "After that", and the time was only on the page of the visit | None | TBL-051, TBL-053 |
| What is behind a balance | An account in the ledger opens to its postings, each with the bill or visit it was made for. The dates and the tab stand in the address | A balance could only be checked in the CSV, and a posting named no bill | None | TBL-069 |
| Order of the timesheets | Whoever still has to be checked first, then who is done, then who did not work. The dates, and the week and day of the roster, stand in the address | A manager opened each name to find the hours to approve, and lost the week after looking at a visit | None | TBL-077 |
| Support reference in the change history | Shown with the changes to one thing, not on every row | Two lines of code under each row pushed what happened off a phone's screen | None | TBL-009 |
| The bar at the bottom for the owner | Overview, Calendar, Arrivals and Till, and the overview is where they start | The calendar first, with the overview only in the menu. The waiting list is in the menu now | None | TBL-013, TBL-086 |
| Wide report tables on a phone | Each row is a block with the figure that matters beside the name and the others below it | A table that scrolls sideways, with what is left per item out of sight | None | TBL-087, TBL-089 |
| Order of a finished visit | Receipt, home care and the review come first, and the list of permissions last. Before a visit the permissions stay above | The review stood below three permissions, several screens down on a phone | None | TBL-085 |
| Roll width on a client's receipt | Only the team chooses 58 or 80 mm. A client saves or prints the receipt as it is | A client was asked for the width of the salon's printer roll | None | TBL-064 |
| Finding someone in the team | Team members and accounts have a search by name from nine people on | A long list was read through name by name | None | TBL-076 |
| Payouts, system use, own reports, returning clients and the access log on a phone | Rows as blocks, like margin and team hours. A count of zero is left out in the system's days | Tables that scrolled sideways | None | TBL-078, TBL-088, TBL-090, TBL-093 |
| Page headings on a tablet | The description breaks into lines and the buttons stay beside the title from 640 px on | A long description pushed the main button below it on some pages and not on others | None | TBL-015 |
| Calendar week on a sideways tablet | Seven narrower columns that fit the width | Sunday was cut off at the edge | None | TBL-046 |
| Products used after a visit | A link back to the visit, or to the recipes when opened from the shortages. The product search is open when nothing is listed yet | No way back, and the folded search looked like plain text | None | TBL-074 |
| Panels in very large text | Below 20 times the text size in width, a panel scrolls as a whole and only its buttons stay, as on a phone on its side. The team's top bar scrolls away too, and titles stop growing where a long word would break | The heading filled the panel and no field could be seen | None | TBL-015 |
| A visit's buttons in very large text | Below 20 times the text size in width, the practitioner's buttons and the bar under the client's form stand in the page | Fixed at the bottom, where they covered most of a phone | None | TBL-015, TBL-053 |
| Going back to a list | The team's pages return to the same place and the opened entry, by the browser or by the link above an entry. Search, filter, tab and length of the list are kept in memory for half an hour, per person and outlet | Every page started at the top, and only the client list kept its search | None | TBL-013 |
| A free time in the calendar's day | Pressing it starts a new visit with that day, time and practitioner filled in. On a touch screen the first tap shows the time and the second takes it, so a stray tap opens nothing. Places are left out, since the app gives a visit its place | Nothing happened, and the day, time and person were chosen again on the next page | None | TBL-034, TBL-046 |
| A client who calls | Once the client is chosen, a new visit shows what they already have booked at this outlet, and last time's services and practitioner, which one tap takes over. Messages start in the client's own language | Nothing about the client, so a visit could be booked twice, and the services were chosen again or found through an old visit | None | TBL-036, TBL-048 |
| A walk-in guest who is already a client | Their phone number finds them while it is typed, or the desk searches by name. Their bookings and last services are shown at once, and the visit joins their record. The same number and name join without asking, and a number that a family shares is asked about | Written down as a new guest, and joined to the client only if the desk searched again when the visit started | None | TBL-045, TBL-048 |
| Writing down a new client whose number is on record | The client who has the number is offered at once, for a visit, a group and the waiting list. Reception decides, since a family can share a number | A second record, joined later under Possible duplicates | None | TBL-036, TBL-038, TBL-040, TBL-048 |
| Change after a cash payment | The amount to give back stays at the top of the bill in large figures until the page is left, since the drawer is opened after the payment is recorded | Only in small print beside the payment | None | TBL-061, TBL-063 |
| Counting the drawer | Reception can enter how many there are of each note and coin, at opening and at closing, and the app adds them up. Only the sum is stored | One amount, added up on a calculator | None | TBL-068 |
| Screen during a treatment | Stays on while the practitioner's own step runs, until 15 minutes after its planned end. It may go dark when the step is paused or private notes and photos are open. The waiting-room screen stays on too, a guest's phone does not | The device's own setting, so the timer went dark and had to be unlocked with wet or gloved hands | None | TBL-045, TBL-053 |
| Paying a deposit | The client's own visit page shows the outlet's QRIS code and bank details from Till settings while the deposit is open, with the amount and account number ready to copy and the code as a picture. A person still checks the money | Ask the salon how to pay | None | TBL-062, TBL-063 |
| Reminding a guest about a deposit | A guest without an account gets a message on the desk's list, first in line, with the amount, the time limit and a private link that shows how to pay. It leaves the list once the client says the money was sent, a payment is recorded or the hold ends | Nothing to pass on, so a guest who closed the page had no way back to the booking | None | TBL-044, TBL-062 |
| Barcodes on a phone | The till finds a product by its barcode and puts a scanned pack on the bill at once. Where the browser can read barcodes itself, stock and till pages offer the phone's camera. No picture is stored or sent, and no library is added. Other browsers show no button | The till knew no barcodes, and a separate scanner was needed everywhere | None | TBL-061, TBL-074 |
| Complete deliveries | One tap takes in all that is still due on a line. Lot number and date are still asked | Every line typed as packs and rest | None | TBL-073 |
| Giving back an unpaid time | A client can give back a time that waits for its deposit, free of charge also inside the late window, as long as nothing was paid and they did not say the money was sent. The practitioner is told nothing, since it never was a visit | The time stayed blocked for 30 minutes, also for the client who wanted another one | None | TBL-037, TBL-062 |
| Moving a visit to someone else | A client who asked for a practitioner can also see the times of anyone available when moving. The agreed price and terms stay | Only the same practitioner's free times | None | TBL-037, TBL-043 |
| A deposit on its way back | After a visit falls through, the client's page says how much of the deposit will be given back, has been given back, is still being decided or was kept. Approved counts as on its way until the money was sent | The page went silent about the deposit once the visit was cancelled | None | TBL-043, TBL-062 |
| Telling a client about returned money | The message names the amount, also for a returned deposit. Someone without an account gets it from the desk, except for cash, which was put in their hand. It carries no private link | A returned deposit was announced to nobody, and a refund came without its amount | None | TBL-062, TBL-066 |
| Refunding a whole bill | One button fills in everything that is left, tip included. Amounts can still be changed | Every line one by one | None | TBL-066 |
| Waiting for something already booked | A client who books or moves to a visit with the same services, at a time they had asked for, leaves the waiting list by themselves, and an open offer goes to the next person. Other wishes stay | They stayed on the list and were offered the same thing again | None | TBL-038 |
| Leaving the list without an account | The page of an offer has a way off the waiting list. It asks once more first | Only the desk could take them off. "No, thank you" kept them on the list | None | TBL-038, TBL-041 |
| A time that was only held | When a held time or an unpaid booking lapses or is given back, it is offered to the waiting list if someone joined meanwhile | Only a cancelled or moved visit freed a time for the list | None | TBL-033, TBL-038 |
| After answering an offer | The page goes to its top and the outcome is read out | The short outcome stood above the visible part of the page | None | TBL-015, TBL-038 |
| A visit paid from a package | The client's page names the package at each covered service and says what is still to pay. This shows right after booking, before the background work has set the visits aside. Cancelling says whether the visit goes back to the package | The full price, as if nothing had been paid | None | TBL-029, TBL-043 |
| Several covered services in one visit | Each covered service gets a visit set aside, up to what the package has left | Only the first one. The desk had to add the others at the till | None | TBL-029 |
| Booking from a package | The client's page of packages names what each one is for, with a link that starts a booking of it | Only the name of the package and the visits left | None | TBL-029, TBL-061 |
| A package that is about to end | Fourteen days before, the client hears how many visits are left and until when, in the app or through the desk. Once for each end date, and only for packages that run longer than four weeks. The desk's message goes away when the number no longer holds | Nobody was told, and paid visits lapsed in silence | None | TBL-029, TBL-041 |
| An offer for someone who already has that visit | The offer can move their next visit with the same services and options to the free time, with its price, terms and deposit. That is chosen first, and booking a second visit stays possible. Only while the visit can still be changed for free | Taking the offer always booked a second visit, and the first had to be cancelled by hand | None | TBL-038, TBL-043 |
| A package while booking | The last step before confirming names the package that pays for a service. It is only shown to someone signed in, for the time held in their name | The full price until the visit was confirmed | None | TBL-029, TBL-033 |
| A request for leave | The managers of the outlet and the owner get a notice that leads to the answer. It stops counting as unread once the request is answered or withdrawn. They also hear when approved leave is given back | Only the overview counted requests, so one could wait unseen | None | TBL-077, TBL-044 |
| Leave that a manager cancels | It asks first, and the person gets a notice | One press cancelled it, and the person was not told | None | TBL-077 |
| Answering a request for leave | The sheet also shows who else of the outlet is away or has asked for the same days, and what is left of the year's leave | Only the visits on those days | None | TBL-077 |
| A visit that goes to someone else | Whoever takes it over and whoever gives it away each get a notice. Colleagues who keep their part hear only about a new time | Giving a visit to someone else told the client, but nobody in the team | None | TBL-044, TBL-076 |
| Dates in notices | Written out in the reader's language, and one day is one date | As stored, such as 2027-01-02, and one day read as a period | None | TBL-017 |
| Own coming hours | "My hours" shows the week someone is planned for, in every outlet they work in, with breaks, leave, closed days and the total. Other weeks are one press away. Only their own hours are shown | Someone who treats clients could see today only, and had to ask for the rest | None | TBL-031, TBL-077 |
| Hours that change | Whoever's own hours change from today on gets a notice that leads to that week, for a single day, a copied week or a new usual week. Saving without a change says nothing, and later news about the same days replaces what is still unread | Nobody was told | None | TBL-031, TBL-044 |
| Earnings that are ready or paid | Everyone with a statement gets a notice when the period is locked and when it is paid. It opens that statement, and names no amount | Nobody was told, and had to look | None | TBL-044, TBL-078 |
| A change to someone's earnings | The person gets a notice that leads to the amount and the reason | The reason stood in the list, but nothing pointed to it | None | TBL-044, TBL-078 |
| The day earnings were paid | Shown next to "Paid", taken from the books | Only that they were paid | None | TBL-078 |
| Payout periods that wait | The overview lists periods that are over but not locked, and locked ones that are not paid | Only found by opening the payouts page | None | TBL-078, TBL-086 |
| Looking up a gift card | Whoever holds the code sees what is left and where it works on /gift, without an account. Nothing is said about who bought or used it. Twenty wrong codes in 15 minutes from one address stop the page, and right ones do not count | Only the till could tell, by trying to take money from it | None | TBL-070 |
| The paper of a gift code | Prints the code, value, outlet and a code to scan that opens /gift. The code stands after the # of the address, which browsers do not send | The sheet of the till was printed, buttons included | None | TBL-070 |
| A gift code at the till | "See what is left" shows the balance and fills in no more than that | The desk had to guess the amount | None | TBL-064, TBL-070 |
| Credit a client did not buy | Goodwill credit and referral rewards are announced once, in the account or through the desk. Credit from the client's own points is not, since they stand at the desk | Nobody was told | None | TBL-044, TBL-070, TBL-085 |
| Credit and memberships that end | Announced once, two weeks before, like packages. Ones that last four weeks or less are left out | Only packages were | None | TBL-044, TBL-070 |
| Money paid on top of a bill | The client hears when it was given back | Only refunds and deposits were announced | None | TBL-044, TBL-066 |
