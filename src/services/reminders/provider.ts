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
