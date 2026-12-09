#!/usr/bin/env bash
# The installer test (T-051): install.sh's acceptance cases, each in a fresh
# container, as `curl … | sudo bash` would run it on a new server. On the host,
# with git and Docker only:
#
#   infra/docker/installer-test.sh [case …]    # 1 to 9; all of them when none given
#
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
  installer | dc exec -T installer-test bash -s -- --repo /src --ref "$ref" "$@" 2>&1 |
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
    dc exec -T installer-test script -qec \
      "bash -c 'cat /root/install.sh | bash -s -- --repo /src --ref $ref'" /dev/null 2>&1 |
    tr -d '\r' | stamp | tee -a "$log" | grep --line-buffered -E '==>|Warning|Error|running at|Choose|Domain|Continue'
  status=${PIPESTATUS[1]}
  set -e
}

address() { inside "ip -4 route get 1.1.1.1 | awk '{ for (i = 1; i < NF; i++) if (\$i == \"src\") print \$(i + 1) }'"; }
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
  install_tty "$log" $'1\n\ny\n'
  check 'asks how to install, the domain, and to continue' \
    grep -q 'How do you want to install Zillsh' "$log"
  check_default_install "$log"
  before=$(inside 'sha256sum /opt/zillsh/.env')
  : >"$log.again"
  install_tty "$log.again" ''
  check 'a second run exits 0' test "$status" = 0
  check 'a second run asks nothing' bash -c "! grep -qE 'Choose \\[|Domain: |Continue\\?' '$log.again'"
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
  check 'says it installs on Ubuntu 24.04 only' grep -q 'Ubuntu 24.04 only, and this is Ubuntu 22' "$log"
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

# Cold cases first, so the warm ones reuse case 1's images.
cases=("$@")
((${#cases[@]})) || cases=(9 3 8 1 2 4 5 6 7)
printf 'install.sh from %s; logs in %s\n' "$ref" "$results"
dc build installer-test
# Leftovers of an interrupted run would restart with the next case's Docker.
tidy
trap tidy EXIT
for n in "${cases[@]}"; do
  declare -F "case$n" >/dev/null || { printf 'No case %s.\n' "$n" >&2; exit 2; }
  rm -f "$results/case$n.log" "$results/case$n.log.again"
  printf '\nCase %s\n' "$n"
  started=$SECONDS
  "case$n"
  printf '  case %s took %ds\n' "$n" $((SECONDS - started))
done
tidy
trap - EXIT
dc rm -sf installer-test >/dev/null 2>&1 || true
printf '\n%s\n' "$( ((failures)) && echo "$failures check(s) failed." || echo 'All checks passed.')"
((failures == 0))
