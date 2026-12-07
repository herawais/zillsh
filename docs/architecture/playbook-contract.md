# Playbook contract

> **Status: proposal.** Build to it as written (open decision 3 in [open.md](../decisions/open.md)). The owner may change it.

The handshake between the **engine** (which calls playbooks) and the **ansible** area (which writes them).

**Written by the ansible area, read by the engine.** If the engine needs a new playbook, variable or result field, that is a task for the ansible area. The engine never calls anything that is not described here.

## How the engine runs a playbook

For every job the engine creates a **run directory** with mode 0700 in the system's temporary folder, and deletes it when the job ends, whether it succeeded, failed or timed out.

| File | Mode | Content |
|---|---|---|
| `inventory.yml` | 0600 | One host in the group `target` |
| `id_key` | 0600 | The server's SSH private key, decrypted for this run only |
| `known_hosts` | 0600 | The host key recorded when the server was added |
| `vars.json` | 0600 | Every variable for the playbook |
| `result.json` | 0600 | Written by the playbook on success. Its path is passed as `zill_result_file` |

The engine runs this command with the **Ansible project folder as its working directory**, so that `ansible.cfg` is loaded. In the repo that folder is `infra/ansible/`; the engine gets its path from `ZILL_ANSIBLE_DIR`.

```sh
ansible-playbook -i <run>/inventory.yml -e @<run>/vars.json playbooks/<name>.yml
```

The engine kills a run that exceeds its timeout (`ZILL_PLAYBOOK_TIMEOUT`, default 30 minutes) and records it as failed.

The inventory sets `ansible_host`, `ansible_port`, `ansible_user`, `ansible_ssh_private_key_file`, and SSH arguments that point at the run's `known_hosts` with strict host key checking.

No variable is ever passed on the command line, because command lines are visible to other processes.

## Rules for every playbook

1. **Target:** `hosts: target`.
2. **Idempotent.** Running it twice, or again after a failure, is safe and ends in the same state.
3. **Inputs:** only the variables listed for it below. Check them at the start and fail with a clear message.
4. **Verdict:** the exit code. Zero is success; anything else is failure.
5. **Results:** on success the last task writes one JSON object, with mode 0600, to the path in `zill_result_file`, on the control side (`delegate_to: localhost`). Nothing is required on failure.
6. **Output:** standard output is shown to users as the live log. Keep it readable, use the default output format, and name tasks so a user understands them.
7. **Secrets:** any task that handles a secret sets `no_log: true`.
8. **Layout:** everything a playbook creates on a server follows [server-layout.md](server-layout.md).

## Common variables

Present in every run.

| Variable | Meaning |
|---|---|
| `zill_result_file` | Absolute path on the control side where the playbook writes its result |

## Playbooks

### `server_bootstrap`

Turns a fresh Ubuntu LTS server into a Zill-managed server: base packages, the `zill` group, the `/opt/zill` tree, `uv`, Postgres and Nginx, and what every supported Odoo version needs: build packages, wkhtmltopdf, certbot, Python in `/opt/zill/python` and the `zill-odoo@.service` template.

Variables: none beyond the common ones.

Result:

| Field | Example |
|---|---|
| `ubuntu_version` | `"24.04"` |
| `postgres_version` | `"16"` |
| `nginx_version` | `"1.24.0"` |
| `uv_version` | `"0.13.5"` |
| `python_versions` | `["3.10.22", "3.12.16"]`: every Python installed for Odoo, full versions, sorted |
| `wkhtmltopdf_version` | `"0.12.6.1"` |

### Later playbooks

Playbooks for instances, database clones and backups are added here by the tasks that introduce them, starting in M2.
