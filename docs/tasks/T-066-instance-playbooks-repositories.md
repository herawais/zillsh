---
id: T-066
title: Instance playbooks for attached repositories, a created database and configuration files
area: ansible
status: done
depends_on: [T-062]
---

# T-066: Instance playbooks for attached repositories, a created database and configuration files

## Goal

`instance_deploy` and `instance_configure` serve the instance-first model:

- an instance runs any number of attached repositories, in order, each with its own deploy key, and an Enterprise repository after them
- a new instance gets a ready database with only `base`
- updates upgrade only the modules asked for
- `odoo.conf` and the extra requirements arrive as text files

## Context

- [Decision 0004](../decisions/0004-instances-first.md), and the M12 spec's [Server side](../superpowers/specs/2026-12-10-instances-first-design.md#server-side-t-066) and [Behaviour](../superpowers/specs/2026-12-10-instances-first-design.md#behaviour).
- `docs/architecture/playbook-contract.md`: `instance_deploy`, `instance_configure` and "The instance's settings". `docs/architecture/server-layout.md`: "Per instance", and "How the pieces connect" for the addons path.
- `infra/ansible/playbooks/instance_deploy.yml`, `instance_configure.yml`, and the roles `odoo_instance` and `odoo_source`.
- `infra/ansible/run-on-testserver.sh`, and how T-060's Notes ran playbooks directly against the test server.
- The engine's `ansible-runner.ts` tags every `vars.json` string `!unsafe` (T-061). Keep values reaching the server literally.

## Deliverables

1. **`zill_repositories`** replaces `zill_repo_url`, `zill_repo_branch`, `zill_repo_commit` and `zill_deploy_key`. It is an ordered list, which may be empty, of `{id, url, branch, commit, deploy_key, kind}`:
   - `id`: 8 lowercase letters and digits.
   - `kind`: `addons` or `enterprise`, with at most one `enterprise`.
   - `deploy_key`: secret, under `no_log`.
   - `commit`: empty for the branch head.

   Behaviour:
   - Each repository is checked out as the instance user in `repos/<id>/`, with submodules. Its key is stored at `.ssh/repo_<id>`, mode 0600, and used only for that repository.
   - Every repository is fetched before anything else changes. A failed fetch fails the run with "Could not read repository <url>" and changes nothing on the server.
   - Checkouts and keys of repositories no longer listed are deleted.
   - Refuse the old variables with a clear message, so an outdated caller can't half-work.
2. **Addons path:** the Addons repositories in list order, each contributing every folder that directly holds modules (as today). Then the Enterprise repository. Then Odoo's own addons.
3. **`zill_database`: `create`, `keep` or `copy`.**
   - **`create`:**
     - drops and creates the database
     - installs only `base`, with demo data only when `zill_demo`
     - loads `zill_language`
     - sets the main company's country from `zill_country` (ISO alpha-2, or empty to leave it)
     - sets the `admin` user's password from `zill_admin_password` (secret, `no_log`, never in the result)
     - handles each supported version's own flags for demo data. Odoo 19.0 changed them.
   - **`keep`:** keeps the data. A missing database fails with a clear message: the API retries with `create`.
   - **`copy`:** works as today.
   - **None of them installs modules from the repositories.**
