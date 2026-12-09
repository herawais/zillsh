# Open decisions

Nobody has decided these yet. Each has a **default** so work does not stall.

**Rule for agents:** if your task needs one of these, use the default and write "used default for open decision N" in your task's notes. Never pick a different answer yourself. If the default cannot work, stop and ask the owner.

When the owner decides an item, it is deleted here and recorded as a new file in this folder (see [README.md](README.md)).

| # | Decision | Default until decided | Needed by |
|---|---|---|---|
| 1 | Which Ubuntu LTS releases are supported | 24.04 only for now. 26.04 is next, on the roadmap: the installer first, then managed servers once the deploy suite passes on a 26.04 test server | M0 (test server) |
| 2 | Postgres version on managed servers | The Postgres package Ubuntu ships | M0 (T-004) |
| 3 | The proposals in [domain-model.md](../architecture/domain-model.md), [server-layout.md](../architecture/server-layout.md) and [playbook-contract.md](../architecture/playbook-contract.md) | Build to them as written | M0 onwards |
| 4 | Login and sessions | Local accounts with email and password; server-side sessions in a secure, HTTP-only cookie; no OAuth in v1 | M1 |
| 5 | Team roles and what each may do | Three roles: owner, admin, developer, with the permissions in [T-008](../tasks/T-008-teams.md) | M1 |
| 6 | Exact list of supported Odoo versions | 16.0, 17.0, 18.0, 19.0, plus any newer version Odoo supports when M2 starts | M2 |
| 7 | Odoo Enterprise source | Optional. The server's operator supplies a key or token that can read the enterprise repository; Zillsh stores it encrypted and checks enterprise out next to the shared Odoo checkout | M2 |
| 8 | Instance URLs and certificates | Each team sets a base domain with wildcard DNS pointing at its servers. An instance gets `<branch>-<project>.<base domain>`. Certificates per host name from Let's Encrypt with certbot, or none (development, or TLS handled elsewhere) | M2 |
| 9 | How an Odoo source update is rolled out | An explicit action per server and version. What happens to running instances afterwards is not designed yet | M2 |
| 10 | Backup tooling and retention | `pg_dump` (custom format) plus a tar archive of the filestore, uploaded by `rclone` from the server to the team's S3-compatible storage. Keep the newest scheduled backup of each of the last 7 days, 4 weeks and 3 months; manual backups are kept until deleted | M4 |
| 11 | Mail catcher | One Mailpit per server as a systemd service on 127.0.0.1. Every development and staging instance sends its mail there, tagged with the instance's user; Zillsh reads it over SSH | M5 |
| 12 | How monitoring data is collected | Every minute over SSH: load, memory and disk per server, and systemd's memory and CPU accounting per instance; kept 7 days. No Prometheus or agent in v1 | M6 |
| 13 | When the repo gets a remote and CI | The remote exists (GitHub, public). CI arrives with M9: on a release tag it runs the checks and publishes the images, per [0003](0003-versions-and-updates.md). CI on every push is still open | M9 |
| 14 | How the Zillsh dashboard itself gets HTTPS | Per [0002](0002-installer-and-setup-token.md), as amended: given a domain (`--domain`), the installer puts Nginx on the host with certbot (`--proxy nginx`, the default) or Caddy in Docker with automatic HTTPS (`--proxy caddy`) in front of the dashboard. Otherwise the operator puts their own reverse proxy in front of the dashboard's one published port, `127.0.0.1:3000` (`ZILL_WEB_BIND`, `ZILL_WEB_PORT`). The dashboard forwards `/api/*` to the API | M1 |
| 16 | How people join a team | Single-use invite links for one role, valid 7 days, copied and shared by hand. Zillsh sends no email | M1 |
| 17 | How Zillsh gets SSH access to a server | Zillsh generates an Ed25519 key per server and shows its public key; the user adds it to the server. On first contact the user confirms the server's host key fingerprint | M1 |
| 18 | How secrets are stored | AES-256-GCM with `ZILL_SECRET_KEY` from the environment. Losing the key makes stored secrets unreadable. Rotating it is not designed yet | M1 |
| 19 | How Odoo runs on a server | Threaded mode (`workers = 0`), so one port serves HTTP and websockets; a gevent port is reserved for later; from M10 (T-060) an instance's settings can set `workers`, and its websockets then go to that port. 2 GB memory limit per instance. Python 3.10 for Odoo 16 and 17, 3.12 for 18 and 19 | M2 |
| 20 | What a development build installs | A fresh database on every build, with demo data, installing `base` and every module in the repository | M2 |
| 21 | Git access from servers | SSH repositories use the project's deploy key; public HTTPS repositories need none. A git host's SSH key is accepted on first contact, per instance | M2 |
| 22 | How live updates reach the dashboard | **Changed by the owner for M7:** one server-sent event stream per team pushes activity and change signals, and the dashboard refreshes what it shows. Build logs and the instance Log tab keep polling (1 s and 2 s) while open. See the M7 design | M7 |
| 23 | What each stage's build does to its database | Development: fresh with demo data on every build. Production: fresh without demo data on the first build, then kept and the repository's modules updated. Staging: a fresh, neutralized copy of production on every build, on the same server; without a running production instance there, fresh without demo data | M3 |
| 24 | What is backed up, when, and who restores | Production instances daily, checked hourly; any instance on demand. Restore and download are owners only (download: owners and admins), restore needs the instance's host name typed, and production only takes backups of its own project. Downloads are pre-signed links valid 15 minutes | M4 |
| 25 | Who may use the web shell, and how it reaches the browser | Owners and admins on every instance; developers on development and staging. The shell runs as the instance's own user through `sudo -iu`, never root. Output is a server-sent event stream and input small POSTs, because the dashboard's forwarding cannot carry websockets. Sessions end after 15 minutes idle or 2 hours | M5 |
| 26 | Which alerts exist and where they go | Build or bootstrap failed; server unreachable and recovered; disk or memory above 90 % for three minutes and recovered. In-app notifications for the team, and optionally a signed JSON webhook (works with Slack-style incoming webhooks through a relay). No email | M6 |
