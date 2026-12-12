# Zillsh

**The open-source odoo.sh alternative.** Run Odoo on your own servers: create instances, attach your git repositories, push to deploy.

From an Odoo developer, for Odoo developers and teams. MIT licensed.

> **Status: early.** Everything below works and is tested end to end against disposable Ubuntu servers, but Zillsh hasn't run real production yet. Try it on a spare server, and [open an issue](https://github.com/herawais/zillsh/issues) for anything that breaks.

## Why

Zillsh started as my own tooling for deploying and managing Odoo instances across several clients, back when odoo.sh was the only real option. Hosted alternatives exist now, but none of them is open source. Zillsh is that tooling grown into a full product, for Odoo developers, agencies and companies who want a hosted-Odoo workflow on servers they control.

## What it does

**Instances**

- Create an Odoo instance, 16.0 to 19.0, on any of your servers. It starts with a ready database, in the language and country you choose, with or without demo data, and shows its admin login once.
- Give it a domain of its own, or let it take `<name>.<your base domain>`, with certificates from Let's Encrypt.
- A **Production** switch: production instances send mail and are backed up daily, and the others catch their mail.
- Copy one instance's database into another, neutralized. Staging is just another instance.

**Repositories and updates**

- Attach as many git repositories as an instance needs. Drag them into order: that order is the addons path. Zillsh warns when a module is in more than one.
- Private repositories over SSH, each with a deploy key of its own; public ones over HTTPS.
- Enterprise attaches like any repository, with your own access to `odoo/enterprise`, and its branch follows the instance's version. Zillsh never hosts Enterprise code.
- **Update on push** with a GitHub webhook, or **Update now**. You choose the module upgrades: none, a list, or all. Every update keeps its commits and its log.

**Configuration**

- Edit `odoo.conf` and `requirements.txt` as files. The lines Zillsh manages are locked. You see a side-by-side diff before you apply, and every applied version is kept, with one-click restore.

**Operations**

- Scheduled backups to S3-compatible storage, with restore and download.
- The live Odoo log, a web shell that runs as the instance's own Linux user, and a mail catcher.
- CPU, memory and disk for each server and instance, with alerts in the dashboard, to Slack, or as signed JSON webhooks.
- Teams with three roles: owner, admin and developer.
- A compact dashboard that updates live, with a ⌘K command menu.

## How it works

- **The control plane:** a NestJS API and a Next.js dashboard, with PostgreSQL and a Redis queue. It runs in Docker, or natively as systemd services.
- **Your servers:** plain Ubuntu 24.04 or 26.04 machines. Zillsh configures them over SSH with Ansible and installs no agent. A server's host key is recorded when it is added, and checked on every connection.
- **Odoo runs natively, with no containers.** Each instance has its own Linux user, systemd service, Python environment, PostgreSQL database and Nginx site. The official Odoo source is shared per version on each server, read-only.
- **Secrets** (SSH keys, deploy keys, storage credentials, webhook secrets) are encrypted at rest.

Details: [architecture overview](docs/architecture/overview.md) and [what a managed server looks like](docs/architecture/server-layout.md).

## Install

On a fresh Ubuntu 24.04 or 26.04 server:

```sh
curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash
```

It asks a few questions: with Docker or without, a domain for HTTPS, and whether this server may run Odoo instances too. Then it starts Zillsh and prints a one-time link that creates the first account. Odoo itself runs on the servers you add in the dashboard, which can include this one.

<details>
<summary><b>The installer's questions and flags</b></summary>

It clones Zillsh into `/opt/zillsh`, then asks:

1. **How to install:** with Docker (the default), or without Docker, as systemd services built on the server ([decision 0005](docs/decisions/0005-install-without-docker.md)). The mode is chosen once. See "Without Docker" below.
   - **Without Docker, the database:** the installer's PostgreSQL (the default), or your own, by URL.
2. **A domain** that points to the server, for HTTPS. Leave it empty to use `http://<server address>:3000`.
   - **Without a domain, the address** people use to reach the server. The default is the server's own address. If that is private, as on AWS EC2 and most clouds, the default is the public address that `https://checkip.amazonaws.com` sees. That lookup is the installer's only request outside the install.
3. **With a domain, the proxy:** Nginx on the server with Let's Encrypt through certbot (the default), or Caddy in Docker with automatic HTTPS. Without Docker, it is always Nginx.
4. **With Nginx, an email** for Let's Encrypt (optional). Caddy doesn't ask for one.
5. **Whether a team may add this server in the dashboard** ("This server", yes by default), so its Odoo instances run on the same machine as Zillsh. See "This server" below.
6. **A summary,** to confirm.

With Docker, it installs Docker from Docker's apt repository if it is missing, and writes the generated secrets and your answers to `/opt/zillsh/.env`, readable by root only. Without Docker, they go to `/etc/zillsh/zillsh.env`. Then it starts Zillsh and prints a one-time link that creates the first account, valid for 24 hours.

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
| `--repo <git URL>`, `--ref <branch or tag>` | Where the code comes from: `https://github.com/herawais/zillsh.git` and `main` by default |

```sh
curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh \
  | sudo bash -s -- --yes --domain zill.example.com --proxy nginx --email you@example.com
```

