---
id: T-139
title: The cluster gets a mail catcher, and the development one metrics
area: platform
status: done
depends_on: [T-138]
---

# T-139: The cluster gets a mail catcher, and the development one metrics

## Goal

What M33 needs around the engine ([decision 0017](../decisions/0017-instances-in-a-cluster.md), points 6 and 22 to 25): one Mailpit for the instances' namespace, a metrics-server to develop against, and whatever the runtime image lacks.

## Context

- `infra/helm/zillsh/templates/instances.yaml`, `infra/docker/cluster/`, `infra/docker/odoo/bin/`, `docs/kubernetes.md`.
- A server's catcher: `infra/ansible/roles/mailcatcher/`. Its options and version are the example.
- How the engine keeps mail in today: "Mail" in `docs/architecture/cluster-layout.md`.

## Deliverables

1. **Mailpit in the chart,** with `instances.enabled`, in the instances' namespace: one pod within the `restricted` standard, with no token, a memory limit, and a Service for SMTP. The version is a server's, the image pinned by digest for amd64 and arm64. Its options are a server's: any SMTP user is accepted and becomes the message's tag.
2. **Instances can only send to it.** A network policy lets instances' pods reach SMTP alone, and nothing reach its API. Zillsh reads caught mail by a command in the pod (`pods/exec`, which the Role has), so the API needs no opening, no address and no new right.
3. **Caught mail is kept in the pod** and is gone when the pod is replaced. The guide says so.
4. **The development cluster** runs the same Mailpit from the chart, and metrics-server, pinned like the rest of k3s's images. Without metrics-server in an operator's cluster, CPU and memory are unavailable and nothing else changes; the guide says so.
5. **`neutralize` in the runtime image** can be told that mail is caught. It then deletes the mail server Odoo adds, as a server does. Without being told, it does what it does now.
6. **The image has what T-140 and T-141 run in an Odoo pod:** a shell a person can use, `psql`, `du`. Add only what is missing.
7. The guide and `runtime-image.md` say what is new.

## Acceptance criteria

1. `chart-test.sh render` passes, with `instances.enabled` on and off; off, nothing of Mailpit is there.
2. In the development cluster: a pod labelled as an instance's sends a message, which has its tag; the same pod can't reach Mailpit's API; a pod that isn't an instance's reaches neither. A command in Mailpit's pod, run with the API's own kubeconfig, reads the message.
3. `kubectl top pods` works there, and the API's kubeconfig may read the same numbers.
4. `odoo-test.sh` passes once, with a check of the new `neutralize`.
5. How much memory the cluster takes idle, before and after, is in the Notes.

## Out of scope

- The API, the engine and the dashboard. `chart-test.sh` in full (T-142).

## Notes

Done on 2026-12-24, on an arm64 Mac.

### Results

1. **Passed.** `chart-test.sh render`: all 26 checks. The first run failed one, whose expected order of resources was wrong; the check was corrected.
2. **Passed,** in the development cluster. A pod with the label `zillsh/instance`, under the network rule the engine gives instances off production, sent a message in under 0.1 s, tagged `zill_aaaa1111`. It got no connection to Mailpit's API, on the pod's address or the Service's. A pod without the label got none to SMTP or the API. With the API's own kubeconfig, `wget` in Mailpit's pod read the message. The pod has no token, no capability and a read-only root, and reached no Kubernetes API.
3. **Passed.** `kubectl top pods` works, and the API's kubeconfig reads the same numbers in the instances' namespace. In `kube-system` it is refused.
4. **Passed.** `odoo-test.sh`: all 100 checks, in 288 s, at the first run. Told that mail is caught, `neutralize` leaves no active mail server and none at `invalid`; without it, `invalid` stays.
5. **Idle memory:** 1.67 GB with Mailpit and metrics-server, 1.66 GB with both scaled to zero in the same cluster. Without the page cache, 1,020 MB and 995 MB. So they take about 25 to 30 MB; "before" was not measured on `main`'s own cluster. Metrics-server counts 13 MB for Mailpit and 20 MB for itself.

Also checked:

- **Mailpit's container killed in its pod:** it was back within seconds, with the message.
- **The cluster** was ready 116 s after `up` from no volumes, its images already built, and 24 s after a stop.
- **Mailpit's memory,** in Docker: with attachments of 36 MB, about 49 MB as mail, it peaked at 310 to 360 MB. At a limit of 256 MB, one of 34 MB killed it. Hence 512 MB.

### Choices

- **`instances.mailpitImage`** is a new value, for operators with a registry of their own, as `postgres.image` is.
- **`--smtp-disable-rdns`** is the one option a server's Mailpit doesn't have: the pod reaches no DNS.
- **Its API listens on 127.0.0.1 in the pod,** so it is closed also where the network ignores policies. SMTP is then open to every pod.
- **At most 1 GB of disk.** Past it, Kubernetes evicts the pod and its mail is lost, instead of the node's disk filling up.
- **The development cluster runs Mailpit by its tag,** not its digest, which `docker save` doesn't keep.
- **`less`** is the only program added to the image. There is no editor.

### For T-140

- **`metrics.k8s.io` gives each container's CPU and memory:** `containers[].name` and `usage`, such as `{"cpu": "3020964n", "memory": "13480Ki"}`: nanocores and kibibytes here, but parse any Kubernetes quantity. Init containers were not looked at.
- **A reading's age:** `timestamp` is when it was taken and `window` the seconds its CPU is averaged over, 11 to 16 here. k3s's metrics-server reads every 15 s; over 75 s of polling, a reading was 5 to 23 s old when read, and a new one came every 11 to 16 s. An operator can set a longer interval, so one a minute may repeat a reading: compare `timestamp`.
- **Without metrics-server's pod,** `kubectl top` said `Metrics API not available`. What the raw API answers then, or for a pod too new to have a reading, was not looked at.
- **In an Odoo pod:** see "Commands in its container" in `runtime-image.md`.

### For T-141

- The names and the commands are in "The mail catcher" in `cluster-layout.md`. `mail_catcher: true` goes beside `neutralize` in `database.json`.
- **The tag isn't proof of the sender,** as on a server: an instance's code can log in with another's name.
- **To change then:** "No mail off production" in `cluster-layout.md`, and "Mail" and "What comes later" in `docs/kubernetes.md`.

### Not checked

- **The full `chart-test.sh` hasn't run with Mailpit yet: T-142 is the first to do so.** It now copies Mailpit from Docker Hub to its registry, with its digest; that copy was tried alone and works.
- Mailpit pulled by its digest into a cluster, on amd64, or on a network other than k3s's; an eviction at 1 GB.
- `rights.spec.ts`: neither the Role nor `rights.ts` changed.

### Found, and fixed by the coordinator

- **Starting `testserver` turned off amd64 emulation for all of Docker.** The privileged container shares the kernel's list of emulators, `/proc/sys/fs/binfmt_misc`. Ubuntu's Python brings an entry for it, so systemd mounted the list and set it up anew at every start, without Docker's own entries; at a stop, systemd empties it where it is mounted. An unrelated amd64 container on the same arm64 Mac could then start no program (`exec format error`) until Docker restarted. `testserver.Dockerfile` now masks the service and both mounts, for `cloudserver` and the installer test too. Checked: all three masked, nothing mounted in a running test server. Not yet seen: that Docker's entries survive its start and stop, as the list was already empty.
