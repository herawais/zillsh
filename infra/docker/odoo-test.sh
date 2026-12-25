#!/usr/bin/env bash
# The runtime image's test (T-130): infra/docker/odoo.Dockerfile and its scripts, run as
# docs/architecture/runtime-image.md says a pod runs them: not root, a read-only root
# filesystem, no capabilities. On the host, with Docker only:
#
#   infra/docker/odoo-test.sh          # builds the image, zillsh-odoo:<project>, and tests it
#   infra/docker/odoo-test.sh amd64    # builds the amd64 image and starts its programs
#
# Odoo 17.0 goes all the way to its login page: its source from the mirror, the sample
# repository from the test server with a deploy key, one more package, a database in the
# stack's postgres, then backups of it to the s3 service and to two SFTP servers, and back.
# For 16.0, 18.0 and 19.0, all the packages of Odoo's requirements.txt are installed and
# imported. It takes about six minutes, most of it compiling packages.
# It resets the test server's sample repository, starts postgres, mirror, s3 and testserver
# if they don't run, and removes what it made. ZILL_ODOO_TEST_KEEP=1 leaves its volumes.
# It runs with macOS's bash 3.2 too.

# The single-quoted scripts run inside a container, where they expand.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../.."

dc() { docker compose --progress quiet -f compose.dev.yml "$@"; }
project=$(dc config --format json | sed -n 's/^  "name": "\(.*\)",$/\1/p')
image=zillsh-odoo:$project
name=$project-odoo-test # of every container and volume it makes
failures=0
started=$SECONDS
out=$(mktemp -d)
watcher=

step() { printf '\n[%4ds] %s\n' $((SECONDS - started)) "$*"; }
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
has() { grep -qE -- "$2" "$out/$1"; } # LOG PATTERN
absent() { ! grep -qF -- "$@"; }                # TEXT FILE…
finish() {
  printf '\n%s In %ds.\n' "$( ((failures)) && echo "$failures check(s) failed." || echo 'All checks passed.')" $((SECONDS - started))
  ((failures == 0))
}

if [[ ${1:-} == amd64 ]]; then
  step 'The amd64 image'
  # On an arm64 host, by an emulator: the builder container brings its own, so this asks
  # nothing of the host's Docker. The programs start in one more build step for the same
  # reason: all but uv, which crashes under that emulator. The builder's version is
  # release-images.yml's.
  trap 'docker buildx rm "$name" >/dev/null 2>&1 || true; rm -rf "$out"' EXIT
  docker buildx inspect "$name" >/dev/null 2>&1 ||
    docker buildx create --name "$name" --driver docker-container --driver-opt image=docker.io/moby/buildkit:v0.35.2 >/dev/null
  { cat infra/docker/odoo.Dockerfile - <<'E'; } | docker buildx build --builder "$name" --progress plain --platform linux/amd64 --target check -f - . >"$out/amd64" 2>&1 ||
FROM runtime AS check
RUN --network=none dpkg --print-architecture \
 && for version in 3.10 3.12; do "python$version" -c "import platform, ssl, sqlite3; print(platform.python_version(), platform.machine())" || exit 1; done \
 && wkhtmltopdf --version && echo '<h1>Zillsh</h1>' >/tmp/a.html && wkhtmltopdf -q /tmp/a.html /tmp/a.pdf && head -c 4 /tmp/a.pdf && echo \
 && { /opt/zillsh/bin/nginx & } && sleep 5 && kill "$(cat /tmp/nginx.pid)" && echo 'nginx ran' \
 && nginx -v && rclone version | head -1 && psql --version && gcc --version | head -1 && zstd --version
E
    { tail -40 "$out/amd64"; fail 'it builds and every program starts'; }
  for pattern in amd64 '3\.10\.[0-9]+ x86_64' '3\.12\.[0-9]+ x86_64' 'wkhtmltopdf .*patched qt' '%PDF' 'nginx ran' 'rclone v1' 'psql .*18\.' 'gcc '; do
    check "it says $pattern" has amd64 "^#[0-9]+ [0-9.]+ $pattern"
  done
  finish
  exit
fi

cleanup() {
  [[ -z $watcher ]] || kill "$watcher" 2>/dev/null || true
  docker ps -aq --filter "name=^$name-" | xargs docker rm -f >/dev/null 2>&1 || true
  if [[ ${ZILL_ODOO_TEST_KEEP:-} != 1 ]]; then
    docker volume ls -q --filter "name=^$name-" | xargs docker volume rm >/dev/null 2>&1 || true
    { for database in odoo_test odoo_test_{full,key,only,kept,copy,scratch} odoo_linked; do echo "DROP DATABASE IF EXISTS $database WITH (FORCE);"; done; echo 'DROP ROLE IF EXISTS odoo_test;'; } |
      dc exec -T postgres psql -q -U zill >/dev/null 2>&1 || true
    dc exec -T s3 rm -rf /data/zill-backups/odoo-test >/dev/null 2>&1 || true
    dc exec -T testserver rm -rf /home/ubuntu/zillsh-odoo-test >/dev/null 2>&1 || true
  fi
  rm -rf "$out"
}
trap cleanup EXIT

