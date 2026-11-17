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

    // PostgreSQL returns HH:MM:00; readOwnerAvailability normalizes back to 5-char HH:MM.
    const snapshot = await readOwnerAvailability({
      now: new Date("2027-06-01T12:00:00.000Z"),
    });
    assert.equal(snapshot.state, "ready");
    assert.equal(snapshot.week[1].isOpen, true);
    assert.equal(snapshot.week[1].opens, "09:00");
    assert.equal(snapshot.week[1].closes, "17:00");
    assert.equal(snapshot.week[0].isOpen, false);

    const rerendered = await renderAvailability();
    assert.ok(rerendered.includes('value="10:00"'));
    assert.ok(rerendered.includes('value="16:00"'));
    assert.ok(!rerendered.includes("10:00:00"));

    // Invalid Monday closes <= opens surfaces humanized weekday path.
    const invalidWeekForm = new FormData();
    invalidWeekForm.set("weekday_1_open", "on");
    invalidWeekForm.set("weekday_1_opens", "15:00");
    invalidWeekForm.set("weekday_1_closes", "12:00");
    const { result: refusedWeek } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runUpdateWeeklyHoursForm(
          availabilityActions.updateWeeklyHours,
          null,
          invalidWeekForm,
        ),
    );
    assert.equal(refusedWeek.status, "invalid");
    assert.equal(refusedWeek.issues[0].path, "Monday");

    const malformedTimeForm = new FormData();
    malformedTimeForm.set("weekday_1_open", "on");
    malformedTimeForm.set("weekday_1_opens", "9:00");
    malformedTimeForm.set("weekday_1_closes", "17:00");
    const { result: refusedTime } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runUpdateWeeklyHoursForm(
          availabilityActions.updateWeeklyHours,
          null,
          malformedTimeForm,
        ),
    );
    assert.equal(refusedTime.status, "invalid");
    assert.equal(refusedTime.issues[0].path, "Monday opens");
  });

  it("manages split open exception blocks, full-day closures, DST missing/ambiguous notices, and removals", async () => {
    const splitDate = "2028-06-15";
    const closedDate = "2028-06-20";

    // Add two split open blocks on 2028-06-15.
    const blockOneForm = new FormData();
    blockOneForm.set("date", splitDate);
    blockOneForm.set("mode", "hours");
    blockOneForm.set("startsAt", "09:00");
    blockOneForm.set("endsAt", "12:00");

    const { result: addedOne } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runAddExceptionBlockForm(
          availabilityActions.addExceptionBlock,
          null,
          blockOneForm,
        ),
    );
    assert.equal(addedOne.status, "ok");

    const blockTwoForm = new FormData();
    blockTwoForm.set("date", splitDate);
    blockTwoForm.set("mode", "hours");
    blockTwoForm.set("startsAt", "14:00");
    blockTwoForm.set("endsAt", "17:00");

    const { result: addedTwo } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runAddExceptionBlockForm(
          availabilityActions.addExceptionBlock,
          null,
          blockTwoForm,
        ),
    );
    assert.equal(addedTwo.status, "ok");

    // Overlapping block is refused on startsAt.
    const overlapForm = new FormData();
    overlapForm.set("date", splitDate);
    overlapForm.set("mode", "hours");
    overlapForm.set("startsAt", "11:30");
    overlapForm.set("endsAt", "14:30");

    const { result: overlapRefusal } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runAddExceptionBlockForm(
          availabilityActions.addExceptionBlock,
          null,
          overlapForm,
        ),
    );
    assert.equal(overlapRefusal.status, "invalid");
    assert.equal(overlapRefusal.issues[0].path, "startsAt");
    assert.equal(overlapRefusal.issues[0].code, "overlapping_block");

    // Mark 2028-06-20 closed all day.
    const closeForm = new FormData();
    closeForm.set("date", closedDate);
    closeForm.set("mode", "closed");

    const { result: addedClosure } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runAddExceptionBlockForm(
          availabilityActions.addExceptionBlock,
          null,
          closeForm,
        ),
    );
    assert.equal(addedClosure.status, "ok");
    assert.equal(addedClosure.data.block.startsAt, null);

    // DST spring-forward missing local time (02:30) is refused; fall-back ambiguous local time (01:30) flags ambiguousLocalTime.
    const springForwardDate = transitionIn("2028-03");
    const missingTimeForm = new FormData();
    missingTimeForm.set("date", springForwardDate);
    missingTimeForm.set("mode", "hours");
    missingTimeForm.set("startsAt", "02:30");
    missingTimeForm.set("endsAt", "04:00");

    const { result: missingTimeRefusal } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runAddExceptionBlockForm(
          availabilityActions.addExceptionBlock,
          null,
          missingTimeForm,
        ),
    );
    assert.equal(missingTimeRefusal.status, "invalid");
    assert.equal(missingTimeRefusal.issues[0].code, "local_time_missing");

    const fallBackDate = transitionIn("2028-11");
    const ambiguousTimeForm = new FormData();
    ambiguousTimeForm.set("date", fallBackDate);
    ambiguousTimeForm.set("mode", "hours");
    ambiguousTimeForm.set("startsAt", "01:30");
    ambiguousTimeForm.set("endsAt", "03:00");

    const { result: ambiguousSaved } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runAddExceptionBlockForm(
          availabilityActions.addExceptionBlock,
          null,
          ambiguousTimeForm,
        ),
    );
    assert.equal(ambiguousSaved.status, "ok");
    assert.equal(ambiguousSaved.data.ambiguousLocalTime, true);

    const bannerMarkup = await renderedMarkup({
      path: DASHBOARD_AVAILABILITY_PATH,
      render: () =>
        React.createElement(ActionOutcomeBanner, {
          outcome: ambiguousSaved,
          describeSuccess: (added) => ({
            tone: added.ambiguousLocalTime ? "warning" : "ok",
            message: added.ambiguousLocalTime
              ? "One of the entered times occurs twice during the daylight-saving fall-back transition, so the earlier occurrence was stored."
              : "Saved.",
          }),
        }),
    });
    assert.ok(bannerMarkup.includes('data-action-outcome="warning"'));
    assert.ok(bannerMarkup.includes("occurs twice"));

    // Render full page and verify split blocks + closed badge + remove forms appear.
    const withExceptionsMarkup = await renderAvailability();
    assert.ok(withExceptionsMarkup.includes("09:00–12:00"));
    assert.ok(withExceptionsMarkup.includes("14:00–17:00"));
    assert.ok(withExceptionsMarkup.includes('data-exception-closed="true"'));
    assert.equal(tagsOf(withExceptionsMarkup, "form").length, 6);

    // Remove the closure via the rendered hidden input + runRemoveExceptionBlockForm.
    const removeForm = new FormData();
    removeForm.set("exceptionId", addedClosure.data.block.id);
    const { result: removedOutcome } = await inActionScope(
      { path: DASHBOARD_AVAILABILITY_PATH },
      () =>
        runRemoveExceptionBlockForm(
          availabilityActions.removeExceptionBlock,
          null,
          removeForm,
        ),
    );
    assert.equal(removedOutcome.status, "ok");
    assert.equal(removedOutcome.data.removedId, addedClosure.data.block.id);

    const afterRemovalMarkup = await renderAvailability();
    assert.ok(!afterRemovalMarkup.includes('data-exception-closed="true"'));

    // Unused AddExceptionForm import sanity check: renders cleanly in isolation too.
    const formMarkup = await renderedMarkup({
      path: DASHBOARD_AVAILABILITY_PATH,
      render: () =>
        React.createElement(AddExceptionForm, {
          today: "2028-06-01",
          onAddExceptionBlock: availabilityActions.addExceptionBlock,
        }),
    });
    assert.ok(formMarkup.includes("exception-mode"));
  });
});
