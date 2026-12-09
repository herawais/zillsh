"use client";

import { useRouter } from "next/navigation";
import { useId, type FormEvent } from "react";
import { FormFooter } from "@/components/kit/form-footer";
import { FormSection } from "@/components/kit/form-section";
import { PageHeader } from "@/components/kit/page-header";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { useApiCall } from "@/hooks/use-api-call";
import { useDirtyForm } from "@/hooks/use-dirty-form";
import { api } from "@/lib/api/client";

/** Creates a team, owned by the user, and opens it. `first` for someone in no team yet. */
export function NewTeam({ first = false }: { first?: boolean }) {
  const router = useRouter();
  const id = useId();
  const { formRef, dirty } = useDirtyForm();
  const { pending, error, run } = useApiCall();

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = String(new FormData(event.currentTarget).get("name"));
    run(
      () => api.POST("/teams", { body: { name } }),
      (team) => {
        router.push(`/teams/${team.id}`);
        router.refresh(); // the team switcher lists the new team
      },
    );
  }

  return (
    <div className="flex flex-col gap-5">
      <PageHeader
        breadcrumb={[{ label: "Teams", href: "/teams" }, { label: "New team" }]}
        title={first ? "Create your first team" : "New team"}
        meta={
          first
            ? "Servers and projects belong to a team. You can invite others to it later."
            : "You become its owner, and can invite others to it."
        }
      />
      <form method="post" ref={formRef} onSubmit={onSubmit} className="flex w-full max-w-[720px] flex-col gap-5">
        <FormSection title="The team" description="Its servers, projects and members are its own.">
          {error && (
            <Alert variant="destructive">
              <AlertDescription>{error}</AlertDescription>
            </Alert>
          )}
          <Field>
            <FieldLabel htmlFor={`${id}-name`}>Team name</FieldLabel>
            <Input id={`${id}-name`} name="name" required maxLength={64} />
          </Field>
        </FormSection>
        <FormFooter
          dirty={dirty}
          saving={pending}
          onCancel={() => router.push("/teams")}
          submitLabel="Create team"
          savingLabel="Creating…"
        />
      </form>
    </div>
  );
}