4. **`zill_upgrade`:** `none` (restart only), `all` (`-u all`), or a list of module names (`-u` on those). Listed modules that aren't installed are skipped and reported.
5. **`zill_odoo_conf`** (text) replaces `zill_odoo_options`, and **`zill_requirements`** (text) replaces `zill_python_packages`, in both playbooks.
   - Validate them as the spec says. Messages name the line number and the key, never a value.
   - `odoo.conf` holds Zillsh's lines, then `; From the instance's configuration in Zillsh.`, then the instance's text as given, comments included. A `workers` line still replaces Zillsh's `workers = 0` in place.
   - pip installs Odoo's requirements, each repository's `requirements.txt`, and `zill_requirements` together. Packages removed from `zill_requirements` are uninstalled as today, with `extra-requirements.txt` recording the file.
6. **Result** of `instance_deploy`, documented field by field:
   - `repositories`: `{id, commit, commit_message, modules, requirements}` each
   - `duplicates`: `{module, repositories}`
   - `database`: `created`, `kept` or `copied`
   - `skipped_upgrades`
   - `url`
   - `odoo_conf_managed`: Zillsh's lines with `admin_passwd` replaced by `********`

   `instance_configure` returns `odoo_conf_managed` too.
7. **Docs:**
   - **`playbook-contract.md`:** the new variables, refusals and results.
   - **`server-layout.md`:** `repos/<id>/` and `.ssh/repo_<id>`, the addons path order, and the created database. The `repo/` layout goes away.

## Acceptance criteria

All directly against the test server with `run-on-testserver.sh` or an equivalent, since the engine still speaks the old contract until T-067. Record every command, result and time in the Notes.

1. **`create` on 17.0** with two Addons repositories that both contain a module of the same name:
   - `/web/login` answers through Nginx
   - only `base` is installed (plus its auto-installed modules), and none of the repositories' modules
   - the language is installed and the company's country is set
   - logging in as `admin` with the given password works
   - `duplicates` names the module, and the first repository's copy is the one on the addons path
2. **A stand-in Enterprise repository,** a small repository with one module on a branch named `17.0`, comes after the Addons repositories and before Odoo's addons in `addons_path`.
3. **Updates:**
   - `keep` with `zill_upgrade` listing one installed and one uninstalled module: the installed one is upgraded, and the other is reported in `skipped_upgrades`
   - `keep` with one repository removed from the list: its checkout and key are gone
4. **A bad deploy key on the second repository** fails the run before anything changes. The instance still answers, and the key never appears in the output.
5. **`copy`** into a second 17.0 instance works as today.
6. **`instance_configure`:**
   - with an `odoo.conf` text holding comments and `workers = 2`, it applies, and the comments are in the file
   - a text with `db_name = x` is refused, naming line and key only
   - a requirements text adding `tabulate==0.9.0` installs it, and removing the line uninstalls it
7. **`create` on 16.0 and on 19.0** each succeed once.
8. **`ansible-lint` passes.** Every test instance is removed afterwards.

## Out of scope

- The engine and API (T-067). Don't edit `apps/`.
- Ubuntu 26.04 (T-064 was dropped).

## Notes

**Built** (only `infra/ansible/` and the two docs the ansible area owns; `git diff main --stat -- apps/` is empty):

- `roles/odoo_instance/filter_plugins/odoo_instance.py` (new): the checks of `zill_repositories`, `zill_odoo_conf` and `zill_requirements` (`odoo_instance_repository_problems`, `odoo_instance_conf_problems`, `odoo_instance_requirements_problems`), the repositories without their keys (`odoo_instance_public_repositories`), and the line splitting. They are Python because configparser's and git's rules don't fit in Jinja. Each message names the variable, the list position or line number, and the key, never a value: the first 10, then "N more problem(s)".
- `roles/odoo_instance/tasks/repositories.yml` (new): fetch every repository, then check them all out, then find the modules. `files/find_modules.py` now takes several checkouts and reports `duplicates`.
- `roles/odoo_instance/tasks/main.yml`: the `keep` check, `repos/`, the database modes (`create` installs `base` with the version's demo flags and `--load-language`, then sets the language, the company's country and currency, and the admin password), `zill_upgrade`, and the deletion of checkouts and keys no longer listed (plus the old `repo/` and `.ssh/deploy_key`).
- `settings.yml`, `configure.yml`, `check_settings.yml`, `defaults/main.yml`, `templates/odoo.conf.j2`: the two settings are texts now. `odoo.conf` is Zillsh's lines, then `; From the instance's configuration in Zillsh.`, then the text. pip takes each repository's `requirements.txt`. `odoo_conf_managed` is reported.
- `playbooks/instance_deploy.yml` and `instance_configure.yml`: the new checks, the refusal of the old variables, and the new results.
- Docs: `playbook-contract.md` (the `!unsafe` rule now covers the whole mapping, `instance_deploy` rewritten, `instance_configure`, "The instance's settings") and `server-layout.md` (`repos/<id>/`, `.ssh/repo_<id>`, the requirements text, the addons path order, a new "The database" section, the shared Enterprise source removed). `infra/ansible/AGENTS.md`: the layout tree.
- **Fixed on the way:** `configure.yml`'s rollback start waited for the gevent port according to the *new* settings' `workers`, so a rollback from `workers = 2` to threaded would have waited 3 minutes for a port nobody opens. It now uses the previous `odoo.conf`'s `workers`.

