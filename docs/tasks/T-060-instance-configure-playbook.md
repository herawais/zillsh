---
id: T-060
title: Instance settings on the server: Odoo options and extra Python packages
area: ansible
status: done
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

**Built** (ansible area only; nothing outside `infra/ansible/` and the two docs it owns):

- `playbooks/instance_configure.yml`: checks its variables, then imports `odoo_instance`'s `check_settings.yml` and `configure.yml`. Result `{}`.
- `roles/odoo_instance/tasks/`:
  - `check_settings.yml`: the checks of both variables, imported in the `pre_tasks` of both playbooks, so a refusal comes before the deploy clones anything.
  - `settings.yml`, shared by the deploy (`main.yml`) and `configure.yml`: pip, uninstall, `extra-requirements.txt`, the modules and `odoo.conf`. Moved out of `main.yml`, not copied.
  - `start.yml`, shared the same way: the restart, the wait for the HTTP port, with `workers` above 0 the wait for the gevent port, and the `/web/login` check.
  - `configure.yml`: the instance must exist and run `zill_odoo_version`, then `settings.yml`, the Nginx site, the restart, and the rollback.
- `templates/odoo.conf.j2`: `workers` comes from the options; the other options follow Zillsh's lines, sorted, under `; From the instance's settings in Zillsh.`. With `{}` the file is byte for byte what it was. `nginx.conf.j2`: `/websocket` goes to `zill_gevent_port` when `workers` is above 0.
- The deploy's result gains `requirements`.
- Docs: `playbook-contract.md` (`instance_configure`, a new section "The instance's settings", the `!unsafe` rule, `requirements`) and `server-layout.md`.

**Decisions taken here** (none reopens a settled one):

- **Order of pip steps:** install everything in one command first (a failure changes nothing), then uninstall what left the list, then, only if something was uninstalled, run the same install again. That last step brings back a removed package another one still needs (say `six`, which `python-dateutil` needs), which would otherwise leave Odoo unable to start even after the rollback. `extra-requirements.txt` is written only after pip succeeds, so a failed install never loses track of what to uninstall later.
- **The extras go to pip as arguments,** not through `-r extra-requirements.txt`, so the record is written only after success. They are validated requirement lines, never options, and run without a shell.
- **Files the instance user owns are read as that user:** the repository's `requirements.txt` (the deploy reports it) and the previous `extra-requirements.txt`, at most 64 KB each with `head`, and the previous `odoo.conf`. A repository or a shell can turn any of them into a link to another instance's `odoo.conf` or a key. Read as root, that file would land in the dashboard (`requirements`) or in this instance's `odoo.conf` (the rollback). The deploy used to read `odoo.conf` as root; it now reads it as the instance user too.
- **`instance_configure` always restarts,** even with no change, as "Save and restart" says. Its second run reports `changed=1`: the restart.
- **HTTPS in `instance_configure` only when the certificate exists.** If `zill_tls` became `letsencrypt` since the last deploy, the site stays HTTP until a deploy gets the certificate. Writing an HTTPS site without one would break `nginx -t` for the whole server.
- **`setuptools<82` for Odoo 16.0 and 17.0** (`odoo_instance_runtime_requirements`), in the same pip command. Found while testing criterion 1: with `workers = 2` the gevent process crashed with `ModuleNotFoundError: No module named 'pkg_resources'`, so `/websocket` got `502`. gevent 21.8.0 (Odoo 17.0's pin on Python 3.10) and 22.10.2 import `pkg_resources`; 24.2.1, its pin on Python 3.12, does not. I checked their sdists. Odoo 18.0 and 19.0 run on 3.12 here, so they get no pin; their own requirements files were not checked. setuptools 81.0.0 still ships `pkg_resources` and 82.0.0 does not (checked on the wheels). The venv had 84.2.1. Threaded Odoo never imports gevent, so nobody hit this before. `start.yml` now also waits for the gevent port when `workers` is above 0, so a crashing websocket server fails the start and triggers the rollback, rather than passing unseen.

**Verified** on a fresh test server (`dc up -d --wait testserver`, bootstrap, `sample-addons.sh publish`), instance `t060conf` deployed from the fixture with Odoo 17.0, ports 8100 and 8101, `zill_mail_catcher: true`. Each run is `dc run --rm -T dev infra/ansible/run-on-testserver.sh <playbook> - <vars>`, with vars files written the way the engine should write them (JSON, the two settings tagged `!unsafe`). "State" below is the md5 of `odoo.conf`, the Nginx site, `extra-requirements.txt` and `pip freeze`, plus the unit's `ActiveEnterTimestamp`. The site is checked with `curl -H 'Host: main-sample-addons.zill.test' http://127.0.0.1/…` on the test server, through its Nginx. A plain deploy (no settings variables, as today's engine sends) gave `/root/plain-odoo.conf`, which has the same lines as before this task (`workers = 0`, no extra section).

