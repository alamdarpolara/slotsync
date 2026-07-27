"use strict";

// The public link, assembled and parsed with no database and no harness: both modules are pure, and
// the point of the cases is that every way a link can be wrong comes back as an answer rather than as
// a throw, and that a link this file builds reads back as the values it was built from.

const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { readBookQuery } = require("@/validation/book");
const {
  ROOT,
  readSource,
  repoRelative,
  sourcesInSrc,
} = require("./support/sources.cjs");
const { BOOK_NOTICES, bookHref } = require("@/lib/links");

const SERVICE = "1b9d6bcd-bbfd-4b2d-9b5d-ab8dfbbd4bed";
const DATE = "2027-06-15";

// One assertion every hostile case shares: an answer came back, with the fields named.
function assertHostile(read, ...paths) {
  assert.equal(read.status, "hostile_input");
  assert.deepEqual(
    read.issues.map((issue) => issue.path),
    paths,
  );
}

describe("a link that asks for nothing is usable", () => {
  it("reads an empty query as the picker", () => {
    const read = readBookQuery({});

    assert.equal(read.status, "usable");
    assert.deepEqual(read.query, {});
  });

  it("reads a service on its own, leaving the date to the page", () => {
    const read = readBookQuery({ service: SERVICE });

    assert.equal(read.status, "usable");
    assert.equal(read.query.service, SERVICE);
    assert.equal(read.query.date, undefined);
  });

  it("reads a date on its own, leaving the service to the picker", () => {
    const read = readBookQuery({ date: DATE });

    assert.equal(read.status, "usable");
    assert.equal(read.query.date, DATE);
    assert.equal(read.query.service, undefined);
  });

  it("keeps both when the link carries both", () => {
    const read = readBookQuery({ service: SERVICE, date: DATE });

    assert.equal(read.status, "usable");
    assert.deepEqual(read.query, { service: SERVICE, date: DATE });
  });

  it("drops parameters it does not know, so a shared link still opens", () => {
    const read = readBookQuery({
      service: SERVICE,
      date: DATE,
      utm_source: "sms",
      ref: ["anything"],
    });

    assert.equal(read.status, "usable");
    assert.deepEqual(read.query, { service: SERVICE, date: DATE });
  });

  it("reads a refusal the link is carrying, beside the day it explains", () => {
    for (const notice of BOOK_NOTICES) {
      const read = readBookQuery({ service: SERVICE, date: DATE, notice });

      assert.equal(read.status, "usable", notice);
      assert.equal(read.query.notice, notice);
      assert.equal(read.query.service, SERVICE);
      assert.equal(read.query.date, DATE);
    }
  });

  it("reads a refusal on its own, with no service and no day beside it", () => {
    const read = readBookQuery({ notice: "just_taken" });

    assert.equal(read.status, "usable");
    assert.deepEqual(read.query, { notice: "just_taken" });
  });

  it("reads a link that carries no refusal as carrying none", () => {
    const read = readBookQuery({ service: SERVICE, date: DATE });

    assert.equal(read.status, "usable");
    assert.equal(read.query.notice, undefined);
  });
});

describe("a refusal the link cannot carry", () => {
  it("answers a value outside the six the way it answers anything else it cannot read", () => {
    // Not a special case for the parameter this feature added: one rule for a public link, so a
    // visitor who types into it gets the same page as one who mistypes a date.
    for (const notice of ["banana", "JUST_TAKEN", "just-taken", "slots", " "]) {
      const read = readBookQuery({ service: SERVICE, date: DATE, notice });

      assertHostile(read, "notice");
      assert.equal(read.issues.length, 1, notice);
    }
  });

  it("answers the seventh reason a hold can be refused as something it has never heard of", () => {
    // Deliberate: that reason is about the catalogue rather than the request, so it is logged where it
    // happens and never put in a link. A hand-built one is refused like any other value.
    assertHostile(
      readBookQuery({
        service: SERVICE,
        date: DATE,
        notice: "lock_window_too_wide",
      }),
      "notice",
    );
  });

  it("refuses a refusal given twice, and one that is present but empty", () => {
    assertHostile(
      readBookQuery({ notice: ["just_taken", "just_taken"] }),
      "notice",
    );
    assertHostile(readBookQuery({ notice: "" }), "notice");
  });

  it("names every parameter it could not read, the new one among them", () => {
    assertHostile(
      readBookQuery({
        service: "haircut",
        date: "2027-02-29",
        notice: "banana",
      }),
      "service",
      "date",
      "notice",
    );
  });
});

