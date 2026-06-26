"use strict";

// The gate npm runs before the suite, exercised the way a developer meets it: as a child process
// with an environment, so what is asserted is the whole answer — the sentence, the exit code, and
// everything the output does not contain. No harness and no database of its own, apart from the one
// case that asks whether a ready database lets the suite start.

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { randomUUID } = require("node:crypto");
const {
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} = require("node:fs");
