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

# A command whose chatter is swallowed, so this script prints one line per step and still shows the
# whole of a failure when there is one.
quietly() {
  local log status
  log="$(mktemp)"

  set +e
  "$@" >"$log" 2>&1
  status=$?
  set -e

  if [ "$status" -ne 0 ]; then
    cat "$log" >&2
  fi

  rm -f "$log"

  return "$status"
}

# The connection comes from the environment or from .env; there are no built-in credentials.
if [ -z "${DATABASE_URL:-}" ] && [ -f .env ]; then
  DATABASE_URL="$(sed -n 's/^DATABASE_URL=//p' .env | tail -n 1 | tr -d '"\r' | sed "s/^'//; s/'$//")"
  step "read the connection from .env"
elif [ -n "${DATABASE_URL:-}" ]; then
  step "read the connection from the environment"
else
  die "no DATABASE_URL. Copy .env.example to .env and fill in every value, then run this again."
fi

[ -n "$DATABASE_URL" ] || die "DATABASE_URL is empty."

case "$DATABASE_URL" in
  postgres://* | postgresql://*) ;;
  *) die "DATABASE_URL must start with postgres:// or postgresql://." ;;
esac

# Pull the five parts apart here so nothing downstream has to guess at a shape.
remainder="${DATABASE_URL#*://}"
credentials="${remainder%%@*}"
[ "$credentials" != "$remainder" ] || die "DATABASE_URL has no user:password@ section."

db_user="${credentials%%:*}"
db_password="${credentials#*:}"
[ "$db_password" != "$credentials" ] || die "DATABASE_URL has no password for $db_user."

location="${remainder#*@}"
db_host="${location%%:*}"
after_host="${location#*:}"

if [ "$after_host" = "$location" ]; then
  db_port=5432
  db_name="${location#*/}"
else
  db_port="${after_host%%/*}"
  db_name="${after_host#*/}"
fi

db_name="${db_name%%\?*}"
[ -n "$db_port" ] || db_port=5432

for part in "$db_user" "$db_name"; do
  case "$part" in
    *[!a-z0-9_]* | "") die "only lowercase letters, digits and underscores are supported in a role or database name." ;;
  esac
done

