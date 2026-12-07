"use client";

import { useRouter } from "next/navigation";
import { useId, useState, type FormEvent } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Field, FieldDescription, FieldGroup, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { NativeSelect, NativeSelectOption } from "@/components/ui/native-select";
import { useApiCall } from "@/hooks/use-api-call";
import { useHydrated } from "@/hooks/use-hydrated";
import { api } from "@/lib/api/client";
import type { components } from "@/lib/api/schema";

type Team = Pick<components["schemas"]["TeamDto"], "id" | "baseDomain" | "tls" | "tlsEmail">;

/** For owners: the domain instances get their host names under, and their certificates. */
export function DomainSettings({ team }: { team: Team }) {
  const router = useRouter();
  const hydrated = useHydrated();
  const { pending, error, run } = useApiCall();
  const [tls, setTls] = useState(team.tls);
  const [saved, setSaved] = useState(false);
  const id = useId();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const body = {
      baseDomain: String(form.get("baseDomain")),
      tls,
      ...(tls === "letsencrypt" && { tlsEmail: String(form.get("tlsEmail")) }),
    };
    setSaved(false);
    run(
      () => api.PATCH("/teams/{teamId}", { params: { path: { teamId: team.id } }, body }),
      () => {
        setSaved(true);
        router.refresh();
      },
    );
  }

  return (
    <Card>
      <CardHeader>
        <CardTitle>
          <h2>Domain and certificates</h2>
        </CardTitle>
        <CardDescription>
          Each branch&apos;s instance answers at &lt;branch&gt;-&lt;project&gt;.&lt;base domain&gt;.
          Those names must resolve to the server the instance runs on, for example through a
          wildcard DNS record.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form method="post" onSubmit={onSubmit}>
          <FieldGroup>
            {error && (
              <Alert variant="destructive">
                <AlertDescription>{error}</AlertDescription>
              </Alert>
            )}
            <Field>
              <FieldLabel htmlFor={`${id}-domain`}>Base domain</FieldLabel>
              <Input
                id={`${id}-domain`}
                name="baseDomain"
                defaultValue={team.baseDomain ?? ""}
                placeholder="zill.example.com"
                required
              />
            </Field>
            <Field>
              <FieldLabel htmlFor={`${id}-tls`}>Certificates</FieldLabel>
              <NativeSelect
                id={`${id}-tls`}
                value={tls}
                onChange={(event) => setTls(event.target.value as Team["tls"])}
              >
                <NativeSelectOption value="none">None: plain HTTP</NativeSelectOption>
                <NativeSelectOption value="letsencrypt">Let&apos;s Encrypt</NativeSelectOption>
              </NativeSelect>
            </Field>
            {tls === "letsencrypt" && (
              <Field>
                <FieldLabel htmlFor={`${id}-email`}>Let&apos;s Encrypt email</FieldLabel>
                <Input
                  id={`${id}-email`}
                  name="tlsEmail"
                  type="email"
                  defaultValue={team.tlsEmail ?? ""}
                  required
                  aria-describedby={`${id}-email-hint`}
                />
                <FieldDescription id={`${id}-email-hint`}>
                  Let&apos;s Encrypt writes here about expiring certificates.
                </FieldDescription>
              </Field>
            )}
            <div className="flex items-center gap-3">
              <Button type="submit" className="w-fit" disabled={!hydrated || pending}>
                {pending ? "Saving…" : "Save domain"}
              </Button>
              {saved && !pending && <p className="text-sm text-muted-foreground">Saved.</p>}
            </div>
          </FieldGroup>
        </form>
      </CardContent>
    </Card>
  );
}
