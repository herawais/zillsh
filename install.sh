#!/usr/bin/env bash
# The Zillsh installer: takes a fresh Ubuntu 24.04 or 26.04 server to a running Zillsh.
#
#   curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash
#
# It asks how to install, then for a domain (or else the address people use), a
# proxy, an email, and whether a team may add this server in the dashboard.
# Each question has a flag for unattended installs (--help). Running it again
# upgrades Zillsh in place and keeps its settings and data; it can also change
# them (decision 0002, as amended).
#
# Its one request outside the install: when the server's own address is private,
# it asks https://checkip.amazonaws.com for the public one. ZILLSH_TEST_LOOKUP_URL
# replaces that URL, for the installer test only (infra/docker/installer-test.sh).
set -euo pipefail

readonly DIR=/opt/zillsh
readonly LOG=/var/log/zillsh-install.log
readonly DEFAULT_REPO=https://github.com/herawais/zillsh.git
readonly WEB_PORT=3000
readonly LOOKUP_URL=${ZILLSH_TEST_LOOKUP_URL:-https://checkip.amazonaws.com}
# "This server": the comment that marks Zillsh's line in root's authorized_keys.
readonly THIS_SERVER_MARK=zillsh-this-server

# Settings: from flags, from a previous run's .env, or from the questions.
mode='' domain='' proxy='' email='' address='' this_server='' repo='' ref=main yes=false
given=' ' # the flags given, as " --mode --domain … "
tty=false
public_url='' have_cert=false
address_source='' # flag, route, lookup, lookup-failed, typed or saved
# A later run's saved settings, before any change.
saved_domain='' saved_proxy='' saved_email='' saved_address='' saved_this_server=no

usage() {
  cat <<'EOF'
Usage: install.sh [options]    (as root)

  --mode docker|native   How to install. Docker is the default; without Docker
                         comes in a later release.
  --domain NAME          A domain that points to this server, for HTTPS.
  --address ADDRESS      Without a domain: the IP address or host name people use
                         to reach this server. By default, the server's own
                         address; if that is private, the public one that
                         checkip.amazonaws.com sees.
  --proxy nginx|caddy    With a domain: Nginx on this server with Let's Encrypt
                         through certbot (the default), or Caddy in Docker.
  --email ADDRESS        With Nginx: an email for Let's Encrypt (optional).
  --this-server          Let a team add this server in the dashboard, so its
                         Odoo instances run here, beside Zillsh (the default).
                         Not with Caddy, nor when root can't log in over SSH.
  --no-this-server       Don't, or stop it on a later run.
  --yes                  Take the defaults, or the saved settings, for anything
                         not given, and don't ask.
  --repo URL             The git repository (https://github.com/herawais/zillsh.git).
  --ref NAME             The branch or tag (main).
  -h, --help             Show this help.

Running the installer again upgrades Zillsh in place. It keeps /opt/zillsh/.env,
where the settings are saved, and Zillsh's data. To change the settings, pass
them as flags, or answer "y" when it asks.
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
      --mode | --domain | --address | --proxy | --email | --repo | --ref)
        (($# >= 2)) || die "$1 needs a value (see --help)."
        given+="$1 "
        case $1 in
          --mode) mode=$2 ;;
          --domain) domain=${2,,} ;;
          --address) address=${2,,} ;;
          --proxy) proxy=$2 ;;
          --email) email=$2 ;;
          --repo) repo=$2 ;;
          --ref) ref=$2 ;;
        esac
        shift
        ;;
      --this-server | --no-this-server)
        given+='--this-server '
        if [[ $1 == --this-server ]]; then this_server=yes; else this_server=no; fi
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
  if flag --address; then valid_address "$address" || die "--address: $address is not an IP address or host name."; fi
  [[ -z $email || $email == ?*@?*.?* ]] || die "--email: $email is not an email address."
  [[ -n $ref ]] || die '--ref needs a branch or tag.'
}

flag() { [[ $given == *" $1 "* ]]; }
# Whether any setting was given as a flag, rather than only how to run.
setting_flags() { flag --domain || flag --address || flag --proxy || flag --email || flag --this-server; }

