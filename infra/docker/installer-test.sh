#!/usr/bin/env bash
# The installer test (T-051): install.sh's acceptance cases, each in a fresh
# container, as `curl … | sudo bash` would run it on a new server. On the host,
# with git and Docker only:
#
#   infra/docker/installer-test.sh [case …]    # 1 to 24; all of them when none given
#
# The container is the test server's image: Ubuntu 24.04, or 26.04 when
# ZILL_TESTSERVER_UBUNTU names the resolute tag (in the environment or .env).
# install.sh and the code it installs come from the last commit of the current
# branch (or ZILL_INSTALLER_REF): commit before testing. Cases 1, 3 and 8 start
# from an empty Docker data directory. The others reuse its images and build
# cache, but never Zillsh's containers, volumes, /opt/zillsh or .env. Cases 17
# to 20 install without Docker (decision 0005); 17 also starts the test server,
# and 18 the dev stack's postgres, as a PostgreSQL of the operator's own. Cases
# 22 (Docker) and 23 (without) test releases and the updater (decision 0012),
# from repositories made on the host in a temporary folder, with tags made from
# that commit (make_releases). A release's images (decision 0014) never come
# from Docker Hub here: from registry.invalid, which no install reaches, or in
# case 24 from the test's own registry (use_registry).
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
# Where install.sh downloads a release's images from, as ZILL_REGISTRY in its
# environment (compose.prod.yml). Never Docker Hub: a registry no install
# reaches, so a release is built, or the test's own (use_registry).
no_registry=registry.invalid/zillsh
registry=$no_registry

dc() { docker compose -f compose.dev.yml --profile installer-test "$@"; }
inside() { dc exec -T installer-test bash -c "$1"; }
# inside_env VAR=VALUE… -- SCRIPT: values reach the script as environment variables.
inside_env() {
  local env=()
  while [[ $1 != -- ]]; do env+=(-e "$1"); shift; done
  dc exec -T "${env[@]}" installer-test bash -c "$2"
}
installer() { git show "$ref:install.sh"; }
# Where install.sh takes the code from; a case may change it (reset per case).
code_args=(--repo /src --ref "$ref")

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
  installer | dc exec -T -e "ZILLSH_TEST_LOOKUP_URL=$lookup" -e "ZILL_REGISTRY=$registry" installer-test bash -s -- "${code_args[@]}" "$@" 2>&1 |
    stamp | tee -a "$log" | grep --line-buffered -E '==>|Warning|Error|running at'
  status=${PIPESTATUS[1]}
  set -e
}

