# SlotSync `k6` Single-Seat Concurrency Load Test

Verifies that when **1,000** (or **10,000**) concurrent users attempt to reserve the **exact same single seat** at the exact same instant over HTTP, **only 1 booking succeeds**, all remaining users receive a clean `just_taken` refusal, and **0 double-bookings** occur in PostgreSQL.

## Prerequisite

Install `k6` once on your machine (`k6 version`).

## Single Command (1,000 Concurrent Users — Default)

```bash
npm run test:k6
```

## 10,000 Concurrent Users (with Automatic 1,000 Fallback)

```bash
npm run test:k6:10k
```

_(Or pass any custom count: `npm run test:k6 -- 5000`.)_

If your PC does not have enough free RAM / file descriptors to sustain 10,000 simultaneous sockets, the runner automatically scales down to **1,000 concurrent users** and completes the race cleanly.

> **Note:** Running `npm run test:k6` resets the local database to a 1-seat race fixture. To restore full screenshot/demo data afterward, run `npm run demo`.
