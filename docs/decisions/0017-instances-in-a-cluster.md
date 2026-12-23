# 0017: Odoo instances in the cluster

Date: 2026-12-22

**Status: approved by the owner on 2026-12-22,** starting with the test under Risks (T-128). The test passed with changes, marked (T-128) below. The owner saw them and said to go on with M31 on 2026-12-23, and with M32 and M33 the same day.

## Context

Stage 2 of [decision 0016](0016-kubernetes.md): instances created and managed inside the cluster Zillsh runs on, for **scaling and failover** (owner). Decided there by the owner: Zillsh's own cluster first, and databases on CloudNativePG, installed beforehand. Servers keep working as they do; a cluster is a second place to run.

**Not goals:** other clusters, autoscaling, zero-downtime updates, and replacing native servers.

**What Odoo's code says about several pods** (17.0, read on 2026-12-22): it is already made to run as several processes on one database. Scheduled jobs are claimed with a row lock that skips taken ones (`ir_cron.py`, `SKIP LOCKED`), live messages go through Postgres notifications (`bus.py`, `imbus`), and caches are invalidated through database sequences (`registry.py`). What pods must share is on disk: the filestore and the sessions. Nobody we found documents this setup with authority, so [T-128](../tasks/T-128-platform-cluster-instance-test.md) tested it on three nodes: it works.

## Approaches considered for the code

A pod needs Odoo, the instance's repositories and its Python packages, on whichever node it starts.

- **A. An archive on the instance's shared volume (owner's choice, 2026-12-22).** A Job builds it once per deploy; each pod unpacks it to its own disk. No registry, no image building, and private code stays in the cluster. Cost: every pod start unpacks it.
- **B. An image per deploy.** The usual way on Kubernetes, but it needs a registry with a login and a cleanup, and building in the cluster needs looser security settings.
- **C. Each pod installs everything itself.** Ruled out: failover would depend on GitHub and PyPI, and every pod would hold the deploy keys.

## Decision

The owner's answers are marked (owner). The rest are the coordinator's calls, open to the owner's change.

### What the operator provides

1. **A namespace for the instances,** separate from Zillsh's own.
2. **CloudNativePG 1.30 or later** (the first with roles as resources of their own; Kubernetes 1.37 needs 1.31), and one Postgres 18 `Cluster` in that namespace, for all instances. The guide gives a manifest with three Postgres pods. Zillsh and its chart never create or delete this cluster, so `helm uninstall` can't delete anyone's data. The manifest also sets two things Zillsh needs (T-128): TCP keepalives, or a dead node's locks last about two hours, and the right for instances' roles to connect to the database `postgres`, which Odoo uses for live messages. Through it, instances could see each other's message channel names, not their messages.
3. **A storage class many nodes can mount at once** (RWX). Failover is only as good as this storage: one NFS server is one point of failure.
4. **An Ingress controller,** and cert-manager for HTTPS.
5. **The chart's values:** `instances.enabled` (false by default), the namespace, the Postgres cluster's name, the storage class, and the Ingress class and annotations. metrics-server is optional; without it, CPU and memory show as unavailable.

### Rights

6. **A service account with a Role in the instances' namespace only.** It manages workloads, Jobs, Services, Ingresses, volumes, Secrets, network policies and CloudNativePG's databases and roles there, reads pods' logs and metrics, and opens shells in pods. It has no cluster-wide right and none in Zillsh's own namespace. With `instances.enabled: false`, there is no token at all, as today.
7. **This includes reading every Secret in that namespace,** the Postgres cluster's among them, so nothing else belongs there. The guide says so.
8. **Instance pods get no token,** run as non-root under the `restricted` standard, and reach only what they need: network policies block them from other instances' pods. Policies work only if the cluster's network enforces them; the guide says so.

### In the dashboard

9. **The cluster is a row among the team's servers,** added with "This cluster" and used by one team at a time, as "This server" is. Adding it is a run that checks each item above, by name, the two Postgres settings included, and says what is missing.
10. **New instance** picks it like a server, and then asks for the volume's size. Pods per instance (default 1) and memory are settings. What makes no sense in a cluster (SSH, ports, backup folders) isn't shown.

### An instance in the cluster

11. **Its parts,** all named after its id:

| Part | What |
|---|---|
| Volume | One, shared by its pods: Odoo's data folder (filestore, sessions) and its releases. Pods mount the releases read-only |
| Database | A CloudNativePG database and role, with a password in a Secret. No other instance's role may connect to it |
| Odoo | A Deployment with 1 or more pods, on different nodes where possible, plus a disruption budget from 2 pods up |
| Nginx | A small Deployment of its own, two pods, with the rules a server's site has: domains, redirects, websockets, upload size, the domain check, the stopped page. One set of rules whatever the Ingress controller. It addresses the pods themselves, gives up on one after 2 seconds and tries another, so a dead node costs users seconds and not errors (T-128) |
| Ingress | One, sending its domains to its Nginx |

