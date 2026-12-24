"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useState, type FormEvent } from "react";
import { ConnectServer, InstallKey } from "@/components/connect-server";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { FormPage } from "@/components/kit/form-page";
import { PreviewPill } from "@/components/kit/instance-pills";
import type { Crumb } from "@/components/kit/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldContent, FieldDescription, FieldLabel, FieldTitle } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";
import { apiErrorMessage } from "@/lib/api/error-message";
import type { components } from "@/lib/api/schema";
import { PROVIDER_NAMES, PROVIDER_TITLES, sizeText, type Provider, type Region, type Size } from "@/lib/providers";

type Choice = "this" | "cluster" | "other" | Provider;

/**
 * Adding a server. The page starts with where it is: the machine Zillsh runs on,
 * when Zillsh's installer allowed it (`thisServer.available`); a server you have,
 * reached over SSH; the cluster Zillsh runs in, when its chart allowed it
 * (`thisCluster.available`, decision 0017); or a new one Zillsh creates at each provider the team has
 * connected in Settings → Integrations (`providers`, decision 0012, M23).
 */
export function AddServer({
  teamId,
  breadcrumb,
  thisServer,
  thisCluster,
  providers,
}: {
  teamId: string;
  breadcrumb: Crumb[];
  thisServer?: components["schemas"]["ThisServerDto"];
  thisCluster?: components["schemas"]["ThisClusterDto"];
  /** The providers with a token in the team's integrations, in PROVIDERS' order. */
  providers: Provider[];
}) {
  return (
    <FormPage
      header={{
        breadcrumb,
        description: thisCluster?.available
          ? "An Ubuntu server that Zillsh reaches over SSH, or the cluster it runs in."
          : "An Ubuntu server that Zillsh reaches over SSH.",
      }}
    >
      <AddServerSteps teamId={teamId} thisServer={thisServer} thisCluster={thisCluster} providers={providers} />
    </FormPage>
  );
}

/** The choice, then the chosen form; below FormPage, so each visit starts it anew. */
function AddServerSteps({
  teamId,
  thisServer,
  thisCluster,
  providers,
}: {
  teamId: string;
  thisServer?: components["schemas"]["ThisServerDto"];
  thisCluster?: components["schemas"]["ThisClusterDto"];
  providers: Provider[];
}) {
  const id = useId();
  const offered = thisServer?.available ?? false;
  const taken = thisServer?.taken ?? false;
  const [choice, setChoice] = useState<Choice>(offered && !taken ? "this" : "other");
  // Once a server of yours exists, its next steps follow and the choice is made.
  const [created, setCreated] = useState(false);

  const choices: { value: Choice; title: string; description: string; disabled?: boolean; preview?: boolean }[] = [
    ...(offered
      ? [
          {
            value: "this" as const,
            title: "This server (where Zillsh runs)",
            description: taken
              ? "Managed by another team. Only one team at a time can manage it."
              : "Zillsh's installer prepared it: there's no address to type and no key to copy.",
            disabled: taken,
          },
        ]
      : []),
    ...(thisCluster?.available
      ? [
          {
            value: "cluster" as const,
            title: "This cluster (where Zillsh runs)",
            description: thisCluster.taken
              ? "Used by another team. Only one team at a time can use it."
              : "Odoo runs in the Kubernetes cluster itself, set up as Zillsh's guide says.",
            disabled: thisCluster.taken,
            preview: true,
          },
        ]
      : []),
    {
      value: "other",
      title: "A server I have",
      description: "Any Ubuntu server that Zillsh reaches over SSH: you install its key and confirm its host key.",
    },
    ...providers.map((provider) => ({
      value: provider,
      title: `Create on ${PROVIDER_NAMES[provider]}`,
      description: `A new machine at ${PROVIDER_TITLES[provider]}, from Ubuntu 24.04, on the team's account there. Zillsh sets it up for you.`,
    })),
  ];

  return (
    <div className="flex flex-col gap-4">
      {!created && (
        <FormSection title="Where">
          <RadioGroup aria-label="Where" value={choice} onValueChange={(value) => setChoice(value as Choice)}>
            {choices.map(({ value, title, description, disabled, preview }) => (
              <FieldLabel key={value} htmlFor={`${id}-${value}`}>
                <Field orientation="horizontal" data-disabled={disabled || undefined}>
                  <FieldContent>
                    <FieldTitle>
                      {title}
                      {preview && <PreviewPill />}
                    </FieldTitle>
                    <FieldDescription>{description}</FieldDescription>
                  </FieldContent>
                  <RadioGroupItem id={`${id}-${value}`} value={value} disabled={disabled} />
                </Field>
              </FieldLabel>
            ))}
          </RadioGroup>
          {providers.length === 0 && (
            <p className="text-muted-foreground">
              To have Zillsh create a new server at Hetzner Cloud or DigitalOcean, connect it in{" "}
              <Link href={`/teams/${teamId}/settings/integrations`} className="font-medium text-primary hover:underline">
                Settings → Integrations
              </Link>
              .
            </p>
          )}
        </FormSection>
      )}

      {choice === "this" ? (
        <AddThis key="server" teamId={teamId} />
      ) : choice === "cluster" ? (
        <AddThis key="cluster" teamId={teamId} cluster />
      ) : choice === "other" ? (
        <AddAnotherServer teamId={teamId} onCreated={() => setCreated(true)} />
      ) : (
        <CreateServer key={choice} teamId={teamId} provider={choice} />
      )}
    </div>
  );
}

