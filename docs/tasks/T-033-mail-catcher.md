---
id: T-033
title: Mail catcher on every server
area: ansible
status: todo
depends_on: [T-018]
---

# T-033: Mail catcher on every server

## Goal

Mail sent by development and staging instances never leaves the server: it is caught, tagged with the instance that sent it, and readable through Zill.

## Context

- [infra/ansible/AGENTS.md](../../infra/ansible/AGENTS.md)
- [server-layout.md](../architecture/server-layout.md), [playbook-contract.md](../architecture/playbook-contract.md)
- [open.md](../decisions/open.md): decision 11

## Deliverables

- **Mailpit** (pinned, checksum verified) installed by `server_bootstrap` as a systemd service, listening only on 127.0.0.1: SMTP on 1025 and its API on 8025, with SMTP authentication accepted from any user and the user name added as a tag (so each instance's mail carries `zill_<id>`). Its version in the result.
- **`instance_deploy`** gains `zill_mail_catcher` (`true` for development and staging, `false` for production). When true, `odoo.conf` sends mail to 127.0.0.1:1025 with the user `zill_<id>`; when false, Odoo's own outgoing mail settings apply.
- **The layout and the contract** describe both.

## Acceptance criteria

1. ansible-lint passes on the production profile.
2. On the test server, Mailpit runs as a service and answers only on 127.0.0.1.
3. A mail sent from a deployed instance with `zill_mail_catcher: true` (for example by resetting a user's password through Odoo, or with XML-RPC) appears in Mailpit's API tagged `zill_<id>`.
4. The `server_bootstrap` result includes `mailpit_version`, and a second run reports `changed=0`.

## Out of scope

Reading mail from the dashboard (T-035, T-036).

## Notes
