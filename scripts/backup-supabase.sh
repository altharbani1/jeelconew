#!/usr/bin/env bash
# B-04: full database backup (schema + data) via pg_dump.
# Usage: DATABASE_URL='postgresql://...' scripts/backup-supabase.sh [out-dir]
# DATABASE_URL comes from the environment only; never commit it.
set -euo pipefail
: "${DATABASE_URL:?Set DATABASE_URL (Supabase connection string) in the environment}"
OUT_DIR="${1:-backups}"
mkdir -p "$OUT_DIR"
STAMP="$(date -u +%Y%m%dT%H%M%SZ)"
FILE="$OUT_DIR/jeelco-finance-$STAMP.dump"
pg_dump --format=custom --no-owner --no-privileges --file="$FILE" "$DATABASE_URL"
sha256sum "$FILE" > "$FILE.sha256"
echo "Backup written: $FILE"
echo "Checksum:       $FILE.sha256"
echo "Copy both to storage outside Supabase (e.g. encrypted drive) and keep"
echo "the last 14 daily + 8 weekly backups. Test restores with restore-drill.sh."