# The same through a pseudo-terminal and sudo: ANSWERS are typed at the
# questions. On 26.04, sudo is sudo-rs, which stops any process but its own
# that reads the terminal.
install_tty() {
  local log=$1 answers=$2
  installer | dc exec -T installer-test bash -c 'cat >/root/install.sh'
  set +e
  printf '%s' "$answers" |
    dc exec -T -e "ZILLSH_TEST_LOOKUP_URL=$lookup" -e "ZILL_REGISTRY=$registry" installer-test script -qec \
      "bash -c 'cat /root/install.sh | sudo env ZILLSH_TEST_LOOKUP_URL=\$ZILLSH_TEST_LOOKUP_URL ZILL_REGISTRY=\$ZILL_REGISTRY bash -s -- ${code_args[*]}'" /dev/null 2>&1 |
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
# The first link in a log; without a domain, the localhost one follows it.
link_in() { grep -o 'https\?://[^ ]*/setup?token=[A-Za-z0-9_-]*' "$1" | head -n 1 || true; }
# The link on the line after "Or, in a browser on this machine:".
localhost_link_in() {
  grep -A 1 '| Or, in a browser on this machine: ' "$1" | tail -n 1 |
    grep -o 'https\?://[^ ]*/setup?token=[A-Za-z0-9_-]*' || true
}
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

# about BASE [CURL-OPTION…]: GET /api/about as the first account; prints the answer.
about() {
  local base=$1
  shift
  inside_env "BASE=$base" "PASSWORD=$password" "OPTS=$*" -- '
    set -e
    jar=$(mktemp)
    curl -fsS $OPTS -c "$jar" -o /dev/null -H "Content-Type: application/json" \
      -d "{\"email\":\"ada@example.test\",\"password\":\"$PASSWORD\"}" "$BASE/api/auth/login"
    curl -fsS $OPTS -b "$jar" "$BASE/api/about"'
}

matches_all() { # TEXT PATTERN…: TEXT holds each extended regular expression
  local text=$1 pattern
  shift
  for pattern; do grep -qE -- "$pattern" <<<"$text" || return 1; done
}

# check_about BASE MODE [CURL-OPTION…]: the About page's build, after the first
# account exists: the version, the commit of $ref, the build's date and MODE.
check_about() {
  local base=$1 mode=$2 body version commit
  shift 2
  body=$(about "$base" "$@" || true)
  version=$(git show "$ref:package.json" | sed -n 's/^  "version": "\(.*\)",$/\1/p')
  commit=$(git rev-parse --short=7 "$ref")
  check "GET /api/about: version $version, commit $commit, the build's date, mode $mode" matches_all "$body" \
    "\"version\":\"$version\"" "\"commit\":\"${commit}[0-9a-f]*\"" '"builtAt":"[0-9]{4}-[0-9]{2}-[0-9]{2}T' "\"mode\":\"$mode\""
}

secrets_absent() { # LOG: neither generated secret appears in it
  local value
  while IFS= read -r value; do
    [[ -n $value ]] && grep -qF -- "$value" "$1" && return 1
  done < <(inside "sed -n 's/^\(POSTGRES_PASSWORD\|REDIS_PASSWORD\|ZILL_SECRET_KEY\)=//p' /opt/zillsh/.env")
  return 0
}

redis_wants_password() { # with Docker: nothing without it, and the health check's own works
  inside 'cd /opt/zillsh &&
    docker compose -f compose.prod.yml exec -T redis sh -c "unset REDISCLI_AUTH; redis-cli ping" 2>&1 | grep -q NOAUTH &&
    [ "$(docker compose -f compose.prod.yml exec -T redis redis-cli ping)" = PONG ] &&
    ! docker compose -f compose.prod.yml exec -T redis sh -c "tr \"\\0\" \" \" </proc/1/cmdline" | grep -qE "[0-9a-f]{64}"'
}

env_is_generated() {
  inside 'f=/opt/zillsh/.env
    [ "$(stat -c %U:%G:%a $f)" = root:root:600 ] &&
    grep -qE "^POSTGRES_PASSWORD=[0-9a-f]{64}$" $f &&
    grep -qE "^REDIS_PASSWORD=[0-9a-f]{64}$" $f &&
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
  check 'Redis asks for its password, which is no argument of its process' redis_wants_password
  expect 'the link answers 200' 200 "$(inside_env "URL=$link" -- 'curl -s -o /dev/null -w "%{http_code}" "$URL"')"
  expect 'POST /api/setup with its token: 201' 201 "$(setup "http://$addr:3000" "$token")"
  expect 'a second one: 409' 409 "$(setup "http://$addr:3000" "$token" other@example.test)"
  check_about "http://$addr:3000" docker
  expect "the API's container runs rclone 1.76.0" 'rclone v1.76.0' \
    "$(inside 'cd /opt/zillsh && docker compose -f compose.prod.yml exec -T api rclone version | head -n 1')"
}

case1() { # default, unattended
  local log=$results/case1.log
  fresh cold
  run_installer "$log" --yes
  check_default_install "$log"
  expect 'then "Or, in a browser on this machine:" and the same link at http://localhost:3000' \
    "http://localhost:3000/setup?token=$(token_of "$(link_in "$log")")" "$(localhost_link_in "$log")"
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
  # Enter, not nothing: through sudo-rs, an end of input is never passed on.
  install_tty "$log.again" $'\n'
  check 'a second run exits 0' test "$status" = 0
  check 'a second run asks only whether to change the settings' bash -c \
    "grep -q 'Change them? \\[y/N\\]' '$log.again' && ! grep -qE 'Choose \\[|Domain: |Address \\[|Continue\\?' '$log.again'"
  check 'a second run keeps the same .env' test "$(inside 'sha256sum /opt/zillsh/.env')" = "$before"
  tidy
}

case3() { # flags that don't go with the mode, refused before anything changes
  local log=$results/case3.log
  fresh cold
  run_installer "$log" --mode native --domain zill.test --proxy caddy --yes
  check 'without Docker, --proxy caddy stops with an error' test "$status" = 1
  check 'it says Caddy runs only in Docker' grep -q 'Caddy runs only in Docker' "$log"
  : >"$log.docker"
  run_installer "$log.docker" --mode docker --database-url postgres://zill:secret@db.example.test:5432/zill --yes
  check 'with Docker, --database-url stops with an error' test "$status" = 1
  check 'it says the flag is for installing without Docker' grep -q -- '--database-url is for installing without Docker' "$log.docker"
  check 'installs nothing: no Docker, no /opt/zillsh, no zillsh user, no Node, no log' nothing_installed
}

nothing_installed() {
  inside '! command -v docker && ! dpkg -s docker-ce >/dev/null 2>&1 && [ ! -e /opt/zillsh ] && [ ! -e /etc/zillsh ] &&
    ! id zillsh >/dev/null 2>&1 && [ ! -e /usr/local/lib/zillsh ] && [ ! -e /var/log/zillsh-install.log ]'
}

case4() { # a second run after the account exists
  local log=$results/case4.log addr before rest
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
  # A .env from before Redis had a password: the next run, an update's too, adds one.
  rest=$(inside 'grep -v "^REDIS_PASSWORD=" /opt/zillsh/.env | sha256sum')
  inside 'sed -i "/^REDIS_PASSWORD=/d" /opt/zillsh/.env'
  : >"$log.older"
  run_installer "$log.older" --yes
  check 'a run without REDIS_PASSWORD in .env exits 0' test "$status" = 0
  check '.env has a generated one again' env_is_generated
  check 'every other line of .env is as it was' test "$(inside 'grep -v "^REDIS_PASSWORD=" /opt/zillsh/.env | sha256sum')" = "$rest"
  check 'Redis asks for the new one' redis_wants_password
  check 'it does not appear in the output' secrets_absent "$log.older"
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
  expect 'the link is the domain'"'"'s' http://zill.test/setup "$(link_in "$log" | cut -d'?' -f1)"
  check 'there is no localhost line' bash -c "! grep -q -e 'on this machine:' -e '//localhost:3000/setup' '$log'"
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
  check 'shellcheck passes on install.sh, scripts/release.sh and this script' \
    docker compose -f compose.dev.yml run --rm --no-deps dev shellcheck install.sh scripts/release.sh infra/docker/installer-test.sh
  check 'compose.prod.yml is valid without the caddy profile' \
    env POSTGRES_PASSWORD=x REDIS_PASSWORD=x ZILL_SECRET_KEY=x ZILL_PUBLIC_URL=http://x docker compose -f compose.prod.yml config -q
  check 'compose.prod.yml is valid with the caddy profile' \
    env POSTGRES_PASSWORD=x REDIS_PASSWORD=x ZILL_SECRET_KEY=x ZILL_PUBLIC_URL=http://x ZILL_DOMAIN=zill.test \
    docker compose -f compose.prod.yml --profile caddy config -q
  expect "compose.prod.yml's images: docker.io/herawais's, tagged ZILL_IMAGE_TAG" \
    'docker.io/herawais/zillsh-api:0.11.0 docker.io/herawais/zillsh-web:0.11.0' "$(prod_images 0.11.0)"
  check 'actionlint 1.7.12 passes on the release workflow' \
    docker run --rm -v "$PWD:/repo:ro" -w /repo rhysd/actionlint:1.7.12
}
prod_images() { # TAG: the API's and the dashboard's images in compose.prod.yml
  env POSTGRES_PASSWORD=x REDIS_PASSWORD=x ZILL_SECRET_KEY=x ZILL_PUBLIC_URL=http://x ZILL_IMAGE_TAG="$1" \
    docker compose -f compose.prod.yml config --images api web | grep -E '/zillsh-(api|web):' | sort | paste -sd ' ' -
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

case21() { # a Docker install refuses --mode native, before anything changes
  local log=$results/case21.log before
  fresh warm
  run_installer "$log" --yes
  check 'the Docker install exits 0' test "$status" = 0
  before=$(inside 'sha256sum /opt/zillsh/.env')
  : >"$log.again"
  run_installer "$log.again" --mode native --yes
  check 'a later run with --mode native stops with an error' test "$status" = 1
  check 'it says the mode is chosen once, and that switching takes a backup and a fresh install' \
    grep -q 'installed here with Docker, and the mode is chosen once.*back up its data and install it afresh' "$log.again"
  check 'nothing changed: .env, and no zillsh user, /etc/zillsh or Node' bash -c \
    "test \"\$1\" = \"$before\"" _ "$(inside 'sha256sum /opt/zillsh/.env')"
  check '…' inside '[ ! -e /etc/zillsh ] && ! id zillsh >/dev/null 2>&1 && [ ! -e /usr/local/lib/zillsh ]'
  tidy
}

# --- Without Docker (decision 0005) ----------------------------------------------

native_env=/etc/zillsh/zillsh.env

native_env_has() { # LINE…: each is a whole line of the env file
  local line
  for line; do inside_env "LINE=$line" -- 'grep -qxF -- "$LINE" /etc/zillsh/zillsh.env' || return 1; done
}

native_env_ok() { # its owner and mode, and the API's settings
  inside 'f=/etc/zillsh/zillsh.env
    [ "$(stat -c %U:%G:%a $f)" = root:zillsh:640 ] && [ "$(stat -c %U:%G:%a /etc/zillsh)" = root:zillsh:750 ] &&
    grep -qx "NODE_ENV=production" $f && grep -qx "HOST=127.0.0.1" $f && grep -qx "PORT=3001" $f &&
    grep -qx "ZILL_ANSIBLE_DIR=/opt/zillsh/infra/ansible" $f && grep -qx "ZILL_THIS_SERVER_HOST=127.0.0.1" $f &&
    grep -qE "^DATABASE_URL=postgres://" $f && grep -qE "^REDIS_URL=redis://:[0-9a-f]{64}@127\.0\.0\.1:6379$" $f &&
    grep -qE "^ZILL_SECRET_KEY=[A-Za-z0-9+/]{43}=$" $f && grep -qE "^ZILL_PUBLIC_URL=https?://" $f'
}

# FILE…: none holds a secret of the env file (the database's password, Redis'
# password, ZILL_SECRET_KEY).
native_secrets_absent() {
  local value file
  while IFS= read -r value; do
    [[ -n $value ]] || continue
    for file; do grep -qF -- "$value" "$file" && return 1; done
  done < <(inside "sed -n 's|^DATABASE_URL=postgres://[^:]*:\([^@]*\)@.*|\1|p; s|^REDIS_URL=redis://:\([^@]*\)@.*|\1|p; s/^ZILL_SECRET_KEY=//p' $native_env")
  return 0
}

listens_only_local() { # PORT: something listens on it, on 127.0.0.1 only
  inside_env "PORT=$1" -- 'out=$(ss -Hltn "sport = :$PORT"); [ -n "$out" ] && ! printf "%s\n" "$out" | awk "{ print \$4 }" | grep -qv "^127\.0\.0\.1:"'
}

native_versions() { # Node, pnpm as package.json names it, ansible-core and its Python,
  # and rclone as zillsh-api finds it on its PATH
  inside 'set -e
    tools=/usr/local/lib/zillsh
    [ "$($tools/node/bin/node --version)" = v26.14.0 ]
    want=$(sed -n "s/.*\"packageManager\": *\"pnpm@\([^\"+]*\).*/\1/p" /opt/zillsh/package.json)
    [ "$(PATH=$tools/node/bin:$PATH pnpm --version)" = "$want" ]
    found=$($tools/ansible/bin/ansible-playbook --version 2>/dev/null)
    case $found in *"[core 2.22.1]"*"python version = 3.13.18 "*) ;; *) exit 1 ;; esac
    path=$(systemctl show -p Environment --value zillsh-api | tr " " "\n" | sed -n "s/^PATH=//p")
    [ "$(runuser -u zillsh -- env -i "PATH=$path" rclone version | head -n 1)" = "rclone v1.76.0" ]'
}

