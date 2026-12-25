"""Filters for the odoo_instance role: the checks of the lists and texts that
instance_deploy, instance_configure and instance_domains take from the engine
(zill_repositories, zill_odoo_conf, zill_requirements, zill_domains,
zill_renew and zill_cloudflare_token), the lines read from those texts, and each
domain's certificate as the playbooks report it.

Each *_problems filter returns its problems as messages for the user; none
means the value may be used. Messages name positions, lines and keys, never a
value: an odoo.conf value or a requirement line may hold a credential, and
deploy keys and Cloudflare tokens always are. Domain names are no secret, so
messages name them. The rules are those of
docs/architecture/playbook-contract.md, and the api checks them first.

Values arrive tagged !unsafe (the engine tags the whole vars.json mapping), so
Ansible never renders them; these filters only read them.
"""

import json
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
# text's value replaces Zillsh's workers = 0; and server_wide_modules, which
# Zillsh's login lines merge with zillsh_login.
MANAGED_OPTIONS = frozenset(
    "db_name dbfilter db_host db_port db_user db_password db_sslmode addons_path data_dir http_port"
    " http_interface http_enable gevent_port longpolling_port xmlrpc_port xmlrpc_interface proxy_mode"
    " list_db admin_passwd logfile syslog pidfile zillsh_login_public_key zillsh_instance_id".split()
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

# --- zill_domains, zill_renew and certificates ------------------------------------

# The playbooks' rule for zill_hostname, lowercase labels of letters, digits and
# hyphens; no wildcards, which Let's Encrypt's HTTP check cannot prove.
HOST_NAME = re.compile(r"(?=.{1,253}\Z)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?")
MAX_DOMAINS = 20
# How Let's Encrypt checks a domain: over HTTP (certbot's Nginx plugin), or through
# its zone's DNS at Cloudflare (certbot's dns-cloudflare plugin, with zill_cloudflare_token).
CHALLENGES = ("http", "cloudflare")
# A Cloudflare API token: printable ASCII without spaces, so it stays one line of
# certbot's credentials file.
CLOUDFLARE_TOKEN = re.compile(r"[\x21-\x7e]+")
NO_CLOUDFLARE_TOKEN = "No Cloudflare API token was given, and a certificate through Cloudflare's DNS needs one"
# openssl x509 -noout -enddate -dateopt iso_8601: notAfter=2027-03-12 10:00:00Z
NOT_AFTER = re.compile(r"notAfter=(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}:\d{2})Z")
# certbot's lines that say what it is doing, not what went wrong. When a DNS plugin's
# cleanup fails too, certbot says so first ("Encountered exception during recovery")
# and prints the error itself after.
CERTBOT_NOISE = re.compile(
    r"(Saving debug log|Requesting a certificate|Renewing an existing certificate|Processing |Simulating"
    r"|Account registered|Certbot failed to authenticate|An unexpected error occurred|Some challenges have failed"
    r"|Ask for help|Hint:|Domain:|Type:|- - -|Plugins selected|Encountered exception during recovery)"
)
CERTBOT_RENEW_FAILED = re.compile(r"Failed to renew certificate \S+ with error: (.+)")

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


def _submodule_keys_valid(keys):
    return (
        isinstance(keys, Sequence)
        and not isinstance(keys, (str, bytes))
        and all(
            isinstance(key, Mapping)
            and isinstance(key.get("url"), str)
            and isinstance(key.get("deploy_key"), str)
            and key["deploy_key"].strip() != ""
            and GIT_URL.fullmatch(key["url"]) is not None
            and not key["url"].startswith("https://")
            for key in keys
        )
    )


def repository_problems(repositories):
    """zill_repositories: an ordered list, which may be empty, of
    {id, url, branch, commit, deploy_key, kind}, at most one of kind enterprise,
    each with an optional list submodule_keys of {url, deploy_key}."""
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
        if not _submodule_keys_valid(repository.get("submodule_keys", [])):
            problems.append(
                where + ": submodule_keys must be a list of objects of text fields url, an SSH git URL, and deploy_key"
            )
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
    never the case for an HTTPS URL; submodule_keys whether it chose any."""
    return [
        dict(
            {field: repository[field] for field in REPOSITORY_FIELDS if field != "deploy_key"},
            keyed=repository["deploy_key"] != "" and not repository["url"].startswith("https://"),
            submodule_keys=len(repository.get("submodule_keys", [])) > 0,
        )
        for repository in repositories
    ]


def submodule_files(repositories):
    """What submodule_ssh.py reads, as {name, content}, in a folder per repository
    that chose submodule keys. Secret: only for a loop with no_log."""
    files = []
    for repository in repositories:
        keys = repository.get("submodule_keys", [])
        if keys:
            files.append({"name": repository["id"] + "/urls.json", "content": json.dumps([key["url"] for key in keys])})
        for number, key in enumerate(keys):
            files.append({"name": "%s/%d" % (repository["id"], number), "content": key["deploy_key"].strip() + "\n"})
    return files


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


def domain_problems(domains, hostname):
    """zill_domains: none, for zill_hostname alone, or a list of at most 20
    {name, redirect, challenge}, each name a lowercase host name once, holding
    zill_hostname with redirect false. challenge is optional: http, the
    default, or cloudflare."""
    name = "zill_domains"
    if domains is None:
        return []
    if not isinstance(domains, Sequence) or isinstance(domains, (str, bytes)):
        return [name + " must be a list of domains"]
    problems = []
    if len(domains) > MAX_DOMAINS:
        problems.append("%s may hold at most %d domains, not %d" % (name, MAX_DOMAINS, len(domains)))
    seen = {}
    for position, domain in enumerate(domains, 1):
        where = "%s item %d" % (name, position)
        if not (
            isinstance(domain, Mapping)
            and isinstance(domain.get("name"), str)
            and isinstance(domain.get("redirect"), bool)
        ):
            problems.append(where + " must be an object with a text name and a true or false redirect")
            continue
        if not HOST_NAME.fullmatch(domain["name"]):
            problems.append(where + ": name must be a lowercase host name")
            continue
        where += " (%s)" % domain["name"]
        if domain["name"] in seen:
            problems.append("%s: its name is the name of item %d" % (where, seen[domain["name"]]))
        seen.setdefault(domain["name"], position)
        if domain["name"] == hostname and domain["redirect"]:
            problems.append(where + ": the main domain, zill_hostname, always serves Odoo, so redirect must be false")
        if domain.get("challenge", "http") not in CHALLENGES:
            problems.append(where + ": challenge must be http or cloudflare")
    if hostname not in seen:
        problems.append(name + " must hold zill_hostname, the main domain")
    return _capped(name, problems)


def renew_problems(renew, domains):
    """zill_renew: none, or a list of names of the instance's domains."""
    name = "zill_renew"
    if renew is None:
        return []
    if not isinstance(renew, Sequence) or isinstance(renew, (str, bytes)):
        return [name + " must be a list of domain names"]
    names = set()
    if isinstance(domains, Sequence) and not isinstance(domains, (str, bytes)):
        names = {domain.get("name") for domain in domains if isinstance(domain, Mapping)}
    problems = []
    for position, domain in enumerate(renew, 1):
        where = "%s item %d" % (name, position)
        if not isinstance(domain, str) or not HOST_NAME.fullmatch(domain):
            problems.append(where + " must be a lowercase host name")
        elif domain not in names:
            problems.append("%s (%s) is not one of the instance's domains" % (where, domain))
    return _capped(name, problems)


def cloudflare_token_problems(token):
    """zill_cloudflare_token: none or empty for no token, else printable
    characters without spaces. A secret: no message holds it."""
    if token is None or token == "":
        return []
    if not isinstance(token, str) or not CLOUDFLARE_TOKEN.fullmatch(token):
        return ["zill_cloudflare_token must be a Cloudflare API token: printable characters without spaces"]
    return []


def certificate_expiry(results):
    """The expiry of each domain's certificate, from read_certificates.yml's
    openssl x509 -enddate on each domain: a mapping of the domains whose
    certificate openssl read to its expiry, ISO 8601 in UTC."""
    found = {}
    for result in results:
        match = NOT_AFTER.search(result.get("stdout", "")) if result.get("rc") == 0 else None
        if match:
            found[str(result["item"]["name"])] = "%sT%sZ" % match.groups()
    return found


def certbot_error(result):
    """certbot's first meaningful line from a failed run: the Certificate
    Authority's Detail, the reason a renewal failed, or else the first line
    that is not certbot saying what it does."""
    found = [line.strip() for line in (result.get("stderr", "") + "\n" + result.get("stdout", "")).splitlines()]
    found = [line for line in found if line]
    for line in found:
        if line.startswith("Detail:"):
            return line[len("Detail:") :].strip()
    for line in found:
        match = CERTBOT_RENEW_FAILED.match(line)
        if match:
            return match.group(1).strip()
    for line in found:
        if not CERTBOT_NOISE.match(line):
            return line
    if result.get("msg") and result["msg"] != "non-zero return code":
        return str(result["msg"])  # certbot could not run at all
    return "certbot exited with code %s" % result.get("rc")


def domain_results(domains, tls, certificates, attempts=(), without_token=()):
    """Each domain's certificate, as the playbooks report it in domains:
    issued, with its expiry; failed, with certbot's error; or none. error is
    set on an issued certificate too when its renewal failed: the previous
    certificate stays. Without Let's Encrypt, every domain reports none.
    attempts are the results of the certbot commands this run looped over
    domain names (certonly, renew). without_token names the cloudflare
    domains this run would have asked for or renewed, had it a Cloudflare
    token."""
    errors = {name: NO_CLOUDFLARE_TOKEN for name in without_token}
    for attempt in attempts:
        if "rc" not in attempt:  # skipped
            continue
        if attempt["rc"] != 0:
            errors[attempt["item"]] = certbot_error(attempt)
        elif attempt["item"] not in certificates:
            errors[attempt["item"]] = "certbot made no certificate"
    results = []
    for domain in domains:
        name = str(domain["name"])
        expires = certificates.get(name) if tls == "letsencrypt" else None
        error = errors.get(name) if tls == "letsencrypt" else None
        results.append(
            {
                "name": name,
                "certificate": "issued" if expires else "failed" if error else "none",
                "expires_at": expires,
                "error": error,
            }
        )
    return results


class FilterModule:
    def filters(self):
        return {
            "odoo_instance_lines": lines,
            "odoo_instance_repository_problems": repository_problems,
            "odoo_instance_public_repositories": public_repositories,
            "odoo_instance_submodule_files": submodule_files,
            "odoo_instance_conf_problems": odoo_conf_problems,
            "odoo_instance_requirements_problems": requirements_problems,
            "odoo_instance_requirement_lines": requirement_lines,
            "odoo_instance_domain_problems": domain_problems,
            "odoo_instance_renew_problems": renew_problems,
            "odoo_instance_cloudflare_token_problems": cloudflare_token_problems,
            "odoo_instance_certificate_expiry": certificate_expiry,
            "odoo_instance_domain_results": domain_results,
        }
