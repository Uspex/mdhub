#!/usr/bin/env bash
# Снять MDhub с сервера, от root. Настройки — /etc/mdhub/deploy.env (пишет install.sh).
#
#   sudo bash uninstall.sh            убрать службу, vhost nginx и cron; папка сайта (проекты, data, .env) и бэкапы остаются
#   sudo bash uninstall.sh --purge    то же + удалить папку сайта, /etc/mdhub, пользователя mdhub и сертификат
#                                     (спросит подтверждение — набрать домен; бэкапы не удаляются)
set -Eeuo pipefail
DEPLOY_ENV=/etc/mdhub/deploy.env
PURGE=0
[ "${1-}" = --purge ] && PURGE=1
[ "$(id -u)" = 0 ] || { echo 'Запускать от root: sudo bash uninstall.sh'; exit 1; }
[ -f "$DEPLOY_ENV" ] || { echo "Нет $DEPLOY_ENV — MDhub ставился не через install.sh или уже снят."; exit 1; }
get() { sed -n "s/^$1=//p" "$DEPLOY_ENV" | tail -n 1 | sed -e 's/^"\(.*\)"$/\1/' -e "s/^'\(.*\)'$/\1/"; }
DOMAIN=$(get MDHUB_DOMAIN)
SITE=$(get MDHUB_SITE_DIR)
SITE=${SITE:-/var/www/$DOMAIN}
BACKUPS=$(get MDHUB_BACKUP_DIR)

if [ "$PURGE" = 1 ]; then
  echo "Будут удалены: $SITE (проекты, data, .env), $DEPLOY_ENV, пользователь mdhub, сертификат $DOMAIN."
  echo "Бэкапы в ${BACKUPS:-/var/backups/mdhub} останутся."
  read -r -p "Для подтверждения наберите домен ($DOMAIN): " ans </dev/tty
  [ "$ans" = "$DOMAIN" ] || { echo 'Не совпало — ничего не удалено.'; exit 1; }
fi

echo '== служба'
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
      echo "удалён $f"
    fi
  done
done
if command -v nginx >/dev/null; then nginx -t && systemctl reload nginx; fi

if [ "$PURGE" = 1 ]; then
  echo '== данные'
  if command -v certbot >/dev/null; then certbot delete --non-interactive --cert-name "$DOMAIN" >/dev/null 2>&1 || true; fi
  rm -rf "$SITE"
  userdel mdhub 2>/dev/null || true
  rm -rf /etc/mdhub
  echo "MDhub удалён. Бэкапы — ${BACKUPS:-/var/backups/mdhub}."
else
  echo
  echo "MDhub снят: служба, nginx и cron убраны. Остались $SITE и $DEPLOY_ENV —"
  echo "поставить обратно: sudo bash $SITE/app/deploy/install.sh; удалить всё: sudo bash uninstall.sh --purge"
fi