/** The machine Zillsh runs on, or its cluster: a name, then its page with the bootstrap, or the check, running. */
function AddThis({ teamId, cluster = false }: { teamId: string; cluster?: boolean }) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, markSaved } = useDirtyForm();
  const { pending, error, run } = useApiCall();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const init = { params: { path: { teamId } }, body: { name: String(new FormData(event.currentTarget).get("name")) } };
    run(
      () => (cluster ? api.POST("/teams/{teamId}/this-cluster", init) : api.POST("/teams/{teamId}/this-server", init)),
      (server) => {
        markSaved();
        router.push(`/teams/${teamId}/servers/${server.id}`);
      },
    );
  }

  return (
    <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormSection
        title={cluster ? "This cluster" : "This server"}
        description={
          cluster
            ? "Zillsh checks what the guide asks for: its rights, Postgres, the storage, the Ingress and Odoo's image. The check names what is missing."
            : "Zillsh logs in to it as root, from its own containers only, and starts its bootstrap."
        }
      >
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input id={`${id}-name`} name="name" required maxLength={64} />
        </Field>
        <Alert>
          <AlertDescription>
            {cluster
              ? "A preview: each instance runs in one pod for now, so it is down for a while when its node fails. Back up what you can't lose."
              : "An Odoo instance that escapes its Linux user here could reach Zillsh and the SSH keys of your other servers."}
          </AlertDescription>
        </Alert>
      </FormSection>
      <FormFooter
        dirty={dirty}
        saving={pending}
        submitLabel={cluster ? "Add cluster" : "Add server"}
        savingLabel="Adding…"
        onCancel={() => router.push(`/teams/${teamId}/servers`)}
      />
    </form>
  );
}

