---
id: T-136
title: Domains and HTTPS for instances in the cluster
area: engine
status: done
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

### Results

1. `tsc` and lint pass in the API and the web app, and the web app's unit tests (561). The API's unit and e2e tests outside the engine's server jobs, `domains.e2e-spec.ts` and `this-cluster.e2e-spec.ts` among them, pass: 12 tests of the two backup files failed at first because the `s3` service wasn't started, and passed with it.
2. `cluster-domains.spec.ts` (new) passed at its first run, 8 tests in 9.5 minutes, 4.4 of them the creation. All on one instance. Times of the runs: a domain that redirects 25 s, one good and three bad domains at once 67 s, applied again with bad ones left 65 s, another main domain 4 s, a removed domain 3 s, stop 12 s, start 8 s, removal 12 s. A certificate that came after its run was served 59 s after its name was put right, with nobody's help.
3. `instance-domains.spec.ts` passes, unchanged, 2 tests in 5.7 minutes.
4. `cluster-instance.spec.ts` passes in 16 minutes, with one change, below.

### Choices

- **The limit is 60 seconds.** A good domain has its certificate after 15 to 30, and a name that leads nowhere stays pending for ever. A longer wait only holds up the instance's other runs, since a late certificate is noticed anyway. Domains runs wait for every missing certificate; updates only for those they are the first to ask for; settings, stop, start and restart never wait.
- **Late certificates** are looked for by the job that collects metrics every minute (`InstanceDomains.noticeIssued`). It reads Zillsh's database first, and the cluster only when a domain there lacks its certificate. It queues an ordinary domains run under the instance's lock, and nothing while something runs. After such a run fails it stops until a person runs one.
- **A pending domain is `failed`,** with the reason of its `Challenge`. There is no fourth state, so the dashboard needs none; the text says "Waiting for …" where cert-manager does.
- **Applying again** takes failed certificates out of the Ingress until cert-manager has deleted them, then puts them back, which starts at once. The Role has no right to ask cert-manager itself, and wasn't widened.
- **A certificate whose renewal failed** stays in use, and applying again doesn't ask anew: that would take the site off HTTPS.
- **Names:** `zill-<id>-tls-<16 hex digits of the domain's SHA-256>`, the same length for any domain.
- **The Secrets of removed domains** are found by cert-manager's own label (since its version 1.12, now in the guide) and by the exact pattern of the name with this instance's id.
- **Websockets:** Traefik says `wss` instead of `https` for them, so the site takes both as secure. Without that, a websocket over HTTPS would be redirected.
- **`cluster-instance.spec.ts` now runs without an issuer,** as a cluster without cert-manager's annotation would, so its pages stay on HTTP as before. It now also checks that the certificate is `none` with no error. It had to change: with the development issuer, HTTP answers with a redirect to HTTPS.

### For T-137

- An instance's domains go into `zill_domains` in every run's variables, and `serve(desired, {wait: 'new'})` asks for their certificates. A new instance from a backup or a copy gets its own, by its own names; there is nothing to copy.
- `instance-objects.ts`: `site()` no longer has the Ingress, which is `ingress(domains, certificates)`.

### For T-138

- `GET …/domains` has `https`: whether these domains get certificates. Use it instead of the team's `tls`, which doesn't count in the cluster.
- `supports.domains` is true. `supports.renewCertificates` is false in the cluster: hide Renew for a domain that is `issued`. For another one it works, and does what "apply again" does.
- The web app's types and `supports.fixture.ts` have both already; nothing else there changed.
- `certificateError` may be a long line (500 characters at most) with a URL in it.

### Limits

- **Issuer's annotation taken away:** cert-manager keeps the certificates it has. Domains go back to HTTP at the instance's next run, and a removed domain's Secret stays until an issuer is back or the instance is removed. The run's log warns.
- **Instances made before this** get HTTPS at their next run of any kind, not by themselves.
- **Check DNS** still refuses private addresses, also in the cluster. An on-premises cluster whose Ingress has a private address answers `private`.
- `certificateChallenge` is always `http` in the cluster, even with an issuer that uses DNS.

### Not checked

- A real authority, a real renewal by cert-manager and one that fails, a certificate replaced after a change of issuer, `cert-manager.io/issuer` (only the ClusterIssuer), and any Ingress controller but Traefik.
- A cluster without cert-manager's kinds: only by unit tests. Without the annotation: by `cluster-instance.spec.ts`.
- Check DNS from a real Zillsh pod: the test runs beside the cluster, so it is told where the names lead.
- The chart (`chart-test.sh`): it didn't change.
