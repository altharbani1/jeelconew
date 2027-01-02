#!/usr/bin/env bash
# B-04: restore drill into a throwaway/staging database ONLY.
# Usage: RESTORE_DATABASE_URL='postgresql://...' scripts/restore-drill.sh <dump-file>
# Refuses to run without an explicit confirmation and never targets a
# URL containing "prod" unless ALLOW_PROD_RESTORE=1 is also set.
set -euo pipefail
: "${RESTORE_DATABASE_URL:?Set RESTORE_DATABASE_URL to a staging/restore database}"
DUMP="${1:?Usage: restore-drill.sh <dump-file>}"
[ -f "$DUMP" ] || { echo "Dump not found: $DUMP" >&2; exit 1; }
if [ -f "$DUMP.sha256" ]; then sha256sum -c "$DUMP.sha256"; fi
case "$RESTORE_DATABASE_URL" in
  *prod*)
    if [ "${ALLOW_PROD_RESTORE:-}" != "1" ]; then
      echo "Refusing: target looks like production. Set ALLOW_PROD_RESTORE=1 only for a real recovery." >&2
      exit 1
    fi ;;
esac
read -r -p "Restore $DUMP into the target database? Type RESTORE to continue: " CONFIRM
[ "$CONFIRM" = "RESTORE" ] || { echo "Aborted."; exit 1; }
pg_restore --clean --if-exists --no-owner --no-privileges \
  --dbname="$RESTORE_DATABASE_URL" "$DUMP"
echo "Restore finished. Verify: companies, app_users, invoices, activity_log row counts,"
echo "then sign in as admin on the staging app and open one invoice and one receipt."
