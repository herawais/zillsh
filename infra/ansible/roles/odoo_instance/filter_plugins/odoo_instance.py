"""Filters for the odoo_instance role: the checks of the lists and texts that
instance_deploy and instance_configure take from the engine (zill_repositories,
zill_odoo_conf and zill_requirements), and the lines read from those texts.

Each *_problems filter returns its problems as messages for the user; none
means the value may be used. Messages name positions, lines and keys, never a
value: an odoo.conf value or a requirement line may hold a credential, and a
deploy key always is one. The rules are those of docs/architecture/
playbook-contract.md, and the api checks them first.

Values arrive tagged !unsafe (the engine tags the whole vars.json mapping), so
Ansible never renders them; these filters only read them.
"""

import re
from collections.abc import Mapping, Sequence

# --- zill_repositories ---------------------------------------------------------

REPOSITORY_FIELDS = ("id", "url", "branch", "commit", "deploy_key", "kind")
REPOSITORY_ID = re.compile(r"[a-z0-9]{8}")
# The api's rule (GIT_URL in apps/api/src/modules/projects/git.ts): SSH,
# scp-like or ssh://, or HTTPS without a user name or password, since messages
# name the URL. Nothing starts with "-", so git never reads one as an option.
GIT_URL = re.compile(
    r"https://[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]+)?/[A-Za-z0-9._~/-]+"
    r"|ssh://[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*(:[0-9]+)?/[A-Za-z0-9._~/-]+"
    r"|[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9._~/-]+"
)
BRANCH = re.compile(r"[A-Za-z0-9._][A-Za-z0-9._/-]{0,254}")
COMMIT = re.compile(r"([0-9a-f]{7,40})?")
KINDS = ("addons", "enterprise")

# --- zill_odoo_conf ----------------------------------------------------------------

# The odoo.conf options Zillsh writes, which the instance's text may not set;
# nor smtp_* while mail goes to the mail catcher. workers is the exception: the
# text's value replaces Zillsh's workers = 0.
MANAGED_OPTIONS = frozenset(
    "db_name dbfilter db_host db_port db_user db_password db_sslmode addons_path data_dir http_port"
    " http_interface http_enable gevent_port longpolling_port xmlrpc_port xmlrpc_interface proxy_mode"
    " list_db admin_passwd logfile syslog pidfile".split()
)
OPTION_NAME = re.compile(r"[a-z][a-z0-9_]*")
CONF_MAX_BYTES = 64 * 1024
VALUE_MAX_CHARACTERS = 1024
# Control characters (U+0000 to U+001F, U+007F to U+009F) and lone surrogates,
# which no file can hold. Python reads a lone carriage return as a line break,
# so a comment holding one could hide an option. Comments and blank lines may
# hold tabs; values may not, nor { and }, which no option needs.
REFUSED_IN_LINE = re.compile("[\x00-\x08\x0a-\x1f\x7f-\x9f\ud800-\udfff]")
REFUSED_IN_VALUE = re.compile("[\x00-\x1f\x7f-\x9f\ud800-\udfff{}]")

# --- zill_requirements -------------------------------------------------------------

# A requirement line names a package: a name, optional extras, optional version
# specifiers, an optional environment marker. Verbose: spaces in the pattern are
# ignored outside [...], and # starts a comment.
REQUIREMENT_LINE = re.compile(
    r"""(?x)
    (?![A-Za-z0-9._-]*\.(?i:whl|zip|tgz|tbz|txz|tlz|tar(\.(gz|bz2|xz|lz|lzma))?)(?![A-Za-z0-9._-]))  # pip takes name.whl for a file
    [A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?                                                     # the name
    ([ ]*\[[ ]*[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?([ ]*,[ ]*[A-Za-z0-9]([A-Za-z0-9._-]*[A-Za-z0-9])?)*[ ]*\])?  # extras
    ([ ]*(~=|===|==|!=|<=|>=|<|>)[ ]*[A-Za-z0-9.*+!_-]+                                         # versions
     ([ ]*,[ ]*(~=|===|==|!=|<=|>=|<|>)[ ]*[A-Za-z0-9.*+!_-]+)*)?
    ([ ]*;[ A-Za-z0-9_.'"<>=!~(),-]+)?                                                           # an environment marker
    [ ]*"""
)
MAX_REQUIREMENTS = 100

# A user who pastes a broken file gets the first problems, not thousands.
MAX_MESSAGES = 10


def lines(text):
    """The lines of a text, split at line feeds only. A final line feed ends the
    last line rather than starting an empty one."""
    if not isinstance(text, str) or text == "":
        return []
    found = text.split("\n")
    return found[:-1] if text.endswith("\n") else found


def _is_blank_or_comment(line, prefixes):
    stripped = line.lstrip(" \t")
    return stripped == "" or stripped[0] in prefixes


def _capped(name, problems):
    if len(problems) <= MAX_MESSAGES:
        return problems
    more = len(problems) - MAX_MESSAGES
    return problems[:MAX_MESSAGES] + ["%s: %d more problem%s" % (name, more, "" if more == 1 else "s")]