1. **Options: pass.** `instance_configure` with `{"workers": "2", "limit_time_real": "240", "osv_memory_count_limit": "10"}` gives `exit=0` and `{}`.
   - `odoo.conf` has `workers = 2` in place of `workers = 0`, then `; From the instance's settings in Zillsh.`, `limit_time_real = 240`, `osv_memory_count_limit = 10`. `grep -oE '^[a-z_]+ =' odoo.conf | sort | uniq -d` is empty.
   - `ps -u zill_t060conf`: 6 `odoo-bin` processes: the main one, 2 HTTP workers, 2 cron workers and `odoo-bin gevent`. 127.0.0.1:8100 and 8101 listen.
   - Through Nginx, `/web/login` gives `200`, and the site has `proxy_pass http://127.0.0.1:8101;` under `location /websocket`. A websocket upgrade on `/websocket` (`Connection: Upgrade`, `Upgrade: websocket`, `Sec-WebSocket-Version: 13`, a key, `Origin`) gets `HTTP/1.1 101 SWITCHING PROTOCOLS`.
   - Back to `{}`: `cmp` with the plain deploy's `odoo.conf` and Nginx site: both identical. One `odoo-bin`, only 8100 listens, `/websocket` goes to 8100 and still gets `101`.
2. **Refusals: pass.** Each run below fails with `exit=2` at `odoo_instance : Check the instance's settings`, the first task after the playbook's own variable check, and the state before and after is identical, unit start time included:
   - `db_name`: "zill_odoo_options may not set options Zillsh manages: db_name"
   - `addons_path`: the same, naming `addons_path`
   - `{"limit_time_real": "240\nadmin_passwd = x"}`: "zill_odoo_options values must be one line of text of at most 1024 characters, without control characters: limit_time_real"
   - `smtp_server` with the mail catcher on: "zill_odoo_options may not set options Zillsh manages (smtp_* while the mail catcher is on): smtp_server"
   - `instance_deploy` with `db_name` fails at the same task, the third of the run, before `odoo_source` clones anything.
   - A local run of the check over 21 cases gave what the rules say. Accepted: `requests[socks, security] >= 2.31, <3 ; python_version >= "3.8" and sys_platform == 'linux'`, `zope.interface`, `tabulate===0.9.0`, `foo.zipper`, a 1024-character value. Refused: an upper-case name, a name ending in `\n`, a 1025-character value, a number as a value, a list as options, 51 packages, a string as packages, `foo.whl`, `foo-1.0.TAR.GZ`, `./x`, `/tmp/x`, `git+https://…`, `x==1 # c`, `--index-url=…`, `x\n-e .`, `x\n`, `x==${HOME}` and `3`.
3. **Rollback: pass.** `{"workers": "abc"}`: `exit=2`, `rescued=1`, after "Wait for Odoo to listen" timed out (3 minutes; Odoo crash-looped, "restart counter is at 30"). The message: "Odoo did not answer on port 8100 with the new settings. The previous settings were restored and Odoo answers again. Its last log lines with the new settings:", then the journal, ending in `optparse.OptionValueError: option workers: invalid integer value: 'abc'`. Afterwards the state matches the state before (same `odoo.conf` md5 as the plain deploy), the unit runs with a new start time, and `/web/login` gives `200` and `/websocket` `101` through Nginx.
4. **Packages: pass, except "Removing it uninstalls it" for `tabulate`.** As worded, that step contradicts deliverable 2 on this fixture, and the deliverable wins. Checked with `sudo -u zill_t060conf venv/bin/python -c 'import X'`:
   - Adding `tabulate==0.9.0`: `exit=0`, `import tabulate` gives `0.9.0`, and `extra-requirements.txt` (root:root 644) is `tabulate==0.9.0`. It imported before too: the fixture's own `requirements.txt` is `tabulate==0.9.0`, and `zill_sample` needs it.
   - **Removing `tabulate` leaves it installed, on purpose.** Deliverable 2 says a name the repository's `requirements.txt` lists stays installed, and the fixture lists it. The uninstall step is skipped. Uninstalling it would break `zill_sample`.
   - **The uninstall proven with `humanize==4.9.0`,** a package in neither file. Adding it: the install reports changed and `import humanize` gives `4.9.0`. Removing it: "Uninstall the Python packages taken off the instance's list" reports changed, the reinstall finds nothing to bring back, `import humanize` gives `ModuleNotFoundError`, and the file is empty.
   - Adding then removing `Babel`: no uninstall, `import babel` gives `2.9.1` throughout.
   - `Werkzeug==0.1`: `exit=2` at the install task. pip fails building Werkzeug 0.1's 2007 sdist before it reaches the conflict. The state, unit start time included, is identical before and after. `Werkzeug==3.0.1`, which has a wheel, shows the conflict itself: "Cannot install Werkzeug==2.0.2 and Werkzeug==3.0.1 because these package versions have conflicting dependencies. ResolutionImpossible", with the state again unchanged.
   - `-e .` and `x @ https://example.com/x.tar.gz` are refused at "Check the instance's settings" (see 2), with "zill_python_packages lines must each be a package name with optional extras, versions and an environment marker (pip options, name @ url references, paths and archive files are refused)".
   - **If Odoo does not start with the previous settings either:** the test server's `odoo.conf` was set by hand to `workers = broken`, then `{"workers": "abc"}` was configured. Result: `exit=2`, "Odoo did not answer on port 8100 with the new settings, and not with the previous settings either, which were restored. Its last log lines with the new settings:", then the journal. A configure with `{}` then brought the instance back (`exit=0`, the file matches the plain deploy's, `/web/login` gives `200`).
   - A bug found while testing, fixed: inside a folded YAML scalar, Ansible 2.22 leaves `'\n'` in a Jinja string as backslash-n. So the names from Odoo's and the repository's files were never split into lines, and `tabulate` was uninstalled. The reinstall step put it straight back, which also showed that step works. The names now come from `splitlines()` on each file.
