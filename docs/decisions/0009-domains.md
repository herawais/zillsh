# 0009: Domains (M17)

Date: 2026-12-12

## Context

From the owner's batch ([decision 0008](0008-owner-batch-2026-12-11.md)), items 2 and 8:
- several domains per instance
- an option to renew a domain's certificate
- a check that a domain points to its server
- a domain never on two instances

**Today, an instance has one host name,** unique across Zillsh:
- its own domain, or `<name>.<team base domain>`
- served by the instance's Nginx site, `zill-<id>.conf`

**Certificates today:**
- **Let's Encrypt is a team setting** (`tls`: `none` or `letsencrypt`, with an email).
- **A deploy issues one certificate,** with `certbot --nginx`, named after the host name.
- **If that fails, the whole deploy fails,** which is what happens when DNS doesn't point to the server yet.
- **Renewal is certbot's own timer.** Zillsh never learns a certificate's expiry.

**The owner asked for no pause:** they were away when M17 was designed and said "keep working and dont pause". Every call below is the coordinator's, for the owner to review. Each one can change before or after it's built.

**The owner kept every call as built** (2026-12-12, after T-084). They also decided:
- **The two new alerts reach existing destinations:** a migration ticks `domains_failed` and `certificate_expiring` on every existing destination (T-086).
- **The Nginx follow-up comes right after M17** (T-087): a default HTTPS server refuses names no site claims, and the server-names hash grows for many domains.

## Decision

1. **An instance has a list of domains, one of them the main domain.**
   - **The main domain** is what `hostname` holds today. Everything that reads `hostname` keeps working.
   - **On creation,** the main domain is chosen as today: the domain given, or `<name>.<team base domain>`.
   - **At most 20 domains** per instance.
   - **Valid names:** the same rule as today's domain. No wildcards: Let's Encrypt's HTTP check can't prove them.
2. **Every domain is unique across Zillsh,** enforced by a unique index on the domain's name. That's item 8.
3. **Each extra domain either serves Odoo or redirects to the main domain.** Serving is the default: Odoo's multi-website needs it. Redirecting suits `www.` and old names, and sends a 301 to the main domain with the same path. The main domain always serves.
4. **One certificate per domain,** named after the domain, so one domain that isn't pointed yet never blocks the others.
5. **A certificate that fails never fails a run.**
   - **Each domain records** its certificate's state (none, issued, failed), its expiry and the error's first line.
   - **Until it has a certificate,** a domain is served over plain HTTP, as an instance without one is today.
6. **A domains run applies the list** (playbook `instance_domains`):
   - writes the Nginx site for every domain
   - gets the certificates that are missing
   - renews the ones asked for
   - deletes the certificates of removed domains
   - reloads Nginx

   It doesn't restart Odoo, and it takes seconds. A deploy does the same with its own steps.
7. **Changing domains queues a domains run.** That covers adding one, removing one, choosing the main domain, and switching redirect.
8. **"Renew certificate" on a domain** forces a renewal, or gets a certificate when the domain has none. Let's Encrypt's own limits apply, about 5 renewals of the same domain a week, and its refusal is shown as is. Automatic renewal stays certbot's timer.
9. **"Check DNS" tests what matters: does this domain reach this instance?**
   - **The request:** Zillsh fetches `http://<domain>/.well-known/zillsh-check` from the control plane, which every domain's site answers with the instance's id.
   - **The answers:** "Points here", or "Doesn't reach this instance", with the addresses DNS gives for the domain, or "Not found in DNS".
   - **Delivery's address rules apply** (decision 0006): no private addresses in production, 10 s, no redirects. For instances in the cluster, addresses of internal networks are allowed, since an on-premises Ingress has one (owner, 2026-12-23). Loopback and link-local stay refused.
   - **Why it beats comparing IP addresses:** it also works behind NAT and through proxies like Cloudflare's.
   - **A failed certificate** shows the same check next to it.
10. **Zillsh learns real expiry dates.**
    - **Once a day,** the control plane opens a TLS connection to each domain with a certificate and reads its expiry.
    - **Less than 14 days left** means automatic renewal is failing. That raises a new event, `certificate_expiring`, in the bell and to destinations, once per domain until it's renewed.
11. **Who can change domains:** the same people who can change an instance's domain today, so production is stricter. Anyone who sees the instance sees its domains.
12. **The dashboard gets a Domains tab** on the instance, after Backups:
    - each domain with its role (main, serves, redirects), its certificate (expiry, or the error) and its DNS check
    - actions: Add, Make main, Redirect, Renew certificate, Check DNS, Remove
    - the instance's URL in its header is the main domain

    **The `domain` field leaves** the instance's PATCH and its Settings: domains are managed only in this tab.
13. **A team without Let's Encrypt** (`tls: none`) gets domains without certificates, and the tab hides the certificate column.

## Consequences

- **Three tasks, one after another:**
  1. T-083 (ansible) writes the playbook and the per-domain certificates.
  2. T-084 (api and engine) adds the domains, the runs, the check and the daily expiry probe.
  3. T-085 (web) adds the tab, and runs M17's single full browser suite.
- **Certbot can't reach Let's Encrypt from the test server,** whose `zill.test` names resolve nowhere. T-083 tests with a fake certbot on the test server, a test fixture that issues self-signed certificates for names on a list and fails the others. That covers Nginx with several certificates, the per-domain results and a failure that doesn't fail the run.
