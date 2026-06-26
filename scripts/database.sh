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

# The script drops and recreates, so it refuses to point at anything that is not this machine.
case "$db_host" in
  localhost | 127.0.0.1 | ::1) ;;
  *) die "refusing to recreate a database on host '$db_host'. This script only provisions localhost." ;;
esac

step "target postgresql://${db_user}:<redacted>@${db_host}:${db_port}/${db_name}"

command -v pg_lsclusters >/dev/null 2>&1 || command -v psql >/dev/null 2>&1 || {
  step "installing PostgreSQL"
  quietly sudo apt-get update -qq
  quietly sudo apt-get install -y -qq postgresql
}

command -v pg_lsclusters >/dev/null 2>&1 || die "PostgreSQL is not installed and could not be installed."

# Find the cluster that answers the port in DATABASE_URL, then make sure it is online.
cluster_line="$(pg_lsclusters -h | awk -v port="$db_port" '$3 == port { print; exit }')"

if [ -z "$cluster_line" ]; then
  if [ -n "$(pg_lsclusters -h)" ]; then
    die "no PostgreSQL cluster listens on port $db_port. Start one, or point DATABASE_URL at the port that is running."
  fi

  version="$(ls /usr/lib/postgresql 2>/dev/null | sort -n | tail -1)"
  [ -n "$version" ] || die "no PostgreSQL server is installed under /usr/lib/postgresql."

  step "creating cluster main for version $version on port $db_port"
  quietly sudo pg_createcluster "$version" main --port="$db_port" --start
  cluster_line="$(pg_lsclusters -h | awk -v port="$db_port" '$3 == port { print; exit }')"
fi

cluster_version="$(printf '%s' "$cluster_line" | awk '{ print $1 }')"
cluster_name="$(printf '%s' "$cluster_line" | awk '{ print $2 }')"
cluster_status="$(printf '%s' "$cluster_line" | awk '{ print $4 }')"

if [ "$cluster_status" != "online" ]; then
  step "starting cluster $cluster_version/$cluster_name"
  quietly sudo pg_ctlcluster "$cluster_version" "$cluster_name" start
fi

pg_isready -h "$db_host" -p "$db_port" -q || die "PostgreSQL on port $db_port is not accepting connections."
step "cluster $cluster_version/$cluster_name is online on port $db_port"

# Superuser access goes through the postgres system account, so no superuser password is needed.
# SQL arrives on stdin because psql does not interpolate a variable inside a -c string.
admin() {
  sudo -u postgres psql -v ON_ERROR_STOP=1 -Atq "$@"
}

# Drop the database before the role that owns it, and force off any session left by a crashed run.
if [ "$(admin -c "select count(*) from pg_database where datname = '$db_name'")" != "0" ]; then
  admin -c "drop database \"$db_name\" with (force)"
  step "dropped the database $db_name"
fi

if [ "$(admin -c "select count(*) from pg_roles where rolname = '$db_user'")" != "0" ]; then
  admin -c "drop role \"$db_user\""
  step "dropped the role $db_user"
fi

# The password reaches psql as a variable so it is quoted as a literal and never printed.
admin -v pw="$db_password" <<SQL
create role "$db_user" login password :'pw' createdb
SQL
step "created the role $db_user"

admin -c "create database \"$db_name\" owner \"$db_user\""
step "created the database $db_name, owned by $db_user"

step "applying the migrations in drizzle/"
export DATABASE_URL
if ! quietly npm run --silent db:migrate; then
  die "the migrations did not apply. drizzle-kit validates the whole environment before it connects, so every value in .env must be filled in, not left as a placeholder."
fi

migration_files="$(find drizzle -maxdepth 1 -name '*.sql' | wc -l | tr -d ' ')"
applied="$(PGPASSWORD="$db_password" psql -h "$db_host" -p "$db_port" -U "$db_user" -d "$db_name" -Atq -c 'select count(*) from drizzle.__drizzle_migrations')"

[ "$applied" = "$migration_files" ] || die "expected $migration_files applied migrations but found $applied."

tables="$(PGPASSWORD="$db_password" psql -h "$db_host" -p "$db_port" -U "$db_user" -d "$db_name" -Atq -c "select count(*) from information_schema.tables where table_schema = 'public'")"

step "applied $applied of $migration_files migrations; $tables tables in public"
step "database ready at postgresql://${db_user}:<redacted>@${db_host}:${db_port}/${db_name}"
