---
id: T-060
title: Instance settings on the server: Odoo options and extra Python packages
area: ansible
status: todo
depends_on: [T-056]
---

# T-060: Instance settings on the server: Odoo options and extra Python packages

## Goal

A new playbook, `instance_configure`, applies an instance's settings without a deploy: it writes extra options into its `odoo.conf`, installs its extra Python packages and uninstalls removed ones, then restarts it. `instance_deploy` applies the same settings, so a deploy keeps them. A setting that stops Odoo from starting is rolled back, so a typo never leaves an instance down. This is the roadmap's "Odoo configuration per instance" and "Python packages editable from the dashboard", on the server side.

## Context

- The roadmap: "Next: M10", "Odoo configuration per instance" and "Python packages editable from the dashboard", with the owner's decisions.
- `docs/architecture/playbook-contract.md` (`instance_deploy`) and `server-layout.md`.
- `infra/ansible/roles/odoo_instance/`: `tasks/main.yml` (the venv, pip, `odoo.conf`, the restart and the wait for `/web/login`), and `templates/odoo.conf.j2` and `nginx.conf.j2`.
- `roles/odoo_deps/templates/zill-odoo@.service.j2`: the unit's `MemoryMax`.
- Open decision 19: threaded Odoo (`workers = 0`) today, with a reserved gevent port.

## Deliverables

1. **Two new variables,** accepted by both `instance_deploy` and `instance_configure`:
   - **`zill_odoo_options`:** an object of option name to string value. An empty object means today's file.
     - Names match `^[a-z][a-z0-9_]*$`. Values are one line with no control characters, up to 1024 characters.
     - **Refused names,** the ones Zillsh manages: `db_name`, `dbfilter`, `db_host`, `db_port`, `db_user`, `db_password`, `db_sslmode`, `addons_path`, `data_dir`, `http_port`, `http_interface`, `http_enable`, `gevent_port`, `longpolling_port`, `xmlrpc_port`, `xmlrpc_interface`, `proxy_mode`, `list_db`, `admin_passwd`, `logfile`, `syslog` and `pidfile`. Also every `smtp_*` name while `zill_mail_catcher` is true.
     - The api validates first (T-061); the playbook checks again at the start and fails with a clear message.
     - **Odoo refuses a file with a duplicate key,** so a name is never written twice. Zillsh's own lines come first, then the extra options, sorted by name.
     - `workers` is the one exception: Zillsh writes `workers = 0` today, and an extra `workers` replaces that line.
   - **`zill_python_packages`:** a list of requirement lines, up to 50.
     - Each is a package name with optional extras, version specifiers and an environment marker, as in a requirements file (`phonenumbers==8.13.40`, `requests[socks]>=2.31`).
     - Refused: anything starting with `-` (pip options), direct references (`name @ url`), paths, and newlines. The playbook checks again.
2. **Installing the extras,** in both playbooks:
   - The list is written to `extra-requirements.txt` in the instance's home, owned by root, mode 0644, as the record of what was applied.
   - pip installs Odoo's file, the repository's file and the extras **in one command**, so a conflict with a version Odoo pins fails the run instead of silently replacing it.
   - **Removed packages are uninstalled** (owner's decision). These are names in the previous `extra-requirements.txt` but not in the new list.
     - A name that Odoo's or the repository's `requirements.txt` still lists stays installed.
     - Names compare normalised, as PEP 503 does (case-insensitive, with `-`, `_` and `.` the same).
     - The packages they pulled in stay installed. The Notes say so.
   - If pip fails, nothing else changes: `odoo.conf` stays, and there's no restart.
3. **`workers > 0`:** the instance's Nginx site sends `/websocket` to `zill_gevent_port`, which the prefork server listens on. With `workers = 0`, it stays on the HTTP port, as today.
4. **The `instance_configure` playbook.**
   - **Variables:**
     - `zill_instance_id`, `zill_odoo_version`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls` and `zill_mail_catcher`, with the meanings they have for `instance_deploy`
     - `zill_odoo_options` and `zill_python_packages`
   - **It fails clearly when the instance was never deployed.**
   - **Steps:**
     1. Install the packages.
     2. Rewrite `odoo.conf` and the Nginx site. The addons path comes from the current checkout, and the database manager password is kept.
     3. Restart the unit, then wait for `/web/login`, as the deploy does.
   - **On a failed start:**
     - put back the previous `odoo.conf` and Nginx site, then restart again
     - then fail with Odoo's last 40 log lines, saying the previous settings were restored
     - packages it installed stay installed
   - It never touches the repository, the database or the certificate.
   - **Result:** `{}`.
   - Share the steps with `instance_deploy` through a task file in the role (for example `tasks/configure.yml`), not a copy.
5. **The deploy's result** gains `requirements`: the repository's `requirements.txt` as text, or `""` when there's none. It's cut at 64 KB. The dashboard shows it read-only next to the extras.
6. **Docs** (ansible owns them):
   - `playbook-contract.md`: `instance_configure`, the two variables and the new result field
   - `server-layout.md`: `extra-requirements.txt`, and that `odoo.conf` holds extra options

## Acceptance criteria

Run against the test server, on an instance deployed from the fixture repository with Odoo 17.0. Write the commands and their output in the Notes.

1. **Options:**
   - `instance_configure` with `{"workers": "2", "limit_time_real": "240", "osv_memory_count_limit": "10"}` writes each line once, and `ps` shows the worker processes.
   - `/web/login` answers through Nginx with the `Host` header.
   - A websocket upgrade on `/websocket` through Nginx gets `101`.
   - Back to `{}`, the file matches a plain deploy's, and websockets work on the HTTP port.
2. **Refusals:** `db_name`, `addons_path`, a value with a newline, and `smtp_server` with the mail catcher on each fail at the start, before anything changes.
3. **Rollback:** `{"workers": "abc"}` stops Odoo from starting.
   - The run fails with Odoo's log lines and the "restored" message.
   - The instance answers again with the previous file.
4. **Packages:**
   - Adding `tabulate==0.9.0` makes `import tabulate` work as the instance user.
   - Removing it uninstalls it.
   - Adding then removing `Babel` (in Odoo's requirements) leaves Babel installed.
   - A conflicting pin (`Werkzeug==0.1`) fails the run, with `odoo.conf` unchanged and no restart.
   - `-e .` and `x @ https://example.com/x.tar.gz` are refused.
5. **Deploys keep them:** a `keep` deploy with options and packages set applies both, and its result has `requirements`.
6. Running `instance_configure` twice in a row ends in the same state.
7. `ansible-lint` passes. The existing deploy specs that touch the playbooks pass (`instance-deploy`, plus any that check `odoo.conf` or the Nginx site).

## Out of scope

- Storing settings, validating them in the api, the engine's job and the dashboard (T-061, T-062).
- Odoo source updates and Enterprise.
- Checking `workers` and memory limits against the unit's `MemoryMax`; the dashboard may hint at it (T-062).

## Notes
