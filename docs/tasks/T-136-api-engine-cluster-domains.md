---
id: T-136
title: Domains and HTTPS for instances in the cluster
area: engine
status: todo
depends_on: [T-135]
---

# T-136: Domains and HTTPS for instances in the cluster

## Goal

An instance in the cluster has up to 20 domains, redirects and HTTPS, as on a server ([decision 0009](../decisions/0009-domains.md)), with certificates from cert-manager ([decision 0017](../decisions/0017-instances-in-a-cluster.md), point 20). One agent does the API's and the engine's part.

## Context

- `docs/architecture/cluster-layout.md`; `engine/cluster/`; `engine/processors/instance-domains.ts`; `modules/instances/domains.service.ts`, `domain-check.ts`, `certificate-probe.ts`.
- "Domains" in `docs/architecture/playbook-contract.md`: the rules of the site and the result.

## Deliverables

1. **`instance_domains`** carried out in the cluster, and every other run applies all the domains too. The Ingress sends each domain to the instance's Nginx, whose site has the server's rules: redirects to the main domain, the check path before any redirect, the stopped page. Odoo is never restarted for it.
2. **One certificate per domain,** so that one that fails holds up no other. HTTPS is on when `instances.ingress.annotations` name a cert-manager issuer; the team's own HTTPS settings (Let's Encrypt, Cloudflare) don't count in the cluster, and the API says so where it would otherwise mislead.
   - A run waits for the certificates it asked for, within a limit, and reports each as a server does: `issued` with its expiry, `failed` with cert-manager's or the authority's own reason, or `none`. A failure never fails the run.
   - A domain is served over HTTP until it has a certificate, and then redirects to HTTPS.
   - One issued after the run ended is noticed without anybody's help, and the site and the instance's address follow.
   - Applying the domains again tries a failed one again at once, not when cert-manager next would.
   - A removed domain's certificate and Secret go. So does everything on removal of the instance.
3. **Renewal is cert-manager's.** Expiry is read from the certificate, kept up to date daily, and `certificate_expiring` is raised as for servers. "Renew certificate" is refused for a domain that has one, with a clear message, and `supports` says so.
4. **Check DNS** works for the cluster's domains from inside the cluster.
5. **`supports.domains`** is true.

## Acceptance criteria

1. `tsc`, lint and unit tests pass, and the e2e files for domains.
2. A spec on the `cluster` service: three domains, one redirecting, one that leads nowhere; HTTPS answers with the right certificate, HTTP redirects, the bad one stays on HTTP and says why; it is put right and applied again; another main domain; a removed domain leaves nothing; stop and start keep all of it.
3. `instance-domains.spec.ts` for servers passes unchanged.
4. What `cluster-instance.spec.ts` covers still passes.

## Out of scope

- Certificates by DNS (wildcards, Cloudflare) in the cluster: the operator's issuer can do it by itself. The dashboard (T-138).

## Notes
