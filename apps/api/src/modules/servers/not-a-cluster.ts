import { ConflictException } from '@nestjs/common';
import type { ClusterConfig } from '../../config/config.js';
import type { Server, ServerKind } from './entities.js';

/**
 * Refuses, for the cluster Zillsh runs in, what needs a server reached over
 * SSH. `what` starts the sentence: "Backup folders".
 */
export function refuseCluster(
  server: Pick<Server, 'kind' | 'name'>,
  what: string,
): void {
  if (server.kind === 'cluster')
    throw new ConflictException(
      `${what} need a server Zillsh reaches over SSH, and ${server.name} is a cluster`,
    );
}

/**
 * Whether instances' Ingresses get certificates: when their annotations name
 * an issuer of cert-manager's. The team's Let's Encrypt and Cloudflare
 * settings are for servers alone (decision 0017, point 20).
 */
export const issuesCertificates = (cluster: ClusterConfig | undefined) =>
  ['cert-manager.io/cluster-issuer', 'cert-manager.io/issuer'].some(
    (annotation) => cluster?.ingressAnnotations[annotation],
  );

/** What an instance can do where it is, for the dashboard: all of it on a server. */
export const supportsOf = (kind: ServerKind) => {
  const onServer = kind === 'ssh';
  return {
    backups: true,
    copies: true,
    keepOnRemoval: onServer,
    domains: true,
    renewCertificates: onServer,
    logs: onServer,
    mail: onServer,
    shell: onServer,
    metrics: onServer,
    sizes: onServer,
    loginLinks: onServer,
  };
};
