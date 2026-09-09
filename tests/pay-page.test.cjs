"use strict";

// The pay step: the markup a hold page renders, what a refused submission comes back as, and what the
// page is careful not to say out loud.
//
// Three kinds of claim live here. The markup ones are read from what React's streaming renderer
// actually produces rather than from a description of it, because a label that stops naming its control
// or a message that stops being pointed at is a regression no type and no query would catch. The
// refusal ones are driven through the real action: a submission is posted, the cookie it leaves behind
// is replayed into a second request the way a browser replays it, and the page is rendered from that —
// so what is asserted is the loop and not two halves of it that happen to agree in a fixture. And the
// silence one is a capture of every line the page writes while rendering a hold that carries a name, an
// address and a number.
//
// No case here calls a provider over a network. A refused submission is answered before an order is
// claimed, and the checkout cases below assert what the page hands a browser rather than what a
// provider does with it — but they do need a payment row, and the row's key id has to be the one this
// file says it is, which is why the scripted provider is required below.

const assert = require("node:assert/strict");
const { existsSync, readFileSync, readdirSync } = require("node:fs");
const { join } = require("node:path");
const { after, before, beforeEach, describe, it } = require("node:test");

// Registers the `@/` alias and the TypeScript loader, and the `.tsx` half of it: this suite requires a
// page and the components it renders, which is what makes the markup below something measured rather
// than something described.
require("./support/load-typescript.cjs").install();

// Assigns the same obviously-fake Razorpay credentials the contract suite uses, at require time and
// before anything reads `env` — which resolves the whole schema on first access and memoises it, so a
// variable set afterwards is one the resolved object never had. Required for its `KEY_ID` rather than
// for the provider: a checkout case that wrote the key id out again would be a second spelling of a
// value that has to match the one the row is read against.
const { KEY_ID } = require("./support/razorpay-provider.cjs");

// The ordering constraint this file inherits rather than chooses: the render support requires the
// request scope, which installs the AsyncLocalStorage global Next's server modules read when they are
// loaded. Requiring a page before it would leave every render failing an invariant.
const {
  attributeOf,
  insideOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");
const {
  cookieOf,
  inActionScope,
  replayOf,
} = require("./support/request-scope.cjs");

const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const { ROOT, readSource, stripComments } = require("./support/sources.cjs");
const {
  assertKeyboardControls,
  assertNonTextPairs,
  assertTextPairs,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const visualCss = builtCss(ROOT);

const HoldPage = require("@/app/book/hold/[id]/page").default;
const { readHoldPage } = require("@/services/hold");
const { readHoldId, readLimitedFlag } = require("@/validation");
const { pay } = require("@/app/book/actions/pay");
const {
  holdCopyFor,
  noticeCopyFor,
  PAY_CONTROL,
  PAY_FIELDS,
  payNoticeCopyFor,
} = require("@/components/book/state-copy");
const { formatPrice } = require("@/lib/format");
const {
  holdHref,
  holdPath,
  LIMITED_VALUE,
  PAY_NOTICES,
} = require("@/lib/links");
