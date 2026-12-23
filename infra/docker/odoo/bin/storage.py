"""A backup in a team's storage, S3-compatible or SFTP, reached with rclone: what backup,
restore and export share. The same objects, options, checks and messages as a server's:
infra/ansible/roles/backup (defaults/main.yml, templates/rclone.conf.j2, tasks/find.yml).
Change both together. Contract: docs/architecture/runtime-image.md."""

import json
import os
import re
import subprocess
import tempfile
from contextlib import contextmanager

from common import BadInput, Failed, check, one_line, pipe_error, read_json, step

STORAGE = "/run/zillsh/storage/storage.json"
DUMP_VERSIONS = "/opt/zillsh/lib/dump_versions.py"
PART = r"(?!\.{1,2}(/|\Z))[A-Za-z0-9._-]+"
KEY = r"%s(/%s)*" % (PART, PART)
S3 = {
    "zill_s3_endpoint": r"https?://[A-Za-z0-9._-]+(:[0-9]+)?/?",
    "zill_s3_region": r"[A-Za-z0-9._-]{1,64}",
    "zill_s3_bucket": r"[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]",
    "zill_s3_access_key": r"[!-~]{1,200}",
    "zill_s3_secret_key": r"[!-~]{1,400}",
}
SFTP = {
    "zill_sftp_host": r"[A-Za-z0-9:][A-Za-z0-9.:-]{0,252}",
    "zill_sftp_user": r"[A-Za-z0-9._@][A-Za-z0-9._@-]{0,63}",
    "zill_sftp_path": r"/|/?" + KEY,
    "zill_sftp_host_key": r"[^\r\n]+",
}
ALGORITHMS = {
    "ssh-ed25519": "ssh-ed25519",
    "ecdsa-sha2-nistp256": "ecdsa-sha2-nistp256",
    "ecdsa-sha2-nistp384": "ecdsa-sha2-nistp384",
    "ecdsa-sha2-nistp521": "ecdsa-sha2-nistp521",
    "ssh-rsa": "rsa-sha2-512 rsa-sha2-256 ssh-rsa",
}
# Gives up on a storage that doesn't answer within seconds. Transfers keep rclone's defaults.
QUICK = ["--low-level-retries", "3", "--contimeout", "10s"]


def write(path, text):
    with open(os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600), "w", encoding="utf-8") as file:
        file.write(text)


def s3_config(given):
    values = {name: check(given.get(name), pattern, name) for name, pattern in S3.items()}
    return """[zill]
type = s3
provider = Other
endpoint = %(zill_s3_endpoint)s
region = %(zill_s3_region)s
access_key_id = %(zill_s3_access_key)s
secret_access_key = %(zill_s3_secret_key)s
force_path_style = true
no_check_bucket = true
chunk_size = 32Mi
""" % values


def sftp_config(given, folder):
    """rclone.conf for SFTP, and beside it the host key to check and the storage's key."""
    host, user, _, host_key = (check(given.get(name), pattern, name) for name, pattern in SFTP.items())
    port, key, password = given.get("zill_sftp_port"), given.get("zill_sftp_key"), given.get("zill_sftp_password")
    if type(port) is not int or not 1 <= port <= 65535:
        raise BadInput("zill_sftp_port")
    if bool(key) == bool(password):
        raise BadInput("exactly one of zill_sftp_key and zill_sftp_password")
    # "<type> <key>", or a known_hosts line, whose host isn't used.
    fields = host_key.split()
    fields = fields[0:2] if fields[0] in ALGORITHMS else fields[1:3]
    if len(fields) != 2 or fields[0] not in ALGORITHMS:
        raise BadInput("zill_sftp_host_key")
    write(folder + "/known_hosts", "%s %s\n" % (host if port == 22 else "[%s]:%d" % (host, port), " ".join(fields)))
    if key:
        write(folder + "/sftp_key", key.strip() + "\n")
        login = "key_file = %s/sftp_key" % folder
    else:
        # rclone takes a password only obscured, and reads it from standard input.
        check(password, r"[^\x00-\x1f\x7f]{1,1024}", "zill_sftp_password")
        obscured = subprocess.run(["rclone", "obscure", "-"], input=password, capture_output=True, encoding="utf-8", check=True)
        login = "pass = " + obscured.stdout.strip()
    # The last three: rclone runs no command on the server, which an SFTP-only user can't.
    return """[zill]
type = sftp
host = %s
port = %d
user = %s
%s
known_hosts_file = %s/known_hosts
host_key_algorithms = %s
shell_type = none
md5sum_command = none
sha1sum_command = none
""" % (host, port, user, login, folder, ALGORITHMS[fields[0]])


