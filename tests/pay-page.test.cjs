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

// A hold that is still running, with no details on it — the state every hold the picker makes is in.
function addHold(serviceId, over = {}) {
  return addBooking({
    serviceId,
    startsAt: STARTS_AT,
    endsAt: ENDS_AT,
    status: "pending",
    holdExpiresAt: new Date(Date.now() + 600_000),
    customer: null,
    ...over,
  });
}

// The shape a route's searchParams has: one value as a string, a repeated parameter as an array of
// them. Collapsing a repeated parameter to its last value would be a fixture deciding a question the
// schema decides, and the case below is about exactly that — an address carrying the same word twice is
// one this page cannot read.
const searchParamsOf = (query) => {
  const params = new URLSearchParams(query.replace(/^\?/, ""));
  const searchParams = {};

  for (const name of new Set([...params.keys()])) {
    const all = params.getAll(name);

    searchParams[name] = all.length === 1 ? all[0] : all;
  }

  return searchParams;
};

// One render of the hold page for one row, addressed the way a browser addresses it.
function markupFor(hold, { query = "", cookieHeader } = {}) {
  return renderedMarkup({
    path: `${holdPath(hold.id)}${query}`,
    cookieHeader,
    render: () =>
      HoldPage({
        params: Promise.resolve({ id: hold.id }),
        searchParams: Promise.resolve(searchParamsOf(query)),
      }),
  });
}

// The three fields of a posted form, plus the two the page fills in from the row.
function formFor(hold, details) {
  const form = new FormData();

  form.set("holdId", hold.id);
  form.set("serviceId", hold.serviceId);
  form.set("date", DATE);

  for (const field of PAY_FIELDS) {
    form.set(field.name, details[field.name]);
  }

  return form;
}

// Posts the form through the real action and answers with the refusal it left in the jar, as a browser
// would send it back. Warnings are captured rather than printed, because the action reports a refusal
// and a suite that let it through would fill the run's output with sentences nobody asked to read.
async function refusedSubmission(hold, details) {
  const warnings = [];
  const reported = console.warn;

  console.warn = (...parts) => warnings.push(parts.join(" "));

  try {
    const { sent } = await inActionScope({ path: holdPath(hold.id) }, () =>
      // The action answers every path with a redirect, which arrives as a thrown control-flow error
      // rather than as a return: caught and dropped, because where it went is the action suite's
      // business and what it left in the jar is this one's.
      pay(formFor(hold, details)).then(
        () => null,
        () => null,
      ),
    );

    const written = sent
      .map(cookieOf)
      .find(
        (cookie) =>
          cookie.name === paySubmissionCookieName(hold.id) &&
          cookie.value !== "",
      );

    assert.ok(
      written !== undefined,
      `the action left no refusal in the jar; it sent ${sent.length} cookies and warned: ${warnings.join(" | ")}`,
    );

    return { cookieHeader: replayOf(written.raw), warnings };
  } finally {
    console.warn = reported;
  }
}

// One field's control, out of the rendered markup.
function inputFor(markup, name) {
  const tags = tagsOf(markup, "input").filter(
    (tag) => attributeOf(tag, "name") === name,
  );

  assert.equal(tags.length, 1, `${name}: ${tags.length} controls named it`);

  return tags[0];
}

function labelFor(markup, name) {
  const tags = tagsOf(markup, "label").filter(
    (tag) => attributeOf(tag, "for") === `pay-${name}`,
  );

  assert.equal(tags.length, 1, `${name}: ${tags.length} labels named it`);

  return tags[0];
}

before(async () => {
  await emptyEveryTable();
  await seedBusiness(KOLKATA, INTERVAL);
  observed.haircut = await addService({
    name: "Page Haircut",
    durationMinutes: 60,
    price: PRICE,
  });
  // A name longer than a phone is wide, for the case that measures what can push a page sideways.
  observed.long = await addService({
    name: "Supercalifragilisticexpialidocious-and-then-some-without-a-single-space-to-break-on",
    durationMinutes: 60,
    price: PRICE,
  });
});

after(close);

