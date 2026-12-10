#!/usr/bin/env bash
# The Zillsh installer: takes a fresh Ubuntu 24.04 or 26.04 server to a running Zillsh.
#
#   curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash
#
# It asks how to install (with Docker, or without: decision 0005), then for a
# domain (or else the address people use), a proxy, an email, and whether a team
# may add this server in the dashboard. Without Docker, it also asks for Zillsh's
# database. Each question has a flag for unattended installs (--help). Running it
# again upgrades Zillsh in place and keeps its settings and data; it can also
# change them (decision 0002, as amended).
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

# Without Docker (decision 0005): the zillsh user runs the API and the dashboard
# from $DIR as systemd units, with the settings in $NATIVE_ENV and the pinned
# tools below in $TOOLS.
readonly NATIVE_ENV=/etc/zillsh/zillsh.env
readonly ZILLSH_HOME=/var/lib/zillsh
readonly TOOLS=/usr/local/lib/zillsh
readonly API_PORT=3001
readonly DB_PORT=5433 # beside the 5432 of a bootstrap's PostgreSQL ("This server")
readonly API_PATH=$TOOLS/ansible/bin:$TOOLS/node/bin:/usr/bin:/bin
# Pinned. A version changes in its own task, together with the Docker images
# (AGENTS.md). uv is the version infra/ansible's uv role installs; it installs
# CPython 3.13, since ansible-core 2.22.1 needs 3.13 or later. The Python build
# is python-build-standalone's release 20261201, the one uv 0.13.13 takes for
# 3.13.18.
readonly NODE_VERSION=26.14.0 UV_VERSION=0.13.13 ANSIBLE_CORE_VERSION=2.22.1
readonly PYTHON_VERSION=3.13.18 PYTHON_BUILD=20261201
# Each download's SHA-256, by machine, as its project publishes it: Node's
# SHASUMS256.txt (the .tar.gz), the .sha256 files of uv's release, and the
# SHA256SUMS of python-build-standalone's (the install_only_stripped build).
declare -rA SHA256=(
  [node-x86_64]=a7fa9204c3f21869de0e3e6658ad8fbd119ade99de373d5791c3b72a7f34341c
  [node-aarch64]=206121672327663b8b41d73a3a72bd412f4e5d336aad55cbdb3abe4af06787c7
  [uv-x86_64]=f5721ccf97321af0b405ca7d615a830a332848e3dfb293bcd93e95c829ab37a9
  [uv-aarch64]=0fde2c32458c8679c6abfd391a99a3c313527d777859ac2331aa9882bff0aa9e
  [python-x86_64]=6b9a3ca15bd1a14613d89ad374d7bd2e020e7a5ac7df2ad0159fd10d8605a182
  [python-aarch64]=13df21530cd9a7b6eb08dc9ee3d8a20ddfc68bf4ab8b06c209d026d59a893291
)

# Settings: from flags, from a previous run's .env, or from the questions.
mode='' domain='' proxy='' email='' address='' this_server='' repo='' ref=main yes=false
database_url='' database='' # without Docker: the URL, and installer or own
env_file=$DIR/.env          # where the settings are: $NATIVE_ENV without Docker
given=' ' # the flags given, as " --mode --domain … "
tty=false
public_url='' have_cert=false
address_source='' # flag, route, lookup, lookup-failed, typed or saved
# A later run's saved settings, before any change.
saved_domain='' saved_proxy='' saved_email='' saved_address='' saved_this_server=no

usage() {
  cat <<'EOF'
Usage: install.sh [options]    (as root)

  --mode docker|native   How to install: with Docker (the default), or without
                         Docker, as systemd services built on this server, which
                         needs about 2 GB of memory. Chosen once: a later run
                         keeps it.
  --database-url URL     Without Docker: your own PostgreSQL for Zillsh, as
                         postgres://user:password@host:5432/database, instead of
                         the PostgreSQL 18 the installer sets up on port 5433.
                         Checked by logging in before anything changes.
  --domain NAME          A domain that points to this server, for HTTPS.
  --address ADDRESS      Without a domain: the IP address or host name people use
                         to reach this server. By default, the server's own
                         address; if that is private, the public one that
                         checkip.amazonaws.com sees.
  --proxy nginx|caddy    With a domain: Nginx on this server with Let's Encrypt
                         through certbot (the default), or Caddy in Docker
                         (with Docker only).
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

Running the installer again upgrades Zillsh in place. It keeps the file where
the settings and secrets are saved, /opt/zillsh/.env with Docker or
/etc/zillsh/zillsh.env without, and Zillsh's data. To change the settings, pass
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
      --mode | --domain | --address | --proxy | --email | --repo | --ref | --database-url)
        (($# >= 2)) || die "$1 needs a value (see --help)."
        given+="$1 "
        case $1 in
          --mode) mode=$2 ;;
          --database-url) database_url=$2 ;;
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
  if flag --database-url; then
    valid_database_url "$database_url" || die '--database-url: that is not a postgres:// URL with a user, a host and a database.'
  fi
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

# postgres://user[:password]@host[:port]/database[?options]. No spaces or
# backslashes, which systemd's EnvironmentFile would read differently.
valid_database_url() {
  local pattern='^postgres(ql)?://[^[:space:]\/@]+@[^[:space:]\/@]+/[^[:space:]\/?]+([?][^[:space:]\]*)?$'
  [[ $1 =~ $pattern ]]
}

