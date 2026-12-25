#!/bin/sh
# Publishes a repository with private submodules (decision 0018) on the dev test server:
# git@testserver:/srv/git/private/<name>.git, branch main, for parent, middle and shared.
# See "Test fixture" in infra/ansible/AGENTS.md.
#
#   private-submodules.sh publish                 (re)create the three, not linked yet
#   private-submodules.sh link                    pin new commits: parent > middle > shared
#   private-submodules.sh authorize <name> <key>  let this OpenSSH public key read that one
#
# Runs where sample-addons.sh does, whose git user it uses: call that one's publish first.
set -eu

usage='usage: private-submodules.sh publish | link | authorize parent|middle|shared <public key>'
case ${1:-} in
  publish | link) [ $# -eq 1 ] ;;
  authorize) [ $# -eq 3 ] && case $2 in parent | middle | shared) ;; *) false ;; esac ;;
  *) false ;;
esac || { echo "$usage" >&2; exit 2; }

# Quotes one argument for the remote shell.
quote() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }

{
  printf 'set --'
  for arg in "$@"; do printf ' %s' "$(quote "$arg")"; done
  cat <<'REMOTE'

set -eu
root=/srv/git/private
keys=/srv/git/.ssh/authorized_keys
url=git@testserver:$root
as_git() { sudo -u git -H "$@"; }
commit() { # <work tree> <message>: commits everything and pushes it, then prints the commit
  as_git git -C "$1" add -A
  as_git git -C "$1" -c user.name='Zillsh fixtures' -c user.email=fixtures@zill.test commit -q -m "$2"
  as_git git -C "$1" push -q origin main
  as_git git -C "$1" rev-parse HEAD
}
change() { # <work tree> <message>
  printf -- '- %s\n' "$2" | as_git tee -a "$1/CHANGES.md" >/dev/null
  commit "$1" "$2"
}
pin() { # <work tree> <submodule> <its commit> <its url>
  [ -f "$1/.gitmodules" ] || printf '[submodule "%s"]\n\tpath = %s\n\turl = %s\n' "$2" "$2" "$4" | as_git tee "$1/.gitmodules" >/dev/null
  as_git git -C "$1" update-index --add --cacheinfo "160000,$3,$2"
  as_git mkdir -p "$1/$2"
}

work=$(as_git mktemp -d)
trap 'rm -rf "$work"' EXIT
case $1 in
  publish)
    rm -rf "$root"
    sed -i '/^restrict,command="only /d' "$keys"
    for name in shared middle parent; do
      as_git git init -q --bare -b main "$root/$name.git"
      as_git git clone -q "$root/$name.git" "$work/$name" 2>/dev/null
      as_git git -C "$work/$name" checkout -q -B main
      as_git mkdir "$work/$name/zill_$name"
      printf '{"name": "Zillsh %s", "depends": ["base"], "license": "LGPL-3"}\n' "$name" |
        as_git tee "$work/$name/zill_$name/__manifest__.py" >/dev/null
      as_git touch "$work/$name/zill_$name/__init__.py"
      head=$(commit "$work/$name" "Add zill_$name")
    done
    echo "$head"
    ;;
  link)
    for name in shared middle parent; do as_git git clone -q "$root/$name.git" "$work/$name"; done
    shared=$(change "$work/shared" 'A pinned commit')
    pin "$work/middle" shared "$shared" ../shared.git
    middle=$(change "$work/middle" "Pin shared at $shared")
    pin "$work/parent" middle "$middle" "$url/middle.git"
    parent=$(change "$work/parent" "Pin middle at $middle")
    change "$work/shared" 'A commit nothing pins' >/dev/null
    change "$work/middle" 'A commit nothing pins' >/dev/null
    printf '%s\n' "$parent" "$middle" "$shared"
    ;;
  authorize)
    case $3 in
      ssh-*) ;;
      *) echo 'not an OpenSSH public key' >&2; exit 2 ;;
    esac
    # git-shell, the git user's shell, runs only git's commands and those of this folder.
    install -d -o git -g git /srv/git/git-shell-commands
    cat >/srv/git/git-shell-commands/only <<'ONLY'
#!/bin/sh
[ "$SSH_ORIGINAL_COMMAND" = "git-upload-pack '/srv/git/private/$1.git'" ] || { echo 'ERROR: Repository not found.' >&2; exit 1; }
exec git-upload-pack "/srv/git/private/$1.git"
ONLY
    chmod 755 /srv/git/git-shell-commands/only
    printf 'restrict,command="only %s" %s\n' "$2" "$(printf %s "$3" | tr -d '\r\n')" >>"$keys"
    ;;
esac
REMOTE
} | ssh -i "${ZILL_TESTSERVER_KEY:-/keys/id_ed25519}" -o BatchMode=yes \
  -o UserKnownHostsFile=/keys/known_hosts -o StrictHostKeyChecking=yes \
  ubuntu@testserver sudo sh -s
