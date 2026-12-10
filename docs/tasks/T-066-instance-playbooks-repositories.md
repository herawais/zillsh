---
id: T-066
title: Instance playbooks for attached repositories, a created database and configuration files
area: ansible
status: todo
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
