"use strict";

// Counts every statement the driver runs, whichever way drizzle reaches it, so a read can be held to
// the round trips it actually costs rather than to a description of them. The client each statement
// went out on is recorded too: which connection ran what is the only way to tell a statement inside a
// transaction from the same statement on the pool, and the suite has to be able to tell them apart.
// Shared because two suites ask the same question, and a second copy of a driver hook is a second
// thing to keep correct.

const pg = require("pg");

async function countedStatements(run) {
  const statements = [];
  const original = pg.Client.prototype.query;

  pg.Client.prototype.query = function (...args) {
    const query = args[0];

    statements.push({
      text: typeof query === "string" ? query : String(query.text),
      client: this,
    });

    return original.apply(this, args);
  };

  try {
    return { result: await run(), statements };
  } finally {
    pg.Client.prototype.query = original;
  }
}

const textsOf = (statements) => statements.map((statement) => statement.text);

const matching = (statements, pattern) =>
  statements.filter((statement) => pattern.test(statement.text)).length;

const firstMatching = (statements, pattern) =>
  statements.find((statement) => pattern.test(statement.text));

module.exports = { countedStatements, textsOf, matching, firstMatching };
