#!/usr/bin/env bash
# Restores a dump into an EMPTY database, so it can never overwrite a live one.
# Usage: scripts/restore.sh <file.dump> <target database url>   Then run `npm run db:migrate` against it.
set -euo pipefail
file="$1"; url="$2"
n=$(psql "$url" -Atc "select count(*) from information_schema.tables where table_schema = 'public'")
[ "$n" = 0 ] || { echo "The target database is not empty. Create a new one and restore into that." >&2; exit 1; }
psql "$url" -qc "do \$\$ begin if not exists (select from pg_roles where rolname = 'affiliateos_app') then create role affiliateos_app nologin nobypassrls; end if; end \$\$"
pg_restore --no-owner --exit-on-error --single-transaction --dbname="$url" "$file"
echo "Restored. Workspaces: $(psql "$url" -Atc 'select count(*) from workspaces')"
