import { NextResponse, type NextRequest } from "next/server";

import { exportOwnerBookingsCsv } from "@/services/bookings";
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

  const query = queryObjectFromUrl(new URL(request.url));
  const exported = await exportOwnerBookingsCsv(query);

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
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${exported.filename}"`,
      "Cache-Control": "no-store, max-age=0",
      "X-Content-Type-Options": "nosniff",
    },
  });
}
