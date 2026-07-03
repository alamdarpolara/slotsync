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

  const confirmedPage = await fetchPage(`/book/return/${confirmed.id}`);
  const unpaidPage = await fetchPage(`/book/return/${unpaid.id}`);
  assert.ok(confirmedPage.includes("Payment confirmed"));
  assert.ok(unpaidPage.includes("No payment recorded"));
  assert.equal((confirmedPage.match(/<label\b/g) ?? []).length, 0);
  assert.doesNotMatch(confirmedPage, /aria-describedby=|aria-invalid=/);
  assertTextPairs(
    css.palettes,
    [
      {
        label: "page text",
        foreground: "--foreground",
        background: "--background",
      },
      {
        label: "return status",
        foreground: "--card-foreground",
        background: "--card",
      },
      { label: "booking link", foreground: "--primary", background: "--card" },
    ],
    "HTTP return page",
  );
  assertNonTextPairs(
    css.palettes,
    [{ label: "focus ring", foreground: "--ring", background: "--card" }],
    "HTTP return page",
  );
  assertKeyboardControls(confirmedPage, css.text, {
    subject: "HTTP confirmed return",
    expectedCount: 1,
  });
  assertKeyboardControls(unpaidPage, css.text, {
    subject: "HTTP unpaid return",
    expectedCount: 2,
  });
  assert.equal((unpaidPage.match(/<label\b/g) ?? []).length, 0);
  assert.doesNotMatch(unpaidPage, /aria-describedby=|aria-invalid=/);

  for (const dashboardPath of [
    "/dashboard",
    `/dashboard/bookings/${confirmed.id}`,
    "/dashboard/availability",
    "/dashboard/services",
  ]) {
    const response = await fetch(new URL(dashboardPath, baseUrl), {
      redirect: "manual",
    });
    const location = response.headers.get("location") ?? "";
    const body = await response.text();
    const redirectedViaHeader =
      (response.status === 307 || response.status === 308) &&
      location.includes("/sign-in");
    const redirectedViaStream =
      response.status === 200 &&
      body.includes("NEXT_REDIRECT") &&
      body.includes("/sign-in");
    assert.ok(
      redirectedViaHeader || redirectedViaStream,
      `${dashboardPath}: expected sign-in redirect via header or streamed Suspense boundary (status=${response.status})`,
    );
    for (const forbidden of [
      "HTTP Fixture",
      "http@example.com",
      "+919876543210",
      "data-bookings-state",
      "data-booking-customer",
      "data-weekly-hours-form",
      "data-create-service-form",
    ]) {
      assert.ok(!location.includes(forbidden));
      assert.ok(!body.includes(forbidden));
    }
  }

  assertTextPairs(
    css.palettes,
    [
      {
        label: "dashboard secondary badge and button",
        foreground: "--secondary-foreground",
        background: "--secondary",
      },
      {
        label: "dashboard destructive badge and button",
        foreground: "--destructive-foreground",
        background: "--destructive",
      },
      {
        label: "dashboard muted text on page",
        foreground: "--muted-foreground",
        background: "--background",
      },
    ],
    "HTTP owner dashboard",
  );
  assertNonTextPairs(
    css.palettes,
    [
      {
        label: "dashboard input on page",
        foreground: "--input",
        background: "--background",
      },
      {
        label: "dashboard focus ring on page",
        foreground: "--ring",
        background: "--background",
      },
    ],
    "HTTP owner dashboard",
  );

  console.log(
    "HTTP accessibility acceptance passed: pay-step default and validation states; confirmed and unpaid return states; gated /dashboard routes; dark/light built CSS ratios; sequential keyboard controls and focus indicators.",
  );
})()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(close);
