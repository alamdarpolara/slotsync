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
        "pgpass",
        "postgres-array",
        "postgres-bytea",
        "postgres-date",
        "postgres-interval",
        "split2",
        "xtend",
      ]) {
        const target = path.join(ROOT, "node_modules", entry);
        if (existsSync(target)) {
          symlinkSync(
            target,
            path.join(isolatedRoot, "node_modules", entry),
            "dir",
          );
        }
      }

      assert.equal(existsSync(path.join(isolatedRoot, "src")), false);
      assert.equal(existsSync(path.join(isolatedRoot, "tests")), false);
      assert.equal(
        existsSync(path.join(isolatedRoot, "node_modules", "typescript")),
        false,
      );

      const migrateRun = spawnSync(
        process.execPath,
        [path.join(isolatedRoot, "scripts", "migrate.mjs")],
        {
          cwd: isolatedRoot,
          env: {
            PATH: process.env.PATH,
            DATABASE_URL: process.env.DATABASE_URL,
          },
          encoding: "utf8",
        },
      );
      assert.equal(migrateRun.status, 0, migrateRun.stderr);

      const migrateRecord = JSON.parse(migrateRun.stdout.trim());
      assert.equal(migrateRecord.level, "info");
      assert.equal(migrateRecord.event, "db.migrations.completed");
      assert.equal(migrateRecord.appliedMigrations, 22);

      const jobsRun = spawnSync(
        process.execPath,
        [path.join(isolatedRoot, "scripts", "run-jobs.mjs"), "--once"],
        {
          cwd: isolatedRoot,
          env: {
            PATH: process.env.PATH,
            DATABASE_URL: process.env.DATABASE_URL,
            CLERK_SECRET_KEY: process.env.CLERK_SECRET_KEY,
            NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:
              process.env.NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY,
            OWNER_EMAIL: process.env.OWNER_EMAIL,
          },
          encoding: "utf8",
        },
      );
      assert.equal(jobsRun.status, 0, jobsRun.stderr);

      const jobEvents = jobsRun.stdout
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line));
      assert.equal(jobEvents.length, 4);
      assert.deepEqual(jobEvents.map((entry) => entry.sweep).sort(), [
        "holds",
        "payment_reconciliation",
        "reminders",
        "webhooks_and_refunds",
      ]);

      // Refuses placeholder DATABASE_URL without echoing credentials.
      const placeholderSecret = "YOUR_SUPER_SECRET_DB_PASSWORD";
      const badMigrateRun = spawnSync(
        process.execPath,
        [path.join(isolatedRoot, "scripts", "migrate.mjs")],
        {
          cwd: isolatedRoot,
          env: {
            PATH: process.env.PATH,
            DATABASE_URL: `postgresql://slotsync:${placeholderSecret}@db:5432/slotsync`,
          },
          encoding: "utf8",
        },
      );
      assert.equal(badMigrateRun.status, 1);
      assert.ok(!badMigrateRun.stdout.includes(placeholderSecret));
      assert.ok(!badMigrateRun.stderr.includes(placeholderSecret));
      const badRecord = JSON.parse(badMigrateRun.stderr.trim());
      assert.equal(badRecord.event, "db.migrations.invalid_env");
    } finally {
      rmSync(isolatedRoot, { recursive: true, force: true });
      rmSync(path.join(ROOT, "dist"), { recursive: true, force: true });
    }
  });
});

describe("production Docker & Compose artifacts", () => {
  it("enables standalone output, hardens Dockerfile & .dockerignore, and wires db -> migrate -> web + jobs in compose.yaml", () => {
    const nextConfig = readSource("next.config.ts");
    const dockerfile = readFileSync(path.join(ROOT, "Dockerfile"), "utf8");
    const dockerignore = readFileSync(path.join(ROOT, ".dockerignore"), "utf8");
    const compose = readFileSync(path.join(ROOT, "compose.yaml"), "utf8");

    assert.match(nextConfig, /output:\s*"standalone"/);

    for (const ignored of [
      ".git",
      ".env",
      ".env.*",
      "node_modules",
      ".next",
      "dist",
      "tests",
    ]) {
      assert.match(
        dockerignore,
        new RegExp(`^${ignored.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`, "m"),
        `${ignored} missing from .dockerignore`,
      );
    }

    assert.match(dockerfile, /^FROM node:20-bookworm-slim AS deps$/m);
    assert.match(dockerfile, /^FROM node:20-bookworm-slim AS builder$/m);
    assert.match(dockerfile, /^FROM node:20-bookworm-slim AS runner$/m);
    assert.match(dockerfile, /^USER nextjs$/m);
    assert.match(dockerfile, /^ENTRYPOINT \["\/usr\/bin\/tini", "--"\]$/m);
    assert.match(dockerfile, /^CMD \["node", "server\.js"\]$/m);
    assert.match(dockerfile, /HEALTHCHECK[\s\S]*\/api\/health/);

    // Never declare secret keys as Dockerfile ARG or ENV instructions.
    for (const secretKey of [
      "DATABASE_URL",
      "CLERK_SECRET_KEY",
      "STRIPE_SECRET_KEY",
      "STRIPE_WEBHOOK_SECRET",
      "RAZORPAY_KEY_SECRET",
      "RAZORPAY_WEBHOOK_SECRET",
      "RESEND_API_KEY",
      "WHATSAPP_ACCESS_TOKEN",
    ]) {
      assert.doesNotMatch(
        dockerfile,
        new RegExp(`^(?:ARG|ENV)\\s+.*\\b${secretKey}\\b`, "m"),
        `${secretKey} must never be baked into Dockerfile ARG/ENV`,
      );
    }

    assert.match(compose, /^\s*db:\s*$/m);
    assert.match(compose, /^\s*migrate:\s*$/m);
    assert.match(compose, /^\s*web:\s*$/m);
    assert.match(compose, /^\s*jobs:\s*$/m);
    assert.match(compose, /image:\s*postgres:17-bookworm/);
    assert.match(compose, /condition:\s*service_completed_successfully/);
    assert.doesNotMatch(compose, /5432:5432/);
  });
});
