#!/usr/bin/env bash

# One command from nothing to a migrated database: server running, role and database recreated,
# every migration in drizzle/ applied. Safe to run twice. Never prints a password.

set -euo pipefail

REPO_ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$REPO_ROOT"

die() {
  printf 'database.sh: %s\n' "$1" >&2
  exit 1
}

step() {
  printf '  %s\n' "$1"
}
