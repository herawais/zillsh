<p align="center">
  <img src="docs/assets/logo.svg" width="88" height="88" alt="Zillsh">
</p>

<h1 align="center">Zillsh</h1>

<p align="center">
  <b>The open-source odoo.sh alternative.</b><br>
  Run Odoo on your own servers: create an instance, attach your git repositories, push to deploy.
</p>

<p align="center">
  <a href="CHANGELOG.md"><img src="https://img.shields.io/github/v/tag/herawais/zillsh?sort=semver&label=release&color=13704c" alt="Latest release"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-13704c" alt="MIT license"></a>
  <img src="https://img.shields.io/badge/Odoo-16.0%20to%2019.0-714B67" alt="Odoo 16.0 to 19.0">
  <img src="https://img.shields.io/badge/Ubuntu-24.04%20%7C%2026.04-E95420" alt="Ubuntu 24.04 and 26.04">
</p>

<p align="center">
  <a href="#quick-start">Quick start</a> ·
  <a href="#what-it-does">What it does</a> ·
  <a href="#how-it-works">How it works</a> ·
  <a href="#install">Install</a> ·
  <a href="#releases">Releases</a> ·
  <a href="#roadmap">Roadmap</a> ·
  <a href="#contributing">Contributing</a>
</p>

---

From an Odoo developer, for Odoo developers and teams. MIT licensed.

> [!NOTE]
> **Status: early.** Everything below works and is tested end to end against disposable Ubuntu servers, but Zillsh hasn't run real production yet. Try it on a spare server, and [open an issue](https://github.com/herawais/zillsh/issues) for anything that breaks.

## Quick start

On a fresh Ubuntu 24.04 or 26.04 server, x86_64 or arm64:

```sh
curl -fsSL https://zill.sh/install.sh | sudo bash
```

The installer asks a few questions: with Docker or without, a domain for HTTPS, and whether this server may run Odoo instances too. Then it starts Zillsh and prints a one-time link that creates the first account.

From there, in the dashboard:

1. **Add a server:** this one, any Ubuntu server you reach over SSH, or a new one on Hetzner Cloud or DigitalOcean.
2. **Create an instance:** pick the Odoo version, a name and a domain. It comes up with a ready database.
3. **Attach your repositories** and turn on **Update on push**.

