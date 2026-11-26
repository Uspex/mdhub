#!/usr/bin/env bash
# Remove MDhub from the server, as root. Settings — /etc/mdhub/deploy.env (written by install.sh).
#
#   sudo bash uninstall.sh            remove the service, nginx vhost and cron; the site folder (projects, data, .env) and backups stay
#   sudo bash uninstall.sh --purge    same + delete the site folder, /etc/mdhub, the mdhub user and the certificate
#                                     (asks for confirmation — type the domain; backups are not deleted)
set -Eeuo pipefail
DEPLOY_ENV=/etc/mdhub/deploy.env
PURGE=0
[ "${1-}" = --purge ] && PURGE=1
[ "$(id -u)" = 0 ] || { echo 'Run as root: sudo bash uninstall.sh'; exit 1; }
[ -f "$DEPLOY_ENV" ] || { echo "No $DEPLOY_ENV — MDhub was not installed with install.sh or has already been removed."; exit 1; }
get() { sed -n "s/^$1=//p" "$DEPLOY_ENV" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"; }
DOMAIN=$(get MDHUB_DOMAIN)
SITE=$(get MDHUB_SITE_DIR)
SITE=${SITE:-/var/www/$DOMAIN}
BACKUPS=$(get MDHUB_BACKUP_DIR)

if [ "$PURGE" = 1 ]; then
  echo "This will delete: $SITE (projects, data, .env), $DEPLOY_ENV, the mdhub user and the $DOMAIN certificate."
  echo "Backups in ${BACKUPS:-/var/backups/mdhub} will be kept."
  read -r -p "To confirm, type the domain ($DOMAIN): " ans </dev/tty
  [ "$ans" = "$DOMAIN" ] || { echo 'Does not match — nothing was deleted.'; exit 1; }
fi

echo '== service'
supervisorctl stop mdhub >/dev/null 2>&1 || true
rm -f /etc/supervisor/conf.d/mdhub.conf
supervisorctl reread >/dev/null 2>&1 || true
supervisorctl update >/dev/null 2>&1 || true

echo '== cron'
rm -f /etc/cron.d/mdhub

echo '== nginx'
for name in "$DOMAIN"; do
  for f in "/etc/nginx/sites-available/$name" "/etc/nginx/conf.d/$name.conf"; do
    if [ -f "$f" ] && grep -qE 'mdhub-install.sh|managed-by: mdhub' "$f"; then
      rm -f "/etc/nginx/sites-enabled/$name" "$f" "$f.bak"
      echo "removed $f"
    fi
  done
done
if command -v nginx >/dev/null; then nginx -t && systemctl reload nginx; fi

if [ "$PURGE" = 1 ]; then
  echo '== data'
  if command -v certbot >/dev/null; then certbot delete --non-interactive --cert-name "$DOMAIN" >/dev/null 2>&1 || true; fi
  rm -rf "$SITE"
  userdel mdhub 2>/dev/null || true
  rm -rf /etc/mdhub
  echo "MDhub removed. Backups — ${BACKUPS:-/var/backups/mdhub}."
else
  echo
  echo "MDhub uninstalled: the service, nginx vhost and cron are gone. $SITE and $DEPLOY_ENV are kept —"
  echo "reinstall: sudo bash $SITE/app/deploy/install.sh; delete everything: sudo bash uninstall.sh --purge"
fi
