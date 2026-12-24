# Zillsh: agent guide

Zillsh is an open-source, self-hosted alternative to odoo.sh. A control plane (NestJS API, Next.js dashboard) manages Ubuntu servers over SSH with Ansible. Each Odoo instance runs natively on those servers as its own Linux user, systemd unit and venv. No Docker is used for Odoo.

This file is the single source of instructions for every AI agent and every tool. Each `CLAUDE.md` only points here. Each area has its own `AGENTS.md` with more detail; read yours before you start.

## Start here

1. Find out which **area** you are working in. The owner tells you, or your task's `area` field does.
2. Read your area's brief from the table below.
3. Pick a task: follow the protocol in [docs/tasks/README.md](docs/tasks/README.md).
4. Read the files listed under Context in your task.

## Areas

Each area is owned by one agent at a time. Stay inside your area.

| Area | Owns | Brief |
|---|---|---|
| api | `apps/api/`, except `src/engine/` | [apps/api/AGENTS.md](apps/api/AGENTS.md) |
| engine | `apps/api/src/engine/` | [apps/api/src/engine/AGENTS.md](apps/api/src/engine/AGENTS.md), after [apps/api/AGENTS.md](apps/api/AGENTS.md) |
| web | `apps/web/` | [apps/web/AGENTS.md](apps/web/AGENTS.md) |
| ansible | `infra/ansible/` | [infra/ansible/AGENTS.md](infra/ansible/AGENTS.md) |
| platform | root files, `compose.*.yml`, `infra/docker/`, `infra/helm/`, `scripts/`, CI | the Platform section below |

### Documentation

| Path | Owner |
|---|---|
| `docs/api/README.md`, `docs/api/openapi.json` | api |
| The stream format doc in `docs/api/`, from M2 | engine |
| `docs/architecture/domain-model.md` | api |
| `docs/architecture/playbook-contract.md`, `docs/architecture/server-layout.md` | ansible |
| `docs/architecture/runtime-image.md` | platform |
| Everything else in `docs/`, including new task files | the owner |

In `docs/tasks/`, an agent edits only its own task file, and in it only `status` and Notes.

### Shared files

`pnpm-lock.yaml`, `apps/api/package.json` and `apps/api/src/app.module.ts` are edited by more than one area. Keep those edits minimal and rebase on `main` before you hand off. Both api and engine may add dependencies to `apps/api/package.json`.

## Contracts

Areas meet only through these files and exports. Each has one writer. If you read a contract and need a change, the change is a task for the writer's area: say so in your Notes instead of editing it.

| Contract | Writer | Reader |
|---|---|---|
| [docs/api/openapi.json](docs/api/README.md) | api | web |
| [docs/architecture/playbook-contract.md](docs/architecture/playbook-contract.md) | ansible | engine |
| [docs/architecture/runtime-image.md](docs/architecture/runtime-image.md) | platform | engine |
| `apps/api/src/engine/jobs.ts`: job names and payload types | engine | api |
| What `EngineModule` exports: `AnsibleRunner` and, from T-010, the SSH tools | engine | api |
| The api's entities, and from T-009 the secret encryption provider | api | engine |
| Live log and web shell stream format, a doc under `docs/api/` from M2 | engine | web |

## Docker Compose only

Nothing of Zillsh is installed or run on the host machine. Every command that installs, generates, builds, runs, tests or lints goes through `docker compose`.

- Never run `pnpm`, `npm`, `npx`, `node`, `nest`, `next` or `ansible-*` on the host.
- Plain `git` runs on the host. Inside a worktree, git does not work in containers, because the worktree points at the main checkout by a host path.

## Commands

`dc` is short for `docker compose -f compose.dev.yml`, run from the root of your checkout.

```sh
dc up -d --wait postgres redis testserver   # start the services (add s3 for backup work)
dc run --rm dev <command>                   # run any tool: pnpm, node, ansible, ansible-lint
dc run --rm dev pnpm install                # install dependencies
dc up -d api web                            # run the apps, with reload
dc logs -f api                              # follow an app's output
dc exec testserver bash                     # a root shell on the test server
dc up -d --wait cloudserver                 # the machine the fake Hetzner and DigitalOcean create (M23)
dc up -d --wait cluster                     # a Kubernetes for Odoo instances (M31)
dc run --rm e2e npx playwright test         # browser tests, with web and api running
dc down                                     # stop everything; the test server is reset on the next up
dc down -v                                  # also delete the database, queue, SSH keys and test server
dc --profile cluster down                    # the same, with the cluster, which a plain down leaves running; -v deletes it too
```

