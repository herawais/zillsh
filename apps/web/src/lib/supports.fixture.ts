import type { components } from "@/lib/api/schema";

type Supports = components["schemas"]["InstanceSupportsDto"];

/** For tests: what an instance on a server supports, all of it. */
export const onServer: Supports = {
  backups: true,
  copies: true,
  keepOnRemoval: true,
  domains: true,
  renewCertificates: true,
  logs: true,
  mail: true,
  shell: true,
  metrics: true,
  sizes: true,
  loginLinks: true,
};

/** For tests: what one in the cluster supports, where file locks work. */
export const inTheCluster: Supports = {
  backups: true,
  copies: true,
  keepOnRemoval: false,
  domains: true,
  renewCertificates: false,
  logs: true,
  mail: true,
  shell: true,
  metrics: true,
  sizes: true,
  loginLinks: true,
};