# Where a database URL points, without its user and password: host:port/database.
database_where() {
  local rest=${1#*://}
  rest=${rest##*@}
  printf '%s' "${rest%%\?*}"
}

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
  if ! flag --mode; then
    mode=docker
    if asking; then
      tell ''
      tell 'How do you want to install Zillsh?'
      tell '  1) With Docker (recommended)'
      tell '  2) Without Docker: systemd services, built on this server'
      choose mode 1 docker native
    fi
  fi
  [[ $mode == docker ]] || check_memory
}

# Without Docker, the apps are built here, which takes about 2 GB of memory. A
# server sold as 2 GB shows a little less, so the warning starts below 1.8 GiB.
check_memory() {
  local kb reply
  kb=$(awk '$1 == "MemTotal:" { print $2 }' /proc/meminfo)
  ((kb >= 1800 * 1024)) && return 0
  warn "This server has $((kb / 1024)) MB of memory. Without Docker, Zillsh is built on this server, which needs about 2 GB: with less, the build may fail."
  asking || return 0
  ask reply 'Install without Docker anyway? [y/N] ' n
  case ${reply,,} in
    y | yes) ;;
    *)
      say 'Stopped. Nothing was changed.'
      exit 1
      ;;
  esac
}

# Without Docker: Zillsh's database, the installer's PostgreSQL or the
# operator's own. The URL is read without echo: it holds a password.
ask_database() {
  if flag --database-url; then
    database=own
    return
  fi
  database=installer
  asking || return 0
  tell ''
  tell "Zillsh's own database:"
  tell "  1) PostgreSQL 18, set up on this server by the installer (recommended)"
  tell '  2) Your own PostgreSQL, by its connection URL'
  choose database 1 installer own
  [[ $database == own ]] || return 0
  tell ''
  tell 'The connection URL, such as postgres://zillsh:password@db.example.com:5432/zillsh. It is not shown as you type.'
  while :; do
    read -r -s -p 'URL: ' database_url </dev/tty || true
    tell ''
    if valid_database_url "$database_url"; then return; fi
    tell 'That is not a postgres:// URL with a user, a host and a database.'
  done
}

# The questions about settings, with the current values as defaults: the
# detected ones on a first run, the saved ones on a later run.
ask_settings() {
  ask_domain
  if [[ -n $domain ]]; then
    if [[ $mode == native ]]; then proxy=nginx; else ask_proxy; fi # no Caddy without Docker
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
  if [[ $mode == native ]]; then
    tell "For that, root's authorized_keys gets a key that works only from this server itself."
  else
    tell "For that, root's authorized_keys gets a key that works only from Zillsh's containers."
  fi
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
  if [[ $database == own ]]; then
    tell "  Database: your own PostgreSQL, $(database_where "$database_url")"
  elif [[ $database == installer ]]; then
    tell "  Database: PostgreSQL 18 on this server, port $DB_PORT"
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
# The database stays as the first run set it.
load_settings() {
  if [[ $mode == native ]]; then
    database=$(env_get ZILL_DATABASE)
    if flag --database-url && [[ $database_url != "$(env_get DATABASE_URL)" ]]; then
      die "Zillsh's database stays as the first run set it up: the installer doesn't change it on a later run. Leave out --database-url to upgrade. Nothing was changed."
    fi
    database_url=$(env_get DATABASE_URL)
  fi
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

# How Zillsh is installed here, from the file its settings are in: docker,
# native, or nothing on a first run.
installed_mode() {
  if [[ -f $NATIVE_ENV ]]; then
    printf native
  elif [[ -f $DIR/.env ]]; then
    printf docker
  fi
  return 0
}
mode_words() { if [[ $1 == native ]]; then printf 'without Docker'; else printf 'with Docker'; fi; }

# The flags that don't go with the mode, refused before anything changes.
check_mode() {
  local machine
  if [[ $mode == docker ]]; then
    ! flag --database-url ||
      die "--database-url is for installing without Docker. With Docker, Zillsh's database is its own PostgreSQL container. Nothing was changed."
    return 0
  fi
  [[ $proxy != caddy ]] ||
    die "Without Docker, Zillsh serves a domain through Nginx on this server: Caddy runs only in Docker. Choose --proxy nginx, or install with Docker. Nothing was changed."
  machine=$(uname -m)
  [[ $machine == x86_64 || $machine == aarch64 ]] ||
    die "Without Docker, Zillsh installs on x86_64 and aarch64 (arm64) only, and this server is $machine. Nothing was changed."
}

# A first run without Docker: the ports Zillsh's units and its PostgreSQL will
# listen on must be free.
check_native_ports() {
  local port name what
  for port in "$WEB_PORT" "$API_PORT" "$DB_PORT"; do
    [[ $port != "$DB_PORT" || $database == installer ]] || continue
    name=$(ss -Hltnp "sport = :$port" 2>/dev/null | grep -o 'users:(("[^"]*"' | cut -d'"' -f2 | sort -u | paste -sd ' ' -) || true
    [[ -z $name ]] && continue
    case $port in
      "$WEB_PORT") what="Zillsh's dashboard" ;;
      "$API_PORT") what="Zillsh's API" ;;
      *) what="Zillsh's PostgreSQL" ;;
    esac
    die "Port $port, which $what listens on, is in use by ${name:-another program}. Stop it, then run the installer again. Nothing was changed."
  done
}