describe("the link a refusal travels in", () => {
  it("builds the short address when nothing is asked for", () => {
    assert.equal(bookHref({}), "/book");
    assert.equal(bookHref({ date: null, notice: null }), "/book");
  });

  it("carries a refusal beside the service and the day it explains", () => {
    assert.equal(
      bookHref({ service: SERVICE, date: DATE, notice: "just_taken" }),
      `/book?service=${SERVICE}&date=${DATE}&notice=just_taken`,
    );
  });

  it("leaves the parameter out when there is nothing to say", () => {
    for (const notice of [undefined, null]) {
      assert.equal(
        bookHref({ service: SERVICE, date: DATE, notice }),
        `/book?service=${SERVICE}&date=${DATE}`,
      );
    }
  });

  it("builds a link a refusal can travel in on its own", () => {
    assert.equal(
      bookHref({ notice: "hold_already_exists" }),
      "/book?notice=hold_already_exists",
    );
  });

  it("reads back as the values it was built from, whichever refusal it carries", () => {
    // The round trip is the claim the URL is the page's only state: what a link says and what the page
    // reads cannot drift apart, because nothing else carries either of them.
    for (const notice of [...BOOK_NOTICES, null]) {
      const href = bookHref({ service: SERVICE, date: DATE, notice });
      const query = Object.fromEntries(new URL(href, "http://x").searchParams);
      const read = readBookQuery(query);

      assert.equal(read.status, "usable", href);
      assert.equal(read.query.service, SERVICE, href);
      assert.equal(read.query.date, DATE, href);
      assert.equal(read.query.notice, notice ?? undefined, href);
    }
  });

  it("encodes a refusal rather than concatenating one", () => {
    // The parameter is one of six known words, so nothing here needs escaping today; the case is that
    // the value goes through URLSearchParams anyway, so a seventh name with a space or an ampersand in
    // it could not break the link it travels in.
    const href = bookHref({ notice: "just_taken" });

    assert.equal(
      href,
      `/book?${new URLSearchParams({ notice: "just_taken" })}`,
    );
  });
});

describe("the one place a booking address is assembled", () => {
  it("leaves every booking address in src/ to bookHref", () => {
    const links = path.join(ROOT, "src", "lib", "links.ts");
    const offenders = [];

    for (const file of sourcesInSrc()) {
      const text = readSource(file);
      const relative = repoRelative(file);

      // A literal that already carries a query, or an attribute hardcoded to the page: either is a
      // second place an address is assembled. Comments mentioning the path are neither, and are left
      // alone — the claim is about links, not about prose.
      if (
        /["'`]\/book\?/.test(text) ||
        /\b(?:href|action|to)\s*=\s*["'`{]\s*["'`]?\/book/.test(text)
      ) {
        offenders.push(relative);
      }

      // And the module that owns the address is the only one defining it.
      if (
        relative !== "src/lib/links.ts" &&
        /export function bookHref/.test(text)
      ) {
        offenders.push(`${relative} defines bookHref`);
      }
    }

    assert.deepEqual(offenders, []);
    assert.ok(fs.existsSync(links), "src/lib/links.ts is gone");
  });

  it("is what the pages and panels that link there actually use", () => {
    // A scan is satisfied by deleting the thing it looks for, so the users are named as well: each of
    // these imports bookHref, and the case above says nothing else builds an address of its own.
    const users = [
      "src/app/page.tsx",
      "src/app/book/not-found.tsx",
      "src/app/book/hold/not-found.tsx",
      "src/components/book/service-picker.tsx",
      "src/components/book/date-navigator.tsx",
      "src/components/book/hold-card.tsx",
    ];

    for (const relative of users) {
      const text = readSource(path.join(ROOT, relative));

      assert.match(
        text,
        /bookHref/,
        `${relative} no longer links through bookHref`,
      );
    }
  });
});

describe("a link that cannot be honoured is hostile input", () => {
  it("refuses a service that is a name rather than an identifier", () => {
    assertHostile(readBookQuery({ service: "haircut" }), "service");
  });

  it("refuses forty characters, which is a checksum and not an identifier", () => {
    assertHostile(readBookQuery({ service: "a".repeat(40) }), "service");
  });

  it("refuses a date the calendar does not have", () => {
    assertHostile(readBookQuery({ date: "2027-02-29" }), "date");
  });

  it("refuses a parameter given twice, which arrives as a list", () => {
    const read = readBookQuery({ service: [SERVICE, SERVICE] });

    assertHostile(read, "service");
    assert.equal(read.issues[0].code, "invalid_type");
  });

  it("refuses a percent-encoded null where the date should be", () => {
    assertHostile(readBookQuery({ date: "\u0000" }), "date");
    assertHostile(readBookQuery({ service: `\u0000${SERVICE}` }), "service");
  });

  it("refuses a value that is present but empty", () => {
    assertHostile(readBookQuery({ service: "", date: "" }), "service", "date");
  });

  it("refuses input that is not a query at all", () => {
    for (const input of ["?service=" + SERVICE, null, [SERVICE], 7, true]) {
      const read = readBookQuery(input);

      assert.equal(read.status, "hostile_input", JSON.stringify(input));
      assert.ok(read.issues.length > 0, JSON.stringify(input));
    }
  });
});