**Verified** once, in sequence, after all the playbook and doc work was committed (the owner's testing rule). Until then only `ansible-lint` and `--syntax-check` ran.

**Setup:**

- **Test server:** fresh (`dc up -d --wait testserver`, Ubuntu 24.04), then `server_bootstrap`: `exit=0` in 2m22s (12:47:30 to 12:49:52, `ok=52 changed=32`).
- **Test repositories:** three bare repositories in the fixture's git account (`/srv/git`, the user `git` that `infra/ansible/tests/sample-addons.sh` sets up), each with its own deploy key, authorized with `sample-addons.sh authorize`:
  - `t066_one` on `main`: `t066_shared`, `t066_one` 1.0, and `requirements.txt` with `humanize==4.9.0`
  - `t066_two` on `main`: `t066_shared`, `t066_two`
  - `t066_ent` on `17.0`: `t066_ent`, the stand-in Enterprise repository

  In the vars they are `ra066one`, `rb066two` and `rc066ent` (`kind: enterprise`), with `git@testserver:/srv/git/<name>.git` URLs.
- **The runs:**
  - Every run is `caffeinate -i docker compose -f compose.dev.yml run --rm -T dev infra/ansible/run-on-testserver.sh <playbook> - < vars/<run>.json`.
  - Each vars file is written the way the engine writes it: `!unsafe {…}`, JSON, mode 0600, outside the repository.
  - The admin password is a test value with `'`, `"`, `\`, `{{ x }}` and `é` in it.
- **Checks, on the test server as root:**
  - `/web/login` through Nginx: `curl -H 'Host: <id>.zill.test' http://127.0.0.1/web/login`
  - the database: `psql` on `ir_module_module`, `res_lang`, the company's partner and currency, the admin's partner
  - where a module loads from: `get_module_path()` in `odoo-bin shell`
  - the login: JSON-RPC `common.login` through Nginx, as `admin` with the password (expect uid `2`) and with a wrong one (expect `false`)
  - "State" means: the unit's start time, the md5 of `odoo.conf`, the Nginx site and `extra-requirements.txt`, the checkouts and their `HEAD`s, and each key's mode, owner and md5.
- **Instances:** `t066main` (17.0, ports 8100/8101), `t066copy` (17.0, 8102/8103), `t066v016` (16.0, 8104/8105), `t066v019` (19.0, 8106/8107). All have `zill_mail_catcher: true` and `zill_tls: none`.

**1. `create` on 17.0 with two Addons repositories sharing a module: pass.**

- **Run:** `t066main` with `zill_repositories` `[ra066one, rb066two]`, `fr_FR`, `BE`, `zill_demo: false`, `zill_upgrade: none`, empty texts. `exit=0` in 8m05s (12:50:55 to 12:59:00, `ok=54 changed=25`). That time includes the first clone of the 17.0 source and the venv.
- **Result:**
  - `database: "created"`, `skipped_upgrades: []`
  - `duplicates: [{"module": "t066_shared", "repositories": ["ra066one", "rb066two"]}]`
  - `repositories`: `ra066one` at `6c18207…` "Add the one modules", modules `t066_one, t066_shared`, requirements `humanize==4.9.0`; `rb066two` at `03abc75…`, modules `t066_shared, t066_two`, requirements `""`
  - `odoo_conf_managed` with `admin_passwd = ********`
- **Nginx:** `/web/login` gives `200`.
- **Installed:** `auth_totp base base_import base_import_module base_setup bus iap web web_editor web_tour web_unsplash`, which is `base` and what auto-installs with it. `t066_one`, `t066_shared` and `t066_two` are `uninstalled`.
- **Language and country:** active languages `fr_FR` (`en_US` is inactive), admin language `fr_FR`, company country and currency `BE EUR`. Demo: `base.demo` is `f`, and there is no `base.partner_demo`.
- **Login:** `admin` with the password gives `2`; a wrong password gives `false`. The password's first 12 characters appear nowhere in the run's output.
- **Addons path:** `repos/ra066one`, `repos/rb066two`, then Odoo's two folders. `t066_shared` loads from `/opt/zill/instances/t066main/repos/ra066one/t066_shared`.
- **Keys:** `.ssh/repo_ra066one` and `.ssh/repo_rb066two`, mode 600, owned by `zill_t066main`.

**2. Enterprise repository in the addons path: pass.**

- **Run:** `keep` with `[ra066one, rc066ent, rb066two]`. The Enterprise repository is deliberately in the middle of the list. `exit=0` in 14s (12:59:51, `changed=6`).
- **Result:** `database: "kept"`, three repositories in list order, `t066_ent` found in `rc066ent` at `01d9c95…`.
- **Addons path:** `addons_path = …/repos/ra066one,…/repos/rb066two,…/repos/rc066ent,/opt/zill/src/17.0/odoo/odoo/addons,/opt/zill/src/17.0/odoo/addons`. `t066_ent` loads from `repos/rc066ent/t066_ent`. `/web/login` gives `200`.

**3. Updates: pass.**

- **Upgrade:**
  - **Setup:** `t066_one` was installed by hand (`odoo-bin -i t066_one --stop-after-init` as the instance user), giving `t066_one=installed 17.0.1.0`. Then a commit setting it to 1.1 was pushed to `t066_one` (`8149cce…`).
  - **Run:** `keep` with `zill_upgrade: ["t066_one", "t066_two"]`. `exit=0` in 16s (13:00:24, `changed=6`). "Upgrade the modules asked for" reports `changed`.
  - **After:** `t066_one=installed 17.0.1.1`, `t066_two` still `uninstalled`, `skipped_upgrades: ["t066_two"]`, and `ra066one`'s commit is `8149cce…` "t066_one 1.1".
- **Repository removed:**
  - **Run:** `keep` with `[ra066one, rc066ent]`. `exit=0` in 12s (13:00:44, `changed=7`). "Delete the checkouts and deploy keys of repositories no longer attached" deleted `repos/rb066two` and `.ssh/repo_rb066two`. The old layout's `repo` and `.ssh/deploy_key` were absent (`ok`).
  - **After:** `repos/` holds `ra066one` and `rc066ent`; `.ssh/` holds `known_hosts`, `repo_ra066one` and `repo_rc066ent`. `duplicates: []`, and `/web/login` gives `200`.

**4. Bad deploy key on the second repository: pass.**

- **Run:** `keep` with `[ra066one, rc066ent]`, where `rc066ent`'s `deploy_key` is a key the git server doesn't know. `exit=2` in 5s (13:00:59, `failed=1 rescued=1`).
- **Where it stopped:** at "Check every repository could be read", with "Could not read repository git@testserver:/srv/git/t066_ent.git: git@testserver: Permission denied (publickey). fatal: Could not read from remote repository. …". The rescue then removed the `.new` keys and failed again with the same message.
- **Nothing changed:** the state before and after is identical, including the unit's start time, `odoo.conf`, the stored `repo_rc066ent` (md5 unchanged), and both `HEAD`s. No `.new` key is left, and `/web/login` gives `200`.
- **No key in the output:** none of the bad key's base64 lines appears in the output, nor `BEGIN OPENSSH`.

**5. `copy` into a second 17.0 instance: pass.**

- **Run:** `t066copy`, `copy` from `t066main`, `[ra066one, rc066ent]`, `zill_upgrade: all`. `exit=0` in 5m14s (13:01:07 to 13:06:21, `changed=26`). Most of that is the new instance's venv.
- **Result:** `database: "copied"`.
- **The copy:** `/web/login` gives `200`. It holds the source's state: `t066_one` installed, `fr_FR`, `BE EUR`. The source's admin password logs in (`2`). It has its own `database.uuid` (`5436…` against the source's `4ddf…`) and `database.is_neutralized = true`. Its addons path is its own `repos/ra066one`, `repos/rc066ent`, then Odoo.

**6. `instance_configure`: pass.**

- **Comments and `workers = 2`:** `t066main` with the text "`; Two workers, so websockets go to the gevent port` / `workers = 2` / blank / `# Longer requests for big reports` / `limit_time_real = 240`". `exit=0` in 8s (13:06:50).
  - The `odoo.conf` written has Zillsh's lines with `workers = 2` in Zillsh's spot, then `; From the instance's configuration in Zillsh.`, then both comments, the blank line and `limit_time_real = 240`.
  - There are 6 `odoo-bin` processes, and 8100 and 8101 listen. The site sends `/websocket` to 8101. Through Nginx, `/web/login` gives `200` and a websocket upgrade gives `101`.
  - `odoo_conf_managed` showed `workers = 2`. Since the change in "After review" below, it leaves that line out.
- **`db_name = x`:** the text `limit_time_real = 240` / `db_name = x`. `exit=2` in 2s (13:07:02), at "Check the instance's settings", with "zill_odoo_conf line 2: db_name is managed by Zillsh". The state is unchanged, and neither `= x` nor `240` appears in the output.
- **Requirements:**
  - Before: `import tabulate` gives `ModuleNotFoundError`.
  - Adding: requirements `# For the reports` / `tabulate==0.9.0`. `exit=0` in 9s (13:07:18). `import tabulate` gives `0.9.0`, and `extra-requirements.txt` is the text with a final line feed.
  - Removing: requirements `# For the reports`. `exit=0` in 8s (13:07:27). "Uninstall the Python packages taken off the instance's requirements" reports `changed`, and `import tabulate` gives `ModuleNotFoundError` again.
  - `humanize` (from `ra066one`'s `requirements.txt`) stays at `4.9.0` throughout, and `/web/login` gives `200`.

**7. `create` on 16.0 and on 19.0: pass.** Each run was the first deploy of its version on the server, so it includes the source clone and the venv. My first try used 7-character instance ids (`t066v16`), which the deploy check correctly refused in 1s (`zill_instance_id must be 8 lowercase letters and digits`), so I reran with 8-character ids.

- **16.0:** `t066v016`, `[ra066one]`, `en_US`, country `""`, no demo. `exit=0` in 8m03s (13:08:13 to 13:16:16, `changed=24`).
  - `database: "created"`, and `/web/login` gives `200`.
  - Installed: `auth_totp base base_import bus web web_editor web_kanban_gauge web_tour`. The repository's modules are uninstalled.
  - Active languages `en_US`; the company has no country; `base.demo` is `f`.
  - The admin login gives `2`.
- **19.0:** `t066v019`, `[ra066one]`, `es_ES`, `ES`, `zill_demo: true`. `exit=0` in 7m47s (13:16:17 to 13:24:04, `changed=24`).
  - `database: "created"`, and `/web/login` gives `200`.
  - Installed: `api_doc auth_passkey auth_totp base base_import base_import_module base_setup bus html_editor iap rpc web web_tour web_unsplash`. The repository's modules are uninstalled.
  - Active languages `es_ES`, admin language `es_ES`, company `ES EUR`.
  - Demo is loaded through 19.0's `--with-demo`: `base.demo` is `t`, and `base.partner_demo` exists.
  - The admin login gives `2`.

**8. `ansible-lint`, and the cleanup: pass.**

- **Lint and syntax:** `dc run --rm dev ansible-lint infra/ansible` gives "Passed: 0 failure(s), 0 warning(s) in 54 files processed of 62 encountered. Last profile that met the validation criteria was 'production'" (13:24). `ansible-playbook --syntax-check` passes for all six playbooks.
- **Instances removed:** `instance_remove` for `t066copy`, `t066main`, `t066v016` and `t066v019`, each `exit=0` in 5 to 6s (13:24:45 to 13:25:01).
- **Fixture removed:** the three test repositories and their four test keys (three authorized, one never authorized) were deleted from `/srv/git`.
- **Checked afterwards:** `/opt/zill/instances/` is empty. There are no `zill_t066*` users, databases, Nginx sites or units, and nothing listens on 8100 to 8109. `/srv/git` holds only the fixture's `sample_addons.git`. The shared sources `/opt/zill/src/{16.0,17.0,19.0}` stay, as on any server.

**Extra checks** (13:24):

- **Old variables:** `instance_deploy` with `zill_repo_url` and `zill_odoo_options` gives `exit=2` in 1s, at the first variables check: "zill_repo_url, zill_repo_branch, zill_repo_commit and zill_deploy_key belong to the old contract, pass zill_repositories".
- **`keep` without a database:** `t066none` gives `exit=2` in 3s, at "Check there is a database to keep": "Instance t066none has no database on this server to keep; deploy it with zill_database create." No user or home was created.

Not run: the engine's deploy specs. The engine still speaks the old contract until T-067, as the task says.

**For T-067 (engine and api).** The contract is `docs/architecture/playbook-contract.md`; this is the short version.

- **`vars.json`:** tag the whole mapping `!unsafe` (`!unsafe {…}`), as the engine does today. Every string then reaches the server literally, keys and the admin password included. Booleans and integers stay what they are, so `zill_demo` and `zill_mail_catcher` must be JSON `true`/`false` and the ports JSON numbers, never strings.
- **`instance_deploy` variables**, all required unless noted:
  - `zill_instance_id`, `zill_odoo_version`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls`, `zill_tls_email`, `zill_mail_catcher`: as today.
  - `zill_repositories`: a list, possibly empty, of `{id, url, branch, commit, deploy_key, kind}`, every field a string, every field present:
    - `id`: `^[a-z0-9]{8}$`, unique.
    - `url`: the api's `GIT_URL` rule. HTTPS URLs carrying a user name or password are refused.
    - `branch`: `^[A-Za-z0-9._][A-Za-z0-9._/-]{0,254}$`. For the Enterprise repository, pass the Odoo version: the playbook doesn't check it.
    - `commit`: `""` for the head, or `^[0-9a-f]{7,40}$`.
    - `deploy_key`: the private key text, or `""`. It isn't stored or used for an HTTPS URL.
    - `kind`: `addons` or `enterprise`, at most one `enterprise`.
  - `zill_database`: `create`, `keep` or `copy`. `zill_copy_from` only with `copy`.
  - Only with `create`:
    - `zill_language`: `^[a-z]{2,3}(_[A-Z0-9]{2,3})?(@[A-Za-z]+)?$`
    - `zill_country`: `""` or two letters, either case
    - `zill_demo`: a boolean
    - `zill_admin_password`: a non-empty string
  - `zill_upgrade`: `"none"`, `"all"`, or a list (possibly empty) of `^[A-Za-z0-9_]+$`. It is required in every mode and applies to `create` and `copy` too (`all` after a copy upgrades the copy).
  - `zill_odoo_conf` and `zill_requirements`: strings, `""` for none. They are required by both playbooks.
- **Refused by name:** `zill_repo_url`, `zill_repo_branch`, `zill_repo_commit`, `zill_deploy_key`, `zill_odoo_options`, `zill_python_packages`. Also `zill_database: fresh`, which isn't one of the modes.
- **`instance_configure` variables:** `zill_instance_id`, `zill_odoo_version`, `zill_http_port`, `zill_gevent_port`, `zill_hostname`, `zill_tls`, `zill_mail_catcher`, `zill_odoo_conf`, `zill_requirements`.
- **`instance_deploy` result:**
  - `repositories`: `[{id, commit, commit_message, modules, requirements}]` in the order of `zill_repositories`.
    - `commit`: the full SHA.
    - `commit_message`: its first line.
    - `modules`: sorted.
    - `requirements`: the repository's `requirements.txt`, up to 64 KB, without its final line break, `""` when there is none. The repository chooses this text, so strip NUL before storing it in Postgres and show it as text only.
  - `duplicates`: `[{module, repositories: [ids in addons path order]}]`, sorted by module.
  - `database`: `created`, `kept` or `copied`.
  - `skipped_upgrades`: names in list order, `[]` for `none` and `all`.
  - `url`.
  - `odoo_conf_managed`: Zillsh's lines, joined by `\n`, no final one, with `admin_passwd = ********`.
- **`instance_configure` result:** `{odoo_conf_managed}`.
- **Retry `keep` as `create`:** a `keep` without a database fails, before anything changes, with "Instance <id> has no database on this server to keep; deploy it with zill_database create." Match on "has no database on this server to keep" (see the extra checks above). The retry needs the `create` variables (language, country, demo, admin password), so the api must have them at hand whenever it sends `keep`.
- **Failures the api should show:**
  - "Could not read repository <url>: <git's error>"
  - "Repository <url> has no commit <commit>"
  - "Could not check out repository <url>: <git's error>"
  - `zill_repositories item N (<id>): …`
  - `zill_odoo_conf line N: key …`
  - `zill_requirements line N: …`

  None of them holds a key, a password or a settings value.
- **`workers`:** a `workers` line of `zill_odoo_conf` moves up to Zillsh's `workers` spot and is left out of the instance's lines below, because Odoo refuses a key set twice. So the `odoo.conf` on the server isn't the text "as given" for that one line. `odoo_conf_managed` then leaves Zillsh's `workers` line out (the owner's decision, below), so Zillsh's lines followed by the text show each key once. Without a `workers` line in the text, it holds `workers = 0`.
- **Instances deployed before T-066** carry `repo/` and `.ssh/deploy_key`. Their first deploy under the new contract writes `repos/<id>/` and `odoo.conf`, then deletes `repo/` and `.ssh/deploy_key`. Their databases keep the modules installed from the old checkout: deploy them with `keep`, so the modules are found again at `repos/<id>/`.
- **Timing:**
  - A first deploy of a new Odoo version clones its source and builds a venv: about 8 minutes on 17.0 here.
  - A `keep` without new packages takes 12 to 16 seconds.
  - A failed fetch takes 5 seconds.

**Implementation choices made here** (small ones, none reopens a decision):

- **Keys during the fetch:** each key is written as `.ssh/repo_<id>.new` (0600, `no_log`). The `.new` files replace the stored keys only after every repository has been fetched, and they are deleted if a fetch fails. So a bad key never replaces a good one.
- **Checkouts:**
  - A new repository is cloned with `--no-checkout --single-branch --branch <branch>`: the branch's full history, no shallow clone. A partial clone (`--filter=blob:none`) would save disk on big repositories; it's a possible follow-up.
  - A checked-out repository fetches `+refs/heads/<branch>:refs/remotes/origin/<branch>` from the given URL, so a changed URL or branch takes effect.
  - Checkout is `git checkout --force --detach` plus `git submodule sync` and `update --init --recursive`. Submodules are fetched at checkout, so a submodule that can't be fetched fails after the fetch step. That failure is rolled back: every checkout returns to its previous commit, and checkouts this run started are removed.
- **SSH:** `BatchMode=yes`, `StrictHostKeyChecking=accept-new` (the git host's key is accepted on first contact, in the instance's `known_hosts`), `IdentitiesOnly=yes -i .ssh/repo_<id>` when there is a key, and `GIT_TERMINAL_PROMPT=0`.
- **HTTPS URLs:** their key isn't stored or used. HTTPS URLs with credentials in them are refused, by the api's own `GIT_URL` rule.
- **`create`:**
  - The database is created empty. `odoo-bin -i base` loads demo data on 16.0 to 18.0 unless given `--without-demo=all`, and on 19.0 only with `--with-demo`. `--load-language` is passed unless the language is `en_US`.
  - Then `odoo-bin shell` (the script on stdin) checks the language is active, makes it the admin's, and sets the company's country and that country's currency, as Odoo's database manager does. On 19.0 the manager also sets the admin's time zone from the country; that isn't done here.
  - The admin password goes in a second, `no_log` shell, base64-encoded inside the script, never on a command line.
  - `create` also deletes the dropped database's filestore.
- **`zill_upgrade` with a list:** the installed modules (state `installed` or `to upgrade`) are read with `psql`, and `-u` runs on those only.
- **The `odoo.conf` text:**
  - Blank lines count as nothing: with only blank lines, the `; From the instance's configuration in Zillsh.` comment is left out too.
  - A lone carriage return is refused. Python reads it as a line break, so a comment could hide an option behind it.
  - Indented lines, `:` delimiters, `[section]` lines and duplicate keys are refused, because configparser would read them as something other than what the dashboard shows.
- **`instance_configure`** keeps the addons path from the current `odoo.conf` and refuses to run without one. It reads the repositories' `requirements.txt` from `repos/`, as checked out by the last deploy.
- **Deleting repositories that are no longer listed** happens after `odoo.conf` stops naming them, so a failure in between never leaves Odoo pointing at a deleted folder.
- **A first deploy whose fetch fails** leaves the new user and home, and, for a new version, the shared source clone. The next deploy reuses them; `instance_remove` deletes them.
- The `odoo.conf` header now says Zillsh.

**Open points for the owner** (behaviour the spec leaves open; nothing here was invented beyond what is listed):

1. **`workers` in the managed part.** The spec says a `workers` line "replaces Zillsh's `workers = 0` in place", so it moves up into Zillsh's lines and is left out of the instance's lines below, because Odoo refuses a key set twice. `odoo_conf_managed` shows the effective value. T-070's editor shows Zillsh's lines greyed out above the instance's own text, so with `workers = 2` in the text, the number appears twice: greyed out, and in the text. Either T-070 hides the managed `workers` line when the text has one, or the playbook reports `workers = 0` (the file would then differ from what is shown). **Decided by the owner:** fixed in the playbook. See "After review" below.
2. **"Changes nothing on the server" on a first deploy.** Git runs as the instance user, so that user, its home and folders exist before the fetch. A first deploy whose fetch fails leaves them, plus the shared Odoo source when the version is new, because `odoo_source` runs before the role. An existing instance is left exactly as it was (criterion 4). Making a first deploy leave nothing would mean fetching as another user or undoing the user. I didn't do either, because it changes behaviour.
3. **T-068 must mirror rules a little stricter than the spec's wording.** "Lines are `key = value`, comments or blank" is enforced as configparser reads it. The following are refused too, each because Odoo would read the line differently from how the dashboard shows it:
   - indented lines (configparser continues the option above)
   - `key: value`
   - `[section]`
   - duplicate keys
   - any control character but tab, in any line, including a lone carriage return

   The rules are in `roles/odoo_instance/filter_plugins/odoo_instance.py`. T-068's plan to leave out `smtp_*` lines while mail is caught fits: the playbook refuses them then.
4. **Clone size.** Each instance clones its repositories' branch with full history: no shared Enterprise source any more (the spec's per-instance `repos/<id>/`), and no shallow clone, because a pinned commit must be reachable. An Enterprise checkout per instance costs disk. `--filter=blob:none` is a possible follow-up; it wasn't measured here.
5. **Not checked:** the Enterprise repository's branch against `zill_odoo_version`. The spec has the api pass the version.
6. **Not set:** the admin's time zone. Odoo 19.0's database manager sets it from the country; `create` doesn't.

**After review, open point 1 (the owner's decision):** when `zill_odoo_conf` sets `workers`, `odoo_conf_managed` (from both playbooks) leaves out Zillsh's `workers` line; otherwise it keeps `workers = 0`. The `odoo.conf` on the server is unchanged: the text's line still replaces Zillsh's in place. The change is `odoo_instance_conf_managed_report` in `roles/odoo_instance/defaults/main.yml`, and the contract documents it. Lint passes. Verified on one 17.0 instance, `t066wrkr` (13:28 to 13:36), with `admin_passwd = ********` in every result:
- `create`: `exit=0` in 7m19s. 17 managed lines, including `workers = 0`.
- Configure with `workers = 2`: `exit=0` in 9s. 16 managed lines, no `workers` line. The server's `odoo.conf` has `workers = 2` at line 8, and 6 `odoo-bin` processes run.
- Configure without `workers`: `exit=0` in 8s. 17 lines, `workers = 0` again, and the server has `workers = 0` with 1 process.
- `/web/login` gave `200` after each run. Then `instance_remove` gave `exit=0`, and nothing is left.
