#!/usr/bin/env bash
# The zillsh installer: takes a fresh Ubuntu 24.04 server to a running zillsh.
#
#   curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash
#
# It asks how to install, then for a domain, a proxy and an email. Each question
# has a flag for unattended installs (--help). Running it again upgrades zillsh in
# place and keeps its settings and data (decision 0002, as amended).
set -euo pipefail

readonly DIR=/opt/zillsh
readonly LOG=/var/log/zillsh-install.log
readonly DEFAULT_REPO=https://github.com/herawais/zillsh.git
readonly WEB_PORT=3000

# Answers: from flags, from a previous run's .env, or from the questions.
mode='' domain='' proxy='' email='' repo='' ref=main yes=false
given=' ' # the flags given, as " --mode --domain … "
tty=false
address='' public_url='' have_cert=false

usage() {
  cat <<'EOF'
Usage: install.sh [options]    (as root)

  --mode docker|native   How to install. Docker is the default; without Docker
                         comes in a later release.
  --domain NAME          A domain that points to this server, for HTTPS.
                         Empty: http://<server address>:3000.
  --proxy nginx|caddy    With a domain: Nginx on this server with Let's Encrypt
                         through certbot (the default), or Caddy in Docker.
  --email ADDRESS        With Nginx: an email for Let's Encrypt (optional).
  --yes                  Take the defaults for anything not given, and don't ask.
  --repo URL             The git repository (https://github.com/herawais/zillsh.git).
  --ref NAME             The branch or tag (main).
  -h, --help             Show this help.

Running the installer again upgrades zillsh in place. It keeps /opt/zillsh/.env,
where the answers are saved, and zillsh's data.
EOF
}

say() { printf '%s\n' "$*"; }
step() { printf '\n==> %s\n' "$*"; }
warn() { printf '\nWarning: %s\n' "$*" >&2; }
die() {
  printf '\nError: %s\n' "$*" >&2
  exit 1
}
tell() { printf '%s\n' "$*" >/dev/tty; } # a question's text

# --- Arguments and host ------------------------------------------------------

parse_args() {
  while (($#)); do
    case $1 in
      --mode | --domain | --proxy | --email | --repo | --ref)
        (($# >= 2)) || die "$1 needs a value (see --help)."
        given+="$1 "
        case $1 in
          --mode) mode=$2 ;;
          --domain) domain=${2,,} ;;
          --proxy) proxy=$2 ;;
          --email) email=$2 ;;
          --repo) repo=$2 ;;
          --ref) ref=$2 ;;
        esac
        shift
        ;;
      -y | --yes) yes=true ;;
      -h | --help)
        usage
        exit 0
        ;;
      *) die "Unknown option: $1 (see --help)." ;;
    esac
    shift
  done
  case $mode in '' | docker | native) ;; *) die '--mode is docker or native.' ;; esac
  case $proxy in '' | nginx | caddy) ;; *) die '--proxy is nginx or caddy.' ;; esac
  [[ -z $domain ]] || valid_domain "$domain" || die "--domain: $domain is not a domain name."
  [[ -z $email || $email == ?*@?*.?* ]] || die "--email: $email is not an email address."
  [[ -n $ref ]] || die '--ref needs a branch or tag.'
}

flag() { [[ $given == *" $1 "* ]]; }

valid_domain() {
  [[ $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]
}

check_host() {
  local id='' version='' name='this system'
  if [[ -r /etc/os-release ]]; then
    # shellcheck source=/dev/null
    . /etc/os-release
    id=${ID:-} version=${VERSION_ID:-} name=${PRETTY_NAME:-$name}
  fi
  [[ $id == ubuntu && $version == 24.04 ]] ||
    die "zillsh installs on Ubuntu 24.04 only, and this is $name. Nothing was changed."
  ((EUID == 0)) || die 'Run the installer as root, with sudo. Nothing was changed.'
}

# The source address of the default route.
server_address() {
  local found
  found=$(ip -4 route get 1.1.1.1 2>/dev/null |
    awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }') || true
  [[ -n $found ]] || found=$(hostname -I 2>/dev/null | awk '{ print $1 }')
  [[ -n $found ]] || die "Could not find this server's address. Nothing was changed."
  printf '%s' "$found"
}

is_private() {
  local a b
  IFS=. read -r a b _ <<<"$1"
  ((a == 10 || a == 127 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) ||
    (a == 100 && b >= 64 && b <= 127) || (a == 169 && b == 254)))
}

