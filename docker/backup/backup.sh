#!/bin/sh
# Sovgad PostgreSQL MD Market (SPEC §11.1): pg_dump fòma "custom", verifye, sha256, rotasyon.
# Ekri last-success / last-error (lè UTC) pou API a ka montre eta sovgad yo (BACKUP_STATUS_DIR).
# Mache nan kontenè "backup" docker compose la, oswa sou yon sèvè Linux (cron/systemd), ak varyab libpq yo:
#   PGHOST PGPORT PGUSER PGPASSWORD PGDATABASE
#   BACKUP_DIR (/backups)  BACKUP_KEEP_DAILY (14)  BACKUP_KEEP_WEEKLY (8)  BACKUP_KEEP_MONTHLY (12)
#   BACKUP_HOOK: kòmand opsyonèl ki resevwa chemen fichye a (kopi deyò: rclone, scp, disk USB…)
set -eu
umask 077  # sovgad yo gen done kliyan ak hash modpas: pèsonn lòt pa li yo

BACKUP_DIR="${BACKUP_DIR:-/backups}"
KEEP_DAILY="${BACKUP_KEEP_DAILY:-14}"
KEEP_WEEKLY="${BACKUP_KEEP_WEEKLY:-8}"
KEEP_MONTHLY="${BACKUP_KEEP_MONTHLY:-12}"
DB="${PGDATABASE:-mdmarket}"

log() { echo "$(date '+%Y-%m-%d %H:%M:%S') [backup] $*"; }

fail() {
  log "ECHÈK: $*"
  mkdir -p "$BACKUP_DIR"
  echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') $*" > "$BACKUP_DIR/last-error"
  chmod 644 "$BACKUP_DIR/last-error"  # API a li l pou montre l nan Paramèt / Journal
  rm -f "${TMP:-}"
  exit 1
}

# Kenbe sèlman N dènye fichye *.dump yon dosye (non yo klase nan lòd kwonolojik).
prune() {
  dir="$1"
  keep="$2"
  # shellcheck disable=SC2012
  ls -1 "$dir" 2>/dev/null | grep '\.dump$' | sort -r | tail -n "+$((keep + 1))" | while read -r old; do
    rm -f "$dir/$old" "$dir/$old.sha256"
    log "retire $dir/$old"
  done
}

mkdir -p "$BACKUP_DIR/daily" "$BACKUP_DIR/weekly" "$BACKUP_DIR/monthly"
STAMP="$(date +%Y%m%d-%H%M%S)"
NAME="$DB-$STAMP.dump"
TMP="$BACKUP_DIR/.$NAME.part"

log "kòmanse $DB → daily/$NAME"
pg_dump --format=custom --compress=6 --file="$TMP" "$DB" || fail "pg_dump"
# Yon fichye nou pa ka li pa yon sovgad: verifye tab kontni an anvan nou kenbe l.
pg_restore --list "$TMP" > /dev/null || fail "pg_restore --list (fichye a pa bon)"

mv "$TMP" "$BACKUP_DIR/daily/$NAME"
( cd "$BACKUP_DIR/daily" && sha256sum "$NAME" > "$NAME.sha256" )
SIZE="$(du -h "$BACKUP_DIR/daily/$NAME" | cut -f1)"

# Premye sovgad semèn nan (ISO) ak premye sovgad mwa a: yon lyen dur, pa yon dezyèm kopi.
WEEK="$DB-$(date +%GW%V).dump"
MONTH="$DB-$(date +%Y%m).dump"
for pair in "weekly/$WEEK" "monthly/$MONTH"; do
  if [ ! -e "$BACKUP_DIR/$pair" ]; then
    ln "$BACKUP_DIR/daily/$NAME" "$BACKUP_DIR/$pair" 2>/dev/null || cp "$BACKUP_DIR/daily/$NAME" "$BACKUP_DIR/$pair"
    ( cd "$BACKUP_DIR/$(dirname "$pair")" && sha256sum "$(basename "$pair")" > "$(basename "$pair").sha256" )
    log "kenbe tou nan $pair"
  fi
done

prune "$BACKUP_DIR/daily" "$KEEP_DAILY"
prune "$BACKUP_DIR/weekly" "$KEEP_WEEKLY"
prune "$BACKUP_DIR/monthly" "$KEEP_MONTHLY"

if [ -n "${BACKUP_HOOK:-}" ]; then
  log "hook: $BACKUP_HOOK"
  sh -c "$BACKUP_HOOK \"\$1\"" hook "$BACKUP_DIR/daily/$NAME" || fail "BACKUP_HOOK"
fi

echo "$(date -u '+%Y-%m-%dT%H:%M:%SZ') daily/$NAME $SIZE" > "$BACKUP_DIR/last-success"
chmod 644 "$BACKUP_DIR/last-success"
rm -f "$BACKUP_DIR/last-error"
log "fini: daily/$NAME ($SIZE)"
