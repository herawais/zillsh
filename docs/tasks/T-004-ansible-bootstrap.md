---
id: T-004
title: Ansible bootstrap
area: ansible
status: todo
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