# pod STEP VERSION ARG…: one container of an instance's pod. Its volumes: input-<version>
# holds what the engine gives (each step sees only its own folders of it), release-<version>
# is the pod's own disk, volume-<version> the instance's.
pod() {
  local step=$1 version=$2
  shift 2
  docker run --name "$name-$step-$version" --network "${project}_default" \
    --read-only --cap-drop ALL --security-opt no-new-privileges -v /tmp \
    -e PIP_INDEX_URL=http://mirror/pypi/simple/ -e PIP_TRUSTED_HOST=mirror -e UV_DEFAULT_INDEX=http://mirror/pypi/simple/ \
    -v "$name-release-$version:/release${release_mode:-}" "$@"
}
given() { echo "type=volume,src=$name-input-$1,dst=/run/zillsh/$2,volume-subpath=$2,readonly"; }          # VERSION FOLDER
shared() { echo "type=volume,src=$name-volume-$1,dst=/$2,volume-subpath=$2${3:+,$3}"; }                 # VERSION FOLDER [readonly]
write() { docker run --rm -i -v "$name-input-$1:/run/zillsh" --entrypoint sh "$image" -c 'cat >"/run/zillsh/$0"' "$2"; } # VERSION FILE

prepare() { # VERSION
  docker run --rm --user root -v "$name-input-$1:/in" -v "$name-volume-$1:/volume" "$image" \
    sh -c 'cd /in && mkdir -p input keys odoo admin sites && chown -R 1000:1000 /in && chmod 755 /volume && chown 1000:1000 /volume'
  docker run --rm -v "$name-volume-$1:/volume" "$image" mkdir -p /volume/data /volume/releases
}
fetch() { pod fetch "$1" --rm --mount "$(given "$1" input)" --mount "$(given "$1" keys)" "${@:2}" "$image" /opt/zillsh/bin/fetch; }
build() { pod build "$1" --rm --mount "$(given "$1" input)" --mount "$(shared "$1" releases)" "${@:2}" "$image" /opt/zillsh/bin/build; }

# Every process's arguments while a container runs, for the check that no secret is there.
watch_arguments() {
  while :; do
    docker ps -q --filter "name=^$name-" | while read -r id; do docker top "$id" -eo pid,args; done >>"$out/arguments" 2>/dev/null || true
    sleep 0.05 # a clone of the sample repository is over in a moment
  done
}

step "The image, $image"
docker build --quiet -f infra/docker/odoo.Dockerfile -t "$image" . >/dev/null
docker image inspect "$image" --format '  {{.Architecture}}, {{.Size}} bytes'
check 'it has what the web shell and the sizes need' docker run --rm --network none "$image" bash -c 'type less psql du stty >/dev/null'
cleanup_before=$(docker volume ls -q --filter "name=^$name-")
[[ -z $cleanup_before ]] || xargs docker volume rm >/dev/null <<<"$cleanup_before"

step 'The stack: postgres, mirror, s3, testserver'
dc up -d --wait postgres mirror s3 testserver
fixture() {
  docker run --rm --network "${project}_default" -v "$PWD/infra/ansible/tests:/tests:ro" -v "${project}_keys:/keys:ro" \
    -e ZILL_TESTSERVER_KEY=/keys/id_ed25519 "$image" /tests/sample-addons.sh "$@"
}
sample_commit=$(fixture publish)
for version in 16.0 17.0 18.0 19.0; do prepare "$version"; done
docker run --rm -v "$name-input-17.0:/in" "$image" ssh-keygen -q -t ed25519 -N '' -C odoo-test -f /in/deploy_key
docker run --rm -v "$name-input-17.0:/in" "$image" sh -c 'cp /in/deploy_key /in/keys/sample00; cp /in/deploy_key /in/keys/linked00'
key_line=$(docker run --rm -v "$name-input-17.0:/in" "$image" sed -n 3p /in/deploy_key)
password="pass'word \"\\ $RANDOM$RANDOM é"
db_password=db$RANDOM$RANDOM$RANDOM
watch_arguments &
watcher=$!

step 'fetch, 17.0'
# A repository whose requirements.txt is a link to a deploy key: it must not be read.
docker run --rm -v "$name-volume-17.0:/volume" "$image" sh -ec '
  git init -q -b main /volume/linked && cd /volume/linked && mkdir linked_module && echo "{\"name\": \"Linked\", \"depends\": [\"base\"]}" >linked_module/__manifest__.py
  touch linked_module/__init__.py && ln -s /run/zillsh/keys/linked00 requirements.txt && git add . && git -c user.name=t -c user.email=t@zill.test commit -qm Linked'
sample='{"id": "sample00", "url": "git@testserver:/srv/git/sample_addons.git", "branch": "main", "commit": "", "kind": "addons"}'
linked='{"id": "linked00", "url": "/volume/linked", "branch": "main", "commit": "", "kind": "enterprise"}'
write 17.0 input/fetch.json <<<"{\"odoo_version\": \"17.0\", \"odoo_repo\": \"git://mirror/odoo.git\", \"repositories\": [$linked, $sample]}"
status=0
fetch 17.0 -v "$name-volume-17.0:/volume:ro" >"$out/refused" 2>&1 || status=$?
check 'a key the git host refuses: exit 1' [ "$status" = 1 ]
check '…and the last line names the repository' grep -qE '^Zillsh: Could not read repository git@testserver:.*Permission denied' <(tail -1 "$out/refused")
docker run --rm -v "$name-release-17.0:/release" "$image" find /release -mindepth 1 -delete
fixture authorize "$(docker run --rm -v "$name-input-17.0:/in" "$image" cat /in/deploy_key.pub)"
now=$SECONDS
fetch 17.0 -v "$name-volume-17.0:/volume:ro" >"$out/fetch" 2>&1 || { cat "$out/fetch"; fail 'fetch'; finish; exit 1; }
echo "  fetched in $((SECONDS - now))s"
check 'the sample repository is at its commit' has fetch "ZILLSH-RESULT .*\"id\": \"sample00\", \"kind\": \"addons\", \"commit\": \"$sample_commit\", \"commit_message\": \"Add the sample module\", \"requirements\": \"tabulate==0.9.0\", \"modules\": \[\"zill_sample\"\]"
check 'a requirements.txt that links to a deploy key is not read' has fetch '"id": "linked00".*"commit_message": "Linked", "requirements": ""'
check 'Enterprise comes after the addons in the addons path' has fetch '"addons_paths": \["/release/repos/sample00", "/release/repos/linked00", "/release/odoo/odoo/addons", "/release/odoo/addons"\]'
check "the git host's key is reported" has fetch '"known_hosts": ".*ssh-ed25519'