Every question, flag and install mode is under [Install](#install). Zillsh also installs on Kubernetes, with a Helm chart: see [the guide](docs/kubernetes.md).

## Why

Zillsh started as my own tooling for deploying and managing Odoo instances across several clients, back when odoo.sh was the only real option. Hosted alternatives exist now, but none of them is open source. Zillsh is that tooling grown into a full product, for Odoo developers, agencies and companies who want a hosted-Odoo workflow on servers they control.

- **Your servers, your data.** Any Ubuntu 24.04 or 26.04 machine, at any provider or in your own rack.
- **Community or Enterprise.** Enterprise attaches with your own access. Zillsh never hosts its code.
- **No agent and no containers on your servers.** Zillsh works over SSH, and Odoo runs natively under systemd.
- **Open source,** under the MIT license.

## What it does

**Instances**

- Create an Odoo instance, 16.0 to 19.0, on any of your servers. It starts with a ready database, in the language and country you choose, with or without demo data, and shows its admin login once.
- A **Production** switch: production instances send mail and are backed up daily, and the others catch their mail.
- Copy one instance's database into another, neutralized. Staging is just another instance.
- Start a new instance from any backup, even one of a removed instance, with the Odoo version, code and settings the backup was made with.
- **Log in as…** lets owners and admins open an instance's Odoo as any of its users, through a link that works once. Each login is recorded.
- Stop and Start, and removal that asks what to keep.

**Domains and certificates**

- An instance takes `<name>.<your base domain>`, or domains of its own, as many as it needs.
- Each domain has a Let's Encrypt certificate, with its status and renewal, and a DNS check.
- Domains behind Cloudflare's proxy get their certificates through Cloudflare's DNS.

**Repositories and updates**

- Attach as many git repositories as an instance needs. Drag them into order: that order is the addons path. Zillsh warns when a module is in more than one.
- Private repositories over SSH, each with a deploy key of its own; public ones over HTTPS.
- Private Git submodules, nested ones too, each read with a key of its own.
- Enterprise attaches like any repository, with your own access to `odoo/enterprise`, and its branch follows the instance's version.
- **Update on push** with a GitHub webhook, or **Update now**. You choose the module upgrades: none, a list, or all.
- **History** lists an instance's updates, backups and restores together, each with its log, and an update with its commits.

**Configuration**

- Edit `odoo.conf` and `requirements.txt` as files. The lines Zillsh manages are locked. You see a side-by-side diff before you apply, and every applied version is kept, with one-click restore.

**Servers**

- Add any Ubuntu 24.04 or 26.04 server over SSH. Zillsh sets it up, and checks its host key on every connection.
- Create a server on Hetzner Cloud or DigitalOcean from the dashboard: pick a region and a size. It comes behind a firewall that lets in only SSH, HTTP and HTTPS.
- On a single VPS, run Odoo on the machine Zillsh runs on.

**Backups**

- Scheduled backups, and **Back up now** with the filestore or the database only.
- Restore in place, or download in the format Odoo's own database manager uses, so a backup is never locked into Zillsh.
- Several storages per team: S3-compatible, SFTP, or a folder on one of your servers. Each instance backs up to the one it chooses.

**Developer tools**

- A web shell that runs as the instance's own Linux user.
- A log viewer with search and levels, and every run's log, live.
- A mail catcher for the instances that aren't production.
- A Database tab with sizes and connection details.

**Monitoring and alerts**

- CPU, memory and disk for each server and instance.
- Alerts in the dashboard, to Slack, or as signed JSON webhooks. Each destination chooses its events.

**Teams and the dashboard**

- Teams with three roles: owner, admin and developer, joined by invite link.
- A compact dashboard that updates live, light or dark, with a ⌘K command menu.
- Zillsh updates itself to a new release from the dashboard, and backs up its own database first. On Kubernetes, `helm upgrade` does it, and the dashboard shows the command.

## How it works

```mermaid
flowchart LR
    team(["You and your team"]) -->|browser| web
    git(["GitHub"]) -->|push webhook| web

    subgraph cp["Zillsh control plane"]
        web["Dashboard (Next.js)"] --> api["API (NestJS)"]
        api --- pg[("PostgreSQL")]
        api --- redis[("Redis queue")]
    end

    api ==>|"SSH and Ansible, no agent"| server

    subgraph server["Each of your Ubuntu servers"]
        nginx["Nginx and Let's Encrypt"] --> odoo1["Odoo instance: its own Linux user, systemd service and Python environment"]
        nginx --> odoo2["Odoo instance"]
        odoo1 --- db[("PostgreSQL")]
        odoo2 --- db
    end
```

- **The control plane:** a NestJS API and a Next.js dashboard, with PostgreSQL and a Redis queue. It runs in Docker, natively as systemd services, or on Kubernetes.
- **Your servers:** plain Ubuntu 24.04 or 26.04 machines. Zillsh configures them over SSH with Ansible and installs no agent. A server's host key is recorded when it is added, and checked on every connection.
- **Odoo runs natively on your servers, with no containers,** wherever Zillsh itself runs. Each instance has its own Linux user, systemd service, Python environment, PostgreSQL database and Nginx site. The official Odoo source is shared per version on each server, read-only.
- **Secrets** (SSH keys, deploy keys, storage credentials, API tokens, webhook secrets) are encrypted at rest.

Details: [architecture overview](docs/architecture/overview.md) and [what a managed server looks like](docs/architecture/server-layout.md).

## Install

```sh
curl -fsSL https://zill.sh/install.sh | sudo bash
```

`zill.sh/install.sh` redirects to [`install.sh`](install.sh) on this repository's `main` branch. That one only finds the latest [release](#releases), the newest tag `vX.Y.Z`, and runs that release's own installer, so the installer and the code always match.

Odoo itself runs on the servers you add in the dashboard, which can include this one.

**On Kubernetes,** a Helm chart installs Zillsh on your cluster: see [Zillsh on Kubernetes](docs/kubernetes.md).

| | With Docker (the default) | Without Docker |
|---|---|---|
| **Zillsh runs as** | containers from `compose.prod.yml` | the systemd units `zillsh-api` and `zillsh-web` |
| **A release's code** | prebuilt images for amd64 and arm64 | built on the server, which needs about 2 GB of memory |
| **Settings and secrets** | `/opt/zillsh/.env` | `/etc/zillsh/zillsh.env` |
| **HTTPS, with a domain** | Nginx with certbot, or Caddy | Nginx with certbot |

The rest is reference. Open what you need.

<details>
<summary><b>The installer's questions and flags</b></summary>

It finds the latest release, by version: `v0.10.0` comes after `v0.9.0`. Until the first release, it installs `main`, and says so. `--ref` installs a branch or tag of your choice instead. The installer of that release, or of that ref, then does the install: it clones Zillsh into `/opt/zillsh`, and asks:

1. **How to install:** with Docker (the default), or without Docker, as systemd services built on the server ([decision 0005](docs/decisions/0005-install-without-docker.md)). The mode is chosen once. See "Without Docker" below.
   - **Without Docker, the database:** the installer's PostgreSQL (the default), or your own, by URL.
2. **A domain** that points to the server, for HTTPS. Leave it empty to use `http://<server address>:3000`.
   - **Without a domain, the address** people use to reach the server. The default is the server's own address. If that is private, as on AWS EC2 and most clouds, the default is the public address that `https://checkip.amazonaws.com` sees. That lookup is the installer's only request outside the install.
3. **With a domain, the proxy:** Nginx on the server with Let's Encrypt through certbot (the default), or Caddy in Docker with automatic HTTPS. Without Docker, it is always Nginx.
4. **With Nginx, an email** for Let's Encrypt (optional). Caddy doesn't ask for one.
5. **Whether a team may add this server in the dashboard** ("This server", yes by default), so its Odoo instances run on the same machine as Zillsh. See "This server" below.
6. **A summary,** to confirm.

With Docker, it installs Docker from Docker's apt repository if it is missing, and writes the generated secrets and your answers to `/opt/zillsh/.env`, readable by root only. Without Docker, they go to `/etc/zillsh/zillsh.env`. Then it starts Zillsh and prints a one-time link that creates the first account, valid for 24 hours.

With Docker, a release's images are prebuilt ([decision 0014](docs/decisions/0014-prebuilt-images.md)): the installer downloads `herawais/zillsh-api` and `herawais/zillsh-web`, tagged with the release's `X.Y.Z`, from Docker Hub, for amd64 or arm64, so the server compiles nothing. If the download fails, because the release's images aren't pushed yet or the server can't reach Docker Hub, it says so and builds them from the release's code, as it does for a branch. `ZILL_REGISTRY` in `/opt/zillsh/.env` changes where they come from: a registry and account, `docker.io/herawais` by default.

Each question has a flag, for unattended installs. Without a terminal, as in cloud-init, the defaults are used.

| Flag | |
|---|---|
| `--mode docker\|native` | How to install, with Docker or without it. Chosen once: a later run in the other mode is refused |
| `--database-url <URL>` | Without Docker only: your own PostgreSQL, as `postgres://user:password@host:5432/database`. Without it, the installer's |
| `--domain <name>` | The domain; empty for `http://<server address>:3000` |
| `--address <IP or host name>` | Without a domain: the address people use, instead of the detected one. No lookup then |
| `--proxy nginx\|caddy` | With a domain, the proxy. Caddy only with Docker |
| `--email <address>` | With Nginx only: an email for Let's Encrypt (optional). Caddy registers without one |
| `--this-server`, `--no-this-server` | Whether a team may add this server in the dashboard (yes by default) |
| `--yes` | Take the defaults, or on a later run the saved settings, for anything not given, and don't ask |
| `--repo <git URL>`, `--ref <branch or tag>` | Where the code comes from: `https://github.com/herawais/zillsh.git` and its latest release by default. A later run keeps the repository the first one used |

```sh
curl -fsSL https://zill.sh/install.sh \
  | sudo bash -s -- --yes --domain zill.example.com --proxy nginx --email you@example.com
```

- **Without a domain,** the dashboard listens on all interfaces at port 3000, and the setup link travels over plain HTTP: open it on a network you trust.
- **On a cloud server,** let the cloud's firewall allow TCP port 3000 (on AWS, the instance's security group), or 80 and 443 with a domain. A public address that isn't static (on AWS, use an Elastic IP) may change when the server stops and starts; run the installer again with `--address` then.
- **With a domain,** the dashboard stays on 127.0.0.1 behind the proxy. If Let's Encrypt cannot issue a certificate yet, because the domain does not point to the server, the install still finishes over `http://<domain>`. Run the installer again once DNS is right.
- **Running the installer again** upgrades Zillsh in place, in the mode the first run chose: it fetches the latest release, or `--ref`, downloads or builds its images (without Docker, builds its code), restarts, and keeps the settings file (`.env`, or `/etc/zillsh/zillsh.env` without Docker), your answers and the data. Before the first account exists, it also prints a fresh setup link and voids the old one.
- **A failed download or build changes nothing that runs.** With Docker, the new images are downloaded or built before any container is replaced: an image counts only once it is all there, and after a failed build `/opt/zillsh` goes back to the running code. Without Docker, the new code is built beside the running one, in `/opt/zillsh.new`, and takes its place only once it is built.
- **What is installed** is in the settings file, as `ZILL_REF`: a release's tag, or the branch or tag `--ref` named. `sudo bash install.sh --help` shows it too.
- **Changing settings later:** run the installer again with `--domain`, `--proxy`, `--email`, `--address`, `--this-server` or `--no-this-server`. Interactively, it shows the saved settings and asks "Change them? [y/N]". A change keeps the secrets in the settings file and the data, and moves Zillsh to the new proxy. Leaving Caddy removes its container. Leaving Nginx removes the `zillsh` site; Nginx stays installed, and stops if it serves nothing else. Going back from a domain to a bare address isn't supported.
- **Back up `ZILL_SECRET_KEY`** from `/opt/zillsh/.env`, or `/etc/zillsh/zillsh.env` without Docker. The installer's log is `/var/log/zillsh-install.log`.

