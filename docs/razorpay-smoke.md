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

