---
id: T-143
title: Hardening, first batch
area: ansible, api, engine, web, platform
status: done
depends_on: [T-137]
---

# T-143: Hardening, first batch

## Goal

The owner, 2026-12-23: a first batch of small hardening changes, each a few lines with its test, found by reading the code. They share one branch because each is small and they are released together. Nothing is pushed until the owner releases them.

## Context

- The areas' briefs, and the files each deliverable names.
- [server-layout.md](../architecture/server-layout.md), [playbook-contract.md](../architecture/playbook-contract.md), [domain-model.md](../architecture/domain-model.md), [docs/api/README.md](../api/README.md), [docs/kubernetes.md](../kubernetes.md).

## Deliverables

One commit each.

1. **ansible:** a copy's files change owner without following links (`roles/odoo_instance/tasks/copy.yml`). Removing an instance keeps a certificate that any other site of the server names, Zillsh's own dashboard included (`delete_certificates.yml`).
2. **api:** only the first account, the one that set Zillsh up, is offered "This server" and "This cluster", and adds them. Any other account gets `{available: false}` and 403.
3. **api:** no instance takes Zillsh's own host name, `ZILL_PUBLIC_URL`'s, as its host name or as a domain: 409.
4. **api:** a change (any method but `GET`, `HEAD`, `OPTIONS`) whose `Sec-Fetch-Site` is neither `same-origin` nor `none` gets 403. Requests without that header pass, as webhooks do.
5. **engine:** an error on the input of a shell's or rclone's child process has a listener.
6. **engine, cluster:** the check fails, where it warned, when the instances' namespace lacks `pod-security.kubernetes.io/enforce=restricted`.
7. **engine, cluster:** every read of a container's output has a size limit, and a step that prints more still gives its result.
8. **engine, cluster:** a run is carried out only on the instance Zillsh's records name for it.
9. **web:** every answer carries `Content-Security-Policy: frame-ancestors 'none'` and `X-Frame-Options: DENY`.
10. **web:** the page to return to after login is decided on the parsed address, and is always this dashboard's.
11. **platform:** with Docker, Redis asks for a password (`compose.prod.yml`, `install.sh`, `.env.example`), also on an install from before it.
12. **docs:** the Kubernetes guide says that to NFS all instances are one user, and no longer lists the network rules among what the check covers.

## Acceptance criteria

