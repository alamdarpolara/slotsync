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

