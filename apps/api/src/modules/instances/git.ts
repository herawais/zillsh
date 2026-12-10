// Rules for values that come from users or git providers and reach the
// instance_deploy playbook. Ansible evaluates {{ … }} in variables, and a
// value starting with "-" could be read as an option, so these allow neither.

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

/**
 * A repository's name, from its URL's path: `git@github.com:acme/addons.git`
 * is `acme/addons`.
 */
export function repositoryName(url: string): string {
  const path = /^(https|ssh):\/\//.test(url)
    ? url.replace(/^[a-z]+:\/\/[^/]+/, '')
    : url.slice(url.indexOf(':') + 1);
  return (
    path
      .replace(/^\/+|\/+$/g, '')
      .replace(/\.git$/, '')
      .replace(/\/+$/, '') || url
  );
}