</details>

<details>
<summary><b>Updates</b></summary>

Zillsh updates to a newer release in two ways: run the installer again, or ask from the dashboard, which a small updater on the server carries out ([decision 0012](docs/decisions/0012-owner-batch-2026-12-14.md)). The updater runs as root, and nothing web-facing does: no container gets Docker's socket.

- **How the dashboard asks:** the API writes `request.json` in `/var/lib/zillsh/update/`. That folder is root's and the `zillsh` group's, mode 0770. Without Docker the API runs as `zillsh`; with Docker its container joins that group and has the folder at the same path.
- **What starts the updater:** the systemd unit `zillsh-update.path` watches for `request.json` and starts `zillsh-update.service`, which runs `/usr/local/lib/zillsh/update` as root. That is a copy of the installed release's installer, which the installer puts there on every run.
- **What it trusts:** only the version in the request. It must have the form `vX.Y.Z`, be a tag of the install's repository (`ZILL_REPO_URL` in the settings file) and be newer than what runs. The request is deleted before anything else, so one request is one update.
- **What it does:**
  1. backs up Zillsh's database with `pg_dump` to `/var/lib/zillsh/backups/zillsh-<from>-<time>.dump`, readable by root only
  2. runs that release's installer as a later run, with `--ref` and the saved settings
  3. checks the API's `/health`
