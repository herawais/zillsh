# Roadmap

V1 is done when M0 to M6 are done. The owner plans one milestone at a time: only the current milestone has task files in [tasks/](tasks/README.md). Later milestones are listed here so everyone knows where the work is heading, not so anyone builds ahead.

| Milestone | Outcome a user can see |
|---|---|
| **M0 Bootstrap** | Nothing yet for users. The apps exist, run in Docker Compose, and the engine can run a playbook against the test server |
| **M1 Accounts and servers** | Log in, create a team, invite members. Add a server by SSH; Zillsh bootstraps it and shows it as ready |
| **M2 Projects and builds** | Connect a git repository. A push to a branch produces a running Odoo instance with its own URL and certificate. Build logs stream live |
| **M3 Stages** | Mark branches as development, staging or production. Staging gets a neutralized copy of the production database. Development gets a fresh database per build |
| **M4 Backups** | Production is backed up on a schedule to S3-compatible storage. Restore or download a backup from the dashboard |
| **M5 Developer tools** | Open a web shell on an instance. Read mail caught from non-production instances. Tail the Odoo log |
| **M6 Monitoring and alerts** | See CPU, memory and disk per server and instance. Get notified when a build fails or a server runs low |
| **M7 Heroku-style dashboard, live** | A simple, clean dashboard where the same things are always in the same place, and everything updates live: build cards, activity, notifications and toasts |
| **M8 Install in one command, and the team overview** | One command installs Zillsh on a fresh server and prints a URL with a one-time token for the first account. A team opens on an overview of what needs attention |
| **M9 Releases and updates** (on hold) | Zillsh has versions and updates itself to the latest `main`. On hold since 2026-12-09: the owner rejected the first design, and the update-button design awaits approval |
| **M10 Instance settings** (done) | An instance's Settings tab edits its Odoo configuration and its extra Python packages. "Save and restart" applies them at once, and deploys keep them |
| **M11 Ubuntu 26.04** (cut to the installer) | Zillsh installs on Ubuntu 26.04. Managing 26.04 servers was dropped on 2026-12-10, and managed servers stay on 24.04 |
| **M12 Instances first** (done) | Create an Odoo instance, then attach repositories to it, Enterprise included, as on CloudPepper. Edit `odoo.conf` and `requirements.txt` as files with a diff. Every page uses the full width, and the Overview is a dashboard |
| **M14 Slack and webhook alerts** (done) | Send notifications to several destinations, Slack or signed JSON, each choosing its events and optionally only Production instances. Successes too, without filling the bell |
| **M15 A compact dashboard** (done) | A left sidebar, a slim page bar, 13px text and 36px rows, hairline lists, a glyph and a word for each status, Instances as a list, and ⌘K with shortcuts, like Linear |
| **M16 Fixes and quick wins** | Add forms start empty after a delete. Servers can be edited. Attaching a repository offers its branches. A failed server or instance offers Retry |
| **M17 Domains** | Several domains per instance, each unique across Zillsh, with certificate status, renewal and a DNS check |
| **M18 Instance tools** | A Database tab, logging in to Odoo as any user, a log viewer with search, levels, wrapping and download, and removal that asks what to delete |
| **M19 Several backup storages** | A team has several storages, and each instance backs up to the one it chooses |
| **M13 Install without Docker** (done) | `install.sh --mode native` installs Zillsh on the host: Node, PostgreSQL 18 and Redis 8 pinned from upstream, systemd units, Nginx with a domain |

## Status