step 'build, 17.0; and fetch and build the packages of 16.0, 18.0 and 19.0 beside it'
write 17.0 input/build.json <<<'{"release": "r1", "requirements": "# one more\nphonenumbers==8.13.40\n", "keep": ["r0"]}'
docker run --rm -v "$name-volume-17.0:/volume" "$image" touch /volume/releases/{r0,older}.tar.zst /volume/releases/r9.tar.zst.partial
packages() { # VERSION: only Odoo's requirements.txt, from GitHub, in a source of its own
  docker run --rm -v "$name-volume-$1:/volume" "$image" python3.12 -c '
import subprocess, sys, urllib.request
version = sys.argv[1]
subprocess.run(["git", "init", "-q", "-b", version, "/volume/odoo"], check=True)
urllib.request.urlretrieve("https://raw.githubusercontent.com/odoo/odoo/%s/requirements.txt" % version, "/volume/odoo/requirements.txt")
subprocess.run("cd /volume/odoo && git add . && git -c user.name=t -c user.email=t@zill.test commit -qm Odoo", shell=True, check=True)' "$1"
  write "$1" input/fetch.json <<<"{\"odoo_version\": \"$1\", \"odoo_repo\": \"/volume/odoo\", \"repositories\": []}"
  write "$1" input/build.json <<<'{"release": "r1"}'
  fetch "$1" -v "$name-volume-$1:/volume:ro" && build "$1" &&
    docker run --rm --read-only --tmpfs /tmp --network none -v "$name-release-$1:/release:ro" "$image" /release/venv/bin/python -c '
import sys, gevent, greenlet, ldap, lxml.etree, PIL.Image, psycopg2, reportlab, cryptography, werkzeug, zeep
print("imported with Python %d.%d" % sys.version_info[:2])'
}
now=$SECONDS
jobs=()
for version in 16.0 18.0 19.0; do
  { packages "$version" >"$out/build-$version" 2>&1; echo "  $version done after $((SECONDS - now))s"; } &
  jobs+=($!)
done
built=0
build 17.0 >"$out/build" 2>&1 || built=$?
echo "  17.0 built in $((SECONDS - now))s"
[[ $built == 0 ]] || tail -30 "$out/build"
check 'build ends well' [ "$built" = 0 ]
grep '^ZILLSH-RESULT' "$out/build" | sed 's/^/  /' || true
check 'it deletes the releases it was not told to keep' has build '"deleted": \["older"\]'
check 'the volume holds the kept release and the new one, nothing half-made' \
  [ "$(docker run --rm -v "$name-volume-17.0:/volume" "$image" ls /volume/releases | paste -sd ' ' -)" = 'r0.tar.zst r1.tar.zst' ]
check 'the release has no .git and no browser tests of Odoo' \
  [ -z "$(docker run --rm -v "$name-release-17.0:/release" "$image" sh -c 'find /release -name .git; find /release/odoo/addons /release/odoo/odoo/addons -path "*/static/tests"')" ]
for job in "${jobs[@]}"; do wait "$job" || true; done
for pair in 16.0:3.10 18.0:3.12 19.0:3.12; do
  version=${pair%:*}
  if has "build-$version" "^imported with Python ${pair#*:}\$"; then pass "$version: its packages install and load with Python ${pair#*:}"; else
    fail "$version: its packages install and load"
    tail -30 "$out/build-$version"
  fi
done

step 'database, 17.0'
dc exec -T postgres psql -q -U zill -v ON_ERROR_STOP=1 <<<"CREATE ROLE odoo_test LOGIN PASSWORD '$db_password'; CREATE DATABASE odoo_test OWNER odoo_test TEMPLATE template0 ENCODING 'UTF8'"
write 17.0 odoo/odoo.conf <<E
[options]
db_host = postgres
db_port = 5432
db_user = odoo_test
db_password = $db_password
db_name = odoo_test
dbfilter = ^odoo_test\$
list_db = False
admin_passwd = $db_password
proxy_mode = True
workers = 0
http_interface = 0.0.0.0
http_port = 8069
gevent_port = 8072
data_dir = /data
server_wide_modules = base,web,zillsh_login
zillsh_login_public_key = A6EHv/POEL4dcN0Y50vAmWfk1jCbpQ1fHdyGZBJVMbg=
zillsh_instance_id = k3x9m2pa
E
printf %s "$password" | write 17.0 admin/password
database() {
  pod database 17.0 --rm --mount "$(given 17.0 input)" --mount "$(given 17.0 odoo)" --mount "$(given 17.0 admin)" \
    --mount "$(shared 17.0 data)" "$image" /opt/zillsh/bin/database
}
# Into the same volume the build used, as if it were the disk of a new pod.
unpack() { pod unpack 17.0 --rm --mount "$(shared 17.0 releases readonly)" -e ZILL_RELEASE="$1" "$image" /opt/zillsh/bin/unpack; }
status=0
unpack r5 >"$out/unpack" 2>&1 || status=$?
check 'unpack refuses a release that is not there' [ "$status:$(tail -1 "$out/unpack")" = "1:Zillsh: there is no release r5 on the instance's volume" ]
now=$SECONDS
unpack r1 >"$out/unpack" 2>&1 || cat "$out/unpack"
check "unpack, in $((SECONDS - now))s" has unpack '^Unpacked the release r1'
write 17.0 input/database.json <<<'{"create": {"language": "fr_FR", "country": "BE", "demo": false}, "upgrade": "none"}'
now=$SECONDS
database >"$out/create" 2>&1 || cat "$out/create"
check "create, in $((SECONDS - now))s" has create '^ZILLSH-RESULT \{"database": "created", "duplicates": \[\], "skipped_upgrades": \[\]\}'
status=0
database >"$out/again" 2>&1 || status=$?
check 'create refuses a database that is not empty' [ "$status:$(tail -1 "$out/again")" = "1:Zillsh: The database odoo_test is not empty, so Odoo's can't be created in it" ]
write 17.0 input/database.json <<<'{"upgrade": ["zill_sample", "base", "nope"]}'
database >"$out/upgrade" 2>&1 || cat "$out/upgrade"
check 'upgrade, and the modules that are not installed skipped' has upgrade '^ZILLSH-RESULT .*"kept".*"skipped_upgrades": \["zill_sample", "nope"\]'

