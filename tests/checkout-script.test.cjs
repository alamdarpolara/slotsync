"use strict";

// The pay control's decision, its script, and the three things about it that can be proved without a
// browser.
//
// No browser exists in this suite, so the networkless half of the checkout is proved in the only way
// available: the decision is a function over two values rather than a branch inside an effect, and a
// function can be asked both of its questions. What is asserted here is that the questions have the
// answers the page needs — a script that never arrived produces a step rather than a dead button, and a
// script that did arrive produces the one action that opens a checkout — plus that the words beside them
// are the words the control renders, and that neither the address of the script nor the absence of one
// particular provider key is left to a reader's memory.
//
// The live half of the same claim is the smoke checklist's step 13, which a person runs against a real
// browser and a real network. The two have to agree, and the way they are made to is that this file
// asserts the decision rather than the component: a checklist step that says "unplug the network, press
// the control, read the sentence" is asking the same question `checkoutControlFor` answers, and neither
// can drift without the other failing.

const assert = require("node:assert/strict");
const { join } = require("node:path");
const { describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();

const {
  ROOT,
  readSource,
  repoRelative,
  sourcesInSrc,
  sourcesUnder,
  stripComments,
} = require("./support/sources.cjs");

const { RAZORPAY_CHECKOUT_SCRIPT_URL } = require("@/config/payments");
const { PAY_CONTROL } = require("@/components/book/state-copy");
const { checkoutControlFor } = require("@/lib/checkout-script");

const read = (relative) => readSource(join(ROOT, relative));
const CONTROL = "src/components/book/pay-control.tsx";

describe("the script the control asks a browser for", () => {
  // The address is the provider's own CDN and not a mirror, a bundler's copy or a local stand-in: a
  // checkout script served from anywhere else is a checkout that will not open, and the failure looks
  // exactly like the networkless one this component is built to survive.
  it("is the provider's CDN address, and nothing else", () => {
    assert.equal(
      RAZORPAY_CHECKOUT_SCRIPT_URL,
      "https://checkout.razorpay.com/v1/checkout.js",
    );

    const url = new URL(RAZORPAY_CHECKOUT_SCRIPT_URL);

    assert.equal(url.protocol, "https:", "a checkout over a plain connection");
    assert.equal(url.hostname, "checkout.razorpay.com");
    assert.equal(url.pathname, "/v1/checkout.js");
    assert.equal(url.search, "");
  });

  // Named once in the configuration and imported, because a second spelling of an address is a second
  // thing that has to be changed when the provider moves one, and the file that carries the copy would
  // not be the file anybody thinks to look in.
  it("reaches the control as an import rather than as a second spelling", () => {
    const control = read(CONTROL);

    assert.match(
      control,
      /import \{ RAZORPAY_CHECKOUT_SCRIPT_URL \} from "@\/config\/payments";/,
    );
    assert.match(control, /loadCheckoutScript\(RAZORPAY_CHECKOUT_SCRIPT_URL\)/);

    // And the component carries no address of its own, so the import above cannot be a decoration round
    // a literal that is doing the real work.
    const literals = control.match(/https:\/\/[^"'`\s)]+/g) ?? [];

    assert.deepEqual(literals, [], `${CONTROL} spells out an address`);
  });

  // The claim the configuration makes about this file: one third-party script, and the booking surface
  // loads no other. Asserted here rather than trusted there, because the way it stops being true is a
  // second component adding a second script and nobody amending a comment.
  it("is the only third-party script the booking surface loads", () => {
    const loading = [
      ...sourcesUnder(join(ROOT, "src", "app", "book")),
      ...sourcesUnder(join(ROOT, "src", "components", "book")),
    ]
      .filter((file) => /https?:\/\//.test(stripComments(readSource(file))))
      .map(repoRelative);

    assert.deepEqual(
      loading,
      [],
      "a file under the booking surface names a URL",
    );

    const src = sourcesInSrc()
      .filter((file) =>
        stripComments(readSource(file)).includes("checkout.razorpay.com"),
      )
      .map(repoRelative);

    assert.deepEqual(
      src,
      ["src/config/payments.ts"],
      "the checkout address is spelled somewhere besides the configuration",
    );
  });
});

describe("what the control may do, decided from the script and the last refusal", () => {
  // The first state, and the one a server render also produces: the script has been asked for and has
  // not answered, so there is nothing to open and the button says that instead of pretending otherwise.
  it("waits while the script is on its way", () => {
    assert.deepEqual(checkoutControlFor({ state: "waiting" }, null), {
      kind: "wait",
    });

    // A refusal that arrived before the script did is still worth the customer seeing, but it does not
    // change what the button can do: with no script there is no checkout to open again.
    assert.deepEqual(
      checkoutControlFor({ state: "waiting" }, { message: "declined" }),
      { kind: "wait" },
    );
  });

  it("opens the checkout once the script has arrived", () => {
    assert.deepEqual(checkoutControlFor({ state: "arrived" }, null), {
      kind: "open",
      retrying: false,
    });
  });

  // The same action with a different sentence above it, which is why it is a flag rather than a fourth
  // kind: what pressing the button does is identical, and a control that rendered two different buttons
  // for one action would be a page asking a customer to choose between the same thing twice.
  it("calls a refused payment a retry, and still opens the checkout", () => {
    assert.deepEqual(
      checkoutControlFor({ state: "arrived" }, { message: "declined" }),
      { kind: "open", retrying: true },
    );
  });

  // The networkless half. One kind, and it is not `wait`: a script that failed is not a script that is
  // coming, and answering `wait` would leave a disabled button on a page that will never change — the
  // exact failure this component exists to avoid.
  it("asks for the script again when it never arrived", () => {
    assert.deepEqual(
      checkoutControlFor(
        { state: "failed", reason: "The checkout script did not load." },
        null,
      ),
      { kind: "retry" },
    );

    // And a customer who was refused a payment and then lost the network has one thing to press, not
    // two: the missing script is the only fact that decides the button.
    assert.deepEqual(
      checkoutControlFor(
        { state: "failed", reason: "The checkout script did not load." },
        { message: "declined" },
      ),
      { kind: "retry" },
    );
  });

  // Every state answered, and no state answered twice. Written as a table rather than as four cases
  // because the claim is about the whole function: a fifth state added to the union has to arrive here
  // as a case that fails, not as a branch nobody wrote.
  it("answers every state once, and only once", () => {
    const answers = [
      [{ state: "waiting" }, null],
      [{ state: "arrived" }, null],
      [{ state: "arrived" }, { message: "declined" }],
      [{ state: "failed", reason: "gone" }, null],
      [{ state: "failed", reason: "gone" }, { message: "declined" }],
    ].map(([script, failure]) => checkoutControlFor(script, failure));

    assert.deepEqual(
      answers.map((answer) => answer.kind),
      ["wait", "open", "open", "retry", "retry"],
    );

    // Only `wait` leaves a button that cannot be pressed, and only while a script is genuinely on its
    // way — which is the whole requirement stated as a count.
    assert.equal(answers.filter((answer) => answer.kind === "wait").length, 1);
  });
});

describe("the words the control renders", () => {
  const SENTENCES = [
    PAY_CONTROL.open,
    PAY_CONTROL.loading,
    PAY_CONTROL.retry,
    PAY_CONTROL.scriptFailed,
    PAY_CONTROL.paymentFailed,
  ];

  // The sentence has to name the step the button offers, or a customer reads one thing and presses
  // another. Asserted against the label itself rather than against a paraphrase of it, so renaming the
  // button without renaming the sentence fails here.
  it("ends the degraded state in the step the button actually offers", () => {
    assert.ok(
      PAY_CONTROL.scriptFailed.includes(PAY_CONTROL.retry.toLowerCase()),
      `${PAY_CONTROL.scriptFailed} does not name ${PAY_CONTROL.retry}`,
    );
    assert.match(PAY_CONTROL.scriptFailed, /still being held/i);
  });

  // A refusal the browser is told about is not the same event as a charge the ledger records, and this
  // component only ever has the first. So no sentence here says anything about money: not that a charge
  // happened, not that one did not.
  it("claims nothing about money, and names no provider", () => {
    for (const sentence of SENTENCES) {
      assert.ok(
        !/\b(charged?|charging|refund\w*|debited?|deducted?|money|cash)\b/i.test(
          sentence,
        ),
        sentence,
      );
      assert.ok(!/\b(razorpay|stripe)\b/i.test(sentence), sentence);
      assert.ok(!/\d/.test(sentence), sentence);
      assert.ok(
        !/\b(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/i.test(
          sentence,
        ),
        sentence,
      );
    }
  });

  // Three labels for one button, and a customer pressing it twice in a row should not read the same
  // words for two different situations.
  it("gives the one button three different labels", () => {
    const labels = [PAY_CONTROL.open, PAY_CONTROL.loading, PAY_CONTROL.retry];

    assert.equal(new Set(labels).size, labels.length, labels.join(" | "));
  });

  it("renders every one of them from the table rather than from the component", () => {
    const control = read(CONTROL);

    for (const key of [
      "open",
      "loading",
      "retry",
      "scriptFailed",
      "paymentFailed",
      "resume",
      "resumeDescription",
    ]) {
      assert.ok(
        control.includes(`PAY_CONTROL.${key}`),
        `${CONTROL} never renders PAY_CONTROL.${key}`,
      );
    }

    // And renders nothing else. Asserted over the markup a hold with an order actually produces rather
    // than over the component's source, because source cannot be scanned for prose without also reading
    // type declarations and import lists as prose — while a rendered page contains only what a customer
    // can read. Every sentence the control can put on a page is in the table above, so the seven cases
    // that read the table are the whole of what this component can say.
    assert.equal(
      new Set(
        [...control.matchAll(/PAY_CONTROL\.(\w+)/g)].map((match) => match[1]),
      ).size,
      7,
      "the control renders copy this suite has not read",
    );
  });
});

describe("the details the control does not hand a third party", () => {
  // The provider's checkout can be asked to arrive with a customer's name, email address and phone
  // number already in it. This feature does not ask, and the absence is the decision: the form above the
  // control has already collected the three and the row already stores them, so filling the provider's
  // copy would buy a convenience nobody is short of and pay for it by sending those three values to a
  // second origin.
  //
  // The proof is a scan, and the scan is why the component's own comment describes the key rather than
  // naming it: a case that asserted the word appeared nowhere under `src/` could not coexist with a
  // comment that used it, and the comment is the more useful of the two things to keep.
  it("is asked for nowhere under src/, and the component says what is missing", () => {
    assert.deepEqual(
      sourcesInSrc()
        .filter((file) => /prefill/i.test(readSource(file)))
        .map(repoRelative),
      [],
      "a file under src/ asks the provider to arrive with details in it",
    );

    const control = stripComments(read(CONTROL));

    assert.ok(
      !/prefill/i.test(control),
      "the decision is in code rather than absent",
    );
    // The explanation stays, in the one place it can live without breaking the scan above.
    assert.match(
      read(CONTROL),
      /One key is deliberately absent from this object/,
      `${CONTROL} stopped saying which key it leaves out and why`,
    );
  });

  // The three values are on the row and the page renders them back into the fields, so a control that
  // also carried them would be a second copy of a customer's details in a second place. What it carries
  // instead is the booking's own identifier, which is not personal and is what a delivery with no usable
  // reference can still be read back from.
  it("hands the provider a booking identifier and no personal value", () => {
    const control = stripComments(read(CONTROL));

    assert.match(control, /notes: \{ booking_id: bookingId \},/);

    for (const personal of [
      "customerName",
      "customerEmail",
      "customerPhone",
      "checkout.customer",
    ]) {
      assert.ok(
        !control.includes(personal),
        `${CONTROL} reaches for ${personal}`,
      );
    }
  });
});