valid_domain() {
  [[ $1 =~ ^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$ ]]
}

valid_ipv4() {
  local octets octet
  [[ $1 =~ ^[0-9]{1,3}(\.[0-9]{1,3}){3}$ ]] || return 1
  IFS=. read -ra octets <<<"$1"
  for octet in "${octets[@]}"; do ((10#$octet <= 255)) || return 1; done
}

valid_address() { valid_ipv4 "$1" || valid_domain "$1"; }

check_host() {
  local id='' version='' name='this system'
  if [[ -r /etc/os-release ]]; then
    # shellcheck source=/dev/null
    . /etc/os-release
    id=${ID:-} version=${VERSION_ID:-} name=${PRETTY_NAME:-$name}
  fi
  [[ $id == ubuntu && ($version == 24.04 || $version == 26.04) ]] ||
    die "Zillsh installs on Ubuntu 24.04 and 26.04 only, and this is $name. Nothing was changed."
  ((EUID == 0)) || die 'Run the installer as root, with sudo. Nothing was changed.'
}

# The source address of the default route.
route_address() {
  local found
  found=$(ip -4 route get 1.1.1.1 2>/dev/null |
    awk '{ for (i = 1; i < NF; i++) if ($i == "src") { print $(i + 1); exit } }') || true
  [[ -n $found ]] || found=$(hostname -I 2>/dev/null | awk '{ print $1 }')
  [[ -n $found ]] || die "Could not find this server's address. Nothing was changed."
  printf '%s' "$found"
}

is_private() {
  local a b
  valid_ipv4 "$1" || return 1 # a host name
  IFS=. read -r a b _ <<<"$1"
  ((a == 10 || a == 127 || (a == 172 && b >= 16 && b <= 31) || (a == 192 && b == 168) ||
    (a == 100 && b >= 64 && b <= 127) || (a == 169 && b == 254)))
}

# Sets the address people use, and says where it came from: --address, the
# default route's, or, when that is private, the public one checkip sees.
detect_address() {
  local route found
  if flag --address; then
    address_source=flag
    say "Address: $address, from --address."
    return
  fi
  route=$(route_address)
  if ! is_private "$route"; then
    address=$route address_source=route
    say "Address: $address, this server's own."
    return
  fi
  found=$(curl -fsS --max-time 5 "$LOOKUP_URL" 2>/dev/null | tr -d '[:space:]') || found=''
  if valid_ipv4 "$found" && ! is_private "$found"; then
    address=$found address_source=lookup
    say "Address: $address. This server's own address, $route, is private; ${LOOKUP_URL#*://} sees its public one as $address."
  else
    address=$route address_source=lookup-failed
    say "Address: $address, this server's own. It is private, and ${LOOKUP_URL#*://} gave no public address."
  fi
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

asking() { $tty && ! $yes; }

ask_mode() {
  flag --mode && return
  mode=docker
  asking || return 0
  tell ''
  tell 'How do you want to install Zillsh?'
  tell '  1) With Docker (recommended)'
  tell '  2) Without Docker (coming in a later release)'
  choose mode 1 docker native
}

# The questions about settings, with the current values as defaults: the
# detected ones on a first run, the saved ones on a later run.
ask_settings() {
  ask_domain
  if [[ -n $domain ]]; then
    ask_proxy
    if [[ $proxy == nginx ]]; then ask_email; else email=''; fi
  else
    ask_address
    proxy='' email=''
  fi
  ask_this_server
}

ask_domain() {
  flag --domain && return
  asking || return 0
  local current=$domain
  tell ''
  if [[ -n $saved_domain ]]; then
    tell 'A domain that points to this server, for HTTPS.'
  else
    tell "A domain that points to this server, for HTTPS. Leave empty to use http://$address:$WEB_PORT."
  fi
  while :; do
    ask domain "Domain${current:+ [$current]}: " "$current"
    domain=${domain,,}
    if [[ -z $domain ]] || valid_domain "$domain"; then return; fi
    tell 'That is not a domain name. For example: zill.example.com'
  done
}

ask_address() {
  flag --address && return
  asking || return 0
  local current=$address
  tell ''
  tell 'The address people use to reach this server: its IP address or a host name.'
  while :; do
    ask address "Address [$current]: " "$current"
    address=${address,,}
    if valid_address "$address"; then break; fi
    tell 'That is not an IP address or host name. For example: 203.0.113.7'
  done
  [[ $address == "$current" ]] || address_source=typed
}

ask_proxy() {
  flag --proxy && return
  [[ -n $proxy ]] || proxy=nginx
  asking || return 0
  tell ''
  tell "How should https://$domain be served?"
  tell "  1) Nginx on this server, with Let's Encrypt through certbot (recommended)"
  tell '  2) Caddy in Docker, with automatic HTTPS'
  if [[ $proxy == caddy ]]; then choose proxy 2 nginx caddy; else choose proxy 1 nginx caddy; fi
}

ask_email() {
  flag --email && return
  asking || return 0
  local current=$email
  tell ''
  tell "An email for Let's Encrypt, for certificate expiry notices. Leave empty to skip."
  while :; do
    ask email "Email${current:+ [$current]}: " "$current"
    if [[ -z $email || $email == ?*@?*.?* ]]; then return; fi
    tell 'That is not an email address.'
  done
}

ask_this_server() {
  flag --this-server && return
  [[ -n $this_server ]] || this_server=yes
  asking || return 0
  # Not offered: check_this_server says why.
  [[ -z $(this_server_blocker) ]] || return 0
  local reply
  tell ''
  tell 'Zillsh can also manage this server, so its Odoo instances run here, beside Zillsh.'
  tell "For that, root's authorized_keys gets a key that works only from Zillsh's containers."
  tell 'Then an Odoo instance that escapes its Linux user here could reach Zillsh, and the'
  tell 'SSH keys of your other servers.'
  if [[ $this_server == yes ]]; then
    ask reply 'Allow adding this server in the Zillsh dashboard? [Y/n] ' y
  else
    ask reply 'Allow adding this server in the Zillsh dashboard? [y/N] ' n
  fi
  case ${reply,,} in y | yes) this_server=yes ;; *) this_server=no ;; esac
}

planned_url() {
  if [[ -z $domain ]]; then printf 'http://%s:%s' "$address" "$WEB_PORT"; else printf 'https://%s' "$domain"; fi
}

# The settings, as the summaries show them.
show_settings() { # HEADING
  tell ''
  tell "$1"
  tell "  Address:  $(planned_url)"
  if [[ $proxy == nginx ]]; then
    tell "  HTTPS:    Nginx on this server, with Let's Encrypt${email:+ ($email)}"
  elif [[ $proxy == caddy ]]; then
    tell '  HTTPS:    Caddy in Docker'
  fi
  if [[ $this_server == yes ]]; then
    tell '  This server: a team may add it in the dashboard'
  else
    tell '  This server: not offered in the dashboard'
  fi
}

confirm() { # HEADING
  asking || return 0
  local reply
  show_settings "$1"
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

# A later run starts from the settings saved in .env; flags given replace them.
load_settings() {
  saved_domain=$(env_get ZILL_DOMAIN) saved_proxy=$(env_get ZILL_PROXY) saved_email=$(env_get ZILL_LETSENCRYPT_EMAIL)
  public_url=$(env_get ZILL_PUBLIC_URL)
  if [[ -z $saved_domain ]]; then
    saved_address=${public_url#http://}
    saved_address=${saved_address%:"$WEB_PORT"}
  fi
  flag --domain || domain=$saved_domain
  flag --proxy || proxy=$saved_proxy
  flag --email || email=$saved_email
  if ! flag --address; then address=$saved_address address_source=saved; fi
  [[ $(env_get ZILL_THIS_SERVER) == yes ]] && saved_this_server=yes
  flag --this-server || this_server=$saved_this_server
}

# Whether this later run changes the settings: through flags, or by answering
# yes to "Change them?". Sets the new settings; stops when one can't be made.
plan_changes() {
  if ! setting_flags && asking; then
    local reply
    show_settings "Zillsh is installed in $DIR, with these settings:"
    ask reply 'Change them? [y/N] ' n
    case ${reply,,} in
      y | yes) ask_settings ;;
      *) return 1 ;;
    esac
  fi
  if [[ -n $saved_domain && -z $domain ]]; then
    die "Going back from $saved_domain to a bare address is not something the installer does. Nothing was changed."
  fi
  if [[ -n $domain ]]; then
    [[ -n $proxy ]] || proxy=nginx
    [[ $proxy == nginx ]] || email=''
  else
    proxy='' email=''
  fi
  check_this_server
  [[ $domain != "$saved_domain" || $proxy != "$saved_proxy" || $email != "$saved_email" ||
    (-z $domain && $address != "$saved_address") || $this_server != "$saved_this_server" ]]
}

# Why a team can't add this server here, or nothing. It reads SSH's settings
# and changes none of them.
this_server_blocker() {
  local settings
  if [[ $proxy == caddy ]]; then
    printf "Zillsh's Caddy holds ports 80 and 443 here, which the Odoo sites' Nginx needs"
    return
  fi
  if ! command -v sshd >/dev/null; then
    printf 'no SSH server (sshd) is installed'
    return
  fi
  if [[ ! -r /etc/ssh/ssh_host_ed25519_key.pub ]]; then
    printf 'this server has no Ed25519 host key, /etc/ssh/ssh_host_ed25519_key.pub'
    return
  fi
  # sshd -T needs SSH's runtime directory, which exists once SSH has started.
  [[ -d /run/sshd ]] || install -d -m 0755 /run/sshd
  if ! settings=$(sshd -T 2>&1); then
    printf "sshd -T can't read SSH's settings: %s" "$(head -n 1 <<<"$settings")"
    return
  fi
  awk '
    $1 == "permitrootlogin" && $2 !~ /^(yes|prohibit-password|without-password)$/ {
      print "sshd -T shows permitrootlogin " $2 ", so root cannot log in with a key"; exit
    }
    $1 == "pubkeyauthentication" && $2 != "yes" { print "sshd -T shows pubkeyauthentication " $2; exit }
    $1 == "authorizedkeysfile" && !/ (\.ssh|%h\/\.ssh|\/root\/\.ssh)\/authorized_keys( |$)/ {
      print "sshd -T shows authorizedkeysfile" substr($0, 19) ", which leaves out /root/.ssh/authorized_keys"; exit
    }' <<<"$settings"
}

# Leaves "This server" off when it can't work here, and says why. With Caddy
# asked for together with --this-server, it stops before changing anything.
check_this_server() {
  [[ $this_server == yes ]] || return 0
  local reason
  reason=$(this_server_blocker)
  [[ -n $reason ]] || return 0
  if [[ $proxy == caddy ]] && flag --this-server; then
    die "A team can't add this server while Zillsh uses Caddy: $reason. Choose --proxy nginx, or leave out --this-server. Nothing was changed."
  fi
  this_server=no
  if [[ $proxy == caddy ]]; then
    warn "Adding this server in the dashboard isn't offered with Caddy: $reason. To offer it, run the installer again with --proxy nginx --this-server."
  else
    warn "Adding this server in the dashboard is left off: $reason. The installer changes nothing in SSH's settings; once root can log in with a key, run it again with --this-server."
  fi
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

# Ports 80 and 443 must be free, or held by the proxy that will use them, or by
# the one this run replaces.
check_ports() {
  local allowed name others
  if [[ $proxy == nginx ]]; then allowed=' nginx '; else allowed=' docker-proxy '; fi
  [[ $saved_proxy == caddy ]] && allowed+='docker-proxy '
  if [[ $saved_proxy == nginx && $proxy == caddy ]]; then
    others=$(nginx_sites_besides_ours)
    [[ -z $others ]] ||
      die "Nginx here also serves $others, on ports 80 and 443, which Caddy needs. Keep --proxy nginx, or move them first. Nothing was changed."
    allowed+='nginx '
  fi
  for name in $(ss -Hltnp '( sport = :80 or sport = :443 )' 2>/dev/null |
    grep -o 'users:(("[^"]*"' | cut -d'"' -f2 | sort -u); do
    [[ $allowed == *" $name "* ]] ||
      die "Port 80 or 443 is in use by $name. Stop it, or install without a domain. Nothing was changed."
  done
}

# Nginx's enabled sites other than Zillsh's and the package's own default.
nginx_sites_besides_ours() {
  find /etc/nginx/sites-enabled -mindepth 1 -maxdepth 1 ! -name zillsh ! -name default -printf '%f\n' 2>/dev/null |
    sort | paste -sd ' ' -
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
    die "$DIR exists but is not a Zillsh checkout. Move it away, then run the installer again."
  else
    step "Fetching Zillsh into $DIR"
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

# The settings' values in .env. The address is http://<address>:3000 without a
# domain; with Nginx, http until setup_nginx finds or gets a certificate.
settings_url() {
  case $proxy in
    '') printf 'http://%s:%s' "$address" "$WEB_PORT" ;;
    caddy) printf 'https://%s' "$domain" ;;
    nginx) printf 'http://%s' "$domain" ;;
  esac
}
web_bind() { if [[ -n $domain ]]; then printf 127.0.0.1; else printf 0.0.0.0; fi; }
profiles() { if [[ $proxy == caddy ]]; then printf caddy; fi; }

