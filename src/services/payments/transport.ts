import { PROVIDER_REQUEST_TIMEOUT_MS } from "@/config/payments";

import type { OrderFailure } from "./provider";

// The one place in this application that talks to a network about a payment.
//
// A transport is a function from a request that has already been built to a response that has not
// been read yet, and it is injected into every provider constructor. Two things follow, and both are
// the reason this file exists rather than a `fetch` call inside each provider module. No test reaches
// a network: the sandbox does have egress — `api.stripe.com` answered 404 and `api.razorpay.com`
// answered 401 with no credentials sent — so injecting the transport is a choice and not a necessity,
// and the choice is that a test which reaches a provider fails on somebody else's outage and cannot be
// re-run as a proof. And no provider module owns its own `fetch`, so "nothing outside a provider module
// knows a wire format" stays true even of the part of a provider that leaves the building.
//
// Five shapes arrive and five typed results leave: a timeout, a 4xx, a 5xx, a body that is not the JSON
// or the form it claimed to be, and a duplicate the provider refuses. None becomes a throw and none
// becomes a 500, because every one of them is an expected condition a customer has to be able to
// recover from — the hold is still alive, and a second click is a second attempt.

export type TransportRequest = {
  method: "GET" | "POST";
  url: string;
  // Lowercase names, because a header lookup that depended on the case somebody typed it in is a lookup
  // that fails against the other provider.
  headers: Readonly<Record<string, string>>;
  // Already serialised. A transport that was handed an object would have to know whether to send JSON
  // or a form, which is the wire format it is here to be ignorant of.
  body: string | undefined;
  // How long to wait before giving up. Defaults to `PROVIDER_REQUEST_TIMEOUT_MS`.
  timeoutMs?: number;
};

export type TransportResponse = {
  status: number;
  // The body as text, exactly as it arrived. Nothing here parses it, because whether it is JSON or a
  // form is the provider module's claim to make and its shape to recognise.
  body: string;
};

export type Transport = (
  request: TransportRequest,
) => Promise<TransportResponse>;

// What a provider call came back as. The failure vocabulary is `OrderFailure`'s, which is the six
// reasons `provider.ts` already names: this module produces five of them, and the sixth —
// `not_configured` — happens before any call is made and is answered by the provider's constructor.
export type ProviderCall<T> =
  { ok: true; value: T } | { ok: false; failure: OrderFailure };

export type CallOptions<T> = {
  // Read a 2xx body into the facts this call needs, or undefined when it is not the answer that was
  // asked for. Undefined is the malformed shape, and it is the reader's judgement rather than this
  // module's: only a provider module knows what its own answer looks like.
  read: (body: string) => T | undefined;
  // Which refusals mean "you already asked for this" rather than "this request was wrong". That is a
  // provider's own vocabulary, so it is handed in; the mapping to a typed reason happens here, which is
  // what keeps the five shapes in one place.
  isDuplicate?: (status: number, body: string) => boolean;
  // The sentence for a refusal. Optional, and answering undefined leaves the default in place, which
  // names only the status: this module never interpolates a response body into a message, because a
  // provider's error body can carry a customer's email address or card details and a message is
  // something that gets logged. A provider with no sentence of its own for a refusal does not have to
  // invent one.
  refusalMessage?: (status: number, body: string) => string | undefined;
};

const TIMEOUT_MESSAGE = "The provider did not answer in time";
const UNREACHABLE_MESSAGE = "The provider could not be reached";
const UNAVAILABLE_MESSAGE = "The provider is not answering correctly";
const MALFORMED_MESSAGE =
  "The provider answered with something this application cannot read";
const DUPLICATE_MESSAGE = "The provider has already been asked for this order";

// A timeout is recognised by what the platform throws rather than by a timer this module owns, and that
// is deliberate: a caller-side race would give up waiting while the request stayed in flight, and a
// request that lands after everybody stopped watching is an order nobody knows exists. `AbortSignal`
// cancels the call, so the timeout and the cancellation are the same event.
export function isTimeoutError(error: unknown): boolean {
  // Not `instanceof Error`: an injected transport can reject with anything, and a rejection this module
  // failed to recognise would arrive at a caller as a throw it was promised would not happen.
  if (typeof error !== "object" || error === null) {
    return false;
  }

  const { name, code } = error as { name?: unknown; code?: unknown };

  return (
    name === "TimeoutError" ||
    name === "AbortError" ||
    code === "ABORT_ERR" ||
    code === "ETIMEDOUT" ||
    code === "UND_ERR_HEADERS_TIMEOUT" ||
    code === "UND_ERR_BODY_TIMEOUT" ||
    code === "UND_ERR_CONNECT_TIMEOUT"
  );
}

// The production transport, and the only `fetch` in `src/`. A case asserts that, so a provider module
// that grew its own would fail the suite rather than the architecture review.
export const fetchTransport: Transport = async (request) => {
  const response = await fetch(request.url, {
    method: request.method,
    headers: request.headers,
    body: request.body,
    signal: AbortSignal.timeout(
      request.timeoutMs ?? PROVIDER_REQUEST_TIMEOUT_MS,
    ),
    // Never follow a redirect. A provider API that answers 3xx is answering something we did not ask
    // for, and the default would quietly hand back the body of a page this module cannot read — and
    // would resend a POST as a GET on the way there, which is how an order request becomes a lookup.
    redirect: "error",
  });

  // Read as text whatever the status, because a refusal body is what a provider's own sentence comes
  // from and a 5xx body is sometimes the only evidence of what went wrong.
  return { status: response.status, body: await response.text() };
};