redis_ok() { # a password, and Docker mode's settings
  inside 'pw=$(sed -n "s|^REDIS_URL=redis://:\([0-9a-f]*\)@.*|\1|p" /etc/zillsh/zillsh.env)
    redis-cli ping 2>&1 | grep -q NOAUTH &&
    [ "$(REDISCLI_AUTH=$pw redis-cli config get appendonly | tail -n 1)" = yes ] &&
    [ "$(REDISCLI_AUTH=$pw redis-cli config get maxmemory-policy | tail -n 1)" = noeviction ] &&
    REDISCLI_AUTH=$pw redis-cli info server | grep -q "^redis_version:8\."'
}

units_ok() { # both units active, enabled, and running as zillsh
  inside 'for unit in zillsh-api zillsh-web; do
      systemctl is-active --quiet $unit && systemctl is-enabled --quiet $unit || exit 1
      [ "$(ps -o user= -p "$(systemctl show -p MainPID --value $unit)")" = zillsh ] || exit 1
    done'
}

# PostgreSQL's clusters here, as sorted "VERSION NAME PORT STATUS" lines. (In a
# function: macOS's bash 3.2 splits this script inside "$(…)".)
clusters() { inside 'pg_lsclusters --no-header | awk "{ print \$1, \$2, \$3, \$4 }" | sort'; }

# What every fresh install without Docker is checked for. LOG is the run's
# output; the install log, the journal and the process list are saved beside it.
# When the install failed, it stops there and returns 1: the case ends.
check_native_install() {
  local log=$1
  inside 'cat /var/log/zillsh-install.log' >"$log.install" 2>&1 || true
  inside 'journalctl -o cat --no-pager' >"$log.journal" 2>&1 || true
  inside 'ps -eo user,args' >"$log.ps" 2>&1 || true
  inside 'tools=/usr/local/lib/zillsh; $tools/node/bin/node --version; PATH=$tools/node/bin:$PATH pnpm --version
    $tools/ansible/bin/ansible-playbook --version 2>/dev/null | grep -E "core|python version"; redis-server --version
    $tools/rclone/bin/rclone version 2>/dev/null | head -n 1
    pg_lsclusters --no-header 2>/dev/null || true' >"$log.versions" 2>&1 || true
  if [[ $status != 0 ]]; then
    fail "the install failed, so the rest of the case is skipped: see $log.install"
    return 1
  fi
  check 'the env file is root:zillsh, mode 0640, in /etc/zillsh (0750), with the API'"'"'s settings' native_env_ok
  check 'no secret in the output, the install log, the journal or a command line' \
    native_secrets_absent "$log" "$log.install" "$log.journal" "$log.ps"
  check 'Docker is not installed' inside '! command -v docker && ! dpkg -s docker-ce >/dev/null 2>&1'
  check 'zillsh-api and zillsh-web are active, enabled, and run as zillsh' units_ok
  check 'the API listens on 127.0.0.1:3001 only' listens_only_local 3001
  check 'Node 26.14.0, pnpm as package.json names it, ansible-core 2.22.1 on CPython 3.13.18, rclone 1.76.0 on the API'"'"'s PATH' native_versions
  check '/opt/zillsh is zillsh'"'"'s, and nothing in it is world-writable' \
    inside '[ "$(stat -c %U /opt/zillsh)" = zillsh ] && [ -z "$(find /opt/zillsh -perm -o+w ! -type l -print -quit)" ]'
  check 'Redis wants the password, keeps an append-only file and never evicts' redis_ok
}