# The first run's .env: the generated secrets, the address and the settings.
write_env() {
  local tmp
  step "Writing $DIR/.env"
  tmp=$(mktemp "$DIR/.env.XXXXXX")
  {
    say '# Zillsh settings, written by install.sh. Readable by root only.'
    say '# Back up ZILL_SECRET_KEY: without it, the secrets Zillsh stores cannot be read.'
    printf 'POSTGRES_PASSWORD=%s\n' "$(openssl rand -hex 32)"
    printf 'ZILL_SECRET_KEY=%s\n' "$(openssl rand -base64 32)"
    printf 'ZILL_PUBLIC_URL=%s\n' "$public_url"
    say "# The installer's answers, reused when it runs again."
    printf 'ZILL_DOMAIN=%s\nZILL_PROXY=%s\nZILL_LETSENCRYPT_EMAIL=%s\n' "$domain" "$proxy" "$email"
    printf 'ZILL_WEB_BIND=%s\nCOMPOSE_PROFILES=%s\n' "$(web_bind)" "$(profiles)"
    printf 'ZILL_THIS_SERVER=%s\n' "$this_server"
  } >"$tmp"
  chown root:root "$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$DIR/.env"
}

# A later run's new settings. The proxy it leaves goes first, so the new one
# can take ports 80 and 443; then the settings' lines in .env, one by one, so
# the secrets' lines stay byte for byte.
apply_changes() {
  step 'Changing the settings'
  if [[ $saved_proxy == caddy && $proxy != caddy ]]; then
    say 'Stopping and removing Caddy. Its certificates stay in their volume.'
    compose --profile caddy rm --stop --force caddy >>"$LOG" 2>&1
  fi
  if [[ $saved_proxy == nginx && $proxy != nginx ]]; then remove_nginx_site; fi
  public_url=$(settings_url)
  env_set ZILL_DOMAIN "$domain"
  env_set ZILL_PROXY "$proxy"
  env_set ZILL_LETSENCRYPT_EMAIL "$email"
  env_set ZILL_PUBLIC_URL "$public_url"
  env_set ZILL_WEB_BIND "$(web_bind)"
  env_set COMPOSE_PROFILES "$(profiles)"
}

