#!/bin/bash
# Runs every app test against a real Postgres server, each file on a fresh database.
#   PG_ADMIN_URL=postgres://user:pass@localhost:5432/postgres apps/web/scripts/test-postgres.sh
# (the user must be allowed to create databases). Uses psql's createdb/dropdb through the admin URL.
set -u
cd "$(dirname "$0")/.."
ADMIN="${PG_ADMIN_URL:-postgres://kestrel:kestrel@localhost:5432/postgres}"
BASE="${ADMIN%/*}"
fail=0
for f in test/*.test.ts; do
  psql "$ADMIN" -qc "DROP DATABASE IF EXISTS kestrel_t" >/dev/null 2>&1
  psql "$ADMIN" -qc "CREATE DATABASE kestrel_t" >/dev/null
  out=$(DATABASE_URL="$BASE/kestrel_t" npx vitest run "$f" 2>&1)
  echo "$f: $(echo "$out" | grep -E "Tests " | tr -s ' ')"
  if echo "$out" | grep -q "failed"; then fail=1; echo "$out" | grep -E "×|Error" | head -8; fi
done
exit $fail
