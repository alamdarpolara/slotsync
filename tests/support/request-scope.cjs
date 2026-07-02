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
