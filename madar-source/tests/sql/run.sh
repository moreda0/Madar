#!/bin/sh
# Runs supabase/*.sql on an empty Postgres and checks the permissions. PGHOST/PGPORT/PGUSER choose the server.
set -e
cd "$(dirname "$0")/../.."
db=madar_test
psql -q -d postgres -c "drop database if exists $db" -c "create database $db"
run() { psql -q -v ON_ERROR_STOP=1 -d $db "$@"; }
export PGOPTIONS="-c client_min_messages=warning"
run -f tests/sql/stub.sql
run -f supabase/sync.sql
run -f supabase/sync.sql # a second run changes nothing and breaks nothing
run -f tests/sql/extensions.sql
for f in push whatsapp odoo push whatsapp odoo; do grep -v '^create extension' supabase/$f.sql | run >/dev/null; done
run -f supabase/password.sql
run -f supabase/password.sql
for i in 1 2; do grep -v '^create extension' supabase/backup.sql | run >/dev/null; done
for i in 1 2; do run -f supabase/files.sql; done
run -c 'select private.daily()' >/dev/null
out=$(run -At -f tests/sql/permissions.sql)
echo "$out" | tail -1
# the same merge cases the app's own tests use (tests/unit)
bad=$(printf "select string_agg(c ->> 'name', ', ') from jsonb_array_elements(:'cases'::jsonb) c where private.merge3(c -> 'cur', c -> 'base', c -> 'mine') is distinct from c -> 'out';" | run -At -v cases="$(cat tests/merge-cases.json)")
[ -z "$bad" ] || { echo "merge differs from the app: $bad"; exit 1; }
echo "merge matches the app"
