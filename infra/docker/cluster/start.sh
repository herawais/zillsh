#!/bin/sh
# The cluster service of compose.dev.yml (T-131), development only: k3s, and beside it
# the set-up of what docs/kubernetes.md asks an operator for. The set-up runs at every
# start and changes only what differs from the checkout. A failed one stops the container.
set -eu

ready=/run/zillsh-cluster-ready
data=/var/lib/rancher/k3s # the volume, as k3s's own state
admin=/etc/rancher/k3s/k3s.yaml

# The node's own address, always the same: Docker gives a new container another one, and
# k3s stops when its node's address changes.
address=10.99.0.1
ip address add "$address/32" dev eth0

# Pods can't use Docker's DNS, which answers only on this container's 127.0.0.11. So its
# port is opened to them on the node's address, and pods find mirror, testserver and the
# other services by name.
echo 1 >/proc/sys/net/ipv4/conf/all/route_localnet
for proto in udp tcp; do
  port=$(iptables-save -t nat | sed -n "s/^-A DOCKER_OUTPUT .*-p $proto .*--to-destination 127.0.0.11:\([0-9]*\).*/\1/p")
  iptables -t nat -A PREROUTING -d "$address" -p "$proto" --dport 53 -j DNAT --to-destination "127.0.0.11:$port"
done
echo "nameserver $address" >/run/resolv.conf

# The node's password belongs to the state in the volume, and a new container has none.
mkdir -p "$data/zillsh-node" /etc/rancher
ln -sfn "$data/zillsh-node" /etc/rancher/node

step() { echo "zillsh: $*"; }

