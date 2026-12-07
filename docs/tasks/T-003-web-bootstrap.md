---
id: T-003
title: Dashboard bootstrap
area: web
status: done
depends_on: [T-001]
---

# T-003: Dashboard bootstrap

## Goal

The Next.js dashboard exists in `apps/web`, runs in compose, and shows an empty app shell built with shadcn/ui.

## Context

- [apps/web/AGENTS.md](../../apps/web/AGENTS.md): target layout and conventions
- [overview.md](../architecture/overview.md)

## Deliverables

- A Next.js app named `@zill/web` in `apps/web`: App Router, TypeScript in strict mode, Tailwind, shadcn/ui initialised.
  **Generate it into a temporary folder inside the `dev` service and move the result in.** `create-next-app` refuses a folder that already holds unknown files and writes an `AGENTS.md` of its own. Keep Zill's `apps/web/AGENTS.md` and `apps/web/CLAUDE.md`; copy anything useful from the generated file into the Conventions section of ours.
- An app shell: a sidebar with placeholder entries for Projects, Servers and Settings, a header, an empty home page, and light and dark themes.
- `lint`, `test` and `build` scripts, with one test that renders the shell.
- The **Commands** section of `apps/web/AGENTS.md`, filled in.

## Acceptance criteria

1. `dc up -d web`, then `curl -f localhost:3000` returns 200 and the HTML contains `Zill`.
2. `dc run --rm dev pnpm --filter @zill/web lint` exits 0.
3. `dc run --rm dev pnpm --filter @zill/web test` exits 0.
4. `dc run --rm dev pnpm --filter @zill/web build` exits 0.
5. The shell uses at least one shadcn/ui component from `src/components/ui/`.
6. `apps/web/AGENTS.md` is still Zill's brief.

## Out of scope

Login, real pages, calls to the API, the generated API client. The client arrives with the first M1 task that needs an endpoint.

## Notes

**Done.** All six acceptance criteria were run and pass.

**Stack:** Next.js 16.5 (App Router, Turbopack), React 19.3, Tailwind 4.3, shadcn/ui 4.24 with the default `base-nova` style, built on **Base UI rather than Radix**. ESLint 10 and Vitest with jsdom and Testing Library. `create-next-app` also turned on Cache Components and Partial Prefetching; I kept both.

**Choices made here:**

- **The shell is shadcn's Sidebar.** The three entries are disabled buttons, not links, so nothing leads to a 404. M1 turns them into links.
- **Themes use `next-themes`:** system by default, with a toggle in the header.
- **`use-mobile.ts` was rewritten** with `useSyncExternalStore`, because shadcn's version sets state inside an effect and fails lint.
- **Next.js's managed `AGENTS.md` blocks are committed verbatim.** `next dev` adds them when missing; with them present it leaves the brief unchanged (checked).
- **Removed from the generated app:** the README, the Vercel and Next.js logos, and a nested `pnpm-workspace.yaml`.
- **Fonts** come from `next/font/google`. They are downloaded at build time and served by the app, so browsers never contact Google. Builds need internet access.

**Outside my area, for the owner to review:**

- **`pnpm-workspace.yaml`:** `create-next-app` wrote its own, denying the install scripts of `sharp` and `unrs-resolver`. A nested workspace file would split the workspace, so the two denials moved to the root file. Both packages ship prebuilt binaries and work without their scripts.
- **`compose.dev.yml`:** `NEXT_TELEMETRY_DISABLED=1` for `dev`, `api` and `web`. Next.js sends anonymous usage data by default; this keeps developer machines quiet, in line with denying `@scarf/scarf` in T-002. T-006 should set it in the production image too.

**Warnings that remain:** `pnpm peers check` reports that three plugins in `eslint-config-next` declare support up to ESLint 9, while the generator installed ESLint 10. Lint runs correctly. Pin ESLint 9 if a rule ever crashes.

**For the next agents:** a standalone `tsc --noEmit` fails on `LayoutProps`, a type Next.js generates; `next build` type-checks correctly. Read a shadcn component's file before using it, because Base UI props differ from Radix's (`render`, not `asChild`).
