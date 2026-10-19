// Cadence for the stale-hold expiry sweep.
export const HOLD_EXPIRY_SWEEP_INTERVAL_MS = 60_000;

// Cadence for due email + WhatsApp reminder dispatch.
export const REMINDER_DISPATCH_SWEEP_INTERVAL_MS = 60_000;

// Cadence for required-refund and stranded-webhook sweeps.
export const WEBHOOK_REFUND_SWEEP_INTERVAL_MS = 60_000;

// Cadence for stuck-created payment reconciliation.
export const PAYMENT_RECONCILIATION_SWEEP_INTERVAL_MS = 300_000;

// Minimum age (30 minutes = Stripe Checkout Session floor) before a created payment on an ended hold is flagged.
export const STUCK_CREATED_PAYMENT_AGE_MS = 1_800_000;

// Minimum age before an unprocessed webhook_events row (processed_at IS NULL) is retired as stranded.
export const UNPROCESSED_WEBHOOK_AGE_MS = 60_000;

// Maximum rows processed per sweep pass.
export const JOBS_SWEEP_BATCH_LIMIT = 50;

// PostgreSQL advisory-lock namespace and keys for non-blocking multi-instance maintenance sweeps.
export const HOLD_SWEEP_ADVISORY_LOCK_NAMESPACE = 710_401;
export const HOLD_SWEEP_ADVISORY_LOCK_KEY = 1;
export const REMINDER_SWEEP_ADVISORY_LOCK_KEY = 2;
export const REFUND_SWEEP_ADVISORY_LOCK_KEY = 3;
export const RECONCILIATION_SWEEP_ADVISORY_LOCK_KEY = 4;