# Removes Zillsh's site. Nginx stays installed; it is stopped when only its
# default site is left, so it frees ports 80 and 443.
remove_nginx_site() {
  rm -f /etc/nginx/sites-enabled/zillsh /etc/nginx/sites-available/zillsh
  if [[ -z $(nginx_sites_besides_ours) ]]; then
    say 'Removing Zillsh from Nginx. It served nothing else here, so it is stopped; it stays installed.'
    systemctl disable --now --quiet nginx
  else
    say 'Removing Zillsh from Nginx, which keeps serving its other sites.'
    systemctl reload nginx
  fi
}

setup_nginx() {
  local site=/etc/nginx/sites-available/zillsh who output
  step "Setting up Nginx for $domain"
  apt_install nginx certbot python3-certbot-nginx
  # Written once per domain: certbot then adds its HTTPS settings to this file.
  if ! grep -qs "server_name $domain;" "$site"; then
    cat >"$site" <<EOF
# Written by the Zillsh installer: $domain, forwarded to the dashboard.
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

  if [[ -e /etc/letsencrypt/live/$domain/fullchain.pem ]] && grep -qs 'ssl_certificate' "$site"; then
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
Zillsh is served over plain http://$domain for now. Once $domain points to this server and ports 80 and 443 are open, run the installer again to get the certificate."
}