class Backup:
    """One backup's place in the storage, for as long as rclone.conf exists."""

    def __init__(self, given, key):
        self.s3 = given.get("zill_storage_kind", "s3") == "s3"
        self.given = given
        self.key = key
        if self.s3:
            self.remote = "zill:%s/%s" % (given["zill_s3_bucket"], key)
            self.name = "bucket %s at %s" % (given["zill_s3_bucket"], given["zill_s3_endpoint"])
        else:
            self.remote = "zill:%s/%s" % (given["zill_sftp_path"].removesuffix("/"), key)
            self.name = "SFTP storage %s@%s:%d" % (given["zill_sftp_user"], given["zill_sftp_host"], given["zill_sftp_port"])

    def problem(self, stderr, access):
        """Why rclone could not use the storage, in plain words."""
        if not self.s3:
            if "knownhosts:" in stderr or "no common algorithm for host key" in stderr:
                return "its host key doesn't match the one recorded for it, so nothing was sent to it"
            if "unable to authenticate" in stderr:
                kind = "key" if self.given.get("zill_sftp_key") else "password"
                return "the login failed: it refused %s with this %s" % (self.given["zill_sftp_user"], kind)
            if "permission denied" in stderr.lower():
                return "%s can't %s %s" % (self.given["zill_sftp_user"], access, self.given["zill_sftp_path"])
        return pipe_error("rclone", stderr)

    def rclone(self, args, failure, access):
        """Runs a quick rclone command. Exit status 3 is a folder that isn't there."""
        done = subprocess.run(["rclone", *args, *QUICK], stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace")
        print(done.stderr, end="", flush=True)
        if done.returncode not in (0, 3):
            raise Failed("Could not %s %s: %s" % (failure, self.name, self.problem(done.stderr, access)))
        return "" if done.returncode else done.stdout  # with 3, a list cut short

    def sizes(self, failure="read", access="read"):
        """{file: bytes} of what is stored under the key."""
        listed = self.rclone(["lsjson", "--files-only", "--no-mimetype", "--no-modtime", self.remote + "/"], failure, access)
        return {file["Name"]: file["Size"] for file in json.loads(listed or "[]")}

    def reach(self):
        """Before a backup. On SFTP it makes the backup's folder, so a path that can't be
        written to fails here."""
        step("Check the backup storage can be reached")
        if self.s3:
            self.sizes("reach", "write to")
        else:
            self.rclone(["mkdir", self.remote], "reach", "write to")

    def check_complete(self, files):
        """The sizes, once every one of the files is there."""
        sizes = self.sizes()
        missing = [file for file in files if file not in sizes]
        if missing:
            raise Failed("%s has no %s under %s." % (
                "Bucket " + self.given["zill_s3_bucket"] if self.s3 else self.name, " or ".join(missing),
                self.key if self.s3 else self.remote[5:]))
        return sizes

    def find(self, files, postgres):
        """Checks, before anything changes, that the backup is complete and this major version
        of Postgres can read it. Returns what its dump's header says of itself."""
        step("Find the backup in %s" % self.name)
        self.check_complete(files)
        done = subprocess.run(["/usr/local/bin/python3.12", "-I", DUMP_VERSIONS, self.remote + "/database.dump"],
                              stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace")
        if done.returncode:
            raise Failed("Could not read %s: %s" % (self.name, self.problem(done.stderr, "read")))
        dump = json.loads(done.stdout)
        made_by = [int(found.group()) for found in (re.match("[0-9]+", dump.get(field) or "") for field in ("server", "pg_dump")) if found]
        if max(made_by, default=0) > postgres:
            raise Failed("The backup comes from Postgres %d, and this cluster runs Postgres %d, which cannot restore it. "
                         "Restore it where Postgres %d or newer runs." % (max(made_by), postgres, max(made_by)))
        return dump

    def reading(self, file):
        return ["rclone", "cat", self.remote + "/" + file]

    def writing(self, file):
        return ["rclone", "rcat", self.remote + "/" + file]


@contextmanager
def open_backup(key):
    """The backup under this key of the mounted storage. The credentials are in files of a
    private folder in /tmp while it is used, and nowhere else."""
    check(key, KEY, "key")
    given = read_json(STORAGE)
    kind = given.get("zill_storage_kind", "s3")
    with tempfile.TemporaryDirectory(prefix="rclone-", dir="/tmp") as folder:
        if kind not in ("s3", "sftp"):
            raise BadInput("zill_storage_kind")
        write(folder + "/rclone.conf", s3_config(given) if kind == "s3" else sftp_config(given, folder))
        os.environ["RCLONE_CONFIG"] = folder + "/rclone.conf"
        yield Backup(given, key)


def pg_restore_version():
    said = one_line(subprocess.run(["pg_restore", "--version"], check=True, capture_output=True, encoding="utf-8").stdout)
    return int(re.search("[0-9]+", said).group())
