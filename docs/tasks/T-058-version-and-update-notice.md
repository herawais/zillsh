---
id: T-058
title: The running version and the update notice
area: api
status: todo
depends_on: [T-057]
---

# T-058: The running version and the update notice

## Goal

Everyone can see which Zillsh version runs. When a newer release is out, owners and admins see it in the dashboard, with what changed and the command that updates ([decision 0003](../decisions/0003-versions-and-updates.md), point 6).

## Context

- [Decision 0003](../decisions/0003-versions-and-updates.md).
- T-057's Notes: the `ZILLSH_VERSION` variable in the images (`dev` when built from source).
- The API's `/health`, and its config in `src/config/config.ts`.
- The header, the user menu and the kit in `apps/web/`, plus the web brief's layout rules.

The owner allows this task to edit `apps/web/`.

## Deliverables

1. **API:**
   - `/health` adds `version`, read from `ZILLSH_VERSION` (default `dev`).
   - **`GET /updates`,** for signed-in owners and admins of any team (anyone else gets 403), returns `{ current, latest, newer, releaseUrl, notes }`:
     - `latest` comes from GitHub's `GET /repos/herawais/zillsh/releases/latest`, which leaves prereleases out.
     - The answer is cached for 24 hours in Redis. A failed request keeps the last good answer and is retried after an hour.
     - It compares versions as SemVer. `dev` never counts as older than anything, so a development build never nags.
     - It sends no data about the install beyond a fixed User-Agent, `Zillsh`.
   - **`ZILL_UPDATE_CHECK=false`** turns the check off; `GET /updates` then answers `{ current, disabled: true }`. Document it in `.env.example`.
   - Regenerate `openapi.json`.
2. **Dashboard:**
   - The user menu shows "Zillsh vX.Y.Z" ("Zillsh (development)" for `dev`), linking to the release notes on GitHub.
   - **For owners and admins, when `newer` is true,** a one-line notice sits under the header on every page: "Zillsh vX.Y.Z is available. What's new · How to update". "How to update" opens a dialog with `sudo zillsh update` and the README link.
   - **Dismissing** the notice hides it until a newer version appears. That's remembered per browser.
   - Built from the kit. A new notice piece, if one is needed, goes into the kit with a test, and `layout.spec` covers it.
3. **Tests:**
   - API e2e for `/updates`, with GitHub stubbed (the URL can be overridden for tests only):
     - newer, same and older versions
     - `dev`
     - disabled
     - the cache, where a second request makes no outbound call
     - GitHub failing, which keeps the last good answer
     - members get 403
   - Unit tests for the notice and the menu line.

## Acceptance criteria

1. The API e2e and unit tests above pass.
2. Lint, `tsc` and the suites pass: the API without the deploy specs, and the web with the build.
3. The browser projects `setup` and `chromium` pass. `layout.spec` passes with the notice shown, using a stubbed newer release.
4. Screenshots of the menu line, the notice and the dialog are saved and named in the Notes.

## Out of scope

- Updating from the dashboard. It's never done there (decision 0003).
- Email about updates.

## Notes