5. **Deploys keep them: pass.** First `instance_configure` with `{}` and `[]` (the `odoo.conf` matches the plain deploy's, `humanize` is not importable). Then `instance_deploy` with `zill_database: keep`, the three options and `["humanize==4.9.0"]`: `exit=0`, `database: "kept"`, `requirements: "tabulate==0.9.0"`. The new `odoo.conf` has the options and `workers = 2`; 6 `odoo-bin` processes; `/web/login` gives `200` and `/websocket` `101` through Nginx, routed to 8101; `import humanize` gives `4.9.0`; `extra-requirements.txt` is `humanize==4.9.0`. The plain fresh deploy's result also had `"requirements": "tabulate==0.9.0"`.
6. **Twice in a row: pass.** `instance_configure` with the three options and `["humanize==4.9.0", "requests[socks] ; python_version >= '3.8'"]`. The first run: `changed=6`. The second: `changed=1`, the restart only. The state after each run is identical: `odoo.conf`, site, `extra-requirements.txt`, `pip freeze` (66 packages). `import socks` gives `1.7.1`. An earlier try with `requests[socks]>=2.31` failed, rightly: Odoo 17.0 pins `requests==2.25.1`.

7. **`ansible-lint`: pass.** `dc run --rm dev ansible-lint infra/ansible`: "Passed: 0 failure(s), 0 warning(s) in 52 files processed … 'production'".
   **Deploy spec: FAILED, before reaching any playbook, for a reason outside this task.** `dc run --rm dev pnpm --filter @zill/api test src/engine/processors/instance-jobs.spec.ts` fails in `beforeAll` with "Error: No session cookie in the response" (`instance-jobs.spec.ts:168`). The spec posts `/setup` without the setup token that T-049 made compulsory, and `test-env.ts` sets one (`zill-test-setup-token`). `backup-jobs.spec.ts` and `stage-builds.spec.ts` post `/setup` the same way. This branch does not touch `apps/` (`git diff main --stat -- apps/` is empty), so the spec fails the same way on `main`. The deploy specs have not run since M8. The fix is the engine area's: `token: SETUP_TOKEN` in the three `/setup` calls, as the `test/*.e2e-spec.ts` files have. I tried that as a temporary, uncommitted local edit to run the spec anyway, and it was refused as outside my area, so the spec has not run. What it would exercise was run by hand above: a fresh deploy without the settings variables (the vars today's engine sends) and a `keep` deploy, both `exit=0`, the site enabled, and an `instance_remove` (`exit=0`, nothing left in `/opt/zill/instances/`, 8100 and 8101 free). The engine reads only `commit`, `commit_message` and `database` from the result (`instance-jobs.ts`), so `requirements` is purely additive.

**For T-061 (api and engine):**

