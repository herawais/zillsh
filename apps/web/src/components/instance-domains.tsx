"use client";

import { CornerUpRight, Globe, Radar, ShieldCheck, Star, Trash2 } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useEffectEvent, useId, useState, useTransition, type FormEvent, type ReactNode } from "react";
import { LogPanel } from "@/components/log-panel";
import type { MenuItem } from "@/components/kit/actions-menu";
import { ConfirmDialog } from "@/components/kit/confirm-dialog";
import { DataList, type Column } from "@/components/kit/data-list";
import { FailureBanner } from "@/components/kit/failure-banner";
import { ListHeading } from "@/components/kit/list-heading";
import { StatusPill, statusWords } from "@/components/kit/status-pill";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field, FieldContent, FieldDescription, FieldError, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { Switch } from "@/components/ui/switch";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { useRunLog } from "@/hooks/use-run-log";
import { api } from "@/lib/api/client";
import { apiErrorMessage, orThrow } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { certificateWaiting } from "@/lib/cluster";
import { fieldErrors } from "@/lib/field-errors";
import { formatDay, timeAgo } from "@/lib/format";

type Domain = components["schemas"]["DomainDto"];
type DomainsRun = components["schemas"]["DomainsRunDto"];
type Instance = {
  id: string;
  name: string;
  serverId: string;
  serverName: string;
  removing: boolean;
  /** In the cluster Zillsh runs in: cert-manager gets the certificates. For its words alone. */
  cluster: boolean;
  /** Whether Renew works on a certificate it has: `supports`, false where cert-manager renews. */
  renewCertificates: boolean;
};

/** Fewer days than this before expiry mean the automatic renewal is failing (decision 0009, point 10). */
const EXPIRING_DAYS = 14;

const firstLine = (text: string | null | undefined) =>
  text
    ?.split("\n")
    .map((line) => line.trim())
    .find(Boolean);

/** A domain's role: the main domain is the instance's address; the others serve Odoo or redirect to it. */
export function roleOf(domain: Pick<Domain, "main" | "redirect">): string {
  return domain.main ? "Main" : domain.redirect ? "Redirects to the main domain" : "Serves";
}

/** Where a domain's link goes: over HTTPS once it has a certificate, else HTTP, where it is served. */
export function domainUrl(domain: Pick<Domain, "name" | "certificate">): string {
  return `${domain.certificate === "issued" ? "https" : "http"}://${domain.name}`;
}

/** Whether a domains run is still to finish: changes wait for it. */
export const runActive = (run: DomainsRun | null) => run?.status === "queued" || run?.status === "running";

/**
 * An instance's Domains tab (decision 0009): its domains, main first, each with
 * its role, its certificate (hidden when the API says they get none) and its
 * last DNS check. Owners and admins add domains (the tab's action), and from a
 * row's "⋯" make one main, switch its redirect, renew its certificate or remove
 * it; anyone checks DNS, there or beside a failed certificate. Each change
 * queues a domains run, whose progress shows above the list and whose failure
 * shows a banner; changes wait while it runs. The page refreshes when the
 * stream says the domains changed (LiveProvider), and once the run's log ends.
 * A certificate proven through Cloudflare's DNS says so, and a domain behind
 * Cloudflare's proxy has its hint (M21). In the cluster, cert-manager gets and
 * renews them, and one still missing may come by itself (decision 0017).
 */
