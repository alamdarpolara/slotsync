# SlotSync Demo Data Suite (`demo-tests/`)

Imports realistic, date-relative dummy data across every table and edge case in a **single command**, verifies every public and system-admin screen via `node:test`, and keeps all records persisted in PostgreSQL so you can immediately launch `npm run dev` and capture `README` screenshots.

## Single Command

```bash
npm run test:demo
```

_(Alias: `npm run demo`)_

> **Note:** Running `npm test` executes the hermetic acceptance suite (`tests/*.test.cjs`), which truncates tables between tests. Run `npm run test:demo` whenever you want your local database populated with screenshot-ready demo data.