describe("the pay step a live hold renders", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  it("meets built-CSS contrast and keyboard focus checks for every pay control", async () => {
    const hold = await addHold(observed.haircut.id);
    const plain = await markupFor(hold);
    const refused = await refusedSubmission(hold, REFUSED);
    const withErrors = await markupFor(hold, {
      cookieHeader: refused.cookieHeader,
    });
    const textPairs = [
      {
        label: "page text",
        foreground: "--foreground",
        background: "--background",
      },
      {
        label: "card title and values",
        foreground: "--card-foreground",
        background: "--card",
      },
      {
        label: "helper text",
        foreground: "--muted-foreground",
        background: "--card",
      },
      {
        label: "field labels",
        foreground: "--foreground",
        background: "--card",
      },
      {
        label: "input values",
        foreground: "--foreground",
        background: "--card",
      },
      {
        label: "error text",
        foreground: "--destructive",
        background: "--card",
      },
      {
        label: "submit button",
        foreground: "--primary-foreground",
        background: "--primary",
      },
    ];
    const nonTextPairs = [
      { label: "input border", foreground: "--input", background: "--card" },
      {
        label: "focus ring on card",
        foreground: "--ring",
        background: "--card",
      },
    ];

    assertTextPairs(visualCss.palettes, textPairs, "pay step");
    assertNonTextPairs(visualCss.palettes, nonTextPairs, "pay step");
    assert.equal(
      assertKeyboardControls(plain, visualCss.text, {
        subject: "pay step",
        expectedCount: 6,
      }),
      6,
    );
    assertKeyboardControls(withErrors, visualCss.text, {
      subject: "pay step with associated errors",
      expectedCount: 6,
    });
  });

  it("labels three fields, and each label names the control it belongs to", async () => {
    const hold = await addHold(observed.haircut.id);
    const markup = await markupFor(hold);

    // Three labels and three controls, and the association is by id in both directions: a label whose
    // `for` names nothing is a label a screen reader reads aloud to no field, and a field no label
    // names is a field announced as an edit box with no name at all.
    const labels = tagsOf(markup, "label");
    const controls = tagsOf(markup, "input").filter(
      (tag) => attributeOf(tag, "type") !== "hidden",
    );

    assert.equal(labels.length, 3, labels.join("\n"));
    assert.equal(controls.length, 3, controls.join("\n"));
    assert.deepEqual(
      PAY_FIELDS.map((field) => field.name),
      ["customerName", "customerEmail", "customerPhone"],
      "the three fields are the three the action reads",
    );

    for (const field of PAY_FIELDS) {
      const label = labelFor(markup, field.name);
      const control = inputFor(markup, field.name);
      const id = `pay-${field.name}`;

      assert.equal(attributeOf(control, "id"), id);
      assert.equal(attributeOf(label, "for"), id);
      // The label's own text is the label, read out of what the element wraps rather than out of its
      // opening tag. A placeholder is not one: it disappears the moment somebody types, and this form
      // renders none at all.
      const wrapped = insideOf(markup, "label", "for", id);

      assert.ok(wrapped !== null, `${field.name}: the label wraps nothing`);
      assert.ok(wrapped.includes(field.label), `${field.name}: ${wrapped}`);
      assert.equal(attributeOf(control, "placeholder"), null);
      assert.equal(attributeOf(control, "required"), "", "required");
      assert.equal(attributeOf(control, "autocomplete"), field.autoComplete);
    }
  });

  it("shows the price, the slot and the instant the hold ends", async () => {
    const hold = await addHold(observed.haircut.id);
    const markup = await markupFor(hold);

    // The price as the formatter renders it, so the step a customer pays at and the card above it
    // cannot name one service at two prices.
    assert.ok(markup.includes("₹1,200.00"), "the price");
    assert.ok(markup.includes("Page Haircut"), "the service");
    // The slot as a date and two wall clocks, each instant carried by the element that shows it: a time
    // with no instant behind it is one a browser cannot convert and a screen reader cannot read.
    const instants = tagsOf(markup, "time").map((tag) =>
      attributeOf(tag, "datetime"),
    );

    assert.ok(instants.includes(DATE), "the date the slot is on");
    assert.ok(
      instants.includes(STARTS_AT.toISOString()),
      "the instant the slot begins",
    );
    assert.ok(
      instants.includes(ENDS_AT.toISOString()),
      "the instant the slot ends",
    );
    assert.ok(
      markup.includes("10:30"),
      "the start as a wall clock where the business is",
    );
    assert.ok(markup.includes("11:30"), "the end as one too");
    // The expiry is an element carrying the instant, not text on its own: a clock a browser cannot
    // convert and a screen reader cannot read is decoration.
    const expiry = tagsOf(markup, "time").filter(
      (tag) =>
        attributeOf(tag, "datetime") === hold.holdExpiresAt.toISOString(),
    );

    assert.equal(expiry.length, 1, `${hold.holdExpiresAt.toISOString()}`);
  });

  it("renders exactly one heading level one", async () => {
    const hold = await addHold(observed.haircut.id);
    const markup = await markupFor(hold);

    // One page, one h1: a second would be a second title for the same document, and the outline a
    // screen reader moves through would start in two places.
    assert.equal(tagsOf(markup, "h1").length, 1);
    // And the step is a section of that page with its own heading, not a second page inside the first.
    assert.equal(tagsOf(markup, "h2").length >= 2, true);
  });

  it("posts the hold, the service and the date back beside the three fields", async () => {
    const hold = await addHold(observed.haircut.id);
    const markup = await markupFor(hold);

    // The action refuses a submission whose own hidden fields are not ones this page could have sent,
    // so the three are the contract between the render and the post: all of them, from the row.
    const hidden = tagsOf(markup, "input")
      .filter((tag) => attributeOf(tag, "type") === "hidden")
      .map((tag) => [attributeOf(tag, "name"), attributeOf(tag, "value")]);

    assert.deepEqual(Object.fromEntries(hidden), {
      holdId: hold.id,
      serviceId: hold.serviceId,
      date: DATE,
    });

    // A form rather than a button with a handler, which is what makes the step work with JavaScript off:
    // two forms on a live hold — the card's release and this one — each with one submit, and one link,
    // because the way back to the picker is a navigation rather than a submission.
    assert.equal(tagsOf(markup, "form").length, 2);
    assert.deepEqual(
      tagsOf(markup, "button").map((tag) => attributeOf(tag, "type")),
      ["submit", "submit"],
    );
    assert.equal(tagsOf(markup, "a").length, 1);
    assert.ok(markup.includes("Choose another time"));
  });
});

