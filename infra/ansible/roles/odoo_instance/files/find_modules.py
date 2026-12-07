"""Prints the Odoo modules in a repository and the folders that hold them, as JSON.

A module is a folder with a __manifest__.py. Folders inside a module, hidden
folders and symbolic links are not searched. Names that are not plain
identifiers are skipped: Odoo cannot import them, and the role puts module
names into SQL.
"""

import json
import os
import re
import sys

repo = sys.argv[1]
modules = {}
for folder, subfolders, files in os.walk(repo):
    if folder != repo and "__manifest__.py" in files:
        name = os.path.basename(folder)
        if re.fullmatch(r"[A-Za-z0-9_]+", name):
            modules.setdefault(name, os.path.dirname(folder))
        subfolders.clear()
    else:
        subfolders[:] = sorted(s for s in subfolders if not s.startswith("."))

print(json.dumps({"modules": sorted(modules), "addons_paths": sorted(set(modules.values()))}))