compose() { (cd "$DIR" && docker compose -f compose.prod.yml "$@"); }

# "This server": a key for root that works only from Zillsh's network, made by
# the API, which stores it encrypted and trusts this server's own host key. A
# later run replaces it. Turned off, the key's line and the API's copy go.
setup_this_server() {
  local subnet port key
  if [[ $this_server == yes ]]; then
    step 'Letting a team add this server in the dashboard'
    subnet=$(docker network inspect zill-prod_default --format '{{range .IPAM.Config}}{{println .Subnet}}{{end}}' 2>>"$LOG" |
      grep -m 1 '\.') || die "Could not read the subnet of Zillsh's Docker network. See: docker network inspect zill-prod_default"
    port=$(sshd -T 2>/dev/null | awk '$1 == "port" { print $2; exit }')
    key=$(compose exec -T api node dist/cli.js this-server-key --user root --port "${port:-22}" \
      --host-key "$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)" </dev/null 2>>"$LOG") ||
      die "Could not prepare this server for Zillsh. The details are in $LOG."
    authorize_this_server "from=\"$subnet\" $(cut -d' ' -f1,2 <<<"$key") $THIS_SERVER_MARK"
    say "Root's authorized_keys accepts Zillsh's key from $subnet only. A team's owner or admin can add this server: Servers, Add server, This server."
  elif [[ $saved_this_server == yes ]] || grep -qs " $THIS_SERVER_MARK\$" /root/.ssh/authorized_keys; then
    step 'Stopping teams from adding this server'
    authorize_this_server ''
    compose exec -T api node dist/cli.js this-server-key --remove </dev/null >>"$LOG" 2>&1 ||
      die "Could not remove Zillsh's key for this server. The details are in $LOG."
    say "Zillsh's key is gone from root's authorized_keys. A server a team added here stays listed, unreachable, until it is deleted."
  fi
  env_set ZILL_THIS_SERVER "$this_server"
}

