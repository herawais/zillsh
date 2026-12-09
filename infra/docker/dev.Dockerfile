# Development tool image: Node, pnpm, Ansible, ansible-lint, shellcheck and an SSH client.
# Used by the dev, api, web and keys services in compose.dev.yml.
FROM node:26.14.0-trixie-slim

ARG ANSIBLE_CORE_VERSION=2.22.1
ARG ANSIBLE_LINT_VERSION=26.11.1
ARG SHELLCHECK_VERSION=0.10.0-1

RUN apt-get update \
 && apt-get install -y --no-install-recommends ca-certificates curl git openssh-client python3-venv \
      "shellcheck=${SHELLCHECK_VERSION}" \
 && rm -rf /var/lib/apt/lists/*

RUN python3 -m venv /opt/ansible \
 && /opt/ansible/bin/pip install --no-cache-dir \
      "ansible-core==${ANSIBLE_CORE_VERSION}" "ansible-lint==${ANSIBLE_LINT_VERSION}"
ENV PATH=/opt/ansible/bin:$PATH

# pnpm at exactly the version in package.json's packageManager field.
COPY package.json /tmp/package.json
RUN npm install -g "$(node -p "require('/tmp/package.json').packageManager")" \
 && rm /tmp/package.json

USER node
WORKDIR /workspace