describe("the pay step a hold that has ended does not render", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  // The claim the expired state rests on: a hold that has ended has nothing to pay for, so the page
  // renders no control at all — not a disabled one, not a hidden one, and not a form whose submit would
  // be answered by a refusal the visitor had no way to foresee.
  it("renders the ended state and zero form controls", async () => {
    const hold = await addHold(observed.haircut.id, {
      holdExpiresAt: new Date(Date.now() - 60_000),
    });
    const markup = await markupFor(hold);

    assert.ok(
      markup.includes("That hold has ended"),
      "the sentence for the row",
    );

    for (const name of [
      "form",
      "input",
      "button",
      "select",
      "textarea",
      "label",
    ]) {
      assert.deepEqual(tagsOf(markup, name), [], `<${name}> on an ended hold`);
    }

    // And the way back is still a link, which is not a form control and survives a reload.
    assert.ok(markup.includes("Choose another time"), "the way back");
  });

  it("renders no payment notice beside a hold that has ended", async () => {
    const hold = await addHold(observed.haircut.id, {
      holdExpiresAt: new Date(Date.now() - 60_000),
    });

    // An ended hold has one sentence and the row is its source. A payment word beside it would be a
    // second answer to one question, from a source that cannot notice the hold coming back.
    const plain = await markupFor(hold);
    const annotated = await markupFor(hold, { query: "?pay=timeout" });

    assert.equal(annotated, plain);
    assert.ok(!annotated.includes(payNoticeCopyFor("timeout").title));
  });

  it("opens no cookie for a hold it renders no fields for", async () => {
    const hold = await addHold(observed.haircut.id, {
      holdExpiresAt: new Date(Date.now() - 60_000),
    });
    const submission = {
      ...ACCEPTED,
      issues: [{ field: "customerPhone", message: PHONE_NOT_DIGITS }],
    };
    const { encodePaySubmission } = require("@/lib/pay-submission");
    const cookieHeader = `${paySubmissionCookieName(hold.id)}=${encodeURIComponent(encodePaySubmission(submission))}`;

    const warnings = [];
    const lines = [];
    const captured = captureConsole(warnings, lines);

    let markup;

    try {
      markup = await markupFor(hold, { cookieHeader });
    } finally {
      captured();
    }

    // Nothing typed reaches the page, and nothing about it is written down either: a cookie holding
    // three contact details is not opened by a render that has no field to put them in.
    assert.ok(!markup.includes(ACCEPTED.customerName));
    assert.ok(!markup.includes(ACCEPTED.customerEmail));
    assert.deepEqual(lines, []);
  });
});

describe("a refused submission coming back", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  it("puts each sentence beside its own field, with the value the visitor typed in it", async () => {
    const hold = await addHold(observed.haircut.id);
    const { cookieHeader } = await refusedSubmission(hold, REFUSED);
    const markup = await markupFor(hold, { cookieHeader });

    // Two of the three were refused, and each is marked two ways: the flag a screen reader announces,
    // and a pointer at the element carrying the sentence. A summary at the top of the form would be
    // neither, because it is reachable only by reading past it.
    for (const [name, message] of [
      ["customerName", NAME_ONLY_DIGITS],
      ["customerPhone", PHONE_NOT_DIGITS],
    ]) {
      const control = inputFor(markup, name);
      const describedBy = attributeOf(control, "aria-describedby");

      assert.equal(attributeOf(control, "aria-invalid"), "true", name);
      assert.equal(describedBy, `pay-${name}-message`, name);
      // What was typed, verbatim: capitals, spaces and all, because a field that answered with a value
      // the visitor never wrote would read as though the form had made up its own.
      assert.equal(attributeOf(control, "value"), REFUSED[name], name);

      // The element the pointer names is the element carrying the sentence, which is the whole of the
      // association: an id that resolved to nothing would be a flag with no explanation behind it.
      assert.equal(
        insideOf(markup, "p", "id", describedBy),
        message,
        `${name}: the sentence the field points at`,
      );
    }

    // The field nobody refused renders neither attribute, so nothing on the page points at an id that
    // does not exist and no accepted field announces itself as wrong.
    const accepted = inputFor(markup, "customerEmail");

    assert.equal(attributeOf(accepted, "aria-invalid"), null);
    assert.equal(attributeOf(accepted, "aria-describedby"), null);
    assert.equal(attributeOf(accepted, "value"), REFUSED.customerEmail);
  });

  it("renders the schema's own sentence rather than one written for the page", async () => {
    const hold = await addHold(observed.haircut.id);
    const { cookieHeader } = await refusedSubmission(hold, REFUSED);
    const markup = await markupFor(hold, { cookieHeader });

    // The paired fact: the sentence is on the page, and the page is not where it was written. A copy of
    // it inside the component would be a second source for one sentence, and the two would drift the
    // first time somebody reworded the schema.
    const sources = [
      "src/components/book/pay-step.tsx",
      "src/app/book/hold/[id]/page.tsx",
      "src/components/book/state-copy.ts",
    ];

    for (const message of [NAME_ONLY_DIGITS, PHONE_NOT_DIGITS]) {
      assert.ok(markup.includes(message), message);

      for (const relative of sources) {
        assert.ok(
          !readSource(join(ROOT, relative)).includes(message),
          `${relative} holds a copy of the schema's sentence`,
        );
      }
    }
  });

  it("renders empty fields for a hold nobody has typed into yet", async () => {
    const hold = await addHold(observed.haircut.id);
    const markup = await markupFor(hold);

    // The common case, and the one a fixture with a cookie in it would hide: a fresh hold has nothing
    // stored and nothing refused, so there is nothing to show back and no value attribute at all.
    for (const field of PAY_FIELDS) {
      assert.equal(attributeOf(inputFor(markup, field.name), "value"), null);
      assert.equal(
        attributeOf(inputFor(markup, field.name), "aria-invalid"),
        null,
      );
    }
  });
});