export function InstanceDomains({
  teamId,
  instance,
  domains,
  run,
  failedStep,
  https,
  canChange,
  canSeeIntegrations,
  now,
}: {
  teamId: string;
  instance: Instance;
  domains: Domain[];
  /** The instance's latest domains run; null before the first. */
  run: DomainsRun | null;
  /** The step a failed run stopped at, from its log, when known. */
  failedStep: string | null;
  /** Whether these domains get certificates, as the API says: without, no certificate column and none to ask for. */
  https: boolean;
  /** Owners and admins: add, make main, redirect, renew and remove. */
  canChange: boolean;
  /** Owners and admins: a hint's "Settings → Integrations" links there; developers, who can't open it, read it as text. */
  canSeeIntegrations: boolean;
  /** The request's time, for "checked 2 min ago". */
  now: number;
}) {
  const router = useRouter();
  const hydrated = useHydrated();
  const change = useApiCall();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<Domain | null>(null);
  const [notice, setNotice] = useState<string>();
  const [checks, setChecks] = useState<{ checking: string[]; results: Record<string, Domain>; error?: string }>({
    checking: [],
    results: {},
  });
  const [, startRefresh] = useTransition();
  const [logOpen, setLogOpen] = useState(false);

  const params = (domain: Domain) => ({ params: { path: { teamId, instanceId: instance.id, domainId: domain.id } } });
  const active = runActive(run);
  // Changes wait for the run, and for nothing while the instance is being removed.
  const locked = !hydrated || active || change.pending || instance.removing;

  // A check answered here shows at once, until the page brings a newer one.
  const shown = domains.map((domain) => {
    const checked = checks.results[domain.id];
    return checked?.checkedAt && (!domain.checkedAt || checked.checkedAt > domain.checkedAt) ? checked : domain;
  });

  // The run, followed while it runs (or its log, when opened); its end refreshes the page,
  // should the stream's word of it go unheard.
  const log = useRunLog(teamId, instance.serverId, run?.id ?? null, active || logOpen);
  const runEnded = active && log?.done === true && log.id === run?.id;
  const onRunEnded = useEffectEvent(() => router.refresh());
  useEffect(() => {
    if (!runEnded) return;
    const first = setTimeout(() => onRunEnded(), 500);
    const again = setInterval(() => onRunEnded(), 2000);
    return () => {
      clearTimeout(first);
      clearInterval(again);
    };
  }, [runEnded]);

  /** After a change: what the run does, or that the update creating the database will. */
  function changed(text: string, runId: string | null) {
    setNotice(runId ? undefined : `${text} The update that creates the instance's database applies it.`);
    router.refresh();
  }

  function patch(domain: Domain, body: { main?: boolean; redirect?: boolean }, text: string) {
    setNotice(undefined);
    change.run(
      () => api.PATCH("/teams/{teamId}/instances/{instanceId}/domains/{domainId}", { ...params(domain), body }),
      (data) => changed(text, data.runId),
    );
  }

  function renew(domain: Domain) {
    setNotice(undefined);
    change.run(
      () => api.POST("/teams/{teamId}/instances/{instanceId}/domains/{domainId}/renew", params(domain)),
      (data) => changed(`The certificate of ${domain.name} is asked for.`, data.runId),
    );
  }

  async function check(domain: Domain) {
    setChecks((state) => ({ ...state, checking: [...state.checking, domain.id], error: undefined }));
    let result: Domain | undefined;
    let error: string | undefined;
    try {
      const answer = await api.POST("/teams/{teamId}/instances/{instanceId}/domains/{domainId}/check", params(domain));
      if (answer.response.ok && answer.data) result = answer.data;
      else error = apiErrorMessage(answer.error);
    } catch {
      error = "The dashboard cannot be reached. Try again.";
    }
    setChecks((state) => ({
      checking: state.checking.filter((id) => id !== domain.id),
      results: result ? { ...state.results, [domain.id]: result } : state.results,
      error,
    }));
    startRefresh(() => router.refresh());
  }

  const checking = (domain: Domain) => checks.checking.includes(domain.id);

  function menu(domain: Domain): MenuItem[] {
    const items: MenuItem[] = [];
    if (canChange && !domain.main) {
      items.push({
        label: "Make main",
        icon: Star,
        disabled: locked,
        onClick: () => patch(domain, { main: true }, `${domain.name} is the main domain now.`),
      });
      items.push(
        domain.redirect
          ? {
              label: "Serve Odoo instead",
              icon: Globe,
              disabled: locked,
              onClick: () => patch(domain, { redirect: false }, `${domain.name} serves Odoo now.`),
            }
          : {
              label: "Redirect to the main domain",
              icon: CornerUpRight,
              disabled: locked,
              onClick: () => patch(domain, { redirect: true }, `${domain.name} redirects to the main domain now.`),
            },
      );
    }
    if (canChange && https && (domain.certificate !== "issued" || instance.renewCertificates)) {
      items.push({
        label: domain.certificate === "issued" ? "Renew certificate" : "Get certificate",
        icon: ShieldCheck,
        disabled: locked,
        onClick: () => renew(domain),
      });
    }
    items.push({ label: "Check DNS", icon: Radar, disabled: !hydrated || checking(domain), onClick: () => void check(domain) });
    if (canChange && !domain.main) {
      items.push({ label: "Remove…", icon: Trash2, destructive: true, disabled: locked, onClick: () => setRemoving(domain) });
    }
    return items;
  }

  const columns: Column<Domain>[] = [
    {
      header: "Domain",
      cell: (domain) => (
        <a href={domainUrl(domain)} target="_blank" rel="noreferrer" className="font-medium hover:underline">
          {domain.name}
        </a>
      ),
    },
    {
      header: "Role",
      cell: (domain) => <span className={domain.main ? "font-medium" : "text-muted-foreground"}>{roleOf(domain)}</span>,
    },
    ...(https
      ? [
          {
            header: "Certificate",
            cell: (domain: Domain) => (
              <Certificate
                domain={domain}
                now={now}
                cluster={instance.cluster}
                checking={checking(domain)}
                onCheck={hydrated ? () => void check(domain) : undefined}
              />
            ),
          },
        ]
      : []),
    {
      header: "DNS",
      cell: (domain) => (
        <DnsCheck
          domain={domain}
          now={now}
          checking={checking(domain)}
          integrationsHref={canSeeIntegrations ? `/teams/${teamId}/settings/integrations` : undefined}
        />
      ),
    },
  ];

  /** Retry: the instance's domains, applied again in a new run. */
  function retry() {
    setNotice(undefined);
    change.run(
      () => api.POST("/teams/{teamId}/instances/{instanceId}/domains/apply", { params: { path: { teamId, instanceId: instance.id } } }),
      (data) => changed("The domains are applied again.", data.runId),
    );
  }
  const error = change.error ?? checks.error;

  return (
    <>
      {run?.status === "failed" && !instance.removing && (
        <FailureBanner
          title="The last domains run failed"
          step={failedStep}
          error={firstLine(run.error) ?? "The run failed: see its log."}
          action={
            canChange && (
              <Button type="button" variant="outline" disabled={locked} onClick={retry}>
                {change.pending ? "Retrying…" : "Retry"}
              </Button>
            )
          }
        />
      )}
      <div className="flex flex-col gap-4">
        <ListHeading
          title="Domains"
          count={domains.length}
          description={`The main domain is the instance's address. The others serve Odoo too, or redirect to the main domain.${
            instance.cluster && https
              ? " Their certificates come from cert-manager, which renews them: a missing one comes by itself once its DNS is right."
              : ""
          }`}
          action={
            canChange && (
              <Button variant="outline" disabled={locked} onClick={() => setAdding(true)}>
                Add domain
              </Button>
            )
          }
        />
        {active && run && (
          <div role="status" data-domains-run className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <StatusPill status={statusWords.domainsRun[run.status]} />
            <span className="text-muted-foreground">
              Applying the domains on {instance.serverName}. Certificates show here when it ends.
            </span>
            <Button type="button" variant="link" className="h-auto p-0" onClick={() => setLogOpen((open) => !open)}>
              {logOpen ? "Hide the log" : "Show the log"}
            </Button>
          </div>
        )}
        {run?.status === "failed" && !active && (
          <div className="flex">
            <Button type="button" variant="link" className="h-auto p-0" onClick={() => setLogOpen((open) => !open)}>
              {logOpen ? "Hide the log" : "Show the run's log"}
            </Button>
          </div>
        )}
        {logOpen && run && (run.status !== "success" || active) && (
          <LogPanel log={log?.log ?? ""} label="Log of the domains run" empty={log ? "Waiting for output…" : "Loading the log…"} />
        )}
        {notice && (
          <p role="status" className="text-muted-foreground">
            {notice}
          </p>
        )}
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <DataList
          kind="secondary"
          columns={columns}
          rows={shown}
          rowKey={(domain) => domain.id}
          rowLabel={(domain) => domain.name}
          rowMenu={menu}
          empty="No domain yet."
        />
      </div>

      {canChange && (
        <>
          <AddDomainDialog
            teamId={teamId}
            instance={instance}
            mainDomain={domains.find((domain) => domain.main)?.name ?? null}
            https={https}
            open={adding}
            onOpenChange={setAdding}
            onAdded={(name, runId) => changed(`${name} is added.`, runId)}
          />
          <ConfirmDialog
            title={`Remove ${removing?.name ?? ""}?`}
            description={`${instance.name} stops answering at ${removing?.name ?? "it"}${
              https ? `, and its certificate is deleted${instance.cluster ? "" : " from the server"}` : ""
            }. Its DNS records stay as they are.`}
            confirmLabel="Remove domain"
            destructive
            open={removing !== null}
            onOpenChange={(open) => !open && setRemoving(null)}
            onConfirm={async () => {
              if (!removing) return;
              const result = await orThrow(
                api.DELETE("/teams/{teamId}/instances/{instanceId}/domains/{domainId}", params(removing)),
              );
              changed(`${removing.name} is removed.`, result.runId);
            }}
          />
        </>
      )}
    </>
  );
}

