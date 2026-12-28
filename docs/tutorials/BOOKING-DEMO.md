# Two guests, one place: see how booking behaves

In this lesson you play two guests who want the same time at a made-up salon. You see who gets it, what the other one reads, and how a visit is moved and cancelled. It takes about 10 minutes and is meant for a salon owner who wants to judge the app, together with someone who can start it.

Every name, number and price is made up. Nothing leaves the computer: no message is sent, no money moves and no real salon is touched.

## 1. Start a made-up salon

Do steps 1 and 2 of [your first guest](FIRST-SALON.md). The salon now runs on http://localhost:8801.

## 2. Open it as two guests

Open http://localhost:8801 in a normal window, and once more in a private window. These are guest one and guest two. Two private windows would count as the same guest. Make both windows as narrow as a phone. If a page is in Indonesian, choose **English** under the language button at the top.

## 3. Let both choose the same time

Do this in both windows, up to and including the time:

1. Choose **Haircut**, then **Book this service**.
2. Under **With whom**, choose **Rani**. She can only cut one head at a time, so each time has one place.
3. Press **Find a time**, choose a day next week, then **Morning** and **10:00**.

Now press **Take 10:00** in the first window, and then in the second.

Guest one sees **Review and confirm**. Guest two reads **This time was just taken. Choose another.** The choices of guest two are still there, and 10:00 is gone from the list.

## 4. Confirm both visits

1. In the first window, type `Guest One` and `0812 0000 0001`, accept the price and terms, and press **Confirm visit**.
2. In the second window, take **11:00** and do the same with `Guest Two` and `0812 0000 0002`.

Both read **Your visit is confirmed**, with a booking code and a private link.

## 5. Move both visits to one time

1. In both windows, press **Change the time**, then **Afternoon** and **14:00**.
2. Press **Move to …** in the first window, and then in the second.

Guest one has moved. Guest two reads **This time was just taken**, and that the visit at 11:00 has not changed. Choose **Afternoon** and **15:00** for guest two and move the visit there.

## 6. Cancel

In the second window, press **Cancel the visit**. The page first says what it costs, here nothing, and offers another time instead. Press **Cancel the visit** once more. The time is free again for the next guest.

## 7. Look at the messages

The app writes messages, and reception sends them. On this computer the background work runs only when you ask for it:

```sh
curl "http://localhost:8801/cdn-cgi/handler/scheduled?cron=*/5+*+*+*+*"
```

Sign in at reception as in step 3 of [your first guest](FIRST-SALON.md), and choose **Messages**. The confirmation for Guest One waits there. It is only a preview as long as nobody presses **Prepare the message**.

## The same without hands

Two people never press in the very same instant. The tests do. They run on a salon of their own:

```sh
pnpm --filter @tbl/api exec vitest run test/day-race.test.ts
E2E_PORT=8911 pnpm exec playwright test --config tests/e2e/playwright.config.ts --trace off phone-last-slot
```

The first sends three moves and three new bookings for one place at once: one succeeds, and the others keep what they had. The second does it with two guests in a browser, at phone and desktop size.

## What this does not show

- A real phone, a real client or a slow mobile network.
- The sign-in of a live salon.
- WhatsApp, email or a payment that really arrives.

To see why a time can never be given twice, read [how booking works](../explanation/BOOKING.md).
