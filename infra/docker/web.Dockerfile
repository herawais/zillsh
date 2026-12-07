# Production image of the dashboard: the Next.js build and its production
# dependencies, served by `next start`. Built by compose.prod.yml.
FROM node:26.14.0-trixie-slim AS build
ENV NEXT_TELEMETRY_DISABLED=1
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
COPY apps/web/package.json apps/web/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @zill/web...
COPY apps/web apps/web
RUN pnpm --filter @zill/web build \
 && pnpm --filter @zill/web deploy --prod /out \
 && cp -r apps/web/.next /out/.next \
 && rm -rf /out/.next/cache

FROM node:26.14.0-trixie-slim
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1
COPY --from=build /out /app
WORKDIR /app
USER node
EXPOSE 3000
CMD ["node", "node_modules/next/dist/bin/next", "start", "-H", "0.0.0.0", "-p", "3000"]
