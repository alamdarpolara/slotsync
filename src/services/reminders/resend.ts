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

const SAFE_ERROR_SLUG = /^[a-z0-9_.-]{1,64}$/i;

function hasValidEmailRecipient(email: string): boolean {
  const trimmed = email.trim();
  const at = trimmed.indexOf("@");

  return at > 0 && at < trimmed.length - 1 && !/\s/.test(trimmed);
}

function readResendErrorCode(status: number, body: string): string {
  const parsed = readJson(body);
  const rawName = parsed?.name;

  if (typeof rawName === "string" && SAFE_ERROR_SLUG.test(rawName)) {
    return rawName.toLowerCase();
  }

  return `http_${status}`;
}

function buildEmailMessage(request: ReminderSendRequest): {
  subject: string;
  text: string;
  html: string;
} {
  const window = formatAppointmentWindow({
    startsAt: request.startsAt,
    endsAt: request.endsAt,
    businessTimezone: request.businessTimezone,
  });

  const customerName = request.customerName.trim() || "Customer";
  const subject = `Appointment reminder: ${request.serviceName} at ${request.businessName}`;

  const text = [
    `Hello ${customerName},`,
    "",
    `This is a reminder of your upcoming appointment with ${request.businessName}.`,
    `Service: ${request.serviceName}`,
    `Date: ${window.dateLabel}`,
    `Time: ${window.timeRangeLabel} (${window.timezoneLabel})`,
    `Booking reference: ${request.bookingId}`,
  ].join("\n");

  const safeCustomer = escapeHtml(customerName);
  const safeBusiness = escapeHtml(request.businessName);
  const safeService = escapeHtml(request.serviceName);
  const safeDate = escapeHtml(window.dateLabel);
  const safeTime = escapeHtml(
    `${window.timeRangeLabel} (${window.timezoneLabel})`,
  );
  const safeBookingId = escapeHtml(request.bookingId);

  const html = [
    `<p>Hello ${safeCustomer},</p>`,
    `<p>This is a reminder of your upcoming appointment with <strong>${safeBusiness}</strong>.</p>`,
    "<ul>",
    `<li><strong>Service:</strong> ${safeService}</li>`,
    `<li><strong>Date:</strong> ${safeDate}</li>`,
    `<li><strong>Time:</strong> ${safeTime}</li>`,
    `<li><strong>Booking reference:</strong> ${safeBookingId}</li>`,
    "</ul>",
  ].join("");

  return { subject, text, html };
}