# --- Questions -----------------------------------------------------------------

# ask VAR PROMPT DEFAULT: one line from the terminal. Its own variable has a
# name no caller uses, so it never hides the caller's VAR.
ask() {
  local _ask_line=''
  read -r -p "$2" _ask_line </dev/tty || true
  printf -v "$1" '%s' "${_ask_line:-$3}"
}

choose() { # choose VAR DEFAULT CHOICE…: a numbered menu; VAR gets the chosen word
  local var=$1 default=$2 reply
  shift 2
  while :; do
    ask reply "Choose [$default]: " "$default"
    if [[ $reply =~ ^[0-9]+$ ]] && ((reply >= 1 && reply <= $#)); then
      printf -v "$var" '%s' "${!reply}"
      return
    fi
    tell "Type a number from 1 to $#."
  done
}

ask_mode() {
  flag --mode && return
  mode=docker
  $tty && ! $yes || return 0
  tell ''
  tell 'How do you want to install zillsh?'
  tell '  1) With Docker (recommended)'
  tell '  2) Without Docker (coming in a later release)'
  choose mode 1 docker native
}

ask_domain() {
  flag --domain && return
  $tty && ! $yes || return 0
  tell ''
  tell "A domain that points to this server, for HTTPS. Leave empty to use http://$address:$WEB_PORT."
  while :; do
    ask domain 'Domain: ' ''
    domain=${domain,,}
    if [[ -z $domain ]] || valid_domain "$domain"; then return; fi
    tell 'That is not a domain name. For example: zill.example.com'
  done
}

ask_proxy() {
  flag --proxy && return
  proxy=nginx
  $tty && ! $yes || return 0
  tell ''
  tell "How should https://$domain be served?"
  tell "  1) Nginx on this server, with Let's Encrypt through certbot (recommended)"
  tell '  2) Caddy in Docker, with automatic HTTPS'
  choose proxy 1 nginx caddy
}

ask_email() {
  flag --email && return
  $tty && ! $yes || return 0
  tell ''
  tell "An email for Let's Encrypt, for certificate expiry notices. Leave empty to skip."
  while :; do
    ask email 'Email: ' ''
    if [[ -z $email || $email == ?*@?*.?* ]]; then return; fi
    tell 'That is not an email address.'
  done
}

confirm() {
  $tty && ! $yes || return 0
  local reply
  tell ''
  tell "zillsh will be installed with Docker, in $DIR:"
  tell "  Address:  $(planned_url)"
  if [[ $proxy == nginx ]]; then
    tell "  HTTPS:    Nginx on this server, with Let's Encrypt${email:+ ($email)}"
  elif [[ $proxy == caddy ]]; then
    tell '  HTTPS:    Caddy in Docker'
  fi
  tell "  Code:     ${repo:-$DEFAULT_REPO}, $ref"
  ask reply 'Continue? [Y/n] ' y
  case ${reply,,} in
    y | yes) ;;
    *)
      say 'Stopped. Nothing was changed.'
      exit 1
      ;;
  esac
}

planned_url() {
  if [[ -z $domain ]]; then printf 'http://%s:%s' "$address" "$WEB_PORT"; else printf 'https://%s' "$domain"; fi
}

# A later run keeps the answers saved in .env; flags that differ are ignored.
load_answers() {
  local saved_domain saved_proxy saved_email
  saved_domain=$(env_get ZILL_DOMAIN) saved_proxy=$(env_get ZILL_PROXY) saved_email=$(env_get ZILL_LETSENCRYPT_EMAIL)
  if { flag --domain && [[ $domain != "$saved_domain" ]]; } ||
    { flag --proxy && [[ $proxy != "$saved_proxy" ]]; } ||
    { flag --email && [[ $email != "$saved_email" ]]; }; then
    warn "--domain, --proxy and --email apply to the first install only. This one keeps the answers saved in $DIR/.env."
  fi
  domain=$saved_domain proxy=$saved_proxy email=$saved_email
  public_url=$(env_get ZILL_PUBLIC_URL)
}

