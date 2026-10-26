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
