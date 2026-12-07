# Dashboard (`apps/web`)

The Next.js dashboard. Users manage teams, servers, projects, branches, builds and backups here. It talks only to the API.

Read the root [AGENTS.md](../../AGENTS.md) first.

## Owns

Everything in `apps/web/`.

## Does not touch

`apps/api/`, `infra/`, `docs/api/`.

## Contracts

**Reads** [docs/api/openapi.json](../../docs/api/README.md). The API client and its types are generated from this file. Never write API types or request code by hand, and never call an endpoint that is not in the file. If you need one, propose a task for the api area.

**Reads**, from M2, the stream format doc under `docs/api/` for live logs and the web shell.

## Conventions

- **Stack:** Next.js with the App Router, TypeScript in strict mode, Tailwind, shadcn/ui.
- **Package name:** `@zill/web`.
- **Components:** use shadcn/ui first. Add components with the shadcn CLI, run in compose; they land in `src/components/ui/` and belong to us, so edit them freely. Write a custom component only when shadcn/ui has nothing close.
- **Server components by default.** Mark a component `"use client"` only when it needs state, effects or browser APIs.
- **Forms** are validated in the browser for convenience, but the API is the authority. Show the API's error messages.
- **Accessibility:** every control has a label, everything works with the keyboard, and status is never shown by color alone.
- **Words:** UI text uses the terms from [domain-model.md](../../docs/architecture/domain-model.md). A Build is a build, an Instance is an instance.
- **Secrets:** a stored secret is never shown again. The dashboard shows the public part or a placeholder.
- **Tests:** component tests next to the component as `*.test.tsx`, run by Vitest in jsdom. jsdom lacks some browser APIs; stub them in the test file, as `app-shell.test.tsx` does for `matchMedia`.
- **Versions:** Next.js 16, React 19, Tailwind 4, shadcn/ui 4 with the `base-nova` style. **These components are built on Base UI, not Radix.** Compose with the `render` prop, not `asChild`. Read a component's file before using it.
- **Themes:** light, dark and system, through `next-themes`. Style with Tailwind's `dark:` variant and the CSS variables in `globals.css`; never hard-code colors.
- **Imports** use the `@/` alias for `src/`.

## Layout

Folders appear when they first hold a file.

```
apps/web/
├─ components.json       shadcn/ui settings
└─ src/
   ├─ app/               routes (App Router); layout.tsx wraps every page in the shell
   ├─ components/
   │  ├─ app-shell.tsx   sidebar, header and page area
   │  └─ ui/             shadcn/ui components
   ├─ hooks/
   └─ lib/
      └─ api/            client generated from docs/api/openapi.json (from M1)
```

## Commands

`dc` is `docker compose -f compose.dev.yml`. Run `dc run --rm dev pnpm install` once after cloning and whenever a lockfile changes.

```sh
dc up -d web                                          # run on http://localhost:3000 with reload
dc logs -f web
dc run --rm dev pnpm --filter @zill/web lint
dc run --rm dev pnpm --filter @zill/web test
dc run --rm dev pnpm --filter @zill/web build
dc run --rm dev sh -c 'cd apps/web && pnpm dlx shadcn@latest add <component>'
```

A new dependency with an install script stops `pnpm install` until it is approved or denied in `pnpm-workspace.yaml`. That file belongs to the platform area: say so in your Notes.

## Managed by Next.js

`next dev` adds the blocks below to this file if they are missing. Keep them verbatim, so the file stays unchanged.

<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

<!-- BEGIN:nextjs-agent-upgrade -->

## Next.js upgrade reminders

Upgrade reminders emitted by this project's installed Next.js CLI during `next dev` or `next build` are part of the `experimental.agentUpgrade` workflow. Follow these reminders' instructions while respecting user instructions declining upgrades.

<!-- END:nextjs-agent-upgrade -->
