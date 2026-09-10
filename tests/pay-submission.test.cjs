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

// First, and the order is load-bearing: this module installs the AsyncLocalStorage global that Next's
// server modules read when they are loaded, so a require that pulled one of them in earlier would leave
// a stub in place and every scope below would throw.
const {
  cookieOf,
  inActionScope,
  replayOf,
} = require("./support/request-scope.cjs");

const {
  PAY_SUBMISSION_MAX_AGE_SECONDS,
  PAY_SUBMISSION_VALUE_LIMIT,
  clearPaySubmission,
  decodePaySubmission,
  encodePaySubmission,
  paySubmissionCookieName,
  readPaySubmission,
  writePaySubmission,
} = require("@/lib/pay-submission");
const { holdPath } = require("@/lib/links");

const HOLD = "3f0d2a4e-6d4a-4f5b-9c2e-8a1d0e7f6b5c";
const OTHER_HOLD = "9a1b2c3d-4e5f-4a6b-8c7d-0e1f2a3b4c5d";

// A refusal as the pay step produces one: a number typed with letters in it, and the sentence the schema
// wrote for it. The name is not ASCII, because a cookie that mangled a customer's name would be a
// reason to type it somewhere else.
const SUBMISSION = {
  customerName: "आशा Patel",
  customerEmail: "asha@example.com",
  customerPhone: "call me",
  issues: [
    {
      field: "customerPhone",
      message:
        "Must contain only digits, and the spaces, dashes and parentheses that group them",
    },
  ],
};

// Writes one submission inside an action scope and answers with the single cookie the response carries:
// as the wire spells it, and taken apart.
async function written(options = {}) {
  const { sent } = await inActionScope({ path: holdPath(HOLD) }, async () => {
    const { cookies } = require("next/headers");

    writePaySubmission(await cookies(), {
      holdId: options.holdId ?? HOLD,
      submission: options.submission ?? SUBMISSION,
      secure: options.secure ?? true,
    });
  });

  assert.equal(sent.length, 1, JSON.stringify(sent));

  return { wire: sent[0], cookie: cookieOf(sent[0]) };
}

// A cookie as a request carries one. The value is encoded because a header is latin1 and a customer's
// name may not be: this is what a browser sends back for a Set-Cookie it was given, and what the
// framework decodes on the way in.
const onTheWire = (name, value) => `${name}=${encodeURIComponent(value)}`;

// Sends a cookie back the way a browser does — the pair, and none of the attributes — and reads it.
async function readBack(setCookie, holdId = HOLD) {
  const { result } = await inActionScope(
    { path: holdPath(holdId), cookieHeader: replayOf(setCookie) },
    async () => {
      const { cookies } = require("next/headers");

      return readPaySubmission(await cookies(), holdId);
    },
  );

  return result;
}
