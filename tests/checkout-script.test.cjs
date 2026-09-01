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
