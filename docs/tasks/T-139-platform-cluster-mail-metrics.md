---
id: T-139
title: The cluster gets a mail catcher, and the development one metrics
area: platform
status: todo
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