/** Any other server, step by step; the last step opens the server's page. */
function AddAnotherServer({ teamId, onCreated }: { teamId: string; onCreated(): void }) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, markSaved } = useDirtyForm();
  const { pending, error, run } = useApiCall();
  const [server, setServer] = useState<components["schemas"]["ServerDto"]>();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = {
      name: String(data.get("name")),
      host: String(data.get("host")),
      port: Number(data.get("port")),
      user: String(data.get("user")),
    };
    run(
      () => api.POST("/teams/{teamId}/servers", { params: { path: { teamId } }, body }),
      (created) => {
        markSaved();
        setServer(created);
        onCreated();
      },
    );
  }

  if (server) {
    return (
      <>
        <FormSection title="The server">
          <p>
            {server.name}:{" "}
            <span className="font-mono">
              {server.user}@{server.host}:{server.port}
            </span>
          </p>
        </FormSection>
        <FormSection title="Install Zillsh's key">
          <InstallKey server={server} />
        </FormSection>
        <ConnectServer
          teamId={teamId}
          server={server}
          onBootstrapped={() => router.push(`/teams/${teamId}/servers/${server.id}`)}
        />
      </>
    );
  }

  return (
    <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormSection title="The server" description="Where Zillsh connects, and as whom.">
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input id={`${id}-name`} name="name" required maxLength={64} />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-host`}>Host</FieldLabel>
          <Input id={`${id}-host`} name="host" required maxLength={253} aria-describedby={`${id}-host-hint`} />
          <FieldDescription id={`${id}-host-hint`}>A host name or IP address.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-port`}>SSH port</FieldLabel>
          <Input id={`${id}-port`} name="port" type="number" min={1} max={65535} defaultValue={22} required />
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-user`}>SSH user</FieldLabel>
          <Input id={`${id}-user`} name="user" required maxLength={32} aria-describedby={`${id}-user-hint`} />
          <FieldDescription id={`${id}-user-hint`}>
            The user Zillsh logs in as: root, or a user with sudo without a password.
          </FieldDescription>
        </Field>
      </FormSection>
      <FormFooter dirty={dirty} saving={pending} onCancel={() => router.push(`/teams/${teamId}/servers`)} />
    </form>
  );
}

/** A provider's list as read, or why it could not be. */
type Listed<T> = { items: T[] } | { error: string };

const unreachable = "The dashboard cannot be reached. Try again.";

/**
 * A new server at a provider (T-110): its name, a region from the provider's list,
 * then a size sold there (at least 2 GB of memory), on Ubuntu 24.04. Zillsh made
 * the host key, so there is nothing to confirm: creating it opens the server's
 * page, whose run shows each step, then its bootstrap.
 */
function CreateServer({ teamId, provider }: { teamId: string; provider: Provider }) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty, markSaved } = useDirtyForm();
  const { pending, error, run } = useApiCall();
  const [regions, setRegions] = useState<Listed<Region>>();
  const [region, setRegion] = useState("");
  // The sizes of the region they were read for: another region's are still loading.
  const [sizes, setSizes] = useState<{ region: string; listed: Listed<Size> }>();
  const name = PROVIDER_NAMES[provider];

  useEffect(() => {
    let current = true;
    api
      .GET("/teams/{teamId}/integrations/{provider}/regions", { params: { path: { teamId, provider } } })
      .then(({ data, error }) => current && setRegions(data ? { items: data } : { error: apiErrorMessage(error) }))
      .catch(() => current && setRegions({ error: unreachable }));
    return () => {
      current = false;
    };
  }, [teamId, provider]);

  useEffect(() => {
    if (!region) return;
    let current = true;
    api
      .GET("/teams/{teamId}/integrations/{provider}/regions/{region}/sizes", {
        params: { path: { teamId, provider, region } },
      })
      .then(
        ({ data, error }) =>
          current && setSizes({ region, listed: data ? { items: data } : { error: apiErrorMessage(error) } }),
      )
      .catch(() => current && setSizes({ region, listed: { error: unreachable } }));
    return () => {
      current = false;
    };
  }, [teamId, provider, region]);

  const regionList = regions && "items" in regions ? regions.items : [];
  const regionSizes = region && sizes?.region === region ? sizes.listed : undefined;
  const sizeList = regionSizes && "items" in regionSizes ? regionSizes.items : [];
  // Why a list is missing: the provider's refusal, as the API words it.
  const listError =
    (regions && "error" in regions && regions.error) || (regionSizes && "error" in regionSizes && regionSizes.error);

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const body = { provider, name: String(data.get("name")), region, size: String(data.get("size")) };
    run(
      () => api.POST("/teams/{teamId}/servers/create", { params: { path: { teamId } }, body }),
      (server) => {
        markSaved();
        router.push(`/teams/${teamId}/servers/${server.id}`);
      },
    );
  }

  return (
    <form method="post" ref={formRef} onSubmit={onSubmit} className="flex flex-col gap-4">
      <FormSection
        title="The server"
        description={`Created at ${PROVIDER_TITLES[provider]} with Zillsh's own key, behind a firewall that lets in only SSH, HTTP and HTTPS.`}
      >
        {error && (
          <Alert variant="destructive">
            <AlertDescription>{error}</AlertDescription>
          </Alert>
        )}
        {listError && (
          <Alert variant="destructive">
            <AlertDescription>
              {listError.replace(/\.$/, "")}. Check the token in{" "}
              <Link href={`/teams/${teamId}/settings/integrations`} className="font-medium underline">
                Settings → Integrations
              </Link>
              .
            </AlertDescription>
          </Alert>
        )}
        <Field>
          <FieldLabel htmlFor={`${id}-name`}>Name</FieldLabel>
          <Input
            id={`${id}-name`}
            name="name"
            required
            maxLength={63}
            pattern="[A-Za-z0-9]([A-Za-z0-9\-]{0,61}[A-Za-z0-9])?"
            autoComplete="off"
            spellCheck={false}
            aria-describedby={`${id}-name-hint`}
          />
          <FieldDescription id={`${id}-name-hint`}>
            Letters, digits and hyphens. It names the machine and its firewall at {name} too.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-region`}>Region</FieldLabel>
          <NativeSelect
            id={`${id}-region`}
            name="region"
            required
            className="w-full"
            value={region}
            onChange={(event) => setRegion(event.target.value)}
            aria-describedby={`${id}-region-hint`}
          >
            <NativeSelectOption value="">{regions ? "Choose a region" : "Loading regions…"}</NativeSelectOption>
            {regionList.map((one) => (
              <NativeSelectOption key={one.name} value={one.name}>
                {one.label} ({one.name})
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription id={`${id}-region-hint`}>Where {name} runs it: its regions that take new machines.</FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-size`}>Size</FieldLabel>
          {/* Another region's sizes start the choice again. */}
          <NativeSelect
            key={region}
            id={`${id}-size`}
            name="size"
            required
            className="w-full"
            defaultValue=""
            aria-describedby={`${id}-size-hint`}
          >
            <NativeSelectOption value="">
              {!region ? "Choose a region first" : regionSizes ? "Choose a size" : "Loading sizes…"}
            </NativeSelectOption>
            {sizeList.map((size) => (
              <NativeSelectOption key={size.name} value={size.name}>
                {sizeText(size)}
              </NativeSelectOption>
            ))}
          </NativeSelect>
          <FieldDescription id={`${id}-size-hint`}>
            Sizes with at least 2 GB of memory, cheapest first. Prices without VAT.
          </FieldDescription>
        </Field>
        <Field>
          <FieldLabel htmlFor={`${id}-image`}>Image</FieldLabel>
          <Input id={`${id}-image`} value="Ubuntu 24.04" readOnly aria-describedby={`${id}-image-hint`} />
          <FieldDescription id={`${id}-image-hint`}>Zillsh&apos;s tested release, the only one it creates.</FieldDescription>
        </Field>
      </FormSection>
      <FormFooter
        dirty={dirty}
        saving={pending}
        submitLabel="Create server"
        savingLabel="Creating…"
        onCancel={() => router.push(`/teams/${teamId}/servers`)}
      />
    </form>
  );
}
