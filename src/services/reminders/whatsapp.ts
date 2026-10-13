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
import {
  ReminderConfigurationError,
  type ReminderSendRequest,
  type ReminderSendResult,
  type WhatsAppProvider,
} from "./provider";

// Meta rejects template parameters containing newlines, tabs, or >4 consecutive spaces (#132018).
function sanitizeTemplateParameter(value: string, fallback: string): string {
  const collapsed = value
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s{2,}/g, " ")
    .trim();
  return collapsed.length > 0 ? collapsed : fallback;
}

function readWhatsAppMessageId(body: string): string | undefined {
  const parsed = readJson(body);
  const messages = parsed?.messages;
  if (!Array.isArray(messages) || messages.length === 0) {
    return undefined;
  }

  const first = messages[0];
  if (typeof first !== "object" || first === null) {
    return undefined;
  }

  const id = (first as { id?: unknown }).id;
  return typeof id === "string" && id.trim().length > 0 ? id.trim() : undefined;
}

function readWhatsAppErrorCode(status: number, body: string): string {
  const parsed = readJson(body);
  const errorObj = parsed?.error;

  if (typeof errorObj === "object" && errorObj !== null) {
    const code = (errorObj as { code?: unknown }).code;
    if (typeof code === "number" && Number.isInteger(code) && code >= 0) {
      return `graph_${code}`;
    }
  }

  return `http_${status}`;
}

export type CreateWhatsAppReminderProviderOptions = {
  accessToken?: string;
  phoneNumberId?: string;
  templateName?: string;
  templateLanguage?: string;
  templateLang?: string;
  transport?: Transport;
};

export function createWhatsAppReminderProvider(
  options: CreateWhatsAppReminderProviderOptions = {},
): WhatsAppProvider {
  const accessToken = options.accessToken ?? env.WHATSAPP_ACCESS_TOKEN;
  const phoneNumberId = options.phoneNumberId ?? env.WHATSAPP_PHONE_NUMBER_ID;
  const templateName = options.templateName ?? env.WHATSAPP_TEMPLATE_NAME;
  const templateLanguage =
    options.templateLanguage ??
    options.templateLang ??
    env.WHATSAPP_TEMPLATE_LANGUAGE;

  const missing: string[] = [];
  if (!accessToken) missing.push("WHATSAPP_ACCESS_TOKEN");
  if (!phoneNumberId) missing.push("WHATSAPP_PHONE_NUMBER_ID");
  if (!templateName) missing.push("WHATSAPP_TEMPLATE_NAME");
  if (!templateLanguage) missing.push("WHATSAPP_TEMPLATE_LANGUAGE");

  if (missing.length > 0) {
    throw new ReminderConfigurationError(
      `WhatsApp reminders are not configured: missing ${missing.join(", ")}`,
    );
  }

  const resolvedToken = accessToken!;
  const resolvedPhoneId = phoneNumberId!;
  const resolvedTemplateName = templateName!;
  const resolvedTemplateLanguage = templateLanguage!;
  const transport = options.transport ?? fetchTransport;
  const endpointUrl = `${WHATSAPP_GRAPH_BASE_URL}/${WHATSAPP_GRAPH_API_VERSION}/${encodeURIComponent(resolvedPhoneId)}/messages`;

  return {
    channel: "whatsapp",
    async sendReminder(
      request: ReminderSendRequest,
    ): Promise<ReminderSendResult> {
      const normalizedPhone = readCustomerPhone(
        request.customerPhone,
        request.businessTimezone,
      );
      if (!normalizedPhone.ok) {
        return {
          ok: false,
          failure: {
            reason: "refused",
            code: "invalid_recipient",
            message: "Recipient phone number is not valid E.164",
          },
        };
      }

      const window = formatAppointmentWindow({
        startsAt: request.startsAt,
        endsAt: request.endsAt,
        businessTimezone: request.businessTimezone,
      });

      const httpRequest = jsonRequest({
        url: endpointUrl,
        method: "POST",
        headers: {
          authorization: `Bearer ${resolvedToken}`,
        },
        value: {
          messaging_product: "whatsapp",
          recipient_type: "individual",
          to: normalizedPhone.value,
          type: "template",
          template: {
            name: resolvedTemplateName,
            language: { code: resolvedTemplateLanguage },
            components: [
              {
                type: "body",
                parameters: [
                  {
                    type: "text",
                    text: sanitizeTemplateParameter(
                      request.customerName,
                      "Customer",
                    ),
                  },
                  {
                    type: "text",
                    text: sanitizeTemplateParameter(
                      request.businessName,
                      "Business",
                    ),
                  },
                  {
                    type: "text",
                    text: sanitizeTemplateParameter(
                      request.serviceName,
                      "Appointment",
                    ),
                  },
                  {
                    type: "text",
                    text: sanitizeTemplateParameter(
                      `${window.dateLabel}, ${window.timeRangeLabel} (${window.timezoneLabel})`,
                      window.dateLabel,
                    ),
                  },
                ],
              },
            ],
          },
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
                message: "WhatsApp Cloud API did not answer in time",
              },
            }
          : {
              ok: false,
              failure: {
                reason: "unavailable",
                code: "network_unreachable",
                message: "WhatsApp Cloud API could not be reached",
              },
            };
      }

      const { status, body } = response;

      if (status >= 200 && status < 300) {
        const providerMessageId = readWhatsAppMessageId(body);
        if (!providerMessageId) {
          return {
            ok: false,
            failure: {
              reason: "malformed",
              code: "malformed_response",
              message: "WhatsApp Cloud API answered 2xx without a message id",
            },
          };
        }

        return { ok: true, delivery: { providerMessageId } };
      }

      if (status === 429) {
        return {
          ok: false,
          failure: {
            reason: "rate_limited",
            code: readWhatsAppErrorCode(status, body),
            message: "WhatsApp Cloud API rate-limited the reminder request",
          },
        };
      }

      if (status >= 400 && status < 500) {
        return {
          ok: false,
          failure: {
            reason: "refused",
            code: readWhatsAppErrorCode(status, body),
            message: `WhatsApp Cloud API refused the reminder request (${status})`,
          },
        };
      }

      return {
        ok: false,
        failure: {
          reason: "unavailable",
          code: `http_${status}`,
          message: `WhatsApp Cloud API answered with an unavailable status (${status})`,
        },
      };
    },
  };
}
