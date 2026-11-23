"use strict";

const assert = require("node:assert/strict");
const { after, before, beforeEach, describe, it } = require("node:test");

// Load render-markup first so request-scope installs Next's AsyncLocalStorage baseline first.
const {
  attributeOf,
  renderedMarkup,
  tagsOf,
} = require("./support/render-markup.cjs");
const { inActionScope } = require("./support/request-scope.cjs");

require("./support/load-typescript.cjs").install();

const {
  OWNER_AREA_PATH,
  catalogueService,
  clearRevalidated,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  revalidated,
  schema,
  seedBusiness,
  serviceActions,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const { OwnerServicesRoute } = require("@/components/dashboard/services-route");
const {
  runCreateServiceForm,
  runToggleServiceActiveForm,
  runUpdateServiceForm,
} = require("@/components/dashboard/services-controls");
const { DASHBOARD_SERVICES_PATH } = require("@/lib/links");

const KOLKATA = "Asia/Kolkata";

const isSignInRedirect = (error) =>
  String(error?.digest ?? "").startsWith("NEXT_REDIRECT") &&
  String(error?.digest ?? "").includes("/sign-in");

async function renderServices(catalogueOptions) {
  return renderedMarkup({
    path: DASHBOARD_SERVICES_PATH,
    render: () =>
      React.createElement(OwnerServicesRoute, {
        catalogueOptions,
        onCreateService: serviceActions.createService,
        onUpdateService: serviceActions.updateService,
        onToggleServiceActive: serviceActions.toggleServiceActive,
      }),
  });
}

describe("owner catalogue page (/dashboard/services)", () => {
  before(async () => {
    await emptyEveryTable();
    await seedBusiness(KOLKATA, 30);
  });

  beforeEach(async () => {
    await db.delete(schema.services);
    await resetRateLimits();
    clearRevalidated();
    signInAs("owner");
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  it("gates /dashboard/services behind requireOwner() for signed-out and stranger sessions", async () => {
    signInAs("signed-out");
    await assert.rejects(() => renderServices(), isSignInRedirect);

    signInAs("stranger");
    const deniedMarkup = await renderServices();
    assert.ok(deniedMarkup.includes("Not the owner"));
    assert.ok(!deniedMarkup.includes("data-create-service-form"));
  });

  it("creates, updates, retires, and reactivates services while surfacing validation refusals cleanly", async () => {
    const emptyMarkup = await renderServices();
    assert.equal(tagsOf(emptyMarkup, "h1").length, 1);
    assert.ok(emptyMarkup.includes("No services in the catalogue yet"));
    const activeServicesNav = tagsOf(emptyMarkup, "a").find(
      (tag) => attributeOf(tag, "href") === DASHBOARD_SERVICES_PATH,
    );
    assert.equal(attributeOf(activeServicesNav, "aria-current"), "page");

    // Validation refusals: off-grid duration, float minor units, and unknown currency.
    const invalidForm = new FormData();
    invalidForm.set("name", "Bad Service");
    invalidForm.set("durationMinutes", "45");
    invalidForm.set("bufferMinutes", "0");
    invalidForm.set("price", "199.5");
    invalidForm.set("currency", "ZZZ");
    invalidForm.set("active", "on");

    const { result: invalidCreate } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () =>
        runCreateServiceForm(serviceActions.createService, null, invalidForm),
    );
    assert.equal(invalidCreate.status, "invalid");
    const issuePaths = invalidCreate.issues.map((issue) => issue.path);
    assert.ok(issuePaths.includes("price"));
    assert.ok(issuePaths.includes("currency"));

    // Off-grid duration when price and currency are valid is refused by createServiceSchemaForInterval.
    const offGridForm = new FormData();
    offGridForm.set("name", "Off Grid");
    offGridForm.set("durationMinutes", "45");
    offGridForm.set("bufferMinutes", "0");
    offGridForm.set("price", "4000");
    offGridForm.set("currency", "USD");
    offGridForm.set("active", "on");

    const { result: offGridCreate } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () =>
        runCreateServiceForm(serviceActions.createService, null, offGridForm),
    );
    assert.equal(offGridCreate.status, "invalid");
    assert.equal(offGridCreate.issues[0].path, "durationMinutes");

    // Valid create.
    const createForm = new FormData();
    createForm.set("name", "Sports Massage");
    createForm.set("description", "Targeted recovery work");
    createForm.set("durationMinutes", "60");
    createForm.set("bufferMinutes", "15");
    createForm.set("price", "8500");
    createForm.set("currency", "usd");
    createForm.set("active", "on");

    const { result: created } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () =>
        runCreateServiceForm(serviceActions.createService, null, createForm),
    );
    assert.equal(created.status, "ok");
    assert.equal(created.data.currency, "USD");
    assert.deepEqual(revalidated, [OWNER_AREA_PATH]);

    // Update name and price.
    clearRevalidated();
    const updateForm = new FormData();
    updateForm.set("id", created.data.id);
    updateForm.set("name", "Sports Massage Plus");
    updateForm.set("description", "Extended recovery work");
    updateForm.set("durationMinutes", "90");
    updateForm.set("bufferMinutes", "15");
    updateForm.set("price", "11000");
    updateForm.set("currency", "USD");

    const { result: updated } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () =>
        runUpdateServiceForm(serviceActions.updateService, null, updateForm),
    );
    assert.equal(updated.status, "ok");
    assert.equal(updated.data.name, "Sports Massage Plus");
    assert.equal(updated.data.durationMinutes, 90);
    assert.equal(updated.data.price, 11000);
    assert.deepEqual(revalidated, [OWNER_AREA_PATH]);

    // Retire via toggleServiceActive -> hidden from public listBookableServices(), still visible to owner.
    clearRevalidated();
    const retireForm = new FormData();
    retireForm.set("id", created.data.id);
    retireForm.set("active", "false");

    const { result: retired } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () =>
        runToggleServiceActiveForm(
          serviceActions.toggleServiceActive,
          null,
          retireForm,
        ),
    );
    assert.equal(retired.status, "ok");
    assert.equal(retired.data.active, false);
    assert.equal((await catalogueService.listBookableServices()).length, 0);

    const retiredMarkup = await renderServices();
    assert.ok(retiredMarkup.includes("Sports Massage Plus"));
    assert.ok(retiredMarkup.includes("Retired"));
    assert.ok(retiredMarkup.includes("Activate service"));
    assert.ok(
      !retiredMarkup.includes('data-unformattable-price-banner="true"'),
    );
    assert.ok(!retiredMarkup.includes('data-off-grid-duration-banner="true"'));
  });

  it("renders visible per-service warning banners for stored unformattable currencies and off-grid durations, and clears them once corrected", async () => {
    const [legacyRow] = await db
      .insert(schema.services)
      .values({
        name: "Legacy Imported Session",
        description: "Imported with non-ISO currency and 45-minute length",
        durationMinutes: 45,
        bufferMinutes: 0,
        price: 5000,
        currency: "ZZZ",
        active: true,
      })
      .returning();

    const findings = [];
    const warningMarkup = await renderServices({
      onUnformattablePrices: (finding) => findings.push(finding),
    });

    assert.equal(findings.length, 1);
    assert.deepEqual(findings[0], {
      codes: ["ZZZ"],
      serviceCount: 1,
      storedPrices: ["ZZZ 5000"],
    });

    assert.ok(warningMarkup.includes('data-unformattable-price-banner="true"'));
    assert.ok(warningMarkup.includes("ZZZ 5000"));
    assert.ok(warningMarkup.includes('data-off-grid-duration-banner="true"'));
    assert.ok(warningMarkup.includes("45 minutes"));

    // Owner updates the service to a valid ISO currency and 60-minute grid duration.
    const fixForm = new FormData();
    fixForm.set("id", legacyRow.id);
    fixForm.set("name", "Legacy Imported Session");
    fixForm.set("description", "Corrected currency and grid duration");
    fixForm.set("durationMinutes", "60");
    fixForm.set("bufferMinutes", "0");
    fixForm.set("price", "5000");
    fixForm.set("currency", "USD");

    const { result: fixed } = await inActionScope(
      { path: DASHBOARD_SERVICES_PATH },
      () => runUpdateServiceForm(serviceActions.updateService, null, fixForm),
    );
    assert.equal(fixed.status, "ok");

    const fixedFindings = [];
    const cleanMarkup = await renderServices({
      onUnformattablePrices: (finding) => fixedFindings.push(finding),
    });
    assert.equal(fixedFindings.length, 0);
    assert.ok(!cleanMarkup.includes('data-unformattable-price-banner="true"'));
    assert.ok(!cleanMarkup.includes('data-off-grid-duration-banner="true"'));
    assert.ok(cleanMarkup.includes("$50.00"));
  });
});
