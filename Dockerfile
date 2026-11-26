# syntax=docker/dockerfile:1

# Stage 1: Deterministic lockfile install
FROM node:20-bookworm-slim AS deps
WORKDIR /app

COPY package.json package-lock.json .npmrc ./
RUN npm ci

# Stage 2: Next.js standalone build + compiled CLI runtimes (migrate & jobs)
FROM node:20-bookworm-slim AS builder
WORKDIR /app

COPY --from=deps /app/node_modules ./node_modules
COPY package.json package-lock.json .npmrc tsconfig.json next.config.ts components.json ./
COPY src ./src
COPY scripts/build-runtime.mjs scripts/migrate.mjs scripts/run-jobs.mjs ./scripts/
COPY drizzle ./drizzle

# Public client-side Clerk configuration (non-secret; never pass secret keys via ARG)
ARG NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY
ARG NEXT_PUBLIC_CLERK_SIGN_IN_URL=/sign-in
ARG NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=/dashboard
ARG NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=/
ARG NEXT_PUBLIC_CLERK_KEYLESS_DISABLED=true
ARG NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED=true

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    NEXT_PUBLIC_CLERK_SIGN_IN_URL=${NEXT_PUBLIC_CLERK_SIGN_IN_URL} \
    NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL=${NEXT_PUBLIC_CLERK_SIGN_IN_FALLBACK_REDIRECT_URL} \
    NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL=${NEXT_PUBLIC_CLERK_SIGN_UP_FALLBACK_REDIRECT_URL} \
    NEXT_PUBLIC_CLERK_KEYLESS_DISABLED=${NEXT_PUBLIC_CLERK_KEYLESS_DISABLED} \
    NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED=${NEXT_PUBLIC_CLERK_TELEMETRY_DISABLED}

RUN mkdir -p /app/public \
    && if [ -z "${NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY:-}" ]; then unset NEXT_PUBLIC_CLERK_PUBLISHABLE_KEY; fi \
    && npm run build \
    && npm run build:runtime

# Stage 3: Minimal non-root production runtime (serves web, jobs, and migrate)
FROM node:20-bookworm-slim AS runner
WORKDIR /app

RUN apt-get update \
    && apt-get install -y --no-install-recommends ca-certificates tini \
    && rm -rf /var/lib/apt/lists/* \
    && groupadd --system --gid 1001 nodejs \
    && useradd --system --uid 1001 --gid nodejs --home-dir /app --shell /usr/sbin/nologin nextjs

ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    HOSTNAME=0.0.0.0 \
    PORT=3000

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/drizzle ./drizzle
COPY --from=builder --chown=nextjs:nodejs /app/dist ./dist
COPY --from=builder --chown=nextjs:nodejs /app/scripts/migrate.mjs ./scripts/migrate.mjs
COPY --from=builder --chown=nextjs:nodejs /app/scripts/run-jobs.mjs ./scripts/run-jobs.mjs

USER nextjs
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD ["node", "-e", "fetch('http://127.0.0.1:' + (process.env.PORT || 3000) + '/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

ENTRYPOINT ["/usr/bin/tini", "--"]
CMD ["node", "server.js"]
