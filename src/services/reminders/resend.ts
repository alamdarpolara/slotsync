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

export type CreateResendEmailProviderOptions = {
  apiKey?: string;
  fromEmail?: string;
  transport?: Transport;
};

export function createResendEmailProvider(
  options: CreateResendEmailProviderOptions = {},
): EmailProvider {
  const apiKey = options.apiKey ?? env.RESEND_API_KEY;
  const fromEmail = options.fromEmail ?? env.REMINDER_FROM_EMAIL;
  const missing: string[] = [];

  if (!apiKey) missing.push("RESEND_API_KEY");
  if (!fromEmail) missing.push("REMINDER_FROM_EMAIL");

  if (missing.length > 0) {
    throw new ReminderConfigurationError(
      `Email reminders are not configured: missing ${missing.join(", ")}`,
    );
  }

  const resolvedApiKey = apiKey!;
  const resolvedFromEmail = fromEmail!;
  const transport = options.transport ?? fetchTransport;

  return {
    channel: "email",
    async sendReminder(
      request: ReminderSendRequest,
    ): Promise<ReminderSendResult> {
      const recipient = request.customerEmail.trim();
      if (!hasValidEmailRecipient(recipient)) {
        return {
          ok: false,
          failure: {
            reason: "refused",
            code: "invalid_recipient",
            message: "Recipient email address is invalid",
          },
        };
      }

      const content = buildEmailMessage(request);
      const httpRequest = jsonRequest({
        url: RESEND_API_URL,
        method: "POST",
        headers: {
          authorization: `Bearer ${resolvedApiKey}`,
          "idempotency-key": `reminder:${request.reminderId}`,
        },
        value: {
          from: resolvedFromEmail,
          to: [recipient],
          subject: content.subject,
          text: content.text,
          html: content.html,
        },
      });

      let response: TransportResponse;
      try {
        response = await transport(httpRequest);
      } catch (error) {
        return isTimeoutError(error)
          ? {
              ok: false,
              failure: {
                reason: "timeout",
                code: "timeout",
                message: "Resend did not answer in time",
              },
            }
          : {
              ok: false,
              failure: {
                reason: "unavailable",
                code: "network_unreachable",
                message: "Resend could not be reached",
              },
            };
      }

      const { status, body } = response;

      if (status >= 200 && status < 300) {
        const parsed = readJson(body);
        const id =
          typeof parsed?.id === "string" ? parsed.id.trim() : undefined;

        if (!id) {
          return {
            ok: false,
            failure: {
              reason: "malformed",
              code: "malformed_response",
              message: "Resend answered 2xx without a message id",
            },
          };
        }

        return { ok: true, delivery: { providerMessageId: id } };
      }

      if (status === 429) {
        return {
          ok: false,
          failure: {
            reason: "rate_limited",
            code: readResendErrorCode(status, body),
            message: "Resend rate-limited the reminder request",
          },
        };
      }

      if (status >= 400 && status < 500) {
        return {
          ok: false,
          failure: {
            reason: "refused",
            code: readResendErrorCode(status, body),
            message: `Resend refused the reminder request (${status})`,
          },
        };
      }

      return {
        ok: false,
        failure: {
          reason: "unavailable",
          code: `http_${status}`,
          message: `Resend answered with an unavailable status (${status})`,
        },
      };
    },
  };
}
