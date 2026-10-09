import { env } from "@/config/env";
import {
  WHATSAPP_GRAPH_API_VERSION,
  WHATSAPP_GRAPH_BASE_URL,
} from "@/config/reminders";
import {
  fetchTransport,
  isTimeoutError,
  jsonRequest,
  readJson,
  type Transport,
  type TransportResponse,
} from "@/services/payments/transport";
import { readCustomerPhone } from "@/validation/customer";

import { formatAppointmentWindow } from "./format";
