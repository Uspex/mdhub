#!/bin/sh
# MDhub backup: projects, data (registry, session key, update state) and .env. Code is not backed up — it lives in git.
# Run as root via cron (/etc/cron.d/mdhub, installed by install.sh) or by hand: sh <site folder>/app/deploy/backup.sh
# Where and how many to keep — MDHUB_BACKUP_DIR and MDHUB_BACKUP_KEEP from /etc/mdhub/deploy.env (or the file in MDHUB_DEPLOY_ENV).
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
[ -n "$ITEMS" ] || { echo "Nothing to back up in $SITE"; exit 1; }
STAMP=$(date +%d-%m-%Y_%H%M)
# shellcheck disable=SC2086
tar -czf "$DST/mdhub_$STAMP.tar.gz" -C "$SITE" $ITEMS
chmod 600 "$DST/mdhub_$STAMP.tar.gz"
echo "$(date '+%d-%m-%Y %H:%M') $DST/mdhub_$STAMP.tar.gz"
# keep the latest $KEEP
ls -1t "$DST"/mdhub_*.tar.gz | tail -n +$((KEEP + 1)) | xargs -r rm -f
