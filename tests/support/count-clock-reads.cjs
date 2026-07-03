"use strict";

// Counts reads of a wall clock: a Date built from nothing, which is the only way this code asks what
// time it is. Building one from a value it already holds is not a read.
//
// Shared because two suites ask the same question — a page that decides something from the clock has
// to decide it from one reading of it, or two halves of one answer can come from two different
// moments — and a second copy of a Date replacement is a second thing to keep correct, and a second
// way to leave the global patched if a case throws.
async function countedClockReads(run) {
  const RealDate = globalThis.Date;
  let reads = 0;

  class CountedDate extends RealDate {
    constructor(...args) {
      super(...args);

      if (args.length === 0) {
        reads += 1;
      }
    }
  }

  globalThis.Date = CountedDate;

  try {
    return { result: await run(), reads };
  } finally {
    globalThis.Date = RealDate;
  }
}

module.exports = { countedClockReads };
