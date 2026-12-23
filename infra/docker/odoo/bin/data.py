"""An instance's data, its database and its filestore, for backup, restore and copy.
Contract: docs/architecture/runtime-image.md.

These steps hold credentials and run none of the instance's code. But that code can write
to the volume meanwhile, and a backup may come from anywhere. So nothing here follows a
link or makes one: it could lead to a credential, or out of the filestore."""

import errno
import gzip
import os
import posixpath
import shutil
import stat
import subprocess
import tarfile
import zlib
from contextlib import contextmanager

from common import DATA, Failed, check, one_line

DATABASE = r"[a-z_][a-z0-9_]{0,62}"
CHUNK = 1 << 20


def database_name(value, what="database"):
    return check(value, DATABASE, what)


def query(database, sql, env=None):
    """psql, on the connection that PGHOST, PGUSER and PGPASSWORD name."""
    done = subprocess.run(["psql", "--no-psqlrc", "--no-password", "--dbname=" + database, "-v", "ON_ERROR_STOP=1", "-tAc", sql],
                          env=env, stdin=subprocess.DEVNULL, capture_output=True, encoding="utf-8", errors="replace")
    if done.returncode:
        raise Failed("Could not read the database %s: %s" % (database, one_line(done.stderr)))
    return done.stdout.strip()


def odoo_version(database, env=None):
    """"17.0", or "" for a database that isn't Odoo's."""
    if not query(database, "SELECT to_regclass('public.ir_module_module')", env):
        return ""
    return ".".join(query(database, "SELECT latest_version FROM public.ir_module_module WHERE name = 'base'", env).split(".")[:2])


def check_empty(database):
    if query(database, "SELECT 1 FROM pg_tables WHERE schemaname = 'public' LIMIT 1"):
        raise Failed("The database %s is not empty, so nothing can be restored in it" % database)


def open_filestore(root, database):
    """A descriptor of the filestore's folder, or None without one."""
    folder = os.open(root, os.O_RDONLY | os.O_DIRECTORY)
    for name in ("filestore", database):
        try:
            inner = os.open(name, os.O_RDONLY | os.O_DIRECTORY | os.O_NOFOLLOW, dir_fd=folder)
        except FileNotFoundError:
            return None
        finally:
            os.close(folder)
        folder = inner
    return folder


@contextmanager
def new_filestore(database):
    """The folder of a new database's filestore, empty. What an attempt that failed left there
    goes first, as it belongs to no database, and after a failure so does this one."""
    folder = "%s/filestore/%s" % (DATA, database)
    shutil.rmtree(folder, ignore_errors=True)
    try:
        os.makedirs(folder, 0o750)
        yield folder
    except BaseException as error:
        shutil.rmtree(folder, ignore_errors=True)
        if isinstance(error, OSError) and error.errno in (errno.ENOSPC, errno.EDQUOT):
            raise Failed("The instance's volume is full: there is no room for the filestore") from error
        raise


def write_file(path, source, mtime):
    # Closed before it counts as written: that is when NFS reports a full volume.
    with open(path, "xb") as file:
        shutil.copyfileobj(source, file, CHUNK)
    os.utime(path, (mtime, mtime))


def copy_filestore(source, folder, link=False):
    """Copies the plain files of a filestore Odoo may be using, by its descriptor. With link,
    the files get a second name instead: Odoo never changes one, it only adds and deletes."""
    def fail(error):
        raise error

    for path, _, files, at in os.fwalk(".", dir_fd=source, onerror=fail):
        os.makedirs(posixpath.join(folder, path), 0o750, exist_ok=True)
        for name in files:
            target = posixpath.join(folder, path, name)
            try:
                if not stat.S_ISREG(os.stat(name, dir_fd=at, follow_symlinks=False).st_mode):
                    continue
                if link:
                    try:
                        os.link(name, target, src_dir_fd=at, follow_symlinks=False)
                        continue
                    except FileNotFoundError:
                        raise
                    except OSError:
                        link = False  # this storage has no hard links
                opened = os.open(name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK, dir_fd=at)
            except FileNotFoundError:
                continue  # Odoo deleted it meanwhile
            with open(opened, "rb") as file:
                write_file(target, file, os.fstat(opened).st_mtime)


def extract_filestore(stream, folder):
    """Unpacks filestore.tar.gz: folders and plain files, which is all a filestore has. As no
    symbolic link is ever made, a name without ".." can't leave the folder."""
    def inside(name):
        name = posixpath.normpath(name)
        if name.startswith("/") or name.split("/")[0] == "..":
            raise Failed("The backup's filestore.tar.gz has a file outside its folder, so it was not restored")
        return posixpath.join(folder, name)

    try:
        with gzip.open(stream) as plain:
            with tarfile.open(fileobj=plain, mode="r|") as tar:
                for entry in tar:
                    target = inside(entry.name)
                    if entry.isdir():
                        os.makedirs(target, 0o750, exist_ok=True)
                    elif entry.isfile():
                        os.makedirs(posixpath.dirname(target), 0o750, exist_ok=True)
                        write_file(target, tar.extractfile(entry), entry.mtime)
                    elif entry.islnk():  # a file with two names
                        os.makedirs(posixpath.dirname(target), 0o750, exist_ok=True)
                        os.link(inside(entry.linkname), target)
            # To the very end, where gzip checks that nothing is missing or damaged.
            while plain.read(CHUNK):
                pass
    except (tarfile.TarError, EOFError, zlib.error, gzip.BadGzipFile) as error:
        raise Failed("Could not read the backup's filestore.tar.gz: %s" % error) from error
