"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
} = require("node:fs");
const { tmpdir } = require("node:os");
const path = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const { ROOT, readSource } = require("./support/sources.cjs");
const { createHealthHandler } = require("@/app/api/health/route");
const { config: proxyConfig } = require("@/proxy");

describe("container health readiness endpoint (/api/health)", () => {
  it("answers 200 ok with no-store caching when PostgreSQL and all migrations are ready", async () => {
    const handler = createHealthHandler({
      beforeProbe: async () => undefined,
    });

    const response = await handler();
    const body = await response.json();

    assert.equal(response.status, 200);
    assert.equal(response.headers.get("cache-control"), "no-store, max-age=0");
    assert.deepEqual(body, { status: "ok", database: "ready" });
  });

  it("answers 503 without leaking connection details and emits a sanitized structured warning when unready", async () => {
    const captured = [];
    const originalWarn = console.warn;
    console.warn = (line) => captured.push(String(line));

    try {
      const handler = createHealthHandler({
        beforeProbe: async () => undefined,
        checkReadiness: async () => ({
          ready: false,
          sentence:
            "Cannot reach the database at postgresql://slotsync:superSecret99@internal-db.private:5432/slotsync: ECONNREFUSED.",
        }),
      });

      const response = await handler();
      const rawText = await response.text();
      const body = JSON.parse(rawText);

      assert.equal(response.status, 503);
      assert.equal(
        response.headers.get("cache-control"),
        "no-store, max-age=0",
      );
      assert.deepEqual(body, { status: "unhealthy", database: "not_ready" });
      assert.ok(!rawText.includes("internal-db.private"));
      assert.ok(!rawText.includes("ECONNREFUSED"));
      assert.ok(!rawText.includes("superSecret99"));

      assert.equal(captured.length, 1);
      assert.ok(!captured[0].includes("superSecret99"));
      const record = JSON.parse(captured[0]);
      assert.equal(record.level, "warn");
      assert.equal(record.event, "health.database.unready");
    } finally {
      console.warn = originalWarn;
    }
  });

  it("bypasses Clerk proxy matchers while preserving Clerk matching on pages and webhook routes", () => {
    const [pageMatcher, apiMatcher] = proxyConfig.matcher;
    // Convert Next.js path-to-regexp group syntax into equivalent RegExp checks for concrete paths.
    const apiRegex = new RegExp(`^${apiMatcher}$`);

    assert.equal(apiRegex.test("/api/health"), false);
    assert.equal(apiRegex.test("/api/webhooks/stripe"), true);
    assert.equal(apiRegex.test("/api/webhooks/razorpay"), true);
    assert.match(pageMatcher, /api\/health/);
  });
});

describe("compiled production CLI runtimes (migrate.mjs & run-jobs.mjs without devDependencies)", () => {
  it("bundles standalone migrate and jobs runtimes that run cleanly with no src/, tests/, or typescript present", () => {
    const buildRun = spawnSync(
      process.execPath,
      [path.join(ROOT, "scripts", "build-runtime.mjs")],
      {
        cwd: ROOT,
        encoding: "utf8",
      },
    );
    assert.equal(buildRun.status, 0, buildRun.stderr);

    const isolatedRoot = mkdtempSync(path.join(tmpdir(), "slotsync-docker-"));

    try {
      mkdirSync(path.join(isolatedRoot, "dist"), { recursive: true });
      mkdirSync(path.join(isolatedRoot, "scripts"), { recursive: true });
      mkdirSync(path.join(isolatedRoot, "node_modules"), { recursive: true });

      cpSync(
        path.join(ROOT, "dist", "migrate-runtime.cjs"),
        path.join(isolatedRoot, "dist", "migrate-runtime.cjs"),
      );
      cpSync(
        path.join(ROOT, "dist", "jobs-runtime.cjs"),
        path.join(isolatedRoot, "dist", "jobs-runtime.cjs"),
      );
      cpSync(
        path.join(ROOT, "scripts", "migrate.mjs"),
        path.join(isolatedRoot, "scripts", "migrate.mjs"),
      );
      cpSync(
        path.join(ROOT, "scripts", "run-jobs.mjs"),
        path.join(isolatedRoot, "scripts", "run-jobs.mjs"),
      );
      symlinkSync(
        path.join(ROOT, "drizzle"),
        path.join(isolatedRoot, "drizzle"),
        "dir",
      );

      // Symlink only the runtime `pg` dependency cluster to mirror Next standalone's traced node_modules.
      for (const entry of [
        "pg",
        "pg-connection-string",
        "pg-int8",
        "pg-pool",
        "pg-protocol",
        "pg-types",
