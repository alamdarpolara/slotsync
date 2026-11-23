import { NextResponse, type NextRequest } from "next/server";

import {
  exportOwnerBookingsIcs,
  exportSingleBookingIcs,
} from "@/services/bookings";
import { NotOwnerError, requireOwner } from "@/services/owner";

function queryObjectFromUrl(url: URL): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, value] of url.searchParams.entries()) {
    out[key] = value;
  }
  return out;
}

export async function GET(request: NextRequest): Promise<NextResponse> {
  try {
    await requireOwner();
  } catch (error) {
    if (error instanceof NotOwnerError) {
      return NextResponse.json(
        { error: "Owner authorisation required" },
        {
          status: 403,
          headers: { "Cache-Control": "no-store, max-age=0" },
        },
      );
    }
    throw error;
  }

  const url = new URL(request.url);
  const bookingId = url.searchParams.get("bookingId");

  if (bookingId !== null && bookingId !== "") {
    const single = await exportSingleBookingIcs(bookingId);

    if (single.state === "not_found") {
      return NextResponse.json(
        { error: "Booking not found" },
        { status: 404, headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    if (single.state === "not_configured") {
      return NextResponse.json(
        { error: "Business settings are not configured" },
        { status: 409, headers: { "Cache-Control": "no-store, max-age=0" } },
      );
    }

    return new NextResponse(single.content, {
      status: 200,
      headers: {
        "Content-Type": "text/calendar; charset=utf-8",
        "Content-Disposition": `attachment; filename="${single.filename}"`,
        "Cache-Control": "no-store, max-age=0",
        "X-Content-Type-Options": "nosniff",
      },
    });
  }

  const query = queryObjectFromUrl(url);
  const exported = await exportOwnerBookingsIcs(query);

  if (exported.state === "not_configured") {
    return NextResponse.json(
      { error: "Business settings are not configured" },
      { status: 409, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  if (exported.state === "invalid_query") {
    return NextResponse.json(
      {
        error: "Invalid filter parameters",
        issues: exported.issues.map((item) => item.message),
      },
      { status: 400, headers: { "Cache-Control": "no-store, max-age=0" } },
    );
  }

  return new NextResponse(exported.content, {
    status: 200,
    headers: {
      "Content-Type": "text/calendar; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exported.filename}"`,
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
