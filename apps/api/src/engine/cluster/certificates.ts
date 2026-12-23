// What cert-manager says of the instances' certificates (decision 0017, point
// 20). Zillsh only reads it: the Ingress asks for a certificate, and
// cert-manager gets and renews it.
import {
  type ClusterConnection,
  ClusterError,
  type ClusterObject,
} from './cluster-client.js';
import { nameOf } from './instance-objects.js';
import { tail } from './pods.js';

/** On every Secret cert-manager makes, which has none of Zillsh's labels. */
const CERT_MANAGERS = 'controller.cert-manager.io/fao=true';

export interface Certificate {
  /** It can be served: cert-manager has it, for this name, and it hasn't expired. */
  ready: boolean;
  /** When the one in its Secret ends; null when there is none yet. */
  expiresAt: Date | null;
  /** Why the last try failed, on one line; null while one is going on. */
  failure: string | null;
}

interface Condition {
  type?: string;
  status?: string;
  message?: string;
}

export function certificateOf({ status }: ClusterObject): Certificate {
  const conditions = (status?.conditions ?? []) as Condition[];
  const is = (type: string, value: string) =>
    conditions.find((c) => c.type === type && c.status === value);
  const failed = status?.lastFailureTime ? is('Issuing', 'False') : undefined;
  return {
    ready: !!is('Ready', 'True'),
    expiresAt:
      typeof status?.notAfter === 'string' ? new Date(status.notAfter) : null,
    failure: failed
      ? tail(failed.message || 'cert-manager gave no reason')
      : null,
  };
}

/** The certificates of an instance, or of all, by name; null in a cluster without cert-manager. */
export async function certificatesIn(
  cluster: ClusterConnection,
  labels: string,
): Promise<Map<string, Certificate> | null> {
  // cert-manager gives a Certificate its Ingress's labels.
  const list = await known(
    cluster.list('cert-manager.io/v1', 'Certificate', labels),
  );
  return (
    list && new Map(list.map((c) => [c.metadata!.name!, certificateOf(c)]))
  );
}

/** Why each domain's proof is still pending, by domain, on one line. */
export async function pendingReasons(
  cluster: ClusterConnection,
): Promise<Map<string, string>> {
  const list = await known(
    cluster.list('acme.cert-manager.io/v1', 'Challenge', ''),
  );
  return new Map(
    (list ?? []).flatMap(({ spec, status }) =>
      typeof spec?.dnsName === 'string' &&
      typeof status?.reason === 'string' &&
      status.reason
        ? [[spec.dnsName, tail(status.reason)] as const]
        : [],
    ),
  );
}

/** The Secrets with an instance's certificates. Not those with a key cert-manager is about to use. */
export async function tlsSecretsOf(
  cluster: ClusterConnection,
  instanceId: string,
): Promise<string[]> {
  const ours = new RegExp(`^${nameOf(instanceId, 'tls')}-[0-9a-f]{16}$`);
  return (await cluster.list('v1', 'Secret', CERT_MANAGERS))
    .map(({ metadata }) => metadata!.name!)
    .filter((name) => ours.test(name));
}

async function known<T>(list: Promise<T[]>): Promise<T[] | null> {
  try {
    return await list;
  } catch (error) {
    if (error instanceof ClusterError && error.unknownKind) return null;
    throw error;
  }
}
