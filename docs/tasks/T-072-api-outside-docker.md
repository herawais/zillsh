---
id: T-072
title: The API runs outside Docker
area: api
status: todo
depends_on: [T-071]
---

# T-072: The API runs outside Docker

## Goal

The API and engine run as plain Node processes on a host, as the native install (T-073) will run them, with nothing that assumes Docker. Docker mode behaves exactly as before.

## Context

- [Decision 0005](../decisions/0005-install-without-docker.md), points 6 and 8.
- `apps/api/src/main.ts` and `config/config.ts` (`PORT`, and the API binds every interface today).
- `apps/api/src/cli.ts` (`setup-token`, `this-server-key`) and `modules/servers/this-server-key.ts` (`THIS_SERVER_HOST` is `host.docker.internal`).
- `infra/docker/api.Dockerfile`: how the image runs migrations (`typeorm migration:run -d dist/data-source.js`) and sets `ZILL_ANSIBLE_DIR` and `PATH` for Ansible.
- The engine's Ansible runner and SSH tools: where they write temporary files, keys and `known_hosts`, and what they expect on `PATH`.

## Deliverables

1. **Bind address.** An optional `HOST` setting, default `0.0.0.0` (today's behaviour), that the API listens on. Native mode sets `127.0.0.1`.
2. **"This server"'s host.** `ZILL_THIS_SERVER_HOST`, default `host.docker.internal`, replaces the constant. A wrong value (empty, or not a host name or IP) fails startup and the CLI with a message naming the variable.
3. **Migrations from a plain checkout.** A CLI command, `node dist/cli.js migrate`, applies pending migrations and exits, so a systemd unit can run it before the API starts. The image may keep its own command.
4. **Nothing assumes the container:**
   - Check every path the engine writes or reads (temporary files, SSH keys, `known_hosts`, Ansible's directory and home) and every program it runs (`ansible-playbook`, `ssh`).
   - Each must work for a non-root system user with its own home, given `ZILL_ANSIBLE_DIR` and a `PATH` with the venv's `bin`.
   - Fix what doesn't, and list what you checked in Notes.
5. **Docs:** `.env.example` and `docs/api/README.md` (or wherever the API's settings are listed) describe `HOST` and `ZILL_THIS_SERVER_HOST`.

## Acceptance criteria

1. **Unit tests:**
   - the new settings, with their defaults and refusals
   - `migrate` on an empty database, then again with nothing to apply
2. Lint, `tsc`, the unit tests and the build pass.
3. **The API e2e suite passes** without the deploy specs, which this task doesn't touch.
4. **A run outside the container:**
   - In the `dev` service, as a non-root user, run the built API with `HOST=127.0.0.1` and `ZILL_ANSIBLE_DIR` set.
   - `migrate` applies the migrations, `/health` answers, and `setup-token` prints a link.
   - Record the commands in Notes.

## Out of scope

- The installer (T-073).
- Any change to Docker mode's behaviour or images.

## Notes
