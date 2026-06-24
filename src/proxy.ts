import { clerkMiddleware } from "@clerk/nextjs/server";

// No auth check here on purpose: Clerk deprecates middleware-level route matching, so owner
// routes are protected by the resource that serves them. This file is still required, because
// clerkMiddleware attaches the request data that auth() reads.
export default clerkMiddleware();

export const config = {
  matcher: [
    // Skip Next.js internals, the container health probe, and all static files, unless found in search params
    "/((?!_next|api/health(?:/|$)|[^?]*\\.(?:html?|css|js(?!on)|jpe?g|webp|png|gif|svg|ttf|woff2?|ico|csv|docx?|xlsx?|zip|webmanifest)).*)",
    // Always run for API routes except /api/health
    "/(api(?!/health(?:/|$))|trpc)(.*)",
    // Always run for Clerk-specific frontend API routes
    "/__clerk/(.*)",
  ],
};

// Re-export the shared PostgreSQL-backed rate limiter so all write paths and tests share one boundary
// while server actions continue obeying ESLint's no-direct-@/db import rule.
export {
  OWNER_RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_MAX_REQUESTS,
  RATE_LIMIT_WINDOW_MS,
  SHARED_RATE_LIMIT_KEY,
  clientAddressFor,
  rateLimitBucketCount,
  rateLimitKeyFor,
  resetRateLimits,
  takeRequest,
  type RateLimitRouteClass,
  type RateLimitVerdict,
} from "@/services/rate-limit";
