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
