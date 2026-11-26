#!/usr/bin/env bash
# MDhub — установка и обновление на VPS (Debian / Ubuntu), от root.
#
#   sudo bash install.sh                        вопросы по шагам; ответы сохраняются в /etc/mdhub/deploy.env
#   sudo bash install.sh --config deploy.env    ответы из своего файла (образец — deploy.env.example), спросит только недостающее
#   sudo bash install.sh --config deploy.env --yes    без вопросов: всё нужное — в файле
#   sudo bash install.sh --reconfigure          пройти вопросы заново (текущие ответы — по умолчанию)
#
# Повторный запуск безопасен: доставит недостающее, применит изменения из deploy.env и обновит код.
# Раскладка: <папка сайта>/app — код (клон git), .env — настройки и секреты MDhub, data — реестр проектов и служебное,
# projects — проекты, logs — журналы. Подробно — deploy/README.md.
set -Eeuo pipefail
trap 'echo; echo "Установщик остановился на строке $LINENO: $BASH_COMMAND" >&2' ERR
shopt -u patsub_replacement 2>/dev/null || true

DEPLOY_ENV=/etc/mdhub/deploy.env
DEFAULT_REPO=https://github.com/Uspex/mdhub.git
CONFIG=''
YES=0
RECONF=0
while [ $# -gt 0 ]; do
  case "$1" in
    --config) CONFIG="${2:?после --config нужен путь к файлу}"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --reconfigure) RECONF=1; shift ;;
    -h|--help) sed -n '2,11p' "${BASH_SOURCE[0]}" 2>/dev/null || true; exit 0 ;;
    *) echo "Неизвестный параметр: $1 (см. --help)"; exit 1 ;;
  esac
