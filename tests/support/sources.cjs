"use strict";

// Every source file under a directory, the repo-relative way to name one, and the text of one with its
// comments taken out. Shared because several suites make a claim about what the files under src/ contain
// rather than about what one function returns, and a second copy of a walker is a second way for a scan
// to miss the file that matters — a directory it does not descend into, or an extension it does not
// recognise.
//
// `stripComments` exists because this repository's comments explain a good deal: a comment in
// `src/config/payments.ts` names `Stripe-Signature` to say what the signing secret is for, a comment in
// `stripe.ts` names `STRIPE_PUBLISHABLE_KEY` to say why nothing reads it, and each provider module names
// the *other* provider to say why their staleness windows differ. A scan over raw text counts all of that
// as knowledge and fails on the sentence that documents the rule, so a scan that asks what the code knows
// reads the code. Every such scan also asserts the pair that makes it mean something: the raw text still
// holds the name, and the stripped text does not.