step 'run, 17.0, behind Nginx'
write 17.0 sites/site.conf <<'E'
upstream odoo {
  zone odoo 64k;
  server odoo:8069 resolve;
}
server {
  listen 8080;
  location / {
    proxy_pass http://odoo;
    proxy_set_header X-Forwarded-Host $host;
  }
}
E
now=$SECONDS
release_mode=:ro pod run 17.0 -d --network-alias odoo --mount "$(given 17.0 odoo)" --mount "$(shared 17.0 data)" \
  "$image" >/dev/null
docker run -d --name "$name-nginx-17.0" --network "${project}_default" --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp \
  --mount "type=volume,src=$name-input-17.0,dst=/etc/nginx/conf.d,volume-subpath=sites,readonly" "$image" /opt/zillsh/bin/nginx >/dev/null
# Signs in and reads what database set. The password comes on standard input.
printf '%s' "$password" | docker run --rm -i --network "${project}_default" "$image" python3.12 -c '
import http.cookiejar, json, re, sys, time, urllib.request
base = "http://" + sys.argv[1] + ":8080"
browser = urllib.request.build_opener(urllib.request.HTTPCookieProcessor(http.cookiejar.CookieJar()))
for _ in range(120):
    try:
        page = browser.open(base + "/web/login", timeout=20)
        break
    except OSError:
        time.sleep(0.5)
html = page.read().decode()
print("login page", page.status, "name=\"password\"" in html, flush=True)
# Odoo builds an asset bundle, an attachment, when a browser asks for it.
browser.open(base + re.search(r"/web/assets/[^\"]+", html).group(), timeout=120).read()
def call(path, params):
    request = urllib.request.Request(base + path, json.dumps({"jsonrpc": "2.0", "params": params}).encode(), {"Content-Type": "application/json"})
    answer = json.load(browser.open(request, timeout=60))
    return answer.get("result", answer.get("error"))
user = call("/web/session/authenticate", {"db": "odoo_test", "login": "admin", "password": sys.stdin.read()})
print("signed in", user.get("uid"), user.get("user_context", {}).get("lang"), flush=True)
def read(model, method, *args):
    return call("/web/dataset/call_kw", {"model": model, "method": method, "args": args, "kwargs": {}})
print("country", read("res.company", "read", [1], ["country_id", "currency_id"]), flush=True)
read("ir.module.module", "update_list")
print("modules", sorted(m["name"] for m in read("ir.module.module", "search_read", [["name", "in", ["zill_sample", "linked_module"]]], ["name"])))
' "$name-nginx-17.0" >"$out/client" 2>&1 || true
echo "  answered and checked in $((SECONDS - now))s"
docker logs "$name-run-17.0" >"$out/run" 2>&1
check 'the login page answers through Nginx' has client '^login page 200 True'
check "the admin's password and language are set" has client '^signed in 2 fr_FR'
check "the company's country and currency are set" has client '^country .*Belgi.*EUR'
check "both repositories' modules are found" has client "^modules \['linked_module', 'zill_sample'\]"
check 'Odoo logged no error' eval '! has run " (ERROR|CRITICAL) "'
check 'wkhtmltopdf makes a PDF' \
  [ "$(docker exec "$name-run-17.0" sh -c 'echo "<h1>Zillsh</h1>" >/tmp/a.html && wkhtmltopdf -q /tmp/a.html /tmp/a.pdf && head -c 4 /tmp/a.pdf')" = '%PDF' ]
