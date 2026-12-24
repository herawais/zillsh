// The rules of the M12 spec's Model that need no database: names, domains,
// the database's language and country, the Enterprise repository's branch and
// the order of the Addons repositories. Each returns a message to show, or null.
import { randomBytes, randomInt } from 'node:crypto';
import type { Instance, OdooVersion, RepositoryKind } from './entities.js';

const ID_CHARS = 'abcdefghijklmnopqrstuvwxyz0123456789';

/** 8 lowercase letters and digits: an instance's or a repository's id. */
export const newId = () =>
  Array.from({ length: 8 }, () => ID_CHARS[randomInt(ID_CHARS.length)]).join(
    '',
  );

/**
 * The `admin` password of a database an update creates: 24 URL-safe
 * characters (144 random bits). Shown once, and kept encrypted on its update
 * only until the run ends.
 */
export const newAdminPassword = () => randomBytes(18).toString('base64url');

/** 2 to 32 characters: a lowercase letter first, letters, digits and `-`, no `-` last. */
export const INSTANCE_NAME = /^[a-z][a-z0-9-]{0,30}[a-z0-9]$/;

/** One DNS label: letters and digits, `-` inside, at most 63 characters. */
const LABEL = /^[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?$/;

/** An Odoo language code, as instance_deploy takes it: `en_US`, `fr_BE`, `es_419`, `sr@latin`. */
export const LANGUAGE = /^[a-z]{2,3}(_[A-Z0-9]{2,3})?(@[A-Za-z]+)?$/;

/** An ISO 3166 alpha-2 code, either case, or empty. */
export const COUNTRY = /^([A-Za-z]{2})?$/;

/** A custom domain: a lower-case host name of two labels or more. */
export function domainProblem(domain: string): string | null {
  const labels = domain.split('.');
  if (
    domain.length > 253 ||
    labels.length < 2 ||
    !labels.every((label) => LABEL.test(label)) ||
    /^\d+$/.test(labels.at(-1) as string)
  )
    return 'domain must be a lower-case host name, such as shop.example.com';
  return null;
}

/**
 * Zillsh's own host name, ZILL_PUBLIC_URL's, is no instance's: that address
 * is the dashboard's alone. `name` is lower-case.
 */
export function ownHostProblem(name: string, publicUrl: string): string | null {
  return new URL(publicUrl).hostname.toLowerCase() === name
    ? `${name} is Zillsh's own address: no instance can answer there`
    : null;
}

/** The host name of an instance without a domain of its own. */
export const defaultHostname = (name: string, baseDomain: string) =>
  `${name}.${baseDomain}`;

/** The Enterprise repository's branch is always the instance's Odoo version. */
export function branchProblem(
  kind: RepositoryKind,
  branch: string,
  odooVersion: OdooVersion,
): string | null {
  if (kind === 'enterprise' && branch !== odooVersion)
    return `The Enterprise repository's branch is the instance's Odoo version, ${odooVersion}`;
  return null;
}

/**
 * Whether changing a repository's branch, or detaching it, queues an update:
 * only once an update deployed it, and only when the instance follows changes
 * (UpdatesService.follows). A repository never deployed is like one just
 * attached: the update that deploys it reads its branch then.
 */
export const repositoryChangeQueues = (
  repository: { deployedCommit: string | null },
  instanceFollows: boolean,
) => repository.deployedCommit !== null && instanceFollows;

/** A new order must name every Addons repository of the instance exactly once, and nothing else. */
export function orderProblem(addons: string[], ids: string[]): string | null {
  const known = new Set(addons);
  const seen = new Set<string>();
  for (const id of ids) {
    if (!known.has(id))
      return 'ids holds a repository that is not an Addons repository of this instance';
    if (seen.has(id)) return 'ids names a repository twice';
    seen.add(id);
  }
  if (seen.size !== known.size)
    return 'ids must name every Addons repository of this instance';
  return null;
}

/**
 * An instance's database, and the name of its filestore's folder: `zill_<id>`,
 * but in the cluster, once a restore or a copy filled another one (T-137).
 */
export const databaseOf = (
  instance: Pick<Instance, 'id' | 'databaseName'>,
): string => instance.databaseName ?? `zill_${instance.id}`;
