import {
  afterPush,
  converge,
  inOrder,
  type RepositoryState,
} from './convergence.js';

const repo = (
  id: string,
  position: number | null,
  deployedCommit: string | null,
  target: string | null,
): RepositoryState => ({
  id,
  kind: position === null ? 'enterprise' : 'addons',
  position,
  deployedCommit,
  target,
});

const A = 'a'.repeat(40);
const B = 'b'.repeat(40);
const E = 'e'.repeat(40);
const N = 'f'.repeat(40);

// Three repositories, each deployed and pinned to what it deployed.
const deployed = [
  repo('enterpr1', null, E, E),
  repo('second22', 2, B, B),
  repo('first111', 1, A, A),
];

const commits = (plan: ReturnType<typeof converge>) =>
  plan.map(({ repository, commit }) => [repository.id, commit]);

describe('the addons path order', () => {
  it('puts Addons repositories by position, then the Enterprise one', () => {
    expect(inOrder(deployed).map((r) => r.id)).toEqual([
      'first111',
      'second22',
      'enterpr1',
    ]);
  });
});

describe('what an update brings each repository to', () => {
  it('a push moves only the pushed repository', () => {
    const pushed = afterPush(deployed, 'second22', N);
    expect(
      commits(converge({ trigger: 'push', toHeads: false }, pushed)),
    ).toEqual([
      ['first111', A],
      ['second22', N],
      ['enterpr1', E],
    ]);
  });

  it('Update now moves every repository to its head', () => {
    expect(
      commits(converge({ trigger: 'manual', toHeads: true }, deployed)),
    ).toEqual([
      ['first111', ''],
      ['second22', ''],
      ['enterpr1', ''],
    ]);
  });

  it('other updates keep every repository at its target', () => {
    for (const trigger of [
      'repository',
      'domain',
      'production',
      'copy',
    ] as const)
      expect(commits(converge({ trigger, toHeads: false }, deployed))).toEqual([
        ['first111', A],
        ['second22', B],
        ['enterpr1', E],
      ]);
  });

  it("brings a repository whose branch changed to the new branch's head", () => {
    const changed = deployed.map((r) =>
      r.id === 'second22' ? { ...r, target: null } : r,
    );
    expect(
      commits(converge({ trigger: 'repository', toHeads: false }, changed)),
    ).toEqual([
      ['first111', A],
      ['second22', ''],
      ['enterpr1', E],
    ]);
  });

  it('a push leaves out a repository attached but never deployed', () => {
    const attached = [...deployed, repo('new33333', 3, null, null)];
    const pushed = afterPush(attached, 'first111', N);
    expect(
      commits(converge({ trigger: 'push', toHeads: false }, pushed)),
    ).toEqual([
      ['first111', N],
      ['second22', B],
      ['enterpr1', E],
    ]);
    // Deploying it is an Update now, which brings it in at its head.
    expect(
      commits(converge({ trigger: 'repository', toHeads: true }, attached)).at(
        -2,
      ),
    ).toEqual(['new33333', '']);
  });
});
