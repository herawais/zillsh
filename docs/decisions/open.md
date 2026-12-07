# Open decisions

Nobody has decided these yet. Each has a **default** so work does not stall.

**Rule for agents:** if your task needs one of these, use the default and write "used default for open decision N" in your task's notes. Never pick a different answer yourself. If the default cannot work, stop and ask the owner.

When the owner decides an item, it is deleted here and recorded as a new file in this folder (see [README.md](README.md)).

| # | Decision | Default until decided | Needed by |
|---|---|---|---|
| 1 | Which Ubuntu LTS releases are supported | 24.04 only | M0 (test server) |
| 2 | Postgres version on managed servers | The Postgres package Ubuntu ships | M0 (T-004) |
| 3 | The proposals in [domain-model.md](../architecture/domain-model.md), [server-layout.md](../architecture/server-layout.md) and [playbook-contract.md](../architecture/playbook-contract.md) | Build to them as written | M0 onwards |
| 4 | Login and sessions | Local accounts with email and password; server-side sessions in a secure, HTTP-only cookie; no OAuth in v1 | M1 |
| 5 | Team roles and what each may do | Three roles: owner, admin, developer | M1 |
| 6 | Exact list of supported Odoo versions | 16.0, 17.0, 18.0, 19.0, plus any newer version Odoo supports when M2 starts | M2 |
| 7 | Odoo Enterprise source | Optional. The server's operator supplies a key or token that can read the enterprise repository; Zill stores it encrypted and checks enterprise out next to the shared Odoo checkout | M2 |
| 8 | Instance URLs and certificates | Each team sets a base domain with wildcard DNS pointing at the server. An instance gets `<branch>-<project>.<base domain>`. Certificates per hostname from Let's Encrypt with certbot | M2 |
| 9 | How an Odoo source update is rolled out | An explicit action per server and version. What happens to running instances afterwards is not designed yet | M2 |
| 10 | Backup tooling and retention | `pg_dump` plus an archive of the filestore, uploaded to S3-compatible storage. Keep 7 daily, 4 weekly and 3 monthly | M4 |
| 11 | Mail catcher | One Mailpit per server as a systemd service. Every non-production instance sends its mail there | M5 |
| 12 | How monitoring data is collected | systemd's per-unit CPU and memory accounting plus server totals, pulled over SSH on a schedule. No Prometheus in v1 | M6 |
| 13 | When the repo gets a remote and CI | Neither until the owner creates a remote | When the owner chooses |
| 14 | How the Zill dashboard itself gets HTTPS | The operator puts their own reverse proxy in front. The production compose file publishes plain HTTP on one port | First real install |
