"use strict";

/**
 * Single-command Demo Data Importer & Full-Surface Verification Test
 *
 * Run with ONE command:
 *   npm run test:demo
 *
 * Imports comprehensive, date-relative dummy data covering every app state,
 * verifies SSR rendering across all public and system-admin routes, and leaves
 * all seeded records persisted in PostgreSQL for manual testing & README screenshots.
 */

const assert = require("node:assert/strict");
const Module = require("node:module");
const { after, before, describe, it } = require("node:test");
