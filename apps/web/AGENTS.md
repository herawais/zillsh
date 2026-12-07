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
- **Tests:** component tests next to the component as `*.test.tsx`.

## Target layout

Created by T-003. Folders appear when they first hold a file.

```
apps/web/
├─ src/
│  ├─ app/               routes (App Router)
│  ├─ components/
│  │  └─ ui/             shadcn/ui components
│  └─ lib/
│     └─ api/            client generated from docs/api/openapi.json
└─ public/
```

## Commands

T-003 fills in this section. Expected shape, with `dc` = `docker compose -f compose.dev.yml`:

```sh
dc up -d web                                   # run with reload
dc run --rm dev pnpm --filter @zill/web lint
dc run --rm dev pnpm --filter @zill/web test
dc run --rm dev pnpm --filter @zill/web build
```
