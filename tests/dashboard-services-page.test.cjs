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

