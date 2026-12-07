#!/bin/sh
# Runs every migration + the money tests on a throwaway local Postgres.
# Usage: sh supabase/tests/run.sh   (VERBOSE=1 to list each check)
set -e
export LC_ALL=en_US.UTF-8
[ -n "$VERBOSE" ] || export PGOPTIONS="-c client_min_messages=warning"   # VERBOSE=1 shows each passing check
PG=/opt/homebrew/opt/postgresql@17/bin
DIR=$(cd "$(dirname "$0")/.." && pwd)
DATA=$(mktemp -d); PORT=54329
trap '$PG/pg_ctl -D "$DATA" stop -m fast >/dev/null 2>&1; rm -rf "$DATA"' EXIT
$PG/initdb -D "$DATA" -U postgres >/dev/null
$PG/pg_ctl -D "$DATA" -o "-p $PORT -k $DATA" -l "$DATA/log" -w start >/dev/null || { cat "$DATA/log"; exit 1; }
PSQL="$PG/psql -h $DATA -p $PORT -U postgres -d postgres -v ON_ERROR_STOP=1 -q"
$PSQL -f "$DIR/tests/stub_supabase.sql"
for f in "$DIR"/migrations/*.sql; do
  case "$f" in *01[567]_*) continue;; esac   # storage-bucket policies: no storage schema locally
  $PSQL -f "$f" >/dev/null || { echo "FAILED: $f"; exit 1; }
done
$PSQL -c "grant usage on schema public to authenticated; grant all on all tables in schema public to authenticated; grant execute on all functions in schema public to authenticated;"
[ -f "$DIR/tests/money_test.sql" ] && $PSQL -f "$DIR/tests/money_test.sql"
echo "ALL OK"
