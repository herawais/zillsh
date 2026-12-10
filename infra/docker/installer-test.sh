#!/usr/bin/env bash
# The installer test (T-051): install.sh's acceptance cases, each in a fresh
# container, as `curl … | sudo bash` would run it on a new server. On the host,
# with git and Docker only:
#
#   infra/docker/installer-test.sh [case …]    # 1 to 16; all of them when none given
#
# The container is the test server's image: Ubuntu 24.04, or 26.04 when
# ZILL_TESTSERVER_UBUNTU names the resolute tag (in the environment or .env).
# install.sh and the code it installs come from the last commit of the current
# branch (or ZILL_INSTALLER_REF): commit before testing. Cases 1, 3 and 8 start
# from an empty Docker data directory. The others reuse its images and build
# cache, but never Zillsh's containers, volumes, /opt/zillsh or .env.
# Each case's output, timed, goes to test-results/installer/case<N>.log.
# It runs with macOS's bash 3.2 too: keep backslash-newlines out of "$(…)",
# which that bash splits into extra words.

# The single-quoted scripts run inside the container, where they expand.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../.."

ref=${ZILL_INSTALLER_REF:-$(git rev-parse --abbrev-ref HEAD)}
ZILL_INSTALLER_GIT_DIR=$(git rev-parse --path-format=absolute --git-common-dir)
export ZILL_INSTALLER_GIT_DIR
results=test-results/installer
mkdir -p "$results"
failures=0
password='a long enough password'
# Where install.sh looks up a public address. Never the real
# checkip.amazonaws.com: a closed port here, or the stub (stub_lookup).
no_lookup=http://127.0.0.1:9/
lookup=$no_lookup

dc() { docker compose -f compose.dev.yml --profile installer-test "$@"; }
inside() { dc exec -T installer-test bash -c "$1"; }
# inside_env VAR=VALUE… -- SCRIPT: values reach the script as environment variables.
inside_env() {
  local env=()
  while [[ $1 != -- ]]; do env+=(-e "$1"); shift; done
  dc exec -T "${env[@]}" installer-test bash -c "$2"
}
installer() { git show "$ref:install.sh"; }

