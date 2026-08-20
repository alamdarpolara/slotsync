"use strict";

// The injected transport, the five shapes that arrive over it, and the five typed results that leave.
//
// Every case here runs against a provider built on a script rather than against the transport function
// alone, because the claim is not "callProvider maps a status" but "no provider call becomes a throw or a
// 500". The provider under test is `tests/support/scripted-provider.cjs`, which builds its request with
// `jsonRequest` and reads its answer with `readJson` exactly as the two real providers will in Prompts 26
// and 27; the script is the only thing that stands in for a network.

const assert = require("node:assert/strict");
const { afterEach, describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");
