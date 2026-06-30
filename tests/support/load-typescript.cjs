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

// Mirrors the "@/*" path in tsconfig.json, so a require resolves exactly as an import would.
function resolveFromSourceRoot(request) {
  if (!request.startsWith("@/")) {
    return undefined;
  }

  const base = path.join(SOURCE_ROOT, request.slice("@/".length));

  return [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find(
    (candidate) => existsSync(candidate),
  );
}

function install() {
  const resolveFilename = Module._resolveFilename;

  // Anything that is not an "@/…" specifier, or one that does not exist, keeps the normal resolver
  // so a genuine module error still reports the real specifier.
  Module._resolveFilename = function (request, ...rest) {
    const mapped = resolveFromSourceRoot(request);

    return mapped === undefined
      ? resolveFilename.call(this, request, ...rest)
      : mapped;
  };

  // Both halves of the source, because a component is a `.tsx` file and the suite renders components:
  // the pay step's markup is asserted from what this transpiler produces rather than from a
  // description of it. One hook for the two extensions rather than two copies of the same four lines,
  // so a change to the compiler options cannot reach one and miss the other.
  const transpile = (module, filename) => {
    const { outputText } = ts.transpileModule(readFileSync(filename, "utf8"), {
      compilerOptions,
      fileName: filename,
    });

    module._compile(outputText, filename);
  };

  require.extensions[".ts"] = transpile;
  require.extensions[".tsx"] = transpile;
}

module.exports = { install };
