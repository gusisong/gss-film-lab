#!/usr/bin/env bash
set -euo pipefail

# GSS Personal Film Lab — SQLite WAL online hot-backup (ADR-009)
# Uses `VACUUM INTO` exclusively (never raw `cp` on a WAL database) and bundles `profiles/`.

DATA_ROOT="${DATA_ROOT:-${HOME}/film-lab-data}"
KEEP_COUNT=14
DRY_RUN=0

usage() {
  cat <<'EOF'
Usage: backup_db.sh [--data-root PATH] [--keep N] [--dry-run]

Options:
  --data-root PATH  Film Lab data root (default: $DATA_ROOT or ~/film-lab-data)
  --keep N          Number of backup archives to retain (default: 14)
  --dry-run         Validate inputs and print planned actions without writing
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --data-root)
      DATA_ROOT="$2"
      shift 2
      ;;
    --keep)
      KEEP_COUNT="$2"
      shift 2
      ;;
    --dry-run)
      DRY_RUN=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown argument: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

if ! [[ "$KEEP_COUNT" =~ ^[0-9]+$ ]] || [[ "$KEEP_COUNT" -lt 1 ]]; then
  echo "ERROR: --keep must be a positive integer (got '$KEEP_COUNT')" >&2
  exit 2
fi

DB_PATH="${DATA_ROOT}/db/lab.sqlite"
BACKUP_DIR="${DATA_ROOT}/db/backups"
PROFILES_DIR="${DATA_ROOT}/profiles"
STAMP="$(date -u +%Y%m%d-%H%M%S)"
ARCHIVE_PATH="${BACKUP_DIR}/film-lab-backup-${STAMP}.tar.gz"

if [[ ! -f "$DB_PATH" ]]; then
  echo "ERROR: SQLite database not found at ${DB_PATH}" >&2
  exit 1
fi

if [[ "$DRY_RUN" -eq 1 ]]; then
  echo "[dry-run] source db: ${DB_PATH}"
  echo "[dry-run] profiles:  ${PROFILES_DIR} (exists: $([[ -d "$PROFILES_DIR" ]] && echo yes || echo no))"
  echo "[dry-run] archive:   ${ARCHIVE_PATH} (keep=${KEEP_COUNT})"
  exit 0
fi

mkdir -p "$BACKUP_DIR"
STAGING_DIR="$(mktemp -d "${BACKUP_DIR}/.staging-${STAMP}-XXXXXX")"
cleanup() {
  rm -rf "$STAGING_DIR"
}
trap cleanup EXIT

SNAPSHOT_DB="${STAGING_DIR}/lab.sqlite"
ESCAPED_SNAPSHOT="${SNAPSHOT_DB//\'/\'\'}"

if command -v sqlite3 >/dev/null 2>&1; then
  sqlite3 "$DB_PATH" "PRAGMA busy_timeout=5000; VACUUM INTO '${ESCAPED_SNAPSHOT}';"
  INTEGRITY="$(sqlite3 "$SNAPSHOT_DB" "PRAGMA integrity_check;" | tr -d '\r')"
else
  PYTHON_BIN="${PYTHON_BIN:-python3}"
  if ! command -v "$PYTHON_BIN" >/dev/null 2>&1; then
    echo "ERROR: neither sqlite3 CLI nor python3 is available for VACUUM INTO" >&2
    exit 1
  fi
  INTEGRITY="$("$PYTHON_BIN" - "$DB_PATH" "$SNAPSHOT_DB" <<'PYEOF'
import sqlite3
import sys

src_path, dst_path = sys.argv[1], sys.argv[2]
conn = sqlite3.connect(src_path, timeout=10.0)
try:
    conn.execute("PRAGMA busy_timeout=5000;")
    conn.execute("VACUUM INTO ?;", (dst_path,))
finally:
    conn.close()

chk = sqlite3.connect(dst_path)
try:
    row = chk.execute("PRAGMA integrity_check;").fetchone()
    print(row[0] if row else "failed")
finally:
    chk.close()
PYEOF
)"
fi

if [[ "$INTEGRITY" != "ok" ]]; then
  echo "ERROR: SQLite integrity_check failed on snapshot: ${INTEGRITY}" >&2
  exit 1
fi

TAR_ITEMS=("lab.sqlite")
if [[ -d "$PROFILES_DIR" ]]; then
  cp -a "$PROFILES_DIR" "${STAGING_DIR}/profiles"
  TAR_ITEMS+=("profiles")
fi

TMP_ARCHIVE="${STAGING_DIR}/archive.tar.gz"
tar -C "$STAGING_DIR" -czf "$TMP_ARCHIVE" "${TAR_ITEMS[@]}"
mv "$TMP_ARCHIVE" "$ARCHIVE_PATH"

# Prune old archives beyond KEEP_COUNT
mapfile -t ARCHIVES < <(ls -1t "${BACKUP_DIR}"/film-lab-backup-*.tar.gz 2>/dev/null || true)
if [[ "${#ARCHIVES[@]}" -gt "$KEEP_COUNT" ]]; then
  for old_archive in "${ARCHIVES[@]:$KEEP_COUNT}"; do
    rm -f "$old_archive"
  done
fi

echo "Backup created and verified: ${ARCHIVE_PATH}"
