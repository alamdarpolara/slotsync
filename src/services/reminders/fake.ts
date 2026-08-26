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
