export const EMAIL_REMINDER_ENVIRONMENT_VARIABLES = [
  "RESEND_API_KEY",
  "REMINDER_FROM_EMAIL",
] as const;

export const WHATSAPP_ENVIRONMENT_VARIABLES = [
  "WHATSAPP_ACCESS_TOKEN",
  "WHATSAPP_PHONE_NUMBER_ID",
  "WHATSAPP_TEMPLATE_NAME",
  "WHATSAPP_TEMPLATE_LANGUAGE",
] as const;

export const REMINDER_ENVIRONMENT_VARIABLES = [
  ...EMAIL_REMINDER_ENVIRONMENT_VARIABLES,
  ...WHATSAPP_ENVIRONMENT_VARIABLES,
] as const;

export type ReminderEnvironmentVariable =
  (typeof REMINDER_ENVIRONMENT_VARIABLES)[number];

export const RESEND_API_URL = "https://api.resend.com/emails";

export const WHATSAPP_GRAPH_BASE_URL = "https://graph.facebook.com";
export const WHATSAPP_GRAPH_API_VERSION = "v26.0";

// Send reminders 24 hours (1440 elapsed UTC minutes) before the appointment starts.
export const REMINDER_LEAD_MINUTES = 1_440;

// Bookings confirmed 60..1440 minutes before starts_at schedule at starts_at - 60m; < 60m skips scheduling.
export const REMINDER_MIN_LEAD_MINUTES = 60;

// Lease held while a worker calls the outbound reminder transport outside any DB transaction.
export const REMINDER_CLAIM_LEASE_SECONDS = 60;

// Maximum due reminder rows claimed in one sweep pass.
export const REMINDER_SWEEP_BATCH_LIMIT = 50;

// Maximum attempts for retryable malformed upstream responses before marking permanently failed.
export const REMINDER_MAX_ATTEMPTS = 5;