- **Without a domain,** the dashboard listens on all interfaces at port 3000, and the setup link travels over plain HTTP: open it on a network you trust.
- **On a cloud server,** let the cloud's firewall allow TCP port 3000 (on AWS, the instance's security group), or 80 and 443 with a domain. A public address that isn't static (on AWS, use an Elastic IP) may change when the server stops and starts; run the installer again with `--address` then.
- **With a domain,** the dashboard stays on 127.0.0.1 behind the proxy. If Let's Encrypt cannot issue a certificate yet, because the domain does not point to the server, the install still finishes over `http://<domain>`. Run the installer again once DNS is right.
- **Running the installer again** upgrades Zillsh in place, in the mode the first run chose: it fetches `--ref`, rebuilds and restarts, and keeps the settings file (`.env`, or `/etc/zillsh/zillsh.env` without Docker), your answers and the data. Before the first account exists, it also prints a fresh setup link and voids the old one.
- **Changing settings later:** run the installer again with `--domain`, `--proxy`, `--email`, `--address`, `--this-server` or `--no-this-server`. Interactively, it shows the saved settings and asks "Change them? [y/N]". A change keeps the secrets in the settings file and the data, and moves Zillsh to the new proxy. Leaving Caddy removes its container. Leaving Nginx removes the `zillsh` site; Nginx stays installed, and stops if it serves nothing else. Going back from a domain to a bare address isn't supported.
- **Back up `ZILL_SECRET_KEY`** from `/opt/zillsh/.env`, or `/etc/zillsh/zillsh.env` without Docker. The installer's log is `/var/log/zillsh-install.log`.

</details>

<details>
<summary><b>Without Docker</b></summary>

Zillsh then runs as two systemd units on the server, under a system user `zillsh`, with no Docker ([decision 0005](docs/decisions/0005-install-without-docker.md)).

- **Requirements:** Ubuntu 24.04 or 26.04, on x86_64 or arm64, with about 2 GB of memory, since Zillsh is built on the server. Below that, the installer warns, and with a terminal asks before it goes on. Ports 3000 and 3001 must be free, and 5433 with the installer's PostgreSQL.
- **What it installs,** each at the version Docker mode runs:
  - Node 26.14.0 from nodejs.org and pnpm, in `/usr/local/lib/zillsh`
  - ansible-core 2.22.1 in a venv there, on CPython 3.13 that uv installs
  - Redis 8 from packages.redis.io
  - with the installer's database, PostgreSQL 18 from apt.postgresql.org

  The installer checks every download it makes outside apt against the SHA-256 its project publishes.
- **Zillsh's database,** by default, is the installer's: a PostgreSQL 18 cluster `zillsh` on 127.0.0.1:5433, with a generated password. For your own, give `--database-url`, or choose it at the question, which reads the URL without showing it. The role in the URL must own the database. The installer logs in with the URL before it changes anything, and stores it only in `/etc/zillsh/zillsh.env`.
- **Redis** keeps an append-only file and never evicts a queued job, as in Docker mode. Since every user on the server can reach 127.0.0.1, it also takes a password, generated by the installer. A Redis already installed from Ubuntu's own packages (7.x) stays as it is, with these settings added: the installer doesn't upgrade it to 8.
- **The layout:**
  - the code in `/opt/zillsh`, owned by `zillsh` and built there with pnpm's lockfile frozen
  - the settings and secrets in `/etc/zillsh/zillsh.env`, readable by root and the `zillsh` group only
  - the `zillsh` user's home in `/var/lib/zillsh`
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
# In .env, set POSTGRES_PASSWORD (openssl rand -hex 32), ZILL_SECRET_KEY (openssl rand -base64 32)
# and ZILL_PUBLIC_URL, the address people and git providers use to reach Zillsh
docker compose -f compose.prod.yml up -d --build --wait
docker compose -f compose.prod.yml exec api node dist/cli.js setup-token
```

The last command prints the link that creates the first account, `<ZILL_PUBLIC_URL>/setup?token=…`. The link works once, for 24 hours, and running the command again replaces it. Without a valid link, `/setup` refuses.

The dashboard listens on `http://127.0.0.1:3000` and also serves the API under `/api`. Change the port with `ZILL_WEB_PORT` in `.env`.

- **Back up `ZILL_SECRET_KEY`.** It encrypts the SSH keys Zillsh stores for your servers. Without it, Zillsh cannot reach them.
- **HTTPS:** the port serves plain HTTP on localhost only. Put your own reverse proxy with TLS in front of it, or use the installer's Nginx or Caddy. Sign-in cookies are marked secure when `ZILL_PUBLIC_URL` starts with `https://`. `ZILL_WEB_BIND` in `.env` changes the address the port listens on.
- **Upgrades:** pull the new code and run the same `up` command. Database migrations run when the API starts.
- **Data:** Zillsh's database and queue live in the Docker volumes `zill-prod_postgres` and `zill-prod_redis`. Back them up.
- **Stop:** `docker compose -f compose.prod.yml down`. Your data stays in the volumes.

</details>

## Roadmap

Next up: several domains per instance with certificate status and a DNS check, a Database tab and logging in to Odoo as any user, a searchable log viewer, and a choice of backup storage per instance. See the [roadmap](docs/roadmap.md) for the plan and the known gaps.

## Contributing

Issues and pull requests are welcome. Development runs entirely in Docker Compose, so nothing is installed on your machine:

```sh
git clone https://github.com/herawais/zillsh.git && cd zillsh
docker compose -f compose.dev.yml run --rm dev pnpm install
docker compose -f compose.dev.yml up -d api web testserver
```

The dashboard is then at `http://localhost:3000`, and `testserver`, a disposable Ubuntu container with systemd and SSH, stands in for a server to manage.

- [AGENTS.md](AGENTS.md): how the repository is organised, and the rules every contributor follows, human or AI
- [docs/tasks/](docs/tasks/README.md): the backlog
- [docs/decisions/](docs/decisions/README.md): what has been decided, and what is still open

## License

[MIT](LICENSE)
