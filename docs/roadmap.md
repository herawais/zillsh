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
| **M11 Ubuntu 26.04** | Zillsh installs on Ubuntu 26.04, and manages 26.04 servers as it does 24.04 ones |

## Status

M0 to M8 and M10 are done, plus T-055 and T-056: every task from T-001 to T-062, except the on-hold M9 (T-057 to T-059), is on `main`. M10 (T-060 to T-062) added instance settings: Odoo options and extra Python packages, applied with a restart and kept by deploys; its full browser suite passed 45 of 45 in 30 minutes. M8 (T-049 to T-054) added the one-line installer with a setup token, the team overview and the name Zillsh. M7 (T-040 to T-048) made the dashboard live and consistent. M0 to M6 were each proven by its end-to-end test against the test server (a real Ubuntu container with systemd), real Odoo 17.0 deploys and T-029's S3-compatible storage. Tasks and dependencies are in [tasks/](tasks/README.md).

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

## Next: M11 Ubuntu 26.04 (planned: T-063, T-064)

The roadmap's "Ubuntu 26.04 LTS" below: the installer and the test images first (platform), then the roles on a 26.04 test server (ansible). M11 is done when every deploy spec and the full browser suite pass against a 26.04 test server.

## M10 Instance settings (done)

The roadmap's "Odoo configuration per instance" and "Python packages editable from the dashboard" below, built together in T-060 to T-062: both live in the instance's Settings tab, and both apply through one playbook, `instance_configure`, that rewrites the instance's configuration, installs its packages and restarts it. A setting that stops Odoo from starting is rolled back.

## Order after M10 (owner, 2026-12-09)

1. Ubuntu 26.04 (M11).
2. Install Zillsh without Docker.
3. Slack and webhook alerts.
4. Cloud provider integrations, after a brainstorm.
5. Backups record their Odoo version (a follow-up below).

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

- **Install Zillsh without Docker** (owner's call, amended decision 0002). The installer's "without Docker" choice becomes real:
  - Node, the API and the dashboard run as systemd units.
  - Redis and Ansible are installed from apt or pinned sources.
  - Zillsh's database is either a Postgres the installer installs natively, or your own, given by its connection URL.
  - Upgrades follow the same path.
  - Areas: platform (the installer's native path and its test).

- **Per-submodule deploy keys** (owner's call). Several repositories feed one instance through git submodules, the odoo.sh layout Zillsh already supports: submodules are cloned and their module folders join the addons path. What's missing is access to private submodules:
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

- **Slack and webhook alerts** (owner's request, 2026-12-09). What exists since M6: each team can set one webhook URL, which receives every notification as signed JSON (`X-Zill-Signature`). Slack can't read that format without a relay. To build:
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

- **Odoo Enterprise source** (open decision 7) and **rolling out an Odoo source update** (open decision 9) are not built. Instances run Community from the shared checkout.
- **Development instances accept `admin` / `admin`.** They load demo data (open decision 20) and answer on their public host name, as odoo.sh's do. Either document it plainly or give each fresh database a random admin password shown in the dashboard.
- **Mailpit's API has no authentication.** Any user on a server can read every caught mail there and send with any tag. A server belongs to one team, and every member may read its caught mail anyway, so the exposure stays inside the team. Fix: Mailpit's `--ui-auth-file` with root-only credentials, sent by the devtools API.
- **Backups don't record their Odoo version.** The restore playbook refuses a backup of another version after downloading it. Storing the version would let the API refuse it before the run.
- **A restore needs free disk for a second copy** of the database and filestore: it unpacks beside the live data, then swaps, for seconds of downtime.
- **One engine process.** Runs on a server go one at a time through an in-memory lock, and the startup sweep fails runs a previous process left running. Running several engine processes needs a Postgres advisory lock per server and run ownership first (`ponytail:` comments mark both).
- **A run killed on its timeout** (`ZILL_PLAYBOOK_TIMEOUT`, 60 minutes) leaves its remote processes running until they end.
- **Let's Encrypt is untested end to end.** The test server has no public DNS; the HTTPS site was tested with a planted certificate.
- **The test server image lacks `libnss-systemd`,** so Mailpit's dynamic user shows as a missing user to `find -nouser`.
- **The fixture repository doesn't install `auth_signup`,** so the dashboard's mail test installs it over JSON-RPC before requesting a password reset. Making `zill_sample` depend on it removes that step.
- **The build page reads its database line from Ansible's log** (T-027). The API now returns `database` on each build (`fresh`, `kept` or `copied`). Switch the dashboard to it after regenerating the client, so a renamed playbook task can't silently break the line.
- **Runs interrupted by a restart record no activity** (T-041): `StaleRuns` fails them without a `*.failed` row or a live signal.
- **`build.queued` is recorded after the job is queued** (T-041): a worker that starts instantly could record `build.started` first. Recording before enqueueing fixes it.
- **Backups search only the source host name** (T-046), so an instance's Backups tab search matches all or nothing. Searching by kind or date needs an api change.
- **Odoo behind a non-standard port loses the port on redirects.** The instance's Nginx sends `X-Forwarded-Host` without the port, so after sign-in Odoo redirects to port 80. Sending `$http_host` instead fixes it. This is harmless on ports 80 and 443; found on the dev stack's port 8069.
- **Typing into a form before it has loaded** (T-047): the text becomes the form's starting value, so Save stays disabled until it changes again. `useDirtyForm` should compare with the server's values instead of a snapshot taken at mount.
- **Ansible task names and messages still say "Zill"** (T-054). Examples are "Bootstrap a Zill-managed server" and "Zill supports Ubuntu …", and people see them in run logs. Renaming them, without touching templates or the test fixtures, is a small ansible task.
- **Secrets in instance settings (needs the owner's call; found in T-062).** Option values are stored in clear and returned to every member by `GET …/settings`, developers included. An owner who saves `smtp_password` (or a module's API key) as a custom parameter of production exposes it to developers through the API. The dashboard only hides such values in its forms. Proposed: options whose name looks secret (`pass`, `secret`, `token`, `key`) are stored encrypted like every other secret and are write-only: the API returns a placeholder, and a save that sends the placeholder keeps the stored value. The alternative is refusing such names and pointing to Odoo's own settings (Outgoing Mail Servers), which some modules can't use.
- **Instance settings follow-ups** (T-060, T-061), a small ansible task:
  - `playbook-contract.md` says to tag every text variable `!unsafe`. The engine tags the whole `vars.json` mapping instead, because a tagged string loses its type (`"17.0"` becomes a float). The contract should say so.
  - A failed `instance_configure` leaves the failed list in the server's `extra-requirements.txt`, while Zillsh keeps the previous one, until the next deploy or configure. The rollback should restore that file too.
  - A setting that crash-loops Odoo takes the full 3-minute wait before the rollback. Stopping early when the unit keeps failing would make it seconds.
- **CI:** a remote now exists (`origin` on GitHub), so open decision 13 can be settled. Published images for the installer would come with it.

## Not in v1

Billing and plans, public sign-up, Docker or Kubernetes as the Odoo runtime, distros other than Ubuntu LTS, a GitHub App.