describe("what the page shows back from the row", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  it("fills the three fields from the details a claim stored", async () => {
    const hold = await addHold(observed.haircut.id, {
      customer: {
        name: ACCEPTED.customerName,
        email: "zephyrine.quorum@example.com",
        phone: "+919876500022",
      },
    });
    const markup = await markupFor(hold);

    // A visitor sent back to a hold whose order was already claimed finds what they gave rather than
    // three empty fields asking again — and finds it as the row stores it, folded and normalised,
    // because that is the value the booking carries.
    assert.equal(
      attributeOf(inputFor(markup, "customerName"), "value"),
      ACCEPTED.customerName,
    );
    assert.equal(
      attributeOf(inputFor(markup, "customerEmail"), "value"),
      "zephyrine.quorum@example.com",
    );
    assert.equal(
      attributeOf(inputFor(markup, "customerPhone"), "value"),
      "+919876500022",
    );
  });

  it("shows what was typed rather than what was stored, when both exist", async () => {
    const hold = await addHold(observed.haircut.id, {
      customer: {
        name: "Stored Name",
        email: "stored@example.com",
        phone: "+919876500099",
      },
    });
    const { cookieHeader } = await refusedSubmission(hold, REFUSED);
    const markup = await markupFor(hold, { cookieHeader });

    // The refusal is the later fact and the one the visitor is looking at: a field showing a stored
    // value beside a sentence about what was just typed would be describing two different submissions.
    for (const field of PAY_FIELDS) {
      assert.equal(
        attributeOf(inputFor(markup, field.name), "value"),
        REFUSED[field.name],
      );
    }

    assert.ok(!markup.includes("Stored Name"));
    assert.ok(!markup.includes("stored@example.com"));
  });
});

describe("the six refusals a payment can be answered with", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  it("renders the sentence for each word the address can carry", async () => {
    const hold = await addHold(observed.haircut.id);

    assert.equal(PAY_NOTICES.length, 6, PAY_NOTICES.join(", "));

    for (const notice of PAY_NOTICES) {
      const copy = payNoticeCopyFor(notice);
      const markup = await markupFor(hold, { query: `?pay=${notice}` });

      assert.ok(markup.includes(copy.title), `${notice}: ${copy.title}`);
      assert.ok(
        markup.includes(copy.description),
        `${notice}: ${copy.description}`,
      );
      // The step is still there: a refusal explains the form and does not replace it.
      assert.equal(tagsOf(markup, "label").length, 3, notice);
    }
  });

  it("renders no notice at all for an address that carries nothing", async () => {
    const hold = await addHold(observed.haircut.id);
    const plain = await markupFor(hold);

    for (const notice of PAY_NOTICES) {
      assert.ok(
        !plain.includes(payNoticeCopyFor(notice).title),
        `${notice} was rendered unprompted`,
      );
    }
  });

  // A public address arrives from anywhere, and on this page the query is an annotation rather than the
  // state: an unreadable word is no word, and the hold is still described. What it must not do is
  // invent a seventh notice, render the six it knows in the wrong place, or refuse to describe a
  // running hold because of a word it cannot read.
  it("answers a word it cannot read by rendering the page it would have rendered anyway", async () => {
    const hold = await addHold(observed.haircut.id);
    const plain = await markupFor(hold);

    for (const query of ["?pay=banana", "?pay=", "?pay=timeout&pay=refused"]) {
      assert.equal(await markupFor(hold, { query }), plain, query);
    }
  });
});

describe("the contract between the step and the action it posts to", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  // Asserted from the markup on one side and the action's own reads on the other, because the pair is
  // the contract and each half alone proves nothing: a field rendered that the action never reads is a
  // value silently dropped, and a value the action reads that no field renders is a submission refused
  // for something a customer cannot see or correct.
  it("posts exactly the fields the action reads", async () => {
    const hold = await addHold(observed.haircut.id);
    const markup = await markupFor(hold);

    // The pay step's own half of the page, because the card above it holds a second form — the release —
    // which posts three of the same names to a different action. Counting every input on the page would
    // count both forms and prove nothing about either.
    const at = markup.indexOf('aria-labelledby="the-pay-step"');

    assert.ok(at !== -1, "the page rendered no pay step");

    const posted = tagsOf(markup.slice(at), "input")
      .map((tag) => attributeOf(tag, "name"))
      .filter((name) => name !== null);

    // Comments stripped, so a name mentioned in a sentence about the form is not counted as a read.
    const action = stripComments(
      readSource(join(ROOT, "src", "app", "book", "actions", "pay.ts")),
    );
    const read = [
      ...new Set(
        [...action.matchAll(/input\.get\("([^"]+)"\)/g)].map(
          (match) => match[1],
        ),
      ),
    ];

    assert.deepEqual([...posted].sort(), [...read].sort());
    assert.equal(read.length, 6, "three hidden and three typed");
  });
});

