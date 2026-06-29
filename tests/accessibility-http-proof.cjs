"use strict";

// Acceptance probe for a running `npm run start` server. Run with `node tests/accessibility-http-proof.cjs http://localhost:3000`.
const assert = require("node:assert/strict");
require("./support/load-typescript.cjs").install();
const {
  assertKeyboardControls,
  assertNonTextPairs,
  assertTextPairs,
  builtCss,
} = require("./support/accessibility-visual.cjs");
const {
  addBooking,
  addService,
  close,
  db,
  emptyEveryTable,
  schema,
  seedBusiness,
} = require("./support/harness.cjs");

const baseUrl = process.argv[2];
assert.ok(baseUrl, "provide the running server origin as the first argument");
const css = builtCss(process.cwd());

async function booking(serviceId, day, status, customer) {
  const startsAt = new Date(`${day}T05:00:00.000Z`);
  return addBooking({
    serviceId,
    startsAt,
    endsAt: new Date(startsAt.getTime() + 3_600_000),
    status,
    holdExpiresAt: status === "pending" ? new Date(Date.now() + 600_000) : null,
    customer,
  });
}

async function fetchPage(path, cookie) {
  const headers = cookie ? { cookie } : undefined;
  const response = await fetch(new URL(path, baseUrl), { headers });
  assert.equal(response.status, 200, `${path}: expected HTTP 200`);
  return response.text();
}

(async () => {
  await emptyEveryTable();
  await seedBusiness("Asia/Kolkata");
  const service = await addService({
    name: "Accessibility HTTP",
    durationMinutes: 60,
    price: 120000,
    currency: "INR",
  });
  const hold = await booking(service.id, "2027-06-22", "pending", null);
  await db.insert(schema.payments).values({
    bookingId: hold.id,
    provider: "razorpay",
    providerOrderId: `order_accessibility_${hold.id}`,
    amount: 120000,
    currency: "INR",
    status: "created",
  });
  const confirmed = await booking(service.id, "2027-06-23", "confirmed", {
    name: "HTTP Fixture",
    email: "http@example.com",
    phone: "+919876543210",
  });
  await db.insert(schema.payments).values({
    bookingId: confirmed.id,
    provider: "razorpay",
    providerOrderId: `order_return_${confirmed.id}`,
    providerPaymentId: `pay_return_${confirmed.id}`,
    amount: 120000,
    currency: "INR",
    status: "captured",
  });
  const unpaid = await booking(service.id, "2027-06-24", "pending", {
    name: "HTTP Fixture",
    email: "http@example.com",
    phone: "+919876543210",
  });

  const plainPay = await fetchPage(`/book/hold/${hold.id}`);
  const cookieData = {
    customerName: "12345",
    customerEmail: "accessibility@example.com",
    customerPhone: "not-a-number",
    issues: [
      {
        field: "customerName",
        message: "Must be a name, not a string of digits",
      },
      {
        field: "customerPhone",
        message:
          "Must contain only digits, and the spaces, dashes and parentheses that group them",
      },
    ],
  };
  const errorCookie = `pay-submission.${hold.id}=${encodeURIComponent(JSON.stringify(cookieData))}`;
  const errorPay = await fetchPage(`/book/hold/${hold.id}`, errorCookie);
  assert.ok(plainPay.includes("Continue to payment"));
  assert.ok(errorPay.includes("Must be a name, not a string of digits"));
  assert.ok(errorPay.includes('aria-describedby="pay-customerName-message"'));
  assert.ok(errorPay.includes('aria-describedby="pay-customerPhone-message"'));
  assert.equal((errorPay.match(/<label\b/g) ?? []).length, 3);
  assertTextPairs(
    css.palettes,
    [
      {
        label: "page text",
        foreground: "--foreground",
        background: "--background",
      },
      {
        label: "card text and field values",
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
        label: "validation errors",
        foreground: "--destructive",
        background: "--card",
      },
      {
        label: "primary button",
        foreground: "--primary-foreground",
        background: "--primary",
      },
    ],
    "HTTP pay step",
  );
  assertNonTextPairs(
    css.palettes,
    [
      { label: "input boundary", foreground: "--input", background: "--card" },
      { label: "focus ring", foreground: "--ring", background: "--card" },
    ],
    "HTTP pay step",
  );
  assertKeyboardControls(errorPay, css.text, {
    subject: "HTTP pay step",
    expectedCount: 7,
  });

