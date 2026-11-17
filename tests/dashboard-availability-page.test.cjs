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
  availabilityActions,
  clearRevalidated,
  close,
  db,
  emptyEveryTable,
  resetRateLimits,
  revalidated,
  schema,
  seedBusiness,
  signInAs,
} = require("./support/harness.cjs");
const React = require("react");

const {
  OwnerAvailabilityRoute,
} = require("@/components/dashboard/availability-route");
const {
  AddExceptionForm,
  runAddExceptionBlockForm,
  runRemoveExceptionBlockForm,
  runUpdateWeeklyHoursForm,
} = require("@/components/dashboard/availability-controls");
const {
  ActionOutcomeBanner,
} = require("@/components/dashboard/action-feedback");
const { DASHBOARD_AVAILABILITY_PATH } = require("@/lib/links");
const { readOwnerAvailability } = require("@/services/availability");

const NEW_YORK = "America/New_York";

const isSignInRedirect = (error) =>
  String(error?.digest ?? "").startsWith("NEXT_REDIRECT") &&
  String(error?.digest ?? "").includes("/sign-in");

function offsetOn(dateText) {
  const instant = new Date(`${dateText}T12:00:00Z`);
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: NEW_YORK,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).formatToParts(instant);
  const value = (type) => parts.find((part) => part.type === type).value;
  const local = Date.parse(
    `${value("year")}-${value("month")}-${value("day")}T${value("hour")}:${value("minute")}:00.000Z`,
  );

  return (local - instant.getTime()) / 60000;
}

function transitionIn(month) {
  let previous;

  for (let day = 1; day <= 31; day += 1) {
    const dateText = `${month}-${String(day).padStart(2, "0")}`;
    if (Number.isNaN(Date.parse(`${dateText}T12:00:00Z`))) {
      continue;
    }

    const offset = offsetOn(dateText);
    if (previous !== undefined && offset !== previous) {
      return dateText;
    }
    previous = offset;
  }

  throw new Error(`No DST transition found in ${month} for ${NEW_YORK}`);
}

async function renderAvailability() {
  return renderedMarkup({
    path: DASHBOARD_AVAILABILITY_PATH,
    render: () =>
      React.createElement(OwnerAvailabilityRoute, {
        onUpdateWeeklyHours: availabilityActions.updateWeeklyHours,
        onAddExceptionBlock: availabilityActions.addExceptionBlock,
        onRemoveExceptionBlock: availabilityActions.removeExceptionBlock,
      }),
  });
}

describe("owner availability page (/dashboard/availability)", () => {
  before(async () => {
    await emptyEveryTable();
    await seedBusiness(NEW_YORK, 30);
  });

  beforeEach(async () => {
    await db.delete(schema.dateExceptions);
    await db.delete(schema.weeklyHours);
    await resetRateLimits();
    clearRevalidated();
    signInAs("owner");
  });

  after(async () => {
    await emptyEveryTable();
    await close();
  });

  it("gates /dashboard/availability behind requireOwner() for signed-out and stranger sessions", async () => {
    signInAs("signed-out");
    await assert.rejects(() => renderAvailability(), isSignInRedirect);

    signInAs("stranger");
    const deniedMarkup = await renderAvailability();
    assert.ok(deniedMarkup.includes("Not the owner"));
    assert.ok(!deniedMarkup.includes("data-weekly-hours-form"));
  });

  it("renders all seven weekdays with normalized HH:MM values, saves weekly hours, and surfaces humanized validation errors", async () => {
    const initialMarkup = await renderAvailability();
    assert.equal(tagsOf(initialMarkup, "h1").length, 1);
    assert.ok(initialMarkup.includes("data-weekly-hours-form"));
    assert.ok(initialMarkup.includes("data-add-exception-form"));
    assert.equal(tagsOf(initialMarkup, "label").length >= 25, true);

    const activeAvailabilityNav = tagsOf(initialMarkup, "a").find(
      (tag) => attributeOf(tag, "href") === DASHBOARD_AVAILABILITY_PATH,
    );
    assert.equal(attributeOf(activeAvailabilityNav, "aria-current"), "page");

    // Save Monday (09:00–17:00) and Wednesday (10:00–16:00), leaving other weekdays closed.
    const validWeekForm = new FormData();
    validWeekForm.set("weekday_1_open", "on");
    validWeekForm.set("weekday_1_opens", "09:00");
    validWeekForm.set("weekday_1_closes", "17:00");
    validWeekForm.set("weekday_3_open", "on");
    validWeekForm.set("weekday_3_opens", "10:00");
    validWeekForm.set("weekday_3_closes", "16:00");
    for (const closedDay of [0, 2, 4, 5, 6]) {
      validWeekForm.set(`weekday_${closedDay}_opens`, "09:00");
      validWeekForm.set(`weekday_${closedDay}_closes`, "17:00");
    }

    const { result: savedWeek } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runUpdateWeeklyHoursForm(
          availabilityActions.updateWeeklyHours,
          null,
          validWeekForm,
        ),
    );
    assert.equal(savedWeek.status, "ok");
    assert.equal(savedWeek.data.length, 2);
    assert.deepEqual(revalidated, [OWNER_AREA_PATH]);

