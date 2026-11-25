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

