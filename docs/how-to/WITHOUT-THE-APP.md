# Working without the app

The same steps serve for a lost internet line, a spent allowance and a fault. They are printed on every day sheet in the language of the reader.

**Before opening, every day:** open Day sheet in the team app and print it. It lists every visit with time, service, person, place, price and deposit, has empty lines for handwriting, and shows no phone numbers.

**While the app is away**

1. Serve the visits on the sheet at their times. Tick who arrived.
2. Do not promise new times. A client may have booked online a moment before the line went down. Write the request down and say that the salon will confirm.
3. Take cash, or check QRIS and transfers in the merchant app. Write down the amount and the reference.

**When it is back**

4. Look at what was already saved, then enter the rest one by one. A time that is taken is refused, so call that client.
5. Keep the sheet locked away until the day is closed, then shred it.

A screen that was already open keeps showing the last calendar and can still be printed. A page that is opened while the line is down stays empty, so do not rely on it.

This was tested in a browser on 24 December 2026 by `tests/e2e/system-sheet.spec.ts`: the sheet stays readable and printable after the connection is cut, an online booking made meanwhile appears afterwards, a free paper request is entered, and one for a taken time is refused without changing the first. Nobody has tried it with staff and a real printer yet. The [rehearsal](REHEARSAL.md) includes that.