# Logs in to the operator's PostgreSQL with the URL, as the API will. It uses
# the system's python3 and no package, so it runs before anything changes. The
# URL reaches it through the environment; a failure prints the server's reason.
check_database_url() {
  local reason
  command -v python3 >/dev/null ||
    die "Checking --database-url takes python3, which Ubuntu Server comes with, and this server lacks it. Nothing was changed."
  say "Database: logging in to $(database_where "$database_url")"
  reason=$(DATABASE_URL=$database_url python3 -I -c "$(database_login_script)" 2>&1) ||
    die "Zillsh can't log in to your PostgreSQL at $(database_where "$database_url"): ${reason:-no reason given}. Nothing was changed."
}

# The PostgreSQL protocol's startup, TLS as sslmode asks (prefer by default),
# and its password logins: cleartext, MD5 and SCRAM-SHA-256.
database_login_script() {
  cat <<'PYTHON'
import hashlib, hmac, os, socket, ssl, struct, sys
from base64 import b64decode, b64encode
from urllib.parse import parse_qs, unquote, urlsplit

def fail(reason):
    sys.exit(reason)

url = urlsplit(os.environ["DATABASE_URL"])
user, database = unquote(url.username or ""), unquote(url.path[1:])
password = unquote(url.password or "").encode()
mode = parse_qs(url.query).get("sslmode", ["prefer"])[-1]
try:
    sock = socket.create_connection((url.hostname, url.port or 5432), timeout=10)
    if mode not in ("disable", "allow"):
        sock.sendall(struct.pack("!ii", 8, 80877103))
        if sock.recv(1) == b"S":
            context = ssl.create_default_context()
            context.check_hostname = mode == "verify-full"
            if mode not in ("verify-ca", "verify-full"):
                context.verify_mode = ssl.CERT_NONE
            sock = context.wrap_socket(sock, server_hostname=url.hostname)
        elif mode != "prefer":
            fail("the server offers no TLS, which sslmode=%s needs" % mode)

    def read(count):
        data = b""
        while len(data) < count:
            chunk = sock.recv(count - len(data))
            if not chunk:
                fail("the server closed the connection")
            data += chunk
        return data

    def send(body):
        sock.sendall(b"p" + struct.pack("!i", len(body) + 4) + body)

    startup = b"user\0" + user.encode() + b"\0database\0" + database.encode() + b"\0\0"
    sock.sendall(struct.pack("!ii", len(startup) + 8, 196608) + startup)
    while True:
        kind = read(1)
        body = read(struct.unpack("!i", read(4))[0] - 4)
        if kind == b"E":
            fields = {f[:1]: f[1:].decode(errors="replace") for f in body.split(b"\0") if f}
            fail(fields.get(b"M", "the server refused the login"))
        if kind == b"Z":
            break  # ready for queries: logged in
        if kind != b"R":
            continue
        code = struct.unpack("!i", body[:4])[0]
        if code == 3:
            send(password + b"\0")
        elif code == 5:
            inner = hashlib.md5(password + user.encode()).hexdigest().encode()
            send(b"md5" + hashlib.md5(inner + body[4:8]).hexdigest().encode() + b"\0")
        elif code == 10 and b"SCRAM-SHA-256" in body[4:].split(b"\0"):
            first = b"n=,r=" + b64encode(os.urandom(18))
            send(b"SCRAM-SHA-256\0" + struct.pack("!i", len(first) + 3) + b"n,," + first)
        elif code == 11:
            server_first = body[4:]
            attrs = dict(item.split(b"=", 1) for item in server_first.split(b","))
            salted = hashlib.pbkdf2_hmac("sha256", password, b64decode(attrs[b"s"]), int(attrs[b"i"]))
            client_key = hmac.new(salted, b"Client Key", "sha256").digest()
            final = b"c=biws,r=" + attrs[b"r"]
            message = first + b"," + server_first + b"," + final
            signature = hmac.new(hashlib.sha256(client_key).digest(), message, "sha256").digest()
            send(final + b",p=" + b64encode(bytes(a ^ b for a, b in zip(client_key, signature))))
        elif code not in (0, 12):
            fail("the server asks for a login method the installer doesn't know (%d)" % code)
    sock.sendall(b"X" + struct.pack("!i", 4))
except (OSError, ValueError, KeyError) as error:
    fail(str(error) or type(error).__name__)
PYTHON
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
    zgit -C "$DIR" fetch --quiet "${repo:-$(zgit -C "$DIR" remote get-url origin)}" "$ref"
    zgit -C "$DIR" checkout --quiet --detach FETCH_HEAD ||
      die "Could not check out $ref in $DIR: undo your changes to its files (git -C $DIR status), then run the installer again."
  elif [[ -e $DIR && -n $(ls -A "$DIR") ]]; then
    die "$DIR exists but is not a Zillsh checkout. Move it away, then run the installer again."
  else
    step "Fetching Zillsh into $DIR"
    # Without Docker, the checkout is the zillsh user's, who builds it.
    if [[ $mode == native ]]; then install -d -m 0755 -o zillsh -g zillsh "$DIR"; fi
    zgit clone --quiet --branch "$ref" "${repo:-$DEFAULT_REPO}" "$DIR"
  fi
}
zgit() { if [[ $mode == native ]]; then as_zillsh git "$@"; else git "$@"; fi; }

env_get() { sed -n "s/^$1=//p" "$env_file" | tail -n 1; }

