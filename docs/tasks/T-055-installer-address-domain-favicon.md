---
id: T-055
title: Installer finds the public address and changes settings later; Zillsh's favicon
area: platform
status: todo
depends_on: [T-051, T-054]
---

# T-055: Installer finds the public address and changes settings later; Zillsh's favicon

## Goal

The owner's first real install, on AWS EC2, found two gaps:
- The installer printed the instance's private VPC address, which nobody outside can reach.
- A later run ignores `--domain`, so HTTPS can't be added after the first install.

The dashboard also still shows Next.js's default favicon. After this task, a cloud install prints an address that works from outside, a later run can add or change the domain and proxy, and the browser tab shows Zillsh's mark.

## Context

- `install.sh` and `infra/docker/installer-test.sh` (T-051), and T-051's Notes.
- [Decision 0002](../decisions/0002-installer-and-setup-token.md) and its amendment.
- `apps/web/src/app/favicon.ico` (the create-next-app default) and the header's mark in `apps/web/src/components/app-header.tsx`: a "Z" on the primary colour, rounded.

The owner allows this task to edit `apps/web/` for the favicon.

## Deliverables

1. **The public address,** used when there's no domain.
   - A new `--address <IP or host name>` flag. Interactively, a new question asks "The address people use to reach this server", defaulting to the detected address.
   - **Detection:** the default route's source address. If that is private, the installer asks `https://checkip.amazonaws.com` for the public one, and falls back to the private address with today's warning when the lookup fails. It says which address it chose and why.
   - The lookup URL can be overridden for the test only, through an environment variable documented as test-only.
   - The README says the installer makes this one request.
   - It also mentions, when the address came from the lookup, that the cloud's firewall (on AWS, the security group) must allow port 3000, and that the address may change unless it's static (an Elastic IP).
2. **Changing settings on a later run:**
   - **Flags:** `--domain`, `--proxy`, `--email` and `--address` given on a later run now apply, instead of being ignored.
   - **Interactive:** a later run shows the saved settings and asks "Change them? [y/N]". On yes, it asks the questions again with the saved answers as defaults. `--yes` keeps them.
   - **Applying a change:**
     - updates `.env` (`ZILL_DOMAIN`, `ZILL_PROXY`, `ZILL_LETSENCRYPT_EMAIL`, `ZILL_PUBLIC_URL`, `ZILL_WEB_BIND`, `COMPOSE_PROFILES`)
     - keeps the secrets byte-for-byte
     - sets up the new proxy and recreates what's needed, keeping the data
   - **Switching away from Caddy** stops and removes its container. **Switching away from Nginx** removes the `zillsh` site and reloads Nginx, but leaves Nginx installed for other sites.
   - While no account exists, it prints a fresh setup link with the new address.
   - Removing a domain, going back to the bare address, is out of scope. If asked for, it says so plainly.
3. **The favicon:**
   - Replace `favicon.ico` with Zillsh's mark: the header's white "Z" on the primary colour in a rounded square.
   - Use Next's file conventions (`app/icon…`, and `app/apple-icon…` for iOS), in a form every current browser shows. For example, `icon.tsx` with `ImageResponse` renders PNGs at build time.
   - The colour comes from the theme's primary value, not a guess.
4. **Docs:**
   - The README's Install section describes `--address`, changing settings on a later run, and the cloud firewall note.
   - Decision 0002's amendment gains one line for each new behaviour.

## Acceptance criteria

1. **New installer test cases,** each in a fresh container, pass with the existing cases 1 to 9 in one full run:
   - **Private route address, public lookup:** with the lookup pointed at a stub that returns `203.0.113.7`, the link and `ZILL_PUBLIC_URL` are `http://203.0.113.7:3000`. With the stub failing, it falls back to the private address and warns.
   - **`--address 198.51.100.4`:** that address is used and no lookup happens.
   - **A bare-address install, then a later run with `--domain zill.test --proxy nginx --yes`:**
     - `.env` holds the new settings, and its secrets are unchanged.
     - The `zillsh` Nginx site works.
     - The dashboard's port listens only on 127.0.0.1.
     - The account created before still signs in.
   - **A later run switching Nginx to Caddy:** the Nginx site is gone, Caddy holds ports 80 and 443, `ZILL_PUBLIC_URL` is `https://…`, and the data is kept.
   - **An interactive later run answering "n":** nothing changes, and `.env` is byte-identical.
2. **shellcheck** passes. `compose.prod.yml` stays valid with and without the `caddy` profile.
3. **The favicon:**
   - The web lint, unit tests, build and `tsc` pass.
   - On the dev stack, the page's head links the new icon, the icon URL answers 200 with an image type, and `/favicon.ico` is no longer the Next.js default.
   - A screenshot of a browser tab, or of the icon at 32 px, is saved and named in the Notes.
4. **Timings** of the new cases are in the Notes.

## Out of scope

- Removing a domain after it's set.
- Provider-specific metadata APIs. The one lookup covers every cloud.
- A redesigned logo.

## Notes
