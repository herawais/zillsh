#!/usr/bin/env bash
# The Helm chart's test (T-127): infra/helm/zillsh on a real Kubernetes, k3s in a
# container of the development stack. On the host, with git and Docker only:
#
#   infra/docker/chart-test.sh           # everything, from nothing
#   infra/docker/chart-test.sh render    # only helm lint and helm template, in seconds
#
# It builds both images from the working tree and pushes them, the chart and
# every image the cluster runs to a registry of its own (compose.dev.yml's
# chart-registry), which stands in for Docker Hub: k3s can't reach the real one.
# It resets the stack's testserver, which Zillsh bootstraps from its pod, and
# uses a database and a Redis database of its own in the stack's postgres and
# redis as an operator's own. k3s, the registry and its images are removed at the
# end; ZILL_CHART_KEEP=1 leaves them, to look around.
# It runs with macOS's bash 3.2 too: keep backslash-newlines out of "$(…)".

# The single-quoted scripts run inside a container, where they expand.
# shellcheck disable=SC2016
set -euo pipefail
cd "$(dirname "$0")/../.."

failures=0
started=$SECONDS
password='a long enough password'
# The namespaces: the chart's own Postgres and Redis, and the operator's.
ns=zillsh
ext=zillsh-ext

dc() { docker compose --progress quiet -f compose.dev.yml --profile chart-test "$@"; }
kube() { dc exec -T k3s kubectl "$@"; }
helm() { dc run --rm -T --no-deps helm "$@" 2>&1; }
# Without a cluster, for the rendering.
helm_alone() { docker run --rm --network none -v "$PWD/infra/helm/zillsh:/chart:ro" "$helm_image" "$@" 2>&1; }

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
expect() { # DESCRIPTION EXPECTED ACTUAL
  if [[ $3 == "$2" ]]; then pass "$1"; else fail "$1 (got: ${3:-nothing})"; fi
}
has() { grep -qE -- "$2" <<<"$1"; }   # TEXT PATTERN
lacks() { ! grep -qE -- "$2" <<<"$1"; }
finish() {
  printf '\n%s In %ds.\n' "$( ((failures)) && echo "$failures check(s) failed." || echo 'All checks passed.')" $((SECONDS - started))
  ((failures == 0))
}

# --- Rendering -------------------------------------------------------------

