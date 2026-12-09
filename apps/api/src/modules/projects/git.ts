// Rules for values that come from users or git providers and reach the
// instance_deploy playbook. Ansible evaluates {{ … }} in variables, and a
// value starting with "-" could be read as an option, so these allow neither.
import { createHash } from 'node:crypto';

/** SSH (scp-like or ssh://) or HTTPS repository URLs. */
export const GIT_URL =
  /^(https:\/\/[A-Za-z0-9][A-Za-z0-9.-]*(:\d+)?\/[A-Za-z0-9._~/-]+|ssh:\/\/[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*(:\d+)?\/[A-Za-z0-9._~/-]+|[A-Za-z0-9][A-Za-z0-9._-]*@[A-Za-z0-9][A-Za-z0-9.-]*:[A-Za-z0-9._~/-]+)$/;

/** A subset of git's branch name rules that is safe everywhere Zillsh uses it. */
export function isBranchName(name: string): boolean {
  return (
    /^[A-Za-z0-9][A-Za-z0-9._/-]{0,199}$/.test(name) &&
    !name.includes('..') &&
    !name.includes('//') &&
    !name.endsWith('/') &&
    !name.endsWith('.') &&
    !name.endsWith('.lock')
  );
}

export const isHttpsUrl = (url: string) => url.startsWith('https://');

const slug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');

/** A project slug from its name: at most 30 characters. */
export const projectSlug = (name: string) =>
  slug(name).slice(0, 30).replace(/-+$/, '') || 'project';

/**
 * The instance's host name: <branch>-<project slug>.<base domain>. When the
 * first label would pass 63 characters (DNS's limit), the branch part is
 * shortened and a hash of the full branch name keeps names distinct.
 */
export function instanceHostname(
  branch: string,
  project: string,
  baseDomain: string,
): string {
  const hash = createHash('sha256').update(branch).digest('hex').slice(0, 6);
  let part = slug(branch) || `branch-${hash}`;
  const room = 63 - project.length - 1;
  if (part.length > room)
    part = `${part.slice(0, room - 7).replace(/-+$/, '')}-${hash}`;
  return `${part}-${project}.${baseDomain}`;
}
