import type {
  EmailProvider,
  ReminderChannel,
  ReminderChannelType,
  ReminderFailure,
  ReminderSendRequest,
  ReminderSendResult,
  WhatsAppProvider,
} from "./provider";

export type RecordedReminderSend = ReminderSendRequest & {
  providerMessageId: string;
};

export type FakeReminderChannel<
  C extends ReminderChannelType = ReminderChannelType,
> = ReminderChannel & {
  readonly channel: C;
  readonly sent: readonly RecordedReminderSend[];
  readonly attempts: readonly ReminderSendRequest[];
  failNextWith(failure: ReminderFailure): void;
  failAlwaysWith(failure: ReminderFailure | null): void;
  reset(): void;
};

function hasEmailRecipient(email: string): boolean {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");

  return at > 0 && at < trimmed.length - 1 && !/\s/.test(trimmed);
}

function hasPhoneRecipient(phone: string): boolean {
  const digits = phone.replace(/\D/g, "");

  return digits.length >= 8 && digits.length <= 15;
}

export function createFakeReminderChannel<
  C extends ReminderChannelType = ReminderChannelType,
>(options: { channel: C }): FakeReminderChannel<C> {
  const { channel } = options;
  const sent: RecordedReminderSend[] = [];
  const attempts: ReminderSendRequest[] = [];
  const messageIdByReminderId = new Map<string, string>();
  const nextFailures: ReminderFailure[] = [];
  let stickyFailure: ReminderFailure | null = null;
  let sequence = 0;

  return {
    channel,
    sent,
    attempts,
    failNextWith(failure) {
      nextFailures.push({ ...failure });
    },
    failAlwaysWith(failure) {
      stickyFailure = failure ? { ...failure } : null;
    },
    reset() {
      sent.length = 0;
      attempts.length = 0;
      messageIdByReminderId.clear();
      nextFailures.length = 0;
      stickyFailure = null;
      sequence = 0;
    },
    async sendReminder(request): Promise<ReminderSendResult> {
      const snapshot: ReminderSendRequest = {
        ...request,
        startsAt: new Date(request.startsAt.getTime()),
        endsAt: new Date(request.endsAt.getTime()),
      };
      attempts.push(snapshot);

      const queuedFailure = nextFailures.shift() ?? stickyFailure;
      if (queuedFailure) {
        return { ok: false, failure: { ...queuedFailure } };
      }

      if (channel === "email" && !hasEmailRecipient(request.customerEmail)) {
        return {
          ok: false,
          failure: {
            reason: "refused",
            code: "invalid_recipient",
            message: "Recipient email address is invalid",
          },
        };
      }

      if (channel === "whatsapp" && !hasPhoneRecipient(request.customerPhone)) {
        return {
          ok: false,
          failure: {
            reason: "refused",
            code: "invalid_recipient",
            message: "Recipient phone number is invalid",
          },
        };
      }

      const existing = messageIdByReminderId.get(request.reminderId);
      if (existing) {
        return { ok: true, delivery: { providerMessageId: existing } };
      }

      sequence += 1;
      const providerMessageId = `fake_${channel}_msg_${sequence}`;
      messageIdByReminderId.set(request.reminderId, providerMessageId);
      sent.push({ ...snapshot, providerMessageId });

      return { ok: true, delivery: { providerMessageId } };
    },
  };
}

export function createFakeEmailProvider(): FakeReminderChannel<"email"> &
  EmailProvider {
  return createFakeReminderChannel({ channel: "email" });
}

export function createFakeWhatsAppProvider(): FakeReminderChannel<"whatsapp"> &
  WhatsAppProvider {
  return createFakeReminderChannel({ channel: "whatsapp" });
}
