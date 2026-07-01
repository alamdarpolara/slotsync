"use strict";

// A scripted transport: the queue of answers, the shapes a provider can be made to receive, and the
// mapping from a shape to the typed reason it must produce.
//
// Shared by three implementations — the in-memory scripted provider, and each real provider on a script
// — because the shapes are a property of HTTP and not of any provider. What *is* provider-specific is
// the body of a refusal and the answer to a success, so both are handed in: `echo` builds the success
// from the request it received, the way a real provider does, and `answers` overrides the bodies whose
// vocabulary belongs to one provider.

// The five shapes `transport.ts` is required to map, plus the three that arrive anyway and still have to
// be answered: a provider that cannot be reached at all, a redirect and an informational status.
const REASON_FOR_SHAPE = {
  timeout: "timeout",
  refused: "refused",
  unavailable: "unavailable",
  malformed: "malformed",
  duplicate: "duplicate",
  unreachable: "unavailable",
  redirect: "unavailable",
  informational: "unavailable",
};

const SHAPES = Object.keys(REASON_FOR_SHAPE);

function timeoutError() {
  const error = new Error("The operation was aborted due to timeout");

  error.name = "TimeoutError";

  return { throws: error };
}

function unreachableError() {
  const error = new Error("fetch failed");

  error.cause = { code: "ECONNREFUSED" };

  return { throws: error };
}

function createProviderScript(options) {
  const { echo } = options;
  const answers = options.answers ?? {};

  const BODIES = {
    refused: answers.refused ?? {
      status: 400,
      body: JSON.stringify({
        error: {
          code: "BAD_REQUEST_ERROR",
          description: "The amount is below the minimum",
        },
      }),
    },
    unavailable: answers.unavailable ?? {
      status: 503,
      body: JSON.stringify({
        error: { description: "Service temporarily unavailable" },
      }),
    },
    // A 200 whose body is not the shape that was claimed. In practice this is an HTML page from a proxy,
    // which is why the default is HTML rather than broken JSON.
    malformed: answers.malformed ?? {
      status: 200,
      body: "<html><head><title>502 Bad Gateway</title></head></html>",
    },
    duplicate: answers.duplicate ?? {
      status: 400,
      body: JSON.stringify({
        error: {
          code: "BAD_REQUEST_ERROR",
          description:
            "Duplicate request. This request has already been processed.",
        },
      }),
    },
    // A redirect, which `fetchTransport` refuses to follow and which is in no band a caller can act on.
    redirect: { status: 302, body: "" },
    // An answer that has not arrived yet.
    informational: { status: 100, body: "" },
  };

  const queue = [];
  const requests = [];

  const transport = async (request) => {
    // Every request the provider built, answered or not. A proof about what was sent — the URL, the
    // content type, the absence of a customer detail — is a proof about these.
    requests.push(request);

    const next = queue.shift();

    if (next === undefined) {
      return echo(request);
    }

    if (next.throws !== undefined) {
      throw next.throws;
    }

    return { status: next.status, body: next.body };
  };

  function answerFor(shape) {
    if (shape === "timeout") {
      return timeoutError();
    }

    if (shape === "unreachable") {
      return unreachableError();
    }

    const body = BODIES[shape];

    if (body === undefined) {
      throw new Error(
        `no scripted shape named ${shape}. Known: ${SHAPES.join(", ")}.`,
      );
    }

    return body;
  }

  return {
    transport,
    // The requests this script saw, oldest first.
    requests,
    // Queue one shape and answer with the reason it must produce, so a case can assert the mapping by
    // name rather than repeating the table.
    script(shape) {
      const reason = REASON_FOR_SHAPE[shape];

      if (reason === undefined) {
        throw new Error(
          `no scripted shape named ${shape}. Known: ${SHAPES.join(", ")}.`,
        );
      }

      queue.push(answerFor(shape));

      return reason;
    },
    // Queue an exact response, for a case that needs a body the table does not carry.
    respond(response) {
      queue.push(response);
    },
    // Queue an exact rejection.
    reject(error) {
      queue.push({ throws: error });
    },
    // The contract's hook: make the next call fail with this reason. A reason this script cannot produce
    // is an error here rather than a silent pass, and the implementation declares those up front.
    failWith(failure) {
      const shape = SHAPES.find(
        (key) => REASON_FOR_SHAPE[key] === failure.reason,
      );

      if (shape === undefined) {
        throw new Error(
          `${failure.reason} is not a shape a transport can produce. Declare it in the implementation's unscriptable map instead.`,
        );
      }

      queue.push(answerFor(shape));
    },
  };
}

module.exports = { REASON_FOR_SHAPE, SHAPES, createProviderScript };
