# 0018: Private submodules

Date: 2026-12-25

**Status: approved by the owner on 2026-12-25,** to build on a branch of its own. From onurugur's proposal, [issue 5](https://github.com/herawais/zillsh/issues/5), with one change: a repository chooses its keys.

## Context

An attached repository is checked out with its submodules, all fetched with the repository's own deploy key. GitHub refuses one deploy key on two repositories, so a private submodule fails the checkout and the update with it. [Decision 0004](0004-instances-first.md) said that attaching the submodule's repository by itself covers this. It doesn't: the parent still lists the submodule, and its commit is no longer the one the parent pins.

## Decision

1. **A team has submodule keys.** Each is an SSH URL and an ed25519 pair Zillsh generates, one per URL in a team. The public part goes to that repository as a read-only deploy key. The private part is encrypted at rest and never returned.
2. **Each attached repository chooses which of them it uses,** none by default. A run gets only the keys its repositories chose, and a repository's checkout only its own. Were every key sent, whoever can edit one repository could add a submodule naming another of the team's private repositories, and Zillsh would fetch it for them.
3. **Owners and admins** add and delete keys and make that choice.
4. **Git picks the key by address:** a small SSH wrapper compares the user, host, port and full path git asks for with the chosen keys' URLs. On an exact match it uses that key alone, otherwise the repository's own, as before. `org/shared` never matches `org/shared-extra`.
5. **The keys are on a server only while a run lasts,** in files of mode 0600 that the instance's user owns, and are removed however it ends. In the cluster only the fetch script sees them, as with deploy keys.
6. **The rest stays:** a submodule goes to the commit its parent pins, a push to its repository updates nothing, and a failed checkout puts every repository back.
7. **Servers and the cluster together.**
8. **A new instance from a backup, and a repository attached anew by it, keeps the choice** as far as the team still has the keys.

## Approaches

- **A key per attached repository and submodule,** as the roadmap had it: the same private key never serves two instances, but a shared submodule needs a deploy key on GitHub for each.
- **All the team's keys in every run:** the simplest, ruled out by point 2.
- **Offering ssh several keys at once:** GitHub accepts the first key it knows, then refuses the repository.

## Not included

Private submodules over HTTPS, finding submodules' URLs automatically, and updating on a push to a submodule.
