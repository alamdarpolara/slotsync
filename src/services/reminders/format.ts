export type FormattedAppointmentWindow = {
  dateLabel: string;
  timeRangeLabel: string;
  timezoneLabel: string;
};

// Format appointment timestamps in the business's IANA timezone, never the host process TZ.
export function formatAppointmentWindow(options: {
  startsAt: Date;
  endsAt: Date;
  businessTimezone: string;
}): FormattedAppointmentWindow {
  const { startsAt, endsAt, businessTimezone } = options;

  const dateFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: businessTimezone,
    weekday: "short",
    month: "short",
    day: "numeric",
    year: "numeric",
  });
  const timeFormatter = new Intl.DateTimeFormat("en-US", {
    timeZone: businessTimezone,
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  });

  return {
    dateLabel: dateFormatter.format(startsAt),
    timeRangeLabel: `${timeFormatter.format(startsAt)} – ${timeFormatter.format(endsAt)}`,
    timezoneLabel: businessTimezone,
  };
}

export function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;");
}
