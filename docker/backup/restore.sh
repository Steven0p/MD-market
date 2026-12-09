#!/bin/sh
# Retabli yon sovgad MD Market. ATANSYON: sa ranplase tout done ki nan baz la.
#   1. Kanpe API a (docker compose stop api) pou pa gen kès k ap ekri pandan restorasyon an.
#   2. sh restore.sh /backups/daily/mdmarket-AAAAMMJJ-HHMMSS.dump        (mande konfimasyon)
#      sh restore.sh --yes <fichye>                                    (san kesyon, pou script)
#   3. Demare API a ankò. Kès yo ap resevwa done yo nan pwochen sync la.
# Tout restorasyon an fèt nan yon sèl tranzaksyon: si yon bagay rate, baz la rete jan l te ye a.
set -eu

YES=false
if [ "${1:-}" = "--yes" ]; then YES=true; shift; fi
FILE="${1:-}"
DB="${PGDATABASE:-mdmarket}"

[ -n "$FILE" ] || { echo "Itilizasyon: $0 [--yes] <fichye.dump>"; exit 2; }
[ -f "$FILE" ] || { echo "Fichye a pa egziste: $FILE"; exit 2; }

if [ -f "$FILE.sha256" ]; then
  ( cd "$(dirname "$FILE")" && sha256sum -c "$(basename "$FILE").sha256" ) || { echo "sha256 pa koresponn: fichye a domaje"; exit 1; }
fi
pg_restore --list "$FILE" > /dev/null || { echo "Fichye a pa yon sovgad pg_dump valab"; exit 1; }

if [ "$YES" != true ]; then
  echo "Sa pral RANPLASE tout done baz '$DB' sou ${PGHOST:-localhost} ak $(basename "$FILE")."
  printf 'Tape RETABLI pou kontinye: '
  read -r answer
  [ "$answer" = "RETABLI" ] || { echo "Anile."; exit 1; }
fi

# Cursor kès yo pa ka depase valè sa a: n ap mete vèsyon yo pi wo apre restorasyon an.
BEFORE="$(psql -X -At -d "$DB" -c "select last_value from sync_version_seq" 2>/dev/null || true)"
case "$BEFORE" in '' | *[!0-9]*) BEFORE=0 ;; esac

echo "$(date '+%Y-%m-%d %H:%M:%S') [restore] $FILE → $DB"
pg_restore --clean --if-exists --no-owner --role="${PGUSER:-mdmarket}" --single-transaction --exit-on-error \
  --dbname="$DB" "$FILE"

HERE="$(cd "$(dirname "$0")" && pwd)"
psql -X -q -d "$DB" -v before="$BEFORE" -f "$HERE/after-restore.sql" > /dev/null || {
  echo "ATANSYON: done yo retabli, men vèsyon sync yo pa chanje. Kouri $HERE/after-restore.sql (-v before=$BEFORE)."
  exit 1
}
echo "$(date '+%Y-%m-%d %H:%M:%S') [restore] fini; kès yo ap rechaje tout done yo nan pwochen sync la"
echo "Remak: sa kès yo te voye apre sovgad la pa sou sèvè a ankò (SPEC §11.1)."
