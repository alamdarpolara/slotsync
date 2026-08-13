// The payments configuration: which variables this feature reads, where the two providers live, and
// how old a signed delivery may be before it is refused.
//
// Every URL and every number a provider module needs is named here once, so no second file carries a
// second copy and the two cannot drift. `tests/payments-config.test.cjs` reads the literals back out
// of this file and compares them with the exported values, in the style `tests/hold-duration.test.cjs`
// already uses for `HOLD_MINUTES`, so a constant cannot quietly disagree with the number the file says
// it is.
//
// This module holds no key and reads nothing at import time. `src/config/env.ts` declares the seven
// variables as optional and each provider module reads its own lazily, at construction, and fails
// then with a sentence naming the variable and never its value.

