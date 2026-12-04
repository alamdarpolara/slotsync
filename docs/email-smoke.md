# Email reminder smoke-test checklist (Resend)

**Not run against a live account (not run now, and not runnable without a Resend account and a
verified sending domain).** This checklist covers manual verification of outbound appointment
reminder emails over Resend's HTTP API (`POST https://api.resend.com/emails`), and has **not been
run against a live account**: this repository requires no email credentials to build, serve, or pass
`npm run ci`. Everything the committed suite proves about email reminders — wire formatting,
`Authorization: Bearer`, `Idempotency-Key: reminder:<reminderId>`, business-timezone timestamp
rendering, HTML escaping, `SKIP LOCKED` claim leasing, retryable vs permanent error mapping, and
cancellation cleanup — is proved deterministically over the injected `Transport` seam with zero
network traffic.

Run this checklist in order when real Resend credentials and a verified domain are available.

---

## 0. What you need before starting

| Requirement                 | Where it comes from                                                       |
| --------------------------- | ------------------------------------------------------------------------- |
| A Resend account            | `resend.com` dashboard                                                    |
| A verified sending domain   | Resend Dashboard → Domains (SPF and DKIM records verified)                |
| `RESEND_API_KEY` (`re_...`) | Resend Dashboard → API Keys (Sending access restricted to your domain)    |
| `REMINDER_FROM_EMAIL`       | Sender on that verified domain, e.g. `Studio <bookings@yourdomain.com>`   |
| A mailbox you control       | Used as `customer_email` on the test booking so no third party is emailed |

---

## 1. Environment hygiene

Add `RESEND_API_KEY` and `REMINDER_FROM_EMAIL` to `.env` only. Keep `.env` mode `600` and untracked;
`.env.example` must retain its `YOUR_` placeholders.

```sh
stat -c '%a %n' .env                                        # must print 600 .env
git ls-files --error-unmatch .env                           # must fail: .env is untracked
grep -E '^(RESEND_API_KEY|REMINDER_FROM_EMAIL)=' .env | wc -l # must print 2
```

---

## 2. Database and unconfigured-safety gate

Apply migrations and confirm the full CI gate passes both with and without the two variables:

```sh
npm run db:migrate
TMPDIR=/var/tmp npm_config_cache=/var/tmp/npmcache npm run ci
env -u RESEND_API_KEY -u REMINDER_FROM_EMAIL \
  TMPDIR=/var/tmp npm_config_cache=/var/tmp/npmcache npm test 2>&1 | tail -8
```

**Expect:** zero failures in both runs, and identical test counts (`984` cases across `50` files at
Feature 12).

---

## 3. Schedule and deliver one live reminder

1. Ensure `business_settings`, an active service, and open hours exist on a date between 2 hours and
   24 hours ahead in the business timezone.
2. Create and confirm a test booking using your controlled mailbox as `customer_email` (confirmed
   60–1440 minutes before `starts_at` so `scheduled_at = starts_at - 60 minutes`, or move
   `scheduled_at` to `now()` in a disposable local database for immediate delivery).
3. Verify that `reminders` holds one row with `type = 'email'`, `sent_at IS NULL`, `failed_at IS
NULL`, and `attempts = 0`.
4. Run `sendDueReminders()` once from a local one-off Node invocation against the development
   database.

**Expect:**

- Summary reports `attempted: 1, sent: 1, retryableFailed: 0, permanentlyFailed: 0`.
- The `reminders` row now has `sent_at IS NOT NULL`, `provider_message_id` populated with Resend's
  message UUID, `claimed_at IS NULL`, and `attempts = 1`.
- Your controlled mailbox receives one email whose `From` matches `REMINDER_FROM_EMAIL` and whose
  appointment date and time match `business_settings.timezone`.

---

## 4. Replay and cancellation checks

1. Re-run `sendDueReminders()` immediately against the same database.
   - **Expect:** `attempted: 0, sent: 0`, and no second email in your inbox or Resend logs.
2. Create and confirm a second disposable booking > 24 hours out, confirm its unsent `'email'` row
   exists in `reminders`, then cancel the booking from `/dashboard/bookings/[id]`.
   - **Expect:** the unsent `reminders` row is deleted in the cancellation transaction, while the
     already-sent row from step 3 remains intact as an audit record.
