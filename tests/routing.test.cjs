"use strict";

// The routing rule: which provider charges which currency, and the refusal that happens before any
// order exists.
//
// Three things are worth proving here and nowhere else. That the rule is one line and is asked *of the
// provider* rather than answered from a catalogue kept beside it. That a currency nobody can charge is
// refused before a transport is touched, so no provider is left holding an order for a charge that could
// never have been made. And that this file is the only place in `src/` that chooses between the two,
// because a rule re-derived somewhere else is a rule that drifts.
//
// No case reaches a network. The credentials below are the same obviously-fake values the two provider
// support modules assign, repeated here so this file can be read on its own; they are assigned before
// anything touches `env`, which memoises on first access.

const assert = require("node:assert/strict");