# bootstrap_state SERVER LOG: waits up to 15 minutes while SERVER bootstraps,
# then prints its status. Unless it is ready, its run goes to LOG.bootstrap.
bootstrap_state() {
  local server=$1 log=$2 state='' i run
  for ((i = 0; i < 180; i++)); do
    state=$(api GET "/teams/\$TEAM/servers/$server" | json status)
    [[ $state == bootstrapping ]] || break
    sleep 5
  done
  printf '  (bootstrap ended as %s after about %ds)\n' "${state:-nothing}" $((i * 5)) >&2
  if [[ $state != ready ]]; then
    run=$(api GET "/teams/\$TEAM/servers/$server/runs" | json id)
    api GET "/teams/\$TEAM/servers/$server/runs/$run" >"$log.bootstrap" 2>&1 || true
  fi
  printf '%s' "$state"
}

case17() { # without Docker: a fresh install, the test server bootstrapped from it,
  # a later run that upgrades, and Docker refused
  local log=$results/case17.log addr link server key fingerprint state before invocation version supported=false
  fresh warm
  dc up -d --wait testserver >/dev/null 2>&1
  version=$(inside '. /etc/os-release && printf %s "$VERSION_ID"')
  if roles_take "$version"; then supported=true; fi
  run_installer "$log" --mode native --yes
  addr=$(address)
  link=$(link_in "$log")
  check 'exits 0' test "$status" = 0
  check "prints http://$addr:3000/setup?token=…" test "${link%%\?*}" = "http://$addr:3000/setup"
  expect 'then "Or, in a browser on this machine:" and the same link at http://localhost:3000' \
    "http://localhost:3000/setup?token=$(token_of "$link")" "$(localhost_link_in "$log")"
  check_native_install "$log" || return 0
  check "DATABASE_URL is the installer's: zill, a generated password, 127.0.0.1:5433" \
    inside "grep -qE '^DATABASE_URL=postgres://zill:[0-9a-f]{64}@127\.0\.0\.1:5433/zill$' $native_env"
  expect "Zillsh's PostgreSQL 18 is the cluster zillsh, alone, on 5433" '18 zillsh 5433 online' "$(clusters)"
  check '…listening on 127.0.0.1 only' listens_only_local 5433
  check 'the dashboard listens on every address, as with Docker without a domain' \
    inside 'ss -Hltn "sport = :3000" | awk "{ print \$4 }" | grep -qx "0\.0\.0\.0:3000"'
  expect 'the link answers 200' 200 "$(inside_env "URL=$link" -- 'curl -s -o /dev/null -w "%{http_code}" "$URL"')"
  check 'the link creates the first account (and a team)' api_login "$(token_of "$link")"

  server=$(api POST '/teams/$TEAM/servers' '{"name":"Test server","host":"testserver","port":22,"user":"ubuntu"}')
  key=$(json publicKey <<<"$server")
  server=$(json id <<<"$server")
  check 'the test server is added, with its key' grep -q '^ssh-ed25519 ' <<<"$key"
  printf '%s\n' "$key" | dc exec -T testserver bash -c 'f=/home/ubuntu/.ssh/authorized_keys
    cat >>$f && chown ubuntu:ubuntu $f && chmod 600 $f'
  fingerprint=$(api POST "/teams/\$TEAM/servers/$server/host-key/scan" | json fingerprint)
  check 'its host key is read over SSH' grep -q '^SHA256:' <<<"$fingerprint"
  api POST "/teams/\$TEAM/servers/$server/bootstrap" "{\"fingerprint\":\"$fingerprint\"}" >/dev/null
  state=$(bootstrap_state "$server" "$log")
  if $supported; then
    expect 'its bootstrap reaches Ready: Ansible runs from this install' ready "$state"
  else
    expect "its bootstrap fails: the roles don't take Ubuntu $version yet" failed "$state"
    check 'the run says why: Ansible ran from this install, over SSH' grep -q "this server runs Ubuntu $version" "$log.bootstrap"
  fi

  before=$(inside "sha256sum $native_env /etc/redis/zillsh.conf")
  invocation=$(inside 'systemctl show -p InvocationID --value zillsh-api')
  : >"$log.again"
  run_installer "$log.again" --yes
  check 'a later run exits 0' test "$status" = 0
  check 'it upgrades, and rebuilds as zillsh' bash -c \
    "grep -q 'Upgrading Zillsh in /opt/zillsh' '$log.again' && grep -q '==> Building Zillsh as zillsh' '$log.again'"
  check 'it prints no link' bash -c "! grep -q 'setup?token=' '$log.again'"
  expect "the env file and Redis' settings are unchanged, byte for byte" "$before" \
    "$(inside "sha256sum $native_env /etc/redis/zillsh.conf")"
  check 'zillsh-api restarted' test "$(inside 'systemctl show -p InvocationID --value zillsh-api')" != "$invocation"
  check 'its migrate ran first, and found nothing to apply' \
    inside 'journalctl -u zillsh-api -o cat --no-pager | grep -q "No pending migrations"'
  expect 'the account still signs in' 200 "$(login http://127.0.0.1:3000)"
  expect 'the data is kept: the test server is as it was' "$state" "$(api GET "/teams/\$TEAM/servers/$server" | json status)"
  check 'zillsh-api and zillsh-web are active again' units_ok

  before=$(inside "sha256sum $native_env")
  : >"$log.docker"
  run_installer "$log.docker" --mode docker --yes
  check 'a later run with --mode docker stops with an error' test "$status" = 1
  check 'it says the mode is chosen once, and that switching takes a backup and a fresh install' \
    grep -q 'installed here without Docker, and the mode is chosen once.*back up its data and install it afresh' "$log.docker"
  expect 'nothing changed: the env file' "$before" "$(inside "sha256sum $native_env")"
  check '…and no Docker, no .env' inside '! command -v docker && [ ! -e /opt/zillsh/.env ]'
}

