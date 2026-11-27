#!/usr/bin/env bash
# MDhub — install and update on a VPS (Debian / Ubuntu), as root.
#
#   sudo bash install.sh                        step-by-step questions; answers are saved to /etc/mdhub/deploy.env
#   sudo bash install.sh --config deploy.env    answers from your own file (sample — deploy.env.example), asks only what's missing
#   sudo bash install.sh --config deploy.env --yes    no questions: everything needed is in the file
#   sudo bash install.sh --reconfigure          go through the questions again (current answers are the defaults)
#
# Re-running is safe: installs what's missing, applies changes from deploy.env and updates the code.
# Layout: <site folder>/app — code (git clone), .env — MDhub settings and secrets, data — project registry and internal
# files, projects — projects, logs — logs. Details — docs/server.md (in Russian — docs/ru/server.md).
set -Eeuo pipefail
trap 'echo; echo "The installer stopped at line $LINENO: $BASH_COMMAND" >&2' ERR
shopt -u patsub_replacement 2>/dev/null || true

DEPLOY_ENV=/etc/mdhub/deploy.env
DEFAULT_REPO=https://github.com/Uspex/mdhub.git
CONFIG=''
YES=0
RECONF=0
while [ $# -gt 0 ]; do
  case "$1" in
    --config) CONFIG="${2:?--config needs a file path}"; shift 2 ;;
    --yes|-y) YES=1; shift ;;
    --reconfigure) RECONF=1; shift ;;
    -h|--help) sed -n '2,11p' "${BASH_SOURCE[0]}" 2>/dev/null || true; exit 0 ;;
    *) echo "Unknown option: $1 (see --help)"; exit 1 ;;
  esac
done

say() { printf '\n\033[1m== %s\033[0m\n' "$*"; }
warn() { printf '\033[33m! %s\033[0m\n' "$*"; }
die() { printf '\033[31m✘ %s\033[0m\n' "$*" >&2; exit 1; }
[ "$(id -u)" = 0 ] || die 'Run as root: sudo bash install.sh'