done

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
warn() { printf '\033[33m! %s\033[0m\n' "$*"; }
die() { printf '\033[31m✘ %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die 'Запускать от root: sudo bash install.sh'

# ---------- env-файлы: читаются как текст, не выполняются ----------
# env_get <файл> <ключ> — значение (KEY=value, KEY="value", KEY='value'; # после пробела — комментарий)
env_get() {
  [ -f "$1" ] || return 0
  sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=[[:space:]]*//p" "$1" | tail -n 1 |
    sed -E -e 's/^"(.*)"[[:space:]]*$/\1/' -e t -e "s/^'(.*)'[[:space:]]*$/\1/" -e t -e 's/[[:space:]]+#.*$//' -e 's/[[:space:]]+$//'
}
# в кавычки — если есть пробелы, # или кавычки
env_quote() { case "$1" in *[[:space:]#\"\']*) printf '"%s"' "$1" ;; *) printf '%s' "$1" ;; esac; }
# env_set <файл> <ключ> <значение> — заменить строку ключа (первую, остальные убрать) или дописать в конец
env_set() {
  local f="$1" line tmp
  line="$2=$(env_quote "$3")"
  tmp=$(mktemp)
  if [ -f "$f" ] && grep -qE "^[[:space:]]*$2[[:space:]]*=" "$f"; then
    K="$2" L="$line" awk 'BEGIN { re = "^[[:space:]]*" ENVIRON["K"] "[[:space:]]*=" } $0 ~ re { if (!done) { print ENVIRON["L"]; done = 1 } next } { print }' "$f" > "$tmp"
  else
    { [ -f "$f" ] && cat "$f"; printf '%s\n' "$line"; } > "$tmp"
  fi
  if [ -f "$f" ]; then cat "$tmp" > "$f"; else mv "$tmp" "$f"; fi
  rm -f "$tmp"
}

# ---------- вопросы (с терминала, даже если скрипт пришёл через pipe) ----------
CAN_ASK=0
if [ "$YES" = 0 ] && { : </dev/tty; } 2>/dev/null; then CAN_ASK=1; fi
trim() { printf '%s' "$1" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'; }
# ask <переменная> <вопрос> [по умолчанию] [проверка]
ask() {
  local __var="$1" q="$2" def="${3-}" check="${4-}" ans msg
  while true; do
    if [ -n "$def" ]; then printf '  %s [%s]: ' "$q" "$def" >/dev/tty; else printf '  %s: ' "$q" >/dev/tty; fi
    IFS= read -r ans </dev/tty || ans=''
    ans=$(trim "${ans:-$def}")
    if [ -n "$check" ] && ! msg=$("$check" "$ans"); then printf '    \033[31m✘ %s\033[0m\n' "$msg" >/dev/tty; continue; fi
    printf -v "$__var" '%s' "$ans"
    return 0
  done
}
# ask_yn <переменная> <вопрос> <1|0 по умолчанию> → 1 / 0
ask_yn() {
  local __var="$1" q="$2" def="$3" ans hint
  [ "$def" = 1 ] && hint='Y/n' || hint='y/N'
  while true; do
    printf '  %s [%s]: ' "$q" "$hint" >/dev/tty
    IFS= read -r ans </dev/tty || ans=''
    case "$(trim "$ans" | tr '[:upper:]' '[:lower:]')" in
      '') printf -v "$__var" '%s' "$def"; return 0 ;;
      y|yes|д|да) printf -v "$__var" 1; return 0 ;;
      n|no|н|нет) printf -v "$__var" 0; return 0 ;;
    esac
  done
}
# ask_secret <переменная> <вопрос> — без эха; пусто — пусто
ask_secret() {
  local __var="$1" q="$2" a b
  while true; do
    printf '  %s: ' "$q" >/dev/tty; IFS= read -rs a </dev/tty || a=''; printf '\n' >/dev/tty
    [ -z "$a" ] && { printf -v "$__var" ''; return 0; }
    if [ ${#a} -lt 8 ]; then printf '    \033[31m✘ не короче 8 символов\033[0m\n' >/dev/tty; continue; fi
    printf '  Ещё раз: ' >/dev/tty; IFS= read -rs b </dev/tty || b=''; printf '\n' >/dev/tty
    [ "$a" = "$b" ] && { printf -v "$__var" '%s' "$a"; return 0; }
    printf '    \033[31m✘ не совпали\033[0m\n' >/dev/tty
  done
}
# ask_choice <переменная> <вопрос> <по умолчанию> <значение> <описание> ...
ask_choice() {
  local __var="$1" q="$2" def="$3" ans i=1 n=0 vals=()
  shift 3
  printf '  %s\n' "$q" >/dev/tty
  while [ $# -ge 2 ]; do
    vals+=("$1")
    printf '    %d) %-12s %s%s\n' "$i" "$1" "$2" "$([ "$1" = "$def" ] && echo '  ← по умолчанию')" >/dev/tty
    i=$((i + 1)); shift 2
  done
  while true; do
    printf '  Номер или название [%s]: ' "$def" >/dev/tty
    IFS= read -r ans </dev/tty || ans=''
    ans=$(trim "${ans:-$def}")
    if [[ "$ans" =~ ^[0-9]+$ ]] && [ "$ans" -ge 1 ] && [ "$ans" -le ${#vals[@]} ]; then ans=${vals[$((ans - 1))]}; fi
    for n in "${vals[@]}"; do if [ "$n" = "$ans" ]; then printf -v "$__var" '%s' "$ans"; return 0; fi; done
  done
}

# ---------- проверки ответов ----------
DOMAIN_RE='^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$'
chk_domain() { [[ "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" =~ $DOMAIN_RE ]] || { echo 'нужен домен вида mdhub.example.com — без https:// и /'; return 1; }; }
chk_email() { [[ "$1" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo 'нужен адрес почты — на него Let'"'"'s Encrypt пишет об истечении сертификата'; return 1; }; }
chk_port() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1024 ] && [ "$1" -le 65535 ] || { echo 'порт от 1024 до 65535'; return 1; }; }
chk_repo() { [[ "$1" =~ ^(https://|ssh://|git@|file://|/) ]] || { echo 'адрес git: https://… или git@…:…'; return 1; }; }
chk_branch() { [[ "$1" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo 'имя ветки — латиница, цифры, . _ / -'; return 1; }; }
chk_path() { [[ "$1" =~ ^/[^[:space:]]+$ ]] && [ "$1" != / ] || { echo 'абсолютный путь без пробелов'; return 1; }; }
chk_num() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] || { echo 'целое число от 1'; return 1; }; }
chk_title() { [ -n "$1" ] || { echo 'название не может быть пустым'; return 1; }; }
chk_cron() { [ "$(printf '%s' "$1" | wc -w)" = 5 ] || { echo 'пять полей cron, например «15 4 * * *»'; return 1; }; }

# ---------- настройки установки ----------
SRC=''
if [ -n "$CONFIG" ]; then [ -f "$CONFIG" ] || die "Нет файла $CONFIG"; SRC="$CONFIG"
elif [ -f "$DEPLOY_ENV" ]; then SRC="$DEPLOY_ENV"
fi
cfg() { local v; v=$(env_get "$SRC" "$1"); printf '%s' "${v:-${2-}}"; }
DOMAIN=$(cfg MDHUB_DOMAIN | tr '[:upper:]' '[:lower:]')
HTTPS_MODE=$(cfg MDHUB_HTTPS letsencrypt)
LE_EMAIL=$(cfg MDHUB_LE_EMAIL)
CF_ONLY=$(cfg MDHUB_CLOUDFLARE_ONLY 1)
PORT=$(cfg MDHUB_PORT 34901)
REPO=$(cfg MDHUB_REPO "$DEFAULT_REPO")
BRANCH=$(cfg MDHUB_BRANCH master)
SITE=$(cfg MDHUB_SITE_DIR)
PROJECT_TITLE=$(cfg MDHUB_FIRST_PROJECT 'Заметки')
AUTO_UPDATE=$(cfg MDHUB_UPDATE_AUTO 1)
UPDATE_EVERY=$(cfg MDHUB_UPDATE_EVERY 5)
BACKUP_DIR=$(cfg MDHUB_BACKUP_DIR /var/backups/mdhub)
BACKUP_KEEP=$(cfg MDHUB_BACKUP_KEEP 14)
BACKUP_CRON=$(cfg MDHUB_BACKUP_CRON '15 4 * * *')
SSH_KEY=$(cfg MDHUB_GIT_SSH_KEY /root/.ssh/mdhub_deploy_key)
PASSWORD=''

is_ssh_repo() { [[ "$REPO" =~ ^(git@|ssh://) ]]; }

questions() {
  local total=8 n=0 site_def
  step() { n=$((n + 1)); printf '\n\033[1mШаг %d из %d. %s\033[0m\n' "$n" "$total" "$1" >/dev/tty; }
  step 'Домен'
  printf '  По нему открывается MDhub: вход, проекты, синхронизация. DNS-запись A/AAAA должна указывать на этот сервер.\n' >/dev/tty
  ask DOMAIN 'Домен' "$DOMAIN" chk_domain; DOMAIN=$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')

  step 'HTTPS'
  printf '  Вход в MDhub работает только по HTTPS (cookie сессии с флагом Secure).\n' >/dev/tty
  ask_choice HTTPS_MODE 'Кто делает HTTPS:' "$HTTPS_MODE" \
    letsencrypt 'сертификат Let'"'"'s Encrypt на этом сервере (certbot, продлевается сам)' \
    cloudflare  'Cloudflare перед сервером (оранжевое облако, SSL — Flexible); сервер — только порт 80' \
    proxy       'свой прокси перед MDhub; nginx не ставить, MDhub слушает 127.0.0.1:<порт>'
  if [ "$HTTPS_MODE" = letsencrypt ]; then
    ask LE_EMAIL 'Почта для Let'"'"'s Encrypt' "$LE_EMAIL" chk_email
  elif [ "$HTTPS_MODE" = cloudflare ]; then
    ask_yn CF_ONLY 'Пускать на порт 80 только адреса Cloudflare (рекомендуется)' "$CF_ONLY"
  fi

  step 'Порт MDhub'
  printf '  Внутренний: MDhub слушает 127.0.0.1:<порт>, снаружи его не видно.\n' >/dev/tty
  ask PORT 'Порт' "$PORT" chk_port

  step 'Код'
  ask REPO 'Репозиторий git' "$REPO" chk_repo
  ask BRANCH 'Ветка' "$BRANCH" chk_branch

  step 'Папка сайта'
  site_def=${SITE:-/var/www/$DOMAIN}
  ask SITE 'Папка' "$site_def" chk_path

  step 'Первый проект'
  if [ -f "$SITE/data/projects.json" ]; then
    printf '  Реестр проектов уже есть (%s) — пропускаю.\n' "$SITE/data/projects.json" >/dev/tty
  else
    printf '  Папка для документов: <папка сайта>/projects/<имя>. Другие проекты добавляются в самом MDhub.\n' >/dev/tty
    ask PROJECT_TITLE 'Название' "$PROJECT_TITLE" chk_title
  fi
  if [ ! -f "$SITE/.env" ]; then
    printf '\n  Пароль входа в MDhub (от 8 символов). Enter — сгенерировать случайный, он будет в итоге.\n' >/dev/tty
    ask_secret PASSWORD 'Пароль'
  fi

  step 'Обновления'
  printf '  Сервер сам смотрит ветку в git и ставит новые коммиты (с откатом, если новая версия не встала).\n' >/dev/tty
  ask_yn AUTO_UPDATE 'Ставить обновления автоматически' "$AUTO_UPDATE"
  ask UPDATE_EVERY 'Проверять ветку раз в N минут' "$UPDATE_EVERY" chk_num

  step 'Бэкап'
  printf '  Раз в сутки: проекты, data и .env (код не входит — он в git).\n' >/dev/tty
  ask BACKUP_DIR 'Папка бэкапов' "$BACKUP_DIR" chk_path
  ask BACKUP_KEEP 'Сколько архивов хранить' "$BACKUP_KEEP" chk_num
}

summary() {
  cat >/dev/tty <<EOF

$(printf '\033[1m%s\033[0m' 'Проверьте:')
  Домен                $DOMAIN
  HTTPS                $HTTPS_MODE$([ "$HTTPS_MODE" = letsencrypt ] && echo ", почта $LE_EMAIL")$([ "$HTTPS_MODE" = cloudflare ] && [ "$CF_ONLY" = 1 ] && echo ', только адреса Cloudflare')
  Порт MDhub           127.0.0.1:$PORT
  Код                  $REPO ($BRANCH)
  Папка сайта          $SITE
  Первый проект        $([ -f "$SITE/data/projects.json" ] && echo '— (реестр уже есть)' || echo "$PROJECT_TITLE")
  Пароль               $([ -f "$SITE/.env" ] && echo '— (.env уже есть, не меняется)' || { [ -n "$PASSWORD" ] && echo 'свой' || echo 'сгенерировать'; })
  Обновления           $([ "$AUTO_UPDATE" = 1 ] && echo 'автоматически' || echo 'только показывать'), раз в $UPDATE_EVERY мин
  Бэкап                $BACKUP_DIR, хранить $BACKUP_KEEP
EOF
}

need_ask=0
[ -z "$SRC" ] && need_ask=1
[ "$RECONF" = 1 ] && need_ask=1
if [ "$need_ask" = 1 ] && [ "$CAN_ASK" = 0 ]; then
  [ -n "$DOMAIN" ] || die "Нет терминала для вопросов и нет файла настроек. Запустите в терминале или: bash install.sh --config deploy.env --yes"
fi
if [ "$CAN_ASK" = 1 ]; then
  printf '\n\033[1mMDhub — установка на сервер\033[0m\n' >/dev/tty
  [ -n "$SRC" ] && printf 'Настройки: %s\n' "$SRC" >/dev/tty
  while true; do
    if [ "$need_ask" = 1 ]; then
      questions
    else
      # из файла — спросить только недостающее
      [ -n "$DOMAIN" ] || ask DOMAIN 'Домен редактора' '' chk_domain
      if [ "$HTTPS_MODE" = letsencrypt ] && [ -z "$LE_EMAIL" ]; then ask LE_EMAIL 'Почта для Let'"'"'s Encrypt' '' chk_email; fi
      SITE=${SITE:-/var/www/$DOMAIN}
    fi
    summary
    ask_yn OK 'Всё верно, ставить' 1
    [ "$OK" = 1 ] && break
    need_ask=1
  done
fi
SITE=${SITE:-/var/www/$DOMAIN}

# проверка итоговых значений (в том числе из файла)
for c in "chk_domain $DOMAIN" "chk_port $PORT" "chk_repo $REPO" "chk_branch $BRANCH" "chk_path $SITE" \
         "chk_num $UPDATE_EVERY" "chk_path $BACKUP_DIR" "chk_num $BACKUP_KEEP"; do
  # shellcheck disable=SC2086
  msg=$(set -- $c; "$1" "${2-}") || die "Настройка: ${c#* } — $msg"
done
chk_cron "$BACKUP_CRON" >/dev/null || die "MDHUB_BACKUP_CRON: нужно пять полей cron, а не «$BACKUP_CRON»"
case "$HTTPS_MODE" in letsencrypt|cloudflare|proxy) ;; *) die "MDHUB_HTTPS: letsencrypt, cloudflare или proxy, а не «$HTTPS_MODE»" ;; esac
[ "$HTTPS_MODE" != letsencrypt ] || chk_email "$LE_EMAIL" >/dev/null || die 'MDHUB_LE_EMAIL: нужна почта для Let'"'"'s Encrypt'
[ -n "$PROJECT_TITLE" ] || PROJECT_TITLE='Заметки'

APP="$SITE/app"
ENV="$SITE/.env"
LOGS="$SITE/logs"
HOSTS="$DOMAIN"

say "0. Настройки установки → $DEPLOY_ENV"
mkdir -p "$(dirname "$DEPLOY_ENV")" && chmod 700 "$(dirname "$DEPLOY_ENV")"
cat > "$DEPLOY_ENV.tmp" <<EOF
# Настройки установки MDhub (пишет deploy/install.sh; образец с пояснениями — deploy/deploy.env.example).
# Поменять что-то — правка этого файла и повторный запуск: sudo bash $APP/deploy/install.sh
# Секретов здесь нет: пароль и токены — в $ENV.
MDHUB_DOMAIN=$(env_quote "$DOMAIN")
MDHUB_HTTPS=$HTTPS_MODE
MDHUB_LE_EMAIL=$(env_quote "$LE_EMAIL")
MDHUB_CLOUDFLARE_ONLY=$CF_ONLY
MDHUB_PORT=$PORT
MDHUB_REPO=$(env_quote "$REPO")
MDHUB_BRANCH=$(env_quote "$BRANCH")
MDHUB_GIT_SSH_KEY=$(env_quote "$SSH_KEY")
MDHUB_SITE_DIR=$(env_quote "$SITE")
MDHUB_FIRST_PROJECT=$(env_quote "$PROJECT_TITLE")
MDHUB_UPDATE_AUTO=$AUTO_UPDATE
MDHUB_UPDATE_EVERY=$UPDATE_EVERY
MDHUB_BACKUP_DIR=$(env_quote "$BACKUP_DIR")
MDHUB_BACKUP_KEEP=$BACKUP_KEEP
MDHUB_BACKUP_CRON="$BACKUP_CRON"
EOF
chmod 600 "$DEPLOY_ENV.tmp" && mv "$DEPLOY_ENV.tmp" "$DEPLOY_ENV"
echo "Записан $DEPLOY_ENV"

say '1. Пакеты'
need=()
command -v git >/dev/null || need+=(git)
command -v curl >/dev/null || need+=(curl)
command -v supervisorctl >/dev/null || need+=(supervisor)
command -v runuser >/dev/null || need+=(util-linux)
if [ "$HTTPS_MODE" != proxy ]; then command -v nginx >/dev/null || need+=(nginx); fi
if [ "$HTTPS_MODE" = letsencrypt ]; then
  command -v certbot >/dev/null || need+=(certbot)
  dpkg -s python3-certbot-nginx >/dev/null 2>&1 || need+=(python3-certbot-nginx)
fi
if is_ssh_repo; then command -v ssh-keygen >/dev/null || need+=(openssh-client); fi
if [ ${#need[@]} -gt 0 ]; then
  echo "Ставлю: ${need[*]}"
  apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y "${need[@]}"
fi
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if [ "$(node_major)" -lt 20 ]; then
  echo 'Node.js нет или старше 20 — ставлю Node 22 (NodeSource)'
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi
NODE=$(command -v node)
echo "node $($NODE -v) ($NODE), $(git --version)"
systemctl enable --now supervisor >/dev/null 2>&1 || true

say "2. Пользователь mdhub и папка сайта $SITE"
id mdhub >/dev/null 2>&1 || useradd --system --home "$SITE" --shell /usr/sbin/nologin mdhub
# прежние установки держали проекты в docs/ — переносим в projects/ и правим пути в реестре
MIGRATED=0
if [ -d "$SITE/docs" ] && [ ! -e "$SITE/projects" ]; then
  supervisorctl stop mdhub >/dev/null 2>&1 || true
  mv "$SITE/docs" "$SITE/projects"
  if [ -f "$SITE/data/projects.json" ]; then sed -i "s|$SITE/docs/|$SITE/projects/|g" "$SITE/data/projects.json"; fi
  MIGRATED=1
  echo "Проекты перенесены: $SITE/docs → $SITE/projects."
fi
mkdir -p "$SITE/data" "$SITE/projects" "$LOGS"
chown root:mdhub "$SITE" && chmod 750 "$SITE"
chown -R mdhub:mdhub "$SITE/data" "$SITE/projects" "$LOGS"

say '3. Доступ к репозиторию'
export GIT_TERMINAL_PROMPT=0
unset GIT_SSH_COMMAND
if is_ssh_repo; then
  # приватный репозиторий по SSH: ключ только для чтения (deploy key)
  mkdir -p "$(dirname "$SSH_KEY")" && chmod 700 "$(dirname "$SSH_KEY")"
  if [ ! -f "$SSH_KEY" ]; then
    ssh-keygen -t ed25519 -N '' -C "mdhub-deploy@$(hostname)" -f "$SSH_KEY" -q
    echo "Создан ключ $SSH_KEY"
  fi
  export GIT_SSH_COMMAND="ssh -i $SSH_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes"
  until git ls-remote --exit-code --heads "$REPO" "$BRANCH" >/dev/null 2>&1; do
    echo
    echo "Нет доступа к $REPO (ветка $BRANCH). Добавьте ключ в репозиторий:"
    echo "  GitHub → репозиторий → Settings → Deploy keys → Add deploy key; «Allow write access» НЕ ставить."
    echo
    cat "$SSH_KEY.pub"
    echo
    [ "$CAN_ASK" = 1 ] || die 'Добавьте ключ и запустите установщик ещё раз.'
    read -r -p 'Добавили? Enter — проверить снова, Ctrl+C — выйти. ' _ </dev/tty
  done
else
  git ls-remote --exit-code --heads "$REPO" "$BRANCH" >/dev/null 2>&1 ||
    die "Нет ветки $BRANCH в $REPO (или репозиторий закрыт). Публичный — проверьте адрес; приватный — укажите адрес git@… (SSH с ключом)."
fi
echo "Доступ к $REPO ($BRANCH) есть."

say '4. Код'
FRESH=0
if [ -d "$APP/.git" ]; then
  if [ "$(git -C "$APP" remote get-url origin 2>/dev/null)" != "$REPO" ]; then
    git -C "$APP" remote set-url origin "$REPO"
    echo "Адрес репозитория в клоне сменён на $REPO."
  fi
  echo "Код уже стоит ($APP)."
else
  if [ -e "$APP" ]; then
    OLDAPP="$APP.archive-$(date +%d-%m-%Y-%H%M)"
    mv "$APP" "$OLDAPP"
    echo "Прежняя папка app (не клон git) отложена в $OLDAPP"
  fi
  git clone --quiet --branch "$BRANCH" "$REPO" "$APP"
  FRESH=1
fi
if is_ssh_repo; then
  # ключ — в настройки клона: ручной `git -C app pull` от root возьмёт его, а не ключ по умолчанию
  git -C "$APP" config core.sshCommand "ssh -i $SSH_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
else
  git -C "$APP" config --unset core.sshCommand 2>/dev/null || true
fi
if [ ! -d "$APP/node_modules" ]; then
  echo 'Библиотеки редактора: npm ci'
  (cd "$APP" && npm ci --ignore-scripts --omit=dev --no-audit --no-fund)
fi
"$NODE" "$APP/deploy/update.mjs" --stamp
chown -R root:root "$APP"
# уже стоял — сначала обновить код из ветки: шаблоны службы и nginx ниже берутся из app, они должны быть новой версии
if [ "$FRESH" = 0 ] && [ -f "$ENV" ]; then
  echo "Обновление из git ($BRANCH):"
  "$NODE" "$APP/deploy/update.mjs" --env "$ENV" --install ||
    die "Обновление не встало (MDhub оставлен на прежней версии) — подробности выше и в $SITE/data/update.json, $LOGS/update.log."
fi

say "5. Настройки MDhub → $ENV"
NEWENV=0
TOKEN=''
BEFORE=$( { cat "$ENV" 2>/dev/null || true; } | sha256sum)
if [ ! -f "$ENV" ]; then
  [ -n "$PASSWORD" ] || PASSWORD=$("$NODE" -e "console.log(require('crypto').randomBytes(12).toString('base64url'))")
  TOKEN=$("$NODE" -e "console.log(require('crypto').randomBytes(24).toString('base64url'))")
  cp "$APP/deploy/mdhub.env.example" "$ENV"
  env_set "$ENV" MDHUB_PASSWORD "$PASSWORD"
  env_set "$ENV" MDHUB_SYNC_TOKENS "pc:$TOKEN"
  NEWENV=1
fi
# то, что задаёт установка, — всегда по deploy.env; остальное (пароль, токены, свои строки) не трогаем
env_set "$ENV" MDHUB_MODE server
env_set "$ENV" MDHUB_LISTEN 127.0.0.1
env_set "$ENV" MDHUB_PORT "$PORT"
env_set "$ENV" MDHUB_HOSTS "$HOSTS"
# публичного домена (лендинг, демо) в MDhub больше нет — строку прежних установок убираем
sed -i '/^[[:space:]]*MDHUB_PUBLIC_HOST[[:space:]]*=/d' "$ENV"
env_set "$ENV" MDHUB_DATA data
env_set "$ENV" MDHUB_TRUST_PROXY 1
env_set "$ENV" MDHUB_UPDATE_BRANCH "$BRANCH"
env_set "$ENV" MDHUB_UPDATE_AUTO "$AUTO_UPDATE"
env_set "$ENV" MDHUB_UPDATE_EVERY "$UPDATE_EVERY"
if is_ssh_repo; then env_set "$ENV" MDHUB_GIT_SSH_KEY "$SSH_KEY"; fi
chown mdhub:mdhub "$ENV" && chmod 600 "$ENV"
ENVCHANGED=0
[ "$BEFORE" = "$(sha256sum < "$ENV")" ] || ENVCHANGED=1
if [ "$NEWENV" = 1 ]; then echo "Создан $ENV (пароль и токен — в итоге ниже)"
elif [ "$ENVCHANGED" = 1 ]; then echo "$ENV приведён к deploy.env (пароль и токены не тронуты)."
else echo "$ENV в порядке."; fi

if [ ! -f "$SITE/data/projects.json" ]; then
  SITE="$SITE" TITLE="$PROJECT_TITLE" "$NODE" --input-type=module -e "
    import fs from 'node:fs';
    import { slugify } from '$APP/public/js/shared/slug.js';
    const id = slugify(process.env.TITLE) || 'notes';
    const root = process.env.SITE + '/projects/' + id;
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(process.env.SITE + '/data/projects.json', JSON.stringify({ projects: [{ id, title: process.env.TITLE, root }] }, null, 2) + '\n');
    console.log('Создан проект «' + process.env.TITLE + '»: ' + root);
  "
  chown -R mdhub:mdhub "$SITE/data" "$SITE/projects"
fi

say '6. Служба (supervisor)'
CONF=/etc/supervisor/conf.d/mdhub.conf
CONFBEFORE=$( { cat "$CONF" 2>/dev/null || true; } | sha256sum)
sed -e "s|__SITE__|$SITE|g" -e "s|__NODE__|$NODE|g" "$APP/deploy/supervisor-mdhub.conf" > "$CONF"
supervisorctl reread >/dev/null
supervisorctl update >/dev/null
if [ "$FRESH" = 1 ] || [ "$ENVCHANGED" = 1 ] || [ "$MIGRATED" = 1 ] || [ "$CONFBEFORE" != "$(sha256sum < "$CONF")" ]; then
  supervisorctl restart mdhub >/dev/null || true
fi
supervisorctl status mdhub || true

NAMES="$DOMAIN"
if [ "$HTTPS_MODE" = proxy ]; then
  say '7. nginx — пропущен (свой прокси)'
  echo "Направьте свой прокси на http://127.0.0.1:$PORT: передавайте Host как есть, X-Forwarded-For — адрес клиента, снаружи — только https."
else
  say "7. nginx: $NAMES"
  if [ -d /etc/nginx/sites-available ]; then VHOST="/etc/nginx/sites-available/$DOMAIN"; else VHOST="/etc/nginx/conf.d/$DOMAIN.conf"; fi
  for old in /etc/nginx/sites-available/* /etc/nginx/conf.d/*.conf; do
    [ -f "$old" ] && [ "$old" != "$VHOST" ] || continue
    case "$old" in *.bak|*.mdhub-old) continue ;; esac
    if grep -qE 'mdhub-install.sh|managed-by: mdhub' "$old" && grep -qE "server_name[^;]*[[:space:]]$DOMAIN([[:space:]]|;)" "$old"; then
      rm -f "/etc/nginx/sites-enabled/${old##*/}"
      mv "$old" "$old.mdhub-old"
      warn "Прежний vhost $old (с $DOMAIN) отложен в $old.mdhub-old — теперь MDhub в $VHOST."
    fi
  done
  if [ "$HTTPS_MODE" = cloudflare ]; then PROTO=https; XFF='$http_cf_connecting_ip'; else PROTO='$scheme'; XFF='$remote_addr'; fi
  ALLOW=''
  ALLOW_FAIL=0
  if [ "$HTTPS_MODE" = cloudflare ] && [ "$CF_ONLY" = 1 ]; then
    if ips=$(curl -fsS --max-time 15 https://www.cloudflare.com/ips-v4 && echo && curl -fsS --max-time 15 https://www.cloudflare.com/ips-v6); then
      ALLOW="        # только Cloudflare (https://www.cloudflare.com/ips/); список обновляет повторный запуск install.sh"$'\n'
      while read -r ip; do if [ -n "$ip" ]; then ALLOW+="        allow $ip;"$'\n'; fi; done <<< "$ips"
      ALLOW+="        allow 127.0.0.1;"$'\n'"        deny all;"
    else
      ALLOW_FAIL=1
      warn 'Не скачать список адресов Cloudflare.'
    fi
  fi
  PARAMS=$(printf '%s|%s|%s|%s|%s|%s' "$NAMES" "$PORT" "$PROTO" "$XFF" "$ALLOW" "$(sha256sum < "$APP/deploy/nginx-mdhub.conf")" | sha256sum | cut -c1-16)
  tpl=$(cat "$APP/deploy/nginx-mdhub.conf")
  tpl=${tpl//__SERVER_NAMES__/$NAMES}
  tpl=${tpl//__PORT__/$PORT}
  tpl=${tpl//__PROTO__/$PROTO}
  tpl=${tpl//__XFF__/$XFF}
  tpl=${tpl//__PARAMS__/$PARAMS}
  tpl=${tpl//'# __ALLOW__'/$ALLOW}
  WROTE=0
  if [ ! -f "$VHOST" ]; then
    printf '%s\n' "$tpl" > "$VHOST"; WROTE=1; echo "Записан $VHOST"
  elif ! grep -qE 'mdhub-install.sh|managed-by: mdhub' "$VHOST"; then
    warn "$VHOST написан не установщиком — не трогаю. Образец: $APP/deploy/nginx-mdhub.conf (server_name $NAMES, порт $PORT)."
  elif grep -q "mdhub-params: $PARAMS" "$VHOST"; then
    echo "$VHOST в порядке."
  elif [ "$ALLOW_FAIL" = 1 ]; then
    warn "$VHOST не обновлён: без списка Cloudflare защита снялась бы. Запустите установщик позже."
  else
    cp "$VHOST" "$VHOST.bak"
    printf '%s\n' "$tpl" > "$VHOST"; WROTE=1; echo "Обновлён $VHOST (прежний — $VHOST.bak)"
  fi
  if [ -d /etc/nginx/sites-enabled ] && [ ! -e "/etc/nginx/sites-enabled/${VHOST##*/}" ]; then ln -s "$VHOST" "/etc/nginx/sites-enabled/${VHOST##*/}"; fi
  nginx -t && systemctl reload nginx
  if [ "$HTTPS_MODE" = letsencrypt ]; then
    if [ "$WROTE" = 1 ] || ! grep -q 'ssl_certificate' "$VHOST"; then
      echo "Сертификат Let's Encrypt: $NAMES"
      if certbot --nginx --non-interactive --agree-tos -m "$LE_EMAIL" --redirect --keep-until-expiring --cert-name "$DOMAIN" -d "$DOMAIN"; then
        nginx -t && systemctl reload nginx
      else
        warn "certbot не получил сертификат. Проверьте, что DNS $NAMES указывает на этот сервер и порт 80 открыт, затем запустите установщик ещё раз."
      fi
    else
      echo 'Сертификат уже подключён (продление — таймер certbot).'
    fi
  fi
fi

say '8. Расписание (cron)'
cat > /etc/cron.d/mdhub <<EOF
# MDhub (ставит deploy/install.sh): обновление из git — запуск каждую минуту, ветку смотрит раз в MDHUB_UPDATE_EVERY минут
# или сразу по «Проверить обновления»; бэкап — по MDHUB_BACKUP_CRON из $DEPLOY_ENV
* * * * * root $NODE $APP/deploy/update.mjs --env $ENV >> $LOGS/update.log 2>&1
$BACKUP_CRON root /bin/sh $APP/deploy/backup.sh >> $LOGS/backup.log 2>&1
EOF
chmod 644 /etc/cron.d/mdhub
echo '/etc/cron.d/mdhub записан.'

say '9. Проверка'
# read_version — «версия · сборка» из /api/config или пусто; via_front <host> <путь> — запрос так, как ходит браузер
read_version() { "$NODE" -e 'let s="";process.stdin.on("data",d=>s+=d).on("end",()=>{try{const j=JSON.parse(s);console.log(j.version+" · "+j.build)}catch{}})'; }
via_front() {
  case "$HTTPS_MODE" in
    letsencrypt) if grep -q ssl_certificate "$VHOST" 2>/dev/null; then curl -s --max-time 5 --resolve "$1:443:127.0.0.1" "https://$1$2"; else curl -s --max-time 5 -H "Host: $1" "http://127.0.0.1$2"; fi ;;
    cloudflare) curl -s --max-time 5 -H "Host: $1" "http://127.0.0.1$2" ;;
    proxy) curl -s --max-time 5 -H "Host: $1" "http://127.0.0.1:$PORT$2" ;;
  esac
}
VERSION=''
for _ in $(seq 1 20); do
  VERSION=$(via_front "$DOMAIN" /api/config | read_version || true)
  [ -n "$VERSION" ] && break
  sleep 1
done
if [ -z "$VERSION" ]; then
  DIRECT=$(curl -s --max-time 5 -H "Host: $DOMAIN" "http://127.0.0.1:$PORT/api/config" | read_version || true)
  if [ -n "$DIRECT" ]; then
    warn "MDhub $DIRECT работает (127.0.0.1:$PORT), но через nginx не отвечает: nginx -T | grep -n mdhub; tail /var/log/nginx/error.log"
  else
    die "MDhub не отвечает. Лог: tail -n 50 $LOGS/mdhub.log; служба: supervisorctl status mdhub"
  fi
  VERSION=$DIRECT
fi

say 'Готово'
echo "MDhub $VERSION — служба supervisor «mdhub», 127.0.0.1:$PORT."
echo "Вход:             https://$DOMAIN/login"
echo "Папка сайта:      $SITE (код — app, настройки — .env)"
echo "Настройки установки: $DEPLOY_ENV — правка и повторный запуск: sudo bash $APP/deploy/install.sh"
if [ "$NEWENV" = 1 ]; then
  echo
  echo "Пароль входа:  $PASSWORD   (меняется в $ENV, затем supervisorctl restart mdhub)"
  echo "Синхронизация с ПК — в .env MDhub на ПК:"
  echo "  MDHUB_SYNC_URL=https://$DOMAIN"
  echo "  MDHUB_SYNC_TOKEN=$TOKEN"
else
  echo "Пароль входа — MDHUB_PASSWORD в $ENV; синхронизация ПК — MDHUB_SYNC_URL=https://$DOMAIN и токен из MDHUB_SYNC_TOKENS."
fi
echo
if [ "$AUTO_UPDATE" = 1 ]; then echo "Обновления: пуш в $BRANCH → сервер поставит сам в течение $UPDATE_EVERY мин (или «Сервер» → «Проверить обновления»)."
else echo "Обновления: MDhub покажет «Доступна …»; поставить — node $APP/deploy/update.mjs --env $ENV --install."; fi
echo "Журналы: $LOGS/mdhub.log, $LOGS/update.log; бэкапы — $BACKUP_DIR."