case18() { # without Docker, with your own PostgreSQL, by URL
  local log=$results/case18.log password url
  password=own-db-$RANDOM$RANDOM$RANDOM
  url=postgres://zillsh_own:$password@postgres:5432/zillsh_own
  fresh warm # first: an earlier run's container would still be connected
  dc up -d --wait postgres >/dev/null 2>&1
  printf '%s\n' 'DROP DATABASE IF EXISTS zillsh_own WITH (FORCE);' 'DROP ROLE IF EXISTS zillsh_own;' \
    "CREATE ROLE zillsh_own LOGIN PASSWORD '$password';" 'CREATE DATABASE zillsh_own OWNER zillsh_own;' |
    dc exec -T postgres psql -q -U zill -d zill -v ON_ERROR_STOP=1 >/dev/null
  run_installer "$log" --mode native --database-url postgres://zillsh_own:wrong@postgres:5432/zillsh_own --yes
  check 'a wrong password stops with an error' test "$status" = 1
  check 'it gives the server'"'"'s reason' grep -q 'password authentication failed for user "zillsh_own"' "$log"
  check 'and changes nothing' nothing_installed
  : >"$log.right"
  run_installer "$log.right" --mode native --database-url "$url" --yes
  check 'with the right URL, exits 0' test "$status" = 0
  check 'it logged in to the database before changing anything' \
    grep -q 'Database: logging in to postgres:5432/zillsh_own' "$log.right"
  check 'DATABASE_URL is that URL, in the env file' native_env_has "DATABASE_URL=$url" ZILL_DATABASE=own
  check_native_install "$log.right" || return 0
  check "no PostgreSQL server here, no cluster: only PGDG's client 18, for the updater's backups" \
    inside '! dpkg -s postgresql-18 >/dev/null 2>&1 && [ -z "$(ls -A /etc/postgresql 2>/dev/null)" ] &&
      dpkg -s postgresql-client-18 >/dev/null 2>&1'
  expect 'the link creates the first account' 201 \
    "$(setup "http://$(address):3000" "$(token_of "$(link_in "$log.right")")")"
  expect 'in your database' 1 "$(dc exec -T postgres psql -U zill -d zillsh_own -tAc 'SELECT count(*) FROM users' | tr -d '[:space:]')"
}

case19() { # without Docker, a domain with Nginx
  local log=$results/case19.log frames
  fresh warm
  run_installer "$log" --mode native --domain zill.test --yes
  check 'exits 0' test "$status" = 0
  check_native_install "$log" || return 0
  check 'Nginx runs with the zillsh site' \
    inside 'systemctl is-active --quiet nginx && [ -L /etc/nginx/sites-enabled/zillsh ] && grep -q "server_name zill.test" /etc/nginx/sites-available/zillsh'
  check "curl -H 'Host: zill.test' http://127.0.0.1/ reaches the dashboard" \
    inside 'curl -fsSL -H "Host: zill.test" http://127.0.0.1/ | grep -q "Open the setup link the installer printed"'
  check "the dashboard listens on 127.0.0.1:3000 only" listens_only_local 3000
  check "certbot's failure is reported" grep -q "Let's Encrypt gave no certificate for zill.test" "$log"
  check 'it finishes with the http:// address' grep -q 'Zillsh is running at http://zill.test' "$log"
  check 'the env file holds the settings' native_env_has ZILL_DOMAIN=zill.test ZILL_PROXY=nginx \
    ZILL_PUBLIC_URL=http://zill.test ZILL_WEB_BIND=127.0.0.1
  frames=$(events http://127.0.0.1 "$(token_of "$(link_in "$log")")" -HHost:zill.test)
  check 'live updates stream through Nginx (curl -N shows the ready frame)' grep -q '^event: ready' <<<"$frames"
  check_about http://127.0.0.1 native -HHost:zill.test
}

case20() { # without Docker, this server: a team adds it, and its bootstrap reaches
  # Ready beside Zillsh, Odoo's PostgreSQL on 5432 and Zillsh's on 5433
  local log=$results/case20.log server state key version want supported=false
  fresh warm
  version=$(inside '. /etc/os-release && printf %s "$VERSION_ID"')
  if roles_take "$version"; then supported=true; fi
  real_ssh
  run_installer "$log" --mode native --this-server --yes
  check 'exits 0' test "$status" = 0
  check_native_install "$log" || return 0
  check 'it says root accepts the key from this server itself only' \
    grep -q "accepts Zillsh's key from this server itself (127.0.0.1 and ::1) only" "$log"
  expect "root's authorized_keys holds exactly one Zillsh line" 1 "$(zillsh_lines)"
  check 'that line has from="127.0.0.1,::1"' \
    inside 'grep -qxE "from=\"127\.0\.0\.1,::1\" ssh-ed25519 [A-Za-z0-9+/]+=* zillsh-this-server" /root/.ssh/authorized_keys'
  check 'ZILL_THIS_SERVER=yes and ZILL_THIS_SERVER_HOST=127.0.0.1' native_env_has ZILL_THIS_SERVER=yes ZILL_THIS_SERVER_HOST=127.0.0.1

  check 'the link creates the first account (and a team)' api_login "$(token_of "$(link_in "$log")")"
  expect 'GET this-server: available' '{"available":true}' "$(api GET '/teams/$TEAM/this-server')"
  server=$(api POST '/teams/$TEAM/this-server' '{"name":"This server"}')
  check 'adding it gives 127.0.0.1, as root, bootstrapping' \
    grep -q '"host":"127.0.0.1","port":22,"user":"root","status":"bootstrapping"' <<<"$server"
  server=$(json id <<<"$server")
  state=$(bootstrap_state "$server" "$log")
  if $supported; then
    expect 'its bootstrap reaches Ready, on this container itself' ready "$state"
    want=18
    if [[ $version == 24.04 ]]; then want=16; fi
    expect "Odoo's PostgreSQL, main, on 5432 and Zillsh's, zillsh, on 5433, both online" \
      "$want main 5432 online"$'\n''18 zillsh 5433 online' "$(clusters)"
    expect "the bootstrap's PostgreSQL is the one Ubuntu's postgresql names, as on any server" "$want" \
      "$(api GET "/teams/\$TEAM/servers/$server" | json postgresVersion)"
    check 'Nginx runs' inside 'systemctl is-active --quiet nginx'
  else
    expect "its bootstrap fails: the roles don't take Ubuntu $version yet" failed "$state"
    check 'the run says why' grep -q "this server runs Ubuntu $version" "$log.bootstrap"
  fi
  check "Zillsh's units are still active" units_ok
  expect 'the dashboard still answers on its port' 200 \
    "$(inside_env "ADDR=$(address)" -- 'curl -s -o /dev/null -w "%{http_code}" "http://$ADDR:3000/login"')"
  expect "root's authorized_keys still holds exactly one Zillsh line" 1 "$(zillsh_lines)"

  key=$(zillsh_key)
  : >"$log.again"
  run_installer "$log.again" --yes
  check 'a later run exits 0' test "$status" = 0
  expect 'it replaces the key: still one Zillsh line' 1 "$(zillsh_lines)"
  check 'with a new key' test "$(zillsh_key)" != "$key"
  expect 'the added server holds the new key' "$(zillsh_key) zill" "$(api GET "/teams/\$TEAM/servers/$server" | json publicKey)"

  : >"$log.off"
  run_installer "$log.off" --no-this-server --yes
  check 'turning it off exits 0' test "$status" = 0
  expect "root's authorized_keys has no Zillsh line" 0 "$(zillsh_lines)"
  expect 'GET this-server: not available' '{"available":false}' "$(api GET '/teams/$TEAM/this-server')"
  check 'ZILL_THIS_SERVER=no' native_env_has ZILL_THIS_SERVER=no
}

# --- Releases and the updater (decision 0012) --------------------------------------

# make_releases: once per run, in $releases on the host, from $ref's last commit,
# a work repository with an annotated tag for each of v0.9.0, v0.10.0, v0.11.0
# and v0.12.0, on a commit that sets package.json's versions, as
# scripts/release.sh does. v0.11.0 also breaks the API's build, and v0.12.0
# comes after v0.10.0 without it. Then the bare repositories the cases copy in:
# none.git has main alone, two.git adds v0.9.0 and v0.10.0, and four.git all four.
releases=''
make_releases() {
  [[ -z $releases ]] || return 0
  local commit name
  releases=$(mktemp -d)
  commit=$(git rev-parse "$ref^{commit}")
  # Without the repository's own tags: Zillsh's real releases have these names.
  git clone --quiet --no-checkout --no-tags "$ZILL_INSTALLER_GIT_DIR" "$releases/work"
  (
    cd "$releases/work"
    git checkout --quiet --detach "$commit"
    release v0.9.0
    release v0.10.0
    printf '\nthis is not TypeScript: a build that fails, for the installer test\n' >>apps/api/src/main.ts
    release v0.11.0
    git checkout --quiet --detach v0.10.0
    release v0.12.0
  )
  for name in none two four; do git init --quiet --bare "$releases/$name.git"; done
  git -C "$releases/work" push --quiet "$releases/none.git" "$commit:refs/heads/main"
  git -C "$releases/work" push --quiet "$releases/two.git" "$commit:refs/heads/main" v0.9.0 v0.10.0
  git -C "$releases/work" push --quiet "$releases/four.git" "$commit:refs/heads/main" v0.9.0 v0.10.0 v0.11.0 v0.12.0
}
release() { # vX.Y.Z, in the work repository
  local file
  for file in package.json apps/api/package.json apps/web/package.json; do
    sed "s/^  \"version\": \"[^\"]*\",\$/  \"version\": \"${1#v}\",/" "$file" >"$file.new"
    mv "$file.new" "$file"
  done
  git -c user.name='Installer test' -c user.email=installer-test@zill.test -c commit.gpgsign=false \
    commit --quiet --no-verify -am "Release $1"
  git -c user.name='Installer test' -c user.email=installer-test@zill.test -c tag.gpgsign=false \
    tag -a "$1" -m "Zillsh $1"
}

# use_releases NAME: that bare repository as /srv/zillsh.git in the container,
# root's, which git lets zillsh read too (safe.directory), as it does /src.
use_releases() {
  make_releases
  inside 'rm -rf /srv/zillsh.git; mkdir -p /srv
    grep -q "directory = /srv/zillsh.git" /etc/gitconfig || printf "[safe]\n\tdirectory = /srv/zillsh.git\n" >>/etc/gitconfig'
  dc cp "$releases/$1.git" installer-test:/srv/zillsh.git >/dev/null 2>&1
}

# update_request LOG BODY: request.json as the API writes it, whole (under
# another name, then renamed): from the API's container with Docker, as zillsh
# without. Then it prints status.json once the updater is done, waiting up to 25
# minutes, or 1 if it never starts. Both go to LOG.status.
update_request() {
  local log=$1 i body=''
  inside 'rm -f /var/lib/zillsh/update/status.json'
  inside_env "BODY=$2" -- 'write="cd /var/lib/zillsh/update && printf %s \"\$BODY\" >request.tmp && mv request.tmp request.json"
    if [ -f /etc/zillsh/zillsh.env ]; then runuser -u zillsh -- sh -c "$write"
    else cd /opt/zillsh && docker compose -f compose.prod.yml exec -T -e "BODY=$BODY" api sh -c "$write"; fi' ||
    printf 'The request was not written.\n' >>"$log.status"
  for ((i = 0; i < 300; i++)); do
    body=$(inside 'cat /var/lib/zillsh/update/status.json 2>/dev/null' || true)
    case $body in
      '') ((i < 12)) || break ;;
      *'"state":"running"'*) ;;
      *) break ;;
    esac
    sleep 5
  done
  printf '%s\n%s\n' "$2" "${body:-no status.json}" >>"$log.status"
  printf '%s' "$body"
}

