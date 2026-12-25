"""Builds Odoo's own backup zip from a full Zillsh backup, beside it in its storage:
<backup>/odoo.zip, from <backup>/database.dump and <backup>/filestore.tar.gz.

    odoo_zip.py <rclone path of the backup> <database name> <the dump's Postgres version>

It streams: both files come from the storage through pg_restore and the tar, and the
zip goes back to the storage as it is written, so the server's disk holds no copy of
any of them. rclone reads its configuration from RCLONE_CONFIG.

The zip is the one Odoo's database manager makes (dump_db and dump_db_manifest in
odoo/service/db.py, the same in 16.0 to 19.0), so Odoo's restore and odoo.sh take it.
Its members come in Odoo's order:

- dump.sql: the database as plain SQL without owners, as pg_dump --no-owner writes it;
  here pg_restore --no-owner writes it from database.dump.
- manifest.json: dump_db_manifest's keys. The installed modules and their versions are
  read from ir_module_module's rows in dump.sql as they stream by, Odoo's version from
  base's, and pg_version as Odoo writes it, "<major>.0" from Postgres 10 on.
- filestore/: the filestore's files, from the tar.

On any failure it deletes the incomplete zip and ends with status 1, the reason on its
last line.
"""

import gzip
import json
import os
import posixpath
import re
import shutil
import signal
import subprocess
import sys
import tarfile
import time
import zipfile
import zlib

CHUNK = 1 << 20
MODULES_COPY = b"\nCOPY public.ir_module_module ("
COPY_END = b"\n\\.\n"
MODULES_MAX = 256 << 20  # ir_module_module's rows: far more than any database has
EARLIEST = 315_619_200  # 1980-01-02: a zip holds no earlier time
ESCAPES = {"b": "\b", "f": "\f", "n": "\n", "r": "\r", "t": "\t", "v": "\v"}


class Failed(Exception):
    pass


# The processes this run started, stopped if it fails.
CHILDREN = []


def start(argv, **options):
    child = subprocess.Popen(argv, **options)
    CHILDREN.append(child)
    return child


def stop(signum, _frame):
    raise Failed(f"stopped by signal {signum}")


def member(name, mtime):
    """A member as Odoo's zip has it: deflated, readable by all."""
    info = zipfile.ZipInfo(name, time.localtime(max(mtime, EARLIEST))[:6])
    info.compress_type = zipfile.ZIP_DEFLATED
    info.external_attr = 0o644 << 16
    return info


class ModulesScan:
    """Keeps ir_module_module's COPY block of dump.sql as it streams by."""

    def __init__(self):
        self.tail = b""
        self.block = None
        self.done = False

    def feed(self, chunk):
        if self.done:
            return
        if self.block is None:
            data = self.tail + chunk
            at = data.find(MODULES_COPY)
            if at < 0:
                self.tail = data[-(len(MODULES_COPY) - 1) :]
                return
            self.block = bytearray(data[at + 1 :])
            start = 0
        else:
            start = max(len(self.block) - len(COPY_END) + 1, 0)
            self.block += chunk
        end = self.block.find(COPY_END, start)
        if end >= 0:
            del self.block[end + 1 :]
            self.done = True
        elif len(self.block) > MODULES_MAX:
            raise Failed("ir_module_module's rows in database.dump are too large")

    def modules(self):
        """{name: latest_version} of the installed modules, as dump_db_manifest reads them."""
        if not self.done:
            raise Failed("database.dump holds no Odoo database: it has no ir_module_module")
        header, *rows = bytes(self.block).decode("utf-8").split("\n")
        columns = [c.strip().strip('"') for c in header[header.index("(") + 1 : header.index(")")].split(",")]
        name, state, version = (columns.index(c) for c in ("name", "state", "latest_version"))
        modules = {}
        for row in rows:
            if row:
                fields = [unescape(f) for f in row.split("\t")]
                if fields[state] == "installed":
                    modules[fields[name]] = fields[version]
        return modules


def unescape(field):
    """A field of COPY's text format: \\N is null."""
    if field == "\\N":
        return None
    return re.sub(r"\\(.)", lambda m: ESCAPES.get(m.group(1), m.group(1)), field)


