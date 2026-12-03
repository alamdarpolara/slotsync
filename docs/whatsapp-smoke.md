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

