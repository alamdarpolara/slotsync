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

function paletteFrom(text, selector) {
  const blocks = declarations(text, selector);
  const palette = {};
  for (const block of blocks) {
    for (const declaration of block.split(";")) {
      const colon = declaration.indexOf(":");
      if (colon < 0) continue;
      const name = declaration.slice(0, colon).trim();
      if (!COLOR_TOKENS.has(name)) continue;
      const value = declaration.slice(colon + 1).trim();
      palette[name] = hexColor(value, `${selector} ${name}`);
    }
  }
  return palette;
}

function rgb(hex) {
  const digits = hex.slice(1, 7);
  const full =
    digits.length === 3
      ? [...digits].map((digit) => digit + digit).join("")
      : digits;
  return [0, 2, 4].map(
    (offset) => Number.parseInt(full.slice(offset, offset + 2), 16) / 255,
  );
}

function linear(value) {
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
}

function luminance(color) {
  const [r, g, b] = rgb(color).map(linear);
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function contrastRatio(foreground, background) {
  const first = luminance(foreground);
  const second = luminance(background);
  return (Math.max(first, second) + 0.05) / (Math.min(first, second) + 0.05);
}

function assertPairs(palettes, pairs, subject, threshold, standard) {
  const measured = [];
  for (const [theme, palette] of Object.entries(palettes)) {
    for (const pair of pairs) {
      const foreground = palette[pair.foreground];
      const background = palette[pair.background];
      assert.ok(foreground, `${theme}: built CSS lacks ${pair.foreground}`);
      assert.ok(background, `${theme}: built CSS lacks ${pair.background}`);
      const ratio = contrastRatio(foreground, background);
      assert.ok(
        ratio >= threshold,
        `${subject}, ${theme}, ${pair.label}: ${ratio.toFixed(2)}:1 (${foreground} on ${background}) is below WCAG AA ${standard}`,
      );
      measured.push({
        theme,
        label: pair.label,
        ratio: Number(ratio.toFixed(2)),
      });
    }
  }
  return measured;
}

function assertTextPairs(palettes, pairs, subject) {
  return assertPairs(palettes, pairs, subject, 4.5, "4.5:1");
}

function assertNonTextPairs(palettes, pairs, subject) {
  return assertPairs(palettes, pairs, subject, 3, "non-text 3:1");
}

function assertKeyboardControls(markup, css, { subject, expectedCount }) {
  const documentMarkup = markup.replace(
    /<script\b[^>]*>[\s\S]*?<\/script>/gi,
    "",
  );
  const controls = [
    ...documentMarkup.matchAll(/<([a-z][a-z0-9-]*)\b([^>]*)>/gi),
  ]
    .map((match) => {
      const [, tagName, attributes] = match;
      return {
        tagName,
        tag: `<${tagName}${attributes}>`,
        index: match.index,
      };
    })
    .filter(({ tagName, tag }) => {
      const name = tagName.toLowerCase();
      if (name === "input" && /\btype="hidden"/i.test(tag)) return false;
      return ["a", "button", "input", "select", "textarea"].includes(name);
    });

  assert.equal(controls.length, expectedCount, `${subject}: control count`);
  for (const { tagName, tag, index } of controls) {
    const name = tagName.toLowerCase();
    if (name === "a") {
      assert.match(
        tag,
        /\bhref="[^\"]+"/i,
        `${subject}: anchor has no href: ${tag}`,
      );
      if (/\boutline-none\b/.test(tag)) {
        assert.match(
          tag,
          /focus-visible:ring-3.*focus-visible:ring-ring/,
          `${subject}: link cancels focus without a visible replacement`,
        );
      }
    } else if (/\sdisabled(?:\s|=|>)/i.test(tag)) {
      const close = documentMarkup.indexOf(`</${tagName}>`, index);
      const textName =
        close < 0
          ? ""
          : documentMarkup
              .slice(index + tag.length, close)
              .replace(/<[^>]*>/g, " ")
              .replace(/&(?:amp|lt|gt|quot|#39);/g, " ");
      const accessibleName = `${tag.match(/\baria-label="([^"]+)"/i)?.[1] ?? ""} ${textName}`;
      assert.match(
        accessibleName,
        /wait|waiting|please wait|loading/i,
        `${subject}: disabled control must announce the wait`,
      );
    }
    const tabindex = tag.match(/\btabindex="(-?\d+)"/i);
    assert.ok(
      !tabindex || Number(tabindex[1]) >= 0,
      `${subject}: removed from sequential keyboard order`,
    );
    if (name !== "a") {
      assert.match(
        tag,
        /focus-visible:ring-3/,
        `${subject}: control lacks a visible focus ring`,
      );
      assert.match(
        tag,
        /focus-visible:ring-ring/,
        `${subject}: control focus ring lacks its colour`,
      );
    }
  }

  if (controls.length > 0) {
    const focus = [...css.matchAll(/:focus-visible\{([^}]*)\}/g)]
      .map((match) => match[1])
      .join("\n");
    assert.match(
      focus,
      /outline:\s*var\(--ring-width\)\s+solid\s+var\(--ring\)/,
      `${subject}: focus indicator outline`,
    );
    assert.match(
      focus,
      /outline-offset:\s*var\(--ring-offset\)/,
      `${subject}: focus indicator offset`,
    );
  }
  return controls.length;
}

function builtCss(root) {
  const paths = cssFilesUnder(join(root, ".next", "static"));
  assert.ok(
    paths.length > 0,
    "no built CSS; npm run build must run before the visual accessibility test",
  );
  const text = paths.map((path) => readFileSync(path, "utf8")).join("\n");
  const palettes = {
    dark: paletteFrom(text, ":root"),
    light: paletteFrom(text, ".light"),
  };
  for (const [theme, palette] of Object.entries(palettes)) {
    for (const token of REQUIRED_TOKENS) {
      assert.ok(
        palette[token],
        `${theme}: built stylesheet is missing ${token}`,
      );
    }
  }
  return { text, palettes };
}

module.exports = {
  assertKeyboardControls,
  assertNonTextPairs,
  assertTextPairs,
  builtCss,
  declarations,
  hexColor,
  paletteFrom,
};