check "Odoo can't write to its release" eval '! docker exec "$name-run-17.0" touch /release/x 2>/dev/null'
step 'backup, restore, copy, export and delete-filestores, 17.0, while Odoo runs'
# On the s3 service, and on two SFTP servers: OpenSSH on the test server with a key, and
# rclone's own with a password. What a server's playbook writes is compared by hand (T-135).
key="odoo-test/$RANDOM$RANDOM"
sftp_password="sftp pass'\"$RANDOM$RANDOM"
s3='"zill_storage_kind": "s3", "zill_s3_endpoint": "http://s3:7070", "zill_s3_region": "us-east-1", "zill_s3_bucket": "zill-backups", "zill_s3_access_key": "zill-dev"'
sftp='"zill_storage_kind": "sftp", "zill_sftp_port": 22, "zill_sftp_user": "ubuntu", "zill_sftp_host": "testserver", "zill_sftp_path": "zillsh-odoo-test"'
by_password='"zill_storage_kind": "sftp", "zill_sftp_port": 2022, "zill_sftp_user": "backups", "zill_sftp_host": "sftp", "zill_sftp_path": "/", "zill_sftp_password": "'${sftp_password//\"/\\\"}'"'
storage_json() { write 17.0 "storage-$1/storage.json"; } # NAME, the JSON on standard input
docker run --rm -v "$name-input-17.0:/in" "$image" sh -c 'mkdir /in/storage-s3 /in/storage-wrong /in/storage-key /in/storage-password /in/storage-refused /in/storage-host
  ssh-keygen -q -t ed25519 -N "" -C sftp -f /in/sftp_host'
storage_json s3 <<<"{$s3, \"zill_s3_secret_key\": \"zill-dev-secret-key\"}"
storage_json wrong <<<"{$s3, \"zill_s3_secret_key\": \"not-the-secret-key\"}"
docker run --rm --user root -v "${project}_keys:/keys:ro" -e given="$sftp" "$image" python3.12 -c '
import json, os
given = json.loads("{" + os.environ["given"] + "}")
print(json.dumps({**given, "zill_sftp_key": open("/keys/id_ed25519").read(), "zill_sftp_host_key": open("/keys/ssh_host_ed25519_key.pub").read().strip()}))' |
  storage_json key
sftp_key_line=$(docker run --rm --user root -v "${project}_keys:/keys:ro" "$image" sed -n 3p /keys/id_ed25519)
sftp_host_key=$(docker run --rm -v "$name-input-17.0:/in" "$image" cut -d' ' -f1,2 /in/sftp_host.pub)
storage_json password <<<"{$by_password, \"zill_sftp_host_key\": \"$sftp_host_key\"}"
storage_json refused <<<"{${by_password/backups/nobody}, \"zill_sftp_host_key\": \"$sftp_host_key\"}"
storage_json host <<<"{$by_password, \"zill_sftp_host_key\": \"$(docker run --rm -v "$name-input-17.0:/in" "$image" cut -d' ' -f1,2 /in/deploy_key.pub)\"}"
docker run -d --name "$name-sftp" --network "${project}_default" --network-alias sftp --tmpfs /srv:uid=1000 -e RCLONE_USER=backups -e RCLONE_PASS="$sftp_password" \
  -v "$name-input-17.0:/in:ro" "$image" rclone serve sftp /srv --addr :2022 --key /in/sftp_host >/dev/null

# JSON for stage. Apart: bash 3.2 expands braces in quotes inside "$(…)".
backed() { printf '{"database": "%s", "key": "%s/%s"%s}' "$1" "$key" "$2" "${3:-}"; }                                 # DATABASE KEY [MORE JSON]
restore() { backed "odoo_test_$1" "$2" ", \"odoo_version\": \"${4:-17.0}\"${3:-}"; } # DATABASE KEY [MORE JSON] [ODOO VERSION]
# stage LABEL SCRIPT STORAGE JSON [ARG…]: one step of a Job, its output in $out/LABEL. Prints
# its exit status, a colon and its last line.
stage() {
  local label=$1 script=$2 storage=$3 status=0
  write 17.0 "input-$label/$script.json" <<<"$4"
  shift 4
  # In memory, as the contract asks: the storage's credentials go there. 256 MB in all.
  docker run --rm --name "$name-$script-$label" --network "${project}_default" --memory 256m --memory-swap 256m \
    --read-only --cap-drop ALL --security-opt no-new-privileges --tmpfs /tmp \
    -e PGHOST=postgres -e PGUSER=odoo_test -e PGPASSWORD="$db_password" \
    --mount "type=volume,src=$name-input-17.0,dst=/run/zillsh/input,volume-subpath=input-$label,readonly" \
    --mount "type=volume,src=$name-input-17.0,dst=/run/zillsh/storage,volume-subpath=storage-$storage,readonly" \
    "$@" "$image" "/opt/zillsh/bin/$script" >"$out/$label" 2>&1 || status=$?
  printf '%s:%s' "$status" "$(tail -1 "$out/$label")"
}
says() { # DESCRIPTION EXPECTED(a glob) ACTUAL
  # shellcheck disable=SC2053
  if [[ $3 == $2 ]]; then pass "$1"; else fail "$1 (it said: $3)"; fi
}
sql() { dc exec -T postgres psql -U zill -At -v ON_ERROR_STOP=1 "$@"; } # -d DATABASE -c SQL
data=$(shared 17.0 data)
labels='full files-key database-only wrong nowhere refused host restored from-key from-only kept own missing cut cut-dump newer older taken outside links no-room copied source-version zip zip-only deleted'
docker run --rm -v "$name-input-17.0:/in" -e labels="$labels" "$image" sh -c 'for label in $labels; do mkdir "/in/input-$label"; done'
for database in full key only kept copy scratch; do
  sql -d postgres -c "CREATE DATABASE odoo_test_$database OWNER odoo_test TEMPLATE template0 ENCODING 'UTF8'"
done >/dev/null
dc exec -T testserver rm -rf /home/ubuntu/zillsh-odoo-test
# Things a filestore could hold that are none of its files: links to the storage's credentials.
docker run --rm -v "$name-volume-17.0:/volume" "$image" sh -ec 'cd /volume/data/filestore && mkdir -p odoo_test/zz
  ln -s /run/zillsh/storage/storage.json odoo_test/zz/stolen && ln -s /run/zillsh/storage odoo_linked'
attachments="SELECT count(*), sum(file_size) FROM ir_attachment WHERE store_fname IS NOT NULL"
files() { # DATABASE: every plain file of its filestore, by name and content
  docker run --rm -v "$name-volume-17.0:/volume:ro" "$image" sh -c 'cd "/volume/data/filestore/$0" && find . -type f -exec sha256sum {} + | sort -k 2' "$1"
}

now=$SECONDS
says 'a full backup on S3' '0:ZILLSH-RESULT {"database_bytes": [1-9]*, "filestore_bytes": [1-9]*, "odoo_version": "17.0"}' \
  "$(stage full backup s3 "$(backed odoo_test full)" --mount "$data,readonly")"
says '…by SFTP, with a key, on OpenSSH' '0:ZILLSH-RESULT {"database_bytes": [1-9]*, "filestore_bytes": [1-9]*' \
  "$(stage files-key backup key "$(backed odoo_test full)" --mount "$data,readonly")"
says '…of the database only, by SFTP, with a password' '0:ZILLSH-RESULT {"database_bytes": [1-9]*, "filestore_bytes": null, "odoo_version": "17.0"}' \
  "$(stage database-only backup password "$(backed odoo_test only ', "filestore": false')")"
says 'a wrong secret key is refused before anything is dumped' '1:Zillsh: Could not reach bucket zill-backups at http://s3:7070: *SignatureDoesNotMatch*' \
  "$(stage wrong backup wrong "$(backed odoo_test x)")"
says 'a wrong login too' "1:Zillsh: Could not reach SFTP storage nobody@sftp:2022: the login failed: it refused nobody with this password" \
  "$(stage refused backup refused "$(backed odoo_test x)")"
says 'and a host key that is not the recorded one' "1:Zillsh: Could not reach SFTP storage backups@sftp:2022: its host key doesn't match the one recorded for it, so nothing was sent to it" \
  "$(stage host backup host "$(backed odoo_test x)")"
says "a filestore that is a link is not followed" '1:Zillsh: odoo_linked: Not a directory' \
  "$(sql -d postgres -c 'CREATE DATABASE odoo_linked TEMPLATE odoo_test_scratch OWNER odoo_test' >/dev/null
     sql -d odoo_linked -c "CREATE TABLE ir_module_module AS SELECT 'base' AS name, '17.0.1.3' AS latest_version" -c 'GRANT SELECT ON ir_module_module TO odoo_test' >/dev/null
     stage nowhere backup s3 "$(backed odoo_linked linked)" --mount "$data,readonly")"