# status_is JSON STATE VERSION FROM: a finished status.json with decision 0012's
# fields, in its order. VERSION is JSON: "vX.Y.Z" in quotes, or null.
status_is() {
  local time='"[0-9]{4}-[0-9]{2}-[0-9]{2}T[0-9]{2}:[0-9]{2}:[0-9]{2}Z"'
  local shape="^[{]\"state\":\"$2\",\"version\":$3,\"from\":\"$4\",\"startedAt\":$time,\"finishedAt\":$time,\"message\":\"[^\"]+\"[}]\$"
  [[ $1 =~ $shape ]]
}

recorded_ref() { inside 'f=/etc/zillsh/zillsh.env; [ -f $f ] || f=/opt/zillsh/.env; sed -n "s/^ZILL_REF=//p" $f'; }
# The running API: its unit's invocation without Docker, its container with.
api_instance() {
  inside 'if [ -f /etc/zillsh/zillsh.env ]; then systemctl show -p InvocationID --value zillsh-api
    else cd /opt/zillsh && docker compose -f compose.prod.yml ps -q api; fi'
}
backup_count() { inside 'ls /var/lib/zillsh/backups | wc -l | tr -d " "'; }
health() { inside 'curl -s -o /dev/null -w "%{http_code}" http://127.0.0.1:3000/api/health'; }
about_says() { matches_all "$(about "$1" || true)" "\"version\":\"$2\""; } # BASE VERSION

# check_updater TAG: the updater is that tag's installer, its path unit is on,
# and its folders are as the installer makes them.
check_updater() {
  check "the updater is $1's installer, root's, mode 0755" inside_env "TAG=$1" -- \
    '[ "$(stat -c "%U %a" /usr/local/lib/zillsh/update)" = "root 755" ] &&
      git --git-dir=/srv/zillsh.git show "$TAG:install.sh" | cmp -s - /usr/local/lib/zillsh/update'
  expect 'zillsh-update.path is enabled and active; the service starts only through it' 'enabled active static' \
    "$(inside 'printf "%s %s %s" "$(systemctl is-enabled zillsh-update.path)" "$(systemctl is-active zillsh-update.path)" "$(systemctl is-enabled zillsh-update.service)"')"
  expect "the update folder is root:zillsh 0770, the backups' root:root 0700" 'root:zillsh 770 root:root 700' \
    "$(inside 'stat -c "%U:%G %a" /var/lib/zillsh/update /var/lib/zillsh/backups | paste -sd " " -')"
}

