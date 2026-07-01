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
