---
id: T-138
title: Domains and backups of the cluster in the dashboard, and M32's full test
area: web
status: done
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

Done on 2026-12-23.

### Results

1. `tsc`, lint: clean. The dashboard's Vitest: 564 passed in 88 files.
2. `e2e/cluster.spec.ts` adds the cluster, creates an instance, gives it three domains (one gets its certificate, one is refused, one isn't in DNS and waits), backs up, restores, creates a second instance from that backup, stops, starts and removes: 13 to 14 minutes, passed whole twice.
3. Screenshots, at 1440 and 390, light and dark: Domains, a certificate's error, Backups, Restore, New instance from a backup, the removal, and the pages T-134 had. In the worktree's `test-results/T-138/`, not committed.
4. Once, at the end, with what failed run again:
   - **The browser suite,** 102 tests: 89 passed and 13 are skipped unless asked for (screenshots), but **not in one run**. The first run stopped at `live.spec.ts`, the first visit to Instances: its page answered after 3.2 s while `next dev` rebuilt, and the click led nowhere. It passed in the second run, on a new stack, which stopped at `monitoring.spec.ts`: the bell had 2 unread, not 1, as the test server reports the memory of Docker's whole machine and that was over 90 % full. From there each project ran by itself, in the suite's order, on that same stack. All passed the first time but `cluster` and `layout`. `cluster` failed four times before it passed: the machine ran out of memory in the build; the test authority, killed by that, had lost its account; the cluster had been set up again with only one of its three volumes deleted; and the spec measured the page before the popover had followed the window, now fixed in the spec. `layout` met two teams with one name, left by the second run of `monitor`.
   - **`chart-test.sh`:** 64 of 64, in 717 s.
   - **The engine's three cluster specs:** 17 of 18 tests in 50 minutes. `cluster-backups` (9, 23.5 minutes, with the changed `switchTo`) and `cluster-instance` passed; one of `cluster-domains` failed, on a fault in the engine, fixed below. Run again with the fix: `cluster-domains` (8), `cluster-instance` (1) and the cluster's unit tests (29) passed, in 28.5 minutes. `cluster-backups` was not run again, as it never recovers an interrupted run. The browser suite and `chart-test.sh` ran before this fix.

### Choices

- **`supports` decides, wording looks at the kind,** as in T-134. `https` of `GET …/domains` says if domains can have certificates; `renewCertificates` if Zillsh can renew one that is issued. In the cluster the menu offers only Get certificate, for one that is missing.
- **"Waiting",** without red, for a certificate that cert-manager is still working on; "Failed" for one refused. The API says `failed` for both, so `certificateWaiting` (`lib/cluster.ts`) reads the beginning of the error: "Waiting for" or "cert-manager doesn't have it yet".
- **A certificate's error** opens whole in a popover, wrapped, with what comes next. On servers too, where it was a tooltip a phone can't show.
- **New instance from a backup** offers the cluster and its volume's size. As the API doesn't tell a backup's Postgres version, the server's hint says that a backup made in the cluster needs Postgres 18, which Ubuntu 26.04 has.
- **Restore** says that the data are neutralized off production in the cluster only, and that a stopped instance stays stopped.
- **The guide's advice changed:** "Back up what you can't lose, to a storage outside the cluster" replaces "Don't put anything you can't lose in it".
- "Waiting for the server" on a queued update is now "Waiting for its turn", for servers as well.

### Fixed outside the dashboard

- **`clusterError`** (`engine/cluster/cluster-client.ts`): a request to Kubernetes that timed out was taken for an HTTP status, as a `DOMException` has the number 23 as its `code`. A run then failed with "Kubernetes answered 23" where it should have asked again. With a unit test.
- **An interrupted run could leave a domain on HTTP** (`putRight` in `cluster-instances.ts`, since T-136). After a restart of Zillsh, it read the certificates before it put the Ingress back, so a domain the run had left out lost HTTPS until the instance's next run. It now puts the Ingress back first, and waits up to a minute for the certificates it has on record. The test had passed while Nginx's pods from before still answered; it now also checks that the site didn't change.

### What M33 needs

- `supportsOf` for logs, web shell, metrics, caught mail and "Log in as": tabs and actions appear by themselves. The preview's texts are in Add server, New instance's server hint and [the guide](../kubernetes.md).
- `e2e/cluster.spec.ts` lists the tabs, so it fails when one is added.

### Found, not changed

- **For 1 to 3 seconds after a run that switched Odoo has succeeded,** one of the two Nginx pods may still answer 502, until it looks up Odoo's new pod. The spec asks again.
- **"2 certificates failed"** in a run's notice counts one that only waits. The words are the API's.
- **"A backup of … is queued."** stays on the page after the backup has succeeded, until one leaves it: every action's notice does, on servers too.
- **If the dev cluster's test authority restarts by itself,** no certificate is issued until the service `cluster` is restarted, as the authority forgets its accounts.
- **The dev stack with the cluster** needs about 5 GB for the browser suite. With another project's 5 to 6 GB beside it, Docker's 11.7 GB ran out.

### Not checked

- Production in the cluster in a browser, and a restore into a stopped instance: unit tests only.
- A backup made in the cluster started on a server from the dashboard.
- A certificate whose renewal fails in the cluster: unit test only.
- An amd64 cluster, several nodes, a real certificate authority.