M0 to M8 and M10 are done, plus T-055 and T-056: every task from T-001 to T-062, except the on-hold M9 (T-057 to T-059), is on `main`. M11 was cut to the installer: T-063 is on `main`, and T-064 was dropped on 2026-12-10. M12 is done ([decision 0004](decisions/0004-instances-first.md)): T-065 to T-071 are on `main`. Its full API suite passed 288 of 288, every deploy spec included, in 39 minutes, and its full browser suite 50 of 50 in 50 minutes. Each suite needed one fix to an outdated test and a rerun of that spec alone. M13 is done ([decision 0005](decisions/0005-install-without-docker.md)): T-072 and T-073 are on `main`. `install.sh --mode native` installs Zillsh without Docker on 24.04 and 26.04. Every installer case passed: the Docker cases and the native ones on 24.04, and a native fresh install on 26.04. Failed cases were fixed and rerun on their own, as the owner's rule asks. M14 is done ([decision 0006](decisions/0006-alert-destinations.md)): T-074, T-064 and T-075 are on `main`. Notifications go to destinations, Slack-format or signed JSON, and managed servers may run Ubuntu 26.04. Its browser suite passed all 50 tests, with one outdated expectation fixed and only what failed or never ran rerun, as the owner's rule asks. M10 (T-060 to T-062) added instance settings: Odoo options and extra Python packages, applied with a restart and kept by deploys; its full browser suite passed 45 of 45 in 30 minutes. M8 (T-049 to T-054) added the one-line installer with a setup token, the team overview and the name Zillsh. M7 (T-040 to T-048) made the dashboard live and consistent. M0 to M6 were each proven by its end-to-end test against the test server (a real Ubuntu container with systemd), real Odoo 17.0 deploys and T-029's S3-compatible storage. Tasks and dependencies are in [tasks/](tasks/README.md).

## M8 (done)

