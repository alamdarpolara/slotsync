# Razorpay smoke-test checklist

**Not run against a live account (not run now, and not runnable without a merchant account).** This
checklist covers manual Razorpay Test-mode verification for the Razorpay half of the payments and
refunds features, and has **not been run against a live account**: this repository ships with no
merchant account and requires no Razorpay credentials to build or run `npm run ci`. Everything the
committed suite proves about Razorpay it proves through the contract tests with an injected HTTP
transport — request built, request signed, response parsed, errors mapped — which is deterministic
and needs no network. This checklist is the part that cannot be done that way: a real order, a real
card, a real webhook delivery, and a real replay.

Run it in order. Every step says what to do, what to look at, and what the answer must be. A step
whose expectation is not met is a bug in the code, not in the checklist — stop there and record the
step number and the difference.

---

## 0. What you need before starting

| Thing                                       | Where it comes from                                          |
| ------------------------------------------- | ------------------------------------------------------------ |
| A Razorpay account in **Test** mode         | dashboard.razorpay.com — Test mode, not Live                 |
| `RAZORPAY_KEY_ID` (`rzp_test_…`)            | Dashboard → Account & Settings → API Keys                    |
| `RAZORPAY_KEY_SECRET`                       | Same page. Shown once; store it, never commit it             |
| `RAZORPAY_WEBHOOK_SECRET`                   | A value **you** choose when you create the webhook in step 3 |
| A public HTTPS origin on port **80 or 443** | See the constraint below. A laptop is not enough             |
| The Stripe variables in `.env` (if any)     | Unaffected by this checklist                                 |

**Razorpay will not deliver to most local setups, and this is the step most likely to stop you.**
Webhook URLs must use port 80 or 443 only, and Razorpay blacklists `localhost`,
`localhost.localdomain`, `.local`, `.internal`, `.corp`, `.onion`, `metadata.google.internal`, and
the usual tunnel and request-bin services — `ngrok.io`, `loca.lt`, `webhook.site`, `hookbin.com`,
`beeceptor.com`, `mockbin.org`, `requestbin.com`, `burpcollaborator.net`, `oast.pro`,
`interact.sh`, `canarytokens.com`. Razorpay's own documentation suggests `zrok` for a tunnel to
localhost. A deployed staging host is the reliable answer; a tunnel is the fast one, and it has to
be one that is not on that list.

Steps 1–2, 4–7, 9 and 12–15 need only the API keys and a reachable app, and can be run without any
webhook at all. Steps 3 and 8, 10 and 11 are the webhook half. If you cannot get a public origin,
run the rest and note which steps were skipped — the webhook half is then covered only by the suite.

---

## 1. Environment

From the repository root, put the three Razorpay variables in `.env` and nowhere else. `.env` must
stay mode `600` and untracked. `.env.example` must carry a placeholder and a comment for each of the
three and no real value.

```sh
stat -c '%a %n' .env                       # must print 600 .env
git ls-files --error-unmatch .env          # must fail: .env is not tracked
grep -c 'RAZORPAY' .env                    # must print 3
grep -c 'rzp_test_\|RAZORPAY' .env.example # placeholders only; open it and read every value
```

**Expect:** `600 .env`, a "did not match any file" error from `git ls-files`, `3`, and only
placeholders in `.env.example`.

## 2. Database and suite

```sh
npm run db:provision
TMPDIR=/var/tmp npm_config_cache=/var/tmp/npmcache npm run ci
```

**Expect:** every migration in `drizzle/` applied onto a fresh database, then the whole gate green
with zero failures. The suite must be green **with the Razorpay variables temporarily unset as
well** — that is the promise the feature makes, so check it:

```sh
env -u RAZORPAY_KEY_ID -u RAZORPAY_KEY_SECRET -u RAZORPAY_WEBHOOK_SECRET \
  TMPDIR=/var/tmp npm_config_cache=/var/tmp/npmcache npm test 2>&1 | tail -8
```

**Expect:** the whole test suite has the same case count and zero failures. Its provider-contract
and webhook tests use synthetic credentials and injected transports, so this automated gate does not
require real provider keys.

## 3. Register the webhook

Dashboard → Settings → Webhooks → Test mode → Add. URL is your public origin plus
`/api/webhooks/razorpay`. Secret is the value you put in `RAZORPAY_WEBHOOK_SECRET`. Subscribe to
`payment.captured`, `refund.processed`, and `refund.failed`, plus `payment.failed` if you want a
declined card recorded. Do **not** rely on `refund.created` or `refund.speed_changed` as settlement
signals — `src/services/payments/razorpay.ts` deliberately treats both as `unrecognised` until
`refund.processed` or `refund.failed` arrives. Test mode asks for an OTP when a webhook is created,
edited or deleted; Razorpay's documented default OTP for test mode is `754081`.