12. **One runtime image,** `herawais/zillsh-odoo`, built with each release for both processors: the system libraries, the Python versions, wkhtmltopdf, rclone, Postgres 18's tools, Nginx, `zillsh_login`, and a compiler, which some Python packages need to build (T-128). Instances' pods and Jobs all use it. It holds no Odoo source.
13. **A release is one compressed archive** with Odoo's source, the repositories at their commits and the Python packages, packed with zstd, without `.git` and browser tests, with Python's bytecode: about 220 MB for 17.0 (T-130). Translations are kept, so that adding a language needs no new build, and so are Python tests, since some modules of Odoo's don't install without them (T-130). The last two releases are kept. Pods run only on nodes with the processor type it was built on.
14. **Deploy keys** are given only to the build Job's step that fetches code, never to one that installs packages or to Odoo's pods.

### Runs

15. **Zillsh talks to Kubernetes directly,** with the official client library, not through Ansible. Runs, their steps, live logs, History and notifications work as they do for servers.
16. **One run at a time per instance,** not per cluster.
17. **An update:** build the release while Odoo runs; then stop Odoo, upgrade the modules asked for in a Job, and start the new release. Odoo is always stopped for this, with several pods too: old and new code must not share a database. If the build fails, nothing has changed. A restart without new code replaces pods one by one.
18. **A restore** fills a new database and a new filestore folder, then points the instance at them and deletes the old ones. So the instance records its database's name, which is no longer always `zill_<id>`.
19. **Zillsh restarting mid-run** fails the run, as today, and deletes the Job it left, found by the run's label.

### The other features

20. **Domains and HTTPS:** certificates come from cert-manager. One per domain, so a bad one holds up no other, proven the way the operator's issuer does it, and renewed by cert-manager, so Zillsh only reads them (M32). The team's Let's Encrypt and Cloudflare certificate settings apply to servers only.
21. **Backups** use the same storages and the same files, so they move both ways: a backup from a server starts an instance in the cluster, which is how to move one there. The other way needs a server with Postgres 18 (Ubuntu 26.04). Removing an instance in the cluster can't keep its database or filestore: a final backup does that (M32). A restore into an instance that isn't marked Production neutralizes the data in the cluster; on a server it doesn't, and stays so (owner, 2026-12-23). An SFTP folder must be reachable from the cluster.
22. **Logs** come from the running pods. A deleted pod's log is gone unless the cluster collects logs, where a server's journal keeps it.
23. **The web shell** opens in one of Odoo's pods, as Odoo's own user, and can't write to the release.
24. **Caught mail** goes to one Mailpit in the namespace, which instances can only send to.
25. **Login links** stay single-use through a locked file in the shared data folder, so they need storage that honors file locks between nodes. Waiting for a lock over NFS can take 30 seconds, so `zillsh_login` first learns to retry instead (T-128), a small task that touches servers too. Adding the cluster times a contended lock, and leaves login links off if it fails.

### Failover

26. **With 2 pods or more,** the others keep serving: in T-128, no request through Nginx failed, and a few took 2 seconds longer. **With 1 pod,** the instance was out for about 90 seconds: up to 50 until Kubernetes notices, 30 of waiting (5 minutes by default), and 5 to 10 to start.
    - A job running on the dead node starts again elsewhere after about a minute. If that node was only cut off and still working, a long job could do part of its work twice, such as sending mail.
27. **Zillsh itself** can be down meanwhile: instances don't need it to run or fail over.

## What the test settled, and what it did not

[T-128](../tasks/T-128-platform-cluster-instance-test.md), on three k3s nodes with NFS, all on one Mac:

- **Start:** 4 to 12 seconds from asking for a pod to its first answer, about 8 with translations kept. An image per deploy (approach B) took 8 seconds on a node without the image, so it doesn't pay for a registry.
- **Three pods at once:** sessions, attachments, live messages, scheduled jobs and assets had no errors.
- **Not proven:** real machines and networks, load, big filestores, many instances starting at once, open websockets and uploads during a failure, and losing the storage, Postgres or the Ingress. The node test is repeated on real machines, with an Ingress controller, before M34 ends.

## Consequences

| Milestone | What |
|---|---|
| M31 | The test (done, T-128). Then `zillsh_login`'s lock, the runtime image, adding the cluster, and an instance's life: create, update, settings, restart, stop, start, remove, on its main domain |
| M32 | More domains, HTTPS, backups, restores, copies, new instance from a backup |
| M33 | Logs, web shell, metrics, sizes, alerts, caught mail, login links |
| M34 | Several pods per instance, and failover tested by killing nodes |

- Until M34 it is released as a preview, off by default.
- Every later feature of instances has to be built for servers and for clusters. This is the lasting cost of stage 2.
- `servers` rows gain a kind, and their SSH fields become optional; instances' ports too.
- The public Docker Hub repository `herawais/zillsh-odoo` exists since 2026-12-23 (owner).