- **How it went** is in `/var/lib/zillsh/update/status.json`, which the dashboard reads: `running`, then `succeeded` or `failed`, with a one-line message and never a secret. A request that isn't a newer release fails, and changes nothing. A failed build leaves the running version running. A failure after the new version started says which backup to restore: migrations only go forward. The details are in `/var/log/zillsh-install.log`, and `journalctl -u zillsh-update`.

</details>

<details>
<summary><b>Without Docker</b></summary>

Zillsh then runs as two systemd units on the server, under a system user `zillsh`, with no Docker ([decision 0005](docs/decisions/0005-install-without-docker.md)).

- **Requirements:** Ubuntu 24.04 or 26.04, on x86_64 or arm64, with about 2 GB of memory, since Zillsh is built on the server. Below that, the installer warns, and with a terminal asks before it goes on. Ports 3000 and 3001 must be free, and 5433 with the installer's PostgreSQL.
- **What it installs,** each at the version Docker mode runs:
  - Node 26.14.0 from nodejs.org and pnpm, in `/usr/local/lib/zillsh`
  - ansible-core 2.22.1 in a venv there, on CPython 3.13 that uv installs
  - rclone 1.76.0 from its GitHub release, there too: the version the servers use for backups
  - Redis 8 from packages.redis.io
  - with the installer's database, PostgreSQL 18 from apt.postgresql.org; with your own, only PostgreSQL 18's client from there, for the updater's backups

  The installer checks every download it makes outside apt against the SHA-256 its project publishes.