# env_set KEY VALUE: replaces the line, or adds it. The file is rewritten only
# when it changes; values go through the environment, never the command line.
env_set() {
  local tmp
  tmp=$(mktemp "$env_file.XXXXXX")
  KEY=$1 VALUE=$2 awk '
    index($0, ENVIRON["KEY"] "=") == 1 { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"]; done = 1; next }
    { print }
    END { if (!done) print ENVIRON["KEY"] "=" ENVIRON["VALUE"] }' "$env_file" >"$tmp"
  if cmp -s "$env_file" "$tmp"; then
    rm -f "$tmp"
  else
    env_file_mode "$tmp"
    mv "$tmp" "$env_file"
  fi
}

# Who may read the settings: root only with Docker; without, root and the
# zillsh group, for systemd and the units' user (decision 0005).
env_file_mode() {
  if [[ $mode == native ]]; then
    chown root:zillsh "$1"
    chmod 640 "$1"
  else
    chown root:root "$1"
    chmod 600 "$1"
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
  if [[ $mode == native ]]; then
    write_native_env
    return
  fi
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
  [[ $mode == native ]] || env_set COMPOSE_PROFILES "$(profiles)"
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

# api_cli ARG…: the API's command line, node dist/cli.js ARG…, with the API's
# settings. Without Docker, it runs as zillsh, in an environment that holds only
# the env file's values, exported here so that none is ever an argument. The
# file has KEY=VALUE lines only, which read the same here as systemd reads them.
api_cli() {
  if [[ $mode != native ]]; then
    compose exec -T api node dist/cli.js "$@"
    return
  fi
  (
    local runuser line
    runuser=$(command -v runuser)
    cd "$DIR/apps/api"
    # shellcheck disable=SC2046 # the names of root's exported variables
    unset $(compgen -e) 2>/dev/null || true
    while IFS= read -r line; do
      if [[ $line =~ ^[A-Z_][A-Z0-9_]*= ]]; then export "${line?}"; fi
    done <"$NATIVE_ENV"
    export PATH=$API_PATH HOME=$ZILLSH_HOME USER=zillsh LOGNAME=zillsh LANG=C.UTF-8
    exec "$runuser" -u zillsh -- "$TOOLS/node/bin/node" dist/cli.js "$@"
  )
}

# "This server": a key for root that works only from Zillsh's network (without
# Docker, from this server itself), made by the API, which stores it encrypted
# and trusts this server's own host key. A later run replaces it. Turned off,
# the key's line and the API's copy go.
setup_this_server() {
  local from where port key
  if [[ $this_server == yes ]]; then
    step 'Letting a team add this server in the dashboard'
    if [[ $mode == native ]]; then
      from='127.0.0.1,::1' where='this server itself (127.0.0.1 and ::1)'
    else
      from=$(docker network inspect zill-prod_default --format '{{range .IPAM.Config}}{{println .Subnet}}{{end}}' 2>>"$LOG" |
        grep -m 1 '\.') || die "Could not read the subnet of Zillsh's Docker network. See: docker network inspect zill-prod_default"
      where=$from
    fi
    port=$(sshd -T 2>/dev/null | awk '$1 == "port" { print $2; exit }')
    key=$(api_cli this-server-key --user root --port "${port:-22}" \
      --host-key "$(cut -d' ' -f1,2 /etc/ssh/ssh_host_ed25519_key.pub)" </dev/null 2>>"$LOG") ||
      die "Could not prepare this server for Zillsh. The details are in $LOG."
    authorize_this_server "from=\"$from\" $(cut -d' ' -f1,2 <<<"$key") $THIS_SERVER_MARK"
    say "Root's authorized_keys accepts Zillsh's key from $where only. A team's owner or admin can add this server: Servers, Add server, This server."
  elif [[ $saved_this_server == yes ]] || grep -qs " $THIS_SERVER_MARK\$" /root/.ssh/authorized_keys; then
    step 'Stopping teams from adding this server'
    authorize_this_server ''
    api_cli this-server-key --remove </dev/null >>"$LOG" 2>&1 ||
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

# --- Without Docker (decision 0005) ------------------------------------------------

# as_zillsh COMMAND…: as the zillsh user, in $DIR, with its home and Zillsh's
# Node, and nothing else from root's environment.
as_zillsh() {
  (cd "$DIR" && runuser -u zillsh -- env -i HOME="$ZILLSH_HOME" PATH="$TOOLS/node/bin:/usr/bin:/bin" \
    LANG=C.UTF-8 CI=true NEXT_TELEMETRY_DISABLED=1 "$@")
}

# install_file PATH MODE OWNER: stdin into PATH, only when it differs, and then
# sets changed=true.
changed=false
install_file() {
  local tmp
  tmp=$(mktemp "$1.XXXXXX")
  cat >"$tmp"
  if [[ -f $1 ]] && cmp -s "$1" "$tmp"; then
    rm -f "$tmp"
    return 0
  fi
  chown "$3" "$tmp"
  chmod "$2" "$tmp"
  mv "$tmp" "$1"
  changed=true
}

# download URL FILE SHA256: stops unless what URL serves has that SHA-256.
download() {
  curl -fsSL --retry 3 -o "$2" "$1" 2>>"$LOG" || die "Could not download $1. The details are in $LOG."
  [[ $(sha256sum "$2" | cut -d' ' -f1) == "$3" ]] ||
    die "$1 does not have the SHA-256 its project publishes, so nothing from it was installed."
}
pinned() { printf '%s' "${SHA256[$1-$(uname -m)]}"; } # NAME: its SHA-256 for this machine

# apt_repository NAME KEY-URL URL SUITE: an apt source, with its key in
# /etc/apt/keyrings, unless the system has one for that host already.
apt_repository() {
  local host=${3#*://}
  host=${host%%/*}
  if grep -rqs -- "$host" /etc/apt/sources.list /etc/apt/sources.list.d/; then return 0; fi
  install -m 0755 -d /etc/apt/keyrings
  curl -fsSL "$2" -o "/etc/apt/keyrings/$1.asc" 2>>"$LOG" || die "Could not download $2. The details are in $LOG."
  chmod a+r "/etc/apt/keyrings/$1.asc"
  printf 'deb [arch=%s signed-by=/etc/apt/keyrings/%s.asc] %s %s main\n' \
    "$(dpkg --print-architecture)" "$1" "$3" "$4" >"/etc/apt/sources.list.d/$1.list"
  apt_updated=false
}

install_node() {
  local tmp machine
  [[ $("$TOOLS/node/bin/node" --version 2>/dev/null) != "v$NODE_VERSION" ]] || return 0
  step "Installing Node $NODE_VERSION from nodejs.org"
  machine=$(uname -m)
  machine=${machine/x86_64/x64}
  tmp=$(mktemp -d "$TOOLS/.download.XXXXXX")
  download "https://nodejs.org/dist/v$NODE_VERSION/node-v$NODE_VERSION-linux-${machine/aarch64/arm64}.tar.gz" \
    "$tmp/node.tar.gz" "$(pinned node)"
  install -d -m 0755 "$tmp/node"
  tar -xzf "$tmp/node.tar.gz" -C "$tmp/node" --strip-components=1 --no-same-owner
  rm -rf "$TOOLS/node"
  mv "$tmp/node" "$TOOLS/node"
  rm -rf "$tmp"
  [[ $("$TOOLS/node/bin/node" --version 2>>"$LOG") == "v$NODE_VERSION" ]] ||
    die "Node $NODE_VERSION was installed in $TOOLS/node, but does not run here. The details are in $LOG."
}

# ansible-core in a venv on a CPython 3.13 that uv installs: Ubuntu 24.04's
# python3 is 3.12, and the system's Python isn't used on 26.04 either. uv
# installs the Python downloaded and checked here, from a local mirror.
install_ansible() {
  local tmp machine file found uv
  found=$("$TOOLS/ansible/bin/ansible-playbook" --version 2>/dev/null) || true
  [[ $found != *"[core $ANSIBLE_CORE_VERSION]"* || $found != *"python version = $PYTHON_VERSION "* ]] || return 0
  step "Installing ansible-core $ANSIBLE_CORE_VERSION, on CPython $PYTHON_VERSION from uv $UV_VERSION"
  machine=$(uname -m)
  tmp=$(mktemp -d "$TOOLS/.download.XXXXXX")
  download "https://github.com/astral-sh/uv/releases/download/$UV_VERSION/uv-$machine-unknown-linux-gnu.tar.gz" \
    "$tmp/uv.tar.gz" "$(pinned uv)"
  tar -xzf "$tmp/uv.tar.gz" -C "$tmp" --strip-components=1 --no-same-owner
  file=cpython-$PYTHON_VERSION+$PYTHON_BUILD-$machine-unknown-linux-gnu-install_only_stripped.tar.gz
  install -d "$tmp/mirror/$PYTHON_BUILD"
  download "https://github.com/astral-sh/python-build-standalone/releases/download/$PYTHON_BUILD/${file/+/%2B}" \
    "$tmp/mirror/$PYTHON_BUILD/$file" "$(pinned python)"
  uv=(env UV_NO_CONFIG=1 "UV_CACHE_DIR=$tmp/cache" "UV_PYTHON_INSTALL_DIR=$TOOLS/python" "$tmp/uv")
  rm -rf "$TOOLS/python" "$TOOLS/ansible"
  {
    "${uv[@]}" python install --no-bin --mirror "file://$tmp/mirror" "cpython-$PYTHON_VERSION-linux-$machine-gnu" &&
      "${uv[@]}" venv --python "$TOOLS/python/cpython-$PYTHON_VERSION-linux-$machine-gnu/bin/python3" "$TOOLS/ansible" &&
      "${uv[@]}" pip install --python "$TOOLS/ansible/bin/python" "ansible-core==$ANSIBLE_CORE_VERSION"
  } >>"$LOG" 2>&1 || die "Could not install ansible-core. The details are in $LOG."
  chmod -R o-w "$TOOLS/python" # uv's lock file
  rm -rf "$tmp"
}

install_redis() {
  apt_repository redis https://packages.redis.io/gpg https://packages.redis.io/deb "$VERSION_CODENAME"
  install_file /etc/apt/preferences.d/zillsh-redis 0644 root:root <<'EOF'
# Written by the Zillsh installer: Redis 8 from packages.redis.io, the major
# version Docker mode runs (decision 0005).
Package: redis redis-server redis-tools redis-sentinel
Pin: version 6:8.*
Pin-Priority: 990
EOF
  apt_install redis-server
}

# PostgreSQL 18 from PGDG. The package makes a cluster "main" on port 5432 when
# it finds none: it goes, so a bootstrap's PostgreSQL ("This server") gets 5432.
install_postgres() {
  local had_main=false
  apt_repository pgdg https://www.postgresql.org/media/keys/ACCC4CF8.asc \
    https://apt.postgresql.org/pub/repos/apt "$VERSION_CODENAME-pgdg"
  install_file /etc/apt/preferences.d/zillsh-pgdg 0644 root:root <<'EOF'
# Written by the Zillsh installer. Zillsh's PostgreSQL 18 comes from PGDG, but
# not PGDG's postgresql metapackages: a server bootstrap here ("This server")
# installs the PostgreSQL that Ubuntu's postgresql names, as on any server.
Package: postgresql postgresql-client postgresql-contrib postgresql-doc
Pin: release o=apt.postgresql.org
Pin-Priority: -1
EOF
  if [[ -d /etc/postgresql/18/main ]]; then had_main=true; fi
  apt_install postgresql-18
  if ! $had_main && [[ -d /etc/postgresql/18/main ]]; then
    pg_dropcluster --stop 18 main >>"$LOG" 2>&1
  fi
}

# The packages and pinned tools, kept or brought to their versions.
install_native() {
  apt_install openssh-client libatomic1 # ssh for the engine; libatomic.so.1 for Node's binary
  install -d -m 0755 "$TOOLS"
  install_node
  install_ansible
  install_redis
  if [[ $database == installer ]]; then install_postgres; fi
  if ! id -u zillsh >/dev/null 2>&1; then
    useradd --system --user-group --home-dir "$ZILLSH_HOME" --no-create-home --shell /usr/sbin/nologin \
      --comment Zillsh zillsh
  fi
  install -d -m 0750 -o zillsh -g zillsh "$ZILLSH_HOME"
}

install_pnpm() { # at the version package.json names
  local version tmp node_path=$TOOLS/node/bin:/usr/bin:/bin
  version=$(sed -n 's/.*"packageManager": *"pnpm@\([^"+]*\).*/\1/p' "$DIR/package.json")
  [[ -n $version ]] || die "Could not read pnpm's version from $DIR/package.json."
  [[ $(env PATH="$node_path" "$TOOLS/node/bin/pnpm" --version 2>/dev/null) != "$version" ]] || return 0
  step "Installing pnpm $version"
  tmp=$(mktemp -d)
  env PATH="$node_path" npm_config_cache="$tmp" "$TOOLS/node/bin/npm" install --global --no-fund --no-audit \
    --no-update-notifier "pnpm@$version" >>"$LOG" 2>&1 || die "Could not install pnpm $version. The details are in $LOG."
  rm -rf "$tmp"
}

# The first run's env file: the API's settings, the generated secrets and the
# installer's answers. systemd reads it for the units, as root.
write_native_env() {
  local tmp
  step "Writing $NATIVE_ENV"
  install -d -m 0750 -o root -g zillsh "${NATIVE_ENV%/*}"
  tmp=$(mktemp "$NATIVE_ENV.XXXXXX")
  {
    say '# Zillsh settings, written by install.sh. Readable by root and the zillsh group only.'
    say '# Back up ZILL_SECRET_KEY: without it, the secrets Zillsh stores cannot be read.'
    say 'NODE_ENV=production'
    if [[ $database == own ]]; then
      printf 'DATABASE_URL=%s\n' "$database_url"
    else
      printf 'DATABASE_URL=postgres://zill:%s@127.0.0.1:%s/zill\n' "$(openssl rand -hex 32)" "$DB_PORT"
    fi
    printf 'REDIS_URL=redis://:%s@127.0.0.1:6379\n' "$(openssl rand -hex 32)"
    printf 'ZILL_SECRET_KEY=%s\n' "$(openssl rand -base64 32)"
    printf 'ZILL_PUBLIC_URL=%s\n' "$public_url"
    printf 'HOST=127.0.0.1\nPORT=%s\n' "$API_PORT"
    printf 'ZILL_ANSIBLE_DIR=%s/infra/ansible\nZILL_THIS_SERVER_HOST=127.0.0.1\n' "$DIR"
    say "# The installer's answers, reused when it runs again."
    printf 'ZILL_DATABASE=%s\n' "$database"
    printf 'ZILL_DOMAIN=%s\nZILL_PROXY=%s\nZILL_LETSENCRYPT_EMAIL=%s\n' "$domain" "$proxy" "$email"
    printf 'ZILL_WEB_BIND=%s\nZILL_THIS_SERVER=%s\n' "$(web_bind)" "$this_server"
  } >"$tmp"
  env_file_mode "$tmp"
  mv "$tmp" "$NATIVE_ENV"
}

# The installer's database: the cluster "zillsh" on 127.0.0.1:5433, and the
# role and database zill, with the password in DATABASE_URL, given to psql on
# its standard input.
setup_database() {
  local password
  if [[ ! -d /etc/postgresql/18/zillsh ]]; then
    step "Creating Zillsh's PostgreSQL cluster, zillsh, on 127.0.0.1:$DB_PORT"
    pg_createcluster 18 zillsh --port "$DB_PORT" >>"$LOG" 2>&1 || die "pg_createcluster failed. The details are in $LOG."
    install -d -m 0755 -o postgres -g postgres /etc/postgresql/18/zillsh/conf.d
    printf "# Written by the Zillsh installer: Zillsh's API, on this server, is its only client.\nlisten_addresses = '127.0.0.1'\n" \
      >/etc/postgresql/18/zillsh/conf.d/zillsh.conf
  fi
  systemctl enable --now --quiet postgresql@18-zillsh.service
  password=$(env_get DATABASE_URL | sed -n 's|^postgres://zill:\([0-9a-f]*\)@127\.0\.0\.1:.*|\1|p')
  [[ -n $password ]] || die "DATABASE_URL in $NATIVE_ENV is not the installer's database, which ZILL_DATABASE=installer says it is."
  printf '%s\n' \
    "SELECT 'CREATE ROLE zill' WHERE NOT EXISTS (SELECT FROM pg_roles WHERE rolname = 'zill') \\gexec" \
    "ALTER ROLE zill LOGIN PASSWORD '$password';" \
    "SELECT 'CREATE DATABASE zill OWNER zill' WHERE NOT EXISTS (SELECT FROM pg_database WHERE datname = 'zill') \\gexec" |
    (cd / && runuser -u postgres -- psql -X -q -v ON_ERROR_STOP=1 -p "$DB_PORT") >>"$LOG" 2>&1 ||
    die "Could not set up the role and database zill in Zillsh's PostgreSQL. The details are in $LOG."
}

# Redis as Docker mode runs it: queued jobs survive restarts and are never
# evicted. And, since every user here reaches 127.0.0.1, the password in
# REDIS_URL. Both from a file of Zillsh's, added to the package's settings.
setup_redis() {
  local password
  password=$(env_get REDIS_URL | sed -n 's|^redis://:\([0-9a-f]*\)@.*|\1|p')
  [[ -n $password ]] || die "REDIS_URL in $NATIVE_ENV holds no password."
  changed=false
  install_file /etc/redis/zillsh.conf 0640 root:redis < <(
    say '# Written by the Zillsh installer, and read through'
    say '# /etc/systemd/system/redis-server.service.d/zillsh.conf.'
    say 'appendonly yes'
    say 'maxmemory-policy noeviction'
    printf 'requirepass %s\n' "$password"
  )
  install -d -m 0755 /etc/systemd/system/redis-server.service.d
  install_file /etc/systemd/system/redis-server.service.d/zillsh.conf 0644 root:root <<'EOF'
# Written by the Zillsh installer: Zillsh's settings, after the package's own.
# The unit is Type=notify: Ubuntu's own redis.conf says "daemonize yes", which
# its unit overrides as these flags do (packages.redis.io's needs none).
[Service]
ExecStart=
ExecStart=/usr/bin/redis-server /etc/redis/redis.conf --supervised systemd --daemonize no --include /etc/redis/zillsh.conf
EOF
  if $changed; then
    systemctl daemon-reload
    systemctl restart redis-server.service
  fi
  systemctl enable --now --quiet redis-server.service # Redis' package leaves it stopped
}

build_native() {
  as_zillsh pnpm install --frozen-lockfile >>"$LOG" 2>&1 ||
    die "Could not install Zillsh's dependencies (pnpm install). The details are in $LOG."
  as_zillsh pnpm --filter @zill/api build >>"$LOG" 2>&1 || die "Could not build Zillsh's API. The details are in $LOG."
  as_zillsh pnpm --filter @zill/web build >>"$LOG" 2>&1 || die "Could not build Zillsh's dashboard. The details are in $LOG."
}

# The units: the API on 127.0.0.1:3001, migrating first, and the dashboard on
# port 3000, on every address without a domain, as with Docker.
write_units() {
  local database_unit=''
  if [[ $database == installer ]]; then database_unit=' postgresql@18-zillsh.service'; fi
  changed=false
  install_file /etc/systemd/system/zillsh-api.service 0644 root:root <<EOF
# Written by the Zillsh installer: Zillsh's API and engine (decision 0005).
[Unit]
Description=Zillsh API
After=network-online.target redis-server.service$database_unit
Wants=network-online.target redis-server.service$database_unit

[Service]
User=zillsh
Group=zillsh
WorkingDirectory=$DIR/apps/api
# Read by systemd itself: no secret is on a command line.
EnvironmentFile=$NATIVE_ENV
Environment=PATH=$API_PATH
# Pending migrations first, as the Docker image applies them.
ExecStartPre=$TOOLS/node/bin/node dist/cli.js migrate
ExecStart=$TOOLS/node/bin/node dist/main.js
TimeoutStartSec=10min
Restart=on-failure
RestartSec=5s
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict
# Ansible keeps its temporary files in ~/.ansible.
ReadWritePaths=$ZILLSH_HOME

[Install]
WantedBy=multi-user.target
EOF
  install_file /etc/systemd/system/zillsh-web.service 0644 root:root <<EOF
# Written by the Zillsh installer: Zillsh's dashboard, which forwards /api to the API.
[Unit]
Description=Zillsh dashboard
After=network.target zillsh-api.service

[Service]
User=zillsh
Group=zillsh
WorkingDirectory=$DIR/apps/web
Environment=PATH=$TOOLS/node/bin:/usr/bin:/bin NODE_ENV=production NEXT_TELEMETRY_DISABLED=1
Environment=ZILL_API_URL=http://127.0.0.1:$API_PORT
ExecStart=$TOOLS/node/bin/node node_modules/next/dist/bin/next start -H $(web_bind) -p $WEB_PORT
Restart=on-failure
RestartSec=5s
NoNewPrivileges=yes
PrivateTmp=yes
ProtectSystem=strict

[Install]
WantedBy=multi-user.target
EOF
  if $changed; then systemctl daemon-reload; fi
  systemctl enable --quiet zillsh-api.service zillsh-web.service
}

# start_native FIRST: without Docker, after the code is fetched and the env file
# written, the services Zillsh uses, then Zillsh built and (re)started,
# migrations first. FIRST is true on a first run.
start_native() {
  if [[ $database == installer ]]; then setup_database; fi
  setup_redis
  if $1; then
    step 'Building Zillsh as zillsh (the first time, this takes several minutes)'
  else
    step 'Building Zillsh as zillsh'
  fi
  build_native
  step 'Starting Zillsh: zillsh-api, then zillsh-web'
  write_units
  systemctl restart zillsh-api.service zillsh-web.service ||
    die "Zillsh's units did not start. See: journalctl -u zillsh-api -u zillsh-web"
}

# --- Main --------------------------------------------------------------------------

main() {
  parse_args "$@"
  check_host
  # Under curl | bash the script is on stdin: questions are asked on the terminal.
  if { : </dev/tty; } 2>/dev/null; then tty=true; fi

  # The mode is chosen once (decision 0005): a later run keeps it.
  local first=true change=false installed
  installed=$(installed_mode)
  if [[ -n $installed ]]; then
    first=false
    if flag --mode && [[ $mode != "$installed" ]]; then
      die "Zillsh is installed here $(mode_words "$installed"), and the mode is chosen once: the installer doesn't switch it. To run Zillsh $(mode_words "$mode"), back up its data and install it afresh. Nothing was changed."
    fi
    mode=$installed
  else
    ask_mode
  fi
  check_mode
  if [[ $mode == native ]]; then env_file=$NATIVE_ENV; fi

  if $first; then
    $tty || $yes || say 'No terminal to ask on: using the defaults, and the flags given.'
    if [[ $mode == native ]]; then ask_database; fi
    detect_address
    ask_settings
    if [[ -n $domain ]]; then
      [[ -n $proxy ]] || proxy=nginx
      [[ $proxy == nginx ]] || email=''
    else
      proxy='' email=''
    fi
    check_this_server
    if [[ $mode == native ]]; then
      check_native_ports
      if [[ $database == own ]]; then check_database_url; fi
    fi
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
      if [[ $mode == native ]]; then
        say "Upgrading Zillsh in $DIR, with the settings saved in $NATIVE_ENV."
      else
        say "Upgrading Zillsh in $DIR, with the settings saved in its .env."
      fi
    fi
  fi
  if [[ -n $domain ]] && { $first || $change; }; then
    check_domain
    check_ports
  fi
  if $first; then
    confirm "Zillsh will be installed $(mode_words "$mode"), in $DIR:"
  elif $change && ! setting_flags; then
    confirm 'Zillsh will use these settings:'
  fi

  : >>"$LOG"
  trap 'status=$?; ((status == 0)) || printf "\nThe installer stopped. The details are in %s.\n" "$LOG" >&2' EXIT
  step 'Installing what Zillsh needs'
  apt_install ca-certificates curl git openssl
  if [[ $mode == native ]]; then install_native; else install_docker; fi
  fetch_code
  if [[ $mode == native ]]; then install_pnpm; fi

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

  if [[ $mode == native ]]; then
    start_native "$first"
  else
    if $first; then
      step 'Building and starting Zillsh (the first time, this takes several minutes)'
    else
      step 'Building and starting Zillsh'
    fi
    compose up -d --build --wait
  fi

  # The dashboard is checked from this server: an address behind NAT may not
  # answer from inside.
  step "Waiting for $public_url"
  if [[ $mode == native ]]; then
    wait_for 90 "http://127.0.0.1:$API_PORT/health" ||
      die "Zillsh's API does not answer on 127.0.0.1:$API_PORT. See: journalctl -u zillsh-api"
  fi
  case $proxy in
    '')
      if [[ $mode == native ]]; then
        wait_for 60 "http://127.0.0.1:$WEB_PORT/login" || die "Zillsh started, but its dashboard does not answer. See: journalctl -u zillsh-web"
      else
        wait_for 60 "http://127.0.0.1:$WEB_PORT/login" || die "Zillsh started, but its dashboard does not answer. See: docker compose -f $DIR/compose.prod.yml ps"
      fi
      ;;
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
  link=$(api_cli setup-token </dev/null 2>"$errors") || status=$?
  say ''
  say "Zillsh is running at $public_url"
  if ((status == 0)); then
    box 'Open this link to create the first account. It works once, for 24 hours.' "$link"
  elif ! grep -q 'Setup is already done' "$errors"; then
    rm -f "$errors"
    if [[ $mode == native ]]; then
      die "Could not create the setup link. See: journalctl -u zillsh-api"
    fi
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
  if [[ $mode == native ]]; then
    say "Zillsh runs as the systemd units zillsh-api and zillsh-web, as the user zillsh (journalctl -u zillsh-api)."
    say "Settings and secrets: $NATIVE_ENV, readable by root and the zillsh group only. Back up ZILL_SECRET_KEY: without it, the secrets Zillsh stores cannot be read."
  else
    say "Settings and secrets: $DIR/.env, readable by root only. Back up ZILL_SECRET_KEY: without it, the secrets Zillsh stores cannot be read."
  fi
  say "Run the installer again to upgrade, or to change its settings. Log: $LOG"
}

main "$@"