# ---------- env files: read as text, never executed ----------
# env_get <file> <key> — the value (KEY=value, KEY="value", KEY='value'; # after a space starts a comment)
env_get() {
  [ -f "$1" ] || return 0
  sed -n -E "s/^[[:space:]]*(export[[:space:]]+)?$2[[:space:]]*=[[:space:]]*//p" "$1" | tail -n 1 |
    sed -E -e 's/^"(.*)"[[:space:]]*$/\1/' -e t -e "s/^'(.*)'[[:space:]]*$/\1/" -e t -e 's/[[:space:]]+#.*$//' -e 's/[[:space:]]+$//'
}
# quote the value if it has spaces, # or quotes
env_quote() { case "$1" in *[[:space:]#\"\']*) printf '"%s"' "$1" ;; *) printf '%s' "$1" ;; esac; }
# env_set <file> <key> <value> — replace the key's line (the first one, drop the rest) or append it at the end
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

# ---------- questions (from the terminal, even if the script came through a pipe) ----------
CAN_ASK=0
if [ "$YES" = 0 ] && { : </dev/tty; } 2>/dev/null; then CAN_ASK=1; fi
trim() { printf '%s' "$1" | sed -e 's/^[[:space:]]*//' -e 's/[[:space:]]*$//'; }
# ask <variable> <question> [default] [validator]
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
# ask_yn <variable> <question> <default 1|0> → 1 / 0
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
# ask_secret <variable> <question> — no echo; empty input stays empty
ask_secret() {
  local __var="$1" q="$2" a b
  while true; do
    printf '  %s: ' "$q" >/dev/tty; IFS= read -rs a </dev/tty || a=''; printf '\n' >/dev/tty
    [ -z "$a" ] && { printf -v "$__var" ''; return 0; }
    if [ ${#a} -lt 8 ]; then printf '    \033[31m✘ at least 8 characters\033[0m\n' >/dev/tty; continue; fi
    printf '  Repeat: ' >/dev/tty; IFS= read -rs b </dev/tty || b=''; printf '\n' >/dev/tty
    [ "$a" = "$b" ] && { printf -v "$__var" '%s' "$a"; return 0; }
    printf '    \033[31m✘ passwords do not match\033[0m\n' >/dev/tty
  done
}
# ask_choice <variable> <question> <default> <value> <description> ...
ask_choice() {
  local __var="$1" q="$2" def="$3" ans i=1 n=0 vals=()
  shift 3
  printf '  %s\n' "$q" >/dev/tty
  while [ $# -ge 2 ]; do
    vals+=("$1")
    printf '    %d) %-12s %s%s\n' "$i" "$1" "$2" "$([ "$1" = "$def" ] && echo '  ← default')" >/dev/tty
    i=$((i + 1)); shift 2
  done
  while true; do
    printf '  Number or name [%s]: ' "$def" >/dev/tty
    IFS= read -r ans </dev/tty || ans=''
    ans=$(trim "${ans:-$def}")
    if [[ "$ans" =~ ^[0-9]+$ ]] && [ "$ans" -ge 1 ] && [ "$ans" -le ${#vals[@]} ]; then ans=${vals[$((ans - 1))]}; fi
    for n in "${vals[@]}"; do if [ "$n" = "$ans" ]; then printf -v "$__var" '%s' "$ans"; return 0; fi; done
  done
}

# ---------- answer validators ----------
DOMAIN_RE='^([a-z0-9]([a-z0-9-]*[a-z0-9])?\.)+[a-z][a-z0-9-]*[a-z0-9]$'
chk_domain() { [[ "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" =~ $DOMAIN_RE ]] || { echo 'a domain like mdhub.example.com — without https:// and /'; return 1; }; }
chk_email() { [[ "$1" =~ ^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$ ]] || { echo 'an email address — Let'"'"'s Encrypt sends certificate expiry notices there'; return 1; }; }
chk_port() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1024 ] && [ "$1" -le 65535 ] || { echo 'a port from 1024 to 65535'; return 1; }; }
chk_repo() { [[ "$1" =~ ^(https://|ssh://|git@|file://|/) ]] || { echo 'a git URL: https://… or git@…:…'; return 1; }; }
chk_branch() { [[ "$1" =~ ^[A-Za-z0-9._/-]+$ ]] || { echo 'a branch name: Latin letters, digits, . _ / -'; return 1; }; }
chk_path() { [[ "$1" =~ ^/[^[:space:]]+$ ]] && [ "$1" != / ] || { echo 'an absolute path without spaces'; return 1; }; }
chk_num() { [[ "$1" =~ ^[0-9]+$ ]] && [ "$1" -ge 1 ] || { echo 'a whole number, 1 or more'; return 1; }; }
chk_title() { [ -n "$1" ] || { echo 'the name cannot be empty'; return 1; }; }
chk_cron() { [ "$(printf '%s' "$1" | wc -w)" = 5 ] || { echo 'five cron fields, e.g. "15 4 * * *"'; return 1; }; }
chk_lang() { [[ "$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')" =~ ^(en|ru)$ ]] || { echo 'en or ru'; return 1; }; }

# ---------- installation settings ----------
SRC=''
if [ -n "$CONFIG" ]; then [ -f "$CONFIG" ] || die "No such file: $CONFIG"; SRC="$CONFIG"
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
PROJECT_TITLE=$(cfg MDHUB_FIRST_PROJECT 'Notes')
SERVER_LANG=$(cfg MDHUB_LANG en | tr '[:upper:]' '[:lower:]')
AUTO_UPDATE=$(cfg MDHUB_UPDATE_AUTO 1)
UPDATE_EVERY=$(cfg MDHUB_UPDATE_EVERY 5)
BACKUP_DIR=$(cfg MDHUB_BACKUP_DIR /var/backups/mdhub)
BACKUP_KEEP=$(cfg MDHUB_BACKUP_KEEP 14)
BACKUP_CRON=$(cfg MDHUB_BACKUP_CRON '15 4 * * *')
SSH_KEY=$(cfg MDHUB_GIT_SSH_KEY /root/.ssh/mdhub_deploy_key)
PASSWORD=''

is_ssh_repo() { [[ "$REPO" =~ ^(git@|ssh://) ]]; }

questions() {
  local total=9 n=0 site_def
  step() { n=$((n + 1)); printf '\n\033[1mStep %d of %d. %s\033[0m\n' "$n" "$total" "$1" >/dev/tty; }
  step 'Domain'
  printf '  MDhub opens at this domain: login, projects, sync. Its DNS A/AAAA record must point to this server.\n' >/dev/tty
  ask DOMAIN 'Domain' "$DOMAIN" chk_domain; DOMAIN=$(printf '%s' "$DOMAIN" | tr '[:upper:]' '[:lower:]')

  step 'HTTPS'
  printf '  MDhub login works over HTTPS only (the session cookie has the Secure flag).\n' >/dev/tty
  ask_choice HTTPS_MODE 'Who handles HTTPS:' "$HTTPS_MODE" \
    letsencrypt 'a Let'"'"'s Encrypt certificate on this server (certbot, renews itself)' \
    cloudflare  'Cloudflare in front of the server (orange cloud, SSL — Flexible); the server uses port 80 only' \
    proxy       'your own proxy in front of MDhub; no nginx, MDhub listens on 127.0.0.1:<port>'
  if [ "$HTTPS_MODE" = letsencrypt ]; then
    ask LE_EMAIL 'Email for Let'"'"'s Encrypt' "$LE_EMAIL" chk_email
  elif [ "$HTTPS_MODE" = cloudflare ]; then
    ask_yn CF_ONLY 'Allow only Cloudflare addresses on port 80 (recommended)' "$CF_ONLY"
  fi

  step 'MDhub port'
  printf '  Internal: MDhub listens on 127.0.0.1:<port> and is not reachable from outside.\n' >/dev/tty
  ask PORT 'Port' "$PORT" chk_port

  step 'Code'
  ask REPO 'Git repository' "$REPO" chk_repo
  ask BRANCH 'Branch' "$BRANCH" chk_branch

  step 'Site folder'
  site_def=${SITE:-/var/www/$DOMAIN}
  ask SITE 'Folder' "$site_def" chk_path

  step 'First project'
  if [ -f "$SITE/data/projects.json" ]; then
    printf '  The project registry already exists (%s) — skipping.\n' "$SITE/data/projects.json" >/dev/tty
  else
    printf '  Documents folder: <site folder>/projects/<name>. More projects can be added in MDhub itself.\n' >/dev/tty
    ask PROJECT_TITLE 'Name' "$PROJECT_TITLE" chk_title
  fi
  if [ ! -f "$SITE/.env" ]; then
    printf '\n  MDhub login password (at least 8 characters). Enter — generate a random one, shown at the end.\n' >/dev/tty
    ask_secret PASSWORD 'Password'
  fi

  step 'Server language'
  printf '  For texts that cannot follow the editor language: logs, update status, startup errors, command-line output.\n' >/dev/tty
  ask SERVER_LANG 'Server language for logs and status messages (en/ru)' "$SERVER_LANG" chk_lang
  SERVER_LANG=$(printf '%s' "$SERVER_LANG" | tr '[:upper:]' '[:lower:]')

  step 'Updates'
  printf '  The server watches the git branch and installs new commits itself (rolled back if the new version fails to start).\n' >/dev/tty
  ask_yn AUTO_UPDATE 'Install updates automatically' "$AUTO_UPDATE"
  ask UPDATE_EVERY 'Check the branch every N minutes' "$UPDATE_EVERY" chk_num

  step 'Backup'
  printf '  Once a day: projects, data and .env (code is not included — it lives in git).\n' >/dev/tty
  ask BACKUP_DIR 'Backup folder' "$BACKUP_DIR" chk_path
  ask BACKUP_KEEP 'Archives to keep' "$BACKUP_KEEP" chk_num
}

summary() {
  cat >/dev/tty <<EOF

$(printf '\033[1m%s\033[0m' 'Please check:')
  Domain               $DOMAIN
  HTTPS                $HTTPS_MODE$([ "$HTTPS_MODE" = letsencrypt ] && echo ", email $LE_EMAIL")$([ "$HTTPS_MODE" = cloudflare ] && [ "$CF_ONLY" = 1 ] && echo ', Cloudflare addresses only')
  MDhub port           127.0.0.1:$PORT
  Code                 $REPO ($BRANCH)
  Site folder          $SITE
  First project        $([ -f "$SITE/data/projects.json" ] && echo '— (registry already exists)' || echo "$PROJECT_TITLE")
  Password             $([ -f "$SITE/.env" ] && echo '— (.env already exists, unchanged)' || { [ -n "$PASSWORD" ] && echo 'your own' || echo 'generate'; })
  Server language      $SERVER_LANG
  Updates              $([ "$AUTO_UPDATE" = 1 ] && echo 'automatic' || echo 'notify only'), every $UPDATE_EVERY min
  Backup               $BACKUP_DIR, keep $BACKUP_KEEP
EOF
}

need_ask=0
[ -z "$SRC" ] && need_ask=1
[ "$RECONF" = 1 ] && need_ask=1
if [ "$need_ask" = 1 ] && [ "$CAN_ASK" = 0 ]; then
  [ -n "$DOMAIN" ] || die "No terminal for questions and no settings file. Run it in a terminal or: bash install.sh --config deploy.env --yes"
fi
if [ "$CAN_ASK" = 1 ]; then
  printf '\n\033[1mMDhub — server installation\033[0m\n' >/dev/tty
  [ -n "$SRC" ] && printf 'Settings: %s\n' "$SRC" >/dev/tty
  while true; do
    if [ "$need_ask" = 1 ]; then
      questions
    else
      # from a file — ask only for what's missing
      [ -n "$DOMAIN" ] || ask DOMAIN 'MDhub domain' '' chk_domain
      if [ "$HTTPS_MODE" = letsencrypt ] && [ -z "$LE_EMAIL" ]; then ask LE_EMAIL 'Email for Let'"'"'s Encrypt' '' chk_email; fi
      SITE=${SITE:-/var/www/$DOMAIN}
    fi
    summary
    ask_yn OK 'Looks right — install' 1
    [ "$OK" = 1 ] && break
    need_ask=1
  done
fi
SITE=${SITE:-/var/www/$DOMAIN}

# validate the final values (including those from the file)
for c in "chk_domain $DOMAIN" "chk_port $PORT" "chk_repo $REPO" "chk_branch $BRANCH" "chk_path $SITE" \
         "chk_num $UPDATE_EVERY" "chk_path $BACKUP_DIR" "chk_num $BACKUP_KEEP"; do
  # shellcheck disable=SC2086
  msg=$(set -- $c; "$1" "${2-}") || die "Setting ${c#* }: expected $msg"
done
chk_cron "$BACKUP_CRON" >/dev/null || die "MDHUB_BACKUP_CRON: expected five cron fields, got \"$BACKUP_CRON\""
case "$HTTPS_MODE" in letsencrypt|cloudflare|proxy) ;; *) die "MDHUB_HTTPS: expected letsencrypt, cloudflare or proxy, got \"$HTTPS_MODE\"" ;; esac
[ "$HTTPS_MODE" != letsencrypt ] || chk_email "$LE_EMAIL" >/dev/null || die 'MDHUB_LE_EMAIL: an email for Let'"'"'s Encrypt is required'
case "$SERVER_LANG" in en|ru) ;; *) die "MDHUB_LANG: expected en or ru, got \"$SERVER_LANG\"" ;; esac
[ -n "$PROJECT_TITLE" ] || PROJECT_TITLE='Notes'

APP="$SITE/app"
ENV="$SITE/.env"
LOGS="$SITE/logs"
HOSTS="$DOMAIN"

say "0. Installation settings → $DEPLOY_ENV"
mkdir -p "$(dirname "$DEPLOY_ENV")" && chmod 700 "$(dirname "$DEPLOY_ENV")"
cat > "$DEPLOY_ENV.tmp" <<EOF
# MDhub installation settings (written by deploy/install.sh; annotated sample — deploy/deploy.env.example).
# To change something — edit this file and run again: sudo bash $APP/deploy/install.sh
# No secrets here: the password and tokens are in $ENV.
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
MDHUB_LANG=$SERVER_LANG
MDHUB_UPDATE_AUTO=$AUTO_UPDATE
MDHUB_UPDATE_EVERY=$UPDATE_EVERY
MDHUB_BACKUP_DIR=$(env_quote "$BACKUP_DIR")
MDHUB_BACKUP_KEEP=$BACKUP_KEEP
MDHUB_BACKUP_CRON="$BACKUP_CRON"
EOF
chmod 600 "$DEPLOY_ENV.tmp" && mv "$DEPLOY_ENV.tmp" "$DEPLOY_ENV"
echo "Wrote $DEPLOY_ENV"

say '1. Packages'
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
  echo "Installing: ${need[*]}"
  apt-get update -q && DEBIAN_FRONTEND=noninteractive apt-get install -y "${need[@]}"
fi
node_major() { node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0; }
if [ "$(node_major)" -lt 20 ]; then
  echo 'Node.js is missing or older than 20 — installing Node 22 (NodeSource)'
  curl -fsSL https://deb.nodesource.com/setup_22.x | bash -
  DEBIAN_FRONTEND=noninteractive apt-get install -y nodejs
fi
NODE=$(command -v node)
echo "node $($NODE -v) ($NODE), $(git --version)"
systemctl enable --now supervisor >/dev/null 2>&1 || true

say "2. User mdhub and site folder $SITE"
id mdhub >/dev/null 2>&1 || useradd --system --home "$SITE" --shell /usr/sbin/nologin mdhub
# older installations kept projects in docs/ — move them to projects/ and fix the paths in the registry
MIGRATED=0
if [ -d "$SITE/docs" ] && [ ! -e "$SITE/projects" ]; then
  supervisorctl stop mdhub >/dev/null 2>&1 || true
  mv "$SITE/docs" "$SITE/projects"
  if [ -f "$SITE/data/projects.json" ]; then sed -i "s|$SITE/docs/|$SITE/projects/|g" "$SITE/data/projects.json"; fi
  MIGRATED=1
  echo "Projects moved: $SITE/docs → $SITE/projects."
fi
mkdir -p "$SITE/data" "$SITE/projects" "$LOGS"
chown root:mdhub "$SITE" && chmod 750 "$SITE"
chown -R mdhub:mdhub "$SITE/data" "$SITE/projects" "$LOGS"

say '3. Repository access'
export GIT_TERMINAL_PROMPT=0
unset GIT_SSH_COMMAND
if is_ssh_repo; then
  # private repository over SSH: a read-only key (deploy key)
  mkdir -p "$(dirname "$SSH_KEY")" && chmod 700 "$(dirname "$SSH_KEY")"
  if [ ! -f "$SSH_KEY" ]; then
    ssh-keygen -t ed25519 -N '' -C "mdhub-deploy@$(hostname)" -f "$SSH_KEY" -q
    echo "Created key $SSH_KEY"
  fi
  export GIT_SSH_COMMAND="ssh -i $SSH_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new -o BatchMode=yes"
  until git ls-remote --exit-code --heads "$REPO" "$BRANCH" >/dev/null 2>&1; do
    echo
    echo "No access to $REPO (branch $BRANCH). Add this key to the repository:"
    echo "  GitHub → repository → Settings → Deploy keys → Add deploy key; do NOT tick \"Allow write access\"."
    echo
    cat "$SSH_KEY.pub"
    echo
    [ "$CAN_ASK" = 1 ] || die 'Add the key and run the installer again.'
    read -r -p 'Added it? Enter — check again, Ctrl+C — quit. ' _ </dev/tty
  done
else
  git ls-remote --exit-code --heads "$REPO" "$BRANCH" >/dev/null 2>&1 ||
    die "No branch $BRANCH in $REPO (or the repository is private). Public — check the URL; private — use a git@… URL (SSH with a key)."
fi
echo "Access to $REPO ($BRANCH) is OK."

say '4. Code'
FRESH=0
if [ -d "$APP/.git" ]; then
  if [ "$(git -C "$APP" remote get-url origin 2>/dev/null)" != "$REPO" ]; then
    git -C "$APP" remote set-url origin "$REPO"
    echo "Repository URL in the clone changed to $REPO."
  fi
  echo "Code is already installed ($APP)."
else
  if [ -e "$APP" ]; then
    OLDAPP="$APP.archive-$(date +%d-%m-%Y-%H%M)"
    mv "$APP" "$OLDAPP"
    echo "The previous app folder (not a git clone) was moved to $OLDAPP"
  fi
  git clone --quiet --branch "$BRANCH" "$REPO" "$APP"
  FRESH=1
fi
if is_ssh_repo; then
  # put the key into the clone's config: a manual `git -C app pull` as root uses it instead of the default key
  git -C "$APP" config core.sshCommand "ssh -i $SSH_KEY -o IdentitiesOnly=yes -o StrictHostKeyChecking=accept-new"
else
  git -C "$APP" config --unset core.sshCommand 2>/dev/null || true
fi
if [ ! -d "$APP/node_modules" ]; then
  echo 'Editor libraries: npm ci'
  (cd "$APP" && npm ci --ignore-scripts --omit=dev --no-audit --no-fund)
fi
"$NODE" "$APP/deploy/update.mjs" --stamp
chown -R root:root "$APP"
# already installed — first update the code from the branch: the service and nginx templates below come from app and must be the new version
if [ "$FRESH" = 0 ] && [ -f "$ENV" ]; then
  echo "Updating from git ($BRANCH):"
  "$NODE" "$APP/deploy/update.mjs" --env "$ENV" --install ||
    die "The update failed (MDhub stays on the previous version) — see above and $SITE/data/update.json, $LOGS/update.log."
fi

say "5. MDhub settings → $ENV"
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
# what the installation controls always follows deploy.env; the rest (password, tokens, custom lines) is left alone
env_set "$ENV" MDHUB_MODE server
env_set "$ENV" MDHUB_LISTEN 127.0.0.1
env_set "$ENV" MDHUB_PORT "$PORT"
env_set "$ENV" MDHUB_HOSTS "$HOSTS"
# MDhub no longer has a public domain (landing, demo) — remove the line left by older installations
sed -i '/^[[:space:]]*MDHUB_PUBLIC_HOST[[:space:]]*=/d' "$ENV"
env_set "$ENV" MDHUB_DATA data
env_set "$ENV" MDHUB_PROJECTS_DIR projects
env_set "$ENV" MDHUB_TRUST_PROXY 1
env_set "$ENV" MDHUB_LANG "$SERVER_LANG"
env_set "$ENV" MDHUB_UPDATE_BRANCH "$BRANCH"
env_set "$ENV" MDHUB_UPDATE_AUTO "$AUTO_UPDATE"
env_set "$ENV" MDHUB_UPDATE_EVERY "$UPDATE_EVERY"
if is_ssh_repo; then env_set "$ENV" MDHUB_GIT_SSH_KEY "$SSH_KEY"; fi
chown mdhub:mdhub "$ENV" && chmod 600 "$ENV"
ENVCHANGED=0
[ "$BEFORE" = "$(sha256sum < "$ENV")" ] || ENVCHANGED=1
if [ "$NEWENV" = 1 ]; then echo "Created $ENV (password and token are in the report below)"
elif [ "$ENVCHANGED" = 1 ]; then echo "$ENV brought in line with deploy.env (password and tokens untouched)."
else echo "$ENV is up to date."; fi

if [ ! -f "$SITE/data/projects.json" ]; then
  SITE="$SITE" TITLE="$PROJECT_TITLE" "$NODE" --input-type=module -e "
    import fs from 'node:fs';
    import { slugify } from '$APP/public/js/shared/slug.js';
    const id = slugify(process.env.TITLE) || 'notes';
    const root = process.env.SITE + '/projects/' + id;
    fs.mkdirSync(root, { recursive: true });
    fs.writeFileSync(process.env.SITE + '/data/projects.json', JSON.stringify({ projects: [{ id, title: process.env.TITLE, root }] }, null, 2) + '\n');
    console.log('Created project \"' + process.env.TITLE + '\": ' + root);
  "
  chown -R mdhub:mdhub "$SITE/data" "$SITE/projects"
fi

say '6. Service (supervisor)'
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
  say '7. nginx — skipped (your own proxy)'
  echo "Point your proxy at http://127.0.0.1:$PORT: pass Host as is, X-Forwarded-For — the client address, https only from outside."
else
  say "7. nginx: $NAMES"
  if [ -d /etc/nginx/sites-available ]; then VHOST="/etc/nginx/sites-available/$DOMAIN"; else VHOST="/etc/nginx/conf.d/$DOMAIN.conf"; fi
  for old in /etc/nginx/sites-available/* /etc/nginx/conf.d/*.conf; do
    [ -f "$old" ] && [ "$old" != "$VHOST" ] || continue
    case "$old" in *.bak|*.mdhub-old) continue ;; esac
    if grep -qE 'mdhub-install.sh|managed-by: mdhub' "$old" && grep -qE "server_name[^;]*[[:space:]]$DOMAIN([[:space:]]|;)" "$old"; then
      rm -f "/etc/nginx/sites-enabled/${old##*/}"
      mv "$old" "$old.mdhub-old"
      warn "The previous vhost $old (with $DOMAIN) was moved to $old.mdhub-old — MDhub is now in $VHOST."
    fi
  done
  if [ "$HTTPS_MODE" = cloudflare ]; then PROTO=https; XFF='$http_cf_connecting_ip'; else PROTO='$scheme'; XFF='$remote_addr'; fi
  ALLOW=''
  ALLOW_FAIL=0
  if [ "$HTTPS_MODE" = cloudflare ] && [ "$CF_ONLY" = 1 ]; then
    if ips=$(curl -fsS --max-time 15 https://www.cloudflare.com/ips-v4 && echo && curl -fsS --max-time 15 https://www.cloudflare.com/ips-v6); then
      ALLOW="        # Cloudflare only (https://www.cloudflare.com/ips/); re-running install.sh refreshes the list"$'\n'
      while read -r ip; do if [ -n "$ip" ]; then ALLOW+="        allow $ip;"$'\n'; fi; done <<< "$ips"
      ALLOW+="        allow 127.0.0.1;"$'\n'"        deny all;"
    else
      ALLOW_FAIL=1
      warn 'Could not download the Cloudflare address list.'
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
    printf '%s\n' "$tpl" > "$VHOST"; WROTE=1; echo "Wrote $VHOST"
  elif ! grep -qE 'mdhub-install.sh|managed-by: mdhub' "$VHOST"; then
    warn "$VHOST was not written by the installer — leaving it alone. Template: $APP/deploy/nginx-mdhub.conf (server_name $NAMES, port $PORT)."
  elif grep -q "mdhub-params: $PARAMS" "$VHOST"; then
    echo "$VHOST is up to date."
  elif [ "$ALLOW_FAIL" = 1 ]; then
    warn "$VHOST not updated: without the Cloudflare list the restriction would be lost. Run the installer again later."
  else
    cp "$VHOST" "$VHOST.bak"
    printf '%s\n' "$tpl" > "$VHOST"; WROTE=1; echo "Updated $VHOST (previous one — $VHOST.bak)"
  fi
  if [ -d /etc/nginx/sites-enabled ] && [ ! -e "/etc/nginx/sites-enabled/${VHOST##*/}" ]; then ln -s "$VHOST" "/etc/nginx/sites-enabled/${VHOST##*/}"; fi
  nginx -t && systemctl reload nginx
  if [ "$HTTPS_MODE" = letsencrypt ]; then
    if [ "$WROTE" = 1 ] || ! grep -q 'ssl_certificate' "$VHOST"; then
      echo "Let's Encrypt certificate: $NAMES"
      if certbot --nginx --non-interactive --agree-tos -m "$LE_EMAIL" --redirect --keep-until-expiring --cert-name "$DOMAIN" -d "$DOMAIN"; then
        nginx -t && systemctl reload nginx
      else
        warn "certbot did not get a certificate. Check that DNS for $NAMES points to this server and port 80 is open, then run the installer again."
      fi
    else
      echo 'The certificate is already in place (renewed by the certbot timer).'
    fi
  fi
fi

say '8. Schedule (cron)'
cat > /etc/cron.d/mdhub <<EOF
# MDhub (installed by deploy/install.sh): update from git — runs every minute, checks the branch once every
# MDHUB_UPDATE_EVERY minutes or right away on "Check for updates"; backup — per MDHUB_BACKUP_CRON from $DEPLOY_ENV
* * * * * root $NODE $APP/deploy/update.mjs --env $ENV >> $LOGS/update.log 2>&1
$BACKUP_CRON root /bin/sh $APP/deploy/backup.sh >> $LOGS/backup.log 2>&1
EOF
chmod 644 /etc/cron.d/mdhub
echo 'Wrote /etc/cron.d/mdhub.'

say '9. Check'
# read_version — "version · build" from /api/config or empty; via_front <host> <path> — a request the way a browser makes it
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
    warn "MDhub $DIRECT is running (127.0.0.1:$PORT) but does not respond through nginx: nginx -T | grep -n mdhub; tail /var/log/nginx/error.log"
  else
    die "MDhub is not responding. Log: tail -n 50 $LOGS/mdhub.log; service: supervisorctl status mdhub"
  fi
  VERSION=$DIRECT
fi

say 'Done'
echo "MDhub $VERSION — supervisor service \"mdhub\", 127.0.0.1:$PORT."
echo "Login:                  https://$DOMAIN/login"
echo "Site folder:            $SITE (code — app, settings — .env)"
echo "Installation settings:  $DEPLOY_ENV — to change, edit and run again: sudo bash $APP/deploy/install.sh"
if [ "$NEWENV" = 1 ]; then
  echo
  echo "Login password:  $PASSWORD   (change it in $ENV, then supervisorctl restart mdhub)"
  echo "Sync with a PC — add to the MDhub .env on the PC:"
  echo "  MDHUB_SYNC_URL=https://$DOMAIN"
  echo "  MDHUB_SYNC_TOKEN=$TOKEN"
else
  echo "Login password — MDHUB_PASSWORD in $ENV; PC sync — MDHUB_SYNC_URL=https://$DOMAIN and a token from MDHUB_SYNC_TOKENS."
fi
echo
if [ "$AUTO_UPDATE" = 1 ]; then echo "Updates: push to $BRANCH → the server installs it within $UPDATE_EVERY min (or \"Server\" → \"Check for updates\")."
else echo "Updates: MDhub shows \"Available …\"; to install — node $APP/deploy/update.mjs --env $ENV --install."; fi
echo "Logs: $LOGS/mdhub.log, $LOGS/update.log; backups — $BACKUP_DIR."
