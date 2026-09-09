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
const { paySubmissionCookieName } = require("@/lib/pay-submission");

const KOLKATA = "Asia/Kolkata";
const INTERVAL = 30;
const DATE = "2027-06-22";
const STARTS_AT = new Date("2027-06-22T05:00:00.000Z");
const ENDS_AT = new Date("2027-06-22T06:00:00.000Z");
const PRICE = 120000;

// A phone number in the shape the schema refuses and a `tel` field accepts, and a name that is only
// digits: the pair a browser would let through and this server would not, which is what makes the
// re-render below a path a customer can actually walk rather than one only a hand-built cookie can.
const REFUSED = {
  customerName: "9876500011",
  customerEmail: "zephyrine@example.com",
  customerPhone: "call me",
};

const ACCEPTED = {
  customerName: "Zephyrine Quorum",
  customerEmail: "Zephyrine.Quorum@Example.COM",
  customerPhone: "9876500022",
};

// The schema's own sentences for those two, pinned here as they are in the action's suite: a page
// renders them beside their fields, so a paraphrase in either place is a paraphrase a customer reads.
const NAME_ONLY_DIGITS = "Must be a name, not a string of digits";
const PHONE_NOT_DIGITS =
  "Must contain only digits, and the spaces, dashes and parentheses that group them";

const observed = {};

// An order reference, and an amount that is deliberately NOT the service's price. The two are the same
// number in every row the order path writes, and a case that used equal values could not tell where a
// control's amount came from: 99999 against a 120000 catalogue price makes the source the only thing
// that can explain the value.
const ORDER_ID = "order_paypage_one";
const ORDER_AMOUNT = 99999;

// A payment row beside a hold, in the state the order path leaves one: claimed, with a reference, and
// no payment against it yet.
function addPayment(bookingId, over = {}) {
  return db
    .insert(schema.payments)
    .values({
      bookingId,
      provider: "razorpay",
      providerOrderId: ORDER_ID,
      amount: ORDER_AMOUNT,
      currency: "INR",
      status: "created",
      ...over,
    })
    .returning();
}
