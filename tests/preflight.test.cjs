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
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { describe, it } = require("node:test");

const ROOT = join(__dirname, "..");
const GATE = join("tests", "support", "preflight.cjs");

// An env file that exists and is empty, so the child reads nothing from it and the environment this
// test builds is the whole truth. Pointing at the real .env would hand the child the very variable
// the first case is about. Pointing at a file that is missing would read nothing either, but node
// announces that on stderr, and the number of lines is what is being asserted.
const EMPTY_ENV = join(mkdtempSync(join(tmpdir(), "preflight-")), "empty.env");

writeFileSync(EMPTY_ENV, "");

function runGate(env) {
  const run = spawnSync(process.execPath, [`--env-file=${EMPTY_ENV}`, GATE], {
    cwd: ROOT,
    env,
    encoding: "utf8",
  });

  return {
    status: run.status,
    stdout: run.stdout ?? "",
    stderr: run.stderr ?? "",
    lines:
      (run.stderr ?? "").trim() === "" ? [] : run.stderr.trim().split("\n"),
  };
}

// The process environment minus the one variable under test, so nothing else can supply it.
function withoutDatabaseUrl() {
  const env = { ...process.env };

  delete env.DATABASE_URL;

  return env;
}

// A connection string for a database that is not there, carrying a unique canary secret so common
// local dev passwords (like "slotsync" or "postgres") never collide with the target database name.
function absentDatabase() {
  const url = new URL(process.env.DATABASE_URL);
  const canaryPassword = `preflight_canary_${randomUUID()}`;

  if (!url.username) {
    url.username = "slotsync";
  }
  url.password = canaryPassword;
  url.pathname = "/slotsync_preflight_absent";

  return { url: url.toString(), password: canaryPassword };
}

describe("the gate before the suite", () => {
  it("says one sentence and stops when DATABASE_URL is not set", () => {
    const gate = runGate(withoutDatabaseUrl());

    assert.equal(gate.status, 1);
    assert.equal(gate.lines.length, 1, gate.stderr);
    assert.match(gate.lines[0], /^database: DATABASE_URL is not set/);
    assert.match(gate.lines[0], /npm run db:provision/);
  });

  it("says one sentence and stops when the database cannot be reached", () => {
    const { url, password } = absentDatabase();
    const gate = runGate({ ...withoutDatabaseUrl(), DATABASE_URL: url });

    assert.equal(gate.status, 1);
    assert.equal(gate.lines.length, 1, gate.stderr);
    assert.match(gate.lines[0], /^database: Cannot reach the database at /);
    assert.match(gate.lines[0], /localhost:5432\/slotsync_preflight_absent/);
    assert.match(gate.lines[0], /npm run db:provision/);
    assert.ok(password.length > 0, "the fixture had a password to hide");
    assert.ok(
      !gate.stderr.includes(password),
      "the sentence quoted the connection it was given",
    );
  });

  it("names no variable it was not asked about", () => {
    const gate = runGate(withoutDatabaseUrl());
    const output = `${gate.stdout}\n${gate.stderr}`;

    assert.ok(!/clerk/i.test(output), output);
    assert.ok(!/sk_test|pk_test|NEXT_PUBLIC/.test(output), output);
    assert.ok(!/EnvironmentError|ZodError/.test(output), output);
  });

  it("prints no stack trace", () => {
    const gate = runGate(withoutDatabaseUrl());
    const output = `${gate.stdout}\n${gate.stderr}`;

    assert.ok(!output.includes("\n    at "), output);
    assert.ok(!/^\s*stack:/m.test(output), output);
    assert.ok(!output.includes("node:internal"), output);
  });

  it("says nothing at all when the database is ready", () => {
    const gate = runGate({
      ...withoutDatabaseUrl(),
      DATABASE_URL: process.env.DATABASE_URL,
    });

    assert.equal(gate.status, 0, gate.stderr);
    assert.equal(gate.stderr, "");
    assert.equal(gate.stdout, "");
  });

  it("targets explicit tests/*.test.cjs files in package.json so node --test works on both Node 20 and Node 22+", () => {
    const pkg = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8"));
    assert.equal(
      pkg.scripts.test,
      "node --env-file-if-exists=.env --test-concurrency=1 --test tests/*.test.cjs",
    );

    const topLevelTests = readdirSync(join(ROOT, "tests")).filter((entry) =>
      entry.endsWith(".test.cjs"),
    );
    assert.ok(topLevelTests.length >= 50);

    // Ensure no nested *.test.cjs files exist in subdirectories where tests/*.test.cjs would miss them.
    const nestedDirs = readdirSync(join(ROOT, "tests"), {
      withFileTypes: true,
    }).filter((entry) => entry.isDirectory());
    for (const dir of nestedDirs) {
      const nestedTests = readdirSync(join(ROOT, "tests", dir.name)).filter(
        (entry) => entry.endsWith(".test.cjs"),
      );
      assert.deepEqual(nestedTests, []);
    }
  });
});
