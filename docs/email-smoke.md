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

