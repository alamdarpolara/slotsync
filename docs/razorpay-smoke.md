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

