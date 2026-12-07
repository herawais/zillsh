---
id: T-033
title: Mail catcher on every server
area: ansible
status: done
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

**Done.** All four acceptance criteria were run and pass, on a test server that was fresh when the task started:

1. ansible-lint: 0 failures, 0 warnings, production profile.
2. `zill-mailpit` is active and enabled, running as a dynamic user. Its only listeners are 127.0.0.1:1025 and 127.0.0.1:8025; ports 1025, 8025 and 1110 are closed on the server's own address.
3. After a deploy with `zill_mail_catcher: true`, `odoo.conf` holds `smtp_server = 127.0.0.1`, `smtp_port = 1025`, `smtp_user = zill_aaaa1111`. A mail sent through that instance's Odoo (`ir.mail_server`, from an Odoo shell as the instance user) is listed by `/api/v1/search?query=tag:zill_aaaa1111` with the tag `zill_aaaa1111`. The fixture installs only `base`, so there is no password reset or mail model to call over XML-RPC.
4. The bootstrap result has `"mailpit_version": "1.34.1"`; the second run reports `changed=0`.

Also checked:
- `POST /api/v1/send` with `Tags` works, and `tag:` search finds the message; an SMTP login name becomes the tag. T-035 relies on both.
- With `zill_mail_catcher: false`, `odoo.conf` has no SMTP lines, Odoo falls back to its own settings (localhost:25), and nothing reaches Mailpit.
- A deploy without the variable fails with "zill_mail_catcher must be true or false".

**Open decision:** used the default for 11: one Mailpit per server, as a systemd service.

**Choices made here:**

- **Mailpit 1.34.1**, the latest release (2026-11-30), because it carries security fixes. Its SHA-256 for amd64 and arm64 matches GitHub's published digests and my own download. It is unpacked as root into `/opt/zill/mailpit/<version>/`, and the unit names that path, so a version change restarts it.
- **`zill-mailpit.service`** uses `DynamicUser` and `StateDirectory`. The messages sit under `/var/lib/private/`, which only root can enter.
- **Mailpit never calls GitHub:** the service runs with `--disable-version-check`, and the bootstrap reads the version with `mailpit version --no-release-check`.
- **POP3 stays off.** Mailpit keeps its default of the newest 500 messages, for the whole server.
- **No SMTP password in `odoo.conf`:** Mailpit accepts any login, including an empty password.
- **`zill_mail_catcher` is required, with no default.** The engine (T-021) must pass it on every deploy.
- **Edits to `server_bootstrap.yml` and the contract's bootstrap entry are minimal** (one role line, one task, one result field), so T-028's rebase stays easy.

**Gaps, for the owner:**

- **Mailpit's API has no authentication.** Any user on the server, instance users in the web shell included, can read every instance's caught mail on 127.0.0.1:8025 and send mail with any tag. Staging copies (T-024) carry production data, so their mail may name real customers. The layout says so. Proposed follow-up: Mailpit's `--ui-auth-file` with a root-only credentials file, read by the engine over sudo. T-035 would then send those credentials.
- **Mail servers set up in an instance's database win over `odoo.conf`.** Someone who adds an outgoing server in a development instance's settings sends real mail. Neutralizing a staging copy (T-024) disables the copied servers.
