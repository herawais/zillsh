# An instance in the cluster

What Zillsh makes in the instances' namespace for one Odoo instance, and what each run does there ([decision 0017](../decisions/0017-instances-in-a-cluster.md), T-133). The same for a server is in [server-layout.md](server-layout.md). Owned by the engine area; the code is `instance-objects.ts`, `instance-files.ts` and `cluster-instances.ts` in `apps/api/src/engine/cluster/`.

## What it is made of

Everything is named `zill-<id>…` and has the labels `zillsh/instance=<id>`, `zillsh/run=<the run that last wrote it>` and `app.kubernetes.io/managed-by=zillsh`:

```sh
kubectl -n zillsh-instances get all,ingress,pvc,secret,configmap,networkpolicy,database,databaserole -l zillsh/instance=k3x9m2pa
```

| Name | What |
|---|---|
| `zill-<id>` | **The volume** (`PersistentVolumeClaim`, on many nodes at once): `data`, Odoo's filestore and sessions, and `releases`, its last two [releases](runtime-image.md). Its size is asked for at creation |
| `zill-<id>` | **The role** `zill_<id>` in Postgres (`DatabaseRole`), which owns the instance's databases |
| `zill-<id>` or `zill-<id>-<run>` | **The database** (`Database`), `zill_<id>`, or `zill_<id>_<run>` once a restore, a copy or a backup it started from filled a new one: [below](#its-data). UTF-8, with Postgres's own `C.UTF-8` locale. Only its role may connect to it |
| `zill-<id>-password` | The role's password (`Secret`), made by CloudNativePG. Pods get it as `PGPASSWORD`, so it is in no file and no argument |
| `zill-<id>-odoo` | **Odoo**: a `Deployment` of one pod until M34, and a `Service` without an address of its own, which names the pods that are ready |
| `zill-<id>-odoo-<run>` | `odoo.conf` (`Secret`), one per run, so the previous one is there to go back to |
| `zill-<id>-nginx` | **Its site**: two Nginx pods and their `Service` |
| `zill-<id>-nginx-<hash>` | The site's file (`ConfigMap`), named after what it holds: only a new one starts new pods |
| `zill-<id>` | **The Ingress**, which sends every domain to Nginx, with the chart's class and annotations |
| `zill-<id>-tls-<hash>` | One domain's certificate and key (`Secret`), and its `Certificate`: [cert-manager's](#domains-and-https). The Secret has none of the labels |
| `zill-<id>`, `-odoo`, `-nginx` | **Network policies**: nothing reaches the instance's pods, but anybody Nginx, and Odoo only its own Nginx |
| `zill-<id>-mail` | Off production only: the [network policy](#mail-off-production) that lets mail go to the mail catcher alone |
| `zill-<id>-mail-guard` | Only where there is no mail catcher: a `ConfigMap` that keeps Odoo from sending mail |
| `zill-<id>-<step>-<run>` | A run's Jobs with the `ConfigMap` and `Secret` they read: `build`, `database`, `backup`, `restore`, `copy`, `delete-filestores`. Gone when the run ends |
| `zill-export-<run>` | The Job of a backup's zip, which is of no instance: only `zillsh/run` and `zillsh/part=job` are on it |

- **Every pod** meets the `restricted` standard, runs as user 1000 with a read-only root, and has no Kubernetes token.
- **Odoo's pod** first unpacks the release to its own disk. It may use 2 GB of memory, as on a server, and runs only on nodes with the processor its release was built on. It leaves a node that stops answering after 30 seconds.
- **Nginx** serves what a server's site does, but not certificates, which are the Ingress's. It asks the DNS for Odoo's pods, gives up on one after 2 seconds and tries another. What the Ingress says of the visitor's address and scheme counts.
- **`odoo.conf`** has Zillsh's lines, then the instance's own, as on a server. Zillsh's have the [login lines](playbook-contract.md#login-links) too, always.
- **Login links** are a server's, checked by the same `zillsh_login`. A link names the database the record has, so one made before a restore doesn't work after it. The file of used links is `/data/zillsh_login_nonces`, on the volume, so every pod of the instance sees it, and one lock covers them: without file locks that work, the API makes no links. In Nginx, `/zillsh/login` is in no log. The Ingress controller's own log is the operator's ([docs/kubernetes.md](../kubernetes.md#5-ingress-and-network)).
- **In Zillsh's database,** `instances.cluster` holds the release that runs, the commits and requirements it was built from, Odoo's commit, and the git hosts' keys. `instances.database_name` is the database, null for `zill_<id>`.

## What a run does

| Run | In the cluster |
|---|---|
| Create, update | Builds a release in a Job while Odoo runs. Then stops Odoo, fills the new database or upgrades the modules in a second Job, and starts the new release |
| Settings, restart | Starts a new Odoo pod with the new `odoo.conf`; the old pod stops once the new one has answered for 10 seconds. Other Python requirements first build a new release with the same commits |
| Domains | Changes the site and the Ingress, and waits for [certificates](#domains-and-https). Never touches Odoo |
| Stop | The site answers with Zillsh's page, then Odoo has no pod |
| Start | The site goes to Odoo again, and Odoo gets its pod |
| Back up | A Job reads the database and the volume while Odoo runs, or is stopped, and writes to the storage |
| Restore | Fills a new database and filestore from the backup while Odoo runs. Then the [switch](#its-data). A stopped instance stays stopped |
| Copy, create from a backup | As a restore, then as an update: the release is built and the modules are upgraded on the new data, before the switch. A copy waits for the source's own run and holds up its next |
| A backup's zip | A Job of no instance reads the backup and writes `odoo.zip` beside it. One at a time |
| Remove | Deletes everything with the instance's label, and its certificates: pods first, then the database, its role, then the rest. Run again, it goes on |

- **A restart loses no request:** a new pod is known before the old one stops, and a stopping pod goes on answering for 8 seconds, until Nginx has forgotten it. A pod that dies can cost each Nginx a request.
- **A build that fails** changes nothing: Odoo keeps running.
- **After Odoo stopped, an update isn't undone,** as on a server. If an upgrade fails, Odoo stays stopped; if Odoo doesn't start, its pod keeps trying. Either way the new release is the instance's from then on, and the next update or restart uses it.
- **Settings that Odoo doesn't start with** are undone. The pod with the previous ones never stopped.
- **A creation that failed** starts again with a new database.
- **Odoo's own commit** is the first build's. Updates change the repositories, never Odoo, as on a server.
- **Deploy keys,** and the submodule keys the repositories chose, are in a Secret that only the build's `fetch` step mounts. That step runs none of the instance's code.
- **What a Job prints** is data from the instance: commits and modules are read from `fetch` alone. Known secrets are hidden in the run's log, and past 5 MB a step's output is left out.
- **When Zillsh restarts during a run,** the run fails. Zillsh deletes its Jobs and what they read, and brings Odoo back as it is recorded: its release, its applied settings, running or stopped. If Zillsh doesn't come back, a Job ends after `ZILL_PLAYBOOK_TIMEOUT` and Kubernetes deletes it, and its Secret, 10 minutes later.

## Its data

An instance's data are one database and the filestore folder of the same name. A run that brings other data (T-137) never writes over them:

1. **Fill.** It makes a new database, `zill_<id>_<first 8 characters of the run>`, then its folder, while Odoo runs on the old ones. Off production, `neutralize` runs on it, also after a restore, which a server doesn't do. A failure up to here deletes both and changes nothing.
2. **Switch.** Odoo stops. One statement records the new name, with the release and `odoo.conf`'s lines. Odoo starts.
3. **Clean up.** Once Odoo has answered, every other database of the instance is deleted, folder first. If Odoo doesn't answer, it stops again, the previous data and release are recorded again and Odoo starts on them; then the new data are deleted.

- **`instances.database_name` decides.** At every moment it names one whole set of data. Nothing is deleted that any instance's record names, nor a database whose name isn't one Zillsh makes for this instance.
- **While a `Database` exists, so may its folder.** It is made before the folder and deleted after it, so whatever a run left is found again. Its `databaseReclaimPolicy` is `delete`: the database goes with it.
- **Leftovers** that couldn't be deleted are named in the run's log. The next update, settings run, restart, start or restore deletes them, once Odoo has answered.
- **A stopped instance** switches without starting Odoo, so it keeps its previous data until its next start has answered.
- **A database-only backup** keeps the instance's own files: the new folder gets them as hard links, which take no room.
- **Room:** until the clean-up, the volume holds both filestores. A full one fails the run in step 1.
- **A storage's credentials** are in the `Secret` of the step that uses them, `backup`, `restore` or `export`, which runs none of the instance's code. A copy reads the source's volume read-only, and its password from the source's own `Secret`.

When Zillsh is killed during such a run, it does this as it starts again:

| Killed | The record names | Then |
|---|---|---|
| Before the new database exists | the old data | Deletes the run's Jobs. Odoo never stopped |
| While filling, building or neutralizing | the old data | The same, and deletes the new folder and database |
| After Odoo stopped, before the record changed | the old data | Starts Odoo on the old data; deletes the new ones once it answers |
| After the record changed, before Odoo answered | the new data | Starts Odoo on the new data; deletes the old ones once it answers. If it doesn't answer, both stay and the run's log names them |
| While going back | whichever it names | The same as the two rows above |
| While deleting | the data in use | Deletes the rest |

The run is `failed` in every case, and its log says which data the instance has.

## Domains and HTTPS

An instance's domains ([decision 0009](../decisions/0009-domains.md)) are all in its Ingress and its Nginx site, whatever run wrote them last. The rules are a server's: a domain serves Odoo or redirects to the main one, HTTP leads to HTTPS once a domain has its certificate, a stopped instance answers every domain with Zillsh's page, and the DNS check comes before all of it.

**Certificates are cert-manager's** ([decision 0017](../decisions/0017-instances-in-a-cluster.md), point 20). Domains get them when the chart's `instances.ingress.annotations` name an issuer: `cert-manager.io/cluster-issuer` or `cert-manager.io/issuer`. Without one, or without cert-manager in the cluster, every domain stays on HTTP with the certificate `none`. Team settings (Let's Encrypt, Cloudflare) don't count.

- **One `tls` entry per domain,** with a Secret of its own, `zill-<id>-tls-<hash of the domain>`. cert-manager makes a `Certificate` of that name for each, so one that fails holds up no other.
- **Who waits:** a domains run waits for every missing certificate, and an update for those it is the first to ask for, for 60 seconds at most. A good domain takes 15 to 30. Other runs don't wait. A certificate that isn't there makes the domain `failed`, never the run, with the reason: cert-manager's or the authority's own words for a refusal, those of the pending proof (`Challenge`) otherwise.
- **A certificate that comes later** is noticed within about a minute, by the job that also collects metrics: it queues a domains run, unless something runs on the instance, and then a minute later. If that run fails, the team is told, and Zillsh queues no other until somebody runs one.
- **Applying the domains again** takes the failed certificates out of the Ingress until cert-manager has forgotten them, then asks anew. cert-manager itself would wait an hour, then two, then four. A pending one needs nothing: cert-manager checks it again every few seconds.
- **A failed renewal** leaves the domain on HTTPS with the certificate it has, and `issued` with the error. Zillsh doesn't ask again: that would take a site off its certificate.
- **A removed domain's Secret** holds a private key. cert-manager leaves it, so Zillsh deletes it, once the `Certificate` is gone, or it would come back. A key that couldn't be deleted goes with the next run. Removing the instance deletes them all.
- **Expiry** is what the `Certificate` says, read daily. `certificate_expiring` is raised as on a server.
- **If the operator takes the issuer's annotation away,** the next run puts the instance's domains back on HTTP. cert-manager then keeps the certificates it made, a removed domain's too, until the instance is removed or an issuer is named again.

## Seeing into it

Logs, the web shell, metrics, sizes (T-140) and Odoo's users, for login links, come from Odoo's pods, those with `zillsh/part=odoo`, with the chart's Role and nothing installed in them:

| What | How |
|---|---|
| **Log** | `pods/log` of the container `odoo` in each pod, with times, and `previous` once it has restarted. Kubernetes can only give the newest lines, so an older page is read from the newest line back. Lines from several pods are put in order by time. A pod on its way out whose log can't be read is left out; any other that can't is an error |
| **Web shell** | `pods/exec` of a login `bash` in a running pod, a ready one if there is one. Kubernetes leaves a command running when its connection closes, so the shell has a name of its own, `zillsh-<uuid>`, and Zillsh hangs it up by that name |
| **CPU and memory** | `metrics.k8s.io`, each minute, one request for all instances. metrics-server gives a rate; Zillsh stores it as the running total a server gives, so the charts are the same. A reading it already has is skipped |
| **Sizes** | Once a day, `psql` and `du` by `pods/exec`, `du` at the lowest priority, one instance after the other. The database is the one the record names |

- **Without metrics-server** there are no readings, `servers.facts.metrics` is false, and the API's log says so once.
- **The cluster itself** is asked for its version each minute. Two minutes in a row without an answer make it `unreachable`.
- **The password** stays in the pod's own `PGPASSWORD`: no command has it as an argument.
- **If Zillsh is killed,** a shell stays in its pod until the pod goes. Stopping Zillsh in order ends them all.

## Mail off production

Each run gives Odoo's pods one of three ways with mail, and an old pod keeps its own until a new one has taken its place:

| Way | When | What the pods have |
|---|---|---|
| Sent | Production | The instance's own `smtp_*` settings, and no `zill-<id>-mail` |
| Caught | Off production | In `odoo.conf`, the [mail catcher](#the-mail-catcher) as the mail server and `zill_<id>` as its user, so each message has the instance's tag. The pods' label `zillsh/mail=caught` |
| Blocked | Off production, in a cluster without the mail catcher, as with an older chart | `zill-<id>-mail-guard`: a `sitecustomize.py` that makes every `smtplib` connection fail. The run's log says to upgrade the chart |

- **On the network,** caught or blocked, the pods reach no port 25, 465, 587, 1025 or 2525, but the mail catcher's 1025. So mail doesn't leave through a mail server recorded in the database either, unless that listens on another port. A module that sends mail through a provider's web API isn't stopped. Nor is it on a server.
- **The order:** off production, a run first applies the network policy, then `odoo.conf`, then starts pods. The policy goes only in a run for Production. If such a run then fails and the old pod stays, the policy comes back.
- **An instance from before the mail catcher** is blocked until its next update, settings change, restart, start or restore, and caught from then on. That run also deletes the mail server `invalid` that Odoo's `neutralize` had added to its data, or Odoo would go on using it.
- **Settings that are undone** put back the pod as it was, so one that was blocked stays blocked.
- **An `smtp_*` setting** of the instance's own is left out off production, as on a server.

## The mail catcher

The chart runs one Mailpit in the instances' namespace, for all instances ([`mailpit.yaml`](../../infra/helm/zillsh/templates/mailpit.yaml), T-139). It is platform's. The version and the options are [a server's](server-layout.md), without reverse DNS lookups, since its pod reaches no DNS.

| What | Name |
|---|---|
| `Deployment`, `Service`, `NetworkPolicy` | `zillsh-mailpit`, whatever the release's name |
| Its pod | The labels `app.kubernetes.io/name=zillsh,app.kubernetes.io/component=mailpit`; the container `mailpit`. Take the one that is `Running`: an evicted pod stays in the list |
| SMTP | `zillsh-mailpit`, port 1025, without TLS |
| Its API | `http://127.0.0.1:8025/api/v1`, inside the pod only |

- **The tag:** any SMTP user and password are accepted, and the user becomes the message's tag. As on a server, nothing checks that the user is the sender's own.
- **Who reaches it:** SMTP, any pod with the label `zillsh/instance`. Nothing reaches its API, and its pod reaches nothing.
- **Reading it** is a command in the pod, with the Role's `pods/exec`. All instances' messages are there, so the API gives an instance only those with its own tag. The image has BusyBox's `wget`, and no `curl`:

  ```sh
  wget -qO- -T 10 'http://127.0.0.1:8025/api/v1/search?query=tag%3Azill_k3x9m2pa&limit=100'
  wget -qO- -T 10 'http://127.0.0.1:8025/api/v1/message/<ID>'
  ```

  Every failure exits with 1. An unknown message's says `server returned error: HTTP/1.1 404 Not Found` on standard error.
- **What it keeps:** the newest 500 messages of all instances together, on the pod's own disk. A container that restarts still has them; a new pod starts empty. Past 1 GB, Kubernetes evicts the pod and a new one starts.
