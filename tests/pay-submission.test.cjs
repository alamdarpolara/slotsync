"use strict";

// The channel a refused pay submission travels back on: what goes into the cookie, what comes out of
// it, and what protects it while it is in a customer's jar.
//
// Nothing here touches the database, because nothing about a cookie does. What it does touch is the real
// thing — a request scope built the way Next builds one for a Server Action, and Next's own cookie
// serialisation — so the attributes asserted below are the ones that go on the wire rather than the ones
// this module asked for. A stub jar would have proved only that the module passes its own options to
// itself.

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

