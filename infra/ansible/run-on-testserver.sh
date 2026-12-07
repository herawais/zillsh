#!/bin/sh
# Runs a playbook against the dev test server the way the engine runs it
# (docs/architecture/playbook-contract.md): a private run folder with an
# inventory, the SSH key, known_hosts and vars.json, then the result file.
#
#   docker compose -f compose.dev.yml run --rm dev infra/ansible/run-on-testserver.sh server_bootstrap
#
# With - after the playbook, the playbook's variables are read as JSON or YAML from
# standard input, so they can come from a file outside the repository (-T: no TTY):
#
#   docker compose -f compose.dev.yml run --rm -T dev infra/ansible/run-on-testserver.sh instance_deploy - <vars.json
#
# Extra arguments go to ansible-playbook, for example -v or -e @more-vars.json.
set -eu

playbook=${1:?usage: run-on-testserver.sh <playbook> [-] [ansible-playbook options]}
shift
stdin_vars=false
if [ "${1:-}" = - ]; then
  stdin_vars=true
  shift
fi

run=$(mktemp -d) # mode 0700
trap 'rm -rf "$run"' EXIT

install -m 600 "$ZILL_TESTSERVER_KEY" "$run/id_key"
printf 'testserver %s\n' "$(cut -d' ' -f1,2 "$ZILL_TESTSERVER_HOST_KEY")" >"$run/known_hosts"
cat >"$run/inventory.yml" <<EOF
target:
  hosts:
    testserver:
      ansible_host: testserver
      ansible_port: 22
      ansible_user: ubuntu
      ansible_ssh_private_key_file: $run/id_key
      ansible_ssh_common_args: -o UserKnownHostsFile=$run/known_hosts -o StrictHostKeyChecking=yes
EOF
printf '{"zill_result_file": "%s/result.json"}\n' "$run" >"$run/vars.json"
if $stdin_vars; then
  cat >"$run/stdin-vars.json"
  set -- -e "@$run/stdin-vars.json" "$@"
fi
chmod 600 "$run"/*

cd "$ZILL_ANSIBLE_DIR"
status=0
ansible-playbook -i "$run/inventory.yml" -e "@$run/vars.json" "playbooks/$playbook.yml" "$@" || status=$?

if [ -f "$run/result.json" ]; then
  echo "--- result.json"
  cat "$run/result.json"
fi
exit "$status"