case22() { # releases with Docker: main until the first tag; the latest release, by its
  # own installer; then the updater refuses bad requests, survives a failed build, and updates
  local log=$results/case22.log addr body before
  fresh warm
  code_args=(--repo /srv/zillsh.git)
  use_releases none
  install_tty "$log.main" $'1\n\n\nn\n'
  check 'with no tag yet, it says it installs main' grep -q '/srv/zillsh.git has no release yet: installing main' "$log.main"
  check "…which main's own installer shows as the code" grep -q 'Code:     /srv/zillsh.git, main' "$log.main"
  check '…and stops there, as told' test "$status" = 1

  use_releases two
  run_installer "$log" --yes
  check 'with v0.9.0 and v0.10.0, it exits 0' test "$status" = 0
  check 'without --ref, it installs v0.10.0, the newest by version' \
    grep -q 'Installing v0.10.0, the latest release of /srv/zillsh.git' "$log"
  check "…with v0.10.0's own installer" grep -q 'Running the installer of v0.10.0' "$log"
  check "…which can't download its images from registry.invalid, says so, and builds them" \
    grep -q "Could not download Zillsh's images for v0.10.0: the output is above. Building them from its code instead." "$log"
  check '.env records it, the repository, the update folder and the images' \
    env_has ZILL_REF=v0.10.0 ZILL_REPO_URL=/srv/zillsh.git ZILL_UPDATE_DIR=/var/lib/zillsh/update ZILL_IMAGE_TAG=0.10.0
  # The updater's runs take the registry from .env, as an operator would set it.
  inside_env "LINE=ZILL_REGISTRY=$registry" -- 'printf "%s\n" "$LINE" >>/opt/zillsh/.env'
  check_updater v0.10.0
  expect "the API's container has the update folder and the repository" '/var/lib/zillsh/update /srv/zillsh.git' \
    "$(inside 'cd /opt/zillsh && docker compose -f compose.prod.yml exec -T api printenv ZILL_UPDATE_DIR ZILL_REPO_URL | paste -sd " " -')"
  addr=$(address)
  expect 'the first account is created' 201 "$(setup "http://$addr:3000" "$(token_of "$(link_in "$log")")")"
  check 'the About data says 0.10.0' about_says "http://$addr:3000" 0.10.0

  use_releases four
  before="$(recorded_ref) $(api_instance) $(backup_count)"
  body=$(update_request "$log" 'not JSON at all')
  check 'junk: failed, with no version, saying so' status_is "$body" failed null v0.10.0
  check '…"names no version"' grep -q 'names no version of the form vX.Y.Z. Nothing was changed.' <<<"$body"
  body=$(update_request "$log" '{"version": "v9.9.9", "requestedBy": "u1", "requestedAt": "2026-12-14T10:00:00Z"}')
  check 'v9.9.9, no tag: failed' status_is "$body" failed '"v9.9.9"' v0.10.0
  check "…\"not a release of Zillsh's repository\"" grep -q "v9.9.9 is not a release of Zillsh's repository" <<<"$body"
  body=$(update_request "$log" '{"version":"v0.9.0","requestedBy":"u1","requestedAt":"2026-12-14T10:00:00Z"}')
  check 'v0.9.0, older: failed' status_is "$body" failed '"v0.9.0"' v0.10.0
  check '…"not newer"' grep -q 'v0.9.0 is not newer than v0.10.0' <<<"$body"
  expect "none changed anything: the recorded ref, the API's container, no backup" "$before" \
    "$(recorded_ref) $(api_instance) $(backup_count)"
  check 'and each request is gone' inside '[ ! -e /var/lib/zillsh/update/request.json ]'

  before=$(api_instance)
  body=$(update_request "$log" '{"version":"v0.11.0","requestedBy":"u1","requestedAt":"2026-12-14T10:00:00Z"}')
  check "v0.11.0, whose API doesn't build: failed" status_is "$body" failed '"v0.11.0"' v0.10.0
  check '…before anything changed, v0.10.0 still running' grep -q 'failed before anything changed: v0.10.0 still runs' <<<"$body"
  expect "the API's container was not replaced" "$before" "$(api_instance)"
  expect 'the recorded ref is still v0.10.0' v0.10.0 "$(recorded_ref)"
  expect "/opt/zillsh is back on v0.10.0's commit" "$(inside 'git --git-dir=/srv/zillsh.git rev-parse "v0.10.0^{commit}"')" \
    "$(inside 'git -C /opt/zillsh rev-parse HEAD')"
  expect '/api/health answers' 200 "$(health)"
  check 'the About data still says 0.10.0' about_says "http://$addr:3000" 0.10.0
  expect 'a backup was taken first' 1 "$(backup_count)"

  body=$(update_request "$log" '{"version":"v0.12.0","requestedBy":"u1","requestedAt":"2026-12-14T10:00:00Z"}')
  check 'v0.12.0: succeeded' status_is "$body" succeeded '"v0.12.0"' v0.10.0
  expect '/api/health answers' 200 "$(health)"
  check 'the About data says 0.12.0' about_says "http://$addr:3000" 0.12.0
  expect 'the recorded ref is v0.12.0' v0.12.0 "$(recorded_ref)"
  check "a backup of v0.10.0's database is a pg_dump archive" \
    inside 'f=$(ls -t /var/lib/zillsh/backups/zillsh-v0.10.0-*.dump | head -n 1) && [ "$(head -c 5 "$f")" = PGDMP ]'
  check_updater v0.12.0
  inside 'cat /var/log/zillsh-install.log' >"$log.install" 2>&1 || true
  check "the updater's runs looked for the images in .env's registry, and built v0.12.0's" bash -c \
    "grep -q 'registry.invalid/v2/' '$log.install' && grep -q \"Could not download Zillsh's images for v0.12.0\" '$log.install'"
  tidy
}