echo "  backed up in $((SECONDS - now))s"

now=$SECONDS
says 'it restores into a new database and filestore' '0:ZILLSH-RESULT {}' "$(stage restored restore s3 "$(restore full full)" --mount "$data")"
expected=$(files odoo_test)
check '…with every file, and no link' [ "$(files odoo_test_full)" = "$expected" ]
check '…and none of the links' [ -z "$(docker run --rm -v "$name-volume-17.0:/volume:ro" "$image" find /volume/data/filestore/odoo_test_full -type l)" ]
check '…and every attachment' [ "$(sql -d odoo_test_full -c "$attachments")" = "$(sql -d odoo_test -c "$attachments")" ]
says 'so does the one on SFTP' '0:ZILLSH-RESULT {}' "$(stage from-key restore key "$(restore key full)" --mount "$data")"
check '…with every file' [ "$(files odoo_test_key)" = "$expected" ]
says 'a database-only backup restores with an empty filestore' '0:ZILLSH-RESULT {}' \
  "$(stage from-only restore password "$(restore only only ', "filestore": false')" --mount "$data")"
bundles="SELECT count(*) FROM ir_attachment WHERE res_model = 'ir.ui.view' AND url LIKE '/web/assets/%'"
check '…without the asset bundles' [ "$(sql -d odoo_test -c "$bundles" | sed 's/^[1-9].*/some/'):$(sql -d odoo_test_only -c "$bundles")" = some:0 ]
says "or beside the instance's own files" '0:ZILLSH-RESULT {}' \
  "$(stage kept restore password "$(restore kept only ', "filestore": false, "keep_filestore": "odoo_test"')" --mount "$data")"
check '…which are all there' [ "$(files odoo_test_kept)" = "$expected" ]
check '…and take no room of their own' [ "$(docker run --rm -v "$name-volume-17.0:/volume:ro" "$image" find /volume/data/filestore/odoo_test_kept -type f -links 1 | wc -l | tr -d ' ')" = 0 ]
echo "  restored in $((SECONDS - now))s"

