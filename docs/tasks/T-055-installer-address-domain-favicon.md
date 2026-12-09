---
id: T-055
title: Installer finds the public address and changes settings later; Zillsh's favicon
area: platform
status: done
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

### What was done

- **The public address** (`install.sh`):
  - The default route's address is used when it's public.
  - When it's private, the installer asks `https://checkip.amazonaws.com`, with a 5 s timeout, and takes the answer if it is a public IPv4. This is its only request outside the install.
  - If the lookup gives nothing usable, it falls back to the private address with the existing warning, which now also suggests `--address`.
  - It prints which address it chose and why. For example: "Address: 203.0.113.7. This server's own address, 172.31.11.45, is private; checkip.amazonaws.com sees its public one as 203.0.113.7."
  - **`--address <IP or host name>`,** and the question "The address people use to reach this server" (asked only without a domain, defaulting to the detected address), set it outright, with no lookup.
  - **After a looked-up address,** it warns that the cloud's firewall (the security group on AWS) must allow TCP port 3000. It also says that the address may change unless it's static (an Elastic IP), and then to rerun with `--address`.
  - **Test-only override:** `ZILLSH_TEST_LOOKUP_URL` replaces the lookup URL. The header of `install.sh` documents it as test-only.
  - **Waiting for the dashboard** now happens on 127.0.0.1 rather than at the public address. A public address behind NAT, or a test's fake one, may not answer from the server itself.
- **Changing settings on a later run** (`install.sh`):
  - **Flags:** `--domain`, `--proxy`, `--email` and `--address` now apply on a later run.
  - **Interactive:** without such flags, a later run shows the saved settings and asks "Change them? [y/N]". On yes, it asks the questions again with the saved values as defaults, then shows the new settings to confirm. `--yes`, or no terminal, keeps the settings.
  - **Applying a change:**
    - **Leaving Caddy:** `docker compose --profile caddy rm --stop --force caddy` stops and removes its container. Its certificate volume stays.
    - **Leaving Nginx:** removes the `zillsh` site from `sites-enabled` and `sites-available`. Nginx stays installed. It is reloaded if it still serves other sites, or stopped and disabled if only its package's `default` site is left, so it frees ports 80 and 443 for Caddy.
    - **`.env`:** `env_set` then rewrites the six settings lines (`ZILL_DOMAIN`, `ZILL_PROXY`, `ZILL_LETSENCRYPT_EMAIL`, `ZILL_PUBLIC_URL`, `ZILL_WEB_BIND`, `COMPOSE_PROFILES`) one by one, so the secrets' lines stay byte for byte.
    - **Recreating:** `compose up -d --build --wait` recreates what changed and keeps the volumes.
    - **Setup link:** while no account exists, a fresh link with the new address is printed.
  - **Refused before anything changes:**
    - switching to Caddy while Nginx serves other sites on 80 and 443
    - going back from a domain to a bare address, which says so plainly
  - **The Nginx site** is rewritten when the domain changes, then certbot runs for the new domain. A switch to Nginx starts at `http://<domain>` until certbot has a certificate. (While writing it, I caught that a switch from Caddy would otherwise have kept `https://`.)
- **The favicon** (`apps/web/`, with the leave given):
  - `src/app/favicon.ico` is removed.
  - **`src/app/icon.tsx`** (32 px) and **`src/app/apple-icon.tsx`** (180 px, square, since iOS rounds it) render the header's white Z on the primary colour, with the header's rounded corners, as PNGs with `ImageResponse`. They are prerendered at build time (○).
  - **The colours** come from `src/lib/brand-mark.tsx`, which reads `--primary` and `--primary-foreground` from the `:root` block (the light theme) of `globals.css`: `#4338ca` and `#ffffff` today. `brand-mark.test.ts` checks it reads `:root` and not `.dark`.
  - **`src/proxy.ts`** now leaves `/icon` and `/apple-icon` alone. Otherwise a visitor without a session, on the login and setup pages, would get a redirect instead of the icon.
- **Docs:** the README's Install section covers the address question and `--address`, the one lookup request, the cloud firewall and a static address, and changing settings later. Decision 0002's amendment gains points 5 and 6.

### The installer test
- **No real lookup, ever.** Every case passes `ZILLSH_TEST_LOOKUP_URL`: by default `http://127.0.0.1:9/`, a closed port that fails at once. In cases 10 to 12 it points at a stub inside the test container: Python's `http.server`, started with `systemd-run` on 127.0.0.1:8099, answering `/ip` with the address given and logging each request to the journal. The checks count those requests.
- **New cases, each in a fresh container:**
  - 10: the public address from the stub
  - 11: the stub answering 404, so the fallback
  - 12: `--address`, with no lookup
  - 13: a bare install, then a later run with `--domain zill.test --proxy nginx --yes`
  - 14: a later run switching Nginx to Caddy, and another back to Nginx
  - 15: an interactive later run answering "n"
- **Byte for byte:** `.env`'s secrets are compared as the SHA-256 of their two lines. The rest of the file, besides the six settings lines, is compared the same way.
- **Case 2's later run** now asks one question, "Change them?", and nothing else. Its first run answers the new address question.

