"use strict";

const assert = require("node:assert/strict");
const { readdirSync, readFileSync } = require("node:fs");
const { join } = require("node:path");

const COLOR_TOKENS = new Set([
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--popover",
  "--popover-foreground",
  "--primary",
  "--primary-foreground",
  "--secondary",
  "--secondary-foreground",
  "--muted",
  "--muted-foreground",
  "--accent",
  "--accent-foreground",
  "--destructive",
  "--destructive-foreground",
  "--border",
  "--input",
  "--ring",
]);
const REQUIRED_TOKENS = [
  "--background",
  "--foreground",
  "--card",
  "--card-foreground",
  "--muted-foreground",
  "--destructive",
  "--primary",
  "--primary-foreground",
  "--ring",
];

function cssFilesUnder(directory) {
  const files = [];
  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...cssFilesUnder(path));
    else if (entry.name.endsWith(".css")) files.push(path);
  }
  return files;
}

function hexColor(value, context) {
  assert.match(
    value,
    /^#(?:[0-9a-f]{3}|[0-9a-f]{4}|[0-9a-f]{6}|[0-9a-f]{8})$/i,
    `${context}: expected an opaque hexadecimal colour, got ${value}`,
  );
  const digits = value.slice(1);
  const alpha =
    digits.length === 4
      ? digits[3].repeat(2)
      : digits.length === 8
        ? digits.slice(6)
        : "ff";
  assert.equal(
    alpha.toLowerCase(),
    "ff",
    `${context}: translucent colour ${value}`,
  );
  return value;
}

function declarations(text, selector) {
  const expected = new Set(selector.split(",").map((part) => part.trim()));
  const blocks = [];
  let depth = 0;
  let blockStart = -1;
  let ruleStart = 0;

  for (let index = 0; index < text.length; index += 1) {
    if (text[index] === "{") {
      if (depth === 0) blockStart = index + 1;
      depth += 1;
    } else if (text[index] === "}") {
      depth -= 1;
      if (depth === 0) {
        const prelude = text.slice(ruleStart, blockStart - 1).trim();
        const selectors = prelude.split(",").map((part) => part.trim());
        if (
          selectors.length === expected.size &&
          selectors.every((part) => expected.has(part))
        ) {
          blocks.push(text.slice(blockStart, index));
        }
        ruleStart = index + 1;
      }
    }
  }
  return blocks;
}
