"use strict";

const assert = require("node:assert/strict");
const { describe, it } = require("node:test");
const {
  declarations,
  hexColor,
  paletteFrom,
} = require("./support/accessibility-visual.cjs");

describe("the built-CSS colour parser", () => {
  it("matches a comma-separated selector list by equality, not substring", () => {
    const css =
      ".theme,.alternate{--foreground:#123;} .theme{--foreground:#456;}";
    assert.deepEqual(declarations(css, ".theme,.alternate"), [
      "--foreground:#123;",
    ]);
    assert.deepEqual(declarations(css, ".theme"), ["--foreground:#456;"]);
  });

  it("accepts opaque 3, 4, 6 and 8 digit hex, including a final declaration without a semicolon", () => {
    for (const value of ["#abc", "#abcf", "#aabbcc", "#aabbccff"]) {
      assert.equal(hexColor(value, "fixture"), value);
      assert.equal(
        paletteFrom(`.theme{--foreground:${value}}`, ".theme")["--foreground"],
        value,
      );
    }
  });

  it("fails closed for non-hex colours and translucent alpha", () => {
    for (const value of ["red", "rgb(1 2 3)", "#abcd", "#11223344", "#12"]) {
      assert.throws(
        () => hexColor(value, "fixture"),
        /opaque hexadecimal colour|translucent colour/,
      );
      assert.throws(() =>
        paletteFrom(`.theme{--foreground:${value}}`, ".theme"),
      );
    }
  });
});
