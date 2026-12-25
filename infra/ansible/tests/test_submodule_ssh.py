"""Unit test of the odoo_instance role's submodule_ssh.py: git itself runs it, with a
stand-in for ssh that writes down its arguments, and the key it was given is the one of
the repository git asked for.

    dc run --rm --no-deps dev python3 infra/ansible/tests/test_submodule_ssh.py
"""

import json
import os
import shlex
import subprocess
import sys
import tempfile
import unittest

sys.dont_write_bytecode = True
WRAPPER = os.path.join(os.path.dirname(os.path.abspath(__file__)), "../roles/odoo_instance/files/submodule_ssh.py")
SECRET = "the-private-key-itself"
OPTIONS = ["-o", "BatchMode=yes"]


class SubmoduleSsh(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.folder = folder.name
        self.ssh = self.folder + "/ssh"
        with open(self.ssh, "w", encoding="utf-8") as file:
            file.write("#!/bin/sh\nprintf '%%s\\0' \"$@\" >%s/arguments\nexit 1\n" % shlex.quote(self.folder))
        os.chmod(self.ssh, 0o700)

    def arguments(self, urls, asked, own="/own"):
        """ssh's arguments when git reads the repository `asked`, with keys for `urls`."""
        with open(self.folder + "/urls.json", "w", encoding="utf-8") as file:
            json.dump(urls, file)
        for number in range(len(urls)):
            with open("%s/%d" % (self.folder, number), "w", encoding="utf-8") as file:
                file.write(SECRET)
        command = [sys.executable, "-I", WRAPPER, self.folder, own, self.ssh, *OPTIONS]
        done = subprocess.run(
            ["git", "ls-remote", asked], cwd=self.folder, capture_output=True, encoding="utf-8", check=False,
            env={**os.environ, "GIT_SSH_COMMAND": shlex.join(command), "GIT_SSH_VARIANT": "ssh"},
        )
        self.assertNotIn(SECRET, done.stdout + done.stderr)
        self.assertNotIn("Traceback", done.stderr)
        with open(self.folder + "/arguments", encoding="utf-8") as file:
            return file.read().split("\0")[:-1]

    def key(self, urls, asked, own="/own"):
        """The only key ssh got: its position in `urls`, "own", or None."""
        arguments = self.arguments(urls, asked, own)
        keys = [arguments[at + 1] for at, argument in enumerate(arguments) if argument == "-i"]
        self.assertLessEqual(len(keys), 1)
        if not keys:
            return None
        self.assertIn("IdentitiesOnly=yes", arguments)
        return "own" if keys[0] == own else int(os.path.relpath(keys[0], self.folder))

    def test_the_same_repository(self):
        for url, asked in [
            ("git@github.com:acme/shared.git", "git@github.com:acme/shared.git"),
            ("git@github.com:acme/shared.git", "git@github.com:acme/shared"),
            ("git@github.com:acme/shared", "git@github.com:acme/shared.git"),
            ("git@github.com:acme/shared", "git@github.com:acme/shared.git/"),
            ("git@github.com:acme/shared.git", "ssh://git@github.com/acme/shared.git"),
            ("git@github.com:acme/shared.git", "ssh://git@github.com:22/acme/shared"),
            ("ssh://git@github.com/acme/shared.git", "git@github.com:acme/shared.git"),
            ("ssh://git@github.com:22/acme/shared.git", "git@github.com:/acme/shared.git"),
            ("ssh://git@git.acme.com:2222/acme/shared", "ssh://git@git.acme.com:2222/acme/shared.git"),
            ("git@GitHub.com:acme/shared.git", "git@github.com:acme/shared.git"),
            ("git@github.com:acme/shared.git", "ssh://git@GITHUB.COM/acme/shared.git"),
        ]:
            with self.subTest(url=url, asked=asked):
                self.assertEqual(self.key([url], asked), 0)

    def test_another_repository_gets_the_own_key(self):
        for url, asked in [
            ("git@github.com:acme/shared.git", "git@github.com:acme/other.git"),
            ("git@github.com:acme/shared.git", "git@github.com:acme/shared-extra.git"),
            ("git@github.com:acme/shared-extra.git", "git@github.com:acme/shared.git"),
            ("git@github.com:acme/shared.git", "git@github.com:acme/shared/extra.git"),
            ("git@github.com:acme/shared.git", "git@github.com:acme/Shared.git"),
            ("git@github.com:acme/shared.git", "git@github.com:acme/x/../shared.git"),
            ("git@github.com:acme/shared.git", "deploy@github.com:acme/shared.git"),
            ("git@github.com:acme/shared.git", "github.com:acme/shared.git"),
            ("git@github.com:acme/shared.git", "git@github.com.evil.example:acme/shared.git"),
            ("git@github.com:acme/shared.git", "ssh://git@github.com:2222/acme/shared.git"),
            ("ssh://git@github.com:2222/acme/shared.git", "git@github.com:acme/shared.git"),
            ("git@github.com:acme/shared.git", "git@github.com:acme/it's shared.git"),
            ("git@github.com:acme/shared.git", "git@github.com:acme/shared.git' 'acme/shared.git"),
            ("git@github.com:acme/shared.git", "ssh://git@github.com/acme/sha%20red.git"),
        ]:
            with self.subTest(url=url, asked=asked):
                self.assertEqual(self.key([url], asked), "own")

    def test_each_of_several_keys(self):
        urls = ["git@github.com:acme/shared-extra.git", "git@github.com:acme/shared.git", "ssh://git@github.com:2222/acme/shared.git"]
        self.assertEqual([self.key(urls, url) for url in urls], [0, 1, 2])

    def test_a_path_with_a_quote_or_a_space(self):
        for path in ["acme/it's.git", "acme/a b.git", "acme/wow!.git"]:
            with self.subTest(path=path):
                self.assertEqual(self.key(["git@github.com:" + path], "git@github.com:" + path), 0)
                self.assertEqual(self.arguments([], "git@github.com:" + path)[-2], "git@github.com")

    def test_a_repository_without_a_key_of_its_own(self):
        urls = ["git@github.com:acme/shared.git"]
        self.assertEqual(self.key(urls, urls[0], own=""), 0)
        self.assertIsNone(self.key(urls, "git@github.com:acme/other.git", own=""))

    def test_the_rest_of_the_command_stays(self):
        arguments = self.arguments(["ssh://git@git.acme.com:2222/acme/shared"], "ssh://git@git.acme.com:2222/acme/shared.git")
        self.assertEqual(arguments[4:6], OPTIONS)
        self.assertEqual(arguments[-4:], ["-p", "2222", "git@git.acme.com", "git-upload-pack '/acme/shared.git'"])


if __name__ == "__main__":
    unittest.main()
