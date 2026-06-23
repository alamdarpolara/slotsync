"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const { mkdtempSync, readFileSync, rmSync, writeFileSync } = require("node:fs");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  ROOT,
  readSource,
  repoRelative,
  sourcesInSrc,
  stripComments,
} = require("./support/sources.cjs");

const {
  CLERK_FRAMEWORK_ENV_KEYS,
  PROVIDER_ENV_KEYS,
  REMINDER_ENV_KEYS,
  VALIDATED_ENV_KEYS,
} = require("@/config/env");

const EXAMPLE_TEXT = readFileSync(join(ROOT, ".env.example"), "utf8");
const GITIGNORE_TEXT = readFileSync(join(ROOT, ".gitignore"), "utf8");

function parseEnvExample(text) {
  const active = [];
  const commented = [];

  for (const rawLine of text.split("\n")) {
    const trimmed = rawLine.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("#")) {
      const m = /^#\s*([A-Z][A-Z0-9_]*)=(.*)$/.exec(trimmed);
      if (m) commented.push({ name: m[1], value: m[2] });
      continue;
    }
    const eqIdx = trimmed.indexOf("=");
    assert.ok(eqIdx > 0, `Malformed .env.example line: ${trimmed}`);
    active.push({
      name: trimmed.slice(0, eqIdx),
      value: trimmed.slice(eqIdx + 1),
    });
  }

  return { active, commented };
}

const LOOKS_LIKE_REAL_SECRET =
  /(?:pk|sk|rk|rzp)_(?:test|live)_[A-Za-z0-9]{8,}|whsec_[A-Za-z0-9]{8,}|re_[A-Za-z0-9]{12,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}/;

const LIVE_MODE_PREFIX = /\b(?:pk|sk|rk|rzp)_live_/;

describe("production environment audit (.env.example <-> src/config/env.ts)", () => {
  const { active, commented } = parseEnvExample(EXAMPLE_TEXT);

  it("keeps exact bidirectional parity between .env.example and src/config/env.ts with zero duplicates or drift", () => {
    const activeNames = active.map((entry) => entry.name);
    assert.equal(
      new Set(activeNames).size,
      activeNames.length,
      "duplicate variable assignment in .env.example",
    );

    // NODE_ENV is deliberately commented out because Next.js sets it per command.
    assert.deepEqual(
      commented.map((entry) => entry.name),
      ["NODE_ENV"],
    );
    assert.ok(!activeNames.includes("NODE_ENV"));

    // NEXT_PUBLIC_CLERK_SIGN_UP_URL must stay unset so invite-only mode never exposes public sign-up.
    assert.ok(!activeNames.includes("NEXT_PUBLIC_CLERK_SIGN_UP_URL"));

    const expectedActive = [
      ...VALIDATED_ENV_KEYS.filter((key) => key !== "NODE_ENV"),
      ...CLERK_FRAMEWORK_ENV_KEYS,
    ].sort();