Subscribing to `order.paid` instead will not confirm a booking, and that is deliberate rather than
an oversight: `src/services/payments/razorpay.ts` translates `payment.captured` and `payment.failed`
and answers `unrecognised` to everything else, because `order.paid` carries its amount at
`payload.order.entity` where `payment.captured` carries it at `payload.payment.entity`, and reading
an amount from the wrong entity is a worse failure than recording an event and doing nothing about
it. An `order.paid` delivery still answers 200 and still writes its `webhook_events` row — it is
acknowledged, and it changes no booking.

**Expect:** the webhook saved and listed as active. Nothing in the repository changes.

## 4. Seed a service priced in INR

The routing rule sends INR to Razorpay and everything else to Stripe, so this checklist needs one
active INR service and weekly hours that include the test date. This repository does not ship a
production seed script; configure a disposable business, service and hours through the owner
dashboard or your own local-only seed process. Use a future date in the business timezone and write
down the service's price and currency for the later comparison.

**Expect:** one configured business, one active INR service with a positive price, and available
weekly hours on the chosen test date. The exact service name and amount are your disposable fixture,
not a value this checklist or the application assumes.

## 5. Start the app on the public origin

```sh
TMPDIR=/var/tmp npm_config_cache=/var/tmp/npmcache npm run build
npx next start -H 0.0.0.0 -p 3111
```

Then expose `3111` on the public HTTPS origin from step 0.

**Expect:** the booking page loads over HTTPS on that origin, and a hold can be taken.

## 6. Take a hold

Open `/book`, choose the INR service, choose a free time, submit.

**Expect:** a redirect to `/book/hold/<uuid>`; the page shows the service, the time, the length, the
price, and the instant the hold ends; one `bookings` row with `status = 'pending'`, a
`hold_expires_at` ten minutes ahead, and `customer_name`, `customer_email`, `customer_phone` all
`NULL`.

```sh
set -a && . ./.env && set +a
psql "$DATABASE_URL" -c \
  "select status::text, hold_expires_at > now() as live, customer_name is null as no_name
     from bookings order by created_at desc limit 1;"
```

**Expect:** `pending`, `live = t`, `no_name = t`.

## 7. Submit the pay step — the order

Fill all three fields and submit using a throwaway identity. A valid submission stores normalized
details on the booking before the provider call. On invalid submissions, typed values are echoed
back briefly in a path-scoped, HTTP-only cookie; they are never put in the URL or sent to a
provider.

**Expect, in this order:**

- the three fields written to the `bookings` row before any provider call — `customer_email`
  lowercased and trimmed, `customer_phone` in E.164 with a leading `+`, `customer_name` trimmed;
- one `payments` row: `provider = 'razorpay'`, `status = 'created'`, `provider_order_id` an
  `order_…` string, `amount` and `currency` **equal to the service row's**, not to anything the
  browser sent;
- Razorpay Checkout opens over the page;
- the order visible in the dashboard under Orders, with the same amount and currency, and with
  **no customer name, email or phone in its notes** — the only note is the booking id.

```sh
psql "$DATABASE_URL" -c \
  "select p.provider::text, p.status::text, left(p.provider_order_id, 6) as order_prefix,
          p.amount, p.currency, s.price, s.currency as service_currency
     from payments p join bookings b on b.id = p.booking_id
     join services s on s.id = b.service_id order by p.created_at desc limit 1;"
```

**Expect:** `razorpay`, `created`, `order_`, and `amount = price` with `currency = service_currency`.
No customer name, email or phone is sent in the order request; the hosted checkout collects its own
email directly from the customer and is not prefilled.

This application sends no PII to either provider. It deliberately does not prefill hosted checkout;
Razorpay Checkout collects an email directly from the customer on Razorpay's page. Check the order
request at the provider, because "no PII to the provider" is a claim about the request and not about
the page:

Dashboard → Orders → the order → Notes. **Expect:** one key, the booking id, and nothing else. No
name, no email, no phone, no address. If any of those is there, the feature has broken its own rule
and the step fails.

## 8. Pay with a test card, and let the webhook land

Use the test cards Razorpay publishes for Test mode rather than a number from memory — they are in
the Razorpay documentation under test cards, and the page lists a card that succeeds and cards that
fail for specific reasons. Complete the payment with the succeeding card.

**Expect:**

- Razorpay POSTs `payment.captured` to the webhook URL;
- the endpoint answers **200**;
- one `webhook_events` row: `provider = 'razorpay'`, `provider_event_id` the value of the
  `x-razorpay-event-id` header, `event_type = 'payment.captured'`, `processed_at` set;
