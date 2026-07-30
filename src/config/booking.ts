// How long a hold keeps a slot off the grid before the sweep gives it back.
//
// One number, named once. The hold path composes it with `shiftByMinutes` from `@/lib/ranges` — the
// same instant arithmetic that widens a booking by its service's buffer — so a hold lasts this many
// minutes of elapsed time and never this many minutes of wall clock, and no second piece of date
// arithmetic grows beside it. The constant stays a constant: the arithmetic belongs to the service
// that owns the hold, not here.
//
// `business_settings.hold_minutes` has existed since migration `0001`, is `NOT NULL` with a
// positivity check, arrives on every settings row and is read by nothing. That is deliberate rather
// than an oversight, and it is written down here because a column that looks like a setting is a trap:
// making the duration owner-configurable is a decision nobody has taken, so it does not get taken by
// accident in a later diff. `tests/hold-duration.test.cjs` fails if any file under `src/` outside the
// schema mentions it.
export const HOLD_MINUTES = 10;