/** How a certificate was proven, when it says so: only Cloudflare's DNS, since HTTP is the usual way. */
export function provenBy(domain: Pick<Domain, "certificateChallenge">): string | null {
  return domain.certificateChallenge === "cloudflare" ? "via Cloudflare DNS" : null;
}

/**
 * A domain's certificate: its expiry once issued (a warning when fewer than 14
 * days are left, or when a renewal failed and the old one is still served),
 * and "via Cloudflare DNS" when it was proven there; Failed, with the error's
 * first line, which opens all of it, and Check DNS beside it, since DNS is the
 * usual cause; or None. In the cluster, one cert-manager still waits for is
 * Waiting, not Failed: it may come by itself.
 */
function Certificate({
  domain,
  cluster,
  now,
  checking,
  onCheck,
}: {
  domain: Domain;
  cluster: boolean;
  now: number;
  checking: boolean;
  /** Check DNS, once the page can run it. */
  onCheck?: () => void;
}) {
  const error = firstLine(domain.certificateError);
  if (domain.certificate === "failed") {
    const waiting = cluster && certificateWaiting(domain.certificateError);
    return (
      <span className="flex items-center gap-2">
        <StatusPill status={waiting ? "Waiting" : statusWords.certificate.failed} />
        {error && (
          <CertificateError
            domain={domain}
            next={
              !cluster
                ? undefined
                : waiting
                  ? "The certificate comes by itself once the domain's DNS is right: cert-manager keeps trying."
                  : "cert-manager tries again by itself after an hour or more. Get certificate, for owners and admins, asks at once."
            }
          >
            <span className="max-w-48 truncate text-muted-foreground">{error}</span>
          </CertificateError>
        )}
        <Button type="button" variant="outline" size="xs" disabled={!onCheck || checking} onClick={onCheck}>
          {checking ? "Checking…" : "Check DNS"}
        </Button>
      </span>
    );
  }
  if (domain.certificate === "none") return <StatusPill status={statusWords.certificate.none} />;
  const expires = domain.certificateExpiresAt;
  const day = expires ? formatDay(expires) : null;
  const proof = provenBy(domain);
  if (error) {
    return (
      <span className="flex items-center gap-2">
        <StatusPill status="Renewal failed" />
        {day && <span className="text-muted-foreground">Expires {day}</span>}
        {proof && <span className="text-muted-foreground">{proof}</span>}
        <CertificateError domain={domain}>Why</CertificateError>
      </span>
    );
  }
  const soon = expires !== null && new Date(expires).getTime() - now < EXPIRING_DAYS * 86_400_000;
  const pill = (
    <StatusPill status={soon ? "Expiring" : statusWords.certificate.issued} label={day ? `Expires ${day}` : undefined} />
  );
  if (!proof) return pill;
  return (
    <span className="flex items-center gap-2">
      {pill}
      <span className="text-muted-foreground">{proof}</span>
    </span>
  );
}

