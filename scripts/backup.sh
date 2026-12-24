#!/usr/bin/env bash
# Writes one compressed dump of the whole database: accounts, websites, releases, media and history.
# Usage: scripts/backup.sh [directory]   Needs DATABASE_SYSTEM_URL. Keep ENCRYPTION_KEY somewhere else: without it, saved credentials in the dump cannot be read.
set -euo pipefail
dir="${1:-backups}"; mkdir -p "$dir"; out="$dir/affiliateos-$(date -u +%Y%m%dT%H%M%SZ).dump"
pg_dump "$DATABASE_SYSTEM_URL" --format=custom --no-owner --file="$out.part"
pg_restore --list "$out.part" >/dev/null   # refuse to keep a dump that cannot be read
mv "$out.part" "$out"; chmod 600 "$out"; echo "$out"