1. **Fast checks:** the API's lint, `tsc` and the unit and API tests of what changed pass; the dashboard's `tsc`, eslint and `login-form.test.tsx` pass; `ansible-lint` and `shellcheck` pass.
2. **The API's tests** show each rule: `this-server` and `this-cluster` (a later account with a team of its own gets `{available: false}` and 403), `domains` (409 for Zillsh's own host name, as a domain and for a new instance), `auth` (403 for `same-site` and `cross-site`, and what passes).
3. **The engine's unit tests** show: a write to a child that has ended is no uncaught exception; a result printed after more than one read holds is still found; a run whose variables name another instance changes nothing.
4. **The installer test, case 4,** passes: a fresh install's Redis asks for its password, which is no argument of its process, and an install whose `.env` has no `REDIS_PASSWORD` gets one on its next run.
5. **The browser test `auth.spec.ts`** passes, with its new check of the two headers.
6. **The slow specs** (deploys on the test server, the cluster's four specs, the full browser suite) run once before the merge or at the milestone's end, as the owner decides.

## Out of scope

- An outgoing network policy for instances' pods, limits on CPU, disk and connections, and binding every job to its run on servers: each is a task of its own.
- Any change to how releases are published.

## Notes

**Handed off on 2026-12-24.** Branch `api/T-143-hardening-batch-1`: 13 commits on `main` at `e0d3801` (T-139 merged), rebased on it rather than merged, since nothing was pushed. Nothing is pushed, and the merge is the coordinator's.

**Done:** all twelve deliverables, one commit each (1 is one commit for both ansible changes), and this file with its row in `README.md`.

**Checks:**

- **The API's whole suite,** with `testserver`, `mirror` and `s3` up, on the rebased code: 100 files passed and 5 were skipped, 687 tests passed and 24 were skipped, 2436 s. The skipped files are the cluster's four and `server-create-cloud.spec.ts`, whose services were not up. It includes the deploy specs of both ansible changes: `instance-jobs.spec.ts` (a copy) and `instance-domains.spec.ts` (a removed domain's certificate).
  - The run of 2026-12-23 had 16 failures: it ran without the test server and S3. With them, none fails.
- **The cluster's four specs,** one after the other, with `cluster`, `testserver` and `s3` up: all four passed, and none needed a second run: `cluster-check` (4 tests, 77 s), `cluster-instance` (1 test, 846 s), `cluster-domains` (8 tests, 499 s) and `cluster-backups` (9 tests, 1275 s).
- **The browser test `auth.spec.ts`,** with its setup project: 7 passed, the new check of the two headers on `/login`, `/` and `/api/health` among them.
- **The dashboard's whole Vitest run:** 88 files, 570 tests passed, before the review's changes. After them, `login-form.test.tsx` (13 tests) and the forwarder's `route.test.ts` (3 tests) passed again.
- **Fast checks:** the API's lint, `tsc` and prettier, and the dashboard's `next typegen`, `tsc` and eslint, are clean on the final code. `ansible-lint` (production profile) and `shellcheck` (`install.sh`, `scripts/release.sh`, `installer-test.sh`) passed on 2026-12-23; since then `copy.yml` changed in a comment only.
- **The installer test, case 4:** all checks passed on 2026-12-23, 294 s. Not run again: since then `install.sh` and `installer-test.sh` are unchanged, and `compose.prod.yml` changed in a comment only.
- **`shell-sessions.spec.ts` fails** with "write EPIPE" when the listener is taken out, and the three spellings the review added to `login-form.test.tsx` failed before the change that answers them.
- **By hand, in throwaway containers:**
  - **Redis** from `compose.prod.yml` alone: healthy, `NOAUTH` without the password, `PONG` with it, runs as user `redis`, and the password is not among its process's arguments.
  - **The two framing headers** in Chromium, Firefox and WebKit: a page that carries them is refused inside another page's frame, and its own `srcdoc` frame (the mail viewer's kind) still shows.
  - **Deliverable 4 in Chromium, through the dashboard's forwarder,** with the dashboard at one host under `zill.localhost` and a second page at another: the dashboard's own page logs in (`Sec-Fetch-Site: same-origin`, 200) and out (204); the other host's page gets 403 and the session stays.

**A limit of deliverable 4:** a browser sends `Sec-Fetch-Site` only to an address it trusts, which is HTTPS or localhost. A dashboard reached over plain HTTP gets no such header, so there the rule adds nothing to what the session cookie and the JSON rule already do. Comparing the request's `Origin` with the host the dashboard was reached at would cover it; that needs the forwarder to pass that host on, and is a task of its own.

**The review** (the coordinator, at `660cefa`) found one thing to fix, in deliverable 10: the path that is returned is itself parsed again when it is opened, so it is now checked as it will be read. It also asked for less explanation in three comments. Both are in the commits they belong to. I added one assertion to the forwarder's test: `Sec-Fetch-Site` reaches the API, which deliverable 4 relies on.

**What changes for people who use Zillsh:**

- Only the account that set Zillsh up can add "This server" or "This cluster". A cluster or server already added stays as it is.
- A cluster whose namespace lacks the label fails its next **Check again**, with the command that adds it. A cluster already Ready stays Ready until then.
- With Docker, the next run of the installer, an update from the dashboard included, writes `REDIS_PASSWORD` to `.env` and starts Redis and the API again. A `.env` kept by hand needs the line before the upgrade.
- A change sent with a browser's cookie from another site's page gets 403. Clients that are no browser are unaffected.
- Zillsh's own host name is refused as an instance's host name or domain, with 409.

**Decisions where the task left a choice:**

- **A read of a container's output is at most 10 MB.** A read that reaches it counts as "prints too much", as 5 MB of lines did before; from then on only the container's last 20 lines are read, for its result and its reason. The limit is counted as reached 4 KiB early, in case Kubernetes cuts a little short.
- **Redis runs as user `redis` in `compose.prod.yml`:** the image drops root by itself only when its command is `redis-server`, and the password on stdin needs `sh`.
- **The installer test's "older install"** is an install whose `.env` lost its `REDIS_PASSWORD` line, not one from an older release: its Redis already had a password. The step that adds the line is what it shows.
- **A request without `Sec-Fetch-Site` passes,** as the deliverable says: webhooks, the dashboard's own server and scripts send none.
