"use strict";

// The database check the harness runs per file, run once for the whole suite instead. npm runs
// pretest before test, so a database that cannot be used stops the run here: one sentence on stderr
// and a non-zero exit, rather than the test runner starting eleven child processes that each print
// the same sentence and then report a failed file.
//
// The harness keeps its own check, because a single file run directly (`node --test tests/x.test.cjs`)
// never passes through this one.
//
// Nothing here requires @/config/env. That module's error lists every missing variable at once,
// including the Clerk keys this suite stubs out and never needs, and a database problem should not
// read like a missing API key.

require("./load-typescript.cjs").install();