- **One-line installer and setup token** (owner's call, [decision 0002](decisions/0002-installer-and-setup-token.md)):
  - `curl -fsSL <url>/install.sh | sudo bash`, with optional `--domain`, on a fresh server installs Docker, generates the secrets, and starts Zillsh.
  - It then prints the public URL with a one-time token that creates the first account (owner of the first team).
  - It clones the code and asks a few questions, each also a flag: Docker or without Docker (only Docker in M8), a domain, and with a domain Nginx or Caddy for HTTPS (amended decision 0002).
  - Areas: platform (script, Nginx site, Caddy profile, an installer test in a fresh Ubuntu container), api (the token), web (`/setup` with a token).
- **Team overview dashboard** (owner's call): the team's home page, replacing today's redirect to Projects.
  - **Needs attention:** failed builds, unreachable servers, open alerts.
  - **Production:** each production instance with its status, memory and last backup.
  - Recent activity, and a summary of the servers.
  - Needs a small API summary endpoint, then the page on the kit.

## M15 A compact dashboard (done: T-076 to T-078)

The owner asked for a compact dashboard, like Linear, on 2026-12-11, ahead of cloud integrations. Decided in [decision 0007](decisions/0007-compact-dashboard.md) and designed in [the M15 spec](superpowers/specs/2026-12-11-compact-dashboard-design.md):

- a left sidebar instead of the top header, and a 44px page bar on every page
- 13px text, 36px rows and 28px buttons; hairline lists instead of boxed cards
- a glyph and a word for each status, with today's colors
- Instances as a list by default
- ⌘K to jump anywhere and run the page's actions, and a few shortcuts

T-076 builds the design and runs the milestone's full browser suite. T-077 adds ⌘K and the shortcuts. T-078 brings back a top bar beside the sidebar: the owner asked for it after using T-076. No API change.

T-076 is on `main` (2026-12-11):
- **Its browser suite passed all 50 tests,** project by project after a first-run failure.
  - One of its own specs needed a locator fix.
  - A clone from GitHub failed on the network once, and passed on the rerun.
- **Four fixes from the coordinator's screenshot review ride on T-077:** the Overview's bottom row, activity rows, cells wrapping at 768px, and the CPU and RAM headers.

M15 is done (2026-12-11): T-077 and T-078 are on `main` too.
- **T-077:** ⌘K and the shortcuts, with the four fixes. Its browser spec passed first time, with the 50 tests it depends on. A new row-height check caught two more lists that wrapped, which it fixed.
- **T-078:** the top bar the owner asked for after using T-076. 52 browser tests passed:
  - a new keyboard check found three bugs in the narrow-screen sidebar sheet, left from T-076, which were fixed and rerun
  - the rest then ran project by project
- **The Next.js development badge** is hidden, at the owner's request.

## M14 Slack and webhook alerts (done: T-074, T-075, with T-064)

The owner's next priority after M13, decided in [decision 0006](decisions/0006-alert-destinations.md) and designed in [the M14 spec](superpowers/specs/2026-12-11-alert-destinations-design.md):

- **Destinations replace the team's single webhook.** Up to 10 per team, each Slack-format or signed JSON. Slack's format also serves Mattermost, Rocket.Chat and Discord.
- **Each destination chooses its events,** and can take only events about Production instances.
- **New success events reach destinations, never the bell:** update succeeded, backup succeeded, restore succeeded, server ready.
- **"Send test", and the last result on each destination.**
- **Webhook URLs are stored encrypted,** and delivery connects only to the address it checked.

T-074 (api) builds destinations, delivery and the events. T-075 (web) rebuilds the Notifications settings page. M14 is done when T-075's full browser suite passes.

Done on 2026-12-11:
- **T-074's API suites and three deploy specs passed.** Before merge it also blocked multicast, reserved ranges, and private IPv4 inside NAT64 and 6to4.
- **T-064, revived during M14,** made Ubuntu 26.04 a managed-server release. The six deploy specs passed on 26.04. It also adds a plain sudo message and refuses a restore onto an older Postgres.
- **T-075's browser suite passed all 50 tests:**
  - Its first run stopped on its own test's outdated URL-hint expectation.
  - Once that was fixed, that test and the 25 that hadn't run passed. Only `overview.spec.ts` needed a rerun, and it then passed: it raced `settings.spec.ts`'s restart for a memory reading.

## M13 Install without Docker (done: T-072, T-073)

The owner's next priority after M12, decided in [decision 0005](decisions/0005-install-without-docker.md):

- `install.sh --mode native` installs the control plane on Ubuntu 24.04 or 26.04 without Docker.
- Node 26.14.0, PostgreSQL 18 and Redis 8 come from upstream, pinned to Docker mode's versions.
- The API and the dashboard run as systemd units under a `zillsh` user. With a domain, Nginx and certbot sit in front.
- Zillsh's database is a cluster the installer creates on port 5433, or the operator's own, by URL.
- The mode is chosen once; a rerun upgrades in the same mode.

T-072 (api) lets the API run outside a container. T-073 (platform) builds the installer's native path and its test. M13 is done when T-073's full installer test passes, Docker and native cases together.

Done on 2026-12-11. The first full run on 24.04 passed every case up to the first native one. It stopped there on two installer bugs, a missing `libatomic1` and Redis not started. Once those were fixed, the native cases reran on their own.

Case 20, "This server" without Docker, found two more bugs, both fixed in T-073:
- The engine named the inventory host after its address, and Ansible treats 127.0.0.1 as itself. The host is now always named `server`, with the address in `ansible_host`.
- PGDG's `postgresql-common` skips creating the `main` cluster beside another cluster. The postgres role now creates it.

The runner and bootstrap deploy specs passed 13 of 13, then case 20 passed alone. Pinned:
- Node 26.14.0, pnpm 12.26.0
- uv 0.13.13, CPython 3.13.18, ansible-core 2.22.1
- PostgreSQL 18 and Redis 8 from their apt repositories

## M12 Instances first (done: T-065 to T-071)

The owner's four points of 2026-12-10, recorded in [decision 0004](decisions/0004-instances-first.md) and designed in [the M12 spec](superpowers/specs/2026-12-10-instances-first-design.md):

1. The Overview becomes a dashboard.
2. Instances come first, as on CloudPepper. You create an instance, then attach repositories to it, Enterprise included. Projects, branches, stages and builds go away, with no migration. A Production switch decides mail, backups and the stricter rules.
3. `odoo.conf` and `requirements.txt` are edited as files, with locked managed lines, a side-by-side diff, history and rollback.
4. Every page uses the full width, with forms as two-column sections.

M12 is done when T-071's full API suite, every deploy spec included, and its full browser suite pass.

## M11 Ubuntu 26.04 (cut to the installer)

T-063 is merged: the installer takes 24.04 and 26.04, and `ZILL_TESTSERVER_UBUNTU` makes the test server 26.04. The owner dropped T-064, managed servers on 26.04, on 2026-12-10 to start M12. Its findings are kept under "Ubuntu 26.04 LTS" below.

## M10 Instance settings (done)

The roadmap's "Odoo configuration per instance" and "Python packages editable from the dashboard" below, built together in T-060 to T-062: both live in the instance's Settings tab, and both apply through one playbook, `instance_configure`, that rewrites the instance's configuration, installs its packages and restarts it. A setting that stops Odoo from starting is rolled back.

## Order (owner, updated 2026-12-11)

1. ~~Instances first (M12).~~ Done.
2. ~~Install Zillsh without Docker (M13).~~ Done.
3. ~~Slack and webhook alerts (M14).~~ Done, with managed servers on Ubuntu 26.04 (T-064).
4. ~~A compact dashboard, like Linear (M15; owner, 2026-12-11).~~ Done.
5. The owner's batch of 2026-12-11 ([decision 0008](decisions/0008-owner-batch-2026-12-11.md)): M16 fixes and quick wins (**next**), M17 domains, M18 instance tools, M19 several backup storages.
6. Cloud provider integrations, after a brainstorm.
7. Backups record their Odoo version (a follow-up below), and their Postgres version, so the API can refuse a restore onto an older Postgres before queueing it. T-064's restore playbook already refuses one before changing anything.
8. Debian support (owner, 2026-12-11: "not now, but write it in the plan"). Not yet planned; findings below.

Managed servers on Ubuntu 26.04 came back on 2026-12-11 (T-064, run between T-074 and T-075): a native install on 26.04 offered "This server", whose bootstrap then stopped at the release check.

## On hold: M9 Releases and updates

The owner rejected [decision 0003](decisions/0003-versions-and-updates.md)'s images and `zillsh update` (2026-12-09). Their newer answers: updating means pulling the latest `main`, version tags and `CHANGELOG.md` stay, and the dashboard gets an update button. The proposed design is a small root updater on the host, started by the button, which only the first account may press. It awaits the owner's approval. Decision 0003 and T-057 to T-059 still describe the rejected design and get rewritten first.

## After M8

- **Add the server Zillsh runs on** (owner's request, 2026-12-09; **done in [T-056](tasks/T-056-this-server.md)**, Zillsh behind Caddy excepted), the common single-machine setup: Zillsh and its Odoo instances on one VPS.
  - **Proposed:** "Add server" offers "This server" next to a remote one. It's prepared by the installer, so it works without copying keys by hand:
    - The installer creates the SSH key for it and authorizes it for root on the host, limited to Docker's networks with `from=`.
    - It records the host's own SSH host key as trusted, so the host-key rule still holds.
    - The API reaches the host as `host.docker.internal`, which needs an `extra_hosts` entry.
  - Bootstrap then runs as on any server. It doesn't collide with the control plane:
    - Zillsh's Postgres and Redis publish no ports.
    - Instances use 127.0.0.1:8100 and up, and the dashboard uses port 3000.
    - The installer lives in `/opt/zillsh`, apart from the managed server's `/opt/zill`.
  - **Ports 80 and 443:** with the installer's Nginx option, the dashboard is one more site on the host's Nginx, next to the Odoo sites. Bootstrap must leave that site alone. With Caddy, the two clash, so "This server" should require Nginx or no domain.
  - **Trade-off to state in the UI:** an instance that escapes its Linux user on this host reaches Zillsh too, and the SSH keys of every other server.
  - **Areas:** platform (installer, `extra_hosts`), api ("This server" in Add server), ansible (the dashboard's site in Nginx), web (the option).

- **Debian support** (owner's request, 2026-12-11; not planned yet).
  - **To decide when it's planned:**
    - Which part: the control plane's installer, managed servers, or both.
    - Which releases: Debian 13 (trixie, stable) and 12 (bookworm, oldstable).
  - **The installer, today:**
    - `install.sh` accepts only Ubuntu 24.04 and 26.04, by `ID` and `VERSION_ID` in `/etc/os-release`.
    - Docker mode adds Docker's Ubuntu apt repository. Docker publishes a Debian one too.
    - Native mode's sources all publish for Debian: the Node tarball, uv's CPython, PostgreSQL's apt repository and Redis'. Two pieces were written against Ubuntu's packages and need checking on Debian:
      - the pin that keeps PGDG's `postgresql` metapackage away
      - the Redis drop-in
    - `infra/docker/installer-test.sh` runs Ubuntu containers only.
  - **Managed servers, today:**
    - The `common` role refuses anything but Ubuntu (`common_ubuntu_releases`).
    - Odoo's Python comes from uv, so it doesn't depend on the distribution.
    - wkhtmltopdf uses the jammy package. wkhtmltopdf's packaging project publishes bookworm builds.
    - The postgres role installs the distribution's `postgresql`: 15 on Debian 12, 17 on Debian 13.
    - The package names in `odoo_deps` need checking.
    - The test server image is Ubuntu only. Debian would need a variant, as `ZILL_TESTSERVER_UBUNTU` gives 26.04.
  - **Docs to change with it:**
    - open decision 1, the supported releases
    - the README's requirements
    - "Ubuntu LTS only" in `infra/ansible/AGENTS.md`
  - **Areas:** platform (the installer, the test server, the installer test) and ansible (the roles).

- **Ubuntu 26.04 LTS** (owner's call, 2026-12-09; open decision 1 is 24.04 only until then). Two steps:
  1. **The installer:**
     - allow 26.04
     - check that Docker's apt repository has packages for it
     - run the installer test in a 26.04 container

     Zillsh itself runs in Docker there, so little else changes.
  2. **Managed servers:**
     - a 26.04 variant of the test server
     - the Ansible roles checked on it: package names, the build headers for Odoo's Python requirements, Ubuntu's Postgres version
     - **wkhtmltopdf, the riskiest part:** the patched builds exist only for 22.04 and 24.04, and the project is archived, so PDF reports may need another source

     Python for Odoo comes from `uv`, so it shouldn't change. 26.04 is supported once the full deploy suite passes on that test server.
  - **Areas:** platform (installer, test images), ansible (roles).
  - **State (2026-12-11):** step 2 (T-064) is revived, to run after T-074. Its new scope also covers a sudo check with a plain message, "Zillsh" in the playbooks' messages, and a clear refusal to restore onto an older Postgres.
  - **State (2026-12-10):** step 1 is done (T-063). Step 2 (T-064) was dropped by the owner for M12, after these findings on a 26.04 test server:
    - bootstrap works, and Ubuntu 26.04 ships Postgres 18, so a backup taken there restores only onto 18 or newer
    - the jammy patched wkhtmltopdf installs, and Odoo 17.0's PDF report rendered its header and footer
    - GCC 15 defaults to C23 and can't build reportlab 3.5.59, Odoo 16.0's pin, without `CFLAGS=-std=gnu17 -Wno-error=incompatible-pointer-types -Wno-error=int-conversion -Wno-error=implicit-function-declaration -Wno-error=implicit-int`
    - Odoo 16.0 (with those flags), 17.0 and 18.0 deployed; 19.0 wasn't tried
    - the image's `sudo` is sudo-rs

- **Install Zillsh without Docker** (owner's call, amended decision 0002). The installer's "without Docker" choice becomes real:
  - Node, the API and the dashboard run as systemd units.
  - Redis and Ansible are installed from apt or pinned sources.
  - Zillsh's database is either a Postgres the installer installs natively, or your own, given by its connection URL.
  - Upgrades follow the same path.
  - Areas: platform (the installer's native path and its test).

- **Per-submodule deploy keys** (owner's call; **covered by M12:** every attached repository has its own key, so a private repository is attached itself instead of through a submodule). Several repositories feed one instance through git submodules, the odoo.sh layout Zillsh already supports: submodules are cloned and their module folders join the addons path. What's missing is access to private submodules:
  - GitHub refuses the same deploy key on more than one repository, so the project's single key can't read them.
  - A "Submodules" section in the project's Settings will list each private submodule URL with a deploy key Zillsh generates for it, whose public part the owner adds to that repository.
  - The deploy then fetches each submodule with its own key.
  - Areas: api (keys, stored encrypted), ansible (a key per submodule URL when fetching), web (the settings section).
  - Not planned: attaching several independent repositories to one project.

- **Odoo configuration per instance** (owner's request, decided 2026-12-09: the form and free key/value pairs, per instance, applied on save). It's a page in the instance's Settings tab for editing its `odoo.conf`.
  - **Proposed shape:**
    - A form with the common settings: `workers`, `limit_memory_soft`/`hard`, `limit_time_cpu`/`real`, `max_cron_threads`, `log_level`, `server_wide_modules`.
    - Under it, a "Custom parameters" table of key/value pairs.
  - **Zillsh-managed keys are refused:** `db_name`, `dbfilter`, `addons_path`, `http_port`, `gevent_port`, `data_dir`, `list_db`, `admin_passwd`, and the SMTP keys while the mail catcher is on.
  - **"Save and restart"** runs a short playbook that rewrites `odoo.conf` and restarts the unit, with its log in the instance's Activity. Deploys keep the values.
  - **Who:** owners and admins edit (production only by owners), and developers read.
  - **`workers > 0`** needs the instance's Nginx to send `/websocket` to the gevent port. Zillsh reserves that port today but doesn't route it.
  - **Areas:** api (settings stored per instance, validation), ansible (a config playbook, the websocket route), web (the form).
  - **Decided:**
    - both the form and the "Custom parameters" table
    - settings are per instance (stage defaults may come later)
    - "Save and restart" applies them at once, and deploys keep them

- **Python packages editable from the dashboard** (owner's request, 2026-12-09): `requirements.txt` can be edited in the UI, and saving installs the packages.
  - **Decided (owner, 2026-12-09): an extra list per instance.** Today the file comes from the project's git repository, as on odoo.sh, and each deploy installs it into the instance's venv.
    - A "Python packages" section in the instance's Settings, next to the Odoo configuration. It shows the repository's `requirements.txt` read-only, plus an editable list of extra packages that Zillsh stores per instance.
    - **"Save and install"** runs a short playbook: `pip install` into that instance's venv, then a restart, with its log in the instance's Activity.
    - Deploys install the repository's file and the extra list, so the extras survive.
    - **Removing a package uninstalls it** (owner, 2026-12-09), unless Odoo's or the repository's requirements still name it.
    - Git stays the source of truth for the project, and nothing needs write access to the repository.
  - **Rejected:** editing the repository's file itself, which means committing and pushing from Zillsh. That needs a deploy key with write access, and changes the user's git history.
  - **Same rules as the Odoo configuration:** owners and admins edit (production only by owners), and developers read. Packages are validated as requirement lines, never passed through a shell, and installed only into that instance's venv.
  - **Areas:** api (stored per instance, validation), ansible (the install playbook, and deploys honouring the list), web (the section).

- **Slack and webhook alerts** (owner's request, 2026-12-09; **planned as M14**, [decision 0006](decisions/0006-alert-destinations.md)). What exists since M6: each team can set one webhook URL, which receives every notification as signed JSON (`X-Zill-Signature`). Slack can't read that format without a relay. To build:
  - **Slack:** a destination that posts Slack's own message format to an incoming webhook, with a link back to the dashboard.
  - **Webhooks:** several destinations per team. Each is a Slack or a signed JSON webhook, with the kinds of notifications it receives. Each has a "Send test" button and shows its last delivery error.
  - **More events can be chosen,** beyond today's alerts: build succeeded, backup failed and restore finished.
  - **Same rules as today:** HTTPS only, no private addresses, retries on failure. New: URLs stored encrypted, since a Slack webhook URL is itself a secret.
  - **Areas:** api (destinations, delivery), web (a "Notifications" section in the team's Settings).

## Later: cloud provider integrations (to be shaped)

The owner wants Zillsh integrated with the major cloud providers: Hetzner, DigitalOcean, Linode (Akamai), and others such as Vultr, AWS Lightsail, Google Cloud and Azure. What exactly is still open; it gets a brainstorm before it's planned. Candidate pieces, roughly in order of value:

1. **Create a server from Zillsh.** Connect a provider with an API token, stored encrypted like every secret. Then "Add server" can create one: pick a region, a size and Ubuntu LTS. Zillsh puts its SSH key on the new machine, records the host key it reports, and bootstraps it. That's one click from nothing to a ready server.
2. **DNS automation.** Create the wildcard or per-instance records for the team's base domain through the provider's DNS (or Cloudflare), so every new instance gets a working host name and certificate without hand-made DNS.
3. **Firewalls.** Open only 22 (Zillsh's address), 80 and 443 through the provider's firewall when a server is created.
4. **Object storage for backups.** Hetzner Object Storage, DigitalOcean Spaces, Linode Object Storage and similar already work, since they're S3-compatible. A preset per provider would only save typing the endpoint.
5. **Provider snapshots and resizing,** shown next to Zillsh's own backups, plus the server's monthly cost on its page.

Start with 1 and 2 for Hetzner and DigitalOcean, the most common hosts for Odoo, behind one provider interface so others can be added one at a time.

## After v1: known gaps and follow-ups

Found while building v1, none blocking. Each becomes a task when the owner plans it.

- **A team's base domain can't be cleared once set,** so `instances.spec.ts` can't rerun on a stack where it already ran (T-076).
- **An Odoo clone from GitHub sometimes fails on the network,** and the update fails with no retry. An engine or ansible task (T-076).
- **The sidebar's counts take four list calls.** One counts endpoint in the API would replace them (T-076).
- **Focus moves need browser tests:** jsdom ignores `inert` and CSS transitions, so T-076's sheet bugs passed its unit tests (T-078).
- **The Notifications page doesn't update live** when a delivery fails in the background; the row shows it on the next load (T-075).
- **`overview.spec.ts` races `settings.spec.ts`** for shop's memory reading while Odoo restarts. Reload until a reading shows, or have the API take the newest reading with memory (T-075).
- **The web shell on Ubuntu 26.04 prints systemd's OSC 3008 sequences** from the instance's login shell (found in T-064). The dashboard's xterm.js should ignore them. Web area.
- **A removal marks its run succeeded before it deletes the instance** (found in T-074). For a moment the instance still exists after its removal says it's done. `backup-jobs.spec.ts` waits for it. Swap the order in the engine's removal job.
- **Rolling out an Odoo source update** (open decision 9) is not built. Odoo Enterprise is covered by M12: it is attached to an instance as a repository.
- **Development instances accept `admin` / `admin`.** Fixed by M12: every created database gets a random admin password, shown once.
- **Mailpit's API has no authentication.** Any user on a server can read every caught mail there and send with any tag. A server belongs to one team, and every member may read its caught mail anyway, so the exposure stays inside the team. Fix: Mailpit's `--ui-auth-file` with root-only credentials, sent by the devtools API.
- **Backups don't record their Odoo version.** The restore playbook refuses a backup of another version after downloading it. Storing the version would let the API refuse it before the run.
- **A restore needs free disk for a second copy** of the database and filestore: it unpacks beside the live data, then swaps, for seconds of downtime.
- **One engine process.** Runs on a server go one at a time through an in-memory lock, and the startup sweep fails runs a previous process left running. Running several engine processes needs a Postgres advisory lock per server and run ownership first (`ponytail:` comments mark both).
- **A run killed on its timeout** (`ZILL_PLAYBOOK_TIMEOUT`, 60 minutes) leaves its remote processes running until they end.
- **Let's Encrypt is untested end to end.** The test server has no public DNS; the HTTPS site was tested with a planted certificate.
- **The test server image lacks `libnss-systemd`,** so Mailpit's dynamic user shows as a missing user to `find -nouser`.
- **The fixture repository doesn't install `auth_signup`,** so the dashboard's mail test installs it over JSON-RPC before requesting a password reset. Making `zill_sample` depend on it removes that step.
- **The build page reads its database line from Ansible's log** (T-027; the page is rewritten in M12, which should read `database` from the API). The API now returns `database` on each build (`fresh`, `kept` or `copied`). Switch the dashboard to it after regenerating the client, so a renamed playbook task can't silently break the line.
- **Runs interrupted by a restart record no activity** (T-041): `StaleRuns` fails them without a `*.failed` row or a live signal.
- **`build.queued` is recorded after the job is queued** (T-041): a worker that starts instantly could record `build.started` first. Recording before enqueueing fixes it.
- **Backups search only the source host name** (T-046), so an instance's Backups tab search matches all or nothing. Searching by kind or date needs an api change.
- **Odoo behind a non-standard port loses the port on redirects.** The instance's Nginx sends `X-Forwarded-Host` without the port, so after sign-in Odoo redirects to port 80. Sending `$http_host` instead fixes it. This is harmless on ports 80 and 443; found on the dev stack's port 8069.
- **Typing into a form before it has loaded** (T-047): the text becomes the form's starting value, so Save stays disabled until it changes again. `useDirtyForm` should compare with the server's values instead of a snapshot taken at mount.
- **Ansible task names and messages still say "Zill"** (T-054). Examples are "Bootstrap a Zill-managed server" and "Zill supports Ubuntu …", and people see them in run logs. Renaming them, without touching templates or the test fixtures, is a small ansible task.
- **Secrets in instance settings (settled by decision 0004, built in T-068: stored encrypted, masked for developers; found in T-062).** Option values are stored in clear and returned to every member by `GET …/settings`, developers included. An owner who saves `smtp_password` (or a module's API key) as a custom parameter of production exposes it to developers through the API. The dashboard only hides such values in its forms. Proposed: options whose name looks secret (`pass`, `secret`, `token`, `key`) are stored encrypted like every other secret and are write-only: the API returns a placeholder, and a save that sends the placeholder keeps the stored value. The alternative is refusing such names and pointing to Odoo's own settings (Outgoing Mail Servers), which some modules can't use.
- **Instance settings follow-ups** (T-060, T-061), a small ansible task:
  - `playbook-contract.md` says to tag every text variable `!unsafe`. The engine tags the whole `vars.json` mapping instead, because a tagged string loses its type (`"17.0"` becomes a float). The contract should say so.
  - A failed `instance_configure` leaves the failed list in the server's `extra-requirements.txt`, while Zillsh keeps the previous one, until the next deploy or configure. The rollback should restore that file too.
  - A setting that crash-loops Odoo takes the full 3-minute wait before the rollback. Stopping early when the unit keeps failing would make it seconds.
- **CI:** a remote now exists (`origin` on GitHub), so open decision 13 can be settled. Published images for the installer would come with it.

## Not in v1

Billing and plans, public sign-up, Docker or Kubernetes as the Odoo runtime, distros other than Ubuntu LTS, a GitHub App.
