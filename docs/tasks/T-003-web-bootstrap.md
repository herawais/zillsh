---
id: T-003
title: Dashboard bootstrap
area: web
status: todo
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
