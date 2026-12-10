"""Prints the Odoo modules in an instance's repositories, the folders that hold them,
and the modules found in more than one repository, as JSON.

The arguments are the repositories' checkouts (repos/<id>), in the order of the
addons path. A module is a folder with a __manifest__.py. Folders inside a module,
hidden folders and symbolic links are not searched. Names that are not plain
identifiers are skipped: Odoo cannot import them, and the role puts module names
into SQL.

    {"repositories": {"<id>": {"modules": [...], "addons_paths": [...]}},
     "duplicates": [{"module": "...", "repositories": ["<id>", ...]}]}

A duplicate's repositories are in the order of the addons path, so Odoo loads the
module from the first.
"""

import json
import os
import re
import sys


def find(repo):
    modules = {}
    for folder, subfolders, files in os.walk(repo):
        if folder != repo and "__manifest__.py" in files:
            name = os.path.basename(folder)
            if re.fullmatch(r"[A-Za-z0-9_]+", name):
                modules.setdefault(name, os.path.dirname(folder))
            subfolders.clear()
        else:
            subfolders[:] = sorted(s for s in subfolders if not s.startswith("."))
    return {"modules": sorted(modules), "addons_paths": sorted(set(modules.values()))}


repositories = {}
found_in = {}
for repo in sys.argv[1:]:
    repo_id = os.path.basename(repo.rstrip("/"))
    repositories[repo_id] = find(repo)
    for module in repositories[repo_id]["modules"]:
        found_in.setdefault(module, []).append(repo_id)

duplicates = [{"module": module, "repositories": ids} for module, ids in sorted(found_in.items()) if len(ids) > 1]
print(json.dumps({"repositories": repositories, "duplicates": duplicates}))