- the `payments` row moves to `status = 'captured'` with `provider_payment_id` a `pay_…` string and
  `refund_required` false;
- the `bookings` row moves `pending → confirmed` with `hold_expires_at` cleared to `NULL`.

```sh
psql "$DATABASE_URL" -c \
  "select b.status::text as booking, b.hold_expires_at is null as expiry_cleared,
          p.status::text as payment, left(p.provider_payment_id,4) as pay_prefix, p.refund_required
     from bookings b join payments p on p.booking_id = b.id
     order by b.created_at desc limit 1;" -c \
  "select provider::text, event_type, processed_at is not null as processed
     from webhook_events order by created_at desc limit 1;"
```

**Expect:** `confirmed`, `t`, `captured`, `pay_`, `f`; then `razorpay`, `payment.captured`, `t`.

Open the return page the checkout sent you back to. **Expect:** it says the payment is confirmed
because the row says so — and if you reload it before the webhook has landed, it says the payment is
being confirmed rather than claiming a success that has not been written yet. A redirect is never
the evidence; the row is.

## 9. The customer was never told a lie by the redirect

Repeat steps 7 and 8 but **block the webhook** — point the dashboard webhook at a URL that 404s, or
disable it — then complete the payment.

**Expect:** the return page shows the honest "confirming your payment" state and keeps showing it;
the `bookings` row stays `pending`; no `webhook_events` row exists. Re-enable the webhook and let
Razorpay retry, or resend the event from the dashboard.

**Expect:** the retry confirms it, exactly once.

## 10. Replay the same event

Dashboard → Webhooks → the delivery → resend, or replay the captured request with the same
`x-razorpay-event-id` and the same signature.

```sh
psql "$DATABASE_URL" -c \
  "select count(*) as event_rows from webhook_events;" -c \
  "select updated_at from bookings order by created_at desc limit 1;"
```

**Expect:** the second delivery answers **200**, `event_rows` is still **1**, and the booking's
`updated_at` did not move. Nothing was written twice and nothing was confirmed twice.

## 11. Tamper with a signed delivery

Take the body of a real delivery and change one digit of the amount, keeping the original
`x-razorpay-signature` header. POST it to the webhook URL with `curl`.

**Expect:** a **4xx**, no `webhook_events` row, and no change to any `payments` or `bookings` row.
Then send the same body with **no** signature header at all: same answer. Then send a real body with
a signature computed over a different secret: same answer.

## 12. Late payment on an expired hold — the refund flag

Take a hold and create its provider order while the hold is still live (steps 6–7), leaving the
hosted checkout open. Then move the hold expiry into the past:

```sh
psql "$DATABASE_URL" -c \
  "update bookings set hold_expires_at = now() - interval '2 minutes'
    where id = '<the hold id>' and status = 'pending';"
```

Now visit the public booking page for that service and date once. Its normal lazy expiry sweep must
change the pending row to `expired` and clear `hold_expires_at`; do not change the status directly
in SQL. Then complete the already-created payment on the hosted checkout so its capture webhook
arrives after the hold has ended.

**Expect:** the webhook is verified, the late capture is committed with `refund_required = true`, and
the webhook route immediately triggers `refundPaymentForOrder` post-commit (`POST
https://api.razorpay.com/v1/payments/<pay_id>/refund` with `{ amount, receipt: "<payment_id>:1",
notes: { booking_id } }` and **no customer PII**):

- if Razorpay settles synchronously (`status: "processed"`), `payments.status` becomes `'refunded'`,
  `refund_required` is cleared to **`false`**, `provider_refund_id` starts with `rfnd_`, and
  `/book/return/<id>` renders `"Your payment has been refunded"`;
- if Razorpay answers `status: "pending"`, `payments.status` stays `'captured'` with
  `refund_required = true` and `provider_refund_id = 'rfnd_…'` while `/book/return/<id>` renders
  `"Your payment will be refunded"`, then transitions to `'refunded'` / `"Your payment has been
refunded"` when the `refund.processed` webhook arrives;
- in both cases, the `bookings` row stays **`expired`** (or **`cancelled`** if the hold was released
  before payment), `hold_expires_at` stays `NULL`, and the slot remains free for another customer.

```sh
psql "$DATABASE_URL" -c \
  "select b.status::text as booking, p.status::text as payment, p.refund_required,
          left(p.provider_refund_id, 5) as refund_prefix, p.refund_attempt
     from bookings b join payments p on p.booking_id = b.id
     order by b.created_at desc limit 1;"
```