def add_dump(zipped, backup):
    """dump.sql, through pg_restore: it reads the archive and connects nowhere. As nobody on a
    server, where this runs as root; the runtime image (infra/docker/odoo/bin/export) has no
    root to begin with."""
    source = start(["rclone", "cat", backup + "/database.dump"], stdout=subprocess.PIPE)
    nobody = ["runuser", "-u", "nobody", "--"] if os.geteuid() == 0 else []
    script = start(
        [*nobody, "pg_restore", "--no-owner", "--file=-"],
        stdin=source.stdout,
        stdout=subprocess.PIPE,
        cwd="/",
    )
    source.stdout.close()  # pg_restore alone reads it now
    scan = ModulesScan()
    with zipped.open(member("dump.sql", time.time()), "w", force_zip64=True) as dump:
        for chunk in iter(lambda: script.stdout.read(CHUNK), b""):
            dump.write(chunk)
            scan.feed(chunk)
    if script.wait() != 0:
        raise Failed("pg_restore could not read database.dump")
    if source.wait() != 0:
        raise Failed("rclone could not read database.dump")
    return scan.modules()


def manifest(db_name, server_version, modules):
    """dump_db_manifest's keys and order, for a stable release: 17.0's version_info is
    (17, 0, 0, 'final', 0, '')."""
    base = modules.get("base")
    if not base:
        raise Failed("database.dump holds no Odoo database: base is not installed")
    major = int(base.split(".")[0])
    pg_major = re.match(r"[0-9]+", server_version)
    if not pg_major:
        raise Failed("database.dump's header names no Postgres version")
    return {
        "odoo_dump": "1",
        "db_name": db_name,
        "version": f"{major}.0",
        "version_info": [major, 0, 0, "final", 0, ""],
        "major_version": f"{major}.0",
        "pg_version": f"{pg_major.group()}.0",
        "modules": modules,
    }


def add_filestore(zipped, backup):
    """filestore/<the tar's files>: only plain files, as Odoo's zip_dir adds them."""
    source = start(["rclone", "cat", backup + "/filestore.tar.gz"], stdout=subprocess.PIPE)
    try:
        copy_files(zipped, source.stdout)
    except (tarfile.TarError, EOFError, gzip.BadGzipFile, zlib.error) as error:
        raise Failed(f"could not read filestore.tar.gz: {error}") from error
    if source.wait() != 0:
        raise Failed("rclone could not read filestore.tar.gz")


def copy_files(zipped, stream):
    # gzip checks the archive's length and checksum at its end: tarfile's own "r|gz" takes one
    # cut short between two files for a whole one.
    with gzip.GzipFile(fileobj=stream) as unzipped, tarfile.open(fileobj=unzipped, mode="r|") as tar:
        for entry in tar:
            name = posixpath.normpath(entry.name)
            if not entry.isfile() or name.startswith(("/", "../")) or name in (".", ".."):
                continue
            info = member("filestore/" + name, entry.mtime)
            info.file_size = entry.size
            with tar.extractfile(entry) as data, zipped.open(info, "w") as out:
                shutil.copyfileobj(data, out, CHUNK)
        while unzipped.read(CHUNK):
            pass


def main():
    backup, db_name, server_version = sys.argv[1:4]
    signal.signal(signal.SIGTERM, stop)
    signal.signal(signal.SIGHUP, stop)
    upload = start(["rclone", "rcat", backup + "/odoo.zip"], stdin=subprocess.PIPE)
    zipped = None
    try:
        zipped = zipfile.ZipFile(upload.stdin, "w", zipfile.ZIP_DEFLATED, allowZip64=True)
        modules = add_dump(zipped, backup)
        text = json.dumps(manifest(db_name, server_version, modules), indent=4)
        zipped.writestr(member("manifest.json", time.time()), text)
        add_filestore(zipped, backup)
        zipped.close()
        upload.stdin.close()
        if upload.wait() != 0:
            raise Failed("rclone could not store odoo.zip")
    except BaseException as error:
        if zipped is not None:
            zipped.fp = None  # no end of the zip, not even when Python cleans up
        # Stopped before its input ends, rclone completes no upload: S3 gets no object, and
        # what SFTP got is deleted.
        signal.signal(signal.SIGTERM, signal.SIG_IGN)
        signal.signal(signal.SIGHUP, signal.SIG_IGN)
        for child in CHILDREN:
            child.terminate()
        for child in CHILDREN:
            try:
                child.wait(timeout=30)
            except subprocess.TimeoutExpired:
                child.kill()
                child.wait()
        subprocess.run(["rclone", "deletefile", backup + "/odoo.zip"], capture_output=True)
        if isinstance(error, Failed):
            reason = str(error)
        elif isinstance(error, BrokenPipeError):
            reason = "rclone stopped storing odoo.zip"
        else:
            reason = f"{type(error).__name__}: {error}"
        sys.exit(f"Could not build odoo.zip: {reason}")


if __name__ == "__main__":
    main()