setup() {
  export KUBECONFIG=$admin
  until kubectl get --raw /readyz >/dev/null 2>&1; do sleep 1; done
  # k3s makes these itself, a moment after it is ready.
  until kubectl -n kube-system get deployment/coredns deployment/traefik deployment/metrics-server >/dev/null 2>&1; do sleep 1; done

  step 'the storage classes and the namespaces'
  kubectl apply -f /storage.yaml
  kubectl apply -f - <<YAML
apiVersion: v1
kind: Namespace
metadata: { name: zillsh }
---
apiVersion: v1
kind: Namespace
metadata:
  name: $ZILL_CLUSTER_NAMESPACE
  labels: { pod-security.kubernetes.io/enforce: restricted }
YAML

  step 'the rights the chart gives the API and its mail catcher, and a kubeconfig with these rights alone'
  # images.sh brings Mailpit by its tag: a saved image has no digest.
  helm template zillsh /chart --namespace zillsh --show-only templates/instances.yaml --show-only templates/mailpit.yaml \
    --set secretName=zillsh,publicUrl=http://localhost,instances.enabled=true \
    --set "instances.namespace=$ZILL_CLUSTER_NAMESPACE,instances.postgresCluster=$ZILL_CLUSTER_POSTGRES" \
    --set "instances.storageClass=$ZILL_CLUSTER_STORAGE_CLASS" | sed '/^ *image: /s/@sha256:.*//' | kubectl apply -f -
  (
    umask 077
    token=$(kubectl -n zillsh create token zillsh-api --duration=8760h)
    cat >/kubeconfig/new <<YAML
apiVersion: v1
kind: Config
current-context: zillsh-api
contexts: [{ name: zillsh-api, context: { cluster: cluster, user: zillsh-api, namespace: $ZILL_CLUSTER_NAMESPACE } }]
clusters: [{ name: cluster, cluster: { server: "https://cluster:6443", certificate-authority-data: $(base64 "$data/server/tls/server-ca.crt" | tr -d '\n') } }]
users: [{ name: zillsh-api, user: { token: $token } }]
YAML
    chown 1000:1000 /kubeconfig/new
    mv /kubeconfig/new /kubeconfig/config
  )

  step 'CloudNativePG'
  kubectl apply --server-side -f /opt/zillsh/cnpg.yaml >/dev/null
  # Waited for below. Without leader election: after a restart it waits for the last one's
  # lease to run out, up to a minute.
  sed 's/- --leader-election-namespace=kube-system/- --leader-elect=false/' /opt/zillsh/cert-manager.yaml >/run/cert-manager.yaml
  kubectl apply --server-side -f /run/cert-manager.yaml >/dev/null
  sed "s/STARTED/\"$(date +%s)\"/" /acme.yaml | kubectl apply -f - | tee /run/acme
  # A new pod reads the names under zill.test at once, a running one within minutes.
  if grep -qE 'configmap/coredns-custom (created|configured)' /run/acme; then
    kubectl -n kube-system rollout restart deployment/coredns
  fi
  kubectl -n cnpg-system rollout status deployment/cnpg-controller-manager --timeout=300s

  step "the guide's Postgres, with one pod"
  sed 's/^  instances: 3$/  instances: 1/' /instances-postgres.yaml >/run/postgres.yaml
  grep -q '^  instances: 1$' /run/postgres.yaml
  # Sent even when nothing changed, so that the operator's webhook must answer.
  tries=0
  until kubectl -n "$ZILL_CLUSTER_NAMESPACE" apply --server-side -f /run/postgres.yaml; do
    tries=$((tries + 1))
    [ "$tries" -lt 60 ]
    sleep 2
  done
  kubectl -n "$ZILL_CLUSTER_NAMESPACE" wait --for=condition=Ready "cluster.postgresql.cnpg.io/$ZILL_CLUSTER_POSTGRES" --timeout=300s

  kubectl -n kube-system rollout status deployment/local-path-provisioner --timeout=300s
  kubectl -n kube-system rollout status deployment/coredns --timeout=300s
  kubectl -n kube-system rollout status deployment/traefik --timeout=300s
  kubectl -n kube-system rollout status deployment/metrics-server --timeout=300s
  kubectl -n "$ZILL_CLUSTER_NAMESPACE" rollout status deployment/zillsh-mailpit --timeout=300s

  step "cert-manager, and an issuer for the authority just started"
  for name in cert-manager-cainjector cert-manager-webhook cert-manager; do
    kubectl -n cert-manager rollout status "deployment/$name" --timeout=300s
  done
  kubectl -n acme rollout status deployment/acme --timeout=300s
  # The authority has forgotten the last one's account.
  kubectl delete clusterissuer zillsh-dev --ignore-not-found
  kubectl -n cert-manager delete secret zillsh-dev-account --ignore-not-found
  tries=0
  until kubectl create -f - <<YAML; do
apiVersion: cert-manager.io/v1
kind: ClusterIssuer
metadata: { name: zillsh-dev }
spec:
  acme:
    server: https://acme.acme.svc.cluster.local:14000/dir
    skipTLSVerify: true # its own certificate is Pebble's, for localhost
    privateKeySecretRef: { name: zillsh-dev-account }
    solvers: [{ http01: { ingress: { ingressClassName: $ZILL_CLUSTER_INGRESS_CLASS } } }]
YAML
    tries=$((tries + 1)) # cert-manager's webhook answers a moment after its pod is ready
    [ "$tries" -lt 60 ]
    sleep 2
  done
  kubectl wait --for=condition=Ready clusterissuer/zillsh-dev --timeout=120s
  # After a restart, all of the above may still be what it was before. So ask them.
  until kubectl -n "$ZILL_CLUSTER_NAMESPACE" exec "service/$ZILL_CLUSTER_POSTGRES-rw" -- pg_isready -q &&
    wget -qO- http://127.0.0.1/ 2>&1 | grep -q 404; do sleep 1; done
  touch "$ready"
  step 'ready'
}

{
  setup &
  wait $! || { step 'the set-up failed'; kill 1; }
} &

exec k3s server --node-name=cluster --node-ip="$address" --tls-san=cluster --disable=local-storage --resolv-conf=/run/resolv.conf
