#!/usr/bin/env bash
#
# Backs up the Avemel intranet: the database and every uploaded document.
#
#   scripts/backup.sh [DATA_DIR] [BACKUP_DIR]
#
# Defaults to /app/data and /app/data/backups, which is how it runs inside the
# container. Override both when running it from the host.
#
# The database is copied with SQLite's own online-backup command rather than
# `cp`. Copying the file directly while the app is writing to it can capture a
# torn page and produce a backup that restores to a corrupt database — and you
# would not find out until the day you needed it.
#
# Every backup is verified before it is kept, and the oldest are pruned.

set -euo pipefail

DATA_DIR="${1:-${DATA_DIR:-/app/data}}"
BACKUP_DIR="${2:-${BACKUP_DIR:-$DATA_DIR/backups}}"
KEEP_DAYS="${KEEP_DAYS:-30}"

DB="$DATA_DIR/avemel.db"
UPLOADS="$DATA_DIR/uploads"
STAMP="$(date +%Y-%m-%d_%H%M%S)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if [ ! -f "$DB" ]; then
  echo "No database at $DB" >&2
  exit 1
fi

mkdir -p "$BACKUP_DIR"

# --- database ---------------------------------------------------------------
# Copied through SQLite's online-backup API and checked, not just `cp`d.
COUNTS="$(node "$(dirname "$0")/db-backup.mjs" "$DB" "$WORK/avemel.db")"
STAFF="$(echo "$COUNTS" | cut -d' ' -f1)"

if [ "$STAFF" -eq 0 ]; then
  echo "Refusing to keep a backup containing no staff — check $DB" >&2
  exit 1
fi

# --- documents --------------------------------------------------------------
mkdir -p "$WORK/uploads"
if [ -d "$UPLOADS" ]; then
  cp -a "$UPLOADS/." "$WORK/uploads/" 2>/dev/null || true
fi
DOCS="$(find "$WORK/uploads" -type f ! -name '.gitkeep' 2>/dev/null | wc -l | tr -d ' ')"

# --- one archive ------------------------------------------------------------
ARCHIVE="$BACKUP_DIR/avemel-$STAMP.tar.gz"
tar -czf "$ARCHIVE" -C "$WORK" avemel.db uploads

# Readable only by the owner: it holds identity numbers, salaries and payslips.
chmod 600 "$ARCHIVE"

# Prove the archive itself is readable before trusting it.
tar -tzf "$ARCHIVE" >/dev/null

SIZE="$(du -h "$ARCHIVE" | cut -f1)"
echo "$ARCHIVE  ($SIZE, $STAFF staff, $DOCS documents)"

# --- retention --------------------------------------------------------------
find "$BACKUP_DIR" -name 'avemel-*.tar.gz' -type f -mtime "+$KEEP_DAYS" -print -delete \
  | sed 's/^/  pruned /'

echo "Kept $(find "$BACKUP_DIR" -name 'avemel-*.tar.gz' -type f | wc -l | tr -d ' ') backups in $BACKUP_DIR"
echo
echo "This copy is on the same machine as the original. Copy it off the server"
echo "as well — a failed disk otherwise takes the backups with it."
