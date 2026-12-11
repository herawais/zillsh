"""Prints the Postgres versions a backup's database.dump names, as JSON:
{"server": "18.1 (Ubuntu 18.1-1)", "pg_dump": "18.1 (Ubuntu 18.1-1)"}, the server it
was dumped from and the pg_dump that dumped it, or {} when its header names none.

Only the header is read, with rclone, so the backup is not downloaded.

    dump_versions.py <rclone path of database.dump>

The header of pg_dump's custom format (ReadHead in PostgreSQL's pg_backup_archiver.c):
"PGDMP", the archive version (3 bytes), the size of an integer and of an offset, the
format, the compression, the creation time as 7 integers, the database name, then
the two versions as strings. An integer is a sign byte then its bytes, lowest first;
a string is its length as an integer, then its bytes.
"""

import json
import subprocess
import sys

HEAD_BYTES = 4096


def versions(head):
    if head[:5] != b"PGDMP":
        return {}
    archive = tuple(head[5:8])
    int_size = head[8]
    pos = 11

    def read_int():
        nonlocal pos
        value = int.from_bytes(head[pos + 1 : pos + 1 + int_size], "little")
        negative = head[pos] != 0
        pos += 1 + int_size
        return -value if negative else value

    def read_str():
        nonlocal pos
        length = read_int()
        if length < 0:
            return None
        text = head[pos : pos + length]
        pos += length
        return text.decode("utf-8", "replace")

    if archive < (1, 10, 0):  # older archives name no versions
        return {}
    if archive >= (1, 15, 0):
        pos += 1  # the compression algorithm
    else:
        read_int()  # the compression level
    for _ in range(7):
        read_int()  # the creation time
    read_str()  # the database name
    return {"server": read_str(), "pg_dump": read_str()}


def main():
    # rclone's messages stay off the output, which Ansible may read through a terminal.
    rclone = subprocess.run(
        ["rclone", "cat", "--count", str(HEAD_BYTES), sys.argv[1]],
        capture_output=True,
    )
    if rclone.returncode != 0:
        sys.exit(rclone.stderr.decode("utf-8", "replace"))
    head = rclone.stdout
    try:
        found = versions(head)
    except IndexError:  # a header cut short
        found = {}
    print(json.dumps(found))


main()
