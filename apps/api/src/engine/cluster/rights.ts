// What the engine needs in the instances' namespace: the chart's Role
// (infra/helm/zillsh/templates/instances.yaml), rule by rule. The check of the
// cluster asks for each, and rights.spec.ts compares the two.

const PART = ['get', 'list', 'watch', 'create', 'patch', 'delete'];

export interface Right {
  group: string;
  /** With its subresource, as a Role has it: `pods/log`. */
  resource: string;
  verbs: string[];
  /** The one object it is for: the namespace, or the Postgres cluster. */
  only?: 'namespace' | 'postgres';
}

const rights = (
  group: string,
  resources: string[],
  verbs: string[],
  only?: Right['only'],
): Right[] =>
  resources.map((resource) => ({
    group,
    resource,
    verbs,
    ...(only && { only }),
  }));

export const RIGHTS: Right[] = [
  ...rights(
    '',
    ['services', 'persistentvolumeclaims', 'secrets', 'configmaps'],
    PART,
  ),
  ...rights('apps', ['deployments'], PART),
  ...rights('networking.k8s.io', ['ingresses', 'networkpolicies'], PART),
  ...rights('policy', ['poddisruptionbudgets'], PART),
  ...rights('postgresql.cnpg.io', ['databases', 'databaseroles'], PART),
  ...rights('batch', ['jobs'], ['get', 'list', 'watch', 'create', 'delete']),
  ...rights('', ['pods'], ['get', 'list', 'watch']),
  ...rights('', ['pods/log'], ['get']),
  ...rights('', ['pods/exec'], ['get', 'create']),
  ...rights('', ['events'], ['get', 'list', 'watch']),
  ...rights('cert-manager.io', ['certificates'], ['get', 'list']),
  ...rights('acme.cert-manager.io', ['challenges'], ['get', 'list']),
  ...rights('metrics.k8s.io', ['pods'], ['get', 'list']),
  ...rights('', ['namespaces'], ['get'], 'namespace'),
  ...rights('postgresql.cnpg.io', ['clusters'], ['get'], 'postgres'),
];
