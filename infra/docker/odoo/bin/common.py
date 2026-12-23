"""What Zillsh's scripts in the runtime image share: their paths, the lines they
print and Odoo's configuration. The contract is docs/architecture/runtime-image.md."""

import json
import os
import re
import signal
import subprocess
import sys
import tempfile

INPUT = "/run/zillsh/input"
ODOO_CONF = "/run/zillsh/odoo/odoo.conf"
RELEASE = "/release"
RELEASE_FILE = RELEASE + "/release.json"
RELEASES = "/releases"
DATA = "/data"
ZILLSH_ADDONS = "/opt/zillsh/addons"
VENV_PYTHON = RELEASE + "/venv/bin/python"
ODOO_BIN = RELEASE + "/odoo/odoo-bin"


class Failed(Exception):
    """A failure the user can act on: exit 1."""


class BadInput(Exception):
    """The caller broke the contract: exit 2."""


def step(name):
    """A step's header, as Ansible prints one: the engine and the dashboard read it."""
    print("\nTASK [%s] ***" % name, flush=True)


def one_line(text):
    return re.sub(r"\s*\n\s*", " ", text.strip())


def main(script):
    """Runs a script, then prints its result, a dict, as the last line; or why it failed."""
    try:
        result = script()
    except Failed as failure:
        print("Zillsh: " + one_line(str(failure)), flush=True)
        sys.exit(1)
    except (BadInput, KeyError, TypeError, ValueError) as problem:
        print("Zillsh: wrong input: %s: %s" % (type(problem).__name__, one_line(str(problem))), flush=True)
        sys.exit(2)
    except subprocess.CalledProcessError as error:
        print("Zillsh: %s ended with status %d" % (error.cmd[0], error.returncode), flush=True)
        sys.exit(1)
    except OSError as error:
        print("Zillsh: %s: %s" % (error.filename or "error", error.strerror), flush=True)
        sys.exit(1)
    print("ZILLSH-RESULT " + json.dumps(result), flush=True)


def read_json(path):
    with open(path, encoding="utf-8") as file:
        return json.load(file)


def check(value, pattern, what):
    """A value that becomes a path or an argument must have its shape."""
    if not isinstance(value, str) or not re.fullmatch(pattern, value):
        raise BadInput(what)
    return value


def run(args, failure, **options):
    """Runs a command, its output going to the log."""
    code = subprocess.run(args, stdin=options.pop("stdin", subprocess.DEVNULL), **options).returncode
    if code:
        raise Failed("%s (it ended with status %d; see the log above)" % (failure, code))


def yes_or_no(given, name, default):
    value = given.get(name, default)
    if not isinstance(value, bool):
        raise BadInput(name)
    return value


def pipe_error(command, said, status=None):
    """Why a command failed, in one line of what it said: rclone's last, without its date;
    another's first error."""
    lines = [line for line in said.splitlines() if line.strip()]
    if not lines:
        return "%s ended with status %s" % (command, status)
    if command == "rclone":
        return re.sub(r"^[0-9/]+ [0-9:]+ (NOTICE: )?", "", lines[-1])
    return next((line for line in lines if "error:" in line), lines[-1])


def pipe(source, sink, failure, accept=(0,), source_env=None, pass_fds=()):
    """source | sink, where both must end well. What they say goes to the log."""
    with tempfile.TemporaryFile() as source_said, tempfile.TemporaryFile() as sink_said:
        first = subprocess.Popen(source, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=source_said, env=source_env, pass_fds=pass_fds)
        second = subprocess.Popen(sink, stdin=first.stdout, stderr=sink_said)
        first.stdout.close()  # so that source ends, if sink does first
        second.wait()
        first.wait()
        reasons = []
        for command, process, output, good in ((source[0], first, source_said, accept), (sink[0], second, sink_said, (0,))):
            output.seek(0)
            said = output.read().decode("utf-8", "replace")
            print(said, end="", flush=True)
            if process.returncode not in good and not (process.returncode == -signal.SIGPIPE and second.returncode):
                reasons.append(pipe_error(command, said, process.returncode))
    if reasons:
        raise Failed("%s: %s" % (failure, "; ".join(reasons)))


def write_odoo_conf():
    """The odoo.conf Odoo runs with: the engine's, and the release's addons path. Zillsh's
    own modules come first, and only with login links, as on a server."""
    with open(ODOO_CONF, encoding="utf-8") as file:
        text = file.read()
    own = [ZILLSH_ADDONS] if re.search(r"(?m)^zillsh_login_public_key[ \t]*=", text) else []
    path = "/tmp/odoo.conf"
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_TRUNC, 0o600), "w", encoding="utf-8") as file:
        file.write("%s\naddons_path = %s\n" % (text, ",".join(own + read_json(RELEASE_FILE)["addons_paths"])))
    return path
