"""Unit test of the backup role's odoo_zip.py: a filestore.tar.gz cut short anywhere
fails, and a whole one gives all its files. In the dev container:

    dc run --rm --no-deps dev python3 infra/ansible/tests/test_odoo_zip.py
"""

import io
import os
import sys
import tarfile
import unittest
import zipfile
from unittest import mock

sys.dont_write_bytecode = True
sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "..", "roles", "backup", "files"))

import odoo_zip  # noqa: E402

FILES = {f"{n:02x}/file{n}": os.urandom(700 * n) for n in range(4)}


def archive():
    out = io.BytesIO()
    with tarfile.open(fileobj=out, mode="w:gz") as tar:
        for name, data in FILES.items():
            entry = tarfile.TarInfo("./" + name)
            entry.size = len(data)
            tar.addfile(entry, io.BytesIO(data))
    return out.getvalue()


def add(stored):
    """What add_filestore puts in the zip when the storage holds these bytes."""
    source = mock.Mock(stdout=io.BytesIO(stored))
    source.wait.return_value = 0
    out = io.BytesIO()
    with mock.patch.object(odoo_zip, "start", return_value=source), zipfile.ZipFile(out, "w") as zipped:
        odoo_zip.add_filestore(zipped, "remote:backup")
        return {name: zipped.read(name) for name in zipped.namelist()}


class Filestore(unittest.TestCase):
    def test_whole(self):
        self.assertEqual(add(archive()), {"filestore/" + name: data for name, data in FILES.items()})

    def test_cut_short_anywhere(self):
        whole = archive()
        passed = []
        for end in range(len(whole)):
            try:
                add(whole[:end])
                passed.append(end)
            except odoo_zip.Failed as error:
                self.assertIn("could not read filestore.tar.gz", str(error))
        self.assertEqual(passed, [], f"of {len(whole)} bytes")

    def test_damaged(self):
        whole = bytearray(archive())
        whole[-5] ^= 1  # the size gzip ends with
        with self.assertRaises(odoo_zip.Failed):
            add(bytes(whole))


if __name__ == "__main__":
    unittest.main()