The `dev` and `api` services start Postgres, Redis and `fakeapis` on their own. Start `testserver` yourself when a task needs it, `cloudserver` when it creates a server on Hetzner or DigitalOcean, and `cluster` when it needs Kubernetes.

**Inside containers:**

| What | Where |
|---|---|
| Repository | `/workspace` |
| Postgres | `DATABASE_URL` (`postgres:5432`, user, password and database `zill`) |
| Redis | `REDIS_URL` (`redis:6379`) |
| Ansible project | `ZILL_ANSIBLE_DIR` (`/workspace/infra/ansible`) |
| Test server | host `testserver`, port 22, user `ubuntu` with passwordless sudo |
| Test server login key | `ZILL_TESTSERVER_KEY` |
| Test server host key | `ZILL_TESTSERVER_HOST_KEY`, and a ready `known_hosts` at `/keys/known_hosts` |
| Secret key (dev only) | `ZILL_SECRET_KEY` in `dev` and `api` |
| API, as the dashboard reaches it | `ZILL_API_URL` (`http://api:3000`) in `web` |
| Zillsh's public address | `ZILL_PUBLIC_URL` (`http://localhost:<ZILL_WEB_PORT>`) in `dev` and `api`; webhook URLs are built from it |
| S3 store for backups (dev only) | service `s3` at `http://s3:7070`, bucket `zill-backups`, region `us-east-1`, keys `zill-dev` / `zill-dev-secret-key`: `ZILL_DEV_S3_*` in `dev`, `api` and `e2e` |
| pnpm's package store | `.pnpm-store/` in your checkout (git-ignored), so `dc down -v` never touches another checkout |
| The test server's downloads (dev only) | service `mirror`, started with `testserver`: Ubuntu's packages (apt's proxy `mirror:3142`), PyPI (`http://mirror/pypi/simple/`), GitHub's release files (`http://mirror/github/…`) and Odoo's code (`git://mirror/odoo.git`). `ZILL_ODOO_SOURCE_URL` and `ZILL_RELEASE_MIRROR` in `dev` and `api` point the playbooks at it |
| Fake provider APIs (dev only) | service `fakeapis`, started with `dev` and `api` (or `dc up -d fakeapis`), a small Node server in `infra/docker/fakeapis/` that keeps what it creates in memory until it restarts. All its variables are in `dev`, `api` and `e2e`; each is unset in production, which calls the real API. Cloudflare's API at `ZILL_CLOUDFLARE_API_URL` (`http://fakeapis/cloudflare/client/v4`; production `https://api.cloudflare.com/client/v4`), token `ZILL_DEV_CLOUDFLARE_TOKEN` (`zill-dev-cloudflare-token`), one zone `ZILL_DEV_CLOUDFLARE_ZONE` (`cf.zill.test`). Hetzner's at `ZILL_HETZNER_API_URL` (`http://fakeapis/hetzner/v1`; production `https://api.hetzner.cloud/v1`), token `ZILL_DEV_HETZNER_TOKEN` (`zill-dev-hetzner-token`). DigitalOcean's at `ZILL_DIGITALOCEAN_API_URL` (`http://fakeapis/digitalocean/v2`; production `https://api.digitalocean.com/v2`), token `ZILL_DEV_DIGITALOCEAN_TOKEN` (`zill-dev-digitalocean-token`) |
| The machine a fake provider creates (dev only) | service `cloudserver`, started only by name: `dc up -d --wait cloudserver`. One machine at a time, on either provider, with `cloudserver`'s address as its public IPv4. Root alone and no SSH until a stand-in for cloud-init applies the `#cloud-config` the fake received: root's `ssh_authorized_keys` and the `ssh_keys` host keys. Deleting the machine stops SSH and removes the keys; what a bootstrap installed goes only with the container (`dc up -d --wait --force-recreate cloudserver`). Uses the `mirror` as the test server does |
| Kubernetes for Odoo instances (dev only) | service `cluster`, started only by name: `dc up -d --wait cluster`. One k3s node, set up as [docs/kubernetes.md](docs/kubernetes.md) asks an operator to: CloudNativePG, the guide's own Postgres manifest with one pod, a class for shared volumes, Traefik as the Ingress controller, cert-manager with a certificate authority of its own, metrics-server, the chart's Mailpit, and the runtime image built from this checkout. `KUBECONFIG` (`/kubeconfig/config` in `dev` and `api`) has exactly the rights the chart gives the API, and there is no such file until the service has started. The six `ZILL_CLUSTER_*` variables of the chart are in `dev`, `api` and `e2e`, always. Its Ingress answers at `http://cluster/`, by host name. Pods reach `mirror`, `testserver` and the other services by name |

**The mirror's cache** is a host folder, `~/.cache/zillsh-dev` unless `ZILL_DEV_CACHE` in `.env` says otherwise. Every checkout shares it and `dc down -v` keeps it, so only the first run of a download goes to the internet. It keeps Odoo 17.0, the version the tests deploy; to deploy another on the test server, list it in `ZILL_DEV_ODOO_VERSIONS` (see `.env.example`). `dc logs mirror` shows each request, with `HIT` or `MISS`. To empty the cache, after `dc down`, use a container, since its files may be root's:

```sh
dc run --rm --no-deps --entrypoint sh mirror -c 'rm -rf /cache/nginx /cache/git'
```

**Browser tests** run in the `e2e` service: the official Playwright image **v1.65.2**, so `@playwright/test` in `apps/web` must be exactly `1.65.2`. Change both together. It runs as uid 1000 in `apps/web`, reaches the dashboard at `ZILL_E2E_BASE_URL` (`http://web:3000`), and has `ssh` and the dev key, so tests can add keys to the test server. Keys added to `/home/ubuntu/.ssh/authorized_keys` on the test server work as on a real server.

**Instances on the test server** answer through its Nginx under their host name. The development base domain is `zill.test`, which resolves nowhere, so send the name as a header, for example from the `e2e` service (it has `curl`):

```sh
dc run --rm e2e curl -s -H 'Host: main-sample-addons.zill.test' http://testserver/web/login
```

Reach the test server from the `dev` service:

```sh
dc run --rm dev ansible all -i testserver, -u ubuntu --private-key /keys/id_ed25519 \
  --ssh-common-args='-o UserKnownHostsFile=/keys/known_hosts -o StrictHostKeyChecking=yes' -m ping
```

**The cluster** takes 1 to 1.7 GB of memory idle, 4 GB at most, and about 6 GB of disk. Its state is in volumes, so `down` keeps it. To act as its administrator, which the API can't, for example to look around or to break something for a test:

```sh
dc exec cluster kubectl get pods -A
dc logs cluster | grep zillsh:              # its set-up, step by step
dc up -d --build --wait cluster             # after changing the runtime image
```

**Domains and certificates in the cluster.** cert-manager's `ClusterIssuer` there, `zillsh-dev`, is in `ZILL_CLUSTER_INGRESS_ANNOTATIONS`. Its authority is Pebble, Let's Encrypt's test server ([acme.yaml](infra/docker/cluster/acme.yaml)), which proves a name over HTTP through the Ingress. A certificate takes 15 to 20 seconds. These names count only inside the cluster:

| Name | |
|---|---|
| `<anything>.zill.test` | Leads to the Ingress, so it gets a certificate |
| `<anything>.nowhere.zill.test` | Doesn't exist: cert-manager keeps trying, and its `Challenge` says why |
| `refused.zill.test` | The authority refuses it, and the `Certificate` says why |

A test changes where a name leads from `dev`, `api` or `e2e`, until the cluster starts again:

```sh
curl -d '{"host":"a.zill.test"}' http://cluster:8055/set-servfail     # leads nowhere; clear-servfail puts it right
curl -d '{"host":"a.zill.test","addresses":["192.0.2.1"]}' http://cluster:8055/add-a   # leads elsewhere; clear-a
```

HTTPS answers on `cluster:443`, by server name. Each start of the cluster makes a new authority: certificates it issued before stay, but no longer match its root, which is at `https://acme.acme.svc.cluster.local:15000/roots/0` for pods.

**The test server's release** is Ubuntu 24.04 by default. To make it 26.04, set `ZILL_TESTSERVER_UBUNTU=resolute-20261123` in `.env` (see `.env.example`) and rebuild; remove the line and rebuild to go back. Each release is a dated tag of the `ubuntu` image. The installer test, `infra/docker/installer-test.sh`, follows the same choice.

```sh
dc up -d --build --wait testserver          # after changing ZILL_TESTSERVER_UBUNTU; resets the test server
```

**On the host:** the dashboard is at `http://localhost:3000` and the API at `http://localhost:3001` (in production only the dashboard is published; it forwards `/api`). Set `ZILL_WEB_PORT` and `ZILL_API_PORT` in `.env` (see `.env.example`) to change them, for example to run two checkouts at once. Postgres, Redis and the test server publish no ports.

## Working rules

- **One task, one branch, one worktree.** Branch names: `<area>/T-NNN-<slug>`. Worktrees live in `../zill-worktrees/`.
- **The owner merges.** You stop when the task is done. You never merge into `main`, and nothing counts as done for other agents until it is on `main`.
- **Commits** are small, with a message saying what changed and why. Start the subject with the task id: `T-002: add health endpoint`.
- **Verify before claiming.** Run every acceptance criterion and read the output. Report failures as failures.
- **Finish first, then test once (the owner's rule).** Build everything the task asks for before running its slow checks. While you work, run only fast ones: lint, `tsc`, and the unit tests of what you just changed. Run browser projects, deploy specs and full suites once, when the work is complete. If something fails, fix it and rerun only what failed. Never run a suite after each small change.
- **Decisions are the owner's.** Settled ones are in [docs/decisions/0001-foundations.md](docs/decisions/0001-foundations.md); do not reopen them. For anything in [docs/decisions/open.md](docs/decisions/open.md), use its default and note it. For anything not covered, stop and ask.
- **Keep it small.** Build what the task asks. No speculative abstractions, no scaffolding for later.
- **Words matter.** Use the terms from [docs/architecture/domain-model.md](docs/architecture/domain-model.md) in code, API paths and UI.

## Security rules

These hold in every area and are never simplified away.

- Secrets (server SSH keys, deploy keys, storage credentials, webhook secrets) are encrypted at rest, with a key from the environment.
- Secrets never appear in logs, error messages, job payloads or command-line arguments.
- SSH host keys are recorded when a server is added and verified on every connection.
- Webhooks are verified before they create anything.
- The web shell runs as the instance's own Linux user, never as root or the management user.
- Every query is scoped to the current user's team.
- No secret, key or `.env` file is ever committed.

## Platform

The platform area owns everything at the root that no app owns: `package.json`, `pnpm-workspace.yaml`, `.gitignore`, `.editorconfig`, `.env.example`, `compose.dev.yml`, `compose.prod.yml`, `infra/docker/`, `infra/helm/`, `scripts/`, and CI once a remote exists (open decision 13).

- `compose.dev.yml` serves development. Postgres and Redis publish no host ports. App ports come from environment variables, so two checkouts can run at once.
- `compose.prod.yml` installs the control plane. Containers run as non-root users. The API image contains Ansible, an SSH client, rclone and the playbooks.
- **Prebuilt images** ([decision 0014](docs/decisions/0014-prebuilt-images.md)): a pushed tag `vX.Y.Z` runs `.github/workflows/release-images.yml`, which builds the images for amd64 and arm64 and pushes them to Docker Hub as `herawais/zillsh-api`, `herawais/zillsh-web` and `herawais/zillsh-odoo`, tagged `X.Y.Z` and `latest`. `install.sh` pulls a release's first two, and builds them when that fails; any other code builds as `local`. Tests never use Docker Hub: the installer test has its own registry.
- `install.sh` installs the control plane on Ubuntu 24.04 or 26.04, in one of two modes, chosen once ([decision 0005](docs/decisions/0005-install-without-docker.md)):
  - `--mode docker`, the default, runs `compose.prod.yml`.
  - `--mode native` runs the systemd units `zillsh-api` and `zillsh-web` as the user `zillsh`, with the settings in `/etc/zillsh/zillsh.env`. Its tools are pinned in `install.sh` to Docker mode's versions.
  - Its flags are in `--help` and the README's Install section. Native mode adds `--database-url`, a PostgreSQL of the operator's own instead of the installer's cluster on 127.0.0.1:5433, and refuses `--proxy caddy`.
  - `infra/docker/installer-test.sh` tests both modes.
- **The Helm chart** ([decision 0016](docs/decisions/0016-kubernetes.md)), `infra/helm/zillsh/`, installs the control plane on Kubernetes; its guide is [docs/kubernetes.md](docs/kubernetes.md). It mirrors `compose.prod.yml`: change the settings and the Postgres and Redis versions in both. `release-images.yml` packages it with the release's version and pushes it to `oci://registry-1.docker.io/herawais/zillsh`.
  - `infra/docker/chart-test.sh` tests it on k3s, with images from a registry of its own, in about 10 minutes; `chart-test.sh render` runs only `helm lint` and `helm template`, in seconds.
  - `helm`, `kubectl` and k3s run only in containers (the profiles `chart-test` and `cluster` of `compose.dev.yml`), never on the host, and never with the host's kubeconfig.
  - With `instances.enabled`, it gives the API a Role in the instances' namespace ([decision 0017](docs/decisions/0017-instances-in-a-cluster.md)), and `infra/helm/instances-postgres.yaml` is the Postgres its guide has operators apply. The chart also runs the instances' mail catcher, Mailpit, there: its version is the Ansible role `mailcatcher`'s, so change both together. The `cluster` service (`infra/docker/cluster/`) applies all of it, so a right the engine lacks shows in development. Its cert-manager and authority are its own: the chart and Zillsh never install them. Its k3s and Helm versions are pinned in `infra/docker/cluster.Dockerfile` as in `compose.dev.yml`, and k3s's images in `infra/docker/k3s-images.txt`: change them together.
- **The runtime image** ([decision 0017](docs/decisions/0017-instances-in-a-cluster.md)), `infra/docker/odoo.Dockerfile` and `infra/docker/odoo/`, is what an instance's pods run in a cluster. Its contract is [runtime-image.md](docs/architecture/runtime-image.md). `infra/docker/odoo-test.sh` tests it, in about 6 minutes; `odoo-test.sh amd64` builds the amd64 one and starts its programs. It takes files from the Ansible roles `odoo_deps`, `odoo_instance` and `backup`, and pins some of their versions again.
- **One version:** the root `package.json`'s `version` is Zillsh's; the apps' follow it. `scripts/build-info.mjs` writes each app's `build-info.json` (git-ignored) with it, the commit (`ZILL_COMMIT`), the build date and the licenses of the packages it ships, for the About page: in both images, in a native install's build, and with no commit or date when `next dev` and `nest start --watch` start.
- The `testserver` service is an Ubuntu container with systemd and SSH. It stands in for a managed server during development and is never part of production. So does `cloudserver`, on its image, for a server created at a fake provider.
- Pin tool versions (Node, pnpm, Ansible, base images). Update them in a task of their own, not on the side.

## Map

| Path | What |
|---|---|
| [README.md](README.md) | What Zillsh is, for humans |
| [docs/roadmap.md](docs/roadmap.md) | Milestones M0 to M6 |
| [docs/architecture/overview.md](docs/architecture/overview.md) | Components, flows, security rules |
| [docs/architecture/domain-model.md](docs/architecture/domain-model.md) | Terms and entities |
| [docs/architecture/server-layout.md](docs/architecture/server-layout.md) | What a managed server looks like |
| [docs/architecture/cluster-layout.md](docs/architecture/cluster-layout.md) | What an instance looks like in a cluster |
| [docs/architecture/playbook-contract.md](docs/architecture/playbook-contract.md) | How the engine calls playbooks |
| [docs/architecture/runtime-image.md](docs/architecture/runtime-image.md) | What an instance's pods run in a cluster |
| [docs/kubernetes.md](docs/kubernetes.md) | Installing Zillsh on Kubernetes |
| [docs/decisions/](docs/decisions/README.md) | Decided and open decisions |
| [docs/tasks/](docs/tasks/README.md) | The backlog and the task protocol |