**Expect (once settled):** `expired`, `refunded`, `f`, `rfnd_`, `1`. Also inspect Dashboard →
Transactions → Refunds → the refund → Notes: **only `booking_id` is present** — no customer name,
email, or phone.

## 13. No network in the browser — the degraded page

Load the pay step, then block `checkout.razorpay.com` in the browser's devtools (Network → request
blocking) or drop the machine's network, and reload.

**Expect:** a clear sentence saying the payment script could not be reached and a **retry** control
that works; no button that does nothing when pressed; no blank panel; no unhandled exception in the
console; the page still shows the held time, the service, the price and the three fields with what
was typed in them. Restore the network, press retry, and Checkout opens.

Run it twice: once with only `checkout.razorpay.com` blocked and once with the whole network down.

## 14. Rate limiting

Post the pay form more times than the limit allows, from one address, inside one window. The limit
and the window are named in the README; the point of this step is that the answer is readable.

**Expect:** the requests inside the limit behave normally, and the first one past it is answered with
the typed refusal a customer can read — not a 500, not a blank page, not a stack trace — and the
hold is still alive afterwards so a genuine customer can retry once the window has passed. Then
confirm the webhook route is **exempt**: hammer the webhook URL with correctly signed deliveries and
none of them is throttled.

## 15. Restart clears the in-memory bucket (pre-Feature 15)

Restart the app and repeat step 14 immediately.

**Expect:** while the rate limiter uses the in-memory bucket, the count starts from zero again. Once
the PostgreSQL-backed rate limiter is deployed, the window survives restarts across instances.

## 16. Confirmed-booking cancellation and partial-refund refusal

1. Create and confirm a fresh INR booking (steps 6–8), then cancel it via `cancelBooking` in the
   owner dashboard (or `cancelConfirmedBooking({ bookingId })`).
   **Expect:** `bookings.status` moves `confirmed → cancelled` immediately freeing the slot on
   `/book`, Razorpay receives `POST /v1/payments/<pay_id>/refund` for the full `payments.amount`
   with `receipt = "<payment_id>:1"` and `notes = { booking_id }` (zero PII), `payments.status`
   settles to `'refunded'` with `refund_required = false`, and `/book/return/<id>` renders `"Your
payment has been refunded"`.
2. Create and confirm one more INR booking, then issue a **partial** refund from the Razorpay Test
   Dashboard (e.g. half of `payments.amount`) so Razorpay sends `refund.processed` with a smaller
   `payload.refund.entity.amount`.
   **Expect:** the webhook answers **200**, `webhook_events` records `outcome = 'refused'` and
   `refusal = 'amount_mismatch'`, and the booking and payment rows stay `confirmed` / `captured`
   rather than falsely claiming a full refund settled.

---

## Stripe: what can be checked now, and what cannot

No Stripe credentials are assumed to be present. Only use Test-mode credentials you already control
for a live check; never paste a key or secret into this checklist or its run record. The
hosted-session path is runnable when configured, while the webhook half also needs a per-endpoint
signing secret.

**Runnable when `STRIPE_SECRET_KEY` and `APP_URL` are set** — create a session and follow the
redirect. This needs a service priced in something other than INR, because the routing rule sends
INR to Razorpay and everything else to Stripe. Seed one non-INR service first, then run steps 6, 7
and 8 with Stripe: the `payments` row must carry `provider = 'stripe'`, a `cs_…` order id, and the
amount and currency of the service row; the browser must land on Stripe's hosted Checkout; the
order's metadata must carry the booking id and nothing else. Note that Stripe's own hosted page
collects the customer's email from the customer directly — that is Stripe processing its own input,
not this application sending PII, and the distinction is written into the README.

**Not runnable without a configured endpoint** — the webhook half. Verifying a real Stripe delivery
needs `STRIPE_WEBHOOK_SECRET`, the per-endpoint signing secret shown when a webhook endpoint is
created in the Stripe dashboard. Until you configure it locally, Stripe signature verification is
proved only by the suite, which injects a synthetic secret and checks the scheme exactly: `t=`,
`v1=`, HMAC-SHA256 over `<timestamp>.<raw body>`, constant-time compare, and a 300-second tolerance.
Creating the endpoint and adding the variable turns steps 8–11 into a Stripe pass with no code
change.

---

## Recording a manual run

Record results in an operator run log outside the repository, one line per step: the step number,
what happened, and whether it matched. Where a value had to be shown to prove a step, mask it —
first character and domain for an email, last four digits for a phone number, and never a name at
all. No key, secret, signature or card number goes into any run log, the README or a commit, and no
`curl` invocation that carried an `Authorization` header gets pasted with its header intact.
