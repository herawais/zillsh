---
id: T-004
title: Ansible bootstrap
area: ansible
status: done
depends_on: [T-001]
---

# T-004: Ansible bootstrap

## Goal

The Ansible project exists and its first playbook, `server_bootstrap`, turns the test server into a Zill-managed server.

## Context

- [infra/ansible/AGENTS.md](../../infra/ansible/AGENTS.md): target layout and conventions
- [playbook-contract.md](../architecture/playbook-contract.md): the rules every playbook follows, and the `server_bootstrap` entry
- [server-layout.md](../architecture/server-layout.md): the Server-wide section
- [open.md](../decisions/open.md): decisions 1 and 2

## Deliverables

- `infra/ansible/ansible.cfg`, an ansible-lint config, and `requirements.yml` if collections are needed.
- `playbooks/server_bootstrap.yml` and the roles it needs, following the playbook contract.
- A documented command that runs the playbook against `testserver` the same way the engine will: an inventory file, a variables file and a result file.
- The **Commands** section of `infra/ansible/AGENTS.md`, filled in.
- If you had to deviate from the contract or the layout, change those docs in the same branch and say so in Notes. You own both files.

## Acceptance criteria

1. `dc run --rm dev ansible-lint infra/ansible` exits 0.
2. Against a factory-fresh test server (`dc down -v`, then `dc up -d --wait testserver`), the playbook exits 0.
3. Run again straight away, it exits 0 and reports `changed=0`.
4. The result file holds `ubuntu_version`, `postgres_version`, `nginx_version` and `uv_version` with the values really installed.
5. On the test server: `systemctl is-active postgresql nginx` prints `active` twice; `/opt/zill/src` and `/opt/zill/instances` exist; the group `zill` exists; `uv --version` works.
6. Run without `zill_result_file`, the playbook fails in its first task with a message naming the variable.

## Out of scope

Odoo source, instances, certificates, anything per instance. Those start in M2.

## Notes

**Done.** All six acceptance criteria were run and pass. On a fresh test server the first run makes 12 changes; the second exits 0 with `changed=0`. The result file matched the server: Ubuntu 24.04, Postgres 16, Nginx 1.24.0, uv 0.13.13.

**Open decisions:** used the defaults for 1 (Ubuntu 24.04 only, as `common_ubuntu_releases`) and 2 (Ubuntu's own Postgres package).

**Choices made here:**

- **Only `ansible.builtin` modules,** so there is no `requirements.yml` and nothing to install from Galaxy.
- **uv comes from its GitHub release,** checked against the published SHA-256, unpacked into `/opt/zill/uv/<version>/` and linked from `/usr/local/bin`. Changing `uv_version` installs the new version beside the old one and switches the links. Added to the server layout.
- **The play skips automatic fact gathering,** so the `zill_result_file` check really is the first task and fails before connecting.
- **Writing the result file is marked `changed_when: false`.** It reports to the engine and changes nothing on the server; without this, every run would count one change.
- **`interpreter_python = auto_silent`** rather than a fixed path: tasks delegated to the control side must find the control side's Python, which a fixed server path would break.
- **Postgres and Nginx are installed but not configured.** Default sites and settings stay as Ubuntu ships them.

**Outside my area, for the owner to review:** the test server's management user was `zill`. Its private group is also `zill`, the shared group every instance joins, so instance users could have read that user's home. The test server now uses the image's own `ubuntu` user, as Ubuntu cloud servers do (`infra/docker/testserver.Dockerfile`, the root `AGENTS.md`, a comment in `compose.dev.yml`). The bootstrap also refuses any server with a user named `zill`, and the server layout says why. I checked that guard by hand.

**For the next agents:**

- **Engine (T-005):** `run-on-testserver.sh` is a working reference for the run folder, inventory and SSH options. The playbook prints a harmless warning on a server's first run: "Module remote_tmp /root/.ansible/tmp did not exist and was created with a mode of 0700".
- **M2:** tasks that `become_user` an instance user will need the `acl` package, or a `remote_tmp` readable by that user.
- **Platform:** every compose command in a second checkout warns that `zill-pnpm-store` "was created for project …". It is the shared pnpm store working as intended. Making the warning go away would need `external: true`, which forces everyone to create the volume by hand first.
