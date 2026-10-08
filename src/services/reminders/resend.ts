import { env } from "@/config/env";
import { RESEND_API_URL } from "@/config/reminders";
import {
  fetchTransport,
  isTimeoutError,
  jsonRequest,
  readJson,
  type Transport,
  type TransportResponse,
} from "@/services/payments/transport";

import { escapeHtml, formatAppointmentWindow } from "./format";
import {
  ReminderConfigurationError,
  type EmailProvider,
  type ReminderSendRequest,
  type ReminderSendResult,
} from "./provider";
