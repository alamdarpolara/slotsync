"use strict";

// A request scope for one call, built the way Next builds the scope a Server Action runs in.
//
// `cookies()` throws when there is no request in front of it, and it hands back a jar that only mutates
// while the request phase is "action" — which is why the pay action can write a refusal and the hold
// page can only read one. A test that called the action directly would therefore not be testing the
// action: it would be testing what happens outside a request. This module supplies the scope instead of
// stubbing the jar, so the cookies a case asserts on are the ones Next's own ResponseCookies produced,
// with the attributes Next would put on the wire.
//
// It reaches into `next/dist` for three things, and the version is pinned in package.json: the factory
// for an action-phase request store, and the two async-local storages a request is carried in. A Next
// upgrade that moves them fails this file loudly rather than quietly weakening a case.

// The globals Next's own node runtime installs before anything touches a request store, among them the
// AsyncLocalStorage a request is carried in. Required for its side effect, and first, because the two
// storages below read the global when they are loaded rather than when they are used.
require("next/dist/server/node-environment-baseline");

const {
  createRequestStoreForAPI,
} = require("next/dist/server/async-storage/request-store");
const {
  workAsyncStorage,
} = require("next/dist/server/app-render/work-async-storage.external");
const {
  workUnitAsyncStorage,
} = require("next/dist/server/app-render/work-unit-async-storage.external");

const ORIGIN = "http://slotsync.test";

// Runs `run` inside an action-phase request scope and answers with what it returned, the cookies the
// response would set, and the jar the scope was holding — the last so a case can read back what the
// action wrote without a second request.
//
// `path` is the address the request is for; the pay cookie is scoped to a hold's path, so a case that
// wants to arrive with one has to ask for the page it was set on. `requestHeaders` are the headers the
// request arrives with, which is where a client address comes from.
async function inActionScope(options, run) {
  const { path = "/book", cookieHeader, requestHeaders } = options;
  const headers = new Headers();

  if (cookieHeader !== undefined) {
    headers.set("cookie", cookieHeader);
  }

  // Set before the run rather than asserted afterwards, because the two things an action reads off a
  // request are its cookies and its headers, and a rate limit keyed on an address is a case that has to
  // be able to arrive as one address and then as another.
  for (const [name, value] of Object.entries(requestHeaders ?? {})) {
    headers.set(name, value);
  }

  const sent = [];

  const store = createRequestStoreForAPI(
    { headers },
    new URL(path, ORIGIN),
    [],
    (cookies) => {
      sent.push(...cookies);
    },
    undefined,
    undefined,
  );

  const result = await workAsyncStorage.run({ route: path }, () =>
    workUnitAsyncStorage.run(store, () => run(store)),
  );

  return { result, sent, jar: store.mutableCookies };
}

// One serialised Set-Cookie apart: its name, its value exactly as the wire carries it, and its
// attributes in the order the framework wrote them. Assertions read the attributes as strings because
// that is what a browser is given — an object built here would be an object built by the case that
// wanted to find something in it.
function cookieOf(setCookie) {
  const [pair, ...attributes] = setCookie.split(";");
  const at = pair.indexOf("=");

  return {
    name: pair.slice(0, at),
    value: pair.slice(at + 1),
    attributes: attributes.map((attribute) => attribute.trim()),
    // The whole of it, because a case that sends this cookie back has to send what a browser was given
    // rather than a pair it assembled itself.
    raw: setCookie,
  };
}

// The Cookie header a browser would send back for a Set-Cookie it was given: the pair, and none of the
// attributes. A case that replays one is doing what a browser does between the redirect and the page.
function replayOf(setCookie) {
  return setCookie.split(";")[0];
}

// True when a request store is already active in this async context so callers do not overwrite
// custom requestHeaders supplied by an outer inActionScope.
function hasActionScope() {
  return workUnitAsyncStorage.getStore() !== undefined;
}

module.exports = { cookieOf, hasActionScope, inActionScope, replayOf };
