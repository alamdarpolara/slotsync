"use strict";

// Letting a hold go: the statement that frees a time, the answer a release gives when there is nothing
// left to free, and the day that has to offer the time again.
//
// The first half is the write against the live database — one statement, on the boundary the sweep uses,
// so whether a sweep has run stays as invisible from here as it is from the hold page. The second half is
// the read that follows it, because a release is worth exactly what the next visitor sees: the proof is
// not the redirect and not the row, it is the day offering the time again on the very next read. The last
// is the public action, every path of which ends in a redirect because its caller is a plain HTML form.

const assert = require("node:assert/strict");
const { randomUUID } = require("node:crypto");
const path = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");
const { eq } = require("drizzle-orm");