- **Zillsh's database,** by default, is the installer's: a PostgreSQL 18 cluster `zillsh` on 127.0.0.1:5433, with a generated password. For your own, give `--database-url`, or choose it at the question, which reads the URL without showing it. The role in the URL must own the database. The installer logs in with the URL before it changes anything, and stores it only in `/etc/zillsh/zillsh.env`.
- **Redis** keeps an append-only file and never evicts a queued job, as in Docker mode. Since every user on the server can reach 127.0.0.1, it also takes a password, generated by the installer. A Redis already installed from Ubuntu's own packages (7.x) stays as it is, with these settings added: the installer doesn't upgrade it to 8.
- **The layout:**
  - the code in `/opt/zillsh`, owned by `zillsh` and built there with pnpm's lockfile frozen
  - the settings and secrets in `/etc/zillsh/zillsh.env`, readable by root and the `zillsh` group only
  - the `zillsh` user's home in `/var/lib/zillsh`: root's, writable by the `zillsh` group with the sticky bit, so `zillsh` keeps its own files there but can't touch the updater's folders, `update` and `backups`
- **The units:**
  - `zillsh-api` applies pending migrations, then serves the API on 127.0.0.1:3001.
  - `zillsh-web` serves the dashboard on port 3000, bound as in Docker mode, and forwards `/api` to the API.

  Both restart on failure and start at boot. See them with `systemctl status zillsh-api zillsh-web` and `journalctl -u zillsh-api`.
- **The mode is chosen once.** A later run that asks for the other mode is refused before it changes anything: the installer doesn't switch modes. To switch, back up Zillsh's data and install it afresh.
- **Back up** `ZILL_SECRET_KEY` and Zillsh's database: the cluster `zillsh` (`sudo -u postgres pg_dump -p 5433 zill`), or your own.

</details>

<details>
<summary><b>This server: run Odoo where Zillsh runs</b></summary>

On a single VPS, Zillsh can manage the machine it runs on. In the dashboard, **Add server** then offers **This server (where Zillsh runs)**: give it a name and its bootstrap starts. There's no address to type, no key to copy and no fingerprint to compare.

