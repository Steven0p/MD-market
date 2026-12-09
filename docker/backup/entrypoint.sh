#!/bin/sh
# Kontenè "backup": yon sovgad lè l demare (si BACKUP_ON_START=true), apre sa dapre BACKUP_CRON (crond busybox).
set -eu

SCHEDULE="${BACKUP_CRON:-30 2 * * *}"

# crond pa pase anviwònman kontenè a bay travay yo: ekri sa yo bezwen nan yon fichye prive.
umask 077
env | grep -E '^(PG[A-Z]+|BACKUP_[A-Z_]+|TZ)=' | sed "s/'/'\\\\''/g; s/=\\(.*\\)/='\\1'/; s/^/export /" > /etc/backup.env
echo "$SCHEDULE . /etc/backup.env && /bin/sh /opt/backup/backup.sh >> /proc/1/fd/1 2>> /proc/1/fd/2" > /etc/crontabs/root

echo "$(date '+%Y-%m-%d %H:%M:%S') [backup] orè: $SCHEDULE (TZ=${TZ:-UTC}), dosye: ${BACKUP_DIR:-/backups}"
if [ "${BACKUP_ON_START:-true}" = "true" ]; then
  # Tann baz la (depends_on healthy deja, men yon redemaraj ka pi rapid pase Postgres).
  until pg_isready -q; do sleep 2; done
  /bin/sh /opt/backup/backup.sh || true
fi
exec crond -f -l 8