// The pay control, as far as a page with no browser can be rendered: its first state, and the fact that
// nothing it needs is anywhere a customer could edit. What it does in a browser is the decision
// function's own suite and the checklist a person runs; what it renders before one is here.
// The third word a hold address can carry. It is not a seventh `pay` word, because `PAY_NOTICES` is the
// provider's six order-failure reasons verbatim and a case elsewhere asserts the two lists agree: a
// refusal about how often an address was asked is not a payment outcome, so it travels in a channel of
// its own and borrows the booking vocabulary's sentence.
describe("the limiter's own channel", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  const panelOf = (markup) => insideOf(markup, "h2", "id", "the-refusal");

  it("renders the seventh refusal in the same panel as a payment refusal", async () => {
    const markup = await markupFor(await addHold(observed.haircut.id), {
      query: "?limited=1",
    });

    const copy = noticeCopyFor("too_many_attempts");

    assert.equal(panelOf(markup), copy.title);
    assert.ok(markup.includes(copy.description));
    // One panel, one heading, one live region: two of them would be two announcements of one event and
    // two elements claiming one heading id.
    assert.equal(
      tagsOf(markup, "h2").filter((t) => t.includes("the-refusal")).length,
      1,
    );
    assert.equal(markup.match(/aria-labelledby="the-refusal"/g).length, 1);
  });

  it("reads one spelling and nothing else, and logs nothing about an address", async () => {
    const hold = await addHold(observed.haircut.id);

    for (const query of [
      "?limited=banana",
      "?limited=0",
      "?limited=",
      "?limited",
      "?limited=1&limited=1",
      "",
    ]) {
      const warnings = [];
      const lines = [];
      const restore = captureConsole(warnings, lines);
      const markup = await markupFor(hold, { query });

      restore();

      assert.equal(
        markup.includes("the-refusal"),
        false,
        `${query || "(no query)"} rendered a refusal`,
      );
      assert.deepEqual(
        [...warnings, ...lines],
        [],
        `${query} was written down`,
      );
    }

    // And the one spelling that is readable is the one the builder writes, so a link this repository
    // makes and a link this page reads cannot disagree about what a legible address looks like.
    assert.match(holdHref(hold.id, { limited: true }), /\?limited=1$/);
    assert.equal(readLimitedFlag(LIMITED_VALUE), true);
    assert.equal(readLimitedFlag(["1"]), false);
  });

  // A payment refusal is an answer about the thing the customer asked for and the limiter's is an answer
  // about the asking, so when an address somehow carries both the first is the one rendered: a customer
  // who was refused a payment and then hit a limit is told about the payment.
  it("renders the payment refusal when an address carries both", async () => {
    const markup = await markupFor(await addHold(observed.haircut.id), {
      query: "?pay=timeout&limited=1",
    });

    assert.equal(panelOf(markup), payNoticeCopyFor("timeout").title);
    assert.ok(!markup.includes(noticeCopyFor("too_many_attempts").title));
  });

  it("renders nothing for a hold that has ended, which has no panel to put it in", async () => {
    const ended = await addHold(observed.haircut.id, {
      status: "expired",
      holdExpiresAt: null,
    });

    const markup = await markupFor(ended, { query: "?limited=1" });

    assert.equal(markup.includes("the-refusal"), false);
    assert.equal(markup.includes("data-pay-control"), false);
    assert.ok(markup.includes(holdCopyFor("lapsed").title));
  });
});