- **What the installer does:** it asks Zillsh's API for a new SSH key, which the API stores only encrypted, along with this server's own host key (`/etc/ssh/ssh_host_ed25519_key.pub`), which it trusts. The installer adds the public key to root's `authorized_keys` with `from="<subnet>"`, so it works only from Zillsh's Docker network. That subnet is pinned in `compose.prod.yml` as `172.30.86.0/24`; set `ZILL_SUBNET` in `.env` if it clashes with a network the server reaches, then run the installer again. Without Docker, the key has `from="127.0.0.1,::1"`, and Zillsh connects to 127.0.0.1. Each run replaces the key, and `--no-this-server` removes it.
- **One team at a time** manages this server. Others see it's taken. Deleting the server frees it.
- **Only the account that set Zillsh up adds it,** to a team it is an owner or admin of. No other account is offered it, whatever its role.
- **Not with Caddy:** Caddy holds ports 80 and 443, which the Odoo sites' Nginx needs. Run the installer again with `--proxy nginx --this-server` to switch.
- **Root must be able to log in with a key.** If `sshd -T` shows `permitrootlogin no`, the installer leaves the option off and says why. Zillsh never changes a server's SSH settings.
- **The trade-off:** an Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers. For production with several servers, run Zillsh on a machine of its own.
- Bootstrap then sets up the machine as any managed server: native Postgres on port 5432 and Nginx on 80 and 443, beside Zillsh's containers, which publish only the dashboard's port 3000. Without Docker, Zillsh's own PostgreSQL stays on 127.0.0.1:5433, and the bootstrap installs the PostgreSQL that Ubuntu's `postgresql` package names, as on any server. Zillsh stays in `/opt/zillsh`; the managed server's files go in `/opt/zill`.

</details>

<details>
<summary><b>Install by hand, with Docker Compose</b></summary>

```sh
git clone https://github.com/herawais/zillsh.git && cd zillsh
cp .env.example .env
# In .env, set POSTGRES_PASSWORD and REDIS_PASSWORD (openssl rand -hex 32 each), ZILL_SECRET_KEY (openssl rand -base64 32)
# and ZILL_PUBLIC_URL, the address people and git providers use to reach Zillsh
# ZILL_COMMIT: the commit the About page shows; it may be left out
ZILL_COMMIT=$(git rev-parse --short HEAD) docker compose -f compose.prod.yml up -d --build --wait
docker compose -f compose.prod.yml exec api node dist/cli.js setup-token
```

The last command prints the link that creates the first account, `<ZILL_PUBLIC_URL>/setup?token=…`. The link works once, for 24 hours, and running the command again replaces it. Without a valid link, `/setup` refuses.

The dashboard listens on `http://127.0.0.1:3000` and also serves the API under `/api`. Change the port with `ZILL_WEB_PORT` in `.env`.

- **Back up `ZILL_SECRET_KEY`.** It encrypts the SSH keys Zillsh stores for your servers. Without it, Zillsh cannot reach them.
- **HTTPS:** the port serves plain HTTP on localhost only. Put your own reverse proxy with TLS in front of it, or use the installer's Nginx or Caddy. A proxy of your own passes the `Host` header on, as both of those do: Zillsh takes changes only from pages of the host it was asked at, or of `ZILL_PUBLIC_URL`'s. Sign-in cookies are marked secure when `ZILL_PUBLIC_URL` starts with `https://`. `ZILL_WEB_BIND` in `.env` changes the address the port listens on.
- **Upgrades:** check out the new release's tag (`git fetch --tags && git checkout vX.Y.Z`) and run the same `up` command. Database migrations run when the API starts. The dashboard's updater needs the installer. A `.env` from before `REDIS_PASSWORD` needs that line first (`openssl rand -hex 32`); the installer adds it by itself.
- **A release's prebuilt images:** on its tag, set `ZILL_IMAGE_TAG=X.Y.Z` in `.env` and leave out `--build`: Compose downloads `herawais/zillsh-api` and `herawais/zillsh-web` from Docker Hub, and builds only if that fails. Without it, the images are built here, tagged `local`.
- **Data:** Zillsh's database and queue live in the Docker volumes `zill-prod_postgres` and `zill-prod_redis`. Back them up.
- **Stop:** `docker compose -f compose.prod.yml down`. Your data stays in the volumes.

