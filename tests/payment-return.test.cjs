"use strict";

// The return URL is not evidence: render the same row under different query strings and read the
// streamed page a customer actually receives.

const assert = require("node:assert/strict");
const { after, beforeEach, describe, it } = require("node:test");

require("./support/load-typescript.cjs").install();
const { renderedMarkup, tagsOf } = require("./support/render-markup.cjs");
const {
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");
const PaymentReturnPage = require("@/app/book/return/[id]/page").default;
const {
  assertKeyboardControls,
  assertNonTextPairs,
  assertTextPairs,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const visualCss = builtCss(process.cwd());
const { readPaymentReturn } = require("@/services/payments/return");

const NOW = new Date("2027-08-01T12:00:00.000Z");
const START = new Date("2027-08-15T09:00:00.000Z");
let service;
let serial = 0;

after(close);

beforeEach(async () => {
  await emptyEveryTable();
  await seedBusiness("Asia/Kolkata");
  service = await addService({
    name: "Return fixture",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
});

async function makeRow({
  bookingStatus = "pending",
  paymentStatus = null,
  refundRequired = false,
} = {}) {
  const index = serial++;
  const startsAt = new Date(START.getTime() + index * 3_600_000);
  const [booking] = await db
    .insert(schema.bookings)
    .values({
      serviceId: service.id,
      startsAt,
      endsAt: new Date(startsAt.getTime() + 3_600_000),
      customerName: "Return Customer",
      customerEmail: "return@example.com",
      customerPhone: "+919876543210",
      status: bookingStatus,
      holdExpiresAt:
        bookingStatus === "pending" ? new Date(NOW.getTime() + 600_000) : null,
    })
    .returning();

  if (paymentStatus !== null) {
    await db.insert(schema.payments).values({
      bookingId: booking.id,
      provider: "razorpay",
      providerOrderId: `order_return_${index}`,
      providerPaymentId:
        paymentStatus === "captured" || paymentStatus === "refunded"
          ? `pay_return_${index}`
          : null,
      providerRefundId:
        paymentStatus === "refunded" ? `rfnd_return_${index}` : null,
      amount: 120000,
      currency: "INR",
      status: paymentStatus,
      refundRequired,
    });
  }

  return booking;
}

async function markupFor(id, searchParams) {
  return renderedMarkup({
    path: `/book/return/${id}`,
    render: () =>
      PaymentReturnPage({
        params: Promise.resolve({ id }),
        // The page accepts no searchParams prop. Passing adversarial callback-shaped values here proves
        // the server component does not consult any of them.
        searchParams: Promise.resolve(searchParams),
      }),
  });
}

function stateOf(markup) {
  const card = tagsOf(markup, "div").find((tag) =>
    /data-return-state=/.test(tag),
  );
  return card?.match(/data-return-state="([^"]+)"/)?.[1] ?? null;
}

describe("the provider return page", () => {
  it("renders the five states from the stored booking and payment rows", async () => {
    const fixtures = [
      {
        label: "confirmed",
        row: { bookingStatus: "confirmed", paymentStatus: "captured" },
        expected: "confirmed",
        sentence: "Payment confirmed",
      },
      {
        label: "waiting for a delivery",
        row: { bookingStatus: "pending", paymentStatus: "created" },
        expected: "confirming",
        sentence: "Confirming your payment",
      },
      {
        label: "settled refund on a cancelled booking",
        row: {
          bookingStatus: "cancelled",
          paymentStatus: "refunded",
          refundRequired: false,
        },
        expected: "refunded",
        sentence: "Your payment has been refunded",
      },
      {
        label: "late capture awaiting refund",
        row: {
          bookingStatus: "expired",
          paymentStatus: "captured",
          refundRequired: true,
        },
        expected: "refund_required",
        sentence: "Your payment will be refunded",
      },
      {
        label: "no payment row",
        row: { bookingStatus: "pending", paymentStatus: null },
        expected: "unpaid",
        sentence: "No payment recorded",
      },
    ];

    for (const fixture of fixtures) {
      const booking = await makeRow(fixture.row);
      const result = await readPaymentReturn(booking.id);
      const markup = await markupFor(booking.id, {});

      assert.deepEqual(result, { state: fixture.expected }, fixture.label);
      assert.equal(stateOf(markup), fixture.expected, fixture.label);
      assert.ok(markup.includes(fixture.sentence), fixture.label);
      assert.equal(tagsOf(markup, "h1").length, 1);
      // This status page has no form fields or validation errors, so label-error association is n/a.
      assert.equal(tagsOf(markup, "label").length, 0);
      assert.doesNotMatch(markup, /aria-describedby=|aria-invalid=/);
      assertTextPairs(
        visualCss.palettes,
        [
          {
            label: "page text",
            foreground: "--foreground",
            background: "--background",
          },
          {
            label: "return title and description",
            foreground: "--card-foreground",
            background: "--card",
          },
          {
            label: "unpaid booking link",
            foreground: "--primary",
            background: "--card",
          },
        ],
        `return page ${fixture.expected}`,
      );
      assertNonTextPairs(
        visualCss.palettes,
        [{ label: "focus ring", foreground: "--ring", background: "--card" }],
        `return page ${fixture.expected}`,
      );
      assertKeyboardControls(markup, visualCss.text, {
        subject: `return page ${fixture.expected}`,
        expectedCount: fixture.expected === "unpaid" ? 1 : 0,
      });
    }
  });

  it("uses the word confirmed only for a confirmed booking", async () => {
    for (const [bookingStatus, paymentStatus, refundRequired, expected] of [
      ["confirmed", "captured", false, true],
      ["pending", "created", false, false],
      ["cancelled", "refunded", false, false],
      ["expired", "refunded", false, false],
      ["expired", "captured", true, false],
      ["pending", null, false, false],
    ]) {
      const booking = await makeRow({
        bookingStatus,
        paymentStatus,
        refundRequired,
      });
      const markup = await markupFor(booking.id, {});
      assert.equal(
        markup.includes("confirmed"),
        expected,
        `${bookingStatus}/${paymentStatus}`,
      );
    }
  });

  it("shows a refund sentence only when refunded or awaiting a refund", async () => {
    for (const [bookingStatus, paymentStatus, refundRequired, expected] of [
      ["cancelled", "refunded", false, true],
      ["expired", "refunded", false, true],
      ["expired", "captured", true, true],
      ["confirmed", "captured", false, false],
      ["pending", "created", false, false],
      ["pending", null, false, false],
    ]) {
      const booking = await makeRow({
        bookingStatus,
        paymentStatus,
        refundRequired,
      });
      const markup = await markupFor(booking.id, {});
      assert.equal(markup.toLowerCase().includes("refund"), expected);
    }
  });

  it("renders byte-identical status markup for three different query strings", async () => {
    const booking = await makeRow({
      bookingStatus: "pending",
      paymentStatus: "created",
    });
    const variants = [
      {},
      { session_id: "cs_attacker_selected", payment_intent: "pi_not_verified" },
      { status: "success", paid: "true", arbitrary: ["one", "two"] },
    ];
    const pages = [];

    for (const searchParams of variants) {
      pages.push(await markupFor(booking.id, searchParams));
    }

    assert.equal(pages[0], pages[1]);
    assert.equal(pages[1], pages[2]);
    assert.equal(stateOf(pages[0]), "confirming");
  });
});
