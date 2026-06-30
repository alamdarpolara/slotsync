"use strict";

// One refusal the suite cannot produce inside itself: a deployment with no provider credentials.
//
// `env` resolves the whole schema on first read and memoises it, and the support modules this suite
// requires assign obviously-fake credentials before anything reads it — which is what makes every other
// case reachable. So a process that wants a variable to be *missing* has to be a process of its own,
// spawned with the provider variables deleted from its environment. This is that process.
//
// It seeds one hold, posts one pay form, and writes one JSON document to the file it was given: where
// the action sent the customer, what it reported, how many times it reached for the network, and what
// it left in the database. A file rather than stdout, because requiring the test runner's harness makes
// node print a TAP summary on the way out and a parent that parsed stdout would be parsing two voices.
//
// It shares a database with the suite that spawned it, so it adds two rows and removes exactly those
// two, and it holds a slot no fixture in the parent uses. A process that emptied every table would take
// the parent's services with it: the case that spawned it would pass and the next one would fail for a
// reason that has nothing to do with it.

