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

    assert.deepEqual([...activeNames].sort(), expectedActive);

    // Provider and reminder subsets stay disjoint and fully included in VALIDATED_ENV_KEYS.
    for (const key of PROVIDER_ENV_KEYS) {
      assert.ok(VALIDATED_ENV_KEYS.includes(key), key);
      assert.ok(!REMINDER_ENV_KEYS.includes(key), key);
    }
    for (const key of REMINDER_ENV_KEYS) {
      assert.ok(VALIDATED_ENV_KEYS.includes(key), key);
    }
  });

  it("contains zero real credentials, zero live-mode prefixes, and gitignores .env* while tracking .env.example", () => {
    for (const entry of active) {
      assert.ok(
        entry.value.length > 0,
        `${entry.name} must have a non-empty value`,
      );
      assert.ok(
        !LOOKS_LIKE_REAL_SECRET.test(entry.value),
        `${entry.name} in .env.example resembles a real secret`,
      );
      assert.ok(
        !LIVE_MODE_PREFIX.test(entry.value),
        `${entry.name} in .env.example carries a live-mode prefix`,
      );
    }

    assert.match(GITIGNORE_TEXT, /^\.env\*/m);
    assert.match(GITIGNORE_TEXT, /^!\.env\.example$/m);
  });

  it("refuses a verbatim copy of .env.example for every secret and connection placeholder without echoing values", () => {
    const dir = mkdtempSync(join(tmpdir(), "env-audit-"));
    const probeEnvPath = join(dir, "verbatim.env");
    writeFileSync(probeEnvPath, EXAMPLE_TEXT, "utf8");

    const envFromExample = Object.fromEntries(
      active.map((entry) => [entry.name, entry.value]),
    );

    try {
      const run = spawnSync(
        process.execPath,
        [
          `--env-file=${probeEnvPath}`,
          "-e",
          'require("./tests/support/load-typescript.cjs").install(); const { env } = require("@/config/env"); void env.DATABASE_URL;',
        ],
        {
          cwd: ROOT,
          env: { PATH: process.env.PATH, ...envFromExample },
          encoding: "utf8",
        },
      );

      assert.notEqual(run.status, 0);

      for (const refusedKey of [
        "DATABASE_URL",
        "CLERK_SECRET_KEY",
        "NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY",
        "STRIPE_PUBLISHABLE_KEY",
        "STRIPE_SECRET_KEY",
        "STRIPE_WEBHOOK_SECRET",
        "RAZORPAY_KEY_ID",
        "RAZORPAY_KEY_SECRET",
        "RAZORPAY_WEBHOOK_SECRET",
        "RESEND_API_KEY",
        "REMINDER_FROM_EMAIL",
        "WHATSAPP_ACCESS_TOKEN",
        "WHATSAPP_PHONE_NUMBER_ID",
        "WHATSAPP_TEMPLATE_NAME",
        "WHATSAPP_TEMPLATE_LANGUAGE",
      ]) {
        assert.match(
          run.stderr,
          new RegExp(`\\b${refusedKey}\\b`),
          `${refusedKey} was not refused on verbatim .env.example`,
        );
      }

      // Never echo secret placeholder values back into stderr.
      for (const secretName of [
        "RAZORPAY_KEY_SECRET",
        "RAZORPAY_WEBHOOK_SECRET",
        "WHATSAPP_ACCESS_TOKEN",
      ]) {
        assert.ok(
          !run.stderr.includes(envFromExample[secretName]),
          `${secretName} value was echoed into error output`,
        );
      }
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("restricts direct process.env reads under src/ to src/config/env.ts, src/db/preflight.ts, and Next's NEXT_RUNTIME guard in src/instrumentation.ts", () => {
    const readers = sourcesInSrc()
      .filter((file) =>
        /\bprocess\.env\b/.test(stripComments(readSource(file))),
      )
      .map(repoRelative)
      .sort();

    assert.deepEqual(readers, [
      "src/config/env.ts",
      "src/db/preflight.ts",
      "src/instrumentation.ts",
    ]);
  });
});