def repository_problems(repositories):
    """zill_repositories: an ordered list, which may be empty, of
    {id, url, branch, commit, deploy_key, kind}, at most one of kind enterprise."""
    name = "zill_repositories"
    if not isinstance(repositories, Sequence) or isinstance(repositories, (str, bytes)):
        return [name + " must be a list of repositories"]
    problems = []
    seen = {}
    enterprise = []
    for position, repository in enumerate(repositories, 1):
        where = "%s item %d" % (name, position)
        if not isinstance(repository, Mapping) or not all(
            isinstance(repository.get(field), str) for field in REPOSITORY_FIELDS
        ):
            problems.append(where + " must be an object of text fields " + ", ".join(REPOSITORY_FIELDS))
            continue
        if REPOSITORY_ID.fullmatch(repository["id"]):
            where += " (%s)" % repository["id"]
            if repository["id"] in seen:
                problems.append("%s: its id is the id of item %d" % (where, seen[repository["id"]]))
            seen.setdefault(repository["id"], position)
        else:
            problems.append(where + ": id must be 8 lowercase letters and digits")
        if not GIT_URL.fullmatch(repository["url"]):
            problems.append(where + ": url must be an SSH or HTTPS git URL, without a user name or password")
        if not BRANCH.fullmatch(repository["branch"]):
            problems.append(where + ": branch must be a branch name")
        if not COMMIT.fullmatch(repository["commit"]):
            problems.append(where + ": commit must be empty or a commit SHA of 7 to 40 lowercase hex digits")
        if repository["kind"] not in KINDS:
            problems.append(where + ": kind must be addons or enterprise")
        elif repository["kind"] == "enterprise":
            enterprise.append(str(position))
    if len(enterprise) > 1:
        problems.append("%s may hold one enterprise repository, not %d (items %s)" % (name, len(enterprise), ", ".join(enterprise)))
    return _capped(name, problems)


def public_repositories(repositories):
    """The repositories without their deploy keys, safe to loop over and show:
    keyed says whether the repository has a key Zillsh stores and uses, which is
    never the case for an HTTPS URL."""
    return [
        dict(
            {field: repository[field] for field in REPOSITORY_FIELDS if field != "deploy_key"},
            keyed=repository["deploy_key"] != "" and not repository["url"].startswith("https://"),
        )
        for repository in repositories
    ]


def odoo_conf_problems(text, mail_catcher=False):
    """zill_odoo_conf: lines of key = value, comments (; or #) or blank lines,
    at most 64 KB."""
    name = "zill_odoo_conf"
    if not isinstance(text, str):
        return [name + " must be text"]
    problems = []
    if len(text.encode("utf-8", "surrogatepass")) > CONF_MAX_BYTES:
        problems.append(name + " must be at most 64 KB")
    seen = {}
    for number, line in enumerate(lines(text), 1):
        where = "%s line %d" % (name, number)
        if REFUSED_IN_LINE.search(line):
            problems.append(where + " holds control characters")
            continue
        if _is_blank_or_comment(line, ";#"):
            continue
        # Odoo's configparser reads an indented line as more of the option above.
        if line[0] in " \t":
            problems.append(where + ": an option must start at the beginning of the line")
            continue
        if line[0] == "[":
            problems.append(where + ": section headers are not allowed, Zillsh writes [options]")
            continue
        key, equals, value = line.partition("=")
        key = key.rstrip(" \t")
        if not equals:
            problems.append(where + " must be key = value, a comment or blank")
        elif not OPTION_NAME.fullmatch(key):
            problems.append(where + ": a key must be lowercase letters, digits and _, starting with a letter")
        elif key in MANAGED_OPTIONS:
            problems.append("%s: %s is managed by Zillsh" % (where, key))
        elif mail_catcher and key.startswith("smtp_"):
            problems.append("%s: %s is managed by Zillsh while mail goes to the mail catcher" % (where, key))
        elif key in seen:
            problems.append("%s: %s is already set on line %d" % (where, key, seen[key]))
        else:
            seen[key] = number
            value = value.strip(" \t")
            if len(value) > VALUE_MAX_CHARACTERS or REFUSED_IN_VALUE.search(value):
                problems.append(
                    "%s: the value of %s must be one line of at most %d characters, without control characters, { or }"
                    % (where, key, VALUE_MAX_CHARACTERS)
                )
    return _capped(name, problems)


def requirements_problems(text):
    """zill_requirements: requirement lines, comments (#) or blank lines, at
    most 100 requirement lines."""
    name = "zill_requirements"
    if not isinstance(text, str):
        return [name + " must be text"]
    problems = []
    count = 0
    for number, line in enumerate(lines(text), 1):
        where = "%s line %d" % (name, number)
        if REFUSED_IN_LINE.search(line):
            problems.append(where + " holds control characters")
            continue
        if _is_blank_or_comment(line, "#"):
            continue
        count += 1
        if not REQUIREMENT_LINE.fullmatch(line):
            problems.append(
                where + " must be a package name with optional extras, versions and an environment marker"
                " (pip options, name @ url references, paths, archive files and comments after a package are refused)"
            )
    if count > MAX_REQUIREMENTS:
        problems.append("%s may hold at most %d requirement lines, not %d" % (name, MAX_REQUIREMENTS, count))
    return _capped(name, problems)


def requirement_lines(text):
    """The requirement lines of a checked zill_requirements, without comments,
    blank lines and the spaces around them."""
    return [line.strip(" ") for line in lines(text) if not _is_blank_or_comment(line, "#")]


class FilterModule:
    def filters(self):
        return {
            "odoo_instance_lines": lines,
            "odoo_instance_repository_problems": repository_problems,
            "odoo_instance_public_repositories": public_repositories,
            "odoo_instance_conf_problems": odoo_conf_problems,
            "odoo_instance_requirements_problems": requirements_problems,
            "odoo_instance_requirement_lines": requirement_lines,
        }