case23() { # releases without Docker: --ref with a tag; a failed build beside the running
  # Zillsh changes nothing that runs; then the update
  local log=$results/case23.log addr body before
  fresh warm
  code_args=(--repo /srv/zillsh.git)
  use_releases four
  run_installer "$log" --mode native --ref v0.10.0 --yes
  check 'exits 0' test "$status" = 0
  check_native_install "$log" || return 0
  check "--ref v0.10.0 runs v0.10.0's own installer" grep -q 'Running the installer of v0.10.0' "$log"
  check 'the env file records it, the repository and the update folder' \
    native_env_has ZILL_REF=v0.10.0 ZILL_REPO_URL=/srv/zillsh.git ZILL_UPDATE_DIR=/var/lib/zillsh/update
  expect "zillsh's home is root's, writable by its group, sticky" 'root:zillsh 1770' "$(inside 'stat -c "%U:%G %a" /var/lib/zillsh')"
  check_updater v0.10.0
  addr=$(address)
  expect 'the first account is created' 201 "$(setup "http://$addr:3000" "$(token_of "$(link_in "$log")")")"
  check 'the About data says 0.10.0' about_says "http://$addr:3000" 0.10.0

  body=$(update_request "$log" '{"version":"v0.9.0"}')
  check 'zillsh can ask; v0.9.0, older, fails' status_is "$body" failed '"v0.9.0"' v0.10.0

  before=$(api_instance)
  body=$(update_request "$log" '{"version":"v0.11.0","requestedBy":"u1","requestedAt":"2026-12-14T10:00:00Z"}')
  check "v0.11.0, whose API doesn't build: failed" status_is "$body" failed '"v0.11.0"' v0.10.0
  check '…before anything changed, v0.10.0 still running' grep -q 'failed before anything changed: v0.10.0 still runs' <<<"$body"
  expect 'zillsh-api was not restarted' "$before" "$(api_instance)"
  check 'the build beside it is gone' inside '[ ! -e /opt/zillsh.new ]'
  expect 'the recorded ref is still v0.10.0' v0.10.0 "$(recorded_ref)"
  expect '/api/health answers' 200 "$(health)"
  check 'the About data still says 0.10.0' about_says "http://$addr:3000" 0.10.0
  expect 'a backup was taken first' 1 "$(backup_count)"

  body=$(update_request "$log" '{"version":"v0.12.0","requestedBy":"u1","requestedAt":"2026-12-14T10:00:00Z"}')
  check 'v0.12.0: succeeded' status_is "$body" succeeded '"v0.12.0"' v0.10.0
  check 'zillsh-api and zillsh-web are active, enabled, and run as zillsh' units_ok
  expect '/api/health answers' 200 "$(health)"
  check 'the About data says 0.12.0' about_says "http://$addr:3000" 0.12.0
  expect 'the recorded ref is v0.12.0' v0.12.0 "$(recorded_ref)"
  check "/opt/zillsh is zillsh's, and the old checkout is gone" \
    inside '[ "$(stat -c %U /opt/zillsh)" = zillsh ] && [ ! -e /opt/zillsh.old ] && [ ! -e /opt/zillsh.new ]'
  check "a backup of v0.10.0's database, from Zillsh's cluster, is a pg_dump archive" \
    inside 'f=$(ls -t /var/lib/zillsh/backups/zillsh-v0.10.0-*.dump | head -n 1) && [ "$(head -c 5 "$f")" = PGDMP ]'
  check_updater v0.12.0
  inside 'cat /var/log/zillsh-install.log' >"$log.install" 2>&1 || true
}

# --- Prebuilt images (decision 0014) ------------------------------------------------

# use_registry [empty]: install.sh downloads a release's images from the test's
# own registry, the installer-registry service, as installer-registry:5000/zillsh;
# "empty" starts it afresh, with none. The Docker that install.sh installs here
# reaches it over plain HTTP, as daemon.json, written before, allows.
use_registry() {
  if [[ ${1:-} == empty ]]; then dc rm -sfv installer-registry >/dev/null 2>&1 || true; fi
  dc up -d installer-registry >/dev/null 2>&1
  inside 'mkdir -p /etc/docker && printf "{\"insecure-registries\": [\"installer-registry:5000\"]}\n" >/etc/docker/daemon.json'
  registry=installer-registry:5000/zillsh
}

# about_build BASE VERSION COMMIT: the About data names that version and commit.
about_build() { matches_all "$(about "$1" || true)" "\"version\":\"$2\"" "\"commit\":\"${3}[0-9a-f]*\""; }

case24() { # prebuilt images: a release with none in the registry builds them, and says
  # so; pushed there, as the release workflow would, a fresh install downloads them
  local log=$results/case24.log addr commit
  local images='installer-registry:5000/zillsh/zillsh-api:0.10.0 installer-registry:5000/zillsh/zillsh-web:0.10.0'
  fresh warm
  use_registry empty
  code_args=(--repo /srv/zillsh.git)
  use_releases two
  commit=$(git -C "$releases/work" rev-parse --short=7 'v0.10.0^{commit}')
  run_installer "$log" --yes
  check 'v0.10.0, with no images in the registry: exits 0' test "$status" = 0
  check '…says it could not download them' grep -q "Could not download Zillsh's images for v0.10.0" "$log"
  check '…and builds them' grep -q '==> Building Zillsh (the first time' "$log"
  addr=$(address)
  expect 'the first account is created' 201 "$(setup "http://$addr:3000" "$(token_of "$(link_in "$log")")")"
  check "the About data says 0.10.0, commit $commit" about_build "http://$addr:3000" 0.10.0 "$commit"

  # The release's images go to the registry, as its workflow would push them;
  # then a new machine, whose Docker has no image and no layer yet.
  check 'they are pushed to the registry' \
    inside_env "IMAGES=$images" -- 'for i in $IMAGES; do docker push -q "$i" >/dev/null || exit 1; done'
  tidy
  fresh cold
  use_registry
  use_releases two
  : >"$log.pull"
  run_installer "$log.pull" --yes
  check 'then a fresh install of v0.10.0 exits 0' test "$status" = 0
  check "…downloads its images" grep -q "==> Downloading Zillsh's images for v0.10.0" "$log.pull"
  check '…and builds nothing' bash -c "! grep -q '==> Building' '$log.pull'"
  expect "its containers run the registry's images" "$images" \
    "$(inside 'cd /opt/zillsh && docker compose -f compose.prod.yml ps --format "{{.Image}}" api web | sort | paste -sd " " -')"
  addr=$(address)
  expect 'the first account is created' 201 "$(setup "http://$addr:3000" "$(token_of "$(link_in "$log.pull")")")"
  check "the About data says 0.10.0, commit $commit" about_build "http://$addr:3000" 0.10.0 "$commit"
  tidy
}

# Cold cases first, so the warm ones reuse case 1's images. Then those without
# Docker, which need no images.
cases=("$@")
((${#cases[@]})) || cases=(9 3 8 1 2 4 5 6 7 10 11 12 13 14 15 16 21 22 24 17 18 19 20 23)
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
  registry=$no_registry
  code_args=(--repo /src --ref "$ref")
  started=$SECONDS
  "case$n"
  printf '  case %s took %ds\n' "$n" $((SECONDS - started))
done
tidy
trap - EXIT
dc rm -sf installer-test >/dev/null 2>&1 || true
dc rm -sfv installer-registry >/dev/null 2>&1 || true
[[ -z $releases ]] || rm -rf "$releases"
printf '\n%s\n' "$( ((failures)) && echo "$failures check(s) failed." || echo 'All checks passed.')"
((failures == 0))