- **Tag both variables `!unsafe` in `vars.json`. This is a security requirement, verified.** Ansible 2.22 renders `{{ }}` in any value it reads from `-e @vars.json`, and lookups run in the control plane: `{"zill_odoo_options": {"x": "{{ lookup('pipe', 'id') }}"}}` ran `id` in the dev container (`uid=1000(node)`). The playbook cannot prevent it, because reading the variable renders it. With `"zill_odoo_options": !unsafe {…}` (Ansible reads the file as YAML) the value lands in `odoo.conf` as written: `x_test = {{ lookup('pipe', 'id') }}`. `ansible-runner.ts` writes `JSON.stringify(vars)` today; it must write `!unsafe ` before these two values, and better before every string a person typed. The contract now says so.
- **Shapes:**
  - `zill_odoo_options`: `{name: string}`.
  - `zill_python_packages`: `string[]`, at most 50.
  - Both are required by `instance_configure`. `instance_deploy` treats missing ones as `{}` and `[]`, so today's engine keeps working. Once settings exist, **every deploy must pass them**: a deploy without them writes a plain `odoo.conf` and uninstalls the extras.
  - `instance_configure` also takes `zill_instance_id`, `zill_odoo_version`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls` and `zill_mail_catcher`, the instance's current values.
- **Validation to mirror** (contract, "The instance's settings"):
  - Names: `^[a-z][a-z0-9_]*$`.
  - Values: strings with no `[\x00-\x1f\x7f-\x9f]`, at most 1024 characters.
  - The refused names, plus `smtp_*` while the mail catcher is on. Changing a stage's mail catcher can make stored `smtp_*` options invalid, and the playbook then refuses them.
  - Packages: the playbook's pattern is Python, in verbose mode with `(?i:…)` and `\Z`, in `roles/odoo_instance/defaults/main.yml` (`odoo_instance_package_line`). JS has neither. Port it with `$` (no `m` flag) and spelled-out cases for the archive endings. Also refuse `{` and `}` in values, as a second guard behind `!unsafe`: no Odoo option needs them.
- **Results:**
  - `instance_configure`: `{}`.
  - `instance_deploy` adds `requirements`, a string of up to 64 KB with no final line break. The repository chooses it, link included, so it may hold anything, NUL too: strip `\u0000` before storing it in Postgres, and show it as text only.
- **Failure:** a failed `instance_configure` exits non-zero, like every playbook. "with the new settings. The previous settings were restored and Odoo answers again" means the instance runs on its old `odoo.conf`; "not with the previous settings either" means it is down.
  - **Do not keep settings a failed run tried as the instance's applied settings.** The deploy has no rollback, so the next deploy would apply them and leave the instance down. Packages that run installed stay installed and are recorded in `extra-requirements.txt`. Sending the old list on the next run uninstalls them.
  - A failed start takes about 3 minutes 10 seconds; a successful run about 10 seconds (9 s and 7 s measured, container start included).
- `instance_configure` always restarts Odoo, so a run with no change is a plain restart.
- `instance_configure` writes HTTPS only when the certificate exists, as noted above.
- The three engine deploy specs (`instance-jobs`, `backup-jobs`, `stage-builds`) need `token: SETUP_TOKEN` in their `/setup` call before they can run at all (criterion 7).

**Limitations and proposed follow-ups (for the owner):**

- **A crash loop takes the full 3-minute wait** before the rollback, as the deploy's own wait does: with `Restart=on-failure` Odoo restarts every 5 seconds until the timeout, so a typo leaves the instance down for about 3 minutes. Proposal: stop waiting as soon as the unit's `NRestarts` rises.
- **The deploy does not roll back** options that stop Odoo from starting (the task asks it only of `instance_configure`). It fails with the log lines, like any failed start.
- **Includes in the repository's `requirements.txt`** (`-r other.txt`) are not followed when deciding what stays installed. A removed extra listed only in an included file is uninstalled, then put back by the reinstall step, since pip follows the include.
- **Existing checks anchor with `$`,** which in Python also matches before a final `\n`: `zill_instance_id` `"abcdefgh\n"` passes `^[a-z0-9]{8}$`. The new checks use `\Z`. Proposal: an ansible task to switch the others.
- **Other free-text variables** (`zill_repo_url`, `zill_repo_branch`, `zill_hostname`, the S3 ones) reach Ansible untagged as well. Their checks and the api's validation keep `{{` out of most of them, but the check runs after the rendering. Proposal: an engine task to tag every string in `vars.json` `!unsafe`.
- The `odoo.conf` header still says "Managed by Zill: rewritten on every deploy.", left as it was so a plain file stays byte for byte the same.

**Status left at `todo`,** as the protocol says for a criterion that could not be run. Everything else is built and verified. Once the engine area adds the setup token to the three deploy specs and `instance-jobs.spec.ts` passes, this task can be set to `done`. The owner may also accept it on the manual deploy runs above.

**Coordinator, on merge (2026-12-10):** accepted as done. Criterion 7's deploy spec could not run because the specs post `/setup` without T-049's token, which was broken on `main` before this task. The manual deploy, `keep` and remove runs above cover it for now, and T-061 fixes the specs and runs them on top of this merge.