# --- Checks before changing anything -------------------------------------------

check_domain() {
  local resolved
  resolved=$(getent ahostsv4 "$domain" 2>/dev/null | awk '{ print $1 }' | sort -u | paste -sd ' ' -) || true
  if [[ -z $resolved ]]; then
    warn "$domain does not resolve yet. Point it to this server ($address), or Let's Encrypt cannot issue a certificate."
  elif [[ " $resolved " != *" $address "* ]]; then
    warn "$domain resolves to $resolved, not to this server's address $address. Unless the server is behind NAT with that address, Let's Encrypt cannot issue a certificate."
  fi
}

# Ports 80 and 443 must be free, or held by the proxy that will use them.
check_ports() {
  local allowed name
  [[ $proxy == nginx ]] && allowed=nginx || allowed=docker-proxy
  for name in $(ss -Hltnp '( sport = :80 or sport = :443 )' 2>/dev/null |
    grep -o 'users:(("[^"]*"' | cut -d'"' -f2 | sort -u); do
    [[ $name == "$allowed" ]] ||
      die "Port 80 or 443 is in use by $name. Stop it, or install without a domain. Nothing was changed."
  done
}

# --- Installing ------------------------------------------------------------------

apt_updated=false
apt_install() { # the packages that are missing
  local missing=() package
  for package; do dpkg -s "$package" >/dev/null 2>&1 || missing+=("$package"); done
  ((${#missing[@]})) || return 0
  if ! $apt_updated; then
    apt_get update
    apt_updated=true
  fi
  apt_get install -y "${missing[@]}"
}
apt_get() {
  DEBIAN_FRONTEND=noninteractive apt-get -q -o DPkg::Lock::Timeout=600 "$@" >>"$LOG" 2>&1 ||
    die "apt-get $1 failed. The details are in $LOG."
}

compose_v2() { # the Compose plugin, v2 or later (not the old docker-compose)
  local version
  version=$(docker compose version --short 2>/dev/null) || return 1
  version=${version#v}
  [[ ${version%%.*} =~ ^[0-9]+$ ]] && ((${version%%.*} >= 2))
}

install_docker() {
  if command -v docker >/dev/null && compose_v2; then
    say "Docker and Compose $(docker compose version --short) are installed: keeping them."
  else
    step "Installing Docker from Docker's apt repository"
    apt_install ca-certificates curl
    install -m 0755 -d /etc/apt/keyrings
    curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
    chmod a+r /etc/apt/keyrings/docker.asc
    printf 'deb [arch=%s signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu %s stable\n' \
      "$(dpkg --print-architecture)" "$VERSION_CODENAME" >/etc/apt/sources.list.d/docker.list
    apt_get update
    if command -v docker >/dev/null; then
      apt_get install -y docker-compose-plugin # keeps the Docker that is there
    else
      apt_get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
    fi
  fi
  systemctl enable --now docker >>"$LOG" 2>&1 || true
  local i
  for ((i = 0; i < 30; i++)); do docker info >/dev/null 2>&1 && return; sleep 2; done
  die "Docker does not answer. See: systemctl status docker"
}

fetch_code() {
  if [[ -d $DIR/.git ]]; then
    step "Updating $DIR to $ref"
    git -C "$DIR" fetch --quiet "${repo:-$(git -C "$DIR" remote get-url origin)}" "$ref"
    git -C "$DIR" checkout --quiet --detach FETCH_HEAD ||
      die "Could not check out $ref in $DIR: undo your changes to its files (git -C $DIR status), then run the installer again."
  elif [[ -e $DIR && -n $(ls -A "$DIR") ]]; then
    die "$DIR exists but is not a zillsh checkout. Move it away, then run the installer again."
  else
    step "Fetching zillsh into $DIR"
    git clone --quiet --branch "$ref" "${repo:-$DEFAULT_REPO}" "$DIR"
  fi
}

env_get() { sed -n "s/^$1=//p" "$DIR/.env" | tail -n 1; }

# env_set KEY VALUE: replaces the line, or adds it. The file is rewritten only
# when it changes; values go through the environment, never the command line.
env_set() {
  local tmp
  tmp=$(mktemp "$DIR/.env.XXXXXX")
  KEY=$1 VALUE=$2 awk '
    index($0, ENVIRON["KEY"] "=") == 1 { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"] }' "$DIR/.env" >"$tmp"
  if cmp -s "$DIR/.env" "$tmp"; then
    rm -f "$tmp"
  else
    chmod 600 "$tmp"
    mv "$tmp" "$DIR/.env"
  fi
}

# The first run's .env: the generated secrets, the address and the answers.
write_env() {
  local tmp bind=127.0.0.1 profiles=''
  [[ -n $domain ]] || bind=0.0.0.0
  [[ $proxy == caddy ]] && profiles=caddy
  step "Writing $DIR/.env"
  tmp=$(mktemp "$DIR/.env.XXXXXX")
  {
    say '# zillsh settings, written by install.sh. Readable by root only.'
    say '# Back up ZILL_SECRET_KEY: without it, the secrets zillsh stores cannot be read.'
    printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'ZILL_SECRET_KEY=%s\n' "$(openssl rand -base64 32)"
    printf 'ZILL_PUBLIC_URL=%s\n' "$public_url"
    say "# The installer's answers, reused when it runs again."
    printf 'ZILL_DOMAIN=%s\nZILL_PROXY=%s\nZILL_LETSENCRYPT_EMAIL=%s\n' "$domain" "$proxy" "$email"
    printf 'ZILL_WEB_BIND=%s\nCOMPOSE_PROFILES=%s\n' "$bind" "$profiles"
  } >"$tmp"
  chown root:root "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$DIR/.env"
}

setup_nginx() {
  local site=/etc/nginx/sites-available/zillsh who output
  step "Setting up Nginx for $domain"
  apt_install nginx certbot python3-certbot-nginx
  # Written once: certbot adds its HTTPS settings to this file.
  if [[ ! -e $site ]]; then
    cat >"$site" <<EOF
# Written by the zillsh installer: $domain, forwarded to the dashboard.
server {
    listen 80;
    listen [::]:80;
    server_name $domain;

    location / {
        proxy_pass http://127.0.0.1:$WEB_PORT;
        proxy_http_version 1.1;
        proxy_set_header Host \$host;
        proxy_set_header X-Real-IP \$remote_addr;
        proxy_set_header X-Forwarded-For \$proxy_add_x_forwarded_for;
        proxy_set_header X-Forwarded-Proto \$scheme;
        proxy_set_header X-Forwarded-Host \$host;
        proxy_set_header Connection "";
        # Live updates are server-sent events: pass them on as they come.
        proxy_buffering off;
        proxy_cache off;
        proxy_read_timeout 1h;
    }
}
EOF
  fi
  ln -sf "$site" /etc/nginx/sites-enabled/zillsh
  nginx -t >>"$LOG" 2>&1 || die "Nginx refuses its configuration. See: nginx -t"
  systemctl enable --quiet nginx
  systemctl reload-or-restart nginx

  if [[ -e /etc/letsencrypt/live/$domain/fullchain.pem ]]; then
    have_cert=true
    return
  fi
  step "Getting a certificate for $domain from Let's Encrypt"
  if [[ -n $email ]]; then who=(-m "$email"); else who=(--register-unsafely-without-email); fi
  if output=$(certbot --nginx -d "$domain" --non-interactive --agree-tos --redirect "${who[@]}" 2>&1); then
    have_cert=true
  fi
  printf '%s\n' "$output" >>"$LOG"
  $have_cert || warn "Let's Encrypt gave no certificate for $domain. $(grep -m 1 -o 'Detail: .*' <<<"$output" || echo "See /var/log/letsencrypt/letsencrypt.log.")
zillsh is served over plain http://$domain for now. Once $domain points to this server and ports 80 and 443 are open, run the installer again to get the certificate."
}

compose() { (cd "$DIR" && docker compose -f compose.prod.yml "$@"); }

wait_for() { # TRIES CURL-ARGUMENTS…: an answer, trying every 2 seconds
  local i tries=$1
  shift
  for ((i = 0; i < tries; i++)); do
    curl -fsS -o /dev/null --max-time 5 "$@" 2>/dev/null && return 0
    sleep 2
  done
  return 1
}

box() {
  local line width=0 bar
  for line; do ((${#line} > width)) && width=${#line}; done
  bar=$(printf '%*s' $((width + 2)) '' | tr ' ' '-')
  printf '\n+%s+\n' "$bar"
  for line; do printf '| %-*s |\n' "$width" "$line"; done
  printf '+%s+\n' "$bar"
}

# --- Main --------------------------------------------------------------------------

main() {
  parse_args "$@"
  check_host
  # Under curl | bash the script is on stdin: questions are asked on the terminal.
  if { : </dev/tty; } 2>/dev/null; then tty=true; fi
  address=$(server_address)

  local first=true
  if [[ -f $DIR/.env ]]; then
    first=false
    if flag --mode && [[ $mode == native ]]; then mode=native; else mode=docker; fi
  else
    ask_mode
  fi
  if [[ $mode == native ]]; then
    say ''
    say 'Installing zillsh without Docker comes in a later release. This server stays unchanged.'
    say 'To install with Docker, run the installer again and choose Docker (or pass --mode docker).'
    exit 0
  fi

  if $first; then
    $tty || $yes || say 'No terminal to ask on: using the defaults, and the flags given.'
    ask_domain
    if [[ -n $domain ]]; then
      ask_proxy
      if [[ $proxy == nginx ]]; then ask_email; else email=''; fi
    else
      proxy='' email=''
    fi
  else
    load_answers
    say "Upgrading the zillsh in $DIR, with the answers saved in its .env."
  fi
  if [[ -n $domain ]]; then
    check_domain
    check_ports
  fi
  $first && confirm

  : >>"$LOG"
  trap 'status=$?; ((status == 0)) || printf "\nThe installer stopped. The details are in %s.\n" "$LOG" >&2' EXIT
  step 'Installing what zillsh needs'
  apt_install ca-certificates curl git openssl
  install_docker
  fetch_code

  if $first; then
    case $proxy in
      '') public_url="http://$address:$WEB_PORT" ;;
      caddy) public_url="https://$domain" ;;
      nginx) public_url="http://$domain" ;; # https once certbot has a certificate
    esac
    write_env
  fi
  if [[ $proxy == nginx ]]; then
    setup_nginx
    if $have_cert; then
      public_url="https://$domain"
      env_set ZILL_PUBLIC_URL "$public_url"
    fi
  fi

  if $first; then
    step 'Building and starting zillsh (the first time, this takes several minutes)'
  else
    step 'Building and starting zillsh'
  fi
  compose up -d --build --wait

  step "Waiting for $public_url"
  case $proxy in
    '') wait_for 60 "$public_url/login" || die "zillsh started, but $public_url does not answer. See: docker compose -f $DIR/compose.prod.yml ps" ;;
    nginx)
      wait_for 60 -H "Host: $domain" http://127.0.0.1/login ||
        die "zillsh started, but Nginx does not reach it. See: systemctl status nginx"
      ;;
    caddy)
      wait_for 15 --resolve "$domain:443:127.0.0.1" "https://$domain/login" ||
        warn "Caddy has no certificate for $domain yet. Once $domain points to this server and ports 80 and 443 are open, Caddy gets one on its own. See: docker compose -f $DIR/compose.prod.yml logs caddy"
      ;;
  esac

  local link status errors
  errors=$(mktemp)
  status=0
  link=$(compose exec -T api node dist/cli.js setup-token </dev/null 2>"$errors") || status=$?
  say ''
  say "zillsh is running at $public_url"
  if ((status == 0)); then
    box 'Open this link to create the first account. It works once, for 24 hours.' "$link"
  elif ! grep -q 'Setup is already done' "$errors"; then
    rm -f "$errors"
    die "Could not create the setup link. Try: docker compose -f $DIR/compose.prod.yml exec api node dist/cli.js setup-token"
  fi
  rm -f "$errors"

  if [[ -z $domain ]]; then
    is_private "$address" &&
      warn "$address is a private address: the server may be unreachable from outside its network."
    ((status == 0)) &&
      warn 'The setup link travels over plain HTTP. Use it on a network you trust, or run the installer with a domain.'
  fi
  say ''
  say "Settings and secrets: $DIR/.env, readable by root only. Back up ZILL_SECRET_KEY: without it, the secrets zillsh stores cannot be read."
  say "Run the installer again to upgrade. Log: $LOG"
}

main "$@"
