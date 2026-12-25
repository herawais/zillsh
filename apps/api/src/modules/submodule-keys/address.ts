/**
 * What makes two SSH URLs the same repository: the user, the host whatever its
 * case, the port (22 when absent), and the path without a leading slash, a
 * trailing slash or a final `.git`. A team has one submodule key per address,
 * and the ssh that git runs picks a key by it: submodule_ssh.py, in the
 * odoo_instance role, compares the same. Change both.
 */
export function submoduleAddress(url: string): string {
  const [, user, host, port, path] =
    /^ssh:\/\/([^@/]+)@([^:/]+)(?::(\d+))?(\/.*)$/.exec(url) ??
    // user@host:path, with nothing for the port.
    /^([^@/:]+)@([^:/]+):()(.*)$/.exec(url) ??
    [];
  if (path === undefined) throw new Error('Not an SSH repository URL');
  const name = path
    .replace(/^\//, '')
    .replace(/\/$/, '')
    .replace(/\.git$/, '');
  return `${user}@${host.toLowerCase()}:${Number(port || 22)}/${name}`;
}