</details>

## Releases

A release is a git tag `vX.Y.Z` on `main`, with its notes in [CHANGELOG.md](CHANGELOG.md), and its prebuilt images on Docker Hub ([decision 0014](docs/decisions/0014-prebuilt-images.md)). While Zillsh is in 0.x, a release may break things, and its notes say so.

To move an install to a newer release, run the installer again or ask from the dashboard: see **Updates** under [Install](#install).

<details>
<summary><b>Cutting a release, for maintainers</b></summary>

To cut one, on an up-to-date `main` with a clean tree:

1. Write what it brings under `## [Unreleased]` in `CHANGELOG.md`, and commit that.
2. Run `scripts/release.sh X.Y.Z`. It refuses an existing tag, a number that isn't `X.Y.Z` or doesn't come after the latest release, a tree with changes, and any branch but `main`. It sets the version in `package.json` and the apps', dates the changelog's section, commits `Release vX.Y.Z`, and makes the annotated tag `vX.Y.Z`. It pushes nothing.
3. Push both, as it says: `git push --atomic origin main vX.Y.Z`. New installs then take that release, and existing ones can update to it.

The pushed tag starts the GitHub Actions workflow [`release-images.yml`](.github/workflows/release-images.yml), the repository's only one. It builds the API's image, the dashboard's and the one Odoo instances in a cluster run on, for amd64 and arm64, and pushes them to Docker Hub as `herawais/zillsh-api`, `herawais/zillsh-web` and `herawais/zillsh-odoo`, tagged `X.Y.Z` and `latest`. Then it packages the Helm chart, `infra/helm/zillsh`, with the release's version and pushes it as `oci://registry-1.docker.io/herawais/zillsh`. Until it finishes, installs of the release build its images themselves. See its run under the repository's Actions tab.

**Once, before the first release that pushes images,** the owner:

1. creates the public repositories `zillsh-api`, `zillsh-web`, `zillsh-odoo` and, for the Helm chart, `zillsh` in the Docker Hub account `herawais`
2. creates a Docker Hub access token that can push to them
3. adds two secrets to the GitHub repository's environment `prod` (Settings, then Environments, then `prod`): `DOCKERHUB_USERNAME`, the Docker Hub account the token belongs to, and `DOCKERHUB_TOKEN`, the token

Releases up to v0.13.1 have no images: their installer builds, as it always did. So does a later release's while its images are missing.

</details>

## Roadmap

Next: **the rest of Odoo in a Kubernetes cluster.** On `main`, Zillsh can run instances in the cluster it is installed on, as a [preview](docs/kubernetes.md#odoo-in-the-cluster-preview) that is off by default. They have domains with HTTPS, backups and restores, logs, a web shell, metrics, caught mail and login links. Next come several pods per instance and failover when a node dies ([the design](docs/decisions/0017-instances-in-a-cluster.md)).

Also planned or under discussion: DNS records created for you, more cloud providers, and Debian servers. See the [roadmap](docs/roadmap.md) for the plan and the known gaps.

## Contributing

Issues and pull requests are welcome. Development runs entirely in Docker Compose, so nothing is installed on your machine:

```sh
git clone https://github.com/herawais/zillsh.git && cd zillsh
docker compose -f compose.dev.yml run --rm dev pnpm install
docker compose -f compose.dev.yml up -d api web testserver
```

The dashboard is then at `http://localhost:3000`, and `testserver`, a disposable Ubuntu container with systemd and SSH, stands in for a server to manage.

- [AGENTS.md](AGENTS.md): how the repository is organised, and the rules every contributor follows, human or AI
- [docs/architecture/](docs/architecture/overview.md): the components, the terms and what a managed server looks like
- [docs/api/](docs/api/README.md): the API
- [docs/tasks/](docs/tasks/README.md): the backlog
- [docs/decisions/](docs/decisions/README.md): what has been decided, and what is still open

## License

[MIT](LICENSE). Zillsh is an independent project, not affiliated with Odoo S.A.
