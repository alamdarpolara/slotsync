"use strict";

// The suite drives the real TypeScript source from CommonJS. Node 20 cannot load .ts itself, so the
// compiler already pinned as a devDependency transpiles each module as it is required.

const { existsSync, readFileSync } = require("node:fs");
const Module = require("node:module");
const path = require("node:path");
const ts = require("typescript");

const SOURCE_ROOT = path.resolve(__dirname, "..", "..", "src");

// Types are erased, not checked: "npm run typecheck" remains the only type gate.
const compilerOptions = {
  module: ts.ModuleKind.CommonJS,
  target: ts.ScriptTarget.ES2022,
  esModuleInterop: true,
  resolveJsonModule: true,
  isolatedModules: true,
  // The automatic runtime rather than a `React` in scope, because that is what the source is written
  // against: a component transpiled here requires `react/jsx-runtime` exactly as the bundler would
  // have it, and `npm run typecheck` stays the only gate that reads the JSX types.
  jsx: ts.JsxEmit.ReactJSX,
};
