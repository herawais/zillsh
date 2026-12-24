#!/bin/sh
# Publishes tests/fixtures/sample_addons as a git repository on the dev test server,
# reachable as git@testserver:/srv/git/sample_addons.git (branch main). Engine and web
# tests deploy it; see "Test fixture" in infra/ansible/AGENTS.md.
#
#   sample-addons.sh publish               (re)create the repository with one commit
#   sample-addons.sh authorize <key>       let this OpenSSH public key read it
#   sample-addons.sh commit [<message>]    push a new commit to main
#   sample-addons.sh break                 push a commit whose upgrade of zill_sample fails
#   sample-addons.sh branch <name>         create or reset branch <name> at main's head
#
# publish, commit and break print the commit now at the head of main, branch the one at the
# head of <name>. publish leaves only main.
#
# Runs in the dev and e2e services: it needs sh, ssh, tar, base64 and sed, and reaches
# the test server as ubuntu with the dev key. The server needs nothing beforehand.
set -eu

usage='usage: sample-addons.sh publish | authorize <public key> | commit [<message>] | break | branch <name>'
case ${1:-} in
  publish | break) [ $# -eq 1 ] ;;
  authorize | branch) [ $# -eq 2 ] ;;
  commit) [ $# -le 2 ] ;;
  *) false ;;
esac || { echo "$usage" >&2; exit 2; }

here=$(cd "$(dirname "$0")" && pwd)

# Quotes one argument for the remote shell.
quote() { printf "'%s'" "$(printf %s "$1" | sed "s/'/'\\\\''/g")"; }

args=
for arg in "$@"; do args="$args $(quote "$arg")"; done
fixture=$(tar -C "$here/fixtures/sample_addons" --exclude=__pycache__ --exclude=.DS_Store -cf - . | base64 | tr -d '\n')

{
  printf 'set --%s\n' "$args"
  printf "fixture='%s'\n" "$fixture"
  cat <<'REMOTE'
set -eu
repo=/srv/git/sample_addons.git
as_git() { sudo -u git -H "$@"; }
commit() { # <work tree> <message> [<date>]
  as_git env ${3:+GIT_AUTHOR_DATE=$3 GIT_COMMITTER_DATE=$3} \
    git -C "$1" -c user.name='Zill fixtures' -c user.email=fixtures@zill.test commit -q -m "$2"
}

if ! command -v git >/dev/null; then
  apt-get update -qq && DEBIAN_FRONTEND=noninteractive apt-get install -y -qq git >/dev/null
fi
# git-shell lets deploy keys fetch and push, nothing else.
id git >/dev/null 2>&1 || useradd --system --create-home --home-dir /srv/git --shell /usr/bin/git-shell git
install -d -o git -g git -m 0700 /srv/git/.ssh
[ -f /srv/git/.ssh/authorized_keys ] || install -o git -g git -m 0600 /dev/null /srv/git/.ssh/authorized_keys

case $1 in
  publish)
    work=$(as_git mktemp -d)
    printf %s "$fixture" | base64 -d | as_git tar -x -C "$work"
    rm -rf "$repo"
    as_git git init -q --bare -b main "$repo"
    as_git git -C "$work" init -q -b main
    as_git git -C "$work" add -A
    commit "$work" 'Add the sample module' 2026-01-01T00:00:00Z # the same commit every time
    as_git git -C "$work" push -q "$repo" main
    rm -rf "$work"
    ;;
  authorize)
    case $2 in
      ssh-* | ecdsa-* | sk-*) ;;
      *) echo 'not an OpenSSH public key' >&2; exit 2 ;;
    esac
    line="restrict $(printf %s "$2" | tr -d '\r\n')"
    grep -qxF "$line" /srv/git/.ssh/authorized_keys || printf '%s\n' "$line" >>/srv/git/.ssh/authorized_keys
    exit 0
    ;;
  commit | break)
    [ -d "$repo" ] || { echo 'publish the repository first' >&2; exit 1; }
    work=$(as_git mktemp -d)
    as_git git clone -q "$repo" "$work"
    message=${2:-'Change the sample addons'}
    if [ "$1" = break ]; then
      message='Break the upgrade'
      as_git sed -i 's/"version": "1.0"/"version": "1.1"/' "$work/zill_sample/__manifest__.py"
      echo 'tabulate==0.8.10' | as_git tee "$work/requirements.txt" >/dev/null
      as_git mkdir -p "$work/zill_sample/migrations/1.1"
      as_git tee "$work/zill_sample/migrations/1.1/pre-break.py" >/dev/null <<'PYTHON'
def migrate(cr, version):
    cr.execute("INSERT INTO ir_config_parameter (key, value) VALUES ('zill.half_upgraded', 'yes')")
    cr.commit()
    raise Exception("zill_sample's upgrade fails on purpose")
PYTHON
    fi
    printf -- '- %s\n' "$message" | as_git tee -a "$work/CHANGES.md" >/dev/null
    as_git git -C "$work" add -A
    commit "$work" "$message"
    as_git git -C "$work" push -q origin main
    rm -rf "$work"
    ;;
  branch)
    [ -d "$repo" ] || { echo 'publish the repository first' >&2; exit 1; }
    case $2 in -*) false ;; esac && as_git git check-ref-format --branch "$2" >/dev/null ||
      { echo "not a branch name: $2" >&2; exit 2; }
    as_git git --git-dir="$repo" update-ref "refs/heads/$2" refs/heads/main
    as_git git --git-dir="$repo" rev-parse "refs/heads/$2"
    exit 0
    ;;
esac
as_git git --git-dir="$repo" rev-parse main
REMOTE
} | ssh -i "${ZILL_TESTSERVER_KEY:-/keys/id_ed25519}" -o BatchMode=yes \
  -o UserKnownHostsFile=/keys/known_hosts -o StrictHostKeyChecking=yes \
  ubuntu@testserver sudo sh -s
