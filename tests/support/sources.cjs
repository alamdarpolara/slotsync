"use strict";

// Every source file under a directory, the repo-relative way to name one, and the text of one with its
// comments taken out. Shared because several suites make a claim about what the files under src/ contain
// rather than about what one function returns, and a second copy of a walker is a second way for a scan
// to miss the file that matters — a directory it does not descend into, or an extension it does not
// recognise.
//
// `stripComments` exists because this repository's comments explain a good deal: a comment in
// `src/config/payments.ts` names `Stripe-Signature` to say what the signing secret is for, a comment in
// `stripe.ts` names `STRIPE_PUBLISHABLE_KEY` to say why nothing reads it, and each provider module names
// the *other* provider to say why their staleness windows differ. A scan over raw text counts all of that
// as knowledge and fails on the sentence that documents the rule, so a scan that asks what the code knows
// reads the code. Every such scan also asserts the pair that makes it mean something: the raw text still
// holds the name, and the stripped text does not.

const fs = require("node:fs");
const path = require("node:path");

const ROOT = path.join(__dirname, "..", "..");
const SOURCE_FILE = /\.(?:[cm]?[jt]sx?)$/;

// Depth-first over every directory, so a route segment added later is scanned from the day it exists.
function sourcesUnder(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(directory, entry.name);

    if (entry.isDirectory()) {
      return sourcesUnder(full);
    }

    return SOURCE_FILE.test(entry.name) ? [full] : [];
  });
}

// The src/ tree, which is where every scan below looks: tests are allowed to mention anything.
function sourcesInSrc() {
  return sourcesUnder(path.join(ROOT, "src"));
}

const repoRelative = (absolute) =>
  path.relative(ROOT, absolute).split(path.sep).join("/");

const readSource = (absolute) => fs.readFileSync(absolute, "utf8");

// Quote state is tracked so that a `//` inside a string survives: `"https://api.stripe.com/v1"` is an
// endpoint this repository names in code, and a stripper that cut it would turn a real finding into a
// silent pass. Regex literals are not tracked, which is safe for these scans because none of the
// patterns searched for can be produced by mistaking a regex for a comment.
function stripComments(source) {
  let out = "";
  let quote = null;
  let index = 0;

  while (index < source.length) {
    const char = source[index];
    const next = source[index + 1];

    if (quote !== null) {
      out += char;

      if (char === "\\") {
        out += next ?? "";
        index += 2;
        continue;
      }

      if (char === quote) {
        quote = null;
      }

      index += 1;
      continue;
    }

    if (char === '"' || char === "'" || char === "`") {
      quote = char;
      out += char;
      index += 1;
      continue;
    }

    if (char === "/" && next === "/") {
      while (index < source.length && source[index] !== "\n") {
        index += 1;
      }

      continue;
    }

    if (char === "/" && next === "*") {
      index += 2;

      while (
        index < source.length &&
        !(source[index] === "*" && source[index + 1] === "/")
      ) {
        index += 1;
      }

      index += 2;
      continue;
    }

    out += char;
    index += 1;
  }

  return out;
}

module.exports = {
  ROOT,
  readSource,
  repoRelative,
  sourcesInSrc,
  sourcesUnder,
  stripComments,
};