pass() { printf '  ok    %s\n' "$*"; }
fail() {
  printf '  FAIL  %s\n' "$*"
  failures=$((failures + 1))
}
check() { # DESCRIPTION COMMAND…
  local what=$1
  shift
  if "$@"; then pass "$what"; else fail "$what"; fi
}
expect() { # DESCRIPTION EXPECTED ACTUAL: shows the actual value when they differ
  (($# == 3)) || { fail "$1 (the check got $# arguments, not 3)"; return; }
  if [[ $3 == "$2" ]]; then pass "$1"; else fail "$1 (got: ${3:-nothing})"; fi
}

# Prefixes each line with the seconds since the case started.
stamp() {
  local line start=$SECONDS
  while IFS= read -r line; do printf '[%4ds] %s\n' $((SECONDS - start)) "$line"; done
}

# A new container. "cold" also empties the inner Docker's data; "warm" keeps
# its images and build cache (tidy removed Zillsh's containers and volumes).
fresh() {
  dc rm -sf installer-test >/dev/null 2>&1 || true
  dc up -d --wait installer-test >/dev/null 2>&1
  if [[ $1 == cold ]]; then inside 'find /var/lib/docker /var/lib/containerd -mindepth 1 -delete'; fi
}
tidy() {
  inside 'command -v docker >/dev/null || exit 0
    ids=$(docker ps -aq); [ -z "$ids" ] || docker rm -f $ids >/dev/null
    docker volume prune -af >/dev/null; docker network prune -f >/dev/null' || true
}

# run_installer LOG ARG…: install.sh on stdin, as under curl | bash, without a terminal.
# Sets $status; only the installer's steps and problems are shown.
run_installer() {
  local log=$1
  shift
  set +e
  installer | dc exec -T -e "ZILLSH_TEST_LOOKUP_URL=$lookup" installer-test bash -s -- --repo /src --ref "$ref" "$@" 2>&1 |
    stamp | tee -a "$log" | grep --line-buffered -E '==>|Warning|Error|running at'
  status=${PIPESTATUS[1]}
  set -e
}

# The same through a pseudo-terminal: ANSWERS are typed at the questions.
install_tty() {
  local log=$1 answers=$2
  installer | dc exec -T installer-test bash -c 'cat >/root/install.sh'
  set +e
  printf '%s' "$answers" |
    dc exec -T -e "ZILLSH_TEST_LOOKUP_URL=$lookup" installer-test script -qec \
      "bash -c 'cat /root/install.sh | bash -s -- --repo /src --ref $ref'" /dev/null 2>&1 |
    tr -d '\r' | stamp | tee -a "$log" | grep --line-buffered -E '==>|Warning|Error|running at|Choose|Domain|Address \[|Continue|Change them'
  status=${PIPESTATUS[1]}
  set -e
}

address() { inside "ip -4 route get 1.1.1.1 | awk '{ for (i = 1; i < NF; i++) if (\$i == \"src\") print \$(i + 1) }'"; }

# A stand-in for checkip.amazonaws.com inside the container: it answers ANSWER
# at http://127.0.0.1:8099/ip and logs each request in the journal.
stub_lookup() {
  inside_env "ANSWER=$1" -- 'mkdir -p /srv/stub && printf "%s\n" "$ANSWER" >/srv/stub/ip &&
    systemd-run --quiet --unit=lookup-stub python3 -m http.server 8099 --bind 127.0.0.1 --directory /srv/stub &&
    for i in $(seq 50); do curl -s -o /dev/null http://127.0.0.1:8099/ && break; sleep 0.2; done'
}
# stub_requests PATH: how many times install.sh asked the stub for PATH.
stub_requests() { inside "journalctl -u lookup-stub --no-pager -o cat | grep -c '\"GET $1 ' || true"; }

# The secrets' lines, and the rest of .env except the settings' lines, as hashes.
secrets_hash() { inside "grep -E '^(POSTGRES_PASSWORD|ZILL_SECRET_KEY)=' /opt/zillsh/.env | sha256sum"; }
rest_hash() {
  inside "grep -vE '^(ZILL_DOMAIN|ZILL_PROXY|ZILL_LETSENCRYPT_EMAIL|ZILL_PUBLIC_URL|ZILL_WEB_BIND|COMPOSE_PROFILES|ZILL_THIS_SERVER)=' /opt/zillsh/.env | sha256sum"
}
env_has() { # LINE…: each is a whole line of .env
  local line
  for line; do inside_env "LINE=$line" -- 'grep -qxF -- "$LINE" /opt/zillsh/.env' || return 1; done
}
link_in() { grep -o 'https\?://[^ ]*/setup?token=[A-Za-z0-9_-]*' "$1" | tail -n 1 || true; }
token_of() { printf '%s' "${1##*token=}"; }

# setup BASE TOKEN [EMAIL]: POST /api/setup; prints the status code.
setup() {
  inside_env "BASE=$1" "TOKEN=$2" "EMAIL=${3:-ada@example.test}" "PASSWORD=$password" -- \
    'curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" \
       -d "{\"name\":\"Ada\",\"email\":\"$EMAIL\",\"password\":\"$PASSWORD\",\"token\":\"$TOKEN\"}" \
       "$BASE/api/setup"'
}

# login BASE: POST /api/auth/login as the first account; prints the status code.
login() {
  inside_env "BASE=$1" "PASSWORD=$password" -- \
    'curl -s -o /dev/null -w "%{http_code}" -H "Content-Type: application/json" \
       -d "{\"email\":\"ada@example.test\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/login"'
}

# events BASE TOKEN [CURL-OPTION…]: creates the first account and a team, then
# prints the first seconds of the team's event stream through the proxy. The
# options are split on spaces: write -HHost:zill.test, not -H "Host: zill.test".
events() {
  local base=$1 token=$2
  shift 2
  inside_env "BASE=$base" "TOKEN=$token" "PASSWORD=$password" "OPTS=$*" -- '
    set -e
    jar=$(mktemp)
    curl -fsS $OPTS -c "$jar" -o /dev/null -H "Content-Type: application/json" \
      -d "{\"name\":\"Ada\",\"email\":\"ada@example.test\",\"password\":\"$PASSWORD\",\"token\":\"$TOKEN\"}" "$BASE/api/setup"
    team=$(curl -fsS $OPTS -b "$jar" -H "Content-Type: application/json" -d "{\"name\":\"Ops\"}" "$BASE/api/teams" |
      sed -n "s/.*\"id\":\"\([0-9a-f-]*\)\".*/\1/p")
    curl -sS -N $OPTS -b "$jar" --max-time 5 "$BASE/api/teams/$team/events" || true'
}

secrets_absent() { # LOG: neither generated secret appears in it
  local value
  while IFS= read -r value; do
    [[ -n $value ]] && grep -qF -- "$value" "$1" && return 1
  done < <(inside "sed -n 's/^\(POSTGRES_PASSWORD\|ZILL_SECRET_KEY\)=//p' /opt/zillsh/.env")
  return 0
}

env_is_generated() {
  inside 'f=/opt/zillsh/.env
    [ "$(stat -c %U:%G:%a $f)" = root:root:600 ] &&
    grep -qE "^POSTGRES_PASSWORD=[0-9a-f]{64}$" $f &&
    grep -qE "^ZILL_SECRET_KEY=[A-Za-z0-9+/]{43}=$" $f &&
    grep -qE "^ZILL_PUBLIC_URL=https?://" $f'
}

# What cases 1 and 2 both check after an unattended or interactive install.
check_default_install() {
  local log=$1 addr link token
  addr=$(address)
  link=$(link_in "$log")
  token=$(token_of "$link")
  check 'exits 0' test "$status" = 0
  check "prints http://$addr:3000/setup?token=…" test "${link%%\?*}" = "http://$addr:3000/setup"
  check ".env is root's, mode 0600, with the generated values" env_is_generated
  check 'no generated value appears in the output' secrets_absent "$log"
  expect 'the link answers 200' 200 "$(inside_env "URL=$link" -- 'curl -s -o /dev/null -w "%{http_code}" "$URL"')"
  expect 'POST /api/setup with its token: 201' 201 "$(setup "http://$addr:3000" "$token")"
  expect 'a second one: 409' 409 "$(setup "http://$addr:3000" "$token" other@example.test)"
}

case1() { # default, unattended
  local log=$results/case1.log
  fresh cold
  run_installer "$log" --yes
  check_default_install "$log"
  tidy
}

case2() { # the questions through a pseudo-terminal: Docker, no domain, yes
  local log=$results/case2.log before
  fresh warm
  install_tty "$log" $'1\n\n\ny\n'
  check 'asks how to install, the domain, the address and to continue' \
    grep -q 'How do you want to install Zillsh' "$log"
  check_default_install "$log"
  before=$(inside 'sha256sum /opt/zillsh/.env')
  : >"$log.again"
  install_tty "$log.again" ''
  check 'a second run exits 0' test "$status" = 0
  check 'a second run asks only whether to change the settings' bash -c \
    "grep -q 'Change them? \\[y/N\\]' '$log.again' && ! grep -qE 'Choose \\[|Domain: |Address \\[|Continue\\?' '$log.again'"
  check 'a second run keeps the same .env' test "$(inside 'sha256sum /opt/zillsh/.env')" = "$before"
  tidy
}

case3() { # without Docker
  local log=$results/case3.log
  fresh cold
  run_installer "$log" --mode native
  check 'exits 0' test "$status" = 0
  check 'says it comes in a later release' grep -q 'comes in a later release' "$log"
  check 'installs nothing: no Docker, no /opt/zillsh' \
    inside '! command -v docker && ! dpkg -s docker-ce >/dev/null 2>&1 && [ ! -e /opt/zillsh ] && [ ! -e /var/log/zillsh-install.log ]'
}

case4() { # a second run after the account exists
  local log=$results/case4.log addr before
  fresh warm
  run_installer "$log" --yes
  addr=$(address)
  expect 'the first account is created' 201 "$(setup "http://$addr:3000" "$(token_of "$(link_in "$log")")")"
  before=$(inside 'sha256sum /opt/zillsh/.env')
  : >"$log.again"
  run_installer "$log.again" --yes
  check 'the second run exits 0' test "$status" = 0
  check 'it prints the address' grep -q "Zillsh is running at http://$addr:3000" "$log.again"
  check 'it prints no link' bash -c "! grep -q 'setup?token=' '$log.again'"
  check '.env is byte-for-byte unchanged' test "$(inside 'sha256sum /opt/zillsh/.env')" = "$before"
  expect 'the account still signs in' 200 "$(login "http://$addr:3000")"
  tidy
}

case5() { # two runs before any account
  local log=$results/case5.log addr first second
  fresh warm
  run_installer "$log" --yes
  first=$(link_in "$log")
  : >"$log.again"
  run_installer "$log.again" --yes
  second=$(link_in "$log.again")
  addr=$(address)
  check 'both runs print a link, and they differ' test -n "$first" -a -n "$second" -a "$first" != "$second"
  expect 'the first token gets 403' 403 "$(setup "http://$addr:3000" "$(token_of "$first")")"
  expect 'the second token works: 201' 201 "$(setup "http://$addr:3000" "$(token_of "$second")")"
  tidy
}

only_local_3000() { # the dashboard's port listens on 127.0.0.1 only
  inside 'out=$(ss -Hltn "sport = :3000"); [ -n "$out" ] && ! printf "%s\n" "$out" | awk "{ print \$4 }" | grep -qv "^127\.0\.0\.1:"'
}

case6() { # a domain, with Nginx
  local log=$results/case6.log frames
  fresh warm
  run_installer "$log" --domain zill.test --proxy nginx --yes
  check 'exits 0' test "$status" = 0
  check 'Nginx runs with the zillsh site' \
    inside 'systemctl is-active --quiet nginx && [ -L /etc/nginx/sites-enabled/zillsh ] && grep -q "server_name zill.test" /etc/nginx/sites-available/zillsh'
  # Before the first account, / leads through /login to the setup page.
  check "curl -H 'Host: zill.test' http://127.0.0.1/ reaches the dashboard" \
    inside 'curl -fsSL -H "Host: zill.test" http://127.0.0.1/ | grep -q "Open the setup link the installer printed"'
  check "the dashboard's port listens only on 127.0.0.1" only_local_3000
  check "certbot's failure is reported" grep -q "Let's Encrypt gave no certificate for zill.test" "$log"
  check 'it finishes with the http:// address' grep -q 'Zillsh is running at http://zill.test' "$log"
  frames=$(events http://127.0.0.1 "$(token_of "$(link_in "$log")")" -HHost:zill.test)
  check 'live updates stream through Nginx (curl -N shows the ready frame)' grep -q '^event: ready' <<<"$frames"
  tidy
}

case7() { # a domain, with Caddy
  local log=$results/case7.log frames
  fresh warm
  run_installer "$log" --domain zill.test --proxy caddy --yes
  check 'exits 0' test "$status" = 0
  check 'the caddy container runs, on 80 and 443' \
    inside 'cd /opt/zillsh && [ "$(docker compose -f compose.prod.yml ps caddy --format "{{.State}}")" = running ] &&
      ss -Hltn "sport = :80" | grep -q . && ss -Hltn "sport = :443" | grep -q .'
  check "the dashboard's port listens only on 127.0.0.1" only_local_3000
  check 'ZILL_PUBLIC_URL is https://zill.test' inside 'grep -qx "ZILL_PUBLIC_URL=https://zill.test" /opt/zillsh/.env'
  # zill.test can get no certificate here, so the stream is checked through Caddy
  # under a .localhost name, which Caddy serves with its own local certificate.
  inside 'cd /opt/zillsh && sed -i "s/^ZILL_DOMAIN=.*/ZILL_DOMAIN=zill.localhost/" .env &&
    docker compose -f compose.prod.yml up -d caddy >/dev/null 2>&1 && sleep 5'
  frames=$(events https://zill.localhost "$(token_of "$(link_in "$log")")" -k --resolve zill.localhost:443:127.0.0.1)
  check 'live updates stream through Caddy (curl -N shows the ready frame)' grep -q '^event: ready' <<<"$frames"
  tidy
}

case8() { # another host
  local log=$results/case8.log out
  set +e
  out=$(installer | dc run --rm -T installer-test-jammy bash -c '
    bash -s -- --yes; echo "exit=$?"
    [ -e /opt/zillsh ] && echo "changed: /opt/zillsh"
    command -v docker >/dev/null && echo "changed: docker"
    [ -e /var/log/zillsh-install.log ] && echo "changed: the log"
    [ -e /etc/apt/sources.list.d/docker.list ] && echo "changed: apt sources"
    true' 2>&1)
  set -e
  printf '%s\n' "$out" >"$log"
  check 'stops with an error' grep -q '^exit=1$' "$log"
  check 'says it installs on Ubuntu 24.04 and 26.04 only' grep -q 'Ubuntu 24.04 and 26.04 only, and this is Ubuntu 22' "$log"
  check 'changes nothing' bash -c "! grep -q '^changed:' '$log'"
}

case9() { # static checks
  check 'shellcheck passes on install.sh and this script' \
    docker compose -f compose.dev.yml run --rm --no-deps dev shellcheck install.sh infra/docker/installer-test.sh
  check 'compose.prod.yml is valid without the caddy profile' \
    env POSTGRES_PASSWORD=x ZILL_SECRET_KEY=x ZILL_PUBLIC_URL=http://x docker compose -f compose.prod.yml config -q
  check 'compose.prod.yml is valid with the caddy profile' \
    env POSTGRES_PASSWORD=x ZILL_SECRET_KEY=x ZILL_PUBLIC_URL=http://x ZILL_DOMAIN=zill.test \
    docker compose -f compose.prod.yml --profile caddy config -q
}

case10() { # a private address: the public one from the lookup (T-055)
  local log=$results/case10.log
  fresh warm
  stub_lookup 203.0.113.7
  lookup=http://127.0.0.1:8099/ip
  run_installer "$log" --yes
  check 'exits 0' test "$status" = 0
  check 'it says the address came from the lookup' grep -q 'sees its public one as 203.0.113.7' "$log"
  expect 'the link uses the public address' http://203.0.113.7:3000/setup "$(link_in "$log" | cut -d'?' -f1)"
  check 'ZILL_PUBLIC_URL is http://203.0.113.7:3000' env_has ZILL_PUBLIC_URL=http://203.0.113.7:3000
  check 'it notes the firewall (port 3000) and a static address' \
    grep -q 'security group) allow TCP port 3000.*Elastic IP' "$log"
  expect 'it asked the lookup once' 1 "$(stub_requests /ip)"
  tidy
}

case11() { # the lookup fails: the private address, with the warning (T-055)
  local log=$results/case11.log addr
  fresh warm
  stub_lookup 203.0.113.7
  lookup=http://127.0.0.1:8099/missing # the stub answers 404
  run_installer "$log" --yes
  addr=$(address)
  check 'exits 0' test "$status" = 0
  expect 'it asked the lookup' 1 "$(stub_requests /missing)"
  check 'it says the lookup gave no public address' grep -q 'gave no public address' "$log"
  expect 'the link falls back to the private address' "http://$addr:3000/setup" "$(link_in "$log" | cut -d'?' -f1)"
  check 'it warns that the address is private' grep -q "Warning: $addr is a private address" "$log"
  tidy
}

case12() { # --address: used as given, no lookup (T-055)
  local log=$results/case12.log
  fresh warm
  stub_lookup 203.0.113.7
  lookup=http://127.0.0.1:8099/ip
  run_installer "$log" --yes --address 198.51.100.4
  check 'exits 0' test "$status" = 0
  check 'it says the address came from --address' grep -q 'Address: 198.51.100.4, from --address' "$log"
  expect 'the link uses it' http://198.51.100.4:3000/setup "$(link_in "$log" | cut -d'?' -f1)"
  check 'ZILL_PUBLIC_URL is http://198.51.100.4:3000' env_has ZILL_PUBLIC_URL=http://198.51.100.4:3000
  expect 'no lookup happened' 0 "$(stub_requests /ip)"
  tidy
}

case13() { # a bare-address install, then a later run adds a domain with Nginx (T-055)
  local log=$results/case13.log addr secrets rest
  fresh warm
  run_installer "$log" --yes
  addr=$(address)
  expect 'the first account is created' 201 "$(setup "http://$addr:3000" "$(token_of "$(link_in "$log")")")"
  secrets=$(secrets_hash) rest=$(rest_hash)
  : >"$log.again"
  run_installer "$log.again" --domain zill.test --proxy nginx --yes
  check 'the later run exits 0' test "$status" = 0
  check '.env holds the new settings' env_has ZILL_DOMAIN=zill.test ZILL_PROXY=nginx \
    ZILL_PUBLIC_URL=http://zill.test ZILL_WEB_BIND=127.0.0.1 COMPOSE_PROFILES=
  expect 'the secrets are unchanged, byte for byte' "$secrets" "$(secrets_hash)"
  expect 'so is the rest of .env, besides the settings' "$rest" "$(rest_hash)"
  check 'the zillsh Nginx site works' \
    inside 'curl -fsS -H "Host: zill.test" http://127.0.0.1/login | grep -q "Log in"'
  check "the dashboard's port listens only on 127.0.0.1" only_local_3000
  expect 'the account created before still signs in' 200 "$(login http://127.0.0.1:3000)"
  tidy
}

case14() { # a later run switches Nginx to Caddy, and another back (T-055)
  local log=$results/case14.log secrets
  fresh warm
  run_installer "$log" --domain zill.test --proxy nginx --yes
  expect 'the first account is created' 201 "$(setup http://127.0.0.1:3000 "$(token_of "$(link_in "$log")")")"
  secrets=$(secrets_hash)
  : >"$log.again"
  run_installer "$log.again" --proxy caddy --yes
  check 'the switch to Caddy exits 0' test "$status" = 0
  check 'the zillsh Nginx site is gone' \
    inside '[ ! -e /etc/nginx/sites-enabled/zillsh ] && [ ! -e /etc/nginx/sites-available/zillsh ]'
  check 'Nginx stays installed, stopped' inside 'dpkg -s nginx >/dev/null && ! systemctl is-active --quiet nginx'
  check 'Caddy holds ports 80 and 443, Nginx neither' \
    inside 'cd /opt/zillsh && [ "$(docker compose -f compose.prod.yml ps caddy --format "{{.State}}")" = running ] &&
      ss -Hltnp "sport = :80" | grep -q docker-proxy && ss -Hltnp "sport = :443" | grep -q docker-proxy &&
      ! ss -Hltnp "( sport = :80 or sport = :443 )" | grep -q nginx'
  check 'ZILL_PUBLIC_URL is https://zill.test' env_has ZILL_PUBLIC_URL=https://zill.test ZILL_PROXY=caddy COMPOSE_PROFILES=caddy
  expect 'the secrets are unchanged' "$secrets" "$(secrets_hash)"
  expect 'the data is kept: the account still signs in' 200 "$(login http://127.0.0.1:3000)"

  : >"$log.back"
  run_installer "$log.back" --proxy nginx --yes
  check 'the switch back to Nginx exits 0' test "$status" = 0
  check "Caddy's container is gone" \
    inside '[ -z "$(docker ps -aq --filter label=com.docker.compose.service=caddy)" ]'
  check 'the zillsh Nginx site works again' \
    inside 'curl -fsS -H "Host: zill.test" http://127.0.0.1/login | grep -q "Log in"'
  check 'ZILL_PUBLIC_URL is http://zill.test until Nginx has a certificate' \
    env_has ZILL_PUBLIC_URL=http://zill.test ZILL_PROXY=nginx COMPOSE_PROFILES=
  expect 'the secrets are still unchanged' "$secrets" "$(secrets_hash)"
  expect 'the account still signs in' 200 "$(login http://127.0.0.1:3000)"
  tidy
}

case15() { # an interactive later run answering "n" (T-055)
  local log=$results/case15.log before
  fresh warm
  run_installer "$log" --yes
  before=$(inside 'sha256sum /opt/zillsh/.env')
  : >"$log.again"
  install_tty "$log.again" $'n\n'
  check 'the later run exits 0' test "$status" = 0
  check 'it shows the saved settings and asks "Change them? [y/N]"' \
    bash -c "grep -q 'with these settings:' '$log.again' && grep -q 'Change them? \\[y/N\\]' '$log.again'"
  check 'nothing changes: .env is byte-identical' test "$(inside 'sha256sum /opt/zillsh/.env')" = "$before"
  tidy
}

# SSH as a real Ubuntu server has it, where the test image has its own: the
# package's host keys, and root may log in with a key.
real_ssh() {
  inside 'rm -f /etc/ssh/sshd_config.d/zill.conf && systemctl unmask --quiet ssh.service ssh.socket &&
    systemctl daemon-reload && systemctl start ssh.socket'
}

# The API as the first account, through the dashboard on 127.0.0.1:3000, with
# a session kept in the container. api_login TOKEN creates the account and a
# team; then api METHOD PATH [JSON] prints the body, and PATH may use $TEAM.
api_login() {
  inside_env "TOKEN=$1" "PASSWORD=$password" -- '
    set -e
    curl -fsS -c /root/jar -o /dev/null -H "Content-Type: application/json" \
      -d "{\"name\":\"Ada\",\"email\":\"ada@example.test\",\"password\":\"$PASSWORD\",\"token\":\"$TOKEN\"}" \
      http://127.0.0.1:3000/api/setup
    curl -fsS -b /root/jar -H "Content-Type: application/json" -d "{\"name\":\"Ops\"}" http://127.0.0.1:3000/api/teams |
      sed -n "s/.*\"id\":\"\([0-9a-f-]*\)\".*/\1/p" >/root/team'
}
api() {
  inside_env "METHOD=$1" "URLPATH=$2" "BODY=${3:-}" -- '
    path=$(printf "%s" "$URLPATH" | sed "s/\$TEAM/$(cat /root/team)/")
    curl -sS -b /root/jar -X "$METHOD" ${BODY:+-H "Content-Type: application/json" -d "$BODY"} "http://127.0.0.1:3000/api$path"'
}
# FIELD: the first value of that name in JSON, a string or a scalar.
json() { grep -o "\"$1\":\"\{0,1\}[^\",}]*" | head -n 1 | sed 's/^"[^"]*":"\{0,1\}//'; }
zillsh_lines() { inside "grep -c ' zillsh-this-server\$' /root/.ssh/authorized_keys || true"; }
zillsh_key() { inside "sed -n 's/^from=\"[^\"]*\" \(ssh-ed25519 [^ ]*\) zillsh-this-server\$/\1/p' /root/.ssh/authorized_keys"; }
ssh_settings_hash() { inside 'find /etc/ssh -type f -exec sha256sum {} + | sort | sha256sum'; }
# roles_take VERSION: the Ansible roles at $ref list that Ubuntu release in
# common_ubuntu_releases. Until they do, server_bootstrap refuses the server.
roles_take() {
  git show "$ref:infra/ansible/roles/common/defaults/main.yml" | grep '^common_ubuntu_releases:' | grep -qF "\"$1\""
}

case16() { # this server: a team adds it, and its bootstrap reaches Ready here (T-056),
  # or, on a release the roles do not take yet, gets their refusal
  local log=$results/case16.log server state='' i key settings run version supported=false
  fresh warm
  version=$(inside '. /etc/os-release && printf %s "$VERSION_ID"')
  if roles_take "$version"; then supported=true; fi
  real_ssh
  run_installer "$log" --this-server --yes
  check 'exits 0' test "$status" = 0
  check 'it says root accepts the key from Zillsh'"'"'s network only' grep -q "accepts Zillsh's key from 172.30.86.0/24 only" "$log"
  expect "root's authorized_keys holds exactly one Zillsh line" 1 "$(zillsh_lines)"
  check 'that line has from= with the pinned subnet' \
    inside 'grep -qxE "from=\"172\.30\.86\.0/24\" ssh-ed25519 [A-Za-z0-9+/]+=* zillsh-this-server" /root/.ssh/authorized_keys'
  check 'ZILL_THIS_SERVER=yes' env_has ZILL_THIS_SERVER=yes

  api_login "$(token_of "$(link_in "$log")")"
  expect 'GET this-server: available' '{"available":true}' "$(api GET '/teams/$TEAM/this-server')"
  server=$(api POST '/teams/$TEAM/this-server' '{"name":"This server"}')
  check 'adding it gives host.docker.internal, as root, bootstrapping' \
    grep -q '"host":"host.docker.internal","port":22,"user":"root","status":"bootstrapping"' <<<"$server"
  server=$(json id <<<"$server")
  for ((i = 0; i < 180; i++)); do # up to 15 minutes
    state=$(api GET "/teams/\$TEAM/servers/$server" | json status)
    [[ $state == bootstrapping ]] || break
    sleep 5
  done
  printf '  (bootstrap ended as %s after about %ds)\n' "${state:-nothing}" $((i * 5))
  if [[ $state != ready ]]; then # the run's log, and whether names resolve here
    run=$(api GET "/teams/\$TEAM/servers/$server/runs" | json id)
    api GET "/teams/\$TEAM/servers/$server/runs/$run" >"$log.bootstrap" || true
    inside 'getent hosts deb.debian.org archive.ubuntu.com github.com' >>"$log.bootstrap" 2>&1 || true
  fi
  if $supported; then
    expect 'its bootstrap reaches Ready, on this container itself' ready "$state"
  else # it reached the server over SSH, and the roles turned the release down
    expect "its bootstrap fails: the roles don't take Ubuntu $version yet" failed "$state"
    check 'the run says why' grep -q "this server runs Ubuntu $version" "$log.bootstrap"
  fi
  check "Zillsh's containers are all still healthy" inside 'cd /opt/zillsh &&
    [ "$(docker compose -f compose.prod.yml ps --format "{{.Service}} {{.Health}}" | sort | paste -sd " " -)" = "api healthy postgres healthy redis healthy web healthy" ]'
  expect 'the dashboard still answers on its port' 200 \
    "$(inside_env "ADDR=$(address)" -- 'curl -s -o /dev/null -w "%{http_code}" "http://$ADDR:3000/login"')"
  if $supported; then
    check 'Nginx and native Postgres run' inside 'systemctl is-active --quiet nginx && pg_lsclusters --no-header | grep -q " online "'
  fi
  expect "root's authorized_keys still holds exactly one Zillsh line" 1 "$(zillsh_lines)"

  key=$(zillsh_key)
  : >"$log.again"
  run_installer "$log.again" --yes
  check 'a later run exits 0' test "$status" = 0
  expect 'it replaces the key: still one Zillsh line' 1 "$(zillsh_lines)"
  check 'with a new key' test "$(zillsh_key)" != "$key"
  expect "the added server holds the new key" "$(zillsh_key) zill" "$(api GET "/teams/\$TEAM/servers/$server" | json publicKey)"

  : >"$log.off"
  run_installer "$log.off" --no-this-server --yes
  check 'turning it off exits 0' test "$status" = 0
  expect "root's authorized_keys has no Zillsh line" 0 "$(zillsh_lines)"
  expect 'GET this-server: not available' '{"available":false}' "$(api GET '/teams/$TEAM/this-server')"
  check 'ZILL_THIS_SERVER=no' env_has ZILL_THIS_SERVER=no

  inside 'printf "PermitRootLogin no\n" >/etc/ssh/sshd_config.d/10-no-root.conf'
  settings=$(ssh_settings_hash)
  : >"$log.noroot"
  run_installer "$log.noroot" --this-server --yes
  check 'with PermitRootLogin no, a run with --this-server exits 0' test "$status" = 0
  check 'it says why it leaves the option off' grep -q 'left off: sshd -T shows permitrootlogin no' "$log.noroot"
  expect 'no Zillsh line' 0 "$(zillsh_lines)"
  expect "SSH's settings are unchanged" "$settings" "$(ssh_settings_hash)"
  check 'ZILL_THIS_SERVER stays no' env_has ZILL_THIS_SERVER=no
  tidy
}

# Cold cases first, so the warm ones reuse case 1's images.
cases=("$@")
((${#cases[@]})) || cases=(9 3 8 1 2 4 5 6 7 10 11 12 13 14 15 16)
dc build installer-test
release=$(docker run --rm "$(dc config --images installer-test)" sh -c '. /etc/os-release && printf %s "$PRETTY_NAME"')
printf 'install.sh from %s, on %s; logs in %s\n' "$ref" "$release" "$results"
# Leftovers of an interrupted run would restart with the next case's Docker.
tidy
trap tidy EXIT
for n in "${cases[@]}"; do
  declare -F "case$n" >/dev/null || { printf 'No case %s.\n' "$n" >&2; exit 2; }
  rm -f "$results/case$n".log*
  printf '\nCase %s\n' "$n"
  lookup=$no_lookup
  started=$SECONDS
  "case$n"
  printf '  case %s took %ds\n' "$n" $((SECONDS - started))
done
tidy
trap - EXIT
dc rm -sf installer-test >/dev/null 2>&1 || true
printf '\n%s\n' "$( ((failures)) && echo "$failures check(s) failed." || echo 'All checks passed.')"
((failures == 0))
