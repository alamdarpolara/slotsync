"use strict";

// The provider configuration, and the claim that none of it is required. Five things are being
// settled here, before any provider module exists:
//
//   1. the seven variables are named once, and src/config/env.ts declares exactly that set — so a
//      name can be added to neither file without a case here naming the drift;
//   2. an environment with none of the seven still resolves, which is the whole reason they are
//      optional: readEnv() throws ONE error listing every failure, so a required provider variable
//      would take `npm run ci` down on a machine that has no keys, and Razorpay has no merchant
//      account here at all;
//   3. a malformed value is refused by name and never echoed, which is only true because every one of
//      the seven carries its own error message — zod's prettified output prints the message and the
//      path, and prints a received value only when the message is the default one;
//   4. the constants this feature will build requests from are the literals in their own file, so a
//      URL or a tolerance cannot drift from the number the file says it is;