# Root's authorized_keys without Zillsh's line, then with LINE when given.
authorize_this_server() { # LINE
  local file=/root/.ssh/authorized_keys tmp
  [[ -n $1 || -f $file ]] || return 0
  install -d -m 0700 /root/.ssh
  tmp=$(mktemp /root/.ssh/.authorized_keys.XXXXXX)
  if [[ -f $file ]]; then grep -v " $THIS_SERVER_MARK\$" "$file" >"$tmp" || true; fi
  [[ -z $1 ]] || printf '%s\n' "$1" >>"$tmp"
  chmod 600 "$tmp"
  mv "$tmp" "$file"
}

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

  local first=true change=false
  if [[ -f $DIR/.env ]]; then
    first=false
    if flag --mode && [[ $mode == native ]]; then mode=native; else mode=docker; fi
  else
    ask_mode
  fi
  if [[ $mode == native ]]; then
    say ''
    say 'Installing Zillsh without Docker comes in a later release. This server stays unchanged.'
    say 'To install with Docker, run the installer again and choose Docker (or pass --mode docker).'
    exit 0
  fi

  if $first; then
    $tty || $yes || say 'No terminal to ask on: using the defaults, and the flags given.'
    detect_address
    ask_settings
    if [[ -n $domain ]]; then
      [[ -n $proxy ]] || proxy=nginx
      [[ $proxy == nginx ]] || email=''
    else
      proxy='' email=''
    fi
    check_this_server
  else
    load_settings
    if plan_changes; then
      change=true
      # A new domain is checked against the server's address.
      [[ -z $domain || -n $address ]] || detect_address
      say "Changing the settings of the Zillsh in $DIR."
    else
      domain=$saved_domain proxy=$saved_proxy email=$saved_email address=$saved_address this_server=$saved_this_server
      check_this_server
      say "Upgrading Zillsh in $DIR, with the settings saved in its .env."
    fi
  fi
  if [[ -n $domain ]] && { $first || $change; }; then
    check_domain
    check_ports
  fi
  if $first; then
    confirm "Zillsh will be installed with Docker, in $DIR:"
  elif $change && ! setting_flags; then
    confirm 'Zillsh will use these settings:'
  fi

  : >>"$LOG"
  trap 'status=$?; ((status == 0)) || printf "\nThe installer stopped. The details are in %s.\n" "$LOG" >&2' EXIT
  step 'Installing what Zillsh needs'
  apt_install ca-certificates curl git openssl
  install_docker
  fetch_code

  if $first; then
    public_url=$(settings_url)
    write_env
  elif $change; then
    apply_changes
  fi
  if [[ $proxy == nginx ]]; then
    setup_nginx
    if $have_cert; then
      public_url="https://$domain"
      env_set ZILL_PUBLIC_URL "$public_url"
    fi
  fi

  if $first; then
    step 'Building and starting Zillsh (the first time, this takes several minutes)'
  else
    step 'Building and starting Zillsh'
  fi
  compose up -d --build --wait

  # The dashboard is checked from this server: an address behind NAT may not
  # answer from inside.
  step "Waiting for $public_url"
  case $proxy in
    '') wait_for 60 "http://127.0.0.1:$WEB_PORT/login" || die "Zillsh started, but its dashboard does not answer. See: docker compose -f $DIR/compose.prod.yml ps" ;;
    nginx)
      wait_for 60 -H "Host: $domain" http://127.0.0.1/login ||
        die "Zillsh started, but Nginx does not reach it. See: systemctl status nginx"
      ;;
    caddy)
      wait_for 15 --resolve "$domain:443:127.0.0.1" "https://$domain/login" ||
        warn "Caddy has no certificate for $domain yet. Once $domain points to this server and ports 80 and 443 are open, Caddy gets one on its own. See: docker compose -f $DIR/compose.prod.yml logs caddy"
      ;;
  esac

  setup_this_server

  local link status errors
  errors=$(mktemp)
  status=0
  link=$(compose exec -T api node dist/cli.js setup-token </dev/null 2>"$errors") || status=$?
  say ''
  say "Zillsh is running at $public_url"
  if ((status == 0)); then
    box 'Open this link to create the first account. It works once, for 24 hours.' "$link"
  elif ! grep -q 'Setup is already done' "$errors"; then
    rm -f "$errors"
    die "Could not create the setup link. Try: docker compose -f $DIR/compose.prod.yml exec api node dist/cli.js setup-token"
  fi
  rm -f "$errors"

  if [[ -z $domain ]]; then
    if [[ $address_source == lookup ]]; then
      warn "$address is the public address ${LOOKUP_URL#*://} sees. Let the cloud's firewall (on AWS, the instance's security group) allow TCP port $WEB_PORT. Unless the address is static (on AWS, an Elastic IP), it may change when the server stops and starts; then run the installer again with --address."
    fi
    is_private "$address" &&
      warn "$address is a private address: the server may be unreachable from outside its network. If people reach it at another address, run the installer again with --address."
    ((status == 0)) &&
      warn 'The setup link travels over plain HTTP. Use it on a network you trust, or run the installer with a domain.'
  fi
  say ''
  say "Settings and secrets: $DIR/.env, readable by root only. Back up ZILL_SECRET_KEY: without it, the secrets Zillsh stores cannot be read."
  say "Run the installer again to upgrade, or to change its settings. Log: $LOG"
}

main "$@"
