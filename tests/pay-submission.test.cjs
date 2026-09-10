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

describe("what a refused submission carries", () => {
  it("comes back out of a response as the three values that went in", async () => {
    const { wire } = await written();

    assert.deepEqual(await readBack(replayOf(wire)), SUBMISSION);
  });

  it("carries the values as typed, not as parsed", async () => {
    // The parse lowercases an address and turns a bare national number into E.164. A field that showed
    // a customer either of those would be showing them something they never wrote — and for the refusal
    // this cookie carries, the parse produced no value at all.
    const submission = {
      ...SUBMISSION,
      customerEmail: "Asha@Example.COM",
      customerPhone: "98765 43210",
    };
    const { wire } = await written({ submission });

    assert.deepEqual(await readBack(replayOf(wire)), {
      ...submission,
      issues: SUBMISSION.issues,
    });
  });

  it("is addressed to one hold and read by no other", async () => {
    // Two tabs on two holds are two refusals, and one overwriting the other would leave a customer
    // looking at a name they typed into a different form.
    const mine = await written();
    const theirs = await written({ holdId: OTHER_HOLD });

    assert.equal(mine.cookie.name, paySubmissionCookieName(HOLD));
    assert.equal(theirs.cookie.name, paySubmissionCookieName(OTHER_HOLD));
    assert.notEqual(mine.cookie.name, theirs.cookie.name);

    // Arriving with one hold's cookie and asking for another's is what a second tab does.
    assert.equal(await readBack(replayOf(mine.wire), OTHER_HOLD), null);
  });

  it("is scoped to the hold's own path", async () => {
    const { cookie } = await written();

    assert.ok(
      cookie.attributes.includes(`Path=${holdPath(HOLD)}`),
      JSON.stringify(cookie.attributes),
    );
    assert.ok(
      !cookie.attributes.some((attribute) => attribute === "Path=/book"),
      "the cookie rides along with every request the booking surface makes",
    );
  });

  it("expires within five minutes, and sooner than the hold it belongs to", async () => {
    const { cookie } = await written();

    assert.equal(PAY_SUBMISSION_MAX_AGE_SECONDS, 300);
    assert.ok(
      cookie.attributes.includes(`Max-Age=${PAY_SUBMISSION_MAX_AGE_SECONDS}`),
      JSON.stringify(cookie.attributes),
    );
    assert.ok(
      cookie.attributes.some((attribute) => attribute.startsWith("Expires=")),
      "a cookie with no absolute expiry is a session cookie, and a session outlives a hold",
    );
  });

  it("is protected by every attribute that protects a cookie holding contact details", async () => {
    const { cookie: secured } = await written({ secure: true });
    const { cookie: plain } = await written({ secure: false });

    for (const attribute of ["HttpOnly", "SameSite=strict"]) {
      assert.ok(
        secured.attributes.includes(attribute),
        `${attribute} is missing: ${JSON.stringify(secured.attributes)}`,
      );
    }

    assert.ok(secured.attributes.includes("Secure"));
    // Asked for and not given, rather than always on: over plain http in development a secure cookie
    // never arrives, and a form that forgets what was typed is a much harder fault to see than a flag.
    assert.ok(!plain.attributes.includes("Secure"));
  });

  it("shortens a value longer than the limit and keeps the sentence", async () => {
    // The schemas bound a value they accept and not one they refuse, and a refused value is what is
    // stored here. A browser drops a cookie too big to store without saying so, and the customer would
    // get an empty form with no message on it — so the values are shortened and the message is not.
    const submission = {
      ...SUBMISSION,
      customerName: "n".repeat(PAY_SUBMISSION_VALUE_LIMIT + 400),
    };
    const { wire } = await written({ submission });
    const read = await readBack(replayOf(wire));

    assert.equal(read.customerName.length, PAY_SUBMISSION_VALUE_LIMIT);
    assert.deepEqual(read.issues, SUBMISSION.issues);
  });

  it("deletes with the path it was set on", async () => {
    const { sent } = await inActionScope({ path: holdPath(HOLD) }, async () => {
      const { cookies } = require("next/headers");

      clearPaySubmission(await cookies(), HOLD);
    });

    assert.equal(sent.length, 1, JSON.stringify(sent));

    const deleted = cookieOf(sent[0]);

    assert.equal(deleted.name, paySubmissionCookieName(HOLD));
    assert.equal(deleted.value, "");
    // Without the path a browser matches the deletion against the request's own path and the cookie
    // survives the call that was meant to remove it.
    assert.ok(
      deleted.attributes.includes(`Path=${holdPath(HOLD)}`),
      JSON.stringify(deleted.attributes),
    );
    assert.ok(
      deleted.attributes.some((attribute) =>
        attribute.startsWith("Expires=Thu, 01 Jan 1970"),
      ),
      JSON.stringify(deleted.attributes),
    );
  });
});

describe("a cookie this server did not write", () => {
  it("is dropped rather than rendered, and reported once", async () => {
    for (const value of [
      "not json at all",
      "%7B%22customerName%22",
      JSON.stringify([]),
      JSON.stringify(null),
      JSON.stringify({ customerName: "a", customerEmail: "b" }),
      JSON.stringify({ ...SUBMISSION, issues: [{ field: "customerPhone" }] }),
      JSON.stringify({ ...SUBMISSION, issues: ["customerPhone"] }),
    ]) {
      const warnings = [];
      const reported = console.warn;

      console.warn = (...parts) => warnings.push(parts.join(" "));

      let read;

      try {
        read = await readBack(onTheWire(paySubmissionCookieName(HOLD), value));
      } finally {
        console.warn = reported;
      }

      assert.equal(read, null, value);
      assert.equal(warnings.length, 1, value);
      assert.match(warnings[0], /could not be read/, value);
      assert.ok(
        warnings[0].includes(HOLD),
        "the report does not name the hold",
      );
      // The report names the hold and nothing else: a cookie this server cannot read is a cookie whose
      // contents it has not parsed, so there is no value it could name even by accident.
      assert.ok(!warnings[0].includes("आशा"), value);
    }
  });

  it("says nothing at all when there is no cookie", async () => {
    const warnings = [];
    const reported = console.warn;

    console.warn = (...parts) => warnings.push(parts.join(" "));

    let read;

    try {
      read = await inActionScope({ path: holdPath(HOLD) }, async () => {
        const { cookies } = require("next/headers");

        return readPaySubmission(await cookies(), HOLD);
      });
    } finally {
      console.warn = reported;
    }

    assert.equal(read.result, null);
    assert.deepEqual(warnings, []);
  });

  it("keeps a key nobody wrote out of the page", async () => {
    // A cookie is a value a client sends, so the shape that reaches a page is the shape this module
    // rebuilds rather than the shape that arrived.
    const withExtras = JSON.stringify({
      ...SUBMISSION,
      issues: [{ ...SUBMISSION.issues[0], severity: "critical" }],
      admin: true,
    });

    assert.deepEqual(decodePaySubmission(withExtras), SUBMISSION);
  });

  it("round-trips through the codec without a request in front of it", async () => {
    // The codec is a pure function so that this much can be proved without a scope, a database or a
    // framework: everything above is about the wire, and this is about the shape.
    assert.deepEqual(decodePaySubmission(encodePaySubmission(SUBMISSION)), {
      ...SUBMISSION,
    });
    assert.equal(decodePaySubmission(""), null);
  });
});
