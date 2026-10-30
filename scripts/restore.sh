#!/usr/bin/env bash
#
# Restores an Avemel intranet backup.
#
#   scripts/restore.sh BACKUP.tar.gz [DATA_DIR]
#
# Stop the app first, so nothing is writing while the database is replaced:
#
#   docker compose stop app
#   scripts/restore.sh /path/to/avemel-2026-09-04_020000.tar.gz
#   docker compose start app
#
# The existing data is moved aside rather than deleted, so a restore of the
# wrong archive can itself be undone.

set -euo pipefail

ARCHIVE="${1:-}"
DATA_DIR="${2:-${DATA_DIR:-/app/data}}"

if [ -z "$ARCHIVE" ] || [ ! -f "$ARCHIVE" ]; then
  echo "Usage: scripts/restore.sh BACKUP.tar.gz [DATA_DIR]" >&2
  exit 1
fi

WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT

if ! tar -xzf "$ARCHIVE" -C "$WORK" 2>/dev/null; then
  echo "$ARCHIVE is not a readable backup archive. Nothing has been changed." >&2
  exit 1
fi

if [ ! -f "$WORK/avemel.db" ]; then
  echo "That archive contains no database — is it an Avemel backup?" >&2
  exit 1
fi

# Check the archive before touching anything that is currently working.
COUNTS="$(node "$(dirname "$0")/db-check.mjs" "$WORK/avemel.db")" || {
  echo "The backup is damaged and will not be restored." >&2
  exit 1
}
STAFF="$(echo "$COUNTS" | cut -d' ' -f1)"
DOCS="$(find "$WORK/uploads" -type f ! -name '.gitkeep' 2>/dev/null | wc -l | tr -d ' ')"
echo "About to restore $STAFF staff and $DOCS documents into $DATA_DIR"

# Keep whatever is there now, in case this is the wrong archive.
if [ -f "$DATA_DIR/avemel.db" ]; then
  ASIDE="$DATA_DIR/replaced-$(date +%Y-%m-%d_%H%M%S)"
  mkdir -p "$ASIDE"
  mv "$DATA_DIR/avemel.db" "$ASIDE/" 2>/dev/null || true
  # The write-ahead log belongs to the old database; leaving it would corrupt
  # the restored one.
  rm -f "$DATA_DIR/avemel.db-wal" "$DATA_DIR/avemel.db-shm"
  [ -d "$DATA_DIR/uploads" ] && mv "$DATA_DIR/uploads" "$ASIDE/uploads"
  echo "Previous data moved to $ASIDE"
fi

mkdir -p "$DATA_DIR"
cp "$WORK/avemel.db" "$DATA_DIR/avemel.db"
mkdir -p "$DATA_DIR/uploads"
cp -a "$WORK/uploads/." "$DATA_DIR/uploads/" 2>/dev/null || true

echo "Restored. Start the app again: docker compose start app"