/** What a certificate's error says, all of it, wrapped, and what comes next; opened by `children`, in its row. */
function CertificateError({ domain, next, children }: { domain: Domain; next?: string; children: ReactNode }) {
  const hydrated = useHydrated();
  const label = `Certificate error of ${domain.name}`;
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="link" className="h-auto p-0 font-normal" />}
        aria-label={label}
        disabled={!hydrated}
      >
        {children}
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80" aria-label={label}>
        <p className="max-h-64 overflow-y-auto [overflow-wrap:anywhere] whitespace-pre-line">{domain.certificateError}</p>
        {next && <p className="text-xs text-muted-foreground">{next}</p>}
      </PopoverContent>
    </Popover>
  );
}

/** Where a Check DNS hint sends someone to add a Cloudflare token (T-104's sentence). */
const INTEGRATIONS_PLACE = "Settings → Integrations";

/**
 * A Check DNS hint, with its "Settings → Integrations" as a link to `href`, for
 * those who may open it; without `href`, the same sentence as plain text.
 */
export function HintText({ hint, href }: { hint: string; href?: string }) {
  const at = hint.indexOf(INTEGRATIONS_PLACE);
  if (!href || at < 0) return <>{hint}</>;
  return (
    <>
      {hint.slice(0, at)}
      <Link href={href} className="font-medium text-primary hover:underline">
        {INTEGRATIONS_PLACE}
      </Link>
      {hint.slice(at + INTEGRATIONS_PLACE.length)}
    </>
  );
}

