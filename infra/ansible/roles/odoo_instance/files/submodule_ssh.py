"""The ssh git runs while a repository's submodules are fetched with submodule keys
(decision 0018), on servers and in the runtime image:

    GIT_SSH_COMMAND="python3 -I submodule_ssh.py <folder> <own key> ssh <options>" GIT_SSH_VARIANT=ssh

git adds its own arguments: options, the host and the command. <folder> holds the keys the
repository chose: urls.json, their repositories' SSH URLs as a list, and each one's private
key in a file named by its position, 0, 1, ... When git asks for exactly one of those
repositories, ssh gets that key alone. Otherwise it gets the repository's own, <own key>, or
none when that is empty, as without this script. It never prints a key.
"""

import json
import os
import re
import shlex
import sys


def address(user, host, port, path):
    """What makes two addresses the same repository. The api compares the same
    (submoduleAddress in apps/api/src/modules/submodule-keys/address.ts): change both."""
    path = path.removeprefix("/").removesuffix("/").removesuffix(".git")
    return user, host.lower(), int(port or 22), path


def of_url(url):
    """The address of ssh://user@host[:port]/path or user@host:path."""
    found = re.fullmatch(r"ssh://([^@/]+)@([^:/]+)(?::([0-9]+))?(/.*)", url)
    if found:
        return address(*found.groups())
    user, host, path = re.fullmatch(r"([^@/:]+)@([^:/]+):(.*)", url).groups()
    return address(user, host, None, path)


def asked(arguments):
    """The address git asks for, in its arguments: [options] [-p <port>] <user@host>
    "git-upload-pack '<path>'". None for anything else."""
    if len(arguments) < 2:
        return None
    *options, destination, command = arguments
    try:
        words = shlex.split(command)
    except ValueError:
        return None
    if len(words) != 2 or words[0] != "git-upload-pack":
        return None
    user, _, host = destination.rpartition("@")
    port = options[options.index("-p") + 1] if "-p" in options else None
    return address(user, host, port, words[1])


def command(folder, own_key, ssh):
    """The ssh to run: the one asked for, with the key that fits."""
    with open(os.path.join(folder, "urls.json"), encoding="utf-8") as file:
        addresses = [of_url(url) for url in json.load(file)]
    wanted = asked(ssh[1:])
    key = os.path.join(folder, str(addresses.index(wanted))) if wanted in addresses else own_key
    return [ssh[0], *(["-o", "IdentitiesOnly=yes", "-i", key] if key else []), *ssh[1:]]


if __name__ == "__main__":
    run = command(sys.argv[1], sys.argv[2], sys.argv[3:])
    os.execvp(run[0], run)