// Header names lowercased, because the builders add `content-type` and `accept` themselves and a
// caller handing over `Content-Type` would otherwise send two of them — and which one a provider reads
// is not a thing this application should leave to chance.
function withClaimedHeaders(
  headers: Readonly<Record<string, string>> | undefined,
  claimed: Readonly<Record<string, string>>,
): Readonly<Record<string, string>> {
  const lowered: Record<string, string> = {};

  for (const [name, value] of Object.entries(headers ?? {})) {
    lowered[name.toLowerCase()] = value;
  }

  return { ...lowered, ...claimed };
}

// Build a request whose body is JSON, with the content type set here and not by the caller.
export function jsonRequest(options: {
  url: string;
  method?: TransportRequest["method"];
  headers?: Readonly<Record<string, string>>;
  value: unknown;
  timeoutMs?: number;
}): TransportRequest {
  return {
    method: options.method ?? "POST",
    url: options.url,
    // The caller's headers first and the claimed shape last, so a provider module cannot send a body it
    // serialised one way and described another. That disagreement is exactly the malformed shape, and
    // building both halves in one place is what makes it unreachable by accident.
    headers: withClaimedHeaders(options.headers, {
      "content-type": "application/json",
      accept: "application/json",
    }),
    body: JSON.stringify(options.value),
    timeoutMs: options.timeoutMs,
  };
}

// Build a request whose body is a form. An absent field is dropped rather than sent empty, because to a
// provider an empty string is a value and a missing one is not — and a session created with an empty
// `customer_email` is a session that cannot send its receipt.
export function formRequest(options: {
  url: string;
  method?: TransportRequest["method"];
  headers?: Readonly<Record<string, string>>;
  fields: Readonly<Record<string, string | number | boolean | undefined>>;
  timeoutMs?: number;
}): TransportRequest {
  const encoded = new URLSearchParams();

  for (const [name, value] of Object.entries(options.fields)) {
    if (value !== undefined) {
      encoded.set(name, String(value));
    }
  }

  return {
    method: options.method ?? "POST",
    url: options.url,
    headers: withClaimedHeaders(options.headers, {
      "content-type": "application/x-www-form-urlencoded",
      accept: "application/json",
    }),
    body: encoded.toString(),
    timeoutMs: options.timeoutMs,
  };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

// A JSON body as fields, or undefined. An array is undefined rather than an empty record, because a
// list is not the object an order answer is and reading one as such would report a missing field where
// the real fact is a different shape entirely.
export function readJson(body: string): Record<string, unknown> | undefined {
  try {
    const parsed: unknown = JSON.parse(body);

    return isRecord(parsed) ? parsed : undefined;
  } catch {
    return undefined;
  }
}

// A form body as fields, or undefined. `URLSearchParams` accepts almost anything — it reads `hello` as
// a field named `hello` with no value — so the check is that every segment carries an `=`, which is what
// distinguishes a form from a JSON body that arrived where a form was claimed. Percent-decoding is left
// to `URLSearchParams`, which is the one part of this that is not worth reimplementing.
export function readForm(body: string): Record<string, string> | undefined {
  const segments = body.split("&").filter((segment) => segment.length > 0);

  if (segments.length === 0 || segments.some((s) => !s.includes("="))) {
    return undefined;
  }

  return Object.fromEntries(new URLSearchParams(body));
}

// Make one provider call and answer it. This is the whole of the five mappings, and the guarantee it
// exists to give is that nothing a provider does — not answering, answering late, answering 500,
// answering garbage, answering "you already asked" — reaches a caller as a throw.
export async function callProvider<T>(
  transport: Transport,
  request: TransportRequest,
  options: CallOptions<T>,
): Promise<ProviderCall<T>> {
  let response: TransportResponse;

  try {
    response = await transport(request);
  } catch (error) {
    // Two shapes, and both are answered. A provider that cannot be reached at all is told apart from
    // one that gave up being waited for, because the second is the one worth retrying immediately and
    // the first is the one worth waiting a moment for.
    return {
      ok: false,
      failure: isTimeoutError(error)
        ? { reason: "timeout", message: TIMEOUT_MESSAGE }
        : { reason: "unavailable", message: UNREACHABLE_MESSAGE },
    };
  }

  const { status, body } = response;

  if (status >= 200 && status < 300) {
    let value: T | undefined;

    // Guarded, because a reader is provider-module code parsing somebody else's bytes and a throw from
    // it would be the one way this function could break its own promise.
    try {
      value = options.read(body);
    } catch {
      value = undefined;
    }

    return value === undefined
      ? {
          ok: false,
          failure: { reason: "malformed", message: MALFORMED_MESSAGE },
        }
      : { ok: true, value };
  }

  if (status >= 400 && status < 500) {
    let duplicate = false;

    try {
      duplicate = options.isDuplicate?.(status, body) === true;
    } catch {
      duplicate = false;
    }

    if (duplicate) {
      return {
        ok: false,
        failure: { reason: "duplicate", message: DUPLICATE_MESSAGE },
      };
    }

    return {
      ok: false,
      failure: {
        reason: "refused",
        message:
          options.refusalMessage?.(status, body) ??
          `The provider refused the request (${status})`,
      },
    };
  }

  // A 5xx, and also anything outside every band: a 1xx is an answer that has not arrived yet and a 3xx
  // is one this transport refuses to follow. Neither is something a caller can act on, and the recovery
  // for both is the same as for a provider that is broken right now, so both are answered as that.
  return {
    ok: false,
    failure: { reason: "unavailable", message: UNAVAILABLE_MESSAGE },
  };
}