/**
 * A domain's last Check DNS: whether it reaches this instance, the addresses DNS
 * gave (or why the check failed), and when; or Checking while one runs. "Points
 * here" through Cloudflare's proxy says so; "Behind Cloudflare's proxy" offers
 * its hint as the next step, which stays on one line in a popover.
 */
function DnsCheck({
  domain,
  now,
  checking,
  integrationsHref,
}: {
  domain: Domain;
  now: number;
  checking: boolean;
  /** Settings → Integrations, for those who may open it. */
  integrationsHref?: string;
}) {
  if (checking) return <StatusPill status="Checking" label="Checking…" />;
  const { check, checkedAt } = domain;
  if (!check) return <span className="text-muted-foreground">Not checked</span>;
  const detail =
    check.result === "points_here" || check.result === "elsewhere" || check.result === "behind_cloudflare"
      ? check.addresses.join(", ")
      : check.result === "not_found"
        ? ""
        : (check.message ?? "");
  const word = statusWords.check[check.result];
  return (
    <span className="flex items-center gap-2" title={check.message ?? undefined}>
      <StatusPill
        status={word}
        label={check.result === "points_here" && check.proxied ? `${word} (through Cloudflare)` : undefined}
      />
      {detail && <span className="max-w-64 truncate text-muted-foreground">{detail}</span>}
      {check.result === "behind_cloudflare" && check.hint && (
        <NextStep name={domain.name} hint={check.hint} message={check.message} integrationsHref={integrationsHref} />
      )}
      {checkedAt && <span className="text-xs text-muted-foreground">checked {timeAgo(checkedAt, now)}</span>}
    </span>
  );
}

/** "Next step", which opens a proxied domain's hint, and what the check found instead of the instance. */
function NextStep({
  name,
  hint,
  message,
  integrationsHref,
}: {
  name: string;
  hint: string;
  message: string | null;
  integrationsHref?: string;
}) {
  const hydrated = useHydrated();
  return (
    <Popover>
      <PopoverTrigger
        render={<Button variant="link" className="h-auto p-0 font-normal" />}
        aria-label={`Next step for ${name}`}
        disabled={!hydrated}
      >
        Next step
      </PopoverTrigger>
      <PopoverContent align="start" className="w-80" aria-label={`Next step for ${name}`}>
        <p>
          <HintText hint={hint} href={integrationsHref} />
        </p>
        {message && <p className="text-xs text-muted-foreground">{message}</p>}
      </PopoverContent>
    </Popover>
  );
}

/**
 * Add domain: its name, and whether it redirects to the main domain instead of
 * serving Odoo. The API's refusals show under the name (taken, not a host name)
 * or over the form (the limit, a run going).
 */
function AddDomainDialog({
  teamId,
  instance,
  mainDomain,
  https,
  open,
  onOpenChange,
  onAdded,
}: {
  teamId: string;
  instance: Instance;
  mainDomain: string | null;
  https: boolean;
  open: boolean;
  onOpenChange(open: boolean): void;
  onAdded(name: string, runId: string | null): void;
}) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-lg" showCloseButton={false}>
        {/* Mounted only while open: every opening starts empty. */}
        {open && (
          <AddDomainForm
            teamId={teamId}
            instance={instance}
            mainDomain={mainDomain}
            https={https}
            onAdded={(name, runId) => {
              onOpenChange(false);
              onAdded(name, runId);
            }}
          />
        )}
      </DialogContent>
    </Dialog>
  );
}

