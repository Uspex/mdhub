#!/bin/sh
# Бэкап MDhub: проекты, data (реестр, ключ сессий, состояние обновлений) и .env. Код в бэкап не входит — он в git.
# Запуск — от root по cron (/etc/cron.d/mdhub, ставит install.sh) или вручную: sh <папка сайта>/app/deploy/backup.sh
# Куда и сколько хранить — MDHUB_BACKUP_DIR и MDHUB_BACKUP_KEEP из /etc/mdhub/deploy.env (или файла в MDHUB_DEPLOY_ENV).
set -eu
SITE=$(cd "$(dirname "$0")/../.." && pwd)
CONF=${MDHUB_DEPLOY_ENV:-/etc/mdhub/deploy.env}
get() {
  [ -r "$CONF" ] || return 0
  sed -n "s/^$1=//p" "$CONF" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"
}
DST=$(get MDHUB_BACKUP_DIR); DST=${DST:-/var/backups/mdhub}
KEEP=$(get MDHUB_BACKUP_KEEP); KEEP=${KEEP:-14}
mkdir -p "$DST"
chmod 700 "$DST"
ITEMS=''
for i in projects data .env; do if [ -e "$SITE/$i" ]; then ITEMS="$ITEMS $i"; fi; done
[ -n "$ITEMS" ] || { echo "Нечего сохранять в $SITE"; exit 1; }
STAMP=$(date +%d-%m-%Y_%H%M)
# shellcheck disable=SC2086
tar -czf "$DST/mdhub_$STAMP.tar.gz" -C "$SITE" $ITEMS
chmod 600 "$DST/mdhub_$STAMP.tar.gz"
echo "$(date '+%d-%m-%Y %H:%M') $DST/mdhub_$STAMP.tar.gz"
# оставить последние $KEEP
ls -1t "$DST"/mdhub_*.tar.gz | tail -n +$((KEEP + 1)) | xargs -r rm -f
