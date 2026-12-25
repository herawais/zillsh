# Decisions

Decisions that shape Zillsh, so nobody has to rediscover or re-argue them.

- [0001-foundations.md](0001-foundations.md): everything decided before the first line of code.
- [0002-installer-and-setup-token.md](0002-installer-and-setup-token.md): the one-line installer, the setup token for the first account, and the public URL.
- [0003-versions-and-updates.md](0003-versions-and-updates.md): SemVer releases from v0.9.0, prebuilt images on GHCR, `zillsh update` on the server, and the dashboard's update notice.
- [0004-instances-first.md](0004-instances-first.md): instances first with attached repositories and a Production switch, `odoo.conf` and requirements as versioned files, full-width pages, and the Overview as a dashboard (M12).
- [0005-install-without-docker.md](0005-install-without-docker.md): the native install path, with pinned upstream Node, PostgreSQL 18 and Redis 8, systemd units under a `zillsh` user, Nginx only, and the mode chosen once (M13).
- [0006-alert-destinations.md](0006-alert-destinations.md): notifications go to destinations, Slack-format or signed JSON, each choosing its events and optionally only Production instances; successes skip the bell; URLs encrypted (M14).
- [0007-compact-dashboard.md](0007-compact-dashboard.md): a compact dashboard like Linear: a left sidebar, a page bar, 13px text and 36px rows, hairline lists, status glyphs, Instances as a list, and ⌘K (M15).
- [0008-owner-batch-2026-12-11.md](0008-owner-batch-2026-12-11.md): the owner's nine features and two bugs of 2026-12-11 as M16 to M19, in that order, with the answers for the later ones, and M16's design: fresh add forms, server edit, a branch list and Retry.
- [0009-domains.md](0009-domains.md): several domains per instance, each unique, serving or redirecting, each with its own certificate that never fails a run; a domains run without restarting Odoo; Check DNS through the instance's own check path; a daily expiry probe (M17, the coordinator's calls while the owner was away).
- [0010-instance-tools.md](0010-instance-tools.md): Stop and Start, removal that can keep the database and filestore, take a final backup or delete backups, a Database tab with sizes and connection details, and the log viewer; logging in as a user left for later (M18).
- [0011-backup-storages.md](0011-backup-storages.md): several backup storages per team (S3, SFTP, and a folder on a managed server set up as SFTP), one default, each instance's storage, old backups staying where they are, retention per storage (M19).
- [0012-owner-batch-2026-12-14.md](0012-owner-batch-2026-12-14.md): the owner's list of 2026-12-14, as M20 to M24.
- [0013-cloudflare-style-dashboard.md](0013-cloudflare-style-dashboard.md): the dashboard looks like Cloudflare's, with Zillsh's own top bar and colors: cards on a gray ground, 14px text, a title per page that scrolls away, a grouped sidebar; it replaces 0007's look and keeps its top bar, ⌘K and status glyphs (M26).
- [0014-prebuilt-images.md](0014-prebuilt-images.md): releases come with prebuilt images: GitHub Actions builds them on a release tag for amd64 and arm64 and pushes them to Docker Hub as `herawais/zillsh-api` and `herawais/zillsh-web`; installs and updates pull them and build only if the pull fails; branches and native mode build (M27).
- [0015-backups-like-odoo.md](0015-backups-like-odoo.md): Back up now offers a backup with or without the filestore (scheduled ones are full); a full backup downloads as Odoo's own zip, a database-only one as its `.dump`; any backup can start a new instance on any server, with its Odoo version, repositories at the backup's commits and settings, neutralized unless Production (M29).
- [0016-kubernetes.md](0016-kubernetes.md): clusters beside servers, in two stages: a Helm chart that installs Zillsh (M30), then Odoo instances in its own cluster, for scaling and failover, on CloudNativePG (M31 onwards, [0017](0017-instances-in-a-cluster.md)).
- [0017-instances-in-a-cluster.md](0017-instances-in-a-cluster.md): an instance in the cluster: a release archive on its shared volume, a database on a shared CloudNativePG cluster, Odoo and Nginx pods, and Zillsh calling Kubernetes directly (M31 to M34).
- [0018-submodule-keys.md](0018-submodule-keys.md): private submodules: a key per submodule repository in the team, and each attached repository chooses which it uses.
- [open.md](open.md): decisions nobody has made yet, each with a default to use meanwhile.

## Who decides

The owner. Agents do not make or change decisions. If your task runs into something that needs one:

1. If it is listed in [open.md](open.md), use its proposed default and say so in your task's notes.
2. If it is not listed, stop and ask the owner. Do not pick an answer and carry on.

## Recording a new decision

One file per decision, named `NNNN-short-title.md` with the next free number:

```markdown
# NNNN: Title

Date: YYYY-MM-DD

## Context
What forced the decision.

## Decision
What was decided.

## Consequences
What this makes easy, what it makes hard, what it rules out.
```

When an item from [open.md](open.md) is decided, delete it there and record it here.
