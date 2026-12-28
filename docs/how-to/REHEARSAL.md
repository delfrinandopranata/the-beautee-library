# Rehearsal on a private staging day

A half day in which the team runs the salon with pretend clients, before the first real booking. It takes about three hours with five people: one at the desk, two practitioners, one manager and the owner.

**Sample data never goes into a real installation.** The rehearsal runs on the test site or on a computer with its own database. Real clients, real phone numbers and real payments never go in there. The production database starts empty, and only the owner's real services, team and settings are entered into it. Nothing is copied from the rehearsal.

## What the owner supplies first

- [ ] Services with real prices, durations, steps and clean-up time
- [ ] Team members, what each one can do, and their working hours
- [ ] Chairs, basins and rooms
- [ ] Opening hours, and the cancellation and deposit terms in both languages
- [ ] Tax and service charge, or the decision that there are none
- [ ] The wording of the client forms and permissions, read by whoever advises the salon on privacy. Confirm it under Outlet, Getting ready
- [ ] The static QRIS code and bank account, and who may confirm payments
- [ ] Names and phone numbers of the people to call when something breaks, see [RECOVERY.md](RECOVERY.md). Confirm them under Outlet, Getting ready
- [ ] A receipt printer and a paper size, if receipts are printed

Before starting:

- [ ] Everyone has passed their part of the [training guide](../tutorials/TRAINING.md)
- [ ] The badge at the top of the team app says that this is the test site or this computer. **Stop if it shows no badge.**
- [ ] Every person signs in with their own account. Nobody shares one.
- [ ] Pretend clients are called "Latihan 1" to "Latihan 5". Their phone numbers are +62 812 0000 0001 to 0005. No message is sent to them.
- [ ] No money moves. Payments are written down with the reference LATIHAN and a number.

## The day

Screen names are given in Indonesian and English. Tick a line only when the result was seen, not when the button was pressed.

### 1. Opening (manager)

- [ ] Buka & tutup / Open & close: read every line, solve what is open and press Tandatangani pembukaan / Sign the opening
- [ ] Laci kas / Cash drawer: open the drawer with the counted starting cash
- [ ] Lembar hari ini / Day sheet: print it. It lists the visits of the day and no phone numbers

### 2. A booking with a deposit (desk and owner's phone)

- [ ] On a phone, book the most expensive service as Latihan 1. The page asks for a deposit and shows until when the time is held
- [ ] Show the desk a "screenshot" of a payment. The desk does **not** confirm it, because a picture proves nothing
- [ ] Deposit / Deposits: record the deposit with the reference LATIHAN 1. The visit is now confirmed on the phone too
- [ ] Try the same reference for a second booking, Latihan 2. The app refuses it

### 3. Arrival (desk)

- [ ] Kalender / Calendar: book Latihan 3 and Latihan 4 for today with different practitioners
- [ ] Try to book Latihan 5 with the same practitioner at the same time. The app refuses it
- [ ] Kedatangan / Arrivals: mark Latihan 3 as arrived with Tandai datang / Check in
- [ ] Let Latihan 3 answer the client form, if the service has one

### 4. Chair handoff (two practitioners)

- [ ] Hari saya / My day: the first practitioner reads the answers and presses Mulai perawatan / Start the treatment
- [ ] After the first step, press Serahkan ke rekan / Hand over, choose the second practitioner and leave a short note
- [ ] The second practitioner sees the visit and the note on their own phone. The first one can no longer change it
- [ ] Offer an extra service. The client agrees on the screen, and the price changes only after that
- [ ] Press Selesaikan kunjungan / Finish the visit
- [ ] Kebersihan / Clean-up: the chair waits there. Tick the steps. Only then is it free for the next client

### 5. Checkout (desk)

- [ ] Kasir / Till: open the bill of Latihan 3. Services, the extra and the total match what was done
- [ ] Add a product, issue the bill and take part in cash. The change is right
- [ ] Take the rest by QRIS and confirm it only after "checking the merchant app", reference LATIHAN 2
- [ ] Print or show the receipt
- [ ] Bill Latihan 1. The deposit is taken off once

### 6. Cancellation (desk and client)

- [ ] Cancel Latihan 4 as the client, late. The app says what the terms allow before anyone confirms
- [ ] Book Latihan 5 with a deposit, then cancel it as the salon. The deposit appears under Deposit / Deposits to give back
- [ ] The time is free again in the calendar

### 7. The line goes down (everyone)

- [ ] Turn off the Wi-Fi at the desk for ten minutes. Serve one walk-in from the printed sheet and write down the payment
- [ ] Turn it on again, look at what is there, then enter the walk-in
- [ ] Say aloud why nobody may promise a new time while the app is away

### 8. Closing (manager)

- [ ] Kebersihan / Clean-up: nothing is waiting
- [ ] Laci kas / Cash drawer: count without looking at the expected amount, then compare. Take out 10,000 on purpose once and explain the difference
- [ ] Deposit / Deposits: every line has a decision
- [ ] Buka & tutup / Open & close: leave a message for the next shift and press Tandatangani penutupan / Sign the closing
- [ ] Owner, Riwayat perubahan / Change history: find the cancellation, the payment and who did them
- [ ] Owner, Sistem / System: no failed task, no gap in the books. Read the instruction next to each warning
- [ ] Shred the day sheet

## Afterwards

| Question | Answer |
|---|---|
| Date, place and release (System page) | |
| Who took part, by role | |
| Lines that could not be ticked | |
| Where someone needed help | |
| Printer, phones and browsers used | |
| Owner's decision: open, repeat or fix first | |

The rehearsal counts as passed when every line in sections 1 to 8 is ticked and the owner has signed the decision. Until then the requirement stays open: the text of this page and the automated tests do not replace it.

When it is over, the test site keeps its pretend data. The salon's real installation is set up from the owner's list above, by hand, and starts with no visits, no clients and no payments.
