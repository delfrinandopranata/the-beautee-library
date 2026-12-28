# Your first guest on a salon of your own

In this lesson you start the whole app on your computer, sign in as the receptionist of a made-up salon, and bring one guest from the door to the chair. It takes about 15 minutes. Nothing leaves your computer, so you cannot break anything.

You need Node 24, pnpm 10 and a copy of this repository.

## 1. Start the app

```sh
pnpm install --frozen-lockfile
pnpm dev --port 8801 --state /tmp/salon/db --fresh
```

The first start builds the web app and takes about a minute. Wait for the line that ends with `Ready on http://localhost:8801`. Leave this window open.

## 2. Fill the salon

Open a second window in the same folder:

```sh
node tests/e2e/salon.ts http://localhost:8801 /tmp/salon/auth
```

You see `Test salon ready. Sessions are in /tmp/salon/auth`. The salon now has an outlet called Kemang, a team, five services and three chairs.

## 3. Sign in at reception

1. Open `/tmp/salon/auth/logins.json` and find `desk`. You need its `handle`, its `password` and the first of its `recovery` codes.
2. Open http://localhost:8801/team in your browser.
3. Type the handle under **Email**, then the password. Under **Authenticator code**, type the recovery code. Each recovery code works once.
4. Press **Sign in to the workspace**.

You see the calendar of today. Nadia Putri, the receptionist, is signed in.

## 4. Welcome a guest

1. Choose **Arrivals** and press **Add a walk-in**.
2. Type `Sari` as the name and choose **Haircut**.
3. Press **Give a number**. Sari has number 1. Press **Close**.

Sari now stands in the walk-in queue, with the time you can expect to start.

## 5. Start the visit

1. Press **Call**, then **Start the visit**.
2. Tick **Price and cancellation terms were explained and accepted**.
3. Press **Start the visit** once more.

The app says when the visit should end.

## 6. See what happened

Choose **Calendar**. Sari is there twice: in the column of the practitioner, and in the column of a chair. The chair stays taken a little longer, because it is cleaned afterwards. You never chose either. The app reserved both together.

## What you have done

You started the app, signed in and took a guest from the queue to the chair. Stop the app with Ctrl-C.

- To see why a visit always holds a person and a place, read [how booking works](../explanation/BOOKING.md).
- To change the code, look at the [code map](../reference/CODE-MAP.md).
- To learn the work of each role, take the [staff training](TRAINING.md).
