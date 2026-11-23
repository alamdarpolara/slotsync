// RFC 5545 iCalendar (.ics) formatter. Pure functions: values in, text out.

export type IcsEventInput = {
  uid: string;
  startsAt: Date;
  endsAt: Date;
  updatedAt?: Date;
  summary: string;
  description?: string;
  location?: string;
  status?: "CONFIRMED" | "TENTATIVE" | "CANCELLED";
};

function pad2(n: number): string {
  return String(n).padStart(2, "0");
}

export function formatIcsTimestamp(instant: Date): string {
  return (
    `${instant.getUTCFullYear()}` +
    `${pad2(instant.getUTCMonth() + 1)}` +
    `${pad2(instant.getUTCDate())}T` +
    `${pad2(instant.getUTCHours())}` +
    `${pad2(instant.getUTCMinutes())}` +
    `${pad2(instant.getUTCSeconds())}Z`
  );
}

export function escapeIcsText(value: string): string {
  return value
    .replace(/\\/g, "\\\\")
    .replace(/\r\n/g, "\\n")
    .replace(/\r/g, "\\n")
    .replace(/\n/g, "\\n")
    .replace(/;/g, "\\;")
    .replace(/,/g, "\\,");
}

// RFC 5545 §3.1: fold lines longer than 75 octets using CRLF + single space.
function foldIcsLine(line: string): string {
  if (Buffer.byteLength(line, "utf8") <= 75) {
    return line;
  }

  const segments: string[] = [];
  let current = "";
  let currentBytes = 0;
  let limit = 75;

  for (const ch of line) {
    const chBytes = Buffer.byteLength(ch, "utf8");
    if (currentBytes + chBytes > limit && current.length > 0) {
      segments.push(current);
      current = ` ${ch}`;
      currentBytes = 1 + chBytes;
      limit = 75;
    } else {
      current += ch;
      currentBytes += chBytes;
    }
  }

  if (current.length > 0) {
    segments.push(current);
  }

  return segments.join("\r\n");
}

export function formatIcsCalendar(options: {
  calendarName: string;
  timezone: string;
  generatedAt: Date;
  events: readonly IcsEventInput[];
}): string {
  const lines: string[] = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SlotSync//Appointment Scheduling Engine//EN",
    "CALSCALE:GREGORIAN",
    "METHOD:PUBLISH",
    `X-WR-CALNAME:${escapeIcsText(options.calendarName)}`,
    `X-WR-TIMEZONE:${escapeIcsText(options.timezone)}`,
  ];

  for (const event of options.events) {
    lines.push("BEGIN:VEVENT");
    lines.push(`UID:${escapeIcsText(event.uid)}`);
    lines.push(
      `DTSTAMP:${formatIcsTimestamp(event.updatedAt ?? options.generatedAt)}`,
    );
    lines.push(`DTSTART:${formatIcsTimestamp(event.startsAt)}`);
    lines.push(`DTEND:${formatIcsTimestamp(event.endsAt)}`);
    lines.push(`SUMMARY:${escapeIcsText(event.summary)}`);
    if (event.description !== undefined && event.description.trim() !== "") {
      lines.push(`DESCRIPTION:${escapeIcsText(event.description)}`);
    }
    if (event.location !== undefined && event.location.trim() !== "") {
      lines.push(`LOCATION:${escapeIcsText(event.location)}`);
    }
    if (event.status !== undefined) {
      lines.push(`STATUS:${event.status}`);
    }
    lines.push("END:VEVENT");
  }

  lines.push("END:VCALENDAR");

  return `${lines.map(foldIcsLine).join("\r\n")}\r\n`;
}