function AddDomainForm({
  teamId,
  instance,
  mainDomain,
  https,
  onAdded,
}: {
  teamId: string;
  instance: Instance;
  mainDomain: string | null;
  https: boolean;
  onAdded(name: string, runId: string | null): void;
}) {
  const hydrated = useHydrated();
  const id = useId();
  const [name, setName] = useState("");
  const [redirect, setRedirect] = useState(false);
  const [errors, setErrors] = useState<ReturnType<typeof fieldErrors<"name">>>();
  const [pending, startTransition] = useTransition();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const domain = name.trim().toLowerCase();
    if (!domain) {
      setErrors({ byField: { name: ["Type the domain, such as www.shop.example.com."] }, form: [] });
      return;
    }
    setErrors(undefined);
    startTransition(async () => {
      try {
        const { data, error, response } = await api.POST("/teams/{teamId}/instances/{instanceId}/domains", {
          params: { path: { teamId, instanceId: instance.id } },
          body: { name: domain, redirect },
        });
        if (!response.ok || !data) {
          // A taken name names no field; the limit and a run going are about the form.
          setErrors(fieldErrors(error, ["name"] as const, (message) => (/already|host name/i.test(message) ? "name" : undefined)));
          return;
        }
        onAdded(data.domain.name, data.runId);
      } catch {
        setErrors({ byField: {}, form: ["The dashboard cannot be reached. Try again."] });
      }
    });
  }

  const nameError = errors?.byField.name;
  return (
    <form method="post" onSubmit={onSubmit} className="grid gap-4" noValidate>
      <DialogHeader>
        <DialogTitle>Add a domain to {instance.name}</DialogTitle>
        <DialogDescription>
          {instance.cluster
            ? `Point its DNS to the cluster's Ingress controller first${https ? ", so cert-manager can get its certificate" : ""}. Adding it doesn't restart Odoo.`
            : `Point its DNS to ${instance.serverName} first${https ? ", so Let's Encrypt can check it" : ""}. Adding it updates the server's site in a few seconds, without restarting Odoo.`}
        </DialogDescription>
      </DialogHeader>
      <Field data-invalid={nameError ? true : undefined}>
        <FieldLabel htmlFor={`${id}-name`}>Domain</FieldLabel>
        <Input
          id={`${id}-name`}
          name="name"
          value={name}
          onChange={(event) => setName(event.target.value)}
          placeholder="www.shop.example.com"
          autoComplete="off"
          spellCheck={false}
          aria-invalid={nameError ? true : undefined}
          aria-describedby={`${id}-name-hint${nameError ? ` ${id}-name-error` : ""}`}
        />
        <FieldDescription id={`${id}-name-hint`}>A host name, without a wildcard.</FieldDescription>
        {nameError && <FieldError id={`${id}-name-error`}>{nameError.join(" ")}</FieldError>}
      </Field>
      <Field orientation="horizontal">
        <Switch id={`${id}-redirect`} checked={redirect} onCheckedChange={setRedirect} aria-describedby={`${id}-redirect-hint`} />
        <FieldContent>
          <FieldLabel htmlFor={`${id}-redirect`}>Redirect to the main domain</FieldLabel>
          <FieldDescription id={`${id}-redirect-hint`}>
            {mainDomain
              ? `On: it sends visitors to ${mainDomain}, with the same path. Off: it serves Odoo too, as for a website of its own.`
              : "On: it sends visitors to the main domain, with the same path. Off: it serves Odoo too, as for a website of its own."}
          </FieldDescription>
        </FieldContent>
      </Field>
      {errors && errors.form.length > 0 && (
        <Alert variant="destructive">
          <AlertDescription>{errors.form.join(" ")}</AlertDescription>
        </Alert>
      )}
      <DialogFooter>
        <DialogClose render={<Button type="button" variant="outline" />} disabled={pending}>
          Cancel
        </DialogClose>
        <Button type="submit" disabled={!hydrated || pending}>
          {pending ? "Adding…" : "Add domain"}
        </Button>
      </DialogFooter>
    </form>
  );
}
