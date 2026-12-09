---
id: T-050
title: The setup page takes the token
area: web
status: done
depends_on: [T-049]
---

# T-050: The setup page takes the token

## Goal

The installer's link `/setup?token=…` opens the first-account form. A missing or expired link explains how to get a new one, instead of showing a form that can only fail.

## Context

- [Decision 0002](../decisions/0002-installer-and-setup-token.md).
- T-049's Notes, and `GET /setup` and `POST /setup` in `docs/api/openapi.json`.
- `apps/web/src/app/(auth)/setup/` and `apps/web/src/components/setup-form.tsx`.
- `apps/web/e2e/auth.setup.ts`: how the suite creates its first account.
- Your area's brief, its page layout rules and the kit.

## Deliverables

1. **The setup page reads `?token=` and asks `GET /setup?token=…`:**
   - **Setup not needed:** to `/login`, as today.
   - **No token, or an invalid one:** a card on the auth layout, with no form. The title is "This setup link is invalid or has expired". Without a token it is "Open the setup link the installer printed" instead.
   - **How to get a new link,** in a code block: run the installer again (`curl -fsSL <install.sh URL> | sudo bash`), or run `sudo docker compose -f /opt/zillsh/compose.prod.yml exec api node dist/cli.js setup-token` on the server.
   - **A valid token:** today's form, which sends the token with the account. A 403 on submit switches to the invalid-link card.
2. **No referrer:** the setup page sends no `Referer` (`referrer: "no-referrer"` in its metadata), so the token never leaks to another site.
3. **e2e:**
   - `auth.setup.ts` opens `/setup?token=${process.env.ZILL_SETUP_TOKEN}`.
   - Before it creates the account, it checks that `/setup` without a token, and with a wrong one, shows the right card and no form.
4. Unit tests for the page's three states.

## Acceptance criteria

1. The web lint, unit tests, build and `tsc` pass.
2. On a fresh stack (`dc down -v`, then `up`), the browser projects `setup` and `chromium` pass, the new checks included. Lean mode: no deploy specs.
3. Screenshots of the three states at 1280 px are saved under `apps/web/test-results/setup/` (git-ignored) and named in the Notes, for the owner.

## Out of scope

The installer (T-051), the API (T-049).

## Notes

### What was done

- **`src/app/(auth)/setup/page.tsx`** reads `?token=` behind a `<Suspense>` boundary, as the invite page does.
  - Without a token it doesn't call the API.
  - With one it asks `GET /setup?token=…`. If `needed` is false it redirects to `/login`. The proxy still does that redirect first, as before.
  - Its metadata is `{ title: "Set up", referrer: "no-referrer" }`. That is static, so the `<meta name="referrer" content="no-referrer">` is in the page's head.
- **`src/components/setup-form.tsx`**: `Setup({ token, tokenValid })` picks the state.
  - **No token:** a card titled "Open the setup link the installer printed".
  - **A token the API refuses:** the card titled "This setup link is invalid or has expired".
  - **A valid token:** today's form, which now sends `token` with the account. A 403 on submit switches to the invalid-link card.
  - The card has no form. It shows how to get a new link in two code blocks: run the installer again, or run `sudo docker compose -f /opt/zillsh/compose.prod.yml exec api node dist/cli.js setup-token` on the server.
  - A long command may break after a path slash (`<wbr>`), so the installer URL never breaks inside a word.
- **`src/lib/api/schema.d.ts`** regenerated from T-049's `openapi.json` with `api:generate`.
- **`e2e/auth.setup.ts`**:
  - It first checks `/setup` without a token and with a wrong one: the right `h1`, the `setup-token` command, no textbox and no "Create account" button.
  - Then it opens `/setup?token=${process.env.ZILL_SETUP_TOKEN}`, checks the `no-referrer` meta tag, and creates the account as before.
  - It saves the three screenshots, letting CSS transitions finish first.
- **Unit tests** (`setup-form.test.tsx`, 6 tests): the three states; the token in the POST body; the switch to the invalid-link card on a 403, with no navigation; plus the existing password-mismatch and validation-message tests.

### Choices

- **The installer command, for the owner to confirm:** `curl -fsSL https://raw.githubusercontent.com/herawais/zillsh/main/install.sh | sudo bash`.
  - The docs only say `<url>/install.sh`. I derived this URL from T-051's `--repo` default (`https://github.com/herawais/zillsh.git`) and `install.sh` at the repository root.
  - It is one constant, `RUN_INSTALLER`, in `setup-form.tsx`. T-051, or the owner, can change it there if the public URL differs.
- **If the API can't be reached while checking a token,** the page shows the form, and the submit reports the error, as the proxy already does for `/setup`. Without a token the card shows whatever the API's state.
- **The card uses the auth column's full width** (512 px) so the commands fit. The form keeps its 384 px.

### Evidence

All commands ran from the worktree with `dc` = `docker compose -f compose.dev.yml`.

1. **Lint, unit tests, build and tsc** (`dc run --rm dev …` in `apps/web`):
   - `pnpm lint`: exit 0, no findings. This includes the rule that stops pages importing `components/ui`; `page.tsx` imports only the kit's `PageSkeleton` and the feature component.
   - `pnpm test`: 44 files, 156 tests pass, including the 6 in `setup-form.test.tsx`.
   - `pnpm build`: compiled successfully; `/setup` is a partial prerender (◐).
   - `pnpm exec tsc --noEmit`: clean. On a fresh checkout it needs the `PageProps` types that `next build` generates, so I built first.
2. **Browser projects on a fresh stack:** `dc down -v`, `dc up -d --wait postgres redis testserver s3`, `dc up -d api web`, wait for `/api/health`, then `dc run --rm e2e npx playwright test --project=setup --project=chromium`.
   - Result: **16 passed (2.9 min)**, the new checks in `auth.setup.ts` included.
   - The same 16 also passed on two earlier fresh-stack runs, before the two polish commits.
   - Lean mode: no deploy specs.
3. **Screenshots** at 1280 × 720 (Desktop Chrome), written by `auth.setup.ts` on every run:
   - `apps/web/test-results/setup/no-token.png`
   - `apps/web/test-results/setup/invalid-token.png`
   - `apps/web/test-results/setup/valid-token.png`
   - Playwright empties `test-results/` when a run starts, so the next run replaces them.

### For the next tasks

- **T-051:** the card's installer command is the `RUN_INSTALLER` constant in `apps/web/src/components/setup-form.tsx`. The server command assumes `/opt/zillsh/compose.prod.yml` and the API service named `api`.
