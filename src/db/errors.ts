import { DrizzleQueryError } from "drizzle-orm";

// Constraints a caller must render as a field error rather than a failed request. Translation lives
// here and interpretation in the services: this module decides that a write was refused by a rule the
// database owns, and the caller decides which refusal the customer is told about.
//
// The two bookings names are the two races a hold runs into. `bookings_no_overlap` is the exclusion
// constraint that decides who won a slot, refused as SQLSTATE 23P01, and translating it is what keeps
// that race from ever reaching a customer as a 500. `bookings_hold_token_live_unique` is the partial
// unique index that makes one submit one hold, refused as 23505, and a caller has to be able to tell
// it from an unrelated uniqueness failure — which is why the list is names and not SQLSTATEs: 23505
// arrives for a dozen constraints, only one of which means "you already hold a slot".
//
// The two payments names are the same idea one step later. `payments_booking_live_unique` is the
// partial unique index that makes two clicks on a pay button one order, and the loser of that race is
// answered with the order the winner made rather than told it failed. `payments_provider_order_unique`
// is the same claim from the provider's side: one order reference per provider, so a retried request
// that somehow got as far as a second insert is recognised as a duplicate and not as a broken write.
//
// `payments_provider_reference_unique` is deliberately absent. It can only fire if a provider handed
// the same payment reference to two different orders, which is not a condition a customer can be told
// anything useful about and not one a caller should recover from — it should surface loudly, and
// classifying it here would be how it stopped doing that.
export type ConflictConstraint =
  | "date_exceptions_no_overlap"
  | "date_exceptions_one_closed_per_date"
  | "bookings_no_overlap"
  | "bookings_hold_token_live_unique"
  | "payments_booking_live_unique"
  | "payments_provider_order_unique";

const CONFLICT_CONSTRAINTS: readonly ConflictConstraint[] = [
  "date_exceptions_no_overlap",
  "date_exceptions_one_closed_per_date",
  "bookings_no_overlap",
  "bookings_hold_token_live_unique",
  "payments_booking_live_unique",
  "payments_provider_order_unique",
];

export class DbConflictError extends Error {
  readonly constraint: ConflictConstraint;
  readonly sqlState: string;

  constructor(constraint: ConflictConstraint, sqlState: string) {
    super(`The database refused the write: ${constraint}`);
    this.name = "DbConflictError";
    // Extending a built-in breaks instanceof when compiling below ES2022.
    Object.setPrototypeOf(this, DbConflictError.prototype);

    this.constraint = constraint;
    this.sqlState = sqlState;
  }
}

// INSERT ... RETURNING yields the row it wrote, so an empty result means the write never landed.
export function insertedRow<T>(rows: T[], write: string): T {
  const [row] = rows;

  if (row === undefined) {
    throw new Error(`The database reported no row for the ${write}`);
  }

  return row;
}

function conflictOf(value: unknown): ConflictConstraint | undefined {
  return CONFLICT_CONSTRAINTS.find((name) => name === value);
}

// Drizzle wraps the driver error and leaves the SQLSTATE on its cause; a bare driver error is read
// directly. Anything else comes back unchanged, so an unexpected violation still surfaces loudly.
export function classifyWriteError(error: unknown): unknown {
  const driver = error instanceof DrizzleQueryError ? error.cause : error;
  const reported = driver as
    { code?: unknown; constraint?: unknown } | undefined;

  if (typeof reported?.code !== "string") {
    return error;
  }

  const constraint = conflictOf(reported.constraint);

  return constraint ? new DbConflictError(constraint, reported.code) : error;
}
