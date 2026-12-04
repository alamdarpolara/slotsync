# WhatsApp reminder smoke-test checklist (Meta Cloud API v26.0)

**Not run against a live account (not run now, and not runnable without a Meta Business Portfolio,
a verified WhatsApp Business Account sender number, and an approved utility template).** This
checklist covers manual verification of outbound appointment reminder messages over Meta's WhatsApp
Cloud API (`POST https://graph.facebook.com/v26.0/<PHONE_NUMBER_ID>/messages`), and has **not been
run against a live account**: this repository requires no Meta credentials to build, serve, or pass
`npm run ci`. Everything the committed suite proves about WhatsApp reminders — Graph `v26.0`
template wire formatting, Bearer authorization, E.164 recipient normalization, 4-parameter body
sanitization, `SKIP LOCKED` claim leasing, retryable vs permanent Graph error mapping, and PII
silence — is proved deterministically over the injected `Transport` seam with zero network traffic.

---

## 0. Account operations required before live sending

Meta enforces three account-level prerequisites outside application code:

1. **Meta Business Portfolio, WABA, and System User token:**
   - Register a dedicated sender number under WhatsApp Manager and record its numeric
     **Phone Number ID** (`WHATSAPP_PHONE_NUMBER_ID` — not the display phone number).
   - Create a System User in Meta Business Settings with `whatsapp_business_messaging` permission on
     that WABA and generate a permanent access token (`WHATSAPP_ACCESS_TOKEN`).
2. **Approved Utility Message Template (`4` body parameters):**
   - Outside the 24-hour customer service window, WhatsApp Cloud API permits **approved template
     messages only**. Create a **Utility** template (`WHATSAPP_TEMPLATE_NAME`, e.g.
     `appointment_reminder`) in language `WHATSAPP_TEMPLATE_LANGUAGE` (e.g. `en` or `en_US`) whose
     body carries **exactly four** positional text variables (`{{1}}`..`{{4}}`) so parameter count
     matches `src/services/reminders/whatsapp.ts` and avoids Graph error `#132000`:
     - `{{1}}` — Customer name
     - `{{2}}` — Business name
     - `{{3}}` — Service name
     - `{{4}}` — Appointment date, time range, and IANA timezone
   - Example template body:
     `Hello {{1}}, this is a reminder of your appointment with {{2}} for {{3}} on {{4}}.`
3. **Customer opt-in and consent:**
   - Meta's WhatsApp Business Messaging Policy requires explicit customer opt-in before sending
     outbound business-initiated templates. Obtain and document opt-in on your live deployment
     before setting the four `WHATSAPP_*` variables in production.

---

## 1. Environment hygiene

Put the four variables in `.env` only, keeping `.env` mode `600` and untracked:

```sh
stat -c '%a %n' .env                               # must print 600 .env
git ls-files --error-unmatch .env                  # must fail: .env is untracked
grep -c '^WHATSAPP_' .env                          # must print 4
```

---

## 2. Database and unconfigured-safety gate

```sh
npm run db:migrate
TMPDIR=/var/tmp npm_config_cache=/var/tmp/npmcache npm run ci
env -u WHATSAPP_ACCESS_TOKEN -u WHATSAPP_PHONE_NUMBER_ID \
    -u WHATSAPP_TEMPLATE_NAME -u WHATSAPP_TEMPLATE_LANGUAGE \
  TMPDIR=/var/tmp npm_config_cache=/var/tmp/npmcache npm test 2>&1 | tail -8
```

**Expect:** zero failures in both runs (`992` cases across `51` files at Feature 13). When the
`WHATSAPP_*` variables are unset, `sendDueReminders()` reports `"whatsapp"` in
`unconfiguredChannels` and leaves `'whatsapp'` reminder rows untouched (`attempts = 0`,
`failed_at IS NULL`) while still dispatching configured `'email'` reminders.

---

## 3. Schedule and deliver one live WhatsApp template reminder

1. Confirm a test booking using a WhatsApp-enabled phone number **you own** as `customer_phone`
   (stored in E.164, e.g. `+919876543210`), scheduled 60–1440 minutes ahead.
2. Verify that `reminders` contains two unsent rows for the booking (`type = 'email'` and
   `type = 'whatsapp'`), both with `sent_at IS NULL` and `attempts = 0`.
3. Once `scheduled_at <= now()`, run `sendDueReminders()`.

**Expect:**

- The `'whatsapp'` row records `sent_at IS NOT NULL`, `provider_message_id` starting with `wamid.`,
  `claimed_at IS NULL`, and `attempts = 1`.
- Your controlled handset receives one utility template message formatted in
  `business_settings.timezone`.
- Re-running `sendDueReminders()` immediately reports `attempted: 0, sent: 0` and sends no duplicate
  message.