### Evidence

1. **The full installer run, cases 1 to 15 in one sequence** (`infra/docker/installer-test.sh`), after rebasing onto `main` (`8483966`): **89 checks, all passed**, in 23 min (13:16:20 to 13:39:18 UTC).

   | Case | Checks | Time |
   |---|---|---|
   | 9. shellcheck on both scripts; `compose.prod.yml config` with and without `caddy` | 3 | 1 s |
   | 3. Without Docker | 3 | 9 s (cold) |
   | 8. Other host | 3 | 0 s (cold) |
   | 1. Default, `--yes` | 7 | 174 s (cold: Docker install and both image builds) |
   | 2. Questions through `script`; the later run asks only "Change them?" | 11 | 50 s |
   | 4. Second run after the account exists | 6 | 50 s |
   | 5. Two runs before any account | 3 | 46 s |
   | 6. Nginx | 7 | 64 s |
   | 7. Caddy | 5 | 93 s |
   | **10.** The stub says 203.0.113.7: the link and `ZILL_PUBLIC_URL` are `http://203.0.113.7:3000`; it says why; the firewall and Elastic IP note; one lookup | 6 | 46 s |
   | **11.** The stub fails (404): the private address, "gave no public address", the private-address warning; the lookup was tried | 5 | 46 s |
   | **12.** `--address 198.51.100.4`: the link and URL use it; "from --address"; 0 lookups | 5 | 64 s |
   | **13.** A bare install and account, then `--domain zill.test --proxy nginx --yes`: the new settings in `.env`; secrets and the rest of `.env` unchanged byte for byte; the zillsh site serves the dashboard; port 3000 only on 127.0.0.1; the earlier account signs in | 8 | 75 s |
   | **14.** Nginx to Caddy: the site gone; Nginx installed but stopped; Caddy alone on 80 and 443; `https://zill.test`; secrets unchanged; account signs in. Then back to Nginx: Caddy's container gone; the site works again; `http://zill.test` until a certificate; secrets unchanged; account signs in | 14 | 107 s |
   | **15.** An interactive later run answering "n": shows the settings and "Change them? [y/N]"; `.env` byte-identical | 3 | 548 s, see below; 48 s and 47 s on two reruns |

   - **Timings of the new cases (criterion 4):**
     - In the full run: 46, 46, 64, 75 and 107 s for cases 10 to 14. For case 15, the 48 s and 47 s of its reruns.
     - In the earlier run of cases 10 to 15, on this worktree's then-empty image cache: 199 s for case 10 (including the image builds), then 46, 43, 122, 115 and 51 s.
   - **Case 15's 548 s in the full run is a test-harness anomaly.**
     - The installer's own output shows its later run finished within 2 s.
     - Then the pseudo-terminal step (`script` under `docker compose exec`) produced nothing for about 8 minutes before returning. All checks still passed.
     - Two immediate reruns of case 15 took 48 s and 47 s. Case 2, which uses the same step, took 50 s.
     - The rerun replaced the case's logs, so I couldn't pin the cause down further. If it recurs, that step is where to look.
2. **shellcheck** passes on both scripts (case 9), and `compose.prod.yml` is valid with and without the `caddy` profile (case 9).
3. **The favicon:**
   - **Web, after the rebase:** lint exit 0; 47 files and 168 unit tests pass, including 2 new; build succeeds, with `/icon` and `/apple-icon` prerendered (○); `tsc` exit 0.
   - **Dev stack, without a session:**
     - the page `/login` leads to links `<link rel="icon" href="/icon?…" type="image/png" sizes="32x32">` and `<link rel="apple-touch-icon" href="/apple-icon?…" type="image/png" sizes="180x180">`
     - both answer `200 image/png`
     - `/favicon.ico` answers 404, so it's no longer Next's default
   - **Saved:** `apps/web/test-results/favicon/icon-32.png` (32×32 RGBA, the rounded mark) and `apps/web/test-results/favicon/apple-icon-180.png` (180×180), both git-ignored. By eye: a white Z on `#4338ca`.

### Nginx being stopped, and T-056
When the installer leaves Nginx for Caddy and only Nginx's default site is left, it stops and disables Nginx. That doesn't hurt T-056 ("This server"):
- The bootstrap's nginx role (`infra/ansible/roles/nginx/tasks/main.yml`) installs Nginx.
- Its "Keep Nginx running" task sets `state: started` and `enabled: true`, so a stopped, disabled Nginx comes back on bootstrap.
- **The real conflict for T-056:** if Zillsh on that host uses Caddy, Caddy holds ports 80 and 443, and the instances' Nginx couldn't start. T-056 should refuse that combination, or move Zillsh to Nginx first. This installer can now do that with `--proxy nginx`.

### Out of scope, as the task says
- Removing a domain: refused plainly.
- Provider metadata APIs.
- A redesigned logo.

### Cleanup
My `platform-t-055` project is taken down with `down -v`.