given=(--set secretName=s --set publicUrl=https://zillsh.example.com)
external=(--set postgres.enabled=false --set redis.enabled=false)
ingress=(--set ingress.enabled=true --set ingress.className=nginx --set ingress.tlsSecretName=zillsh-tls
  --set-string 'ingress.annotations.cert-manager\.io/cluster-issuer=letsencrypt')
instances=(--namespace zillsh --set instances.enabled=true --set instances.storageClass=nfs --set instances.ingress.className=nginx
  --set-string 'instances.ingress.annotations.cert-manager\.io/cluster-issuer=letsencrypt')

# refused DESCRIPTION PATTERN ARG…: helm template fails, saying PATTERN.
refused() {
  local what=$1 pattern=$2 out
  shift 2
  if out=$(helm_alone template zillsh /chart "$@"); then fail "$what (it rendered)"; return; fi
  if has "$out" "$pattern"; then pass "$what"; else fail "$what (it said: $out)"; fi
}

render() {
  local out
  step 'helm lint and helm template'
  check 'helm lint --strict, with the default values' lints
  check '…with an external database and Redis' lints "${given[@]}" "${external[@]}"
  check '…with an Ingress' lints "${given[@]}" "${ingress[@]}"
  check '…with instances in the cluster' lints "${given[@]}" "${instances[@]}"

  out=$(helm_alone template zillsh /chart "${given[@]}") || fail "the default values render: $out"
  expect 'by default: the API, the dashboard, Postgres and Redis' 'Deployment Deployment StatefulSet StatefulSet' \
    "$(grep -E '^kind: (Deployment|StatefulSet|Ingress|Secret)$' <<<"$out" | sed 's/kind: //' | sort | paste -sd ' ' -)"
  check '…with images of docker.io/herawais at the chart'"'"'s app version' has "$out" 'image: docker.io/herawais/zillsh-api:0\.0\.0$'
  check '…and the Postgres and Redis of compose.prod.yml' same_stores "$out"

  out=$(helm_alone template zillsh /chart "${given[@]}" "${external[@]}") || fail "external stores render: $out"
  check 'external: neither Postgres nor Redis' lacks "$out" 'StatefulSet|POSTGRES_PASSWORD|REDIS_PASSWORD'
  expect "…and both URLs come from the Secret" "DATABASE_URL REDIS_URL ZILL_SECRET_KEY" \
    "$(sed -n "s/^ *key: //p" <<<"$out" | sort | paste -sd " " -)"

  out=$(helm_alone template zillsh /chart "${given[@]}" "${ingress[@]}") || fail "an Ingress renders: $out"
  check "an Ingress: publicUrl's host, the class, TLS and the annotation" has \
    "$(sed -n '/^kind: Ingress/,$p' <<<"$out" | tr -s ' \n' ' ')" \
    'cluster-issuer: letsencrypt .*ingressClassName: nginx tls: - hosts: \["zillsh.example.com"\] secretName: zillsh-tls rules: - host: "zillsh.example.com"'

  out=$(helm_alone template zillsh /chart "${given[@]}") || fail "the default values render: $out"
  check 'by default: no token, no service account, no Role, no cluster variable' lacks "$out" \
    'automountServiceAccountToken: true|serviceAccountName|kind: (ServiceAccount|Role|RoleBinding|ClusterRole)|ZILL_CLUSTER'
  check '…and nothing of Mailpit' lacks "$out" '[Mm]ailpit|zillsh-instances'
  out=$(helm_alone template zillsh /chart "${given[@]}" "${instances[@]}") || fail "instances render: $out"
  expect "instances: the service account in Zillsh's namespace, its rights and Mailpit in the instances'" \
    'NetworkPolicy:zillsh-instances ServiceAccount:zillsh Role:zillsh-instances RoleBinding:zillsh-instances Service:zillsh-instances Deployment:zillsh-instances' \
    "$(awk '/^kind: /{k=$2} /^  namespace: /{printf "%s%s:%s", s, k, $2; s=" "}' <<<"$out")"
  check '…bound to that service account' has "$(tr -s ' \n' ' ' <<<"$out")" \
    'roleRef: apiGroup: rbac.authorization.k8s.io kind: Role name: zillsh-api subjects: - kind: ServiceAccount name: zillsh-api namespace: zillsh '
  expect "…its token in the API's pod alone" 'zillsh-api' \
    "$(awk '/^---/{n=""} /^  name: /{n=$2} /^      automountServiceAccountToken: true/{print n}' <<<"$out")"
  check '…nothing cluster-wide, no wildcard, no right to give rights' lacks "$out" 'kind: ClusterRole|\*|\[(roles|rolebindings|serviceaccounts)|escalate|impersonate'
  expect "…Mailpit in the servers' version, pinned by digest" "$(sed -n 's/^mailcatcher_version: "\(.*\)"$/\1/p' infra/ansible/roles/mailcatcher/defaults/main.yml)" \
    "$(sed -nE 's/^ *image: docker\.io\/axllent\/mailpit:v(.*)@sha256:[0-9a-f]{64}$/\1/p' <<<"$out")"
  expect '…and the six variables' 'ZILL_CLUSTER_INGRESS_ANNOTATIONS="{\"cert-manager.io/cluster-issuer\":\"letsencrypt\"}" ZILL_CLUSTER_INGRESS_CLASS="nginx" ZILL_CLUSTER_NAMESPACE="zillsh-instances" ZILL_CLUSTER_POSTGRES="postgres" ZILL_CLUSTER_RUNTIME_IMAGE="docker.io/herawais/zillsh-odoo:0.0.0" ZILL_CLUSTER_STORAGE_CLASS="nfs"' \
    "$(awk '/- name: ZILL_CLUSTER_/{n=$3; getline; sub(/^ *value: /, ""); print n "=" $0}' <<<"$out" | sort | paste -sd ' ' -)"

  refused 'without secretName: refused, naming it' 'secretName is required: the name of the Secret' --set publicUrl=https://zillsh.example.com
  refused 'without publicUrl: refused, naming it' 'publicUrl is required: the address' --set secretName=s
  refused 'a publicUrl without http(s)://: refused' 'publicUrl must be http:// or https://' --set secretName=s,publicUrl=zillsh.example.com
  refused 'a publicUrl with a path: refused' 'publicUrl must be http:// or https://' --set secretName=s,publicUrl=https://example.com/zillsh
  refused 'an unknown value: refused' 'api.*replicas' "${given[@]}" --set api.replicas=2
  refused 'no pod for the dashboard: refused' 'web.replicas' "${given[@]}" --set web.replicas=0
  refused 'instances without a storage class: refused' 'instances.storageClass is required' "${given[@]}" --set instances.enabled=true
  refused "instances in Zillsh's own namespace: refused" "must not be Zillsh's own namespace" "${given[@]}" "${instances[@]}" --set instances.namespace=zillsh
}
lints() {
  local out
  out=$(helm_alone lint --strict /chart "$@") || { printf '%s\n' "$out"; return 1; }
}
same_stores() {
  local image
  for image in $stores; do has "$1" "image: docker.io/library/$image\$" || return 1; done
}

helm_image=$(dc config --images helm | grep helm)
# The images of compose.prod.yml that the chart runs too.
stores=$(sed -nE "s/^    image: ((postgres|redis):.*)\$/\\1/p" compose.prod.yml)
render
if [[ ${1:-} == render ]]; then finish; exit; fi

# --- The cluster -----------------------------------------------------------

# Two releases of the same code: what the package.json says, and the next one.
v1=$(sed -n 's/^  "version": "\(.*\)",$/\1/p' package.json)
v2=${v1%.*}.$((${v1##*.} + 1))
local_images=()
project=$(dc config --format json | sed -n "s/^  \"name\": \"\(.*\)\",\$/\\1/p")

# shellcheck disable=SC2329 # the trap calls it
cleanup() {
  ((${#local_images[@]} == 0)) || docker rmi "${local_images[@]}" >/dev/null 2>&1 || true
  if [[ -n ${ZILL_CHART_KEEP:-} ]]; then return; fi
  dc rm -sfv helm skopeo k3s chart-registry >/dev/null 2>&1 || true
  docker volume rm "${project}_kube" >/dev/null 2>&1 || true
}

# mirror IMAGE [AS]: copies the host Docker's IMAGE to the registry, as docker.io/AS.
mirror() {
  docker save "$1" |
    dc run --rm -T --no-deps skopeo copy -q --dest-tls-verify=false docker-archive:/dev/stdin "docker://chart-registry:5000/${2:-$1}" >/dev/null
}

# Requests go through the cluster's Ingress controller (k3s's Traefik) on port 80,
# from the test server's container, with the host name of the release's publicUrl.
# request BASE METHOD PATH [BODY]: prints the answer's body, then its status alone.
request() {
  dc exec -T -e "URL=$1$3" -e "METHOD=$2" -e "BODY=${4:-}" -e "JAR=/tmp/chart-${1##*/}" testserver bash -c '
    args=(-sS -X "$METHOD" -b "$JAR" -c "$JAR" --connect-to "::k3s:80" --max-time 60 -w "\n%{http_code}\n")
    [ -z "$BODY" ] || args+=(-H "Content-Type: application/json" -d "$BODY")
    curl "${args[@]}" "$URL"'
}
status_of() { tail -n 1 <<<"$1"; }
field() { sed -n "s/^[^{]*{.*\"$2\":\"\([^\"]*\)\".*/\1/p" <<<"$1" | head -n 1; } # TEXT NAME: the last such field
login() {
  local body="{\"email\":\"ada@example.test\",\"password\":\"$password\"}"
  body=$(request "$1" POST /api/auth/login "$body")
  # Who refused, and why: the Ingress controller, the dashboard or the API.
  [[ $(status_of "$body") == 200 ]] || printf '        the answer: %s\n' "$body" >&2
  status_of "$body"
}

# first_account NAMESPACE BASE: from the link the API's pod prints.
first_account() {
  local link body
  link=$(kube -n "$1" exec deployment/zillsh-api -- node dist/cli.js setup-token)
  check 'setup-token, in the API'"'"'s pod, prints the link' has "$link" "^$2/setup\\?token=[A-Za-z0-9_-]+\$"
  expect 'the link answers 200 through the Ingress' 200 "$(status_of "$(request "$2" GET "${link#"$2"}")")"
  body="{\"name\":\"Ada\",\"email\":\"ada@example.test\",\"password\":\"$password\",\"token\":\"${link##*token=}\"}"
  expect 'the first account is created' 201 "$(status_of "$(request "$2" POST /api/setup "$body")")"
  expect 'and signs in' 200 "$(login "$2")"
}

secret_value() { head -c 32 /dev/urandom | base64 | tr -d '\n'; }
hex() { head -c 32 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

base=http://zillsh.test
chart=oci://chart-registry:5000/herawais/zillsh
values=(--plain-http --set secretName=zillsh --set ingress.enabled=true)

trap cleanup EXIT
step 'The images, the registry and k3s'
dc pull -q skopeo helm k3s >/dev/null 2>&1
dc rm -sfv k3s chart-registry >/dev/null 2>&1 || true
docker volume rm "${project}_kube" >/dev/null 2>&1 || true
dc up -d --wait chart-registry postgres redis >/dev/null 2>&1
dc up -d --wait --force-recreate testserver >/dev/null 2>&1
commit=$(git rev-parse --short HEAD)
for app in api web; do
  built=$project-chart-$app
  docker build -q -f "infra/docker/$app.Dockerfile" --build-arg "ZILL_COMMIT=$commit" -t "$built" . >/dev/null
  local_images+=("$built")
  mirror "$built" "herawais/zillsh-$app:$v1"
  mirror "$built" "herawais/zillsh-$app:$v2"
done
# What the chart runs besides, and what k3s does: its release's own k3s-images.txt,
# without the metrics server. Pulled once by the host's Docker.
# shellcheck disable=SC2013 # one image a line, without spaces
for image in $stores $(grep -v metrics-server infra/docker/k3s-images.txt); do
  docker image inspect "$image" >/dev/null 2>&1 || docker pull -q "$image" >/dev/null
  case $image in */*) mirror "$image" ;; *) mirror "$image" "library/$image" ;; esac
done
# Straight from Docker Hub, for every processor: only so does it keep the chart's digest.
mailpit=$(sed -n 's/^ *mailpitImage: docker.io\///p' infra/helm/zillsh/values.yaml)
dc run --rm -T --no-deps skopeo copy -q --all --preserve-digests --dest-tls-verify=false \
  "docker://docker.io/${mailpit%%:*}@${mailpit#*@}" "docker://chart-registry:5000/${mailpit%@*}" >/dev/null
dc up -d --wait k3s >/dev/null 2>&1
for ((i = 0; i < 150; i++)); do
  kube -n kube-system get deployment traefik >/dev/null 2>&1 && break
  sleep 2
done
kube -n kube-system rollout status deployment/traefik --timeout=300s >/dev/null
pass "k3s runs, with its images from the test's registry"
# As the release's workflow does, for two releases.
for v in "$v1" "$v2"; do
  dc run --rm -T --no-deps --entrypoint sh helm -ec "cd /tmp && helm package /chart --version $v --app-version $v &&
    helm push zillsh-$v.tgz oci://chart-registry:5000/herawais --plain-http" >/dev/null 2>&1
done
pass "the chart is packaged and pushed, as $v1 and $v2"

step 'Install, without and with the Secret'
# "restricted" is Kubernetes' strictest rule: a pod that could be root, gain
# rights or keep a capability is refused by the cluster itself.
for n in "$ns" "$ext"; do
  kube create namespace "$n" >/dev/null
  kube label namespace "$n" pod-security.kubernetes.io/enforce=restricted >/dev/null
done
if out=$(helm install zillsh "$chart" --version "$v1" -n "$ns" --plain-http --set publicUrl=$base); then
  fail 'without secretName, helm install is refused (it installed)'
else
  check 'without secretName, helm install is refused with a clear message' has "$out" 'secretName is required: the name of the Secret'
fi
expect '…and installs nothing' '' "$(kube -n "$ns" get all -o name)"
printf 'ZILL_SECRET_KEY=%s\nPOSTGRES_PASSWORD=%s\nREDIS_PASSWORD=%s\n' "$(secret_value)" "$(hex)" "$(hex)" |
  kube -n "$ns" create secret generic zillsh --from-env-file=/dev/stdin >/dev/null
out=$(helm install zillsh "$chart" --version "$v1" -n "$ns" "${values[@]}" --set publicUrl=$base --wait --timeout 5m) ||
  { printf '%s\n' "$out"; kube -n "$ns" get pods,events; fail 'helm install'; finish; }
pass "helm install of $v1, ready"
check 'NOTES.txt gives the address and the setup-token command' has "$(tr '\n' ' ' <<<"$out")" \
  "The dashboard: $base .*kubectl -n $ns exec deployment/zillsh-api -- node dist/cli.js setup-token"

step 'The first account, through the Ingress'
first_account "$ns" "$base"
out=$(request $base POST /api/teams '{"name":"Ops"}')
team=$(field "$out" id)
out=$(request $base GET /api/about)
check "About: version $v1, mode kubernetes" has "$out" "\"version\":\"$v1\".*\"mode\":\"kubernetes\""
check '"This server" is not offered' has "$(request $base GET "/api/teams/$team/this-server")" '"available":false'
# 70 s: past the 60 s after which many a proxy ends a silent connection.
out=$(dc exec -T testserver curl -sS -N -b /tmp/chart-zillsh.test --connect-to '::k3s:80' --max-time 70 \
  "$base/api/teams/$team/events" 2>&1 || true)
check 'live events stream through the Ingress for 70 s' test "$(grep -c '^: ping' <<<"$out")" -ge 4

step 'A real server, over SSH from the API'"'"'s pod'
address=$(dc exec -T testserver hostname -I | cut -d' ' -f1)
body="{\"name\":\"web-1\",\"host\":\"$address\",\"user\":\"ubuntu\"}"
out=$(request $base POST "/api/teams/$team/servers" "$body")
server=$(sed -n 's/^{"id":"\([0-9a-f-]*\)".*/\1/p' <<<"$out")
key=$(field "$out" publicKey)
dc exec -T -e "KEY=$key" testserver bash -c 'printf "%s\n" "$KEY" >>/home/ubuntu/.ssh/authorized_keys && chown ubuntu: /home/ubuntu/.ssh/authorized_keys'
servers=/api/teams/$team/servers/$server
fingerprint=$(field "$(request $base POST "$servers/host-key/scan")" fingerprint)
expect 'the scan (ssh-keyscan) finds its host key' \
  "$(dc exec -T testserver ssh-keygen -lf /keys/ssh_host_ed25519_key.pub | cut -d' ' -f2)" "$fingerprint"
body="{\"fingerprint\":\"$fingerprint\"}"
expect 'its bootstrap is queued' 202 "$(status_of "$(request $base POST "$servers/bootstrap" "$body")")"
state=
for ((i = 0; i < 180; i++)); do
  out=$(request $base GET "$servers")
  state=$(grep -oE '"status":"(ready|failed|bootstrapping)"' <<<"$out" | head -n 1)
  [[ $state == *bootstrapping* ]] || break
  sleep 5
done
expect 'the bootstrap (Ansible) ends, and the server is ready' '"status":"ready"' "$state"
[[ $state == *ready* ]] || kube -n "$ns" exec zillsh-postgres-0 -- psql -U zill -d zill -Atc 'SELECT right(log, 2000) FROM runs'
readings() { # how many metrics Zillsh has read from the server, each over SSH with its stored key
  kube -n "$ns" exec zillsh-postgres-0 -- psql -U zill -d zill -Atc 'SELECT count(*) FROM metrics'
}
more_readings() { # THAN: waits for one more
  local i
  for ((i = 0; i < 40; i++)); do
    (($(readings) > $1)) && return
    sleep 5
  done
  return 1
}
check 'and it is monitored over SSH' more_readings 0
expect 'rclone runs in the pod' 'rclone v1.76.0' "$(kube -n "$ns" exec deployment/zillsh-api -- rclone version | head -n 1)"
expect 'no zombie process is left in it' 0 \
  "$(kube -n "$ns" exec deployment/zillsh-api -- sh -c 'cat /proc/[0-9]*/stat 2>/dev/null | grep -c ") Z " || true')"

step 'The pods'"'"' rights'
pods() { kube -n "$1" get pods -o name; }
for pod in $(pods "$ns"); do
  out=$(kube -n "$ns" exec "$pod" -- sh -c 'id -u; ls /var/run/secrets/kubernetes.io 2>/dev/null; touch /zillsh 2>&1; grep CapBnd /proc/self/status')
  check "$pod: not root, no token, a read-only system, no capability" test \
    "$(sed -E 's/^[1-9][0-9]*$/user/' <<<"$out" | sed -E 's/.*Read-only file system/read-only/' | tr -s '\t\n' ' ')" = 'user read-only CapBnd: 0000000000000000 '
done
check 'no password in a process argument' lacks "$(dc exec -T k3s ps -o args)" "$(kube -n "$ns" get secret zillsh -o 'go-template={{range .data}}{{base64decode .}}|{{end}}' | sed 's/|$//; s/[+]/\\+/g')"

step 'helm upgrade, then the pods deleted'
postgres_uid() { kube -n "$ns" get pod zillsh-postgres-0 -o 'jsonpath={.metadata.uid}'; }
before=$(postgres_uid)
# The About page's command, with this registry.
out=$(helm upgrade zillsh "$chart" --version "$v2" -n "$ns" --reset-then-reuse-values --plain-http --wait --timeout 5m) || fail "helm upgrade: $out"
expect "the API and the dashboard run $v2" "herawais/zillsh-api:$v2 herawais/zillsh-web:$v2" \
  "$(kube -n "$ns" get deployments -o 'jsonpath={.items[*].spec.template.spec.containers[0].image}' | sed 's|docker.io/||g')"
expect 'the settings are kept' "$base" "$(helm get values zillsh -n "$ns" | sed -n 's/^publicUrl: //p')"
expect 'Postgres was not restarted' "$before" "$(postgres_uid)"
expect 'the account signs in' 200 "$(login $base)"
kube -n "$ns" delete pod zillsh-postgres-0 zillsh-redis-0 --wait >/dev/null
kube -n "$ns" delete pod -l app.kubernetes.io/component=api --wait >/dev/null
kube -n "$ns" rollout status statefulset/zillsh-postgres --timeout=180s >/dev/null
kube -n "$ns" rollout status deployment/zillsh-api --timeout=300s >/dev/null
expect "with the API's, Postgres's and Redis's pods deleted, the account signs in" 200 "$(login $base)"
check 'the server is still there' has "$(request $base GET "$servers")" '"name":"web-1"'
check "and its stored key still opens it" more_readings "$(readings)"

step 'Uninstall, and install again on the volumes it leaves'
helm uninstall zillsh -n "$ns" --wait >/dev/null
expect 'the volumes and the Secret stay' 'persistentvolumeclaim/data-zillsh-postgres-0 persistentvolumeclaim/data-zillsh-redis-0 secret/zillsh' \
  "$(kube -n "$ns" get pvc,secret -o name | sort | paste -sd ' ' -)"
out=$(helm install zillsh "$chart" --version "$v2" -n "$ns" "${values[@]}" --set publicUrl=$base --wait --timeout 5m) || fail "installing again: $out"
expect 'installed again, the account signs in' 200 "$(login $base)"

step 'Odoo in the cluster'
kube create namespace zillsh-instances >/dev/null
kube label namespace zillsh-instances pod-security.kubernetes.io/enforce=restricted >/dev/null
out=$(helm upgrade zillsh "$chart" --version "$v2" -n "$ns" --reset-then-reuse-values --plain-http --set instances.enabled=true --set instances.storageClass=local-path --wait --timeout 5m) || fail "helm upgrade with instances.enabled: $out"
# Without CloudNativePG here, the check can't pass; that it says so means the API's
# pod reached Kubernetes with its account. Instances themselves are the engine's to test.
out=$(request $base POST "/api/teams/$team/this-cluster" '{"name":"k8s"}')
cluster=$(sed -n 's/^{"id":"\([0-9a-f-]*\)".*/\1/p' <<<"$out")
for ((i = 0; i < 60; i++)); do
  out=$(request $base GET "/api/teams/$team/servers/$cluster")
  has "$out" '"status":"bootstrapping"' || break
  sleep 5
done
log=$(kube -n "$ns" exec zillsh-postgres-0 -- psql -U zill -d zill -Atc "SELECT log FROM runs WHERE playbook = 'cluster_check'")
if has "$log" "^Zillsh: [0-9]+ things? to put right, then check again: .*CloudNativePG isn't installed"; then
  pass 'with instances.enabled, Zillsh adds the cluster, and its check names what is missing'
else
  fail "with instances.enabled, Zillsh adds the cluster, and its check names what is missing (it said: ${log:-nothing}; the API: $out)"
fi

step "An operator's own Postgres and Redis"
other=http://zillsh-ext.test
own() { dc exec -T postgres psql -U zill -d zill -qc "$1" >/dev/null 2>&1; }
own 'DROP DATABASE IF EXISTS chart_test WITH (FORCE)'
own 'CREATE DATABASE chart_test'
dc exec -T redis redis-cli -n 7 flushdb >/dev/null
ip_of() { dc exec -T "$1" hostname -i | cut -d' ' -f1; }
printf 'ZILL_SECRET_KEY=%s\nDATABASE_URL=postgres://zill:zill@%s:5432/chart_test\nREDIS_URL=redis://%s:6379/7\n' \
  "$(secret_value)" "$(ip_of postgres)" "$(ip_of redis)" |
  kube -n "$ext" create secret generic zillsh --from-env-file=/dev/stdin >/dev/null
out=$(helm install zillsh "$chart" --version "$v2" -n "$ext" "${values[@]}" --set publicUrl=$other "${external[@]}" --wait --timeout 5m) ||
  fail "helm install: $out"
expect 'the release has the API and the dashboard alone' 'api web' \
  "$(kube -n "$ext" get pods -o 'jsonpath={.items[*].metadata.labels.app\.kubernetes\.io/component}' | tr ' ' '\n' | sort | paste -sd ' ' -)"
first_account "$ext" "$other"
check 'its queue is in that Redis' test "$(dc exec -T redis redis-cli -n 7 dbsize | tr -dc 0-9)" -gt 0
helm uninstall zillsh -n "$ext" --wait >/dev/null
own 'DROP DATABASE IF EXISTS chart_test WITH (FORCE)'
dc exec -T redis redis-cli -n 7 flushdb >/dev/null

[[ -n ${ZILL_CHART_KEEP:-} ]] || dc up -d --wait --force-recreate testserver >/dev/null 2>&1 # as it was, not bootstrapped
finish
