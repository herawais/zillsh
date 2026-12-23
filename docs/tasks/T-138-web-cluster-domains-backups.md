---
id: T-138
title: Domains and backups of the cluster in the dashboard, and M32's full test
area: web
status: todo
depends_on: [T-137]
---

# T-138: Domains and backups of the cluster in the dashboard, and M32's full test

## Goal

The dashboard's part of M32, then the milestone's one full run.

## Deliverables

1. The tabs and actions that `supports` turned on (Domains, Backups, copies, the final backup, the backup storage setting) read right for an instance in the cluster: no "server" where there is none, and HTTPS explained as cert-manager's.
2. **New instance from a backup** may pick the cluster, with the volume's size, and says when a backup needs a newer Postgres than the chosen server has, if the API tells.
3. **The removal dialog** offers what `supports` says: a final backup and deleting the backups, not keeping parts.
4. The preview's texts, in the dashboard and the guide, say what works now: no more "no backups yet" or "over HTTP". What comes later is M33's and M34's.

## Acceptance criteria

1. `tsc`, lint and Vitest pass.
2. The browser spec on the `cluster` service also adds a domain, backs up, restores, and creates an instance from that backup.
3. Screenshots at desktop and phone width, light and dark: Domains, Backups, New instance from a backup, the removal dialog.
4. Once, at the very end: the full browser suite, `chart-test.sh`, and the engine's three cluster specs. Rerun only what failed.

## Out of scope

- M33 and M34.

## Notes