# Broken backups, made from the good one. Each must fail with its reason and leave no file.
# shellcheck disable=SC2016
docker run --rm -i --network "${project}_default" -v "$name-input-17.0:/in:ro" -e key="$key" -e PYTHONPATH=/opt/zillsh/bin "$image" python3.12 - <<'E' >"$out/broken" 2>&1 || { cat "$out/broken"; fail 'the broken backups are made'; }
import io, json, os, subprocess, tarfile, storage
storage.STORAGE = "/in/storage-s3/storage.json"
key = os.environ["key"]
with storage.open_backup(key + "/full") as full:
    def get(file): return subprocess.run(full.reading(file), check=True, capture_output=True).stdout
    dump, files = get("database.dump"), get("filestore.tar.gz")
    def put(name, **objects):
        for file, data in objects.items():
            subprocess.run(["rclone", "rcat", "zill:zill-backups/%s/%s/%s" % (key, name, file.replace("_", "."))], input=data, check=True)
    def tar(*entries):
        packed = io.BytesIO()
        with tarfile.open(fileobj=packed, mode="w:gz") as out:
            for name, kind, link in entries:
                entry = tarfile.TarInfo(name)
                entry.type, entry.linkname = kind, link
                entry.size = 4 if kind == tarfile.REGTYPE else 0
                out.addfile(entry, io.BytesIO(b"evil"))
        return packed.getvalue()
    put("missing", database_dump=dump)
    # Cut where gzip ends early but the tar's last header is whole: only gzip notices.
    put("cut", database_dump=dump, filestore_tar_gz=files[:-6])
    put("cut-dump", database_dump=dump[: len(dump) // 2], filestore_tar_gz=files)
    put("newer", database_dump=dump.replace(b"18.", b"99.", 2), filestore_tar_gz=files)
    put("outside", database_dump=dump, filestore_tar_gz=tar(("../../../../tmp/evil", tarfile.REGTYPE, "")))
    put("links", database_dump=dump, filestore_tar_gz=tar(("aa", tarfile.SYMTYPE, "/data"), ("aa/evil", tarfile.REGTYPE, "")))
E
broken() { # LABEL DESCRIPTION EXPECTED [JSON]
  sql -d postgres -c 'DROP DATABASE IF EXISTS odoo_test_scratch' -c "CREATE DATABASE odoo_test_scratch OWNER odoo_test TEMPLATE template0 ENCODING 'UTF8'" >/dev/null 2>&1
  says "$2" "$3" "$(stage "$1" restore s3 "${4:-$(restore scratch "$1")}" --mount "$data")"
  check '…and leaves no file' [ -z "$(docker run --rm -v "$name-volume-17.0:/volume:ro" "$image" find /volume/data/filestore -name 'odoo_test_scratch*' -o -name evil)" ]
}
now=$SECONDS
broken missing 'an incomplete backup is refused' "1:Zillsh: Bucket zill-backups has no filestore.tar.gz under $key/missing."
broken cut 'so is a filestore cut short' "1:Zillsh: Could not read the backup's filestore.tar.gz: *"
broken cut-dump 'and a dump cut short' "1:Zillsh: Could not restore the backup's database: pg_restore: error: *"
broken newer "a newer Postgres's backup" '1:Zillsh: The backup comes from Postgres 99, and this cluster runs Postgres 18, which cannot restore it.*'
broken older "another Odoo version's" '1:Zillsh: The backup holds a database of Odoo 17.0; this instance runs Odoo 18.0.' \
  "$(restore scratch full '' 18.0)"
broken outside 'a file outside the filestore' "1:Zillsh: The backup's filestore.tar.gz has a file outside its folder, so it was not restored"
says 'a link in the backup is not made, so nothing goes through it' '0:ZILLSH-RESULT {}' \
  "$(sql -d postgres -c 'DROP DATABASE odoo_test_scratch' -c "CREATE DATABASE odoo_test_scratch OWNER odoo_test TEMPLATE template0" >/dev/null
     stage links restore s3 "$(restore scratch links)" --mount "$data")"
check '…and its file stays inside' [ "$(docker run --rm -v "$name-volume-17.0:/volume:ro" "$image" find /volume/data -name evil)" = /volume/data/filestore/odoo_test_scratch/aa/evil ]
says 'a database that is not empty is refused' '1:Zillsh: The database odoo_test_full is not empty, so nothing can be restored in it' \
  "$(stage taken restore s3 "$(restore full full)" --mount "$data")"
sql -d postgres -c 'DROP DATABASE odoo_test_scratch' -c "CREATE DATABASE odoo_test_scratch OWNER odoo_test TEMPLATE template0" >/dev/null
says 'a full volume says so' "1:Zillsh: The instance's volume is full: there is no room for the filestore" \
  "$(stage no-room restore s3 "$(restore scratch full)" --tmpfs /data:uid=1000,size=64k)"
echo "  broken backups tried in $((SECONDS - now))s"

now=$SECONDS
source_=(-e ZILL_SOURCE_USER=odoo_test -e ZILL_SOURCE_PASSWORD="$db_password" --mount "$data" --mount "type=volume,src=$name-volume-17.0,dst=/source,volume-subpath=data,readonly")
says 'a copy of another Odoo version is refused' '1:Zillsh: The database to copy is of Odoo 17.0; this instance runs Odoo 16.0, and a copy needs the same version.' \
  "$(stage source-version copy s3 '{"source": "odoo_test", "database": "odoo_test_copy", "odoo_version": "16.0"}' "${source_[@]}")"
says 'copy' '0:ZILLSH-RESULT {}' \
  "$(stage copied copy s3 '{"source": "odoo_test", "database": "odoo_test_copy", "odoo_version": "17.0"}' "${source_[@]}")"
check '…with every file' [ "$(files odoo_test_copy)" = "$expected" ]
docker run --rm -v "$name-input-17.0:/in" "$image" sh -c 'mkdir /in/odoo-copy && sed "s/^db_name = .*/db_name = odoo_test_copy/; s/^dbfilter = .*/dbfilter = ^odoo_test_copy\$/" /in/odoo/odoo.conf >/in/odoo-copy/odoo.conf'
write 17.0 input/database.json <<<'{"neutralize": true}'
release_mode=:ro pod neutralize 17.0 --rm --mount "$(given 17.0 input)" --mount "type=volume,src=$name-input-17.0,dst=/run/zillsh/odoo,volume-subpath=odoo-copy,readonly" \
  --mount "$data" "$image" /opt/zillsh/bin/database >"$out/neutralize" 2>&1 || cat "$out/neutralize"
check 'database neutralizes it' has neutralize '^ZILLSH-RESULT \{"database": "kept"'
own="SELECT value FROM ir_config_parameter WHERE key IN ('database.secret', 'database.uuid') ORDER BY key"
check '…with no scheduled action but its clean-up, and mail disabled' \
  [ "$(sql -d odoo_test_copy -c "SELECT (SELECT value FROM ir_config_parameter WHERE key = 'database.is_neutralized'), (SELECT count(*) FROM ir_cron WHERE active) <= 1, (SELECT string_agg(smtp_host, ',') FROM ir_mail_server WHERE active)")" = 'true|t|invalid' ]
check '…with a secret and UUID of its own' [ -z "$(comm -12 <(sql -d odoo_test -c "$own" | sort) <(sql -d odoo_test_copy -c "$own" | sort))" ]
write 17.0 input/database.json <<<'{"neutralize": true, "mail_catcher": true}'
release_mode=:ro pod neutralize 17.0 --rm --mount "$(given 17.0 input)" --mount "type=volume,src=$name-input-17.0,dst=/run/zillsh/odoo,volume-subpath=odoo-copy,readonly" \
  --mount "$data" "$image" /opt/zillsh/bin/database >"$out/caught" 2>&1 || cat "$out/caught"
check 'told that mail is caught, it leaves no mail server' \
  [ "$(tail -1 "$out/caught" | cut -c1-34) $(sql -d odoo_test_copy -c "SELECT count(*) FILTER (WHERE active), count(*) FILTER (WHERE smtp_host = 'invalid') FROM ir_mail_server")" = 'ZILLSH-RESULT {"database": "kept", 0|0' ]
echo "  copied and neutralized in $((SECONDS - now))s"

now=$SECONDS
says "export: Odoo's zip" '0:ZILLSH-RESULT {"zip_bytes": [1-9]*}' "$(stage zip export s3 "$(backed '' full)")"
says '…not of a database-only backup' "1:Zillsh: SFTP storage backups@sftp:2022 has no filestore.tar.gz under /$key/only." \
  "$(stage zip-only export password "$(backed '' only)")"
docker run --rm -i --network "${project}_default" -v "$name-input-17.0:/in:ro" -e key="$key" -e PYTHONPATH=/opt/zillsh/bin "$image" python3.12 - <<'E' >"$out/unzipped" 2>&1 || true
import json, os, subprocess, zipfile, storage
storage.STORAGE = "/in/storage-s3/storage.json"
with storage.open_backup(os.environ["key"] + "/full") as full:
    subprocess.run(["rclone", "copyto", full.remote + "/odoo.zip", "/tmp/odoo.zip"], check=True)
zipped = zipfile.ZipFile("/tmp/odoo.zip")
manifest = json.loads(zipped.read("manifest.json"))
print(zipped.testzip(), manifest["db_name"], manifest["version"], manifest["pg_version"], "base" in manifest["modules"],
      b"CREATE TABLE public.ir_module_module" in zipped.read("dump.sql"), sum(n.startswith("filestore/") for n in zipped.namelist()))
E
check '…whole, with its manifest, SQL and files' \
  [ "$(cat "$out/unzipped")" = "None odoo_test 17.0 18.0 True True $(wc -l <<<"$expected" | tr -d ' ')" ]
says 'delete-filestores' '0:ZILLSH-RESULT {}' \
  "$(stage deleted delete-filestores s3 '{"databases": ["odoo_test_full", "odoo_test_key", "odoo_test_gone"]}' --mount "$data")"
check '…those, and no other' \
  [ "$(docker run --rm -v "$name-volume-17.0:/volume:ro" "$image" sh -c 'ls -d /volume/data/filestore/odoo_test*' | sed 's|.*/||' | paste -sd ' ' -)" = 'odoo_test odoo_test_copy odoo_test_kept odoo_test_only odoo_test_scratch' ]
# But checklist/: Odoo's own clean-up, which may run meanwhile, empties it.
own_files() { grep -v ' \./checklist/' <<<"$1"; }
left=$(files odoo_test)
check "…and the instance's own files are as they were" [ "$(own_files "$left")" = "$(own_files "$expected")" ]
diff <(own_files "$expected") <(own_files "$left") || true # which file, when the check fails
echo "  exported and deleted in $((SECONDS - now))s"

now=$SECONDS
docker stop -t 30 "$name-run-17.0" >/dev/null
check "Odoo stops by itself when asked, in $((SECONDS - now))s" [ $((SECONDS - now)) -lt 20 ]

step 'check-storage, from two containers'
storage() {
  docker run --rm --name "$name-storage-$1" --read-only --cap-drop ALL --network none --tmpfs /tmp -v "$name-storage:/volume" \
    "$image" /opt/zillsh/bin/check-storage "$1" "$2"
}
storage a b >"$out/storage-a" 2>&1 &
other=$!
storage b a >"$out/storage-b" 2>&1 || true
wait "$other" || true
for pod in a b; do
  tail -1 "$out/storage-$pod" | sed 's/^/  /'
  check "pod $pod: reads, writes and locks" has "storage-$pod" '^ZILLSH-RESULT .*"lock_error": null'
done

step 'Secrets'
kill "$watcher"
wait "$watcher" 2>/dev/null || true
watcher=
for pattern in bin/fetch bin/build bin/database bin/backup bin/restore bin/copy bin/export 'git clone' 'pg_restore' 'rclone r?cat'; do
  check "the watch saw $pattern" has arguments "$pattern"
done
for pair in "the deploy key:$key_line" "the admin password:$password" "the database password:$db_password" "the S3 secret key:zill-dev-secret-key" \
  "the SFTP password:$sftp_password" "the SFTP key:$sftp_key_line"; do
  check "${pair%%:*} is in no output" absent "${pair#*:}" "$out"/[!a]* "$out/again"
  check "${pair%%:*} is in no process's arguments" absent "${pair#*:}" "$out/arguments"
done
check 'the deploy key is in no file of the release or the volume' \
  docker run --rm -v "$name-release-17.0:/release:ro" -v "$name-volume-17.0:/volume:ro" -e key="$key_line" "$image" sh -c '! grep -rqF -- "$key" /release /volume'
docker history --no-trunc "$image" >"$out/history"
check "nothing secret in the image's layers' commands" eval '! has history "PRIVATE KEY|[Pp]assword|[Tt]oken"'
finish