describe("the pay control a hold with an order renders", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  const heldWithAnOrder = async () => {
    const hold = await addHold(observed.haircut.id);

    await addPayment(hold.id);

    return hold;
  };

  it("renders one control, waiting on a script, and says so in words", async () => {
    const markup = await markupFor(await heldWithAnOrder());

    const buttons = tagsOf(markup, "button").filter((tag) =>
      tag.includes("data-pay-control"),
    );

    assert.equal(buttons.length, 1, "the page rendered more than one control");

    const [button] = buttons;

    // Disabled rather than absent, and saying why: a control that appears once a script arrives moves
    // everything under it, and one that is enabled before then is a button that does nothing when
    // pressed. Both halves of that are the requirement, so both are asserted.
    assert.ok(attributeOf(button, "disabled") !== null, "the control is live");
    assert.equal(attributeOf(button, "type"), "button");
    assert.equal(
      insideOf(markup, "button", "data-pay-control", ""),
      PAY_CONTROL.loading,
    );
    // No sentence yet, because nothing has failed: a page that announced a problem on arrival would be
    // training a customer to ignore the one that matters.
    assert.ok(
      !markup.includes("data-pay-control-message"),
      "the control rendered a message before anything happened",
    );
    assertKeyboardControls(markup, visualCss.text, {
      subject: "pay step with disabled waiting control",
      expectedCount: 7,
    });
  });

  // The amount a customer is charged has to be the one the page rendered from the row, and the way a
  // page could fail that is by taking it from somewhere a customer can reach: a field they typed into, a
  // hidden input they could edit, a button's own value. Three assertions, and the fixture is built so
  // that the first of them can only pass if the source is the payment row.
  it("carries no amount a customer could change, and shows the catalogue price beside it", async () => {
    const hold = await heldWithAnOrder();
    const markup = await markupFor(hold);
    const page = await readHoldPage(readHoldId(hold.id), {
      now: new Date(),
      onUnformattablePrice: () => {},
    });

    // The card still shows what the catalogue says, formatted the way the picker formats it.
    assert.equal(page.checkout.amount, ORDER_AMOUNT);
    assert.notEqual(
      ORDER_AMOUNT,
      page.hold.price,
      "the fixture stopped being able to tell the two sources apart",
    );
    assert.ok(
      markup.includes(formatPrice(page.hold.price, page.hold.currency)),
      "the page rendered no price",
    );

    // And the chargeable amount is in no control at all: not a value, not text, not a hidden field.
    for (const tag of [
      ...tagsOf(markup, "input"),
      ...tagsOf(markup, "button"),
    ]) {
      assert.notEqual(
        attributeOf(tag, "value"),
        String(ORDER_AMOUNT),
        `${tag.slice(0, 80)} carries the amount`,
      );
      assert.ok(
        !tag.includes(String(ORDER_AMOUNT)),
        `${tag.slice(0, 80)} names the amount`,
      );
    }

    // The half a render cannot show: what the component hands the provider's constructor. Asserted over
    // the source, with comments stripped so a sentence mentioning a property is not read as one using
    // it, and against the prop the server gave it rather than anything read back in the browser.
    const control = stripComments(
      readSource(join(ROOT, "src", "components", "book", "pay-control.tsx")),
    );

    assert.match(control, /amount: checkout\.amount,/);
    assert.match(control, /currency: checkout\.currency,/);
    assert.match(control, /order_id: checkout\.orderId,/);
    assert.match(control, /key: checkout\.keyId,/);
    // One object literal handed to a constructor, so there is no second place an amount could come from.
    assert.equal(control.match(/new Razorpay\(/g).length, 1);
  });

  // What the control can say, read off the page it is on. The component renders two things — a sentence
  // and a button label — and both come from a table `tests/checkout-script.test.cjs` reads word by word.
  // So the card holding the control should carry exactly one piece of copy and no prose of its own, and
  // a sentence written into the component instead of the table would arrive here as a word no case read.
  it("puts no prose in its own card that the copy table does not hold", async () => {
    const markup = await markupFor(await heldWithAnOrder());

    assert.ok(
      markup.includes(PAY_CONTROL.loading),
      "the control rendered no label from the table",
    );

    // The control's own card, found by its anchor and the card that opens before it. Two guards make the
    // slice honest: the card has to open before the control's own tag, so this cannot pick up a card that
    // starts further down the page, and the slice runs to the end of the markup because the control is
    // the last thing this page renders — which keeps its own opening tag inside the slice, where a
    // half-read tag would survive the strip below as prose.
    const at = markup.indexOf("data-pay-control");

    assert.ok(at !== -1, "the page rendered no control");

    // Matched as an opening tag rather than found by searching backwards for a `<`, because a card's own
    // class list is full of Tailwind arbitrary values and a backwards search lands inside one of them.
    const controlTag = markup.lastIndexOf("<", at);
    const cardStart = markup.lastIndexOf('<div data-slot="card"', controlTag);

    assert.ok(cardStart !== -1, "the control is not inside a card");
    assert.ok(
      cardStart < controlTag,
      "the card this found opens after the control it is supposed to hold",
    );

    // Every word the card can put in front of a customer, with the table's own words removed. What is
    // left has to be nothing: no sentence, no label, no stray text node. Inline scripts go first — the
    // control is the last element on the page, so the slice to the end also takes Next's form-replay
    // script, which is code a customer never reads and would otherwise arrive here as prose.
    const text = markup
      .slice(cardStart)
      .replace(/<script\b[\s\S]*?<\/script>/gi, " ")
      .replace(/<[^>]*>/g, " ")
      .replace(/&[a-z#0-9]+;/gi, " ");
    const table = Object.values(PAY_CONTROL).join(" ");
    const left = text
      .split(/\s+/)
      .filter((word) => word !== "" && !table.includes(word));

    assert.deepEqual(
      left,
      [],
      "the control's card carries words no table holds",
    );
  });
});

describe("what the page writes down while it renders", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  it("puts no stored contact value into a log line", async () => {
    const hold = await addHold(observed.haircut.id, {
      customer: {
        name: "Zephyrine Quorum",
        email: "zephyrine.quorum@example.com",
        phone: "+919876500022",
      },
    });

    const warnings = [];
    const lines = [];
    const stop = captureConsole(warnings, lines);

    try {
      // Both renders: one showing the stored values back in its fields, and one carrying a refusal with
      // three typed values in a cookie.
      await markupFor(hold);
      await markupFor(hold, {
        cookieHeader: await refusedSubmission(hold, REFUSED).then(
          (refusal) => refusal.cookieHeader,
        ),
      });
    } finally {
      stop();
    }

    const written = [...warnings, ...lines].join("\n");

    for (const value of [
      "Zephyrine Quorum",
      "zephyrine.quorum@example.com",
      "+919876500022",
      ...Object.values(REFUSED),
    ]) {
      assert.ok(!written.includes(value), `${value} reached a log line`);
    }
  });
});

// The width a phone has, and the size a rem is in a browser that has not been told otherwise.
const VIEWPORT_PX = 360;
const REM_PX = 16;

// The declarations that can force a box wider than the viewport it is in. A maximum is not among them:
// `max-width` can only make a box narrower, which is why `max-w-md` is the card's cap and not a risk.
const FORCED = ["width", "min-width", "flex-basis"];

// Variants that cannot apply at this viewport, because every one of them is a minimum width above it.
// Skipping them is not a simplification that flatters the markup: at 360px a browser does not apply
// them either, and reading `sm:w-auto` as a width would be reading a rule that is not in effect.
const ABOVE_THE_VIEWPORT = /^(?:sm|md|lg|xl|2xl):/;

function stylesheetsUnder(directory) {
  const found = [];

  if (!existsSync(directory)) {
    return found;
  }

  for (const entry of readdirSync(directory, { withFileTypes: true })) {
    const at = join(directory, entry.name);

    if (entry.isDirectory()) {
      found.push(...stylesheetsUnder(at));
    } else if (entry.name.endsWith(".css")) {
      found.push(at);
    }
  }

  return found;
}

// The characters a regular expression reads as itself rather than as a literal.
const REGEX_SPECIAL = /[.*+?^${}()|[\]\\]/g;

// The selector a class arrives as in built CSS: Tailwind escapes every character that is not part of a
// plain name, so an arbitrary-value class — the family a hard-coded width arrives in, brackets around a
// length — is written with a backslash before each of those brackets.
//
// Two escapes and both are needed — Tailwind's backslash, then the regular expression's — and getting
// only the first right is the bug this function was written against: the pattern then matches nothing at
// all for that family, so a case escaping once reported no box too wide on a page whose form was forced
// 500 pixels wide. The negative control below is why that was found rather than shipped.
//
// No utility is spelled out in this comment, or anywhere in this file. Tailwind's content scan reads
// `tests/` as well as `src/`, so a class named in a sentence arrives as a rule in the stylesheet this
// case then measures — harmless to the verdict, because the utilities are listed from the rendered
// markup and not from the sheet, but noise in the thing being read.
const escapedSelectorOf = (name) =>
  name.replace(
    /[^A-Za-z0-9_-]/g,
    (character) => `\\\\${character.replace(REGEX_SPECIAL, "\\$&")}`,
  );

// The class names as the renderer wrote them, which is not quite as the browser reads them: an
// attribute value is HTML, so a `>` inside an arbitrary variant arrives as `&gt;` and a lookup built
// from it would be looking for a class that does not exist.
const decodedClassesOf = (value) =>
  value
    .replace(/&gt;/g, ">")
    .replace(/&lt;/g, "<")
    .replace(/&#x27;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .split(/\s+/);

// Every declaration block the built CSS gives one class.
function declarationsFor(css, name) {
  const pattern = new RegExp(
    `\\.${escapedSelectorOf(name)}(?![A-Za-z0-9_-])[^{}]*\\{([^{}]*)\\}`,
    "g",
  );
  const blocks = [];

  for (
    let match = pattern.exec(css);
    match !== null;
    match = pattern.exec(css)
  ) {
    blocks.push(match[1]);
  }

  return blocks;
}

// What a custom property is set to in the stylesheet, read from it rather than assumed: `--spacing` is
// the number every Tailwind length utility is built on, and a case that invented it would be measuring
// against a theme this build does not have.
function customPropertyOf(css, name) {
  const found = new RegExp(
    `(^|[{;\\s])${name.replace(/-/g, "\\-")}:([^;]*);`,
  ).exec(css);

  return found === null ? null : found[2].trim();
}

// What a value means in pixels at this viewport, or null for one this case cannot resolve — which is a
// failure rather than a pass, because an unresolvable width is a width nobody has looked at.
function pxOf(value, css) {
  const relative =
    /^(?:auto|none|inherit|initial|unset|min-content|max-content|fit-content)$/;

  if (relative.test(value)) {
    return 0;
  }

  // `calc(var(--spacing) * 4)` is how a length utility arrives in built CSS rather than as a literal,
  // so the variable has to be read before the arithmetic means anything. A variable the stylesheet does
  // not set resolves to null and fails, which is the point: guessing a theme value here would be the
  // same mistake as guessing a width.
  const multiplied = /^calc\(var\((--[\w-]+)\)\s*\*\s*(-?[\d.]+)\)$/.exec(
    value,
  );

  if (multiplied !== null) {
    const setTo = customPropertyOf(css, multiplied[1]);
    const px = setTo === null ? null : pxOf(setTo, css);

    return px === null ? null : px * Number(multiplied[2]);
  }

  const variable = /^var\((--[\w-]+)\)$/.exec(value);

  if (variable !== null) {
    const setTo = customPropertyOf(css, variable[1]);

    return setTo === null ? null : pxOf(setTo, css);
  }

  const percentage = /^(-?[\d.]+)%$/.exec(value);

  if (percentage !== null) {
    const amount = Number(percentage[1]);

    return amount <= 100 ? 0 : null;
  }

  const length = /^(-?[\d.]+)(px|rem|vw|vh)?$/.exec(value);

  if (length === null) {
    return null;
  }

  const amount = Number(length[1]);

  switch (length[2]) {
    case "rem":
      return amount * REM_PX;
    case "vw":
      return (amount / 100) * VIEWPORT_PX;
    case "vh":
      // A height unit in a width declaration is a mistake worth failing on rather than resolving.
      return null;
    default:
      return amount;
  }
}

describe("the page at 360px", () => {
  beforeEach(async () => {
    await db.delete(schema.payments);
    await db.delete(schema.bookings);
  });

  // No browser exists in the suite, so this is what can be measured without one: every utility the
  // markup actually uses, looked up in the CSS the build actually produced, and asked what width it
  // forces. The claim is the one a visitor makes by turning their phone sideways and back: nothing on
  // this page is wider than the page.
  it("forces no box wider than the viewport, measured from the built CSS", async (t) => {
    const paths = stylesheetsUnder(join(ROOT, ".next", "static"));

    if (paths.length === 0) {
      // `npm run ci` builds before it tests, so the stylesheet is there in a gate; a suite run on its
      // own against a checkout that has never been built has nothing to measure against, and saying so
      // is honest where inventing a width would not be.
      t.skip("no built CSS under .next/static — run npm run build first");

      return;
    }

    const css = paths.map((path) => readFileSync(path, "utf8")).join("\n");

    // One fact about how this measurement was built, because it cost a phantom rule to learn it: the
    // build's content scan reads `tests/` as well as `src/`, so a utility class spelled out in a
    // comment or an assertion down here arrives as a rule in the stylesheet this case then measures.
    // That cannot flatter the verdict — the list of utilities comes from the rendered markup, never
    // from the sheet, so a rule no element carries is never asked what it forces — but it does add
    // noise to the thing being read, and an arbitrary-value width written in prose here would show up
    // as a rule nobody can account for. Hence: no utility is spelled out in this file except the one
    // the source itself uses and the case has to name.

    // The adversarial page: the longest service name in the catalogue, three fields filled from a
    // refusal, and a sentence beside two of them.
    const hold = await addHold(observed.long.id);
    const { cookieHeader } = await refusedSubmission(hold, REFUSED);
    const markup = await markupFor(hold, { cookieHeader });

    const names = new Set();

    for (const tag of markup.match(/<[a-z][^>]*>/g) ?? []) {
      const classes = attributeOf(tag, "class");

      for (const name of decodedClassesOf(classes ?? "")) {
        if (name !== "" && !ABOVE_THE_VIEWPORT.test(name)) {
          names.add(name);
        }
      }
    }

    const unresolvable = [];
    const tooWide = [];
    const examined = [];

    for (const name of names) {
      for (const block of declarationsFor(css, name)) {
        for (const declaration of block.split(";")) {
          const at = declaration.indexOf(":");

          if (at === -1) {
            continue;
          }

          const property = declaration.slice(0, at).trim();
          const value = declaration.slice(at + 1).trim();

          if (!FORCED.includes(property)) {
            continue;
          }

          examined.push(`${name} → ${property}: ${value}`);

          const px = pxOf(value, css);

          if (px === null) {
            unresolvable.push(`${name} → ${property}: ${value}`);
          } else if (px > VIEWPORT_PX) {
            tooWide.push(`${name} → ${property}: ${value} = ${px}px`);
          }
        }
      }
    }

    // Non-vacuity first, because it is the one way a measurement like this fails silently: a lookup that
    // matched nothing would report nothing too wide. So the case says what it looked at, and insists the
    // width the three fields are given was among it — read out of the list rather than compared against a
    // spelling of it, so that this assertion survives the class being renamed instead of being the thing
    // that has to be updated when it is.
    assert.ok(examined.length > 0, "no width declaration was examined at all");

    const ownWidth = examined.filter((entry) => entry.startsWith("w-full"));

    assert.deepEqual(
      ownWidth,
      ["w-full → width: 100%"],
      `the fields' own width, among ${examined.length} examined`,
    );

    // A length utility resolves through this variable, so a stylesheet that never sets it would turn
    // every one of them into an unresolvable width and the case would fail on a build nobody broke.
    assert.equal(
      customPropertyOf(css, "--spacing"),
      ".25rem",
      "the theme's spacing scale is not what a length utility is read against",
    );

    assert.deepEqual(unresolvable, [], "widths this case could not resolve");
    assert.deepEqual(tooWide, [], `wider than ${VIEWPORT_PX}px`);
  });

  it("lets the values with no length limit shrink and break", async (t) => {
    const paths = stylesheetsUnder(join(ROOT, ".next", "static"));

    if (paths.length === 0) {
      t.skip("no built CSS under .next/static — run npm run build first");

      return;
    }

    const css = paths.map((path) => readFileSync(path, "utf8")).join("\n");
    const hold = await addHold(observed.long.id);
    const markup = await markupFor(hold);

    // The two utilities the argument rests on have to mean what it says they mean, in the CSS the build
    // produced: a class that stopped being generated would otherwise pass every assertion below while
    // the page scrolled sideways.
    for (const [name, declaration] of [
      ["min-w-0", "min-width:0"],
      ["break-words", "overflow-wrap:break-word"],
      ["w-full", "width:100%"],
    ]) {
      const blocks = declarationsFor(css, name);

      assert.ok(blocks.length > 0, `${name} is not in the built CSS`);
      assert.ok(
        blocks.some((block) => block.replace(/\s/g, "").includes(declaration)),
        `${name} does not declare ${declaration}`,
      );
    }

    // A grid column's minimum is its content unless something says otherwise, so the one value on this
    // page with no length limit — a service name, which an owner writes — has to be allowed to shrink
    // and given somewhere to break.
    const name = tagsOf(markup, "dd").find((tag) =>
      tag.includes("font-medium"),
    );

    assert.ok(name !== undefined, "the service name is not in a dd");

    for (const utility of ["min-w-0", "break-words"]) {
      assert.ok(
        (attributeOf(name, "class") ?? "").split(/\s+/).includes(utility),
        `the service name cannot ${utility}`,
      );
    }

    // And each field is as wide as its column and no wider, which is the primitive's own doing: a
    // control that kept its intrinsic size would be the one thing on this page a browser cannot shrink.
    for (const field of PAY_FIELDS) {
      const classes = (
        attributeOf(inputFor(markup, field.name), "class") ?? ""
      ).split(/\s+/);

      assert.ok(classes.includes("w-full"), `${field.name} is not w-full`);
      assert.ok(classes.includes("min-w-0"), `${field.name} has no min-w-0`);
    }

    // No inline style anywhere on the page, because a width written into the markup would be a width
    // this case had not measured.
    assert.ok(!markup.includes('style="'), "an inline style reached the page");
  });
});

// Every line the page could write while it renders, captured so a case can assert on the silence.
// Warnings are kept apart from the rest because the action's suite counts them, and a render that
// warned is a render that said something.
function captureConsole(warnings, lines) {
  const reported = {
    warn: console.warn,
    error: console.error,
    log: console.log,
    info: console.info,
  };

  console.warn = (...parts) => warnings.push(parts.join(" "));
  console.error = (...parts) => lines.push(parts.join(" "));
  console.log = (...parts) => lines.push(parts.join(" "));
  console.info = (...parts) => lines.push(parts.join(" "));

  return () => {
    for (const [name, original] of Object.entries(reported)) {
      console[name] = original;
    }
  };
}
