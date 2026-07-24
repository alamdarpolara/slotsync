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

