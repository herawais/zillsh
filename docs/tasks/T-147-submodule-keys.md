---
id: T-147
title: Private submodules
area: ansible, engine, api, platform, web
status: done
depends_on: [T-146]
---

# T-147: Private submodules

## Goal

[Decision 0018](../decisions/0018-submodule-keys.md): an instance's repositories can have private submodules, on servers and in the cluster. One branch for every area, at the owner's word. Nothing is merged, pushed or released from it.

## Context

- [Decision 0018](../decisions/0018-submodule-keys.md), and each area's `AGENTS.md`.
- Servers: `infra/ansible/roles/odoo_instance/tasks/repositories.yml` and `main.yml`, `playbooks/instance_deploy.yml`, [playbook-contract.md](../architecture/playbook-contract.md), [server-layout.md](../architecture/server-layout.md).
- Cluster: `infra/docker/odoo/bin/fetch`, [runtime-image.md](../architecture/runtime-image.md), `apps/api/src/engine/cluster/cluster-instances.ts`.
- API: `apps/api/src/modules/instances/` (`entities.ts`, `repositories.service.ts`, `instances.service.ts`), a backup's record in `modules/backups/`, `apps/api/src/engine/processors/instance-jobs.ts`.
- Dashboard: the team's Settings, `attach-repository-dialog.tsx` and the instance's repositories.

## Deliverables

1. **The wrapper,** one file that servers and the runtime image share, as `odoo_zip.py` is. It gets what git gives ssh, and chooses the key as decision 0018 says. Compared: user, host without case, port (22 when absent), and path without a leading slash, a trailing slash or a final `.git`. It never prints a key. Tell git it is OpenSSH (`GIT_SSH_VARIANT=ssh`), or git tests an unknown wrapper first.
2. **ansible:** each of `zill_repositories` takes an optional `submodule_keys`, a list of `url` and `deploy_key`, `no_log`. Without it, everything is as before. The key files are removed when the run ends, whether it succeeds or fails, and a run first removes what a killed one left. The steps that put checkouts back after a failure use the keys too. The contract says all this.
3. **The runtime image's `fetch`:** the same, from the mounted keys folder, never from `fetch.json`.
4. **api:** a migration; the team's keys: list, add (an SSH URL, checked as a repository's is; one per URL as the wrapper compares them), delete; a repository's chosen keys, set when attaching and changed later. Scoped to the team, owners and admins only. Deleting a key in use answers 409 and names the instances, unless confirmed. Activity records adding and deleting. A backup's record keeps the choice, never a key. `openapi.json` and the domain model follow.
5. **engine:** a run gets only the keys its repositories chose, on servers and in the cluster.
6. **web:** "Submodule keys" in the team's settings: add by URL, copy the public key, with the steps for GitHub, delete with a confirmation. On a repository, attached or being attached, the choice of keys, shown only when the team has some, with a way to add one. In the terms and components the dashboard has.
7. **Docs:** the roadmap's "Per-submodule deploy keys" and decision 0004's line on it corrected to point to decision 0018; the README's features; CHANGELOG Unreleased, crediting @onurugur's proposal, issue 5.

## Acceptance criteria

1. **The wrapper's unit test:** `git@host:path` and `ssh://` with and without a port, with and without `.git`, another user, host case, two paths that start the same, no match, and a path with a quote or a space.
2. **A real deploy on the test server** of a parent with two private submodules, one of them nested in the other, and one relative URL (`../shared.git`), where each key reads one repository only: it fails without the keys, naming the submodule's URL, and leaves the instance as it was; it succeeds with them, at the pinned commits; no key file is left after either, and no key is in the run's log.
3. **The same in the cluster,** through the engine, without the failure's details on files.
4. **A key the repository didn't choose never reaches the run:** a submodule that needs it fails.
5. **The API's tests:** the team's scope, the roles, one per URL, 409 in use, the private key never returned, and an instance from a backup keeps the choice.
6. **A browser test** adds a key, chooses it on a repository and deletes it; screenshots in light and dark, and at phone width.
7. `ansible-lint`, both apps' lint, `tsc` and prettier, both apps' whole unit suites, the deploy and cluster specs that attach repositories, and `odoo-test.sh` pass.

## Notes


**Decisions taken, each the careful default:**

- **The keys are on a server only during the checkout,** in `.ssh/submodules/` of the instance's home, not for the whole run. The next deploy first removes what a killed run left there.
- **The parent's own fetch no longer recurses into submodules.** Otherwise git fetches changed submodules from the URLs of the previous checkout, before the keys are there. Submodules come with the checkout only.
- **Putting the checkouts back** after a failure now has the repositories' own keys too. Before, it had no key at all.
- **A choice is a list of the keys' ids,** on the repository and in a backup's record. A key deleted and added again for the same URL has to be chosen again. A backup recorded before this has no choice, so its new instance has none.
- **Choosing or deleting a key queues no update:** the next one uses the choice.
- **Developers can't list the keys** (403), but a repository's `submoduleKeyIds` are in its answer for every role, as ids only.
- **Another team's key, or one that is gone, is 404** when chosen, and nothing changes. A repository chooses 100 keys at most.
- **HTTPS and Enterprise repositories** may choose keys too: a public repository can have a private submodule.
- **The first key is added in Settings:** a repository shows the choice only while the team has a key, as the task asks.

**Known limits, as before this task:**

- On a server, a nested submodule whose URL changes keeps the old URL in a checkout that has it already, since git syncs before it updates.
- A failed checkout may leave the folder of a new submodule, which no module path uses.

**Found on the way:** `migration:generate` also proposes a default for `team_integrations.zones`, which this task does not touch. It is left out here.

**Results (2026-12-25):**

- 1: `infra/ansible/tests/test_submodule_ssh.py`, 6 tests passed, on real git with a stand-in for ssh.
- 2, 3 and 4: `apps/api/src/engine/processors/submodule-keys.spec.ts`, on the test server (7.4 min) and in the cluster (17.3 min), both passed. No key chosen fails on `middle`, one chosen fails on `shared`, both chosen deploy the pinned commits, and pins that move are followed.
- 5: `apps/api/test/submodule-keys.e2e-spec.ts` passed.
- 6: `apps/web/e2e/submodule-keys.spec.ts` passed, with what it depends on (32 tests). Run alone again after two fixes: a clipped list of keys, and a check of the page's width that didn't wait for a resize. The whole browser suite, the layout walk included, was not run.
- 7: lint, `tsc`, prettier (the api has it, the web app doesn't) and `ansible-lint` are clean. The web's unit suite passed: 595 tests. `odoo-test.sh` passed. The api's whole suite, without the spec of 2 to 4: 780 of 788 passed at first, and the 8 others when run again:
  - Three counted the migrations, and now count this task's.
  - One in `backup-jobs.spec.ts` is unsteady on `main` too: T-146's message lists the missing files with Ansible's `difference`, whose order changes from run to run ("filestore.tar.gz or database.dump"), and the test wants one order. Not changed here.
  - One in `instance-tools.spec.ts` followed from it: the instance that failure left behind answers for the same host name.
  - Three in `cluster-check.spec.ts` want a cluster without instances, and `cluster-backups` and `cluster-instance` leave one each. They passed once those were removed.

**The coordinator's review, 2026-12-25:** the order of a backup's missing files (T-146's `find.yml`) is fixed on this branch: `backup-jobs.spec.ts`, 4 passed. The whole browser suite passed on a fresh stack, without the cluster's spec, whose service wasn't started, and the screenshots.
