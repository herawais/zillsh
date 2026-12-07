# Production image of the API and engine: the built app, its production
# dependencies, Ansible, an SSH client and the playbooks. Built by compose.prod.yml.
FROM node:26.14.0-trixie-slim AS build
WORKDIR /src
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
RUN npm install -g "$(node -p "require('./package.json').packageManager")"
COPY apps/api/package.json apps/api/
RUN --mount=type=cache,id=pnpm-store,target=/root/.local/share/pnpm/store \
    pnpm install --frozen-lockfile --filter @zill/api...
COPY apps/api apps/api
RUN pnpm --filter @zill/api build \
 && pnpm --filter @zill/api deploy --prod /out \
 && cp -r apps/api/dist /out/dist

FROM node:26.14.0-trixie-slim
ARG ANSIBLE_CORE_VERSION=2.22.1
RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates openssh-client python3-venv \
 && rm -rf /var/lib/apt/lists/* \
 && python3 -m venv /opt/ansible \
 && /opt/ansible/bin/pip install --no-cache-dir "ansible-core==${ANSIBLE_CORE_VERSION}"
ENV PATH=/app/node_modules/.bin:/opt/ansible/bin:$PATH \
    NODE_ENV=production \
    ZILL_ANSIBLE_DIR=/opt/zill/ansible

COPY infra/ansible /opt/zill/ansible
COPY --from=build /out /app
WORKDIR /app
USER node
EXPOSE 3000
# Apply pending migrations, then hand PID 1 to the app.
CMD ["sh", "-c", "typeorm migration:run -d dist/data-source.js && exec node dist/main.js"]
