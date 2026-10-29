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

