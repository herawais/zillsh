# Zillsh on Kubernetes

A Helm chart installs Zillsh itself on a cluster: the API, the dashboard, and their Postgres and Redis ([decision 0016](decisions/0016-kubernetes.md)). Odoo still runs on the Ubuntu servers you add in the dashboard, which Zillsh manages over SSH. Zillsh gets no rights on the cluster, unless you turn on [Odoo in the cluster](#odoo-in-the-cluster-preview), a preview.

## Requirements

- A Kubernetes cluster with amd64 or arm64 nodes, tested on 1.37, and `kubectl` with rights on one namespace.
- Helm 3.14 or later, or Helm 4.
- A default storage class, or one to name (`postgres.storageClass`, `redis.storageClass`).
- About 1 GB of memory: `api.resources`, `web.resources`, `postgres.resources` and `redis.resources` hold each pod's requests.
- An Ingress controller, or your own way to send traffic to the dashboard's Service.
- From the cluster, outgoing SSH to your servers, and HTTPS to Docker Hub and GitHub.

The pods meet the `restricted` [Pod Security Standard](https://kubernetes.io/docs/concepts/security/pod-security-standards/): no root, no added capability, a read-only file system, no service account token. Only the API's pod gets one, and only with [Odoo in the cluster](#odoo-in-the-cluster-preview).

## 1. Create the Secret

The chart never makes keys or passwords: you create one Secret with them, and give the chart its name.

```sh
kubectl create namespace zillsh
(umask 077; cat > zillsh-secret.env <<EOF
ZILL_SECRET_KEY=$(openssl rand -base64 32)
POSTGRES_PASSWORD=$(openssl rand -hex 32)
REDIS_PASSWORD=$(openssl rand -hex 32)
EOF
)
kubectl -n zillsh create secret generic zillsh --from-env-file=zillsh-secret.env
```

**Now back up `zillsh-secret.env`** in a password manager or a vault, then delete the file. `ZILL_SECRET_KEY` encrypts every credential Zillsh stores: your servers' SSH keys, deploy keys, storage credentials. If you lose it, they can't be read again, and every server has to be given a new key by hand. Never change it either: the stored credentials stay encrypted with the old one.

| Key | |
|---|---|
| `ZILL_SECRET_KEY` | 32 bytes in base64, as `openssl rand -base64 32` prints. The API refuses anything else |
| `POSTGRES_PASSWORD` | For the chart's Postgres. Letters and digits only: it becomes part of a URL |
| `REDIS_PASSWORD` | For the chart's Redis. The same |
| `DATABASE_URL`, `REDIS_URL` | In place of those two, [your own Postgres and Redis](#your-own-postgres-and-redis) |

If you keep manifests in Git, put this Secret there only sealed or encrypted, or create it from your vault.

## 2. Install

```sh
helm install zillsh oci://registry-1.docker.io/herawais/zillsh --namespace zillsh \
  --set secretName=zillsh \
  --set publicUrl=https://zillsh.example.com \
  --set ingress.enabled=true
```

`--version X.Y.Z` installs a given [release](../CHANGELOG.md); the chart has Zillsh's version. On a first install, the API's pod may restart a few times until Postgres is up.

Then print the one-time link that creates the first account, valid for 24 hours. Running it again makes a new link and voids the old one:

```sh
kubectl -n zillsh exec deployment/zillsh-api -- node dist/cli.js setup-token
```

`publicUrl` is the address people and git providers use, with no path after the host. Without an Ingress, send it to the Service `zillsh-web`, port 80. To only try Zillsh from your own computer, install with `publicUrl=http://localhost:3000` and no Ingress, and run `kubectl -n zillsh port-forward service/zillsh-web 3000:80`.

The resources are named after the release: a release `prod` has `prod-api`, `prod-web` and so on.

### Values

Keep yours in a file, and give it with `--values`. [`values.yaml`](../infra/helm/zillsh/values.yaml) explains each. None is a secret.

| Value | Default | |
|---|---|---|
| `publicUrl` | required | Zillsh's address, `http(s)://host` |
| `secretName` | required | The Secret of step 1 |
| `updateCheck` | `true` | A daily check on GitHub for a newer release |
| `image.registry`, `image.tag`, `imagePullSecrets` | `docker.io/herawais`, the chart's release, none | Zillsh's images, for a registry of your own |
| `web.replicas` | `1` | The dashboard's pods. The API is always one |
| `api.resources`, `web.resources`, `postgres.resources`, `redis.resources` | requests, no limits | |
| `postgres.enabled`, `redis.enabled` | `true` | `false` for your own |
| `postgres.image`, `redis.image` | the versions Zillsh is tested with | For a registry of your own |
| `postgres.storage`, `redis.storage` | `10Gi`, `1Gi` | Set at the install |
| `postgres.storageClass`, `redis.storageClass` | the cluster's default | Set at the install |
| `ingress.enabled`, `ingress.className`, `ingress.annotations`, `ingress.tlsSecretName` | off | Below |
| `instances.*` | off | [Odoo in the cluster](#odoo-in-the-cluster-preview) |

## HTTPS with cert-manager

With [cert-manager](https://cert-manager.io) and a `ClusterIssuer` in the cluster, here named `letsencrypt`:

```yaml
publicUrl: https://zillsh.example.com
secretName: zillsh
ingress:
  enabled: true
  className: nginx
  annotations:
    cert-manager.io/cluster-issuer: letsencrypt
  tlsSecretName: zillsh-tls
```

cert-manager puts the certificate in the Secret `zillsh-tls`. A certificate of your own goes there too, as a `kubernetes.io/tls` Secret. Use an `https://` address for anything but a trial: sign-in cookies are marked secure only then.

Live logs and the web shell are long responses of server-sent events, not WebSockets. Zillsh writes to each every 15 seconds and asks proxies not to buffer them. A controller or load balancer that ends every response after a fixed time needs a longer one.

## Your own Postgres and Redis

```yaml
postgres: { enabled: false }
redis: { enabled: false }
```

The Secret then holds `ZILL_SECRET_KEY` and the URLs, either or both:

- `DATABASE_URL=postgres://user:password@host:5432/database`: PostgreSQL 18, the version Zillsh is tested with. The role must own the database.
- `REDIS_URL=redis://:password@host:6379`: Redis 8, with `maxmemory-policy noeviction` and its data kept on disk, or queued runs may be lost. `rediss://` (TLS) isn't supported. A database other than 0 goes at the end, as `/1`.

Percent-encode special characters in the passwords.

## Odoo in the cluster (preview)

Zillsh can run Odoo instances in the cluster it runs on, beside the ones on your servers ([decision 0017](decisions/0017-instances-in-a-cluster.md)). **This is a preview, off by default.** It is being built release by release:

- **What works:** you create, update, configure, restart, stop, start and remove an instance in the dashboard, as on a server, with your own repositories. It has up to 20 domains, with redirects and, through cert-manager, HTTPS. It is backed up by hand and by the schedule, restored, and copied, and a new one can start from a backup of your team, a server's too: that is how to move an instance here. It has its log, a web shell, CPU, memory and sizes, caught mail and "Log in as…" in the dashboard.
- **What comes later:** several pods per instance, for scaling and failover. Until then an instance is down for a while when its node fails.
- **Logs** come from the pods running now. When a pod is replaced or stopped, its log is gone: collect the namespace's logs with a tool of your own to keep them.
- **CPU and memory** need [metrics-server](#5-ingress-and-network), and the CPU is in cores, not a share. The sizes of the database and the files don't need it.
- **"Log in as…"** needs file locks that work [between nodes](#4-shared-storage). The cluster's page shows whether they do.
- **The web shell** runs in the instance's pod as Odoo's own user, and ends with that pod.
- **Mail:** only an instance marked Production sends any. The others' goes to the [mail catcher](#the-mail-catcher). An instance made by an earlier release can't send any at all until its next update or restart.
- **Removing an instance** deletes its database and files; unlike on a server, neither can be kept aside. A final backup can go first.

Back up what you can't lose, to a storage outside the cluster.

You prepare what follows, turn it on, then add the cluster in the dashboard. Zillsh never creates or deletes any of it.

### 1. CloudNativePG

Instances keep their databases in one Postgres cluster, run by [CloudNativePG](https://cloudnative-pg.io) **1.30 or later**; Kubernetes 1.37 needs 1.31. Zillsh is tested with 1.31.0:

```sh
kubectl apply --server-side -f \
  https://github.com/cloudnative-pg/cloudnative-pg/releases/download/v1.31.0/cnpg-1.31.0.yaml
kubectl -n cnpg-system rollout status deployment/cnpg-controller-manager
```

### 2. A namespace for the instances

```sh
kubectl create namespace zillsh-instances
kubectl label namespace zillsh-instances pod-security.kubernetes.io/enforce=restricted
```

With that label, Kubernetes itself refuses a pod that could be root or gain rights. Zillsh's check of the cluster fails without it.

**Put nothing else in this namespace.** Zillsh's API can read every Secret in it, those of Postgres among them, and can open a shell in every pod, Postgres's too. It has no rights in any other namespace, its own included, and none on the cluster as a whole.

### 3. Postgres

[`instances-postgres.yaml`](../infra/helm/instances-postgres.yaml) is a Postgres 18 cluster with three pods: one primary and two copies. Read it, change its volume's size and class if you need to, and apply it:

```sh
curl -fsSLO https://raw.githubusercontent.com/herawais/zillsh/main/infra/helm/instances-postgres.yaml
kubectl -n zillsh-instances apply -f instances-postgres.yaml
kubectl -n zillsh-instances wait --for=condition=Ready cluster.postgresql.cnpg.io/postgres --timeout=10m
```

- **If you write your own,** keep two things from it. The three `tcp_keepalives_*` settings, without which a dead node's jobs and records stay locked for about two hours. And the right to connect to the database `postgres`, which Odoo uses for live messages. `postInitSQL` gives it only to a new cluster; for one that exists, run this once:

  ```sh
  kubectl -n zillsh-instances exec service/postgres-rw -- \
    psql -c 'GRANT CONNECT ON DATABASE postgres TO PUBLIC'
  ```

- **What instances share:** through that database, one instance could see the names of another's message channels, not its messages. No instance can connect to another's database.
- **Connections:** Postgres allows 100 in all by default. With many instances, raise `max_connections` under `postgresql.parameters`.
- **Its copies** are a moment behind the primary, so losing the primary's node can lose the last transactions. CloudNativePG can [wait for a copy](https://cloudnative-pg.io/docs/current/replication) at each commit instead, which is slower.
- **Back it up** as CloudNativePG's documentation says. Zillsh's own backups are of one instance at a time, once a day, in a storage of your team's.

### 4. Shared storage

Each instance has one volume, mounted by its pods on several nodes at once. That takes a storage class with `ReadWriteMany` volumes, such as NFS or CephFS.

- **Failover is only as good as this storage.** If it is one NFS server, every instance stops when that server does.
- **Odoo runs as user and group 1000, which must be able to write to a new volume's top folder.** Many classes see to it through the pod's `fsGroup`. NFS ignores `fsGroup`: there, the class must make each volume's folder writable for user 1000, by its owner or its mode. The provisioner has a setting for it, for example `mountPermissions: "0777"` for the NFS CSI driver.
- **File locks must work between nodes.** NFS 4 has them. Login links ("Log in as") need them, and are off when the check of the cluster finds that they don't work. Once they do, check the cluster again.
- **To the storage, all instances are one user.** Every pod of every instance runs as user 1000, and with most NFS classes each volume is a folder of one export. NFS knows a client by its address and by the user it names, and a pod's connection arrives from its node's address: NFS itself can't tell one instance from another. Either use a class that gives each volume a credential or an export of its own, as CephFS does through its CSI driver, or refuse the instances' pods the way to the storage server with a rule of your network's own that can deny, as Calico's and Cilium's can. A plain `NetworkPolicy` can't: Zillsh's own lets these pods out, and policies only add up.
- **Deleting an instance deletes its volume,** if the class's `reclaimPolicy` is `Delete`.

**Leave room on the volume.** A restore or a copy fills a second filestore beside the one in use, and deletes the old one at its end. When it doesn't fit, the run fails and changes nothing.

### 5. Ingress and network

- **An Ingress controller,** which sends each instance's domain to it. If it logs requests, leave the queries of `/zillsh/login` out: they hold login links, each valid once and for 60 seconds.
- **[cert-manager](https://cert-manager.io) 1.12 or later,** for HTTPS. See [below](#https-for-instances).
- **A network that enforces network policies,** such as Calico or Cilium. Zillsh uses policies to keep instances apart. On a network that ignores them, nothing warns you, and instances' pods can reach each other.
- **A way out to your backup storages:** the instances' pods write backups to them directly, over HTTPS to S3, or over SSH to an SFTP server or a folder on one of your servers. In that server's firewall, allow the cluster's nodes to connect to its SSH port.
- **[metrics-server](https://github.com/kubernetes-sigs/metrics-server) is optional.** Zillsh reads the CPU and memory of instances' pods from it. Without it, those are unavailable, and nothing else changes. Many clusters have it: `kubectl top pods` then works.

#### HTTPS for instances

cert-manager gets a certificate for each domain, and renews it. Zillsh never installs cert-manager or an issuer. The team's own HTTPS settings, Let's Encrypt and Cloudflare, are for servers and don't count here.

- **An issuer:** a `ClusterIssuer`, or an `Issuer` in the instances' namespace, named in `instances.ingress.annotations`, such as `cert-manager.io/cluster-issuer: letsencrypt`. Without that annotation, instances stay on HTTP. Zillsh's own Ingress is set apart, in `ingress.annotations`.
- **If the issuer proves domains over HTTP** (HTTP-01), Let's Encrypt must reach port 80 of your Ingress controller, and so must cert-manager itself, from inside the cluster, by the domain's public name. cert-manager starts a small pod in the instances' namespace for each proof; it meets the `restricted` standard.
- **Each domain has a certificate of its own,** so one that fails holds up no other. It is served over HTTP until its certificate is there, and Zillsh's Nginx then redirects it to HTTPS. The Domains tab says why one is missing, in cert-manager's or the authority's words. Zillsh only reads certificates and what cert-manager says of them, and deletes the Secret of a domain you remove.
- **After you put a domain right,** nothing else is needed if cert-manager was still waiting for it: it checks every few seconds, and Zillsh notices the certificate within about a minute. If the authority refused it, cert-manager waits an hour or more; applying the domains again asks at once.
- **Turn off your controller's own redirect to HTTPS** for the instances. Some controllers redirect a domain as soon as its Ingress names a certificate, even while that certificate is missing: visitors then get a warning in their browser instead of the page. For ingress-nginx, add the annotation `nginx.ingress.kubernetes.io/ssl-redirect: "false"` beside the issuer's. Traefik doesn't redirect unless you told it to. If yours is set to redirect everything, HTTP-01 still works, since Let's Encrypt follows redirects and accepts any certificate on the way.

### 6. Turn it on

Add this to your values, and run the `helm upgrade` of [Upgrading](#upgrading) with `--values`:

```yaml
instances:
  enabled: true
  storageClass: nfs # yours, from step 4
  ingress:
    className: nginx
    annotations:
      cert-manager.io/cluster-issuer: letsencrypt
```

| Value | Default | |
|---|---|---|
| `instances.enabled` | `false` | |
| `instances.namespace` | `zillsh-instances` | The namespace of step 2, never Zillsh's own |
| `instances.postgresCluster` | `postgres` | The name of step 3's `Cluster` |
| `instances.storageClass` | required | The class of step 4 |
| `instances.mailpitImage` | Mailpit, by its digest | The [mail catcher](#the-mail-catcher), for a registry of your own |
| `instances.ingress.className` | the cluster's default | |
| `instances.ingress.annotations` | none | Put on every instance's Ingress, such as cert-manager's [issuer](#https-for-instances) |

The chart then makes a service account for the API, and a Role in the instances' namespace; [`instances.yaml`](../infra/helm/zillsh/templates/instances.yaml) lists every right. Whoever runs Helm needs those rights too, as Kubernetes lets nobody give more than they have. `enabled: false` takes the account, its rights and the mail catcher away again, and leaves the rest of the instances' namespace as it is; so does `helm uninstall`.

Instances run the image `zillsh-odoo` from `image.registry`. If that registry needs a login, `imagePullSecrets` covers only Zillsh's own pods. For the instances, put the pull secret in their namespace too, and name it in that namespace's `default` service account:

```sh
kubectl -n zillsh-instances patch serviceaccount default \
  -p '{"imagePullSecrets":[{"name":"my-pull-secret"}]}'
```

#### The mail catcher

The chart also starts one [Mailpit](https://mailpit.axllent.org) in the instances' namespace, to catch the mail of instances that aren't marked Production. Instances' pods can only send to it: nothing reaches its messages over the network, and it can't send any on. Zillsh reads them with a command in its pod.

**Caught mail is kept in that pod only,** the newest 500 messages of all instances together. It is gone when the pod is replaced: when its node is drained or dies, or when an upgrade brings a new Mailpit. It may use 512 MB of memory and 1 GB of the node's disk.

**Without it,** as with a chart older than Zillsh, instances that aren't marked Production can't send mail at all, and their runs' logs say so. After an upgrade, restart them.

### 7. Add the cluster

In the dashboard, the account that set Zillsh up opens **Servers**, then **Add server**, picks **This cluster** and names it. No other account is offered it, and one team at a time can use it.

Zillsh then checks steps 1 to 6: its rights, the namespace and its label, CloudNativePG and Postgres, a volume two pods share, the Ingress and Odoo's image. It doesn't check that your network enforces network policies (step 5): nothing in the cluster says so, so test it yourself. The cluster's page shows the check as it runs. If something is missing, it says what to put right, all of it at once; do so, then **Check again**. It is **Ready** when all of it passed, and New instance offers it beside your servers.

New instance asks for the volume's size too, which can't be changed later: leave room for a second filestore, which a restore or a copy fills beside the first. To take the cluster out of Zillsh, remove its instances, then choose **Remove cluster…** on its page. Nothing you prepared is deleted.

## Upgrading

[Back up](#backing-up) first: a release's database migrations only go forward, so `helm rollback` to an older one is not a way back.

```sh
helm upgrade zillsh oci://registry-1.docker.io/herawais/zillsh --namespace zillsh \
  --version X.Y.Z --reset-then-reuse-values
```

`--reset-then-reuse-values` keeps your values and takes the new chart's defaults for the rest. The dashboard's About page shows this command when a newer release is out. There is no Update button on Kubernetes.

- **The API stops for a moment,** as its one pod is replaced. Runs in progress then fail, as on any restart: upgrade when nothing runs. For some seconds afterwards the dashboard can still answer "The API cannot be reached": load the page again.
- **Migrations run when the new pod starts,** which has an hour for them. Don't use `--atomic` or `--rollback-on-failure`: they could replace the pod in the middle of a long one.

## Backing up

1. **The Secret,** once, as above.
2. **Zillsh's database.** It holds teams, servers, instances and their history. Redis holds only the queue.

```sh
kubectl -n zillsh exec zillsh-postgres-0 -- pg_dump -U zill -Fc zill > zillsh.dump
```

To restore it, with the Secret it was made under:

```sh
kubectl -n zillsh scale deployment/zillsh-api --replicas=0
kubectl -n zillsh wait --for=delete pod -l app.kubernetes.io/component=api --timeout=2m
kubectl -n zillsh exec zillsh-postgres-0 -- dropdb -U zill --maintenance-db=postgres zill
kubectl -n zillsh exec zillsh-postgres-0 -- createdb -U zill --maintenance-db=postgres zill
kubectl -n zillsh exec -i zillsh-postgres-0 -- pg_restore -U zill -d zill < zillsh.dump
kubectl -n zillsh scale deployment/zillsh-api --replicas=1
```

Odoo's own backups are set up in the dashboard and don't depend on this.

## Changing things later

- **The Postgres password.** Postgres reads `POSTGRES_PASSWORD` only when its volume is empty. If you change the Secret afterwards, Postgres keeps the old password, and the API can't log in once it restarts. Change both: `kubectl -n zillsh exec -it zillsh-postgres-0 -- psql -U zill -c '\password'` asks for the new one, then put the same one in the Secret and run `kubectl -n zillsh rollout restart deployment/zillsh-api`.
- **The Redis password.** Change the Secret, then `kubectl -n zillsh rollout restart statefulset/zillsh-redis deployment/zillsh-api`.
- **Any other change of the Secret** also needs a restart of the API.
- **A bigger volume.** Kubernetes refuses a changed `postgres.storage` or `redis.storage` on an installed release. If the storage class allows it, grow the claim itself: `kubectl -n zillsh patch pvc data-zillsh-postgres-0 -p '{"spec":{"resources":{"requests":{"storage":"20Gi"}}}}'`.

## Uninstalling

```sh
helm uninstall zillsh --namespace zillsh
```

This removes the pods and keeps the data: the volumes `data-zillsh-postgres-0` and `data-zillsh-redis-0`, and your Secret. Installing again under the same name takes them up. Your servers and their Odoo instances keep running. To delete Zillsh's data for good, which can't be undone:

```sh
kubectl -n zillsh delete pvc data-zillsh-postgres-0 data-zillsh-redis-0
kubectl -n zillsh delete secret zillsh
```

## What differs from the other installs

- **The API is one pod,** never more: on startup it fails every run it finds unfinished, so a second one would fail the first one's. If its node dies, Kubernetes starts it on another. The chart's Postgres and Redis move with their volumes, which depends on the storage: Kubernetes waits until the dead node is removed or [marked out of service](https://kubernetes.io/docs/concepts/cluster-administration/node-shutdown/#non-graceful-node-shutdown), and a volume on a node's own disk can't move. For a database that survives a node, use your own.
- **"This server" isn't offered:** a pod has no machine to manage. A database moved here from a Docker or native install keeps the server that was added as "This server" in its list, but a pod can't reach it at that address, and only its name can be changed. Its instances can't be managed from here.
- **Updates are `helm upgrade`,** never the dashboard.

## When something is wrong

`kubectl -n zillsh get pods`, then `kubectl -n zillsh describe pod <pod>` and `kubectl -n zillsh logs deployment/zillsh-api`.

| | |
|---|---|
| `secret "zillsh" not found`, `couldn't find key …` | The Secret isn't in the release's namespace, or lacks a key |
| `ZILL_SECRET_KEY must be 32 bytes, base64-encoded` | Make it with `openssl rand -base64 32` |
| `password authentication failed for user "zill"` | The password changed after the first install: see above |
| A pod stays `Pending` | No default storage class, or not enough memory for the requests |
