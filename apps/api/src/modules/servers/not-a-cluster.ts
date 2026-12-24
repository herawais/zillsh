import { ConflictException } from '@nestjs/common';
import type { ClusterConfig } from '../../config/config.js';
import type { Server } from './entities.js';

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

/**
 * Why login links are off where the instance is, or null. A link works once
 * because the first pod that sees it notes so in a file, under a lock: they
 * need a storage whose file locks work between pods (decision 0017, point
 * 25). The check of the cluster tries them.
 */
export function noLoginLinks({
  kind,
  name,
  facts,
}: Pick<Server, 'kind' | 'name' | 'facts'>): string | null {
  if (kind === 'ssh' || facts?.lock === 'ok' || facts?.lock === 'slow')
    return null;
  return facts?.lock === 'failed'
    ? `Login links are off: file locks don't work on the storage of ${name}, so a link could work twice. Once they do, check the cluster again`
    : `Login links are off: Zillsh doesn't know whether file locks work on the storage of ${name}. Check the cluster again`;
}

/** What an instance can do where it is, for the dashboard: all of it on a server. */
export const supportsOf = (server: Pick<Server, 'kind' | 'name' | 'facts'>) => {
  const onServer = server.kind === 'ssh';
  return {
    backups: true,
    copies: true,
    keepOnRemoval: onServer,
    domains: true,
    renewCertificates: onServer,
    logs: true,
    mail: true,
    shell: true,
    metrics: true,
    sizes: true,
    loginLinks: noLoginLinks(server) === null,
  };
};
