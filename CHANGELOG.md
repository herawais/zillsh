# Changelog

Every notable change to Zillsh, release by release. The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and versions follow [Semantic Versioning](https://semver.org/spec/v2.0.0.html). While Zillsh is in 0.x, a release may break things; its notes say so.

A release is a git tag `vX.Y.Z` on `main`, cut with `scripts/release.sh`: see "Releases" in the [README](README.md#releases).

## [Unreleased]

## [0.18.0] - 2026-12-25

### Added

- **Private Git submodules,** on servers and in the cluster. Under Settings → Submodule keys, an owner or admin adds a key for each private submodule and puts its public part on the submodule's repository. Each attached repository then chooses which of the team's keys its deploys may use: none until you choose. A submodule deploys at the commit its parent pins. Proposed by @onurugur in [issue 5](https://github.com/herawais/zillsh/issues/5).

## [0.17.1] - 2026-12-25

### Fixed

- **Download as an Odoo zip** fails with the reason when the backup's filestore archive was cut short or damaged in its storage. One cut between two files gave a zip without the rest, and no warning.
- **Restoring a backup whose folder is gone** from a server folder or SFTP storage says which files are missing, instead of an error about JSON.

## [0.17.0] - 2026-12-25

### Added

- **Odoo instances in the cluster, a preview (M31):** a Zillsh installed with its Helm chart can run Odoo instances in its own cluster, beside servers. Off by default. Once you have prepared CloudNativePG, Postgres, a shared volume class and an Ingress controller, add "This cluster" under Servers: a check names anything missing. Its instances can be created, updated, configured, restarted, stopped, started and removed, with the domains, backups and tools below. Several pods per instance, and failover, come in a later release. See [the guide](docs/kubernetes.md#odoo-in-the-cluster-preview).
- **Domains, HTTPS and backups in the cluster (M32):** an instance there has up to 20 domains, with redirects, and certificates from your cert-manager. It is backed up by hand and by the schedule, to the same storages as on servers, then restored or copied. A new instance can start from any of the team's backups, a server's too, which is how to move one into the cluster. Off production, restored data are neutralized there.
- **Logs, shell, metrics, mail and login links in the cluster (M33):** an instance there has its live log with search and download, a web shell, CPU and memory (with metrics-server), the sizes of its database and files, and Log in as… (when the shared volume's file locks work). Mail of an instance that isn't Production is caught and shown on its Mail tab. A cluster that stops answering is marked unreachable, with a notification, as a server is.
- **An image for Odoo,** `herawais/zillsh-odoo`, which those instances run on.

### Changed

- **A certificate's error** on the Domains tab opens in full, on phones too.
- **Check DNS** accepts internal addresses, such as 10.x and 192.168.x, for an instance in the cluster.
- **Only the account that set Zillsh up** can add "This server" or "This cluster". One already added stays as it is.
- **With Docker, Zillsh's Redis asks for a password.** The installer and the dashboard's updater add it by themselves. If you keep `.env` by hand, add `REDIS_PASSWORD` (`openssl rand -hex 32`) before you upgrade.
- **Zillsh's own address** is refused as an instance's host name or domain.
- **Changes come from the dashboard's own pages only,** and no other site can show the dashboard inside a frame. Webhooks and scripts are unaffected.
- **Behind a proxy of your own,** pass the `Host` header on, as the installer's Nginx and Caddy do. If the proxy changes it, logins and changes work only at `ZILL_PUBLIC_URL`'s address.
- **A member's pending invites end** when they leave or are removed, and Activity says how many. A member who becomes an admin keeps the invites an admin may make; one who becomes a developer keeps none.
- **An SFTP storage asks for its password again** when its host or port changes.
- **A run does the work Zillsh recorded for it:** the engine reads what a run is for from its own records when the run starts.

### Fixed

- **A backup cut off by a restart of Zillsh** is now marked failed. So is an instance on a server whose restore was cut off.
- **Log in as…** waits up to 10 seconds when another request holds its lock.
- **On Kubernetes,** a page asked for right after `helm upgrade` no longer gets a 502 or 504 from the dashboard's old pod. For some seconds the dashboard can still answer "The API cannot be reached"; load the page again.
- **An instance's CPU chart** no longer starts with a false zero, and small values show enough digits to tell them apart.

## [0.16.2] - 2026-12-24

### Fixed

- **Installing without Docker** works again. Redis's signing key was compromised and revoked on 2026-12-16, which stopped the installer; it now takes the new key. **If you installed without Docker, run the installer again:** it replaces the old key on your server.
- **Bootstrapping "This server"** no longer stops half-way when a package it installs upgrades a library Zillsh's own PostgreSQL or Redis uses: Ubuntu's needrestart restarted them during the run.

## [0.16.1] - 2026-12-22

### Fixed

- **The dashboard's arm64 image:** releases no longer build it under emulation, which crashed v0.16.0's, so that release has no dashboard image and no Helm chart from its first run. Both processors' images are now built by the builder's own.

## [0.16.0] - 2026-12-22

### Added

- **Zillsh on Kubernetes (M30):** a Helm chart, `oci://registry-1.docker.io/herawais/zillsh`, installs Zillsh on a cluster, with its own Postgres and Redis or yours. The keys and passwords stay in a Secret you create. The About page then shows the `helm upgrade` command for a newer release. Odoo still runs on the servers you add. See [the guide](docs/kubernetes.md).

## [0.15.0] - 2026-12-22

### Added

- **Backups like Odoo's:** Back up now asks for a backup with filestore or database only; scheduled backups keep the filestore. A full backup downloads as Odoo's own zip (`dump.sql`, `filestore/`, `manifest.json`), built on a server the first time it's asked for, and any backup as its `.dump`; both restore in Odoo's database manager or on odoo.sh. Restoring a database-only backup keeps the instance's own filestore.
- **A new instance from a backup:** any of the team's backups, of a removed instance too, can start a new instance on any ready server, with the backup's Odoo version, its repositories at the backup's commits, and its `odoo.conf` lines and `requirements.txt`. It is neutralized and its mail caught unless it is made Production. Each backup records what its instance ran from this release on; older ones take it from their instance if it still exists.

## [0.14.0] - 2026-12-20

### Added

- **An instance's History:** its Updates tab is now History, listing its updates, backups and restores together, newest first, with filters for kind and status. A backup or restore opens its log there, and a backup's row on the Backups tab opens its log too, at the error when it failed. The old Updates address redirects to History. Restores are recorded from this release on; earlier ones don't show. `GET /teams/{teamId}/instances/{instanceId}/history` gives the same list.

## [0.13.2] - 2026-12-19

### Changed

- **Zillsh's images on Docker Hub are `herawais/zillsh-api` and `herawais/zillsh-web`,** in place of `zillsh/api` and `zillsh/web`, which no release published. `ZILL_REGISTRY`'s default is now `docker.io/herawais`. An install that set `ZILL_REGISTRY` to a registry of its own finds the images there as `zillsh-api` and `zillsh-web`.

## [0.13.1] - 2026-12-18

### Fixed

- **Backups to a folder on the same server:** an instance backed up, or restored, from a folder storage on its own server now reaches it on 127.0.0.1. Before, it used the address Zillsh reaches the server at, which for "This server" in Docker mode is `host.docker.internal` and doesn't resolve on the server itself, so every such backup failed with "no such host".

## [0.13.0] - 2026-12-18

### Added

- **Servers created on Hetzner Cloud or DigitalOcean (M23):** connect either with an API token in Settings → Integrations, and Add server can create a server there: pick a region and a size, and Zillsh creates the machine on Ubuntu 24.04 behind a firewall that lets in only SSH, HTTP and HTTPS, with its own login key and a host key it made, so nothing is trusted on first sight. Then it bootstraps it as any server. Removing such a server can also delete its machine and firewall.

## [0.12.0] - 2026-12-17

### Added

- **Domains behind Cloudflare's proxy:** a team can add a Cloudflare API token in the new Settings → Integrations (owners and admins). Domains in its zones get their Let's Encrypt certificates through Cloudflare's DNS, which works with the proxy on, and Zillsh renews them itself. The token is stored encrypted and reaches a server only for the length of a run. The Domains tab says "via Cloudflare DNS", and Check DNS recognizes a domain behind the proxy and says what to do.
- **Log in as… (M22):** owners and admins open an instance's Odoo in a new tab as any of its active users, admin by default, picked from a searchable list on the instance's page. Zillsh signs a link that works once, within 60 seconds, and records each login in Activity. An existing instance gets it at its next deploy or restart; until then the button says so.

## [0.11.1] - 2026-12-17

### Changed

- **New instance's Domain fills itself from the name,** as `<name>.<base domain>`, in place of the "Host name" line. Change it to use another domain; emptied, it follows the name again.
- **The top bar is 58px tall, as Cloudflare's,** with a 36px search field. The team switcher's row grows with it.

### Fixed

- **The installer's "This server" step:** it could stop with "The installer stopped." and no reason, after Zillsh was already running, so the setup link was never printed. Reading SSH's port could fail: `sshd -T` fails without `/run/sshd`, and could be killed when the installer stopped reading its output early. The port now falls back to 22, `sshd -T`'s errors go to the installer's log, and the step goes on.
- **Confirm dialogs:** a long button label, such as Remove instance's, ran past the dialog's edge and carried its text and field with it. The label now wraps inside its button, and every confirm dialog keeps its width.

## [0.11.0] - 2026-12-17

### Changed

- **Faster installs and updates with Docker (M27):** a release now comes with prebuilt images for amd64 and arm64 on Docker Hub, `zillsh/api` and `zillsh/web`, which GitHub Actions builds when the release is tagged. The installer and the dashboard's updater download them instead of compiling Zillsh on the server, which took several minutes and much memory on a small one. If the download fails, they build as before. Without Docker, nothing changes.

### Fixed

- **New instance's name:** the first letter typed into Name was lost; it only turned on Create instance. Every letter now stays.

## [0.10.0] - 2026-12-16

### Added

- **Team setup (M25):** creating a team asks for its base domain and certificates (none, or Let's Encrypt with an email) in the same step. A second step, which can be skipped, creates invite links and adds notification destinations.

### Changed

- **The dashboard's look (M26):** cards on a gray ground, larger text and controls, and a title with a short description on every page, in the style of Cloudflare's dashboard. The sidebar is grouped, and a list's pages are turned at its foot. The top bar, the colors, ⌘K and everything the pages do are as before.

## [0.9.1] - 2026-12-14

### Fixed

- **The installer on Ubuntu 26.04:** under `curl … | sudo bash`, the installer froze at its first question and ignored Ctrl+C, because 26.04's sudo, sudo-rs, stopped the release's installer when it read the keyboard. The release's installer now takes over the same process, so its questions get their answers.

## [0.9.0] - 2026-12-14

What Zillsh does today, before its first release, by milestone.

### Added

- **Accounts and servers (M1, M16):** accounts, teams with owner, admin and developer roles, and invites. Add an Ubuntu 24.04 or 26.04 server over SSH, edit it later, and Zillsh bootstraps it with Ansible. Its SSH host key is recorded when it is added and checked on every connection. Every secret Zillsh stores is encrypted at rest.
- **Instances first (M2, M12, M16):** create an Odoo instance, then attach git repositories to it, Enterprise included, each with its own deploy key and a branch list. Each instance runs natively on its server, as its own Linux user, systemd unit and virtualenv, with its own address and certificate, and each of its runs streams its log live. A Production switch decides mail, backups and the stricter rules. A failed server or instance offers Retry.
- **Instance settings (M10, M12):** `odoo.conf` and `requirements.txt` edited as files, with locked managed lines, a side-by-side diff, history and rollback. "Save and restart" applies them, and deploys keep them.
- **Backups (M4, M19):** scheduled backups, restore and download. A team has several storages (S3-compatible, SFTP, or a folder on a managed server), one of them the default, and each instance backs up to the one it chooses.
- **Developer tools (M5):** a web shell that runs as the instance's own user, mail caught from non-production instances, and Odoo's log.
- **Monitoring and alerts (M6, M14):** CPU, memory and disk per server and instance. Notifications in the bell, and to up to 10 destinations per team, Slack-format or signed JSON, each choosing its events.
- **A live, compact dashboard (M7, M8, M15):** a team overview of what needs attention, live updates, a left sidebar with a top bar, and ⌘K with shortcuts. Its primary color is green.
- **Domains (M17):** several domains per instance, each with its certificate's status and renewal, and a DNS check.
- **Instance tools (M18):** a Database tab, a log viewer with search and levels, Stop and Start, and removal that asks what to keep.
- **Install in one command (M8, M11, M13):** `install.sh` installs Zillsh on Ubuntu 24.04 or 26.04, with Docker or without it, behind Nginx or Caddy with HTTPS, and prints a one-time link for the first account. "This server" lets a team run Odoo on the machine Zillsh runs on.
- **An About page:** Zillsh's version, commit and build date, and the licenses of what it ships.
- **Releases and the updater (M20):** releases are tags `vX.Y.Z` with this changelog. The installer installs the latest release, by that release's own installer, and records what it installed. A small root updater on the host updates to a newer release when the API asks for it through a folder: it backs up Zillsh's database first, and a failed build leaves the running version running.
