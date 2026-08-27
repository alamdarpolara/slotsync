export type ReminderChannelType = "email" | "whatsapp";

export type ReminderSendRequest = {
  reminderId: string;
  bookingId: string;
  businessName: string;
  businessTimezone: string;
  serviceName: string;
  startsAt: Date;
  endsAt: Date;
  customerName: string;
  customerEmail: string;
  customerPhone: string;
};

export type ReminderDelivery = {
  providerMessageId: string;
};

export type ReminderFailureReason =
  | "timeout"
  | "rate_limited"
  | "unavailable"
  | "malformed"
  | "refused"
  | "not_configured";

export type ReminderFailure = {
  reason: ReminderFailureReason;
  code: string;
  message?: string;
};

export type ReminderSendResult =
  | { ok: true; delivery: ReminderDelivery }
  | { ok: false; failure: ReminderFailure };

export function isRetryableReminderFailure(
  reason: ReminderFailureReason,
): boolean {
  return (
    reason === "timeout" ||
    reason === "rate_limited" ||
    reason === "unavailable" ||
    reason === "malformed"
  );
}

// Thrown only at real provider construction when required env credentials are absent.
export class ReminderConfigurationError extends Error {
  override readonly name = "ReminderConfigurationError";
}

export type ReminderChannel = {
  readonly channel: ReminderChannelType;
  sendReminder(request: ReminderSendRequest): Promise<ReminderSendResult>;
};

export type EmailProvider = ReminderChannel & {
  readonly channel: "email";
};

export type WhatsAppProvider = ReminderChannel & {
  readonly channel: "whatsapp";
};
