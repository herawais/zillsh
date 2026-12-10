// What an update brings each repository to (the M12 spec's "An update
// converges the instance to its repositories"). Each repository goes to its
// target, and an empty target is its branch's head:
// - every update that deploys a repository pins its target to that commit,
//   so updates for other reasons leave it where it is
// - a push sets one repository's target to the pushed commit: it moves alone
// - Update now (`manual`) and the update that creates the database ignore the
//   targets: every repository moves to its head
// - changing a branch clears that repository's target
import type {
  DatabaseMode,
  Repository,
  UpdateTrigger,
} from './entities.js';

export type RepositoryState = Pick<
  Repository,
  'id' | 'kind' | 'position' | 'deployedCommit' | 'target'
>;

/** The attached repositories in addons path order: Addons by position, then the Enterprise one. */
export function inOrder<T extends Pick<Repository, 'kind' | 'position'>>(
  repositories: T[],
): T[] {
  const rank = (r: T) =>
    r.kind === 'enterprise' ? Number.MAX_SAFE_INTEGER : (r.position ?? 0);
  return [...repositories].sort((a, b) => rank(a) - rank(b));
}

/** After a push of `commit` to one repository: only its target changes. */
export const afterPush = <T extends RepositoryState>(
  repositories: T[],
  id: string,
  commit: string,
): T[] => repositories.map((r) => (r.id === id ? { ...r, target: commit } : r));

/** Whether an update brings every repository to its branch's head, whatever the targets. */
export const toHeads = (trigger: UpdateTrigger, database: DatabaseMode) =>
  trigger === 'manual' || database === 'create';

/**
 * The repositories an update deploys, in order, each with the commit it
 * brings it to (`''` for the head). A push leaves out repositories that were
 * never deployed and have no target: "the other repositories stay at their
 * deployed commits", and one attached but not deployed yet (its key maybe not
 * added to the git host) stays undeployed.
 */
export function converge<T extends RepositoryState>(
  trigger: UpdateTrigger,
  database: DatabaseMode,
  repositories: T[],
): { repository: T; commit: string }[] {
  const heads = toHeads(trigger, database);
  return inOrder(repositories)
    .filter(
      (r) => trigger !== 'push' || r.deployedCommit !== null || r.target,
    )
    .map((repository) => ({
      repository,
      commit: heads ? '' : (repository.target ?? ''),
    }));
}
