---
id: T-079
title: The installer also prints the setup link for this machine
area: platform
status: ready
depends_on: [T-078]
---

# T-079: The installer also prints the setup link for this machine

## Goal

The owner (2026-12-11): when the installer shows the setup link, it also shows it with `localhost`, for someone testing Zillsh on their own machine.

## Context

- `install.sh`:
  - its `box` helper
  - the lines after `api_cli setup-token`, where the link is printed
  - `WEB_PORT`, `domain` and `address`
- `infra/docker/installer-test.sh`:
  - `link_in` takes the **last** link in a log, so a second link printed after the first would break every case that reads it
  - case 1 checks the printed link
- Without a domain, the dashboard listens on port 3000 on every address, so `http://localhost:3000` reaches it from the machine itself. With a domain, it listens on 127.0.0.1 only behind Nginx or Caddy.

## Deliverables

1. **The box gets two more lines, without a domain only:** "Or, in a browser on this machine:", then the same link with `http://localhost:<port>` in place of the public address.
   - **Same token:** it's the same link with the same token, so it still works once.
   - **Skip it** when the address given is already `localhost` or `127.0.0.1`.
   - **With a domain, the box is unchanged.**
   - **Both modes:** Docker and native.
2. **The installer test:**
   - `link_in` reads the first link.
   - Case 1 also checks the localhost line: it's printed, and it's the same link with `http://localhost:3000`.
   - A case with a domain checks that there's no localhost line.

## Acceptance criteria

1. **shellcheck passes** on `install.sh` and the installer test:
   ```
   docker compose -f compose.dev.yml run --rm --no-deps -T dev sh -c 'bash -n install.sh && shellcheck install.sh infra/docker/installer-test.sh'
   ```
2. **The installer test passes cases 1, 13 and 17,** once, after all the work is done:
   - case 1: Docker, no domain
   - case 13: a later run adds a domain
   - case 17: native, no domain

   Commit before testing, since the test installs from the branch's last commit. Fix what fails and rerun only that case.

## Out of scope

- Any change to the API, the dashboard, or the setup link itself.

## Notes
